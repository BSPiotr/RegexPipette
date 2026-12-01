// GPU and trace measurement shared by `npm run render-cost` and `npm run gpu-watch`. Developer tools only.
//
// - The `GPU Engine` performance counters are the numbers Task Manager shows in its GPU column.
//   They exist on Windows only. Each instance is one engine of one process, named like
//   `pid_1234_luid_..._phys_0_eng_0_engtype_3D`.
// - The trace metrics come from Chrome's performance trace and work on every platform.

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface TraceMetrics {
    /** Frames the compositor drew, per second (`DrawFrame`). */
    frames: number;
    /** Main-thread paint time, ms per second (`Paint`). */
    paint: number;
    /** Raster time on the raster threads, ms per second (`RasterTask`). */
    raster: number;
    /** Time on the GPU process's main thread, ms per second (`GPUTask`). */
    gpu: number;
}

export interface TraceEvent {
    name: string;
    cat?: string;
    ph: string;
    dur?: number;
    ts: number;
    pid?: number;
    tid?: number;
    id?: string | number;
    id2?: { local?: string; global?: string };
    args?: Record<string, unknown> & { data?: Record<string, unknown> };
}

/** Categories for the trace metrics. */
export const CATEGORIES = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.frame',
    'cc',
    'gpu',
    'viz',
    'benchmark',
];

/** The trace's events, from either of the two JSON shapes Chrome writes. */
export function traceEvents(buffer: Buffer | string): TraceEvent[] {
    const json = JSON.parse(typeof buffer === 'string' ? buffer : buffer.toString('utf8')) as
        { traceEvents: TraceEvent[] } | TraceEvent[];
    return Array.isArray(json) ? json : json.traceEvents;
}

/** The trace's length in seconds, from its first event to the end of its last. */
export function traceSpan(events: TraceEvent[]): number {
    const timed = events.filter((e) => e.ts > 0);
    if (timed.length === 0) return 0;
    let first = Infinity;
    let last = -Infinity;
    for (const e of timed) {
        first = Math.min(first, e.ts);
        last = Math.max(last, e.ts + (e.dur ?? 0));
    }
    return (last - first) / 1e6;
}

/** Sums the trace's events per second of trace. */
export function readTrace(buffer: Buffer | string | TraceEvent[]): TraceMetrics {
    const events = Array.isArray(buffer) ? buffer : traceEvents(buffer);
    const span = traceSpan(events) || 1;
    const sum = (name: string) =>
        events.filter((e) => e.name === name && e.ph === 'X').reduce((n, e) => n + (e.dur ?? 0), 0) / 1000 / span;
    const count = (name: string) =>
        events.filter((e) => e.name === name && (e.ph === 'X' || e.ph === 'I' || e.ph === 'i' || e.ph === 'B')).length /
        span;
    return { frames: count('DrawFrame'), paint: sum('Paint'), raster: sum('RasterTask'), gpu: sum('GPUTask') };
}

/** The process ids of every process started from `executable`, so the GPU counters can be filtered. */
export async function browserPids(executable: string): Promise<number[]> {
    if (process.platform !== 'win32') return [];
    const { stdout } = await run('powershell.exe', [
        '-NoProfile',
        '-Command',
        `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -eq '${executable.replace(/'/g, "''")}' } | ForEach-Object { $_.ProcessId }`,
    ]);
    return stdout.split(/\s+/).filter(Boolean).map(Number);
}

/** Sums one line of `instance=value` pairs for the instances whose pid is in `wanted`. */
export function sumGpuCounters(line: string, wanted: ReadonlySet<number>): number {
    return line.split(';').reduce((sum, part) => {
        const [instance, value] = part.split('=');
        const pid = Number(/pid_(\d+)/.exec(instance ?? '')?.[1]);
        return wanted.has(pid) ? sum + Number(value) : sum;
    }, 0);
}

/** Average 3D engine utilization of the given processes over `n` one-second samples, in percent. */
export async function sampleGpu3d(pids: number[], n: number): Promise<number | null> {
    if (process.platform !== 'win32' || pids.length === 0) return null;
    const script = `$s = Get-Counter -Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage' -SampleInterval 1 -MaxSamples ${n};
$s | ForEach-Object { ($_.CounterSamples | ForEach-Object { "$($_.InstanceName)=$($_.CookedValue)" }) -join ';' }`;
    try {
        const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', script], {
            maxBuffer: 16 * 1024 * 1024,
        });
        const wanted = new Set(pids);
        const totals = stdout
            .split(/\r?\n/)
            .filter((line) => line.trim())
            .map((line) => sumGpuCounters(line, wanted));
        return totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : null;
    } catch {
        return null;
    }
}

