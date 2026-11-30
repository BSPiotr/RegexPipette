// Measures what each endless CSS animation in a preview costs the browser. A developer tool.
//
// Opens the app in headed Chromium through Playwright, loads a preset and a chat, and waits for
// the Display preview. Then, for each endless animation in the message, it pauses every other
// one and records a Chrome performance trace with that one running alone. It also records one
// trace with every animation paused, and one with all of them running.
//
// For each case it reports, per second of trace:
// - frames: frames the compositor drew (`DrawFrame`)
// - paint: main-thread paint time (`Paint`)
// - raster: raster time on the raster threads (`RasterTask`)
// - gpu: time on the GPU process's main thread (`GPUTask`), which is the CPU side of the GPU work
// - gpu3d (Windows only): the 3D engine utilization of the browser's processes, in percent, from
//   the `GPU Engine` performance counters that Task Manager shows. This is the GPU's own load,
//   which no trace event records.
//
// Run: npm run render-cost -- [--preset <file>] [--chat <file>] [--message <index>] [--seconds <n>]
//      [--scale <device pixel ratio>] [--open]
// The defaults are Sola and its Flux chat from examples/private/, at a device pixel ratio of 1.
// `--scale 2` draws at twice the pixels, as on a 4K screen. `--open` opens every <details> in
// the message first, so animations inside closed cards run too.

import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Frame, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { PRIVATE_DIR, findPrivate } from '../tests/helpers.ts';

const run = promisify(execFile);

function arg(name: string): string | undefined {
    const i = process.argv.indexOf(`--${name}`);
    return i === -1 ? undefined : process.argv[i + 1];
}

const preset = arg('preset') ?? findPrivate('sola');
const chat =
    arg('chat') ??
    (() => {
        try {
            const name = readdirSync(PRIVATE_DIR).find((f) => /^flux.*sola\.jsonl$/i.test(f));
            return name ? join(PRIVATE_DIR, name) : undefined;
        } catch {
            return undefined;
        }
    })();
const messageIndex = arg('message');
const seconds = Number(arg('seconds') ?? 4);
const scale = Number(arg('scale') ?? 1);
const openAll = process.argv.includes('--open');

if (!preset || !chat) {
    console.log('Give --preset and --chat, or put Sola and its Flux chat in examples/private/.');
    process.exit(0);
}

interface Metrics {
    frames: number;
    paint: number;
    raster: number;
    gpu: number;
    gpu3d: number | null;
}

interface TraceEvent {
    name: string;
    ph: string;
    dur?: number;
    ts: number;
}

const CATEGORIES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.frame',
    'cc',
    'gpu',
    'viz',
    'benchmark',
];

/** Sums the trace's events per second of trace. */
function readTrace(buffer: Buffer): Omit<Metrics, 'gpu3d'> {
    const json = JSON.parse(buffer.toString('utf8')) as { traceEvents: TraceEvent[] } | TraceEvent[];
    const events = Array.isArray(json) ? json : json.traceEvents;
    const timed = events.filter((e) => e.ts > 0);
    const span = (Math.max(...timed.map((e) => e.ts + (e.dur ?? 0))) - Math.min(...timed.map((e) => e.ts))) / 1e6;
    const sum = (name: string) => events.filter((e) => e.name === name && e.ph === 'X').reduce((n, e) => n + (e.dur ?? 0), 0) / 1000 / span;
    const count = (name: string) => events.filter((e) => e.name === name && (e.ph === 'X' || e.ph === 'I' || e.ph === 'i' || e.ph === 'B')).length / span;
    return { frames: count('DrawFrame'), paint: sum('Paint'), raster: sum('RasterTask'), gpu: sum('GPUTask') };
}

/** The process ids of the Chromium that Playwright runs, so the GPU counters can be filtered. */
async function browserPids(executable: string): Promise<number[]> {
    if (process.platform !== 'win32') return [];
    const { stdout } = await run('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${executable.replace(/'/g, "''")}' } | ForEach-Object { $_.ProcessId }`,
    ]);
    return stdout.split(/\s+/).filter(Boolean).map(Number);
}

/** Average 3D engine utilization of the given processes over `n` one-second samples, in percent. */
async function sampleGpu3d(pids: number[], n: number): Promise<number | null> {
    if (process.platform !== 'win32' || pids.length === 0) return null;
    const script = `$s = Get-Counter -Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${n};
$s | ForEach-Object { ($_.CounterSamples | ForEach-Object { "$($_.InstanceName)=$($_.CookedValue)" }) -join ';' }`;
    try {
        const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', script], { maxBuffer: 16 * 1024 * 1024 });
        const wanted = new Set(pids);
        const totals = stdout
            .split(/\r?\n/)
            .filter((line) => line.trim())
            .map((line) =>
                line.split(';').reduce((sum, part) => {
                    const [instance, value] = part.split('=');
                    const pid = Number(/pid_(\d+)/.exec(instance ?? '')?.[1]);
                    return wanted.has(pid) ? sum + Number(value) : sum;
                }, 0),
            );
        return totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : null;
    } catch {
        return null;
    }
}

