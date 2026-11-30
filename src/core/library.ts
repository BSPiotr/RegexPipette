// The script library: entries of one script or a bundle of scripts that work together, and
// the pack file that carries them. The format is described in docs/library-format.md.

import type { RegexScript, Target } from './model.ts';
import { isRegexScriptObject } from './formats/st/regex-file.ts';
import { parseJsonText, SILLYTAVERN_JSON_STYLE, stringifyJson } from './formats/json-text.ts';

export const LIBRARY_FORMAT = 'regex-pipette-library';
export const LIBRARY_VERSION = 1;

export interface LibrarySource {
    /** The file the scripts came from. */
    file: string;
    /** The preset's name, when they came from a preset. */
    preset?: string;
}

export interface LibraryEntry {
    id: string;
    /** `script` holds one script, `bundle` an ordered list that works together. */
    kind: 'script' | 'bundle';
    name: string;
    description: string;
    tags: string[];
    /** Text that shows the entry's effect. */
    sample: string;
    source: LibrarySource | null;
    /** ISO 8601 date and time. */
    addedAt: string;
    /** The scripts, field for field as SillyTavern stores them. */
    scripts: RegexScript[];
    /** Set on entries from the starter library, so a deleted one can be restored. */
    starterId?: string;
}

export interface LibraryPack {
    format: typeof LIBRARY_FORMAT;
    version: typeof LIBRARY_VERSION;
    entries: LibraryEntry[];
}

export function isLibraryPack(value: unknown): value is { format: string; version: unknown; entries: unknown } {
    return !!value && typeof value === 'object' && (value as { format?: unknown }).format === LIBRARY_FORMAT;
}

const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

/** Reads one entry, filling in missing fields. Throws with a message for the user. */
export function readEntry(value: unknown, position: number): LibraryEntry {
    if (!value || typeof value !== 'object') throw new Error(`Entry ${position + 1} is not an object.`);
    const v = value as Record<string, unknown>;
    const scripts = Array.isArray(v.scripts) ? v.scripts : [];
    if (scripts.length === 0) throw new Error(`Entry ${position + 1} has no scripts.`);
    if (!scripts.every(isRegexScriptObject)) throw new Error(`Entry ${position + 1} has an item that is not a regex script.`);
    const source = v.source && typeof v.source === 'object' ? (v.source as Record<string, unknown>) : null;
    const entry: LibraryEntry = {
        id: text(v.id) || `entry-${position + 1}`,
        kind: v.kind === 'bundle' || (v.kind !== 'script' && scripts.length > 1) ? 'bundle' : 'script',
        name: text(v.name) || text((scripts[0] as RegexScript).scriptName, 'Untitled'),
        description: text(v.description),
        tags: Array.isArray(v.tags) ? v.tags.filter((t): t is string => typeof t === 'string') : [],
        sample: text(v.sample),
        source: source && typeof source.file === 'string' ? { file: source.file, ...(typeof source.preset === 'string' ? { preset: source.preset } : {}) } : null,
        addedAt: text(v.addedAt) || new Date(0).toISOString(),
        scripts: scripts as RegexScript[],
    };
    if (typeof v.starterId === 'string') entry.starterId = v.starterId;
    return entry;
}

/** Reads a library pack. Throws with a message for the user. */
export function parseLibraryPack(source: string | unknown): LibraryEntry[] {
    const data = typeof source === 'string' ? parseJsonText(source) : source;
    if (!isLibraryPack(data)) throw new Error('This is not a Regex Pipette library pack.');
    if (data.version !== LIBRARY_VERSION) throw new Error(`This library pack has version ${String(data.version)}. Regex Pipette reads version ${LIBRARY_VERSION}.`);
    if (!Array.isArray(data.entries)) throw new Error('The library pack has no entries list.');
    return data.entries.map(readEntry);
}

/** Writes a library pack, indented with 4 spaces like SillyTavern's files. */
export function serializeLibraryPack(entries: readonly LibraryEntry[]): string {
    const pack: LibraryPack = { format: LIBRARY_FORMAT, version: LIBRARY_VERSION, entries: [...entries] };
    return stringifyJson(pack, SILLYTAVERN_JSON_STYLE);
}

/**
 * What makes two scripts the same for the library: find regex, replace string, trim strings,
 * placement, and both flags. Names, IDs, and the other settings don't count.
 */
export function scriptFingerprint(s: RegexScript): string {
    const placement = Array.isArray(s.placement) ? [...s.placement].sort((a, b) => a - b) : [];
    return JSON.stringify([s.findRegex, s.replaceString, Array.isArray(s.trimStrings) ? s.trimStrings : [], placement, !!s.markdownOnly, !!s.promptOnly]);
}

export interface AddPlan {
    /** Entries to store. */
    added: LibraryEntry[];
    /** Entries left out because every script in them is already in the library. */
    skipped: LibraryEntry[];
    addedScripts: number;
    skippedScripts: number;
}

/**
 * Decides which new entries to store. A script already in the library, alone or in a bundle,
 * is skipped. A bundle is skipped when all its scripts are; otherwise it's stored whole, since
 * its scripts work together. Entries in the same batch count against each other too.
 */
export function planAdd(existing: readonly LibraryEntry[], incoming: readonly LibraryEntry[]): AddPlan {
    const known = new Set(existing.flatMap((e) => e.scripts.map(scriptFingerprint)));
    const plan: AddPlan = { added: [], skipped: [], addedScripts: 0, skippedScripts: 0 };
    for (const entry of incoming) {
        const prints = entry.scripts.map(scriptFingerprint);
        if (prints.every((p) => known.has(p))) {
            plan.skipped.push(entry);
            plan.skippedScripts += prints.length;
            continue;
        }
        plan.added.push(entry);
        plan.addedScripts += prints.length;
        for (const p of prints) known.add(p);
    }
    return plan;
}

/** What an entry's preview runs with: the target its scripts change, a placement, and a depth. */
export interface EntryPreviewSettings {
    target: Target;
    placement: number;
    depth: number;
}

export function entryPreviewSettings(entry: Pick<LibraryEntry, 'scripts'>): EntryPreviewSettings {
    const { scripts } = entry;
    const target: Target = scripts.some((s) => s.markdownOnly) ? 'display' : scripts.some((s) => s.promptOnly) ? 'prompt' : 'saved';
    // The placement most scripts have, AI output when that's a tie or there is none.
    const counts = new Map<number, number>();
    for (const s of scripts) for (const p of Array.isArray(s.placement) ? s.placement : []) counts.set(p, (counts.get(p) ?? 0) + 1);
    let placement = 2;
    for (const [p, n] of counts) if (n > (counts.get(placement) ?? 0)) placement = p;
    // Deep enough for every script with a minimum depth to run.
    const depth = Math.max(0, ...scripts.map((s) => (typeof s.minDepth === 'number' ? s.minDepth : 0)));
    return { target, placement, depth };
}
