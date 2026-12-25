// Lumiverse format adapter. Lumiverse's license doesn't allow copying its code, so this file
// reimplements the behavior recorded in docs/lumiverse-reference.md. Line references are to
// https://github.com/AMousePad/Lumiverse at the commit in src/core/frontends.ts.
//
// Lumiverse stores scripts with its own fields (src/types/regex-script.ts) and writes them as
// { type: 'lumiverse_regex_scripts', scripts } (regex-scripts.service.ts:1930-1940). A Loom
// preset carries them in extensions.regex_scripts (frontend/src/hooks/useLoomBuilder.ts:802-815).
// Lumiverse also imports SillyTavern scripts and converts them on the way in
// (regex-scripts.service.ts:2055-2198); scripts in that form here get the same conversion.

import type { RegexScript } from '../../model.ts';
import type { FileKind, FormatAdapter, LoadedScripts, SuggestedVariable } from '../adapter.ts';
import { depthLimit, isSillyTavernFlags, makeScript, NoteList, str, strings, toRegexLiteral } from '../convert.ts';
import { parseJsonText } from '../json-text.ts';
import { scanVariableSetters } from '../../pipeline/macros/scan.ts';

type Record_ = Record<string, unknown>;

const isRecord = (value: unknown): value is Record_ => !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * A script with Lumiverse's own fields: has `find_regex`, and no SillyTavern `findRegex` or
 * `scriptName`. Lumiverse's import treats either of those as a SillyTavern script (:2159).
 */
export function isLumiverseScriptObject(value: unknown): value is Record_ {
    return isRecord(value) && typeof value.find_regex === 'string' && !('findRegex' in value) && !value.scriptName;
}

/** A SillyTavern script, as Lumiverse recognizes one on import (regex-scripts.service.ts:2159). */
function isSillyTavernShaped(value: unknown): value is Record_ {
    return isRecord(value) && (!!value.scriptName || !!value.findRegex);
}

function isRegexExport(value: unknown): value is Record_ & { scripts: unknown[] } {
    return isRecord(value) && value.type === 'lumiverse_regex_scripts' && Array.isArray(value.scripts);
}

/** Loom presets, as frontend/src/lib/loom/service.ts:311-367 detects them. */
function isLoomPreset(value: unknown): value is Record_ {
    if (!isRecord(value)) return false;
    if (value.type === 'lumiverse_preset' && isRecord(value.preset) && Array.isArray(value.preset.blocks)) return true;
    if (Array.isArray(value.blocks)) return true;
    return Array.isArray(value.prompt_order) && isRecord(value.parameters) && isRecord(value.prompts) && isRecord(value.metadata);
}

/** The preset's scripts, from each place Lumiverse stores them (lumihub/installer.ts:1093-1100). */
function presetScripts(preset: Record_): unknown[] {
    const inner = isRecord(preset.preset) ? preset.preset : undefined;
    const extensions = isRecord(preset.extensions) ? preset.extensions : undefined;
    const modules = isRecord(extensions?.lumiverse_modules) ? extensions.lumiverse_modules : undefined;
    for (const list of [preset.regex_scripts, inner?.regex_scripts, extensions?.regex_scripts, modules?.regex_scripts]) {
        if (Array.isArray(list) && list.length > 0) return list;
    }
    return [];
}

export function detectLumiverseFile(text: string): FileKind | null {
    let data: unknown;
    try {
        data = parseJsonText(text);
    } catch {
        return null;
    }
    if (isRegexExport(data)) return 'regex-array';
    if (Array.isArray(data)) return data.length > 0 && data.every(isLumiverseScriptObject) ? 'regex-array' : null;
    if (isLumiverseScriptObject(data)) return 'regex';
    if (isLoomPreset(data)) return 'preset';
    return null;
}

