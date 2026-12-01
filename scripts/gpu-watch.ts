// Finds the animation behind SillyTavern's GPU load in a real tab. A developer tool; see docs/gpu-watch.md.
//
// It attaches to a Chrome or Edge window started with a debugging port, finds the tab with
// SillyTavern's `#chat`, and measures GPU use while it pauses and resumes animations. It never
// clicks, types or changes settings. Every pause and every added style sheet is undone before it
// exits, also on Ctrl+C and on errors.
//
// Run: npm run gpu-watch -- [--port 9222] [--tab <n>] [--watch | --inventory | --try <css>...]
//      [--repeat <n>] [--settle 2] [--window 4] [--interval 0.5] [--confirm 3]
//      [--metric browser|dwm|total|browser+dwm|paint] [--out <folder>] [--compare <folder>...]

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { chromium, type Browser } from '@playwright/test';
import { compareSnapshots, subjectsOf, type RunRecord, type SubjectSnapshot } from './lib/gpu-compare.ts';
import { compareMarkdown, inventoryLines, itemLabel, runMarkdown, searchLines } from './lib/gpu-report.ts';
import { searchCostly, type SearchIO, type SearchResult } from './lib/gpu-search.ts';
import { GpuSampler, median, medianOf, readTrace } from './lib/gpu.ts';
import {
    findTabs,
    gpuProcessId,
    StTab,
    summarizeTrace,
    TRACE_CATEGORIES_FRAMES,
    TRACE_CATEGORIES_FULL,
    TRACE_CATEGORIES_PAINT,
    type Inventory,
} from './lib/st-tab.ts';

const ROOT = resolve(import.meta.dirname, '..');

type Metric = 'browser' | 'dwm' | 'total' | 'browser+dwm' | 'paint';

const METRIC_NAMES: Record<Metric, string> = {
    browser: "3D engine use of the browser's GPU process",
    dwm: '3D engine use of dwm.exe',
    total: 'whole-GPU use from nvidia-smi',
    'browser+dwm': "3D engine use of the browser's GPU process plus dwm.exe",
    paint: 'main-thread paint time from the trace, in ms per second',
};

export interface Options {
    port: number;
    tab: number | null;
    watch: boolean;
    inventory: boolean;
    tries: string[];
    repeat: number;
    settle: number;
    window: number;
    interval: number;
    confirm: number;
    metric: Metric | null;
    out: string;
    compare: string[];
}

