// The suite: every loaded script in run order, with its source, and the edits made to it.
// Each entry keeps a link to the script it came from, so the app can show what changed and
// revert it. Pure functions only. App state holds the entries and an undo history.

import { getExecutionOrder, type PipelineOptions, type RegexScript } from '../core/index.ts';

export type Source = 'global' | 'preset' | 'character';

/** SillyTavern runs global, then preset, then character scripts (engine.js:11-16, :98-100). */
export const SOURCES: readonly Source[] = ['global', 'preset', 'character'];

export const SOURCE_LABELS: Record<Source, string> = { global: 'Global', preset: 'Preset', character: 'Character' };

export interface Origin {
    /** The loaded file the script came from. */
    fileId: string;
    /** Position in that file's script list. */
    index: number;
}

export interface Entry {
    /** Stable id for the session. Not the script's own `id`, which can repeat or be missing. */
    uid: string;
    source: Source;
    /** null for a script made in the app. */
    origin: Origin | null;
    script: RegexScript;
}

export function originKey(origin: Origin): string {
    return `${origin.fileId}#${origin.index}`;
}

export function entriesFromScripts(fileId: string, source: Source, scripts: RegexScript[]): Entry[] {
    return scripts.map((script, index) => ({ uid: `${fileId}#${index}`, source, origin: { fileId, index }, script }));
}

const rank = (source: Source) => SOURCES.indexOf(source);

/** Puts entries in source order, keeping the order within each source. */
export function sortBySource(entries: Entry[]): Entry[] {
    return entries
        .map((entry, i) => ({ entry, i }))
        .sort((a, b) => rank(a.entry.source) - rank(b.entry.source) || a.i - b.i)
        .map((x) => x.entry);
}

/** Index where entries of `source` end, which is where a script added to that source goes. */
export function sourceEnd(entries: Entry[], source: Source): number {
    let end = 0;
    entries.forEach((e, i) => {
        if (rank(e.source) <= rank(source)) end = i + 1;
    });
    return end;
}

/** Index where entries of `source` start. */
export function sourceStart(entries: Entry[], source: Source): number {
    const i = entries.findIndex((e) => rank(e.source) >= rank(source));
    return i === -1 ? entries.length : i;
}

// ---- Comparing with the loaded files ----

export type Baseline = Map<string, { source: Source; script: RegexScript }>;

export function buildBaseline(entries: Entry[]): Baseline {
    const map: Baseline = new Map();
    for (const e of entries) if (e.origin) map.set(originKey(e.origin), { source: e.source, script: e.script });
    return map;
}

const sameCache = new WeakMap<RegexScript, WeakMap<RegexScript, boolean>>();

/** Field-by-field comparison. Results are cached, since edited scripts are new objects. */
export function sameScript(a: RegexScript, b: RegexScript): boolean {
    if (a === b) return true;
    let inner = sameCache.get(a);
    const cached = inner?.get(b);
    if (cached !== undefined) return cached;
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let same = true;
    for (const key of keys) {
        const x = a[key];
        const y = b[key];
        if (x === y) continue;
        if (typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y)) continue;
        same = false;
        break;
    }
    if (!inner) sameCache.set(a, (inner = new WeakMap()));
    inner.set(b, same);
    return same;
}

export type ChangeKind = 'new' | 'edited' | 'moved to another source' | null;

/** How an entry differs from the loaded file, or null when it doesn't. */
export function entryChange(entry: Entry, baseline: Baseline): ChangeKind {
    if (!entry.origin) return 'new';
    const base = baseline.get(originKey(entry.origin));
    if (!base) return 'new';
    if (!sameScript(base.script, entry.script)) return 'edited';
    if (base.source !== entry.source) return 'moved to another source';
    return null;
}

export interface ChangeSummary {
    /** Scripts that are new, edited, or in another source, plus deleted scripts. */
    changed: number;
    deleted: number;
    /** The loaded scripts are in a different order. */
    reordered: boolean;
}

