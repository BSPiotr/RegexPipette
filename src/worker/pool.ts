// A long-lived pipeline worker for the app.
// One worker stays running between runs, and a spare is started ahead of time. A regex can't
// be stopped from inside the thread that runs it, so on a timeout, or when a newer run cancels
// a busy one, the pool ends that worker and the spare takes over at once. A new spare then
// starts in the background.

import type { PipelineContext, RegexScript, ScriptResult } from '../core/index.ts';
import {
    expandResult,
    type RunRequest,
    type TaskSpec,
    type TaskValues,
    type WorkerMessage,
    type WorkerPipelineOptions,
} from './protocol.ts';
import { DEFAULT_TIME_LIMIT_MS, type SupervisedResult, type WorkerFactory, type WorkerHandle } from './supervisor.ts';

export class RunCancelledError extends Error {
    override name = 'RunCancelledError';
    constructor() {
        super('A newer run replaced this one.');
    }
}

export class TaskTimeoutError extends Error {
    override name = 'TaskTimeoutError';
    constructor(ms: number) {
        super(`The script hit the ${ms} ms time limit.`);
    }
}

interface PooledWorker {
    handle: WorkerHandle;
    ready: Promise<void>;
    /** Receives messages for the request in flight. */
    listener: ((message: WorkerMessage) => void) | null;
    failed: ((error: unknown) => void) | null;
    /** An error the worker raised with no request in flight, such as a failed load or a crash while idle. */
    dead: Error | null;
}

export interface PoolRunOptions {
    onScriptResult?: (result: ScriptResult) => void;
}

export class PipelineWorkerPool {
    private active: PooledWorker;
    private spare: PooledWorker;
    private current: { cancel: () => void } | null = null;
    /** Number of workers started, for tests and diagnostics. */
    started = 0;

    private readonly createWorker: WorkerFactory;
    private readonly timeLimitMs: number;

    constructor(createWorker: WorkerFactory, timeLimitMs = DEFAULT_TIME_LIMIT_MS) {
        this.createWorker = createWorker;
        this.timeLimitMs = timeLimitMs;
        this.active = this.spawn();
        this.spare = this.spawn();
    }

    private spawn(): PooledWorker {
        const handle = this.createWorker();
        this.started++;
        let markReady!: () => void;
        let markFailed!: (error: Error) => void;
        const pooled: PooledWorker = {
            handle,
            ready: new Promise<void>((resolve, reject) => {
                markReady = resolve;
                markFailed = reject;
            }),
            listener: null,
            failed: null,
            dead: null,
        };
        // A spare that fails before anyone waits on it must not report an unhandled rejection.
        pooled.ready.catch(() => {});
        handle.onMessage((message) => {
            if (message.type === 'ready') markReady();
            else pooled.listener?.(message);
        });
        handle.onError((error) => {
            if (pooled.failed) return pooled.failed(error);
            pooled.dead = error instanceof Error ? error : new Error(String(error));
            markFailed(pooled.dead);
        });
        return pooled;
    }

    /** Ends the active worker and puts the spare in its place. */
    private replaceActive(): void {
        this.active.handle.terminate();
        this.active = this.spare;
        this.spare = this.spawn();
    }

    /**
     * The active worker, replaced once if it died while idle. When the replacement is dead too,
     * its `ready` rejects, so the caller gets the error and doesn't wait forever.
     */
    private liveWorker(): PooledWorker {
        if (this.active.dead) this.replaceActive();
        return this.active;
    }

