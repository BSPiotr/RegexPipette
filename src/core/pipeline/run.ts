// The script loop follows SillyTavern public/scripts/extensions/regex/engine.js:334
// (getRegexedString) at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// AGPL-3.0. Regex Pipette adds a result for every script, the Saved pass for unsaved input,
// resuming from a script index, and seeded {{random}}.

import type { RegexScript, Target, Variables } from '../model.ts';
import { createMacroReport, createVariableReader, type MacroEnv, type MacroReport } from './macros/env.ts';
import { createRandom } from './random.ts';
import { runRegexScript } from './run-script.ts';

export type ScriptStatus = 'ran' | 'skipped' | 'error' | 'timed out';

export type SkipReason =
    | 'disabled'
    | 'wrong target'
    | 'wrong placement'
    | 'outside depth'
    | 'not run on edit'
    | 'input is saved'
    | 'no find regex'
    | 'empty input';

/** Which pass ran the script. `saved` runs scripts with neither flag on unsaved input. */
export type Pass = 'saved' | 'display' | 'prompt';

export interface ScriptResult {
    /** Index of the script in the input list. */
    index: number;
    scriptName: string;
    pass: Pass;
    status: ScriptStatus;
    skipReason?: SkipReason;
    matchCount: number;
    durationMs: number;
    error?: string;
    /** Text before this script ran. */
    input: string;
    /** Text after this script. Equal to input when the script was skipped, failed, or timed out. */
    output: string;
    /** The find regex after macro substitution, when the script ran. */
    regexSource?: string;
    unknownMacros: string[];
    unsetLocalVariables: string[];
    unsetGlobalVariables: string[];
}

export interface PipelineContext {
    /** `{{user}}` */
    user: string;
    /** `{{char}}` */
    char: string;
    /**
     * The message's own name. SillyTavern uses it as `{{char}}` in trim strings when it formats
     * a message for display or edits a message. Leave it out to use `char`.
     */
    characterOverride?: string;
    /** `chat_metadata.variables`, read by `{{getvar}}` */
    localVariables?: Variables;
    /** Global variables, read by `{{getglobalvar}}` */
    globalVariables?: Variables;
}

export interface ResumeFrom {
    /**
     * Script index to run again. Every step that ran before this script is taken from
     * `results`. With one pass, those are the scripts before fromIndex.
     */
    fromIndex: number;
    /**
     * Results of an earlier run in execution order, with the same input and options and the
     * same scripts up to fromIndex. Results that don't line up are ignored and run again.
     */
    results: ScriptResult[];
}

export interface PipelineOptions {
    target: Target;
    /** Placement value, e.g. 2 for AI output. */
    placement: number;
    /** Message depth. 0 is the last message. null or undefined turns depth limits off. */
    depth?: number | null;
    /**
     * The input already went through permanent scripts. When false, the Display and Prompt
     * targets first run scripts with neither flag set, as SillyTavern does when a message arrives.
     */
    inputIsSaved?: boolean;
    /** The text comes from a message edit. Scripts without runOnEdit are skipped. */
    isEdit?: boolean;
    /** Seed for {{random}}. */
    seed?: string | number;
    resume?: ResumeFrom;
    /** Script indices to mark as timed out without running them. Used by the worker after a timeout. */
    timedOut?: number[];
    /** Called before each script runs. The worker uses it to start the time limit. */
    onScriptStart?: (index: number) => void;
    /** Called after each new script result is ready. Not called for results taken from `resume`. */
    onScriptResult?: (result: ScriptResult) => void;
    /** Called once with the number of results taken from `resume`. */
    onCacheReused?: (count: number) => void;
    /** Clock for durations, in milliseconds. */
    now?: () => number;
}

export interface PipelineResult {
    input: string;
    output: string;
    /** One result per script, in the order the scripts ran. */
    results: ScriptResult[];
    totalMs: number;
    unknownMacros: string[];
    unsetLocalVariables: string[];
    unsetGlobalVariables: string[];
}

// performance.now exists in browsers, workers, and Node. Core has no DOM types, so type it here.
const clock = globalThis as { performance?: { now?: () => number } };
const defaultNow = (): number => clock.performance?.now?.() ?? Date.now();

function isPermanent(script: RegexScript): boolean {
    return !script.markdownOnly && !script.promptOnly;
}

/**
 * The order scripts run in. With unsaved input for Display or Prompt, the permanent scripts
 * run first as the Saved pass, then the rest in list order.
 */
export function getExecutionOrder(
    scripts: RegexScript[],
    options: Pick<PipelineOptions, 'target' | 'inputIsSaved'>,
): { index: number; pass: Pass }[] {
    const all = scripts.map((_, index) => index);
    if (options.target === 'saved') return all.map((index) => ({ index, pass: 'saved' as const }));
    const pass: Pass = options.target;
    if (options.inputIsSaved) return all.map((index) => ({ index, pass }));
    const permanent = all.filter((i) => isPermanent(scripts[i]!));
    const rest = all.filter((i) => !isPermanent(scripts[i]!));
    return [
        ...permanent.map((index) => ({ index, pass: 'saved' as const })),
        ...rest.map((index) => ({ index, pass })),
    ];
}

