// Moves scripts between the suite and the library: entries made from suite rows and groups,
// files imported straight into the library, and library entries inserted into the suite.

import { isLibraryPack, parseJsonText, parseLibraryPack, st, type LibraryEntry, type LibrarySource, type RegexScript } from '../core/index.ts';
import { findGroups, type Group } from './groups.ts';
import { entriesFromScripts, newUid, sortBySource, uuid, type Entry, type Source } from './suite.ts';

/** Samples longer than this are left out, since they're kept for every entry. */
const MAX_SAMPLE = 20_000;

/** Tags that say where a script runs. */
function flagTags(scripts: readonly RegexScript[]): string[] {
    const tags = new Set<string>();
    for (const s of scripts) {
        if (s.markdownOnly) tags.add('display');
        if (s.promptOnly) tags.add('prompt');
        if (!s.markdownOnly && !s.promptOnly) tags.add('saved');
    }
    return [...tags];
}

export interface NewEntryOptions {
    source: LibrarySource | null;
    /** Name for a bundle. A single script uses its own name. */
    name?: string;
    sample?: string;
    now?: Date;
}

/** A library entry for one script or a bundle. The scripts are copied. */
export function makeLibraryEntry(scripts: readonly RegexScript[], options: NewEntryOptions): LibraryEntry {
    const bundle = scripts.length > 1;
    const first = scripts[0]!;
    const sample = options.sample ?? '';
    return {
        id: uuid(),
        kind: bundle ? 'bundle' : 'script',
        name: (bundle ? options.name : undefined) ?? first.scriptName,
        description: !bundle && typeof first.description === 'string' ? first.description : '',
        tags: bundle ? ['bundle', ...flagTags(scripts)] : flagTags(scripts),
        sample: sample.length <= MAX_SAMPLE ? sample : '',
        source: options.source,
        addedAt: (options.now ?? new Date()).toISOString(),
        scripts: scripts.map((s) => structuredClone(s)),
    };
}

/** What to add from a list of suite rows: groups to keep together, and the rows to add. */
export interface Choice {
    uids: ReadonlySet<string>;
    /** Group keys whose rows go in as one bundle when all of them are chosen. */
    bundles: ReadonlySet<string>;
}

/**
 * Library entries for the chosen rows, in list order. A group whose rows are all chosen and
 * whose key is in `bundles` becomes one bundle. Every other row becomes its own entry.
 */
export function entriesForChoice(rows: readonly Entry[], choice: Choice, source: LibrarySource | null, samples?: (uid: string) => string | undefined): LibraryEntry[] {
    const groups = findGroups([...rows]);
    const groupAt = new Map(groups.map((g) => [g.start, g]));
    const now = new Date();
    const out: LibraryEntry[] = [];
    for (let i = 0; i < rows.length; ) {
        const group = groupAt.get(i);
        if (group) {
            const members = rows.slice(group.start, group.end + 1);
            if (choice.bundles.has(group.key) && members.every((e) => choice.uids.has(e.uid))) {
                out.push(makeLibraryEntry(members.map((e) => e.script), { source, name: group.title, sample: samples?.(members[0]!.uid), now }));
                i = group.end + 1;
                continue;
            }
        }
        const row = rows[i]!;
        if (choice.uids.has(row.uid)) out.push(makeLibraryEntry([row.script], { source, sample: samples?.(row.uid), now }));
        i++;
    }
    return out;
}

/** Every row, with each group as a bundle: what `Add all` adds. */
export function chooseAll(rows: readonly Entry[]): Choice {
    return { uids: new Set(rows.map((e) => e.uid)), bundles: new Set(findGroups([...rows]).map((g) => g.key)) };
}

export function groupsOf(rows: readonly Entry[]): Group[] {
    return findGroups([...rows]);
}

/** The preset name for a file, or nothing for a regex file. */
export function librarySource(fileName: string, isPreset: boolean): LibrarySource {
    const name = fileName.replace(/\.json$/i, '');
    return isPreset ? { file: fileName, preset: name } : { file: fileName };
}

