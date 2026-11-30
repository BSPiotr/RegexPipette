// Runs one pipeline request inside a worker and reports progress after each script.

import { evaluateMacros, runPipeline } from '../core/index.ts';
import { createMacroReport, createVariableReader } from '../core/pipeline/macros/env.ts';
import { compactResult, type RunRequest, type WorkerMessage } from './protocol.ts';

/**
 * Builds the macro parser once at worker startup, so its setup time isn't charged to the
 * first script that uses a macro.
 */
export function warmUp(): void {
    const report = createMacroReport();
    const reader = createVariableReader({}, () => {});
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
