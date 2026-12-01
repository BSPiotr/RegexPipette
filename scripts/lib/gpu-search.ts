// The automatic search behind `npm run gpu-watch`: which running animations cause the GPU load.
//
// It knows nothing about browsers. The caller lets a set of animations run (pausing the rest)
// and measures, and the search decides what to try next. The tests drive it with a fake meter.
//
// 1. Baseline with every animation running, then with every animation paused. When pausing all
//    of them doesn't lower the load, animations aren't the cause and the search stops.
// 2. Halving, as the app's `Find the costly animation` does: pause the first half of the
//    animations still in question. A drop keeps that half, no drop keeps the other half.
// 3. Confirm the one it ends on: pause only that animation, resume it, `confirmRounds` times.
// 4. Run that animation alone. When it brings back the load by itself, it is the answer.
// 5. Otherwise the load needs more than one animation, or the halving went wrong because the
//    cost is spread out. Delta debugging (ddmin) then finds a smallest set of animations that
//    brings back the load when only they run.
//
// A measurement counts as high when it is above the midpoint between the baseline and the
// all-paused value, and as a drop when it is at or below it: a fall of at least half the gap.

import { median } from './gpu.ts';

export interface Measurement {
    /** The median of the samples. */
    value: number;
    samples: number[];
    /** Anything else the caller recorded for this window, such as frames per second. */
    extra?: Record<string, number | null>;
}

export interface SearchIO {
    /** Lets only these animations run and pauses the others. */
    setRunning(running: ReadonlySet<string>): Promise<void>;
    /** Waits for the load to settle, then samples it. `label` names the step in the log. */
    measure(label: string): Promise<{ samples: number[]; extra?: Record<string, number | null> }>;
    log?(line: string): void;
}

export interface SearchOptions {
    /** Pause-and-resume rounds in the confirm step. */
    confirmRounds: number;
    /** The all-paused value must be this far below the baseline, as a share of the baseline. */
    minDropShare: number;
    /** ...and at least this many points, so an idle GPU's noise isn't searched. */
    minDropPoints: number;
    /** Measurements allowed in the minimal-set step before it stops with the set it has. */
    maxSetSteps: number;
}

export const DEFAULT_SEARCH: SearchOptions = {
    confirmRounds: 3,
    minDropShare: 0.15,
    minDropPoints: 2,
    maxSetSteps: 60,
};

export interface SearchStep {
    phase: 'baseline' | 'halving' | 'confirm' | 'alone' | 'set';
    label: string;
    /** Number of animations running during the measurement. */
    running: number;
    /** The animations this step tested: paused in halving and confirm, running in the others. */
    tested: string[];
    value: number;
    samples: number[];
    extra?: Record<string, number | null>;
    /** True when the value counts as a drop from the baseline. */
    low: boolean;
}

export interface ConfirmRound {
    paused: number;
    resumed: number;
}

export type SearchResult =
    | { kind: 'not-animations'; baseline: number; paused: number; steps: SearchStep[] }
    | {
          kind: 'found';
          /** The animation or the smallest set that explains the load. */
          keys: string[];
          baseline: number;
          paused: number;
          /** The halving's answer before the checks. */
          halving: string | null;
          confirm: ConfirmRound[];
          /** Whether pausing the halving's answer lowered the load in most confirm rounds. */
          confirmed: boolean;
          /** The load with only the halving's answer running. */
          alone: number | null;
          /** True when the minimal-set step ran out of measurements before it finished. */
          partial: boolean;
          steps: SearchStep[];
      };

