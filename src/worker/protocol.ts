// Messages between the supervisor and the pipeline worker.
// Script results leave out text the supervisor already has, since outputs can be hundreds
// of kilobytes and every step would otherwise copy them twice.

import type { PipelineContext, PipelineOptions, PipelineResult, RegexScript, ScriptResult } from '../core/index.ts';

/** Pipeline options that can cross a worker boundary (no callbacks). */
export type WorkerPipelineOptions = Omit<PipelineOptions, 'onScriptStart' | 'onScriptResult' | 'onCacheReused' | 'now'>;

export interface RunRequest {
    type: 'run';
    scripts: RegexScript[];
    input: string;
    context: PipelineContext;
    options: WorkerPipelineOptions;
}

/** A script result without its input, and without its output when the text didn't change. */
export type CompactResult = Omit<ScriptResult, 'input' | 'output'> & { output?: string };

export type PipelineSummary = Omit<PipelineResult, 'results' | 'input' | 'output'>;

export type WorkerMessage =
    | { type: 'ready' }
    | { type: 'reused'; count: number }
    | { type: 'start'; index: number }
    | { type: 'result'; result: CompactResult }
    | { type: 'done'; summary: PipelineSummary }
    | { type: 'error'; message: string };

export function compactResult(result: ScriptResult): CompactResult {
    const { input, output, ...rest } = result;
    return output === input ? rest : { ...rest, output };
}

export function expandResult(compact: CompactResult, input: string): ScriptResult {
    return { ...compact, input, output: compact.output ?? input };
}