/** Lumiverse's fields for a script, with the defaults createRegexScript uses (regex-scripts.service.ts:701-760). */
interface LumiverseScript {
    id: string;
    name: string;
    findRegex: string;
    flags: string;
    replaceString: string;
    placement: string[];
    target: string[];
    minDepth: number | null;
    maxDepth: number | null;
    trimStrings: string[];
    runOnEdit: boolean;
    substituteMacros: string;
    disabled: boolean;
    description: string;
    actions: unknown[];
    matchActions: unknown[];
}

function fromLumiverse(item: Record_): LumiverseScript {
    const metadata = isRecord(item.metadata) ? item.metadata : {};
    return {
        id: str(item.script_id) || str(item.id),
        name: str(item.name),
        findRegex: str(item.find_regex),
        flags: str(item.flags, 'gi'),
        replaceString: str(item.replace_string),
        placement: Array.isArray(item.placement) ? strings(item.placement) : ['ai_output'],
        // Lumiverse accepts one target as a plain string (regex-scripts.service.ts:577-580).
        target: typeof item.target === 'string' ? [item.target] : Array.isArray(item.target) ? strings(item.target) : ['response'],
        minDepth: depthLimit(item.min_depth),
        maxDepth: depthLimit(item.max_depth),
        trimStrings: strings(item.trim_strings),
        runOnEdit: item.run_on_edit === true,
        substituteMacros: str(item.substitute_macros, 'none'),
        disabled: item.disabled === true,
        description: str(item.description),
        actions: Array.isArray(item.actions) ? item.actions : [],
        matchActions: Array.isArray(metadata.match_actions) ? metadata.match_actions : [],
    };
}

const ST_PLACEMENT_TO_LUMIVERSE: Record<number, string> = { 0: 'user_input', 1: 'user_input', 2: 'ai_output', 5: 'world_info', 6: 'reasoning' };
const ST_SUBSTITUTE_TO_LUMIVERSE: Record<number, string> = { 0: 'none', 1: 'raw', 2: 'escaped' };

/** A SillyTavern script as Lumiverse stores it after import (regex-scripts.service.ts:2078-2198). */
function fromSillyTavernImport(item: Record_, index: number, note: (message: string) => void): LumiverseScript {
    const literal = str(item.findRegex ?? item.find_regex).match(/^\/(.+)\/([dgimsuvy]*)$/s);
    if (!literal?.[2]) note('Lumiverse gives a SillyTavern script with no flags the flags `gi` when it imports it.');
    if (Array.isArray(item.placement) && item.placement.includes(3)) {
        note('Lumiverse drops the slash command placement when it imports a SillyTavern script.');
    }
    const minDepth = item.minDepth ?? item.min_depth;
    if (typeof minDepth === 'number' && minDepth < 0) {
        note('Lumiverse turns a negative Min Depth into no limit when it imports a SillyTavern script.');
    }
    const placement = [
        ...new Set(
            (Array.isArray(item.placement) ? item.placement : ['ai_output']).flatMap((p) =>
                typeof p === 'string' ? [p] : typeof p === 'number' && ST_PLACEMENT_TO_LUMIVERSE[p] ? [ST_PLACEMENT_TO_LUMIVERSE[p]!] : [],
            ),
        ),
    ];
    const target = [...(item.markdownOnly ? ['display'] : []), ...(item.promptOnly ? ['prompt'] : [])];
    const depth = (value: unknown) => (typeof value === 'number' && value >= 0 ? value : null);
    return {
        id: str(item.id),
        // `??` as in Lumiverse: an empty scriptName stays empty, and the script is skipped.
        name: str(item.scriptName ?? item.name ?? `Imported Script ${index + 1}`),
        findRegex: literal ? literal[1]! : str(item.findRegex ?? item.find_regex),
        flags: literal?.[2] || 'gi',
        replaceString: str(item.replaceString ?? item.replace_string),
        placement: placement.length > 0 ? placement : ['ai_output'],
        target: target.length > 0 ? target : ['response'],
        minDepth: depth(item.minDepth ?? item.min_depth),
        maxDepth: depth(item.maxDepth ?? item.max_depth),
        trimStrings: strings(item.trimStrings ?? item.trim_strings),
        runOnEdit: (item.runOnEdit ?? item.run_on_edit) === true,
        substituteMacros: ST_SUBSTITUTE_TO_LUMIVERSE[Number(item.substituteRegex ?? 0)] ?? 'none',
        disabled: item.disabled === true,
        description: str(item.description),
        actions: Array.isArray(item.actions) ? item.actions : [],
        matchActions: [],
    };
}