/** The preview frame, once it has rendered a message. */
async function previewFrame(page: Page): Promise<Frame> {
    const handle = await page.waitForSelector('iframe[title="Display preview"]');
    const frame = (await handle.contentFrame())!;
    await frame.waitForSelector('.mes_text *', { timeout: 60_000 });
    return frame;
}

interface Endless {
    index: number;
    name: string;
    element: string;
}

/** Endless CSS animations in the frame, in document order. One-time animations are finished. */
async function endlessAnimations(frame: Frame): Promise<Endless[]> {
    return frame.evaluate(() => {
        const label = (el: Element | null) => (el ? el.tagName.toLowerCase() + [...el.classList].map((c) => `.${c.replace(/^custom-/, '')}`).join('') : '?');
        const out: { index: number; name: string; element: string }[] = [];
        document.getAnimations().forEach((a, index) => {
            const anim = a as CSSAnimation;
            const effect = anim.effect as KeyframeEffect | null;
            if (effect?.getTiming().iterations === Infinity) out.push({ index, name: anim.animationName ?? '(script)', element: label(effect.target) });
            else if (effect) anim.finish();
        });
        return out;
    });
}

/** Lets only the animations at `running` play. The rest are paused where they are. */
async function playOnly(frame: Frame, running: number[]): Promise<void> {
    await frame.evaluate((keep) => {
        document.getAnimations().forEach((a, i) => {
            if ((a.effect as KeyframeEffect | null)?.getTiming().iterations !== Infinity) return;
            if (keep.includes(i)) a.play();
            else a.pause();
        });
    }, running);
}

async function main(): Promise<void> {
    // Only the app's own page is scanned for dependencies, not the SillyTavern clone.
    const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: 'error', optimizeDeps: { entries: ['index.html'] } });
    await server.listen();
    const address = server.httpServer!.address();
    const port = typeof address === 'object' && address ? address.port : 5173;
    const browser = await chromium.launch({ headless: false });
    try {
        const page = await browser.newPage({ viewport: { width: 1700, height: 1000 }, deviceScaleFactor: scale });
        page.on('dialog', (d) => void d.accept());
        await page.goto(`http://localhost:${port}/`);
        await page.getByRole('button', { name: 'Clear session' }).click();
        await page.reload();
        await page.getByLabel('Open preset', { exact: true }).setInputFiles(preset!);
        await page.getByLabel('Open chat', { exact: true }).setInputFiles(chat!);
        if (messageIndex !== undefined) await page.locator(`[data-message-index="${messageIndex}"]`).click();
        const frame = await previewFrame(page);
        if (openAll) await frame.evaluate(() => document.querySelectorAll('.mes_text details').forEach((d) => d.setAttribute('open', '')));
        // The app's timing check runs in workers after the first run. Let it finish first.
        await page.waitForTimeout(15_000);
        const list = await endlessAnimations(frame);
        console.log(`${list.length} endless animations. ${seconds} s per case, device pixel ratio ${scale}${openAll ? ', every <details> open' : ''}.`);
        const pids = await browserPids(chromium.executablePath());

        const measure = async (running: number[]): Promise<Metrics> => {
            await playOnly(frame, running);
            await page.waitForTimeout(1000);
            await browser.startTracing(page, { categories: CATEGORIES });
            const [gpu3d] = await Promise.all([sampleGpu3d(pids, seconds), page.waitForTimeout(seconds * 1000)]);
            const trace = await browser.stopTracing();
            return { ...readTrace(trace), gpu3d };
        };

        const rows: { label: string; m: Metrics }[] = [];
        rows.push({ label: 'all paused', m: await measure([]) });
        for (const a of list) rows.push({ label: `${a.name} on ${a.element}`, m: await measure([a.index]) });
        rows.push({ label: 'all running', m: await measure(list.map((a) => a.index)) });

        const f = (n: number) => n.toFixed(1).padStart(7);
        console.log(`${'case'.padEnd(60)} ${'frames'.padStart(7)} ${'paint'.padStart(7)} ${'raster'.padStart(7)} ${'gpu'.padStart(7)} ${'gpu3d %'.padStart(7)}`);
        console.log(`${''.padEnd(60)} ${'per s'.padStart(7)} ${'ms/s'.padStart(7)} ${'ms/s'.padStart(7)} ${'ms/s'.padStart(7)}`);
        for (const { label, m } of rows) {
            console.log(`${label.slice(0, 60).padEnd(60)} ${f(m.frames)} ${f(m.paint)} ${f(m.raster)} ${f(m.gpu)} ${m.gpu3d === null ? '      -' : f(m.gpu3d)}`);
        }
    } finally {
        await browser.close();
        await server.close();
    }
}

await main();