    /** Runs the pipeline. A run that is still going when a newer one starts rejects with RunCancelledError. */
    async run(
        scripts: RegexScript[],
        input: string,
        context: PipelineContext,
        options: WorkerPipelineOptions,
        { onScriptResult }: PoolRunOptions = {},
    ): Promise<SupervisedResult> {
        this.current?.cancel();
        let cancelled = false;
        let cancelAttempt: (() => void) | null = null;
        const token = {
            cancel: () => {
                cancelled = true;
                cancelAttempt?.();
            },
        };
        this.current = token;

        const startedAt = Date.now();
        const timedOut = [...(options.timedOut ?? [])];
        let resume = options.resume;
        try {
            for (;;) {
                const worker = this.liveWorker();
                await worker.ready;
                if (cancelled) throw new RunCancelledError();
                const results = [...(resume?.results ?? [])];
                const request: RunRequest = {
                    type: 'run',
                    scripts,
                    input,
                    context,
                    options: { ...options, timedOut, ...(resume ? { resume } : {}) },
                };
                const outcome = await new Promise<
                    { kind: 'done'; summary: Extract<WorkerMessage, { type: 'done' }>['summary'] } | { kind: 'timeout'; index: number }
                >((resolve, reject) => {
                    let timer: ReturnType<typeof setTimeout> | undefined;
                    const finish = () => {
                        if (timer) clearTimeout(timer);
                        worker.listener = null;
                        worker.failed = null;
                        cancelAttempt = null;
                    };
                    cancelAttempt = () => {
                        finish();
                        // The worker may be inside a regex, so it can't take the next run.
                        this.replaceActive();
                        reject(new RunCancelledError());
                    };
                    worker.failed = (error) => {
                        finish();
                        this.replaceActive();
                        reject(error instanceof Error ? error : new Error(String(error)));
                    };
                    worker.listener = (message) => {
                        switch (message.type) {
                            case 'reused':
                                results.length = message.count;
                                break;
                            case 'start':
                                if (timer) clearTimeout(timer);
                                timer = setTimeout(() => {
                                    finish();
                                    this.replaceActive();
                                    resolve({ kind: 'timeout', index: message.index });
                                }, this.timeLimitMs);
                                break;
                            case 'result': {
                                if (timer) clearTimeout(timer);
                                timer = undefined;
                                const previous = results.at(-1);
                                const full = expandResult(message.result, previous ? previous.output : input);
                                results.push(full);
                                if (!cancelled) onScriptResult?.(full);
                                break;
                            }
                            case 'done':
                                finish();
                                resolve({ kind: 'done', summary: message.summary });
                                break;
                            case 'error':
                                finish();
                                reject(new Error(message.message));
                                break;
                        }
                    };
                    worker.handle.post(request);
                });

                // A newer run can cancel this one after `done` arrived but before this line runs.
                if (cancelled) throw new RunCancelledError();
                if (outcome.kind === 'done') {
                    return {
                        ...outcome.summary,
                        input,
                        output: results.at(-1)?.output ?? input,
                        results,
                        totalMs: results.reduce((sum, r) => sum + r.durationMs, 0),
                        wallMs: Date.now() - startedAt,
                    };
                }
                timedOut.push(outcome.index);
                resume = { fromIndex: outcome.index, results };
            }
        } finally {
            if (this.current === token) this.current = null;
        }
    }

    /**
     * Runs one task, such as a single script on one input. A newer run or task on this pool
     * cancels it. Rejects with TaskTimeoutError after `timeoutMs`.
     */
    async task<K extends TaskSpec['kind']>(task: Extract<TaskSpec, { kind: K }>, timeoutMs = this.timeLimitMs): Promise<TaskValues[K]> {
        this.current?.cancel();
        let cancelled = false;
        let cancelAttempt: (() => void) | null = null;
        const token = {
            cancel: () => {
                cancelled = true;
                cancelAttempt?.();
            },
        };
        this.current = token;
        try {
            const worker = this.liveWorker();
            await worker.ready;
            if (cancelled) throw new RunCancelledError();
            const value = await new Promise<TaskValues[K]>((resolve, reject) => {
                const finish = () => {
                    clearTimeout(timer);
                    worker.listener = null;
                    worker.failed = null;
                    cancelAttempt = null;
                };
                const timer = setTimeout(() => {
                    finish();
                    this.replaceActive();
                    reject(new TaskTimeoutError(timeoutMs));
                }, timeoutMs);
                cancelAttempt = () => {
                    finish();
                    this.replaceActive();
                    reject(new RunCancelledError());
                };
                worker.failed = (error) => {
                    finish();
                    this.replaceActive();
                    reject(error instanceof Error ? error : new Error(String(error)));
                };
                worker.listener = (message) => {
                    if (message.type === 'taskDone') {
                        finish();
                        resolve(message.value as TaskValues[K]);
                    } else if (message.type === 'error') {
                        finish();
                        reject(new Error(message.message));
                    }
                };
                worker.handle.post({ type: 'task', task });
            });
            if (cancelled) throw new RunCancelledError();
            return value;
        } finally {
            if (this.current === token) this.current = null;
        }
    }

    /** Ends both workers. */
    dispose(): void {
        this.current?.cancel();
        this.active.handle.terminate();
        this.spare.handle.terminate();
    }
}