const LUMIVERSE_PLACEMENT_TO_ST: Record<string, number> = { user_input: 1, ai_output: 2, world_info: 5, reasoning: 6 };
const LUMIVERSE_SUBSTITUTE_TO_ST: Record<string, number> = { none: 0, raw: 1, escaped: 2 };

/**
 * SillyTavern's fields for a Lumiverse script, with a note for each difference that changes
 * the output. docs/lumiverse-reference.md explains each one.
 */
export function toSillyTavern(lv: LumiverseScript, index: number, notes: NoteList): RegexScript {
    const placement = lv.placement.flatMap((p) => (p in LUMIVERSE_PLACEMENT_TO_ST ? [LUMIVERSE_PLACEMENT_TO_ST[p]!] : []));
    if (lv.placement.includes('memory')) {
        notes.add(index, 'This script runs on text that Lumiverse saves to memory. The preview has no memory, so that placement does nothing here.');
    }
    const unknown = lv.placement.filter((p) => p !== 'memory' && !(p in LUMIVERSE_PLACEMENT_TO_ST));
    if (unknown.length > 0) {
        notes.add(index, `SillyTavern has no equivalent for this script's placement \`${unknown.join('`, `')}\`, so the preview leaves it out.`);
    }

    const display = lv.target.includes('display');
    const prompt = lv.target.includes('prompt');
    const response = lv.target.includes('response');
    let disabled = lv.disabled;
    if (!display && !prompt && !response) {
        notes.add(index, 'This script has no target, so Lumiverse never runs it. The preview turns it off.');
        disabled = true;
    } else if (response && (display || prompt)) {
        notes.add(index, 'Lumiverse also runs it on each new reply before saving. The preview runs it only in Display or Prompt.');
    }

    if (!isSillyTavernFlags(lv.flags)) {
        notes.add(index, `This script's flags \`${lv.flags}\` are invalid in SillyTavern, so the preview reads the whole regex as a pattern with no flags.`);
    }

    let substituteRegex = LUMIVERSE_SUBSTITUTE_TO_ST[lv.substituteMacros] ?? 0;
    if (lv.substituteMacros === 'find') {
        substituteRegex = 1;
        notes.add(index, 'This script replaces macros in the find regex only. The preview also replaces them in the replacement.');
    } else if (lv.substituteMacros === 'after') {
        notes.add(index, 'This script replaces macros in the whole text after the replacement. The preview replaces them in the inserted text only.');
    } else if (lv.substituteMacros === 'none' && lv.replaceString.includes('{{')) {
        notes.add(index, 'Lumiverse leaves macros in the replacement as text when macro mode is `none`. The preview replaces them.');
    } else if (lv.substituteMacros === 'escaped') {
        notes.add(index, 'In `escaped` mode Lumiverse escapes `$` in the replacement, and leaves macro values in the find regex unescaped.');
    }

    if (lv.trimStrings.length > 0) {
        notes.add(index, 'Lumiverse removes trim strings from the whole result. The preview removes them from inserted groups only.');
    }
    if (lv.actions.length > 0 || lv.matchActions.length > 0) {
        notes.add(index, 'This script has regex actions, which only Lumiverse runs.');
    }

    return makeScript({
        id: lv.id || undefined,
        scriptName: lv.name,
        findRegex: toRegexLiteral(lv.findRegex, lv.flags),
        replaceString: lv.replaceString,
        trimStrings: lv.trimStrings,
        placement,
        disabled,
        markdownOnly: display,
        promptOnly: prompt,
        runOnEdit: lv.runOnEdit,
        substituteRegex,
        minDepth: lv.minDepth,
        maxDepth: lv.maxDepth,
        description: lv.description,
    });
}

