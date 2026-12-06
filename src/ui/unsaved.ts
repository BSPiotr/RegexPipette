// Tracks the scripts changed since the last open or export, for the prompt before opening
// another file and for the browser's prompt when the tab closes.

import { reviewChanges } from '../core/index.ts';
import type { ExportScope } from './export.ts';
import { SOURCES, type Entry, type Source } from './suite.ts';

/** The suite as of the last open or export. Rows are matched by uid. */
export interface CleanState {
    scripts: Record<string, Pick<Entry, 'source' | 'script'>>;
    /** Row order in each source. */
    order: Record<Source, string[]>;
}

export function cleanStateOf(entries: readonly Entry[]): CleanState {
    const scripts: CleanState['scripts'] = {};
    for (const e of entries) scripts[e.uid] = { source: e.source, script: e.script };
    const order = Object.fromEntries(SOURCES.map((s) => [s, entries.filter((e) => e.source === s).map((e) => e.uid)])) as CleanState['order'];
    return { scripts, order };
}

/**
 * The clean state after opening a file: its rows are clean, the rows of a file it replaced
 * are gone, and every other row keeps its state, so edits made before the open stay unexported.
 * The new rows go at the end of their source, as `addScriptsFile` puts them.
 */
export function cleanAfterOpen(clean: CleanState, removed: ReadonlySet<string>, added: readonly Entry[]): CleanState {
    const keep = (uid: string) => !removed.has(uid);
    const scripts = Object.fromEntries(Object.entries(clean.scripts).filter(([uid]) => keep(uid)));
    for (const e of added) scripts[e.uid] = { source: e.source, script: e.script };
    const order = Object.fromEntries(
        SOURCES.map((s) => [s, [...(clean.order[s] ?? []).filter(keep), ...added.filter((e) => e.source === s).map((e) => e.uid)]]),
    ) as CleanState['order'];
    return { scripts, order };
}

/** Rows added, removed, moved, or edited since the clean state, by uid. */
export function unexportedUids(entries: readonly Entry[], clean: CleanState): Set<string> {
    const changed = new Set<string>();
    for (const source of SOURCES) {
        const before = (clean.order[source] ?? []).flatMap((uid) => {
            const s = clean.scripts[uid];
            return s && s.source === source ? [{ key: uid, script: s.script }] : [];
        });
        const after = entries.filter((e) => e.source === source).map((e) => ({ key: e.uid, script: e.script }));
        for (const change of reviewChanges(before, after).changes) changed.add(change.key);
    }
    return changed;
}

/** The clean state after an export of `scope`. */
export function markExported(clean: CleanState, scope: ExportScope, entries: readonly Entry[], uids: readonly string[]): CleanState {
    if (scope.kind === 'suite' || scope.kind === 'preset') {
        const source: Source = scope.kind === 'preset' ? 'preset' : scope.source;
        const scripts = Object.fromEntries(Object.entries(clean.scripts).filter(([, s]) => s.source !== source));
        const rows = entries.filter((e) => e.source === source);
        for (const e of rows) scripts[e.uid] = { source: e.source, script: e.script };
        return { scripts, order: { ...clean.order, [source]: rows.map((e) => e.uid) } };
    }
    // One script, a selection, or a group: their edits are exported. Their place in the suite
    // is exported only with the suite, so a new row stays unexported until then.
    const scripts = { ...clean.scripts };
    for (const uid of uids) {
        const e = entries.find((x) => x.uid === uid);
        const was = scripts[uid];
        if (e && was) scripts[uid] = { source: was.source, script: e.script };
    }
    return { ...clean, scripts };
}

/** `You have changes to 12 scripts that aren't exported.` */
export function unsavedText(count: number): string {
    return count === 1 ? "You have changes to 1 script that isn't exported." : `You have changes to ${count} scripts that aren't exported.`;
}
