// The script loop follows SillyTavern public/scripts/extensions/regex/engine.js:334
// (getRegexedString) at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// AGPL-3.0. Regex Pipette adds a result for every script, the Saved pass for unsaved input,
// resuming from a script index, and seeded {{random}}.
// The macro pass on the first message follows messageFormatting, public/script.js:1808-1815.
// The edit pass follows updateMessage, public/script.js:8167-8210.

import type { RegexScript, Target, Variables } from '../model.ts';
import { evaluateMacros } from './macros/engine.ts';
import {
    createMacroReport,
    createVariableStore,
    type MacroEnv,
    type MacroReport,
    type VariableStore,
    type VariableValue,
    type VariableWrite,
} from './macros/env.ts';
import { createRandom } from './random.ts';
import { runRegexScript, type MatchInfo } from './run-script.ts';
import { buildSourceMap, type SourceEdit, type SourceSpan } from './sources.ts';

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

/**
 * Which pass ran the script. `saved` runs scripts with neither flag on unsaved input. `edit`
 * runs them on an edited message, as SillyTavern does when the edit is saved.
 */
export type Pass = 'saved' | 'edit' | 'display' | 'prompt';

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
    /** All variables after this script, when the script changed any of them. */
    variables?: VariableSnapshot;
    /** Each variable write the script made, in order, when it made any. */
    writes?: VariableWrite[];
    /** What each match wrote, when the run tracks sources and the script matched. */
    edits?: SourceEdit[];
}

export interface VariableSnapshot {
    local: Record<string, VariableValue>;
    global: Record<string, VariableValue>;
}

export interface RunWrite extends VariableWrite {
    script: number | null;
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
    /**
     * The input is an edited message. The scripts with neither flag set and `runOnEdit` run
     * first, without depth, then the text is trimmed and its macros replaced, as SillyTavern
     * does when it saves an edit. The target's own scripts follow. For the Saved target, the
     * edit pass is all that runs. `inputIsSaved` doesn't apply.
     */
    editPass?: boolean;
    /** Seed for {{random}}. */
    seed?: string | number;
    /**
     * Record which script wrote each part of the output, as `sourceMap`. The text is the
     * same with or without it.
     */
    trackSources?: boolean;
    /**
     * The message is the chat's first message, from the character. In Display, SillyTavern
     * replaces macros in it before the regex scripts, with `{{char}}` set to the message's name.
     */
    isFirstMessage?: boolean;
    resume?: ResumeFrom;
    /** Script indices to mark as timed out without running them. Used by the worker after a timeout. */
    timedOut?: number[];
    /** Called before each script runs. The worker uses it to start the time limit. */
    onScriptStart?: (index: number) => void;
    /** Called after each new script result is ready. Not called for results taken from `resume`. */
    onScriptResult?: (result: ScriptResult) => void;
    /** Called for each match of each script that runs. Used to list matches. */
    onMatch?: (index: number, match: MatchInfo) => void;
    /** Called once with the number of results taken from `resume`. */
    onCacheReused?: (count: number) => void;
    /** Clock for durations, in milliseconds. */
    now?: () => number;
}

