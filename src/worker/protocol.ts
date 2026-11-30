// Messages between the supervisor and the pipeline worker.
// Script results leave out text the supervisor already has, since outputs can be hundreds
// of kilobytes and every step would otherwise copy them twice.

import type {
    DependencyResult,
    InspectResult,
    PipelineContext,
    PipelineOptions,
    PipelineResult,
    ProbeOptions,
    RegexScript,
    RewriteCheck,
    RewriteInput,
    ScalingResult,
    ScriptResult,
    SingleScriptOptions,
    StepDiff,
} from '../core/index.ts';

/** Pipeline options that can cross a worker boundary (no callbacks). */
export type WorkerPipelineOptions = Omit<PipelineOptions, 'onScriptStart' | 'onScriptResult' | 'onCacheReused' | 'onMatch' | 'now'>;

export interface RunRequest {
    type: 'run';
    scripts: RegexScript[];
    input: string;
    context: PipelineContext;
    options: WorkerPipelineOptions;
}

/** One script run alone, for the editor and for drag previews. */
export type TaskSpec =
    | { kind: 'probe'; scripts: RegexScript[]; input: string; context: PipelineContext; options: ProbeOptions }
    | { kind: 'inspect'; script: RegexScript; input: string; context: PipelineContext; options: SingleScriptOptions; limit?: number }
    | {
          kind: 'dependsOn';
          script: RegexScript;
          inputs: string[];
          current: string;
          context: PipelineContext;
          options: SingleScriptOptions;
      }
    | { kind: 'scaling'; script: RegexScript; input: string; context: PipelineContext; options: SingleScriptOptions }
    | { kind: 'rewrites'; scripts: RegexScript[]; index: number; current: RewriteInput; messages: RewriteInput[] }
    | { kind: 'diff'; before: string; after: string; budgetMs: number };

export interface TaskValues {
    probe: ScriptResult[];
    inspect: InspectResult;
    dependsOn: DependencyResult;
    scaling: ScalingResult;
    rewrites: RewriteCheck[];
    diff: StepDiff;
}

export interface TaskRequest {
    type: 'task';
    task: TaskSpec;
}

export type WorkerRequest = RunRequest | TaskRequest;

/** A script result without its input, and without its output when the text didn't change. */
export type CompactResult = Omit<ScriptResult, 'input' | 'output'> & { output?: string };

export type PipelineSummary = Omit<PipelineResult, 'results' | 'input' | 'output'>;

export type WorkerMessage =
    | { type: 'ready' }
    | { type: 'reused'; count: number }
    | { type: 'start'; index: number }
    | { type: 'result'; result: CompactResult }
    | { type: 'done'; summary: PipelineSummary }
    | { type: 'taskDone'; value: TaskValues[keyof TaskValues] }
    | { type: 'error'; message: string };

export function compactResult(result: ScriptResult): CompactResult {
    const { input, output, ...rest } = result;
    return output === input ? rest : { ...rest, output };
}

export function expandResult(compact: CompactResult, input: string): ScriptResult {
    return { ...compact, input, output: compact.output ?? input };
}