export function median(values: readonly number[]): number {
    if (values.length === 0) return NaN;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** One reading of the GPU sampler. Percentages; null where the source isn't available. */
export interface GpuSample {
    /** Milliseconds since the epoch. */
    t: number;
    /** 3D engine use of the browser's GPU process. */
    browser: number | null;
    /** 3D engine use of the Windows compositor, `dwm.exe`. */
    dwm: number | null;
    /** Whole-GPU use from `nvidia-smi`. */
    total: number | null;
}

/**
 * The PowerShell loop behind `GpuSampler`. `Get-Counter` can't sample faster than once a second,
 * so it reads the counters through .NET every `interval` ms. New engine instances (a restarted
 * GPU process) are picked up every 5 s. Each line is `<epoch ms> <browser %> <dwm %>`.
 */
function samplerScript(gpuPid: number, interval: number): string {
    return `$ErrorActionPreference = 'SilentlyContinue'
$gpuPid = ${gpuPid}
$dwmPid = (Get-Process dwm | Select-Object -First 1).Id
if ($null -eq $dwmPid) { $dwmPid = -1 }
[Console]::Out.WriteLine("pids $gpuPid $dwmPid"); [Console]::Out.Flush()
$counters = @{}
function Update-Counters {
    $category = New-Object System.Diagnostics.PerformanceCounterCategory('GPU Engine')
    foreach ($name in $category.GetInstanceNames()) {
        if ($name -notlike '*engtype_3D' -or $counters.ContainsKey($name)) { continue }
        if ($name -match 'pid_(\\d+)_') {
            $p = [int]$Matches[1]
            if ($p -eq $gpuPid -or $p -eq $dwmPid) {
                $c = New-Object System.Diagnostics.PerformanceCounter('GPU Engine', 'Utilization Percentage', $name, $true)
                [void]$c.NextValue()
                $counters[$name] = [pscustomobject]@{ Pid = $p; Counter = $c }
            }
        }
    }
}
Update-Counters
$tick = 0
while ($true) {
    Start-Sleep -Milliseconds ${interval}
    $browser = 0.0; $dwm = 0.0
    foreach ($entry in @($counters.Values)) {
        try { $v = $entry.Counter.NextValue() } catch { $v = 0.0 }
        if ($entry.Pid -eq $gpuPid) { $browser += $v } else { $dwm += $v }
    }
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    [Console]::Out.WriteLine("$now $browser $dwm"); [Console]::Out.Flush()
    $tick++
    if ($tick % [Math]::Max(1, [int](5000 / ${interval})) -eq 0) { Update-Counters }
}
`;
}

/**
 * Samples GPU use every `interval` ms in the background: the browser's GPU process and `dwm.exe`
 * from the `GPU Engine` counters on Windows, and the whole GPU from `nvidia-smi` where installed.
 * On other platforms it records nothing, and `available` stays false.
 */
export class GpuSampler {
    readonly samples: GpuSample[] = [];
    available = false;
    nvidia = false;
    private children: ChildProcess[] = [];
    private lastTotal: { t: number; value: number } | null = null;

    private readonly gpuPid: number | null;
    private readonly interval: number;

    constructor(gpuPid: number | null, interval = 500) {
        this.gpuPid = gpuPid;
        this.interval = interval;
    }

    async start(): Promise<void> {
        if (process.platform === 'win32' && this.gpuPid !== null) {
            // -EncodedCommand, because PowerShell reads a script from stdin one statement at a time
            // and never ran the multi-line loop.
            const encoded = Buffer.from(samplerScript(this.gpuPid, this.interval), 'utf16le').toString('base64');
            const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
                stdio: ['ignore', 'pipe', 'ignore'],
            });
            this.children.push(child);
            const ready = new Promise<void>((resolve) => {
                createInterface({ input: child.stdout }).on('line', (line) => {
                    if (line.startsWith('pids')) {
                        this.available = true;
                        resolve();
                        return;
                    }
                    const [t, browser, dwm] = line.trim().split(/\s+/).map(Number);
                    if (!Number.isFinite(t)) return;
                    const total =
                        this.lastTotal && Math.abs(this.lastTotal.t - Date.now()) < this.interval * 3
                            ? this.lastTotal.value
                            : null;
                    this.samples.push({ t: t!, browser: browser ?? null, dwm: dwm ?? null, total });
                    if (this.samples.length > 20_000) this.samples.splice(0, 10_000);
                });
                child.on('exit', () => resolve());
            });
            await Promise.race([ready, new Promise((r) => setTimeout(r, 15_000))]);
        }
        await this.startNvidia();
    }

    private async startNvidia(): Promise<void> {
        try {
            await run('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits']);
        } catch {
            return;
        }
        const child = spawn(
            'nvidia-smi',
            ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits', `-lms`, String(this.interval)],
            {
                stdio: ['ignore', 'pipe', 'ignore'],
            },
        );
        this.children.push(child);
        this.nvidia = true;
        createInterface({ input: child.stdout }).on('line', (line) => {
            const value = Number(line.trim());
            // With several GPUs, nvidia-smi prints one line per GPU. The busiest one counts.
            if (!Number.isFinite(value)) return;
            const now = Date.now();
            this.lastTotal =
                this.lastTotal && now - this.lastTotal.t < this.interval / 2
                    ? { t: now, value: Math.max(this.lastTotal.value, value) }
                    : { t: now, value };
            if (!this.available) this.samples.push({ t: now, browser: null, dwm: null, total: this.lastTotal.value });
        });
    }

    /** The samples taken between `from` and `to`, in epoch ms. */
    between(from: number, to: number): GpuSample[] {
        return this.samples.filter((s) => s.t >= from && s.t <= to);
    }

    latest(): GpuSample | null {
        return this.samples.at(-1) ?? null;
    }

    stop(): void {
        for (const child of this.children) child.kill();
        this.children = [];
    }
}

/** The median of one field over a list of samples, or null when no sample has it. */
export function medianOf(samples: readonly GpuSample[], key: 'browser' | 'dwm' | 'total'): number | null {
    const values = samples.map((s) => s[key]).filter((v): v is number => v !== null && Number.isFinite(v));
    return values.length ? median(values) : null;
}