export async function searchCostly(
    io: SearchIO,
    all: readonly string[],
    options: Partial<SearchOptions> = {},
): Promise<SearchResult> {
    const opts = { ...DEFAULT_SEARCH, ...options };
    const steps: SearchStep[] = [];
    const log = io.log ?? (() => {});
    const everything = new Set(all);
    let threshold = Infinity;

    const measure = async (
        phase: SearchStep['phase'],
        label: string,
        running: ReadonlySet<string>,
        tested: readonly string[],
    ): Promise<SearchStep> => {
        await io.setRunning(running);
        const { samples, extra } = await io.measure(label);
        const value = median(samples);
        const step: SearchStep = {
            phase,
            label,
            running: running.size,
            tested: [...tested],
            value,
            samples,
            low: value <= threshold,
        };
        if (extra) step.extra = extra;
        steps.push(step);
        log(`${label}: ${value.toFixed(1)}${Number.isFinite(threshold) ? (step.low ? ' (drop)' : ' (no drop)') : ''}`);
        return step;
    };
    const without = (keys: readonly string[]) => new Set(all.filter((k) => !keys.includes(k)));

    // 1. Baseline and all paused.
    const baseline = (await measure('baseline', 'all running', everything, [])).value;
    const paused = (await measure('baseline', 'all paused', new Set(), all)).value;
    const gap = baseline - paused;
    if (all.length === 0 || gap < Math.max(opts.minDropPoints, opts.minDropShare * baseline)) {
        await io.setRunning(everything);
        log('Pausing every animation does not lower the load. Animations are not the cause.');
        return { kind: 'not-animations', baseline, paused, steps };
    }
    threshold = baseline - gap / 2;
    for (const s of steps) s.low = s.value <= threshold;

    // 2. Halving.
    let candidates = [...all];
    while (candidates.length > 1) {
        const testing = candidates.slice(0, Math.ceil(candidates.length / 2));
        const step = await measure(
            'halving',
            `${testing.length} of ${candidates.length} paused`,
            without(testing),
            testing,
        );
        candidates = step.low ? testing : candidates.slice(testing.length);
    }
    const halving = candidates[0]!;

    // 3. Confirm.
    const confirm: ConfirmRound[] = [];
    for (let round = 1; round <= opts.confirmRounds; round++) {
        const p = await measure('confirm', `confirm ${round}: paused`, without([halving]), [halving]);
        const r = await measure('confirm', `confirm ${round}: resumed`, everything, [halving]);
        confirm.push({ paused: p.value, resumed: r.value });
    }
    const confirmed = confirm.filter((c) => c.paused <= threshold && c.resumed > threshold).length * 2 > confirm.length;

    // 4. Alone.
    let alone: number | null = null;
    if (confirmed) {
        alone = (await measure('alone', 'only this one running', new Set([halving]), [halving])).value;
        if (alone > threshold) {
            await io.setRunning(everything);
            return {
                kind: 'found',
                keys: [halving],
                baseline,
                paused,
                halving,
                confirm,
                confirmed,
                alone,
                partial: false,
                steps,
            };
        }
    }

    // 5. Smallest set. With a confirmed answer, it stays running and the search looks for the
    // animations it needs. Otherwise the search starts over from every animation.
    const fixed = confirmed ? [halving] : [];
    const pool = all.filter((k) => !fixed.includes(k));
    let budget = opts.maxSetSteps;
    const cache = new Map<string, boolean>();
    const high = async (subset: readonly string[]): Promise<boolean | null> => {
        const id = [...subset].sort().join('\n');
        const known = cache.get(id);
        if (known !== undefined) return known;
        if (budget-- <= 0) return null;
        const running = [...fixed, ...subset];
        const step = await measure('set', `${running.length} running`, new Set(running), running);
        cache.set(id, !step.low);
        return !step.low;
    };
    const { set, partial } = await ddmin(pool, high);
    await io.setRunning(everything);
    return {
        kind: 'found',
        keys: [...fixed, ...set],
        baseline,
        paused,
        halving,
        confirm,
        confirmed,
        alone,
        partial,
        steps,
    };
}

/**
 * Zeller's ddmin: a 1-minimal subset of `items` for which `test` is true, given that it is true
 * for all of `items`. `test` returns null when the budget is spent; the search then stops with
 * the smallest set found so far.
 */
export async function ddmin<T>(
    items: readonly T[],
    test: (subset: readonly T[]) => Promise<boolean | null>,
): Promise<{ set: T[]; partial: boolean }> {
    let current = [...items];
    let n = 2;
    while (current.length >= 2) {
        const chunks = split(current, n);
        let reduced = false;
        for (const chunk of chunks) {
            const r = await test(chunk);
            if (r === null) return { set: current, partial: true };
            if (r) {
                current = chunk;
                n = 2;
                reduced = true;
                break;
            }
        }
        if (!reduced && n > 2) {
            for (const chunk of chunks) {
                const complement = current.filter((x) => !chunk.includes(x));
                const r = await test(complement);
                if (r === null) return { set: current, partial: true };
                if (r) {
                    current = complement;
                    n = Math.max(n - 1, 2);
                    reduced = true;
                    break;
                }
            }
        }
        if (!reduced) {
            if (n >= current.length) break;
            n = Math.min(current.length, n * 2);
        }
    }
    // A set of one still has to be tested against the empty set, which is low by definition.
    return { set: current, partial: false };
}

function split<T>(items: readonly T[], n: number): T[][] {
    const out: T[][] = [];
    const size = items.length / n;
    for (let i = 0; i < n; i++) {
        const part = items.slice(Math.round(i * size), Math.round((i + 1) * size));
        if (part.length) out.push(part);
    }
    return out;
}
