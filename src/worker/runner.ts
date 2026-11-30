// Runs one pipeline request inside a worker and reports progress after each script.

import { checkRewrites, diffText, evaluateMacros, findDependency, inspectScript, measureScaling, probeScripts, runPipeline } from '../core/index.ts';
import { createMacroReport, createVariableStore } from '../core/pipeline/macros/env.ts';
import { compactResult, type RunRequest, type TaskRequest, type WorkerMessage, type WorkerRequest } from './protocol.ts';

/**
 * Builds the macro parser once at worker startup, so its setup time isn't charged to the
 * first script that uses a macro.
 */
export function warmUp(): void {
    const report = createMacroReport();
    const reader = createVariableStore({}, () => {});
    evaluateMacros('{{user}}', {
        names: { user: '', char: '' },
        variables: { local: reader, global: reader },
        postProcess: (x) => x,
        random: () => 0,
        report,
    });
}

export function handleRequest(request: RunRequest, post: (message: WorkerMessage) => void): void {
    try {
        const result = runPipeline(request.scripts, request.input, request.context, {
            ...request.options,
            onCacheReused: (count) => post({ type: 'reused', count }),
            onScriptStart: (index) => post({ type: 'start', index }),
            onScriptResult: (scriptResult) => post({ type: 'result', result: compactResult(scriptResult) }),
        });
        const { results: _results, input: _input, output: _output, ...summary } = result;
        post({ type: 'done', summary });
    } catch (error) {
        post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
}

export function handleTask({ task }: TaskRequest, post: (message: WorkerMessage) => void): void {
    try {
        switch (task.kind) {
            case 'probe':
                post({ type: 'taskDone', value: probeScripts(task.scripts, task.input, task.context, task.options) });
                break;
            case 'inspect':
                post({ type: 'taskDone', value: inspectScript(task.script, task.input, task.context, task.options, task.limit) });
                break;
            case 'dependsOn':
                post({ type: 'taskDone', value: findDependency(task.script, task.inputs, task.current, task.context, task.options) });
                break;
            case 'scaling':
                post({ type: 'taskDone', value: measureScaling(task.script, task.input, task.context, task.options, () => performance.now()) });
                break;
            case 'diff':
                post({ type: 'taskDone', value: diffText(task.before, task.after, () => performance.now(), task.budgetMs) });
                break;
            case 'rewrites':
                post({ type: 'taskDone', value: checkRewrites(task.scripts, task.index, task.current, task.messages, () => performance.now()) });
                break;
        }
    } catch (error) {
        post({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
}

/** Handles any request a worker receives. */
export function handleMessage(request: WorkerRequest, post: (message: WorkerMessage) => void): void {
    if (request?.type === 'run') handleRequest(request, post);
    else if (request?.type === 'task') handleTask(request, post);
}
