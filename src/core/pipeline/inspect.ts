// Runs one script on its own, for the script editor: the list of matches, the match count at
// another position in the list, and the earliest script whose output it needs.

import type { RegexScript } from '../model.ts';
import { runPipeline, type PipelineContext, type PipelineOptions, type ScriptResult } from './run.ts';
import type { MatchInfo } from './run-script.ts';

export type { MatchInfo } from './run-script.ts';

/** Options for running one script alone. The input has already been through the scripts before it. */
export type SingleScriptOptions = Omit<
    PipelineOptions,
    'resume' | 'timedOut' | 'onScriptStart' | 'onScriptResult' | 'onCacheReused' | 'onMatch' | 'inputIsSaved' | 'isFirstMessage'
>;

export interface InspectResult {
    result: ScriptResult;
    matches: MatchInfo[];
    /** True when there were more matches than `limit`. */
    truncated: boolean;
}

/**
 * The target a script takes when it runs alone. A script with neither flag runs in the Saved
 * pass of Display and Prompt, so alone it runs as `saved`.
 */
function singleTarget(script: RegexScript, options: SingleScriptOptions): PipelineOptions['target'] {
    if (!script.markdownOnly && !script.promptOnly) return 'saved';
    if (script.markdownOnly && script.promptOnly) return options.target === 'saved' ? 'display' : options.target;
    if (script.markdownOnly) return 'display';
    return 'prompt';
}

/**
 * The script as it would run if nothing skipped it: on, with this placement, no depth limits,
 * and in a target it runs in. Used to show what a skipped script would match.
 */
function forced(script: RegexScript, options: SingleScriptOptions): RegexScript {
    return { ...script, disabled: false, placement: [options.placement], minDepth: null, maxDepth: null, runOnEdit: true };
}

function runAlone(
    script: RegexScript,
    input: string,
    context: PipelineContext,
    options: SingleScriptOptions,
    force: boolean,
    onMatch?: (match: MatchInfo) => void,
): ScriptResult {
    const permanent = !script.markdownOnly && !script.promptOnly;
    const target = force ? singleTarget(script, options) : permanent ? 'saved' : options.target;
    const run = runPipeline([force ? forced(script, options) : script], input, context, {
        ...options,
        target,
        inputIsSaved: true,
        ...(onMatch ? { onMatch: (_: number, m: MatchInfo) => onMatch(m) } : {}),
    });
    return run.results[0]!;
}

/** Options for a probe. `inputIsSaved` works as it does in a full run. */
export type ProbeOptions = SingleScriptOptions & { inputIsSaved?: boolean };

/**
 * Runs scripts on an input the way the full run would at another position: in the same
 * target, and with `inputIsSaved` on, scripts with neither flag skip as `input is saved`.
 * Returns one result per script.
 */
export function probeScripts(scripts: RegexScript[], input: string, context: PipelineContext, options: ProbeOptions): ScriptResult[] {
    return runPipeline(scripts, input, context, { ...options, inputIsSaved: options.inputIsSaved ?? false }).results;
}

/** Runs one script on an input, as it would run at another position. Returns its result. */
export function probeScript(script: RegexScript, input: string, context: PipelineContext, options: ProbeOptions): ScriptResult {
    return probeScripts([script], input, context, options)[0]!;
}

/**
 * Runs `script` on `input` and lists its matches, up to `limit`. Skip rules other than an
 * empty input or find regex are ignored, so a script that is off still shows what it matches.
 */
export function inspectScript(
    script: RegexScript,
    input: string,
    context: PipelineContext,
    options: SingleScriptOptions,
    limit = 1000,
): InspectResult {
    const matches: MatchInfo[] = [];
    let truncated = false;
    const result = runAlone(script, input, context, options, true, (match) => {
        if (matches.length < limit) matches.push(match);
        else truncated = true;
    });
    return { result, matches, truncated };
}

/** A short form of a script's matches, for comparing two runs. */
function matchKey(script: RegexScript, input: string, context: PipelineContext, options: SingleScriptOptions): string {
    const texts: string[] = [];
    const result = runAlone(script, input, context, options, true, (match) => texts.push(match.text));
    return `${result.status}|${texts.length}|${texts.join('\u0000')}`;
}

export interface DependencyResult {
    /**
     * Position in `inputs` of the earliest step whose output the script's matches need, or
     * null when the script matches the same text at every earlier position.
     */
    step: number | null;
    /** Number of runs made. */
    runs: number;
}

/**
 * Finds the script the selected script depends on. `inputs[k]` is the text before step k, and
 * `current` is the text the script gets now. Working back from the script's own position, the
 * first step whose input gives different matches is the dependency: the script needs that
 * step's output.
 */
export function findDependency(
    script: RegexScript,
    inputs: string[],
    current: string,
    context: PipelineContext,
    options: SingleScriptOptions,
): DependencyResult {
    const want = matchKey(script, current, context, options);
    let runs = 1;
    let last = current;
    let lastKey = want;
    for (let k = inputs.length - 1; k >= 0; k--) {
        const input = inputs[k]!;
        // Most steps don't change the text, so most inputs repeat the one after them.
        if (input !== last) {
            lastKey = matchKey(script, input, context, options);
            last = input;
            runs++;
        }
        if (lastKey !== want) return { step: k, runs };
    }
    return { step: null, runs };
}
