// Tavo format adapter. Tavo has no public source. This adapter follows the regex entry fields
// in Tavo's JavaScript API guide (https://docs.tavoai.dev/en/guides/javascript-api/), and the
// UI labels in its regex guide (https://docs.tavoai.dev/en/guides/regular/). No Tavo export has
// been checked yet; docs/tavo-reference.md lists what is unconfirmed.
//
// Tavo also imports SillyTavern presets and regex groups. Those files load through the
// SillyTavern adapter, so this one reads only Tavo's own entry fields.

import type { RegexScript } from '../../model.ts';
import type { FileKind, FormatAdapter, LoadedScripts } from '../adapter.ts';
import { depthLimit, makeScript, NoteList, str, strings } from '../convert.ts';
import { parseJsonText } from '../json-text.ts';

type Record_ = Record<string, unknown>;

const isRecord = (value: unknown): value is Record_ => !!value && typeof value === 'object' && !Array.isArray(value);

/** A Tavo regex entry: SillyTavern's `findRegex`, with Tavo's `placements` or `timing` and no `scriptName`. */
export function isTavoEntryObject(value: unknown): value is Record_ {
    return (
        isRecord(value) &&
        typeof value.findRegex === 'string' &&
        !('scriptName' in value) &&
        (Array.isArray(value.placements) || typeof value.timing === 'string')
    );
}

/** A regex group: `{ id, name, entries }`. */
function isTavoGroup(value: unknown): value is Record_ & { entries: unknown[] } {
    return isRecord(value) && Array.isArray(value.entries) && value.entries.length > 0 && value.entries.every(isTavoEntryObject);
}

export function detectTavoFile(text: string): FileKind | null {
    let data: unknown;
    try {
        data = parseJsonText(text);
    } catch {
        return null;
    }
    if (isTavoGroup(data)) return 'regex-array';
    if (isTavoEntryObject(data)) return 'regex';
    if (Array.isArray(data) && data.length > 0) {
        if (data.every(isTavoEntryObject) || data.every(isTavoGroup)) return 'regex-array';
    }
    return null;
}

const PLACEMENT_TO_ST: Record<string, number> = { user: 1, char: 2, lorebook: 5, reasoning: 6 };

/**
 * Tavo's execution timing as SillyTavern's flags. `display` alters the chat display, `send`
 * alters the outgoing prompt, and `receive` changes the saved reply.
 */
const TIMING_TO_ST: Record<string, { markdownOnly: boolean; promptOnly: boolean; runOnEdit: boolean }> = {
    display: { markdownOnly: true, promptOnly: false, runOnEdit: false },
    send: { markdownOnly: false, promptOnly: true, runOnEdit: false },
    sendAndDisplay: { markdownOnly: true, promptOnly: true, runOnEdit: false },
    receive: { markdownOnly: false, promptOnly: false, runOnEdit: false },
    editAndReceive: { markdownOnly: false, promptOnly: false, runOnEdit: true },
};

const SUBSTITUTION_TO_ST: Record<string, number> = { none: 0, raw: 1, escaped: 2 };

export function tavoEntryToSillyTavern(entry: Record_, index: number, notes: NoteList, group = ''): RegexScript {
    const placements = Array.isArray(entry.placements) ? strings(entry.placements) : ['char'];
    const placement = placements.flatMap((p) => (p in PLACEMENT_TO_ST ? [PLACEMENT_TO_ST[p]!] : []));
    const unknownPlacements = placements.filter((p) => !(p in PLACEMENT_TO_ST));
    if (unknownPlacements.length > 0) {
        notes.add(index, `SillyTavern has no placement for this script's scope \`${unknownPlacements.join('`, `')}\`, so the preview leaves it out.`);
    }

    const timingName = str(entry.timing, 'display');
    const timing = TIMING_TO_ST[timingName] ?? TIMING_TO_ST.display!;
    if (!(timingName in TIMING_TO_ST)) {
        notes.add(index, `Regex Pipette has no mapping for this script's timing \`${timingName}\`, so the preview runs it as \`display\`.`);
    }

    const substitutionName = str(entry.substitution, 'none');
    if (!(substitutionName in SUBSTITUTION_TO_ST)) {
        notes.add(index, `Regex Pipette has no mapping for this script's replace mode \`${substitutionName}\`, so the preview runs it as \`none\`.`);
    }

    const name = str(entry.name) || `Regex ${index + 1}`;
    return makeScript({
        id: typeof entry.id === 'string' ? entry.id : undefined,
        scriptName: group ? `${group}: ${name}` : name,
        findRegex: str(entry.findRegex),
        replaceString: str(entry.replaceString),
        trimStrings: strings(entry.trimStrings),
        placement,
        disabled: entry.enabled === false,
        ...timing,
        substituteRegex: SUBSTITUTION_TO_ST[substitutionName] ?? 0,
        minDepth: depthLimit(entry.minDepth),
        maxDepth: depthLimit(entry.maxDepth),
    });
}

export function loadTavoFile(text: string): LoadedScripts {
    const kind = detectTavoFile(text);
    if (kind !== 'regex' && kind !== 'regex-array') throw new Error('This is not a Tavo regex file.');
    const data = parseJsonText(text);
    const notes = new NoteList();
    notes.add(null, "Tavo support follows Tavo's documentation and hasn't been checked against a Tavo export yet.");
    const scripts: RegexScript[] = [];
    const addEntries = (entries: unknown[], group = '') => {
        for (const entry of entries) {
            if (isTavoEntryObject(entry)) scripts.push(tavoEntryToSillyTavern(entry, scripts.length, notes, group));
        }
    };
    // Entries from a group get the group's name as a prefix, which the script list groups by.
    if (isTavoGroup(data)) addEntries(data.entries, str(data.name));
    else if (isTavoEntryObject(data)) addEntries([data]);
    else if (Array.isArray(data)) {
        const groups = data.every(isTavoGroup);
        for (const item of data) {
            if (groups) addEntries((item as { entries: unknown[] }).entries, str((item as Record_).name));
            else addEntries([item]);
        }
    }
    return { kind, frontend: 'tavo', scripts, suggestedVariables: [], notes: notes.notes };
}

export const tavoAdapter: FormatAdapter = {
    frontend: 'tavo',
    detect: detectTavoFile,
    load: loadTavoFile,
};