export function parseOptions(argv: string[]): Options {
    const value = (name: string) => {
        const i = argv.indexOf(`--${name}`);
        return i === -1 ? undefined : argv[i + 1];
    };
    const values = (name: string) =>
        argv.flatMap((a, i) => (a === `--${name}` && argv[i + 1] !== undefined ? [argv[i + 1]!] : []));
    const number = (name: string, fallback: number) => {
        const v = value(name);
        const n = v === undefined ? fallback : Number(v);
        if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} needs a number, got ${v}.`);
        return n;
    };
    // --compare takes every folder after it, up to the next option.
    const compare: string[] = [];
    const compareAt = argv.indexOf('--compare');
    if (compareAt !== -1) {
        for (const a of argv.slice(compareAt + 1)) {
            if (a.startsWith('--')) break;
            compare.push(a);
        }
    }
    return {
        port: number('port', 9222),
        tab: value('tab') === undefined ? null : number('tab', 1),
        watch: argv.includes('--watch'),
        inventory: argv.includes('--inventory'),
        tries: values('try'),
        repeat: Math.max(1, Math.round(number('repeat', 1))),
        settle: number('settle', 2),
        window: number('window', 4),
        interval: number('interval', 0.5),
        confirm: Math.max(1, Math.round(number('confirm', 3))),
        metric: (value('metric') as Metric | undefined) ?? null,
        out: resolve(value('out') ?? join(ROOT, 'examples', 'private', 'gpu-watch')),
        compare,
    };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (n: number | null | undefined) =>
    n === null || n === undefined || !Number.isFinite(n) ? '   -  ' : `${n.toFixed(1).padStart(5)}%`;

/** A folder name from the local date and time, safe on Windows. */
function stamp(d = new Date()): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

/** Measures the load for the search, the snapshots and `--try`. */
class Meter {
    readonly tab: StTab;
    readonly sampler: GpuSampler;
    readonly opts: Options;
    readonly metric: Metric;

    constructor(tab: StTab, sampler: GpuSampler, opts: Options) {
        this.tab = tab;
        this.sampler = sampler;
        this.opts = opts;
        this.metric = opts.metric ?? (sampler.available ? 'browser' : sampler.nvidia ? 'total' : 'paint');
    }

    private count = 0;

    async measure(): Promise<{ samples: number[]; extra: Record<string, number | null> }> {
        // For e2e/gpu-watch.spec.ts: fail on the nth measurement, to check the cleanup after an error.
        if (process.env.GPU_WATCH_FAIL_AT === String(++this.count))
            throw new Error(`Test failure at measurement ${this.count}.`);
        await sleep(this.opts.settle * 1000);
        const from = Date.now();
        const events = await this.tab.trace(
            this.metric === 'paint' ? TRACE_CATEGORIES_PAINT : TRACE_CATEGORIES_FRAMES,
            () => sleep(this.opts.window * 1000),
        );
        const window = this.sampler.between(from, Date.now());
        const trace = readTrace(events);
        const extra = {
            browser: medianOf(window, 'browser'),
            dwm: medianOf(window, 'dwm'),
            total: medianOf(window, 'total'),
            frames: trace.frames,
            paint: this.metric === 'paint' ? trace.paint : null,
        };
        let samples: number[];
        if (this.metric === 'paint') samples = [trace.paint];
        else if (this.metric === 'browser+dwm')
            samples = window.filter((s) => s.browser !== null && s.dwm !== null).map((s) => s.browser! + s.dwm!);
        else {
            const key = this.metric;
            samples = window.map((s) => s[key]).filter((v): v is number => v !== null);
        }
        if (samples.length === 0) samples = [NaN];
        return { samples, extra };
    }
}

/** The state that has to be undone on exit. */
const live: { tab: StTab | null; sampler: GpuSampler | null } = { tab: null, sampler: null };

async function cleanup(): Promise<void> {
    const { tab, sampler } = live;
    live.tab = null;
    live.sampler = null;
    sampler?.stop();
    if (tab) await tab.cleanup();
}

async function ask(question: string): Promise<string> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        return await rl.question(question);
    } finally {
        rl.close();
    }
}

async function pickTab(browser: Browser, opts: Options) {
    const tabs = await findTabs(browser);
    if (tabs.length === 0)
        throw new Error(
            "No tab has SillyTavern's #chat. Open SillyTavern and a chat in the window started with the debugging port.",
        );
    if (tabs.length === 1) return tabs[0]!;
    if (opts.tab !== null) {
        const tab = tabs[opts.tab - 1];
        if (!tab) throw new Error(`--tab ${opts.tab}: there are only ${tabs.length} SillyTavern tabs.`);
        return tab;
    }
    console.log('More than one tab has SillyTavern open:');
    tabs.forEach((t, i) => console.log(`  ${i + 1}. ${t.title} (${t.url})`));
    const answer = Number(await ask('Which one? '));
    const tab = tabs[answer - 1];
    if (!tab) throw new Error('No such tab.');
    return tab;
}

async function attach(browser: Browser, opts: Options): Promise<StTab> {
    const chosen = await pickTab(browser, opts);
    const tab = await StTab.attach(browser, chosen.page);
    live.tab = tab;
    return tab;
}

/** `--watch`: a live line, no search. */
async function watchLoop(tab: StTab, sampler: GpuSampler): Promise<void> {
    if (!sampler.available && !sampler.nvidia)
        console.log("GPU use isn't available on this platform. Only frames per second are shown.");
    console.log('GPU process | dwm.exe | whole GPU | frames per second. Press Ctrl+C to stop.');
    const latest: { frames: number | null } = { frames: null };
    let stop = false;
    const traceLoop = (async () => {
        while (!stop) {
            try {
                latest.frames = readTrace(await tab.trace(TRACE_CATEGORIES_FRAMES, () => sleep(2000))).frames;
            } catch {
                latest.frames = null;
                await sleep(500);
            }
        }
    })();
    process.once('SIGINT', () => {
        stop = true;
    });
    while (!stop) {
        await sleep(500);
        const s = sampler.latest();
        process.stdout.write(
            `\r${pct(s?.browser)} | ${pct(s?.dwm)} | ${pct(s?.total)} | ${latest.frames === null ? '  -' : latest.frames.toFixed(0).padStart(3)} /s   `,
        );
    }
    await traceLoop;
    process.stdout.write('\n');
}

/** The search, the snapshots and the saved report for one run. */
async function searchRun(
    tab: StTab,
    sampler: GpuSampler,
    opts: Options,
    folder: string,
    index: number,
): Promise<RunRecord> {
    const meter = new Meter(tab, sampler, opts);
    console.log(`The search measures ${METRIC_NAMES[meter.metric]}.`);
    if (meter.metric === 'paint' && !opts.metric)
        console.log("GPU use isn't available here, so it uses the trace instead.");
    const startedAt = new Date().toISOString();
    const state = await tab.state();
    const inv = await tab.inventory();
    for (const line of inventoryLines(inv)) console.log(line);
    const byId = new Map(inv.items.map((a) => [a.id, a]));
    const scope = inv.items.filter((a) => a.endless && a.playState === 'running').map((a) => a.id);
    console.log('');
    console.log(
        `Searching ${scope.length} endless animations. Each step waits ${opts.settle} s, then measures for ${opts.window} s.`,
    );
    const io: SearchIO = {
        setRunning: (running) => tab.setRunning(scope, running),
        measure: () => meter.measure(),
        log: (line) => console.log(`  ${line}`),
    };
    const result = await searchCostly(io, scope, { confirmRounds: opts.confirm });
    console.log('');
    for (const line of searchLines(result, byId)) console.log(line);

    const snapshots = result.kind === 'found' ? await snapshot(tab, meter, scope, result, inv) : [];
    const run: RunRecord = {
        version: 1,
        startedAt,
        tab: { title: await tab.page.title(), url: tab.page.url() },
        state,
        options: { ...opts, metric: meter.metric },
        inventory: {
            total: inv.items.length,
            endless: scope.length,
            endlessInOlder: inv.endlessInOlder,
            domCount: inv.domCount,
            gates: inv.gates,
            items: inv.items,
        },
        search: result,
        snapshots,
    };
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `run-${index}.json`), JSON.stringify(run, null, 4));
    writeFileSync(join(folder, `run-${index}.md`), runMarkdown(run, result, inv));
    console.log(`Saved ${join(folder, `run-${index}.md`)}`);
    return run;
}

/** Snapshots of the costly animations and 2 cheap endless ones. */
async function snapshot(
    tab: StTab,
    meter: Meter,
    scope: string[],
    result: Extract<SearchResult, { kind: 'found' }>,
    inv: Inventory,
): Promise<SubjectSnapshot[]> {
    const byId = new Map(inv.items.map((a) => [a.id, a]));
    // Cheap: paused in a halving step that didn't lower the load, or else any other endless one.
    const knownCheap = result.steps.filter((s) => s.phase === 'halving' && !s.low).flatMap((s) => s.tested);
    const others = scope.filter((id) => !result.keys.includes(id));
    const cheap: string[] = [];
    for (const id of [...knownCheap, ...others]) {
        if (cheap.length === 2) break;
        const a = byId.get(id);
        if (!a || cheap.includes(id) || cheap.some((c) => byId.get(c)?.name === a.name)) continue;
        cheap.push(id);
    }
    for (const id of others) if (cheap.length < 2 && !cheap.includes(id)) cheap.push(id);

    const subjects: { id: string; role: 'costly' | 'cheap' }[] = [
        ...result.keys.map((id) => ({ id, role: 'costly' as const })),
        ...cheap.map((id) => ({ id, role: 'cheap' as const })),
    ];
    const out: SubjectSnapshot[] = [];
    console.log('');
    console.log('Snapshots:');
    for (const { id, role } of subjects) {
        const item = byId.get(id);
        if (!item) continue;
        console.log(`  ${role}: ${itemLabel(item)}`);
        // A costly set runs together. Every other subject runs alone.
        const running = role === 'costly' && result.keys.length > 1 ? new Set(result.keys) : new Set([id]);
        await tab.setRunning(scope, running);
        await sleep(meter.opts.settle * 1000);
        const from = Date.now();
        const layers = await tab.layerReport(item, meter.opts.window * 1000);
        const window = meter.sampler.between(from, Date.now());
        const gpu =
            meter.metric === 'paint'
                ? null
                : median(
                      window
                          .map((s) =>
                              meter.metric === 'browser+dwm'
                                  ? (s.browser ?? 0) + (s.dwm ?? 0)
                                  : s[meter.metric as 'browser'],
                          )
                          .filter((v): v is number => v !== null),
                  );
        const trace = summarizeTrace(await tab.trace(TRACE_CATEGORIES_FULL, () => sleep(3000)));
        const ancestors = await tab.ancestors(item);
        out.push({
            role,
            animation: item,
            layer: layers.layer,
            layerCount: layers.count,
            largestLayers: layers.largest,
            trace,
            ancestors,
            gpu: Number.isFinite(gpu) ? gpu : null,
        });
    }
    await tab.setRunning(scope, new Set(scope));
    return out;
}

/** `--try`: the load with the CSS, then without it. */
async function tryCss(tab: StTab, sampler: GpuSampler, opts: Options, folder: string): Promise<void> {
    const meter = new Meter(tab, sampler, opts);
    const results: {
        css: string;
        with: number;
        without: number;
        extraWith: Record<string, number | null>;
        extraWithout: Record<string, number | null>;
    }[] = [];
    for (const css of opts.tries) {
        console.log(`Trying: ${css}`);
        const handle = await tab.addCss(css);
        let withCss;
        try {
            withCss = await meter.measure();
        } finally {
            await tab.removeCss(handle);
        }
        const without = await meter.measure();
        const w = median(withCss.samples);
        const wo = median(without.samples);
        console.log(`  with the CSS ${pct(w)}, after removing it ${pct(wo)} (${meter.metric})`);
        results.push({ css, with: w, without: wo, extraWith: withCss.extra, extraWithout: without.extra });
    }
    mkdirSync(folder, { recursive: true });
    writeFileSync(
        join(folder, 'try.json'),
        JSON.stringify({ startedAt: new Date().toISOString(), metric: meter.metric, results }, null, 4),
    );
    const md = [
        '# GPU watch --try',
        '',
        `Measured: ${meter.metric}`,
        '',
        '| CSS | with | without |',
        '|---|---:|---:|',
        ...results.map((r) => `| \`${r.css.replace(/\|/g, '\\|')}\` | ${pct(r.with)} | ${pct(r.without)} |`),
    ];
    writeFileSync(join(folder, 'try.md'), md.join('\n') + '\n');
    console.log(`Saved ${join(folder, 'try.md')}`);
}

