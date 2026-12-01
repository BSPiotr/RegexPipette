// Phase 8: the search, the snapshot comparison and the trace parsing behind `npm run gpu-watch`.
// No test checks real GPU numbers: the meter here is a fake with ±10% noise.

import { describe, expect, it } from 'vitest';
import { compareSnapshots, features, type SubjectSnapshot } from '../scripts/lib/gpu-compare.ts';
import { ddmin, searchCostly, type SearchIO } from '../scripts/lib/gpu-search.ts';
import { median, readTrace, sumGpuCounters, type TraceEvent } from '../scripts/lib/gpu.ts';
import { summarizeTrace, type InventoryItem } from '../scripts/lib/st-tab.ts';

/** A seeded random number generator, so noisy runs repeat. */
function rng(seed: number): () => number {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

/** A fake meter: `cost` gives the load for a running set, and each sample gets up to ±10% noise. */
function fakeIO(cost: (running: ReadonlySet<string>) => number, seed = 1) {
    const random = rng(seed);
    let running: ReadonlySet<string> = new Set();
    const calls: string[] = [];
    const io: SearchIO = {
        async setRunning(set) {
            running = new Set(set);
        },
        async measure(label) {
            calls.push(label);
            const value = cost(running);
            return { samples: Array.from({ length: 8 }, () => value * (1 + (random() * 0.2 - 0.1))) };
        },
    };
    return { io, calls, running: () => running };
}

const keys = Array.from({ length: 40 }, (_, i) => `a${i}`);

describe('searchCostly', () => {
    it('finds the costly animation with noise of ±10%', async () => {
        for (const [seed, target] of [
            [1, 'a0'],
            [2, 'a17'],
            [3, 'a39'],
            [4, 'a26'],
        ] as const) {
            // 12 % idle, 40 points from the costly one, 0.2 from each of the others.
            const { io, running } = fakeIO(
                (r) => 12 + (r.has(target) ? 40 : 0) + 0.2 * [...r].filter((k) => k !== target).length,
                seed,
            );
            const result = await searchCostly(io, keys);
            expect(result.kind).toBe('found');
            if (result.kind !== 'found') return;
            expect(result.keys).toEqual([target]);
            expect(result.halving).toBe(target);
            expect(result.confirmed).toBe(true);
            expect(result.confirm).toHaveLength(3);
            for (const c of result.confirm) expect(c.paused).toBeLessThan(c.resumed);
            expect(result.alone).toBeGreaterThan(40);
            // Halving takes at most log2(40) steps, rounded up.
            expect(result.steps.filter((s) => s.phase === 'halving').length).toBeLessThanOrEqual(6);
            // Everything runs again at the end.
            expect(running().size).toBe(keys.length);
        }
    });

    it('reports a pair when the cost needs two animations running together', async () => {
        const { io, running } = fakeIO((r) => 10 + (r.has('a5') && r.has('a31') ? 50 : 0) + 0.1 * r.size, 7);
        const result = await searchCostly(io, keys);
        expect(result.kind).toBe('found');
        if (result.kind !== 'found') return;
        expect([...result.keys].sort()).toEqual(['a31', 'a5']);
        // Pausing either one drops the load, but neither brings it back alone.
        expect(result.confirmed).toBe(true);
        expect(result.alone).toBeLessThan(30);
        expect(result.partial).toBe(false);
        expect(running().size).toBe(keys.length);
    });

    it('reports the smallest set when the cost is spread over several animations', async () => {
        // Three animations add 20 points each. Pausing any one leaves 40 of 60.
        const heavy = ['a3', 'a20', 'a33'];
        const { io } = fakeIO((r) => 10 + 20 * heavy.filter((k) => r.has(k)).length, 11);
        const result = await searchCostly(io, keys);
        expect(result.kind).toBe('found');
        if (result.kind !== 'found') return;
        // Two of the three running already pass the midpoint between 10 and 70.
        expect(result.keys).toHaveLength(2);
        for (const k of result.keys) expect(heavy).toContain(k);
    });

    it('stops after the first step when pausing everything changes nothing', async () => {
        const { io, calls, running } = fakeIO(() => 30, 5);
        const result = await searchCostly(io, keys);
        expect(result.kind).toBe('not-animations');
        expect(calls).toEqual(['all running', 'all paused']);
        expect(running().size).toBe(keys.length);
    });

    it('ddmin finds a 1-minimal set', async () => {
        const needed = new Set([2, 9]);
        const { set } = await ddmin(
            Array.from({ length: 16 }, (_, i) => i),
            async (s) => [...needed].every((n) => s.includes(n)),
        );
        expect(set.sort((a, b) => a - b)).toEqual([2, 9]);
    });

    it('ddmin stops with the set so far when the budget runs out', async () => {
        let budget = 2;
        const { set, partial } = await ddmin([1, 2, 3, 4, 5, 6, 7, 8], async (s) =>
            budget-- <= 0 ? null : s.includes(1),
        );
        expect(partial).toBe(true);
        expect(set).toContain(1);
    });
});

function item(overrides: Partial<InventoryItem>): InventoryItem {
    return {
        id: '1',
        name: 'spin',
        type: 'CSSAnimation',
        duration: 1000,
        iterations: 'infinite',
        endless: true,
        playState: 'running',
        properties: ['opacity'],
        selector: '#chat > .mes[mesid="3"] > div.mes_block > div.mes_text > span.custom-x',
        pseudo: null,
        mesid: 3,
        lastMessage: false,
        width: 8,
        height: 8,
        visibleInChat: true,
        rendered: true,
        gate: null,
        compositor: { onCompositor: true, failed: 0, unsupported: [] },
        backendNodeId: 10,
        ...overrides,
    };
}

function subject(role: 'costly' | 'cheap', anim: Partial<InventoryItem>, ancestorBackdrop: string): SubjectSnapshot {
    const defaults = { transform: 'none', 'backdrop-filter': 'none', opacity: '1' };
    return {
        role,
        animation: item(anim),
        layer: {
            layerId: '5',
            owner: 'span',
            own: role === 'costly',
            width: 8,
            height: 8,
            compositingReasons: [],
            paints: role === 'costly' ? 480 : 0,
        },
        layerCount: 30,
        largestLayers: [],
        trace: null,
        ancestors: [
            { label: 'span.custom-x', values: defaults },
            { label: 'div.custom-card', values: { ...defaults, 'backdrop-filter': ancestorBackdrop } },
            { label: 'div#chat', values: defaults },
        ],
        gpu: null,
    };
}

describe('compareSnapshots', () => {
    it('finds a property that differs between costly and cheap runs', () => {
        const runs = [
            subject(
                'costly',
                { name: 'solaMonRec', width: 8, height: 8, properties: ['box-shadow', 'opacity'] },
                'blur(6px)',
            ),
            subject('cheap', { name: 'scHaze', width: 120, height: 40 }, 'none'),
            subject('cheap', { name: 'scStar', width: 16, height: 16, properties: ['transform'] }, 'none'),
            // A second run: the cost moved to another element with the same ancestor property.
            subject('costly', { name: 'solaMonSweep', width: 200, height: 30, properties: ['transform'] }, 'blur(6px)'),
            subject(
                'cheap',
                { name: 'solaMonRec', width: 8, height: 8, properties: ['box-shadow', 'opacity'] },
                'none',
            ),
            subject('cheap', { name: 'scGlow', width: 40, height: 40 }, 'none'),
        ].map((snapshot) => ({ snapshot }));
        const candidates = compareSnapshots(runs);
        const items = candidates.map((c) => c.item);
        expect(items).toContain('ancestor.backdrop-filter');
        expect(candidates.find((c) => c.item === 'ancestor.backdrop-filter')?.costly).toBe('blur(6px)');
        expect(items).toContain('layer.own');
        // The element's own traits differ between the two costly animations, so they aren't candidates.
        expect(items).not.toContain('element.size');
        expect(items).not.toContain('animation.properties');
    });

    it('turns a snapshot into flat items', () => {
        const f = features(
            subject('costly', { gate: '.mes_text .custom-mes:not(.custom-last_mes) .custom-x' }, 'blur(6px)'),
        );
        expect(f['message.unmatchedGate']).toBe('true');
        expect(f['message.last']).toBe('false');
        expect(f['ancestor.backdrop-filter.nearest']).toBe('div.custom-card');
        expect(f['ancestor.transform']).toBe('(none)');
    });
});

describe('trace parsing', () => {
    it('reads a trace too large for Math.max over spread arguments', () => {
        const events: TraceEvent[] = [];
        for (let i = 0; i < 300_000; i++) events.push({ name: 'Other', ph: 'X', ts: 1_000_000 + i * 10, dur: 5 });
        for (let i = 0; i < 120; i++) events.push({ name: 'DrawFrame', ph: 'I', ts: 1_000_000 + i * 25_000 });
        events.push({
            name: 'Paint',
            ph: 'X',
            ts: 1_000_000,
            dur: 3000,
            args: { data: { clip: [0, 0, 10, 0, 10, 20, 0, 20], nodeName: 'SPAN', layerId: 0 } },
        });
        const m = readTrace(JSON.stringify({ traceEvents: events }));
        expect(m.frames).toBeCloseTo(120 / 3, 0);
        expect(m.paint).toBeCloseTo(1, 1);
        const s = summarizeTrace(events);
        expect(s.paintAreaPerFrame).toBe(Math.round(200 / 120));
        expect(s.painted[0]).toMatchObject({ node: 'SPAN', area: 200, count: 1 });
    });

    it('sums the GPU Engine counters of the wanted processes', () => {
        const line =
            'pid_10_luid_0x1_phys_0_eng_0_engtype_3d=12.5;pid_11_luid_0x1_phys_0_eng_0_engtype_3d=40;pid_10_luid_0x1_phys_0_eng_1_engtype_3d=2.5';
        expect(sumGpuCounters(line, new Set([10]))).toBe(15);
        expect(median([3, 1, 2])).toBe(2);
        expect(median([4, 1, 2, 3])).toBe(2.5);
    });
});