export function summarizeChanges(entries: Entry[], baselineOrder: Entry[], baseline: Baseline): ChangeSummary {
    const present = new Set(entries.filter((e) => e.origin).map((e) => originKey(e.origin!)));
    const deleted = baselineOrder.filter((e) => !present.has(originKey(e.origin!))).length;
    const changed = entries.filter((e) => entryChange(e, baseline) !== null).length + deleted;
    const order = entries.filter((e) => e.origin && baseline.has(originKey(e.origin))).map((e) => originKey(e.origin!));
    const expected = baselineOrder.map((e) => originKey(e.origin!)).filter((k) => present.has(k));
    const reordered = order.some((k, i) => k !== expected[i]);
    return { changed, deleted, reordered };
}

// ---- Edits ----

export function updateScript(entries: Entry[], uid: string, patch: Partial<RegexScript>): Entry[] {
    return entries.map((e) => (e.uid === uid ? { ...e, script: { ...e.script, ...patch } } : e));
}

export function setDisabled(entries: Entry[], uids: Iterable<string>, disabled: boolean): Entry[] {
    const set = new Set(uids);
    return entries.map((e) => (set.has(e.uid) && e.script.disabled !== disabled ? { ...e, script: { ...e.script, disabled } } : e));
}

/**
 * Moves the entries in `uids` so they sit before the entry now at `index` (entries.length
 * for the end), in `source`. They keep their order among themselves.
 */
export function moveEntries(entries: Entry[], uids: Iterable<string>, index: number, source: Source): Entry[] {
    const set = new Set(uids);
    const moving = entries.filter((e) => set.has(e.uid)).map((e) => (e.source === source ? e : { ...e, source }));
    if (moving.length === 0) return entries;
    const before = entries.slice(0, index).filter((e) => !set.has(e.uid));
    const after = entries.slice(index).filter((e) => !set.has(e.uid));
    return sortBySource([...before, ...moving, ...after]);
}

/**
 * Moves the selected entries one step up or down. At the edge of a source, an entry moves
 * into the next source instead.
 */
export function moveByOne(entries: Entry[], uids: Iterable<string>, direction: -1 | 1): Entry[] {
    const set = new Set(uids);
    const list = [...entries];
    const indices = list.map((e, i) => (set.has(e.uid) ? i : -1)).filter((i) => i !== -1);
    if (indices.length === 0) return entries;
    const order = direction === -1 ? indices : [...indices].reverse();
    for (const i of order) {
        const j = i + direction;
        const entry = list[i]!;
        const neighbor = list[j];
        if (neighbor && set.has(neighbor.uid)) continue;
        if (neighbor && neighbor.source === entry.source) {
            list[j] = entry;
            list[i] = neighbor;
            continue;
        }
        // At the edge of its source: join the next source over, at its near end.
        const next = SOURCES[rank(entry.source) + direction];
        if (next) list[i] = { ...entry, source: next };
    }
    return sortBySource(list);
}

export function insertAfter(entries: Entry[], entry: Entry, afterUid: string | null): Entry[] {
    const at = afterUid ? entries.findIndex((e) => e.uid === afterUid) : -1;
    const index = at === -1 ? sourceEnd(entries, entry.source) : at + 1;
    const placed = at === -1 ? entry : { ...entry, source: entries[at]!.source };
    return sortBySource([...entries.slice(0, index), placed, ...entries.slice(index)]);
}

export function removeEntries(entries: Entry[], uids: Iterable<string>): Entry[] {
    const set = new Set(uids);
    return entries.filter((e) => !set.has(e.uid));
}

/** Restores one entry's script and source from the loaded file. */
export function revertEntry(entries: Entry[], uid: string, baseline: Baseline): Entry[] {
    return sortBySource(
        entries.map((e) => {
            if (e.uid !== uid || !e.origin) return e;
            const base = baseline.get(originKey(e.origin));
            return base ? { ...e, source: base.source, script: base.script } : e;
        }),
    );
}

let counter = 0;

/** A random id in the form SillyTavern's uuidv4 makes. */
export function uuid(): string {
    const c = globalThis.crypto;
    if (c?.randomUUID) return c.randomUUID();
    counter++;
    return `00000000-0000-4000-8000-${String(Date.now() + counter).padStart(12, '0').slice(-12)}`;
}

export function newUid(): string {
    return `new-${uuid()}`;
}

/**
 * A new script with the values SillyTavern's regex editor starts with
 * (onRegexEditorOpenClick, public/scripts/extensions/regex/index.js:799-810, saved at :850-869):
 * `Alter Chat Display`, `Run On Edit`, and `User Input` checked, everything else off or empty.
 * Empty depth fields save as NaN, which JSON writes as null. SillyTavern refuses to save a script
 * with no name (index.js:524), so the app gives it one.
 */