/**
 * Converts each script Lumiverse would import. Lumiverse skips a script with no name or no
 * find regex (regex-scripts.service.ts:2200-2204), and so does the preview. Lumiverse runs
 * scripts by `sort_order` (:1203-1238), so the list comes out in that order.
 */
function convertList(list: unknown[], notes: NoteList): RegexScript[] {
    const read: { lv: LumiverseScript; pending: string[]; order: number }[] = [];
    let skipped = 0;
    list.forEach((item, i) => {
        const pending: string[] = [];
        let lv: LumiverseScript | null = null;
        if (isLumiverseScriptObject(item)) lv = fromLumiverse(item);
        else if (isSillyTavernShaped(item)) lv = fromSillyTavernImport(item, i, (message) => pending.push(message));
        if (!lv || !lv.name || !lv.findRegex) {
            skipped++;
            return;
        }
        // A script without one gets 0 (:746), or its place in the file when it's in SillyTavern's form (:2194).
        const given = (item as Record_).sort_order;
        const order = typeof given === 'number' ? given : isLumiverseScriptObject(item) ? 0 : i;
        read.push({ lv, pending, order });
    });
    // The sort keeps the file's order for equal numbers.
    const sorted = [...read].sort((a, b) => a.order - b.order);
    if (sorted.some((entry, i) => entry !== read[i])) {
        notes.add(null, 'Lumiverse runs these scripts by their `sort_order`, which differs from their order in the file. The list follows `sort_order`.');
    }
    const out = sorted.map(({ lv, pending }, at) => {
        for (const message of pending) notes.add(at, message);
        return toSillyTavern(lv, at, notes);
    });
    if (skipped > 0) {
        notes.add(
            null,
            skipped === 1
                ? 'Lumiverse skips 1 script in this file that has no name or no find regex. The preview skips it too.'
                : `Lumiverse skips ${skipped} scripts in this file that have no name or no find regex. The preview skips them too.`,
        );
    }
    return out;
}

/** {{setvar}} and {{setglobalvar}} in a Loom preset's prompt blocks. */
function scanBlockVariables(preset: Record_): SuggestedVariable[] {
    const inner = isRecord(preset.preset) ? preset.preset : preset;
    // A backend preset keeps its blocks in prompt_order (frontend/src/lib/loom/service.ts:548).
    const blocks = Array.isArray(inner.blocks) ? inner.blocks : Array.isArray(inner.prompt_order) ? inner.prompt_order : [];
    const out: SuggestedVariable[] = [];
    for (const block of blocks) {
        if (!isRecord(block) || typeof block.content !== 'string' || !block.content.includes('{{')) continue;
        for (const setter of scanVariableSetters(block.content)) {
            out.push({
                scope: setter.scope,
                name: setter.name,
                value: setter.value,
                source: str(block.name) || str(block.id),
                enabled: block.enabled !== false,
            });
        }
    }
    return out;
}

export function loadLumiverseFile(text: string): LoadedScripts {
    const data = parseJsonText(text);
    const notes = new NoteList();
    const kind = detectLumiverseFile(text);
    let scripts: RegexScript[];
    let suggestedVariables: SuggestedVariable[] = [];
    switch (kind) {
        case 'regex-array':
            scripts = convertList(isRegexExport(data) ? data.scripts : (data as unknown[]), notes);
            break;
        case 'regex':
            scripts = convertList([data], notes);
            break;
        case 'preset':
            scripts = convertList(presetScripts(data as Record_), notes);
            suggestedVariables = scanBlockVariables(data as Record_);
            break;
        default:
            throw new Error('This is not a Lumiverse preset or regex file.');
    }
    return { kind, frontend: 'lumiverse', scripts, suggestedVariables, notes: notes.notes };
}

export const lumiverseAdapter: FormatAdapter = {
    frontend: 'lumiverse',
    detect: detectLumiverseFile,
    load: loadLumiverseFile,
};