export interface PipelineResult {
    input: string;
    output: string;
    /** The text after the first-message macro pass, when it ran. The scripts start from it. */
    macroPassOutput?: string;
    /** The text after the edit pass, its trim, and its macro pass, when the run had an edit pass. */
    editPassOutput?: string;
    /** Which script wrote each part of `output`, when the run tracks sources. */
    sourceMap?: SourceSpan[];
    /** All variables at the end of the run, including writes made during it. */
    variables: VariableSnapshot;
    /**
     * Every variable write in the run, in order, with the script that made it. `script` is null
     * for a macro pass on the message itself: the first-message pass, or the edit pass.
     */
    writes: RunWrite[];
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
    options: Pick<PipelineOptions, 'target' | 'inputIsSaved' | 'editPass'>,
): { index: number; pass: Pass }[] {
    const all = scripts.map((_, index) => index);
    const pass: Pass = options.target;
    const first: Pass | null = options.editPass ? 'edit' : options.target === 'saved' || options.inputIsSaved ? null : 'saved';
    if (!first) return all.map((index) => ({ index, pass }));
    const permanent = all.filter((i) => isPermanent(scripts[i]!));
    const rest = all.filter((i) => !isPermanent(scripts[i]!));
    return [
        ...permanent.map((index) => ({ index, pass: first })),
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
        return isPermanent(script) && (options.inputIsSaved || options.editPass) ? 'input is saved' : 'wrong target';
    }
    if ((options.isEdit || pass === 'edit') && !script.runOnEdit) return 'not run on edit';
    // SillyTavern passes no depth when a message arrives or an edit is saved, so these passes ignore depth limits.
    const depth = pass === 'saved' || pass === 'edit' ? undefined : options.depth;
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

interface RunStores {
    local: VariableStore;
    global: VariableStore;
}

/** Where writes go while a script or macro pass runs. Null drops them, as while a cached result is replayed. */
type WriteSink = { current: VariableWrite[] | null };

function makeStores(context: PipelineContext, report: { current: MacroReport }, sink: WriteSink): RunStores {
    const onWrite = (scope: VariableWrite['scope']) => (name: string, old: VariableValue | undefined, value: VariableValue | undefined) =>
        sink.current?.push({ scope, name, old, value });
    return {
        local: createVariableStore(context.localVariables ?? {}, (name) => report.current.unsetLocalVariables.add(name), onWrite('local')),
        global: createVariableStore(context.globalVariables ?? {}, (name) => report.current.unsetGlobalVariables.add(name), onWrite('global')),
    };
}

function snapshot(stores: RunStores): VariableSnapshot {
    const copy = (values: Readonly<Record<string, VariableValue | undefined>>) =>
        Object.fromEntries(Object.entries(values).filter(([, v]) => v !== undefined)) as Record<string, VariableValue>;
    return { local: copy(stores.local.values), global: copy(stores.global.values) };
}

function restore(stores: RunStores, saved: VariableSnapshot): void {
    for (const [store, values] of [
        [stores.local, saved.local],
        [stores.global, saved.global],
    ] as const) {
        for (const name of Object.keys(store.values)) if (!Object.hasOwn(values, name)) store.del(name);
        for (const [name, value] of Object.entries(values)) store.set(name, value);
    }
}

function makeEnvs(context: PipelineContext, stores: RunStores, report: MacroReport, random: () => number) {
    const base: MacroEnv = {
        names: { user: context.user, char: context.char },
        variables: stores,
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

/**
 * Where the first-message macro pass runs in the execution order: before the first Display
 * step, so after the Saved pass when the input is unsaved. -1 when it doesn't run.
 */
function macroPassStep(order: { pass: Pass }[], options: PipelineOptions): number {
    if (options.target !== 'display' || !options.isFirstMessage) return -1;
    const first = order.findIndex((s) => s.pass === 'display');
    return first === -1 ? order.length : first;
}

/** Where the edit pass's trim and macro pass run: after the last edit step. -1 without an edit pass. */
function editMacroStep(order: { pass: Pass }[], options: PipelineOptions): number {
    if (!options.editPass) return -1;
    const after = order.findIndex((s) => s.pass !== 'edit');
    return after === -1 ? order.length : after;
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
    // Variable reads report to the script that is running, through this pointer.
    const activeReport = { current: totals };
    const sink: WriteSink = { current: null };
    const writes: RunWrite[] = [];
    const stores = makeStores(context, activeReport, sink);
    /** Runs a macro pass on the message and records its writes with no script. */
    const onMessage = (pass: () => void) => {
        const list: VariableWrite[] = [];
        sink.current = list;
        pass();
        sink.current = null;
        writes.push(...list.map((w) => ({ ...w, script: null })));
    };
    const macroStep = macroPassStep(order, options);
    const editStep = editMacroStep(order, options);
    let macroPassOutput: string | undefined;
    let editPassOutput: string | undefined;

    let text = input;
    let step = 0;
    /** The steps before which a macro pass rewrote the whole text, and its output length, for the source map. */
    const resets: { step: number; length: number }[] = [];

    const runMacroPass = () => {
        activeReport.current = totals;
        // substituteParams(mes, undefined, ch_name): {{char}} is the message's own name.
        const env = makeEnvs(context, stores, totals, createRandom(`${seed}|first message`)).trim;
        text = evaluateMacros(text, env);
        macroPassOutput = text;
        resets.push({ step, length: text.length });
    };
    const runEditMacroPass = () => {
        activeReport.current = totals;
        // updateMessage trims (trim_spaces is on by default), then calls substituteParams(text),
        // so {{char}} is the current character.
        const env = makeEnvs(context, stores, totals, createRandom(`${seed}|edit`)).base;
        text = evaluateMacros(text.trim(), env);
        editPassOutput = text;
        resets.push({ step, length: text.length });
    };
    const beforeStep = () => {
        if (step === editStep && editPassOutput === undefined) onMessage(runEditMacroPass);
        if (step === macroStep && macroPassOutput === undefined) onMessage(runMacroPass);
    };

    // Reuse cached results for every step that runs before script fromIndex.
    // With one pass, that is every script before fromIndex in list order.
    if (options.resume) {
        const { fromIndex, results: cache } = options.resume;
        const stopAt = order.findIndex((s) => s.index === fromIndex);
        const limit = stopAt === -1 ? order.length : stopAt;
        while (step < limit) {
            beforeStep();
            const { index, pass } = order[step]!;
            const cached = cache[step];
            if (!canUseCache(cached, index, pass) || cached.input !== text) break;
            // A result from a run without source tracking has no edits to replay.
            if (options.trackSources && cached.status === 'ran' && cached.matchCount > 0 && !cached.edits) break;
            results.push(cached);
            writes.push(...(cached.writes ?? []).map((w) => ({ ...w, script: cached.index })));
            mergeReport(totals, cached);
            if (cached.variables) restore(stores, cached.variables);
            text = cached.output;
            step++;
        }
    }
    options.onCacheReused?.(step);

    for (; step < order.length; step++) {
        beforeStep();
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
            activeReport.current = report;
            const scriptWrites: VariableWrite[] = [];
            sink.current = scriptWrites;
            const versions = stores.local.version + stores.global.version;
            const envs = makeEnvs(context, stores, report, createRandom(`${seed}|${index}`));
            const t0 = now();
            try {
                const onMatch = options.onMatch;
                const edits: SourceEdit[] | null = options.trackSources ? [] : null;
                const out = runRegexScript(script, text, envs, onMatch ? (m) => onMatch(index, m) : undefined, edits ? (e) => edits.push(e) : undefined);
                result = {
                    ...base,
                    status: out.error ? 'error' : 'ran',
                    matchCount: out.matchCount,
                    output: out.error ? text : out.output,
                    regexSource: out.regexSource,
                    ...(out.error ? { error: out.error } : {}),
                    ...(edits && edits.length && !out.error ? { edits } : {}),
                };
            } catch (error) {
                result = { ...base, status: 'error', error: error instanceof Error ? error.message : String(error) };
            }
            result.durationMs = now() - t0;
            result.unknownMacros = sorted(report.unknownMacros);
            result.unsetLocalVariables = sorted(report.unsetLocalVariables);
            result.unsetGlobalVariables = sorted(report.unsetGlobalVariables);
            if (stores.local.version + stores.global.version !== versions) result.variables = snapshot(stores);
            sink.current = null;
            if (scriptWrites.length) {
                result.writes = scriptWrites;
                writes.push(...scriptWrites.map((w) => ({ ...w, script: index })));
            }
            activeReport.current = totals;
        }

        results.push(result);
        mergeReport(totals, result);
        options.onScriptResult?.(result);
        text = result.output;
    }
    beforeStep();

    const sourceMap = options.trackSources
        ? buildSourceMap(
              input.length,
              results.map((r) => ({ script: r.index, inputLength: r.input.length, edits: r.edits })),
              resets,
          )
        : undefined;

    return {
        input,
        output: text,
        ...(macroPassOutput !== undefined ? { macroPassOutput } : {}),
        ...(editPassOutput !== undefined ? { editPassOutput } : {}),
        ...(sourceMap ? { sourceMap } : {}),
        variables: snapshot(stores),
        writes,
        results,
        totalMs: now() - start,
        unknownMacros: sorted(totals.unknownMacros),
        unsetLocalVariables: sorted(totals.unsetLocalVariables),
        unsetGlobalVariables: sorted(totals.unsetGlobalVariables),
    };
}
