// Runs the pipeline in a worker with a time limit for each script.
// A regex can't be stopped from inside the thread that runs it, so the supervisor
// ends the worker when a script runs too long. It then starts a new worker that marks
// that script as timed out and resumes with the next one, reusing the results so far.

import type { PipelineContext, PipelineResult, RegexScript, ScriptResult } from '../core/index.ts';
import {
    expandResult,
    type PipelineSummary,
    type RunRequest,
    type WorkerMessage,
    type WorkerPipelineOptions,
    type WorkerRequest,
} from './protocol.ts';

export const DEFAULT_TIME_LIMIT_MS = 1000;

/** The parts of a worker the supervisor needs. Browser and Node workers both fit. */
export interface WorkerHandle {
    post(request: WorkerRequest): void;
    onMessage(listener: (message: WorkerMessage) => void): void;
    onError(listener: (error: unknown) => void): void;
    terminate(): void;
}

export type WorkerFactory = () => WorkerHandle;

export interface SupervisedRunOptions {
    /** Time limit for each script, in milliseconds. Default 1000. */
    timeLimitMs?: number;
    /** Called after each new script result arrives. */
    onScriptResult?: (result: ScriptResult) => void;
}

type AttemptOutcome = { kind: 'done'; summary: PipelineSummary } | { kind: 'timeout'; index: number };

/**
 * One worker run. `results` starts as the cache passed in the request. The worker reports how
 * many cached results it kept, and each new result is appended in execution order.
 */
function attempt(
    createWorker: WorkerFactory,
    request: RunRequest,
    timeLimitMs: number,
    results: ScriptResult[],
    onScriptResult?: (result: ScriptResult) => void,
): Promise<AttemptOutcome> {
    return new Promise((resolve, reject) => {
        const worker = createWorker();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let finished = false;
        const finish = (fn: () => void) => {
            if (finished) return;
            finished = true;
            if (timer) clearTimeout(timer);
            worker.terminate();
            fn();
        };

        worker.onMessage((message) => {
            if (finished) return;
            switch (message.type) {
                case 'ready':
                    worker.post(request);
                    break;
                case 'reused':
                    results.length = message.count;
                    break;
                case 'start':
                    if (timer) clearTimeout(timer);
                    timer = setTimeout(
                        () => finish(() => resolve({ kind: 'timeout', index: message.index })),
                        timeLimitMs,
                    );
                    break;
                case 'result': {
                    if (timer) clearTimeout(timer);
                    timer = undefined;
                    const previous = results.at(-1);
                    const full = expandResult(message.result, previous ? previous.output : request.input);
                    results.push(full);
                    onScriptResult?.(full);
                    break;
                }
                case 'done':
                    finish(() => resolve({ kind: 'done', summary: message.summary }));
                    break;
                case 'error':
                    finish(() => reject(new Error(message.message)));
                    break;
            }
        });
        worker.onError((error) => finish(() => reject(error instanceof Error ? error : new Error(String(error)))));
    });
}

export interface SupervisedResult extends PipelineResult {
    /** Time from the call to the result, including worker startup and restarts after timeouts. */
    wallMs: number;
}

export async function runPipelineSupervised(
    createWorker: WorkerFactory,
    scripts: RegexScript[],
    input: string,
    context: PipelineContext,
    options: WorkerPipelineOptions,
    { timeLimitMs = DEFAULT_TIME_LIMIT_MS, onScriptResult }: SupervisedRunOptions = {},
): Promise<SupervisedResult> {
    const timedOut = [...(options.timedOut ?? [])];
    let resume = options.resume;
    const started = Date.now();

    for (;;) {
        const results = [...(resume?.results ?? [])];
        const request: RunRequest = {
            type: 'run',
            scripts,
            input,
            context,
            options: { ...options, timedOut, ...(resume ? { resume } : {}) },
        };
        const outcome = await attempt(createWorker, request, timeLimitMs, results, onScriptResult);

        if (outcome.kind === 'done') {
            return {
                ...outcome.summary,
                input,
                output: results.at(-1)?.output ?? input,
                results,
                // totalMs from the last worker covers only its own steps. Sum all steps instead.
                totalMs: results.reduce((sum, r) => sum + r.durationMs, 0),
                wallMs: Date.now() - started,
            };
        }

        timedOut.push(outcome.index);
        resume = { fromIndex: outcome.index, results };
    }
}