export function newScript(name: string): RegexScript {
    return {
        id: uuid(),
        scriptName: name,
        findRegex: '',
        replaceString: '',
        trimStrings: [],
        placement: [1],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };
}

/** A name that no entry uses yet: `base`, then `base 2`, `base 3`, and so on. */
export function uniqueName(entries: Entry[], base: string): string {
    const names = new Set(entries.map((e) => e.script.scriptName));
    if (!names.has(base)) return base;
    for (let n = 2; ; n++) if (!names.has(`${base} ${n}`)) return `${base} ${n}`;
}

export function duplicateEntry(entries: Entry[], uid: string): { entries: Entry[]; uid: string } | null {
    const source = entries.find((e) => e.uid === uid);
    if (!source) return null;
    const copy: Entry = {
        uid: newUid(),
        source: source.source,
        origin: null,
        script: { ...structuredClone(source.script), id: uuid(), scriptName: uniqueName(entries, `${source.script.scriptName} (copy)`) },
    };
    return { entries: insertAfter(entries, copy, uid), uid: copy.uid };
}

// ---- Undo history ----

export interface History {
    past: Entry[][];
    present: Entry[];
    future: Entry[][];
    /** Edits with the same key in a short time merge into one undo step, such as typing. */
    lastKey: string | null;
    lastAt: number;
    /** The entries when a knob drag started. The drag's edits become one undo step when it ends. */
    dragBase?: Entry[] | null;
}

const HISTORY_LIMIT = 300;
const MERGE_MS = 1000;

export function createHistory(present: Entry[]): History {
    return { past: [], present, future: [], lastKey: null, lastAt: 0 };
}

export function commit(history: History, next: Entry[], key: string | null = null, now = Date.now()): History {
    history = endDrag(history);
    if (next === history.present) return history;
    if (key && key === history.lastKey && now - history.lastAt < MERGE_MS) {
        return { ...history, present: next, future: [], lastAt: now };
    }
    const past = [...history.past, history.present].slice(-HISTORY_LIMIT);
    return { past, present: next, future: [], lastKey: key, lastAt: now };
}

/** An edit during a knob drag: it changes the entries without adding an undo step. */
export function dragEdit(history: History, next: Entry[]): History {
    if (next === history.present) return history;
    return { ...history, present: next, future: [], dragBase: history.dragBase ?? history.present, lastKey: null, lastAt: 0 };
}

/** Ends a knob drag: everything since it started becomes one undo step. */
export function endDrag(history: History): History {
    const base = history.dragBase;
    if (!base) return history;
    const { dragBase: _dragBase, ...rest } = history;
    if (base === history.present) return rest;
    return { ...rest, past: [...history.past, base].slice(-HISTORY_LIMIT), lastKey: null, lastAt: 0 };
}

export function undo(history: History): History {
    history = endDrag(history);
    const previous = history.past.at(-1);
    if (!previous) return history;
    return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future], lastKey: null, lastAt: 0 };
}

export function redo(history: History): History {
    history = endDrag(history);
    const next = history.future[0];
    if (!next) return history;
    return { past: [...history.past, history.present], present: next, future: history.future.slice(1), lastKey: null, lastAt: 0 };
}

// ---- Rerunning from the first change ----

/**
 * The script index to resume a run from after the suite changed from `previous` to `next`, or
 * null to run everything. Every step that runs before that script must be unchanged, which
 * with unsaved input includes the Saved pass.
 */
export function resumeIndex(
    previous: RegexScript[],
    next: RegexScript[],
    options: Pick<PipelineOptions, 'target' | 'inputIsSaved'>,
): number | null {
    const order = getExecutionOrder(next, options);
    const before = getExecutionOrder(previous, options);
    for (let step = 0; step < order.length; step++) {
        const { index, pass } = order[step]!;
        const old = before[step];
        if (!old || old.index !== index || old.pass !== pass || previous[index] !== next[index]) {
            return step === 0 ? null : index;
        }
    }
    // Nothing changed, or scripts were only removed from the end: -1 matches no script, so the
    // pipeline reuses every step.
    return order.length === 0 ? null : -1;
}