/** Checks from getRegexedString, engine.js:347-376, in a fixed order for reporting. */
function getSkipReason(
    script: RegexScript,
    pass: Pass,
    options: PipelineOptions,
    input: string,
): SkipReason | undefined {
    if (script.disabled) return 'disabled';
    const isMarkdown = pass === 'display';
    const isPrompt = pass === 'prompt';
    const targetMatches =
        (script.markdownOnly && isMarkdown) ||
        (script.promptOnly && isPrompt) ||
        (!script.markdownOnly && !script.promptOnly && !isMarkdown && !isPrompt);
    if (!targetMatches) {
        return isPermanent(script) && options.inputIsSaved ? 'input is saved' : 'wrong target';
    }
    if (options.isEdit && !script.runOnEdit) return 'not run on edit';
    // SillyTavern passes no depth when a message arrives, so the Saved pass ignores depth limits.
    const depth = pass === 'saved' ? undefined : options.depth;
    if (typeof depth === 'number') {
        const { minDepth, maxDepth } = script;
        if (
            minDepth !== null &&
            !isNaN(minDepth as number) &&
            (minDepth as number) >= -1 &&
            depth < (minDepth as number)
        ) {
            return 'outside depth';
        }
        if (
            maxDepth !== null &&
            !isNaN(maxDepth as number) &&
            (maxDepth as number) >= 0 &&
            depth > (maxDepth as number)
        ) {
            return 'outside depth';
        }
    }
    if (!Array.isArray(script.placement) || !script.placement.includes(options.placement)) return 'wrong placement';
    if (!script.findRegex) return 'no find regex';
    if (!input) return 'empty input';
    return undefined;
}

function sorted(set: Set<string>): string[] {
    return [...set].sort();
}

function mergeReport(target: MacroReport, result: ScriptResult): void {
    result.unknownMacros.forEach((x) => target.unknownMacros.add(x));
    result.unsetLocalVariables.forEach((x) => target.unsetLocalVariables.add(x));
    result.unsetGlobalVariables.forEach((x) => target.unsetGlobalVariables.add(x));
}

function makeEnvs(context: PipelineContext, report: MacroReport, random: () => number) {
    const local = createVariableReader(context.localVariables ?? {}, (name) => report.unsetLocalVariables.add(name));
    const global = createVariableReader(context.globalVariables ?? {}, (name) => report.unsetGlobalVariables.add(name));
    const base: MacroEnv = {
        names: { user: context.user, char: context.char },
        variables: { local, global },
        postProcess: (x) => x,
        random,
        report,
    };
    const trim: MacroEnv = { ...base, names: { user: context.user, char: context.characterOverride ?? context.char } };
    return { base, trim };
}

function canUseCache(cached: ScriptResult | undefined, index: number, pass: Pass): cached is ScriptResult {
    return !!cached && cached.index === index && cached.pass === pass;
}

/** Runs each script in order on the input and returns a result for every script. */
export function runPipeline(
    scripts: RegexScript[],
    input: string,
    context: PipelineContext,
    options: PipelineOptions,
): PipelineResult {
    const now = options.now ?? defaultNow;
    const start = now();
    const order = getExecutionOrder(scripts, options);
    const timedOut = new Set(options.timedOut ?? []);
    const totals = createMacroReport();
    const results: ScriptResult[] = [];
    const seed = String(options.seed ?? 0);

    let text = input;
    let step = 0;

    // Reuse cached results for every step that runs before script fromIndex.
    // With one pass, that is every script before fromIndex in list order.
    if (options.resume) {
        const { fromIndex, results: cache } = options.resume;
        const stopAt = order.findIndex((s) => s.index === fromIndex);
        const limit = stopAt === -1 ? order.length : stopAt;
        while (step < limit) {
            const { index, pass } = order[step]!;
            const cached = cache[step];
            if (!canUseCache(cached, index, pass) || cached.input !== text) break;
            results.push(cached);
            mergeReport(totals, cached);
            text = cached.output;
            step++;
        }
    }
    options.onCacheReused?.(step);

    for (; step < order.length; step++) {
        const { index, pass } = order[step]!;
        const script = scripts[index]!;
        const base = {
            index,
            scriptName: script.scriptName,
            pass,
            matchCount: 0,
            durationMs: 0,
            input: text,
            output: text,
            unknownMacros: [] as string[],
            unsetLocalVariables: [] as string[],
            unsetGlobalVariables: [] as string[],
        };

        let result: ScriptResult;
        const skipReason = getSkipReason(script, pass, options, text);
        if (skipReason) {
            result = { ...base, status: 'skipped', skipReason };
        } else if (timedOut.has(index)) {
            result = {
                ...base,
                status: 'timed out',
                error: 'The script hit the time limit. Its input was passed on unchanged.',
            };
        } else {
            options.onScriptStart?.(index);
            const report = createMacroReport();
            const envs = makeEnvs(context, report, createRandom(`${seed}|${index}`));
            const t0 = now();
            try {
                const out = runRegexScript(script, text, envs);
                result = {
                    ...base,
                    status: out.error ? 'error' : 'ran',
                    matchCount: out.matchCount,
                    output: out.error ? text : out.output,
                    regexSource: out.regexSource,
                    ...(out.error ? { error: out.error } : {}),
                };
            } catch (error) {
                result = { ...base, status: 'error', error: error instanceof Error ? error.message : String(error) };
            }
            result.durationMs = now() - t0;
            result.unknownMacros = sorted(report.unknownMacros);
            result.unsetLocalVariables = sorted(report.unsetLocalVariables);
            result.unsetGlobalVariables = sorted(report.unsetGlobalVariables);
        }

        results.push(result);
        mergeReport(totals, result);
        options.onScriptResult?.(result);
        text = result.output;
    }

    return {
        input,
        output: text,
        results,
        totalMs: now() - start,
        unknownMacros: sorted(totals.unknownMacros),
        unsetLocalVariables: sorted(totals.unsetLocalVariables),
        unsetGlobalVariables: sorted(totals.unsetGlobalVariables),
    };
}