/**
 * Library entries from a file for `Import to library`: a library pack, a SillyTavern regex
 * file or array, or a preset. Throws with a message for the user.
 */
export function entriesFromFile(fileName: string, text: string): LibraryEntry[] {
    let data: unknown;
    try {
        data = parseJsonText(text);
    } catch {
        throw new Error(`${fileName} is not a JSON file.`);
    }
    if (isLibraryPack(data)) return parseLibraryPack(data);
    const kind = st.sillyTavernAdapter.detect(text, fileName);
    if (kind !== 'regex' && kind !== 'regex-array' && kind !== 'preset') {
        throw new Error(`${fileName} is not a library pack, a regex file, or a preset.`);
    }
    const loaded = st.sillyTavernAdapter.load(text, fileName);
    if (loaded.kind === 'chat') throw new Error(`${fileName} is a chat.`);
    const rows = entriesFromScripts('import', 'global', loaded.scripts);
    return entriesForChoice(rows, chooseAll(rows), librarySource(fileName, kind === 'preset'));
}

/** Gives entries that clash with an id in the library a new id. */
export function freshIds(entries: readonly LibraryEntry[], library: readonly LibraryEntry[]): LibraryEntry[] {
    const taken = new Set(library.map((e) => e.id));
    return entries.map((e) => {
        const entry = taken.has(e.id) ? { ...e, id: uuid() } : e;
        taken.add(entry.id);
        return entry;
    });
}

/** Suite rows for a library entry's scripts, with new script IDs. The library keeps its own. */
export function suiteEntriesFor(entry: LibraryEntry, source: Source): Entry[] {
    return entry.scripts.map((s) => ({ uid: newUid(), source, origin: null, script: { ...structuredClone(s), id: uuid() } }));
}

/** Inserts rows before the entry now at `index`, in `source`. */
export function insertAt(entries: readonly Entry[], add: readonly Entry[], index: number, source: Source): Entry[] {
    const placed = add.map((e) => (e.source === source ? e : { ...e, source }));
    return sortBySource([...entries.slice(0, index), ...placed, ...entries.slice(index)]);
}

/** Inserts rows after the row `afterUid`, or at the end of the list when that's null. */
export function insertAfterRow(entries: readonly Entry[], add: readonly Entry[], afterUid: string | null): Entry[] {
    const at = afterUid ? entries.findIndex((e) => e.uid === afterUid) : -1;
    if (at === -1) return insertAt(entries, add, entries.length, entries.at(-1)?.source ?? 'global');
    return insertAt(entries, add, at + 1, entries[at]!.source);
}

/** Tags used in the library, most used first. */
export function libraryTags(library: readonly LibraryEntry[]): string[] {
    const counts = new Map<string, number>();
    for (const e of library) for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([t]) => t);
}

/** Entries whose name, description, or tags contain the query, with the tag when one is set. */
export function filterLibrary(library: readonly LibraryEntry[], query: string, tag: string | null): LibraryEntry[] {
    const q = query.trim().toLowerCase();
    return library.filter((e) => {
        if (tag && !e.tags.includes(tag)) return false;
        if (!q) return true;
        return `${e.name}\n${e.description}\n${e.tags.join(' ')}`.toLowerCase().includes(q);
    });
}

/** The message for an add: how many scripts went in, and how many were already there. */
export function addMessage(addedScripts: number, addedEntries: number, skippedScripts: number): string {
    const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const scripts = (n: number) => count(n, 'script', 'scripts');
    const inEntries = addedEntries !== addedScripts ? ` in ${count(addedEntries, 'entry', 'entries')}` : '';
    const added = addedScripts === 0 ? 'Added nothing.' : `Added ${scripts(addedScripts)}${inEntries}.`;
    if (skippedScripts === 0) return added;
    return `${added} ${scripts(skippedScripts)} ${skippedScripts === 1 ? 'was' : 'were'} already in your library.`;
}