function compareRuns(runs: RunRecord[], folder: string): void {
    const candidates = compareSnapshots(subjectsOf(runs));
    console.log('');
    console.log('Candidate cause, the items the same for every costly animation and different for every cheap one:');
    if (candidates.length === 0) console.log('  none');
    for (const c of candidates) console.log(`  ${c.item} = ${c.costly}   (cheap: ${c.cheap.join(' / ')})`);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'compare.json'), JSON.stringify(candidates, null, 4));
    writeFileSync(join(folder, 'compare.md'), compareMarkdown(candidates, runs));
    console.log(`Saved ${join(folder, 'compare.md')}`);
}

function loadRuns(folders: string[]): RunRecord[] {
    return folders.flatMap((f) =>
        readdirSync(f)
            .filter((n) => /^run-\d+\.json$/.test(n))
            .map((n) => JSON.parse(readFileSync(join(f, n), 'utf8')) as RunRecord),
    );
}

export async function main(argv = process.argv.slice(2)): Promise<void> {
    const opts = parseOptions(argv);
    if (opts.compare.length) {
        compareRuns(loadRuns(opts.compare), join(opts.out, `${stamp()} compare`));
        return;
    }
    const onSignal = () => {
        void cleanup().finally(() => process.exit(130));
    };
    if (!opts.watch) process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);

    let browser: Browser;
    try {
        browser = await chromium.connectOverCDP(`http://localhost:${opts.port}`);
    } catch {
        throw new Error(
            `Nothing answers on port ${opts.port}. Start Chrome or Edge with --remote-debugging-port=${opts.port}; see docs/gpu-watch.md.`,
        );
    }
    const folder = join(opts.out, stamp());
    try {
        let tab = await attach(browser, opts);
        const sampler = new GpuSampler(await gpuProcessId(browser), opts.interval * 1000);
        live.sampler = sampler;
        await sampler.start();
        if (!sampler.available)
            console.log(
                "GPU use isn't available on this platform, or the GPU Engine counters are missing. The trace metrics still work.",
            );
        if (opts.watch) return await watchLoop(tab, sampler);
        if (opts.inventory) {
            for (const line of inventoryLines(await tab.inventory())) console.log(line);
            return;
        }
        if (opts.tries.length) return await tryCss(tab, sampler, opts, folder);
        const runs: RunRecord[] = [];
        for (let i = 1; i <= opts.repeat; i++) {
            if (i > 1) {
                await tab.cleanup();
                live.tab = null;
                await ask(
                    `\nRun ${i} of ${opts.repeat}. Reload SillyTavern, open the same chat, wait until Task Manager shows the GPU load, then press Enter.`,
                );
                tab = await attach(browser, opts);
            }
            console.log(`\nRun ${i} of ${opts.repeat}`);
            runs.push(await searchRun(tab, sampler, opts, folder, i));
        }
        if (runs.length > 1) compareRuns(runs, folder);
    } finally {
        await cleanup();
    }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
    main().then(
        () => process.exit(0),
        async (error: unknown) => {
            await cleanup();
            console.error(error instanceof Error ? error.message : error);
            process.exit(1);
        },
    );
}
