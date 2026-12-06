// What each `Export` option writes, the review shown before it, and the default file name.

import { reviewChanges, st, type Review, type ReviewScript } from '../core/index.ts';
import type { LoadedFile, LoadedScripts } from './model.ts';
import { originKey, SOURCE_LABELS, type Entry, type Source } from './suite.ts';

export type ExportScope =
    | { kind: 'script'; uid: string }
    | { kind: 'selection'; uids: string[] }
    | { kind: 'group'; uids: string[]; title: string }
    | { kind: 'suite'; source: Source }
    | { kind: 'preset' };

export const SCOPE_LABELS: Record<ExportScope['kind'], string> = {
    script: 'This script',
    selection: 'Selected scripts',
    group: 'This group',
    suite: 'Suite',
    preset: 'Full preset',
};

export interface ExportPlan {
    scope: ExportScope;
    fileName: string;
    text: string;
    review: Review;
    /** The rows the export writes. */
    uids: string[];
}

const isStPreset = (f: LoadedFile) => f.kind === 'preset' && f.frontend === 'sillytavern';
const keyOf = (e: Entry) => (e.origin ? originKey(e.origin) : e.uid);
const reviewList = (list: readonly Entry[]): ReviewScript[] => list.map((e) => ({ key: keyOf(e), script: e.script }));

/** Each element's position in a preset's script array, for each script in order. */
const presetIndices = new WeakMap<LoadedFile, number[]>();
function rawIndex(file: LoadedFile, scriptIndex: number): number {
    if (file.frontend !== 'sillytavern') return -1;
    if (file.kind !== 'preset') return scriptIndex;
    let indices = presetIndices.get(file);
    if (!indices) {
        const raw = (st.parsePreset(file.file.text).raw.extensions as Record<string, unknown> | undefined)?.regex_scripts;
        indices = Array.isArray(raw) ? raw.flatMap((o, i) => (st.isRegexScriptObject(o) ? [i] : [])) : [];
        presetIndices.set(file, indices);
    }
    return indices[scriptIndex] ?? -1;
}

/**
 * The scripts to write. A script from `baseFile` keeps its place in that file, so the export
 * can keep its text. Scripts from other files keep their key order only.
 */
function exportItems(list: readonly Entry[], loaded: LoadedScripts | null, baseFile: LoadedFile | null): st.ExportScript[] {
    return list.map((e) => {
        if (!e.origin || !loaded) return { script: e.script };
        const file = loaded.files.find((f) => f.file.id === e.origin!.fileId);
        const original = (file?.scripts[e.origin.index] as Record<string, unknown> | undefined) ?? null;
        const index = file && file === baseFile ? rawIndex(file, e.origin.index) : null;
        return { script: e.script, original, index: index === -1 ? null : index };
    });
}

/** `name (edited).json`, without doubling ` (edited)` on a file exported before. */
export function editedName(name: string): string {
    const base = name.replace(/\.json$/i, '').replace(/ \(edited\)$/, '');
    return `${base} (edited).json`;
}

/** The loaded file every script in `list` came from, when there is exactly one. */
function singleFile(list: readonly Entry[], loaded: LoadedScripts | null): LoadedFile | null {
    if (!loaded || list.length === 0 || list.some((e) => !e.origin)) return null;
    const ids = new Set(list.map((e) => e.origin!.fileId));
    return ids.size === 1 ? (loaded.files.find((f) => f.file.id === [...ids][0]) ?? null) : null;
}

export function canExport(scope: ExportScope, entries: readonly Entry[], loaded: LoadedScripts | null): boolean {
    switch (scope.kind) {
        case 'script':
            return entries.some((e) => e.uid === scope.uid);
        case 'selection':
        case 'group':
            return scope.uids.length > 0;
        case 'suite':
            return entries.some((e) => e.source === scope.source) || (loaded?.baseline.some((e) => e.source === scope.source) ?? false);
        case 'preset':
            return !!loaded?.files.some(isStPreset);
    }
}

/** Builds the file an export writes and the review shown before it. */
export function planExport(scope: ExportScope, entries: readonly Entry[], loaded: LoadedScripts | null): ExportPlan {
    const baseline = loaded?.baseline ?? [];
    const byUid = new Map(entries.map((e) => [e.uid, e]));
    const pick = (uids: readonly string[]) => entries.filter((e) => uids.includes(e.uid));
    /** The loaded versions of `list`, in load order. */
    const before = (list: readonly Entry[]) => {
        const keys = new Set(list.filter((e) => e.origin).map(keyOf));
        return baseline.filter((e) => keys.has(keyOf(e)));
    };

    switch (scope.kind) {
        case 'script': {
            const entry = byUid.get(scope.uid);
            const list = entry ? [entry] : [];
            const file = singleFile(list, loaded);
            // A script from a one-script regex file goes back into that file's form and name.
            const fromSingle = file?.kind === 'regex' && file.frontend === 'sillytavern';
            const items = exportItems(list, loaded, fromSingle ? file : null);
            return {
                scope,
                uids: list.map((e) => e.uid),
                fileName: editedName(fromSingle ? file.file.fileName : st.scriptFileName(entry?.script.scriptName ?? 'script')),
                text: fromSingle ? st.exportRegexFile(items, file.file.text) : st.exportScripts(items, false),
                review: reviewChanges(reviewList(before(list)), reviewList(list)),
            };
        }
        case 'selection':
        case 'group': {
            const list = pick(scope.uids);
            const name = scope.kind === 'group' ? scope.title : 'selection';
            return {
                scope,
                uids: list.map((e) => e.uid),
                fileName: editedName(st.scriptFileName(name)),
                text: st.exportScripts(exportItems(list, loaded, null), true),
                review: reviewChanges(reviewList(before(list)), reviewList(list)),
            };
        }
        case 'suite': {
            const list = entries.filter((e) => e.source === scope.source);
            const loadedList = baseline.filter((e) => e.source === scope.source);
            // When the source is one regex file, the export keeps that file's text and form.
            const file = singleFile(loadedList, loaded);
            // Only a SillyTavern file can take the scripts back; others export as a SillyTavern array.
            const base = file && file.kind !== 'preset' && file.frontend === 'sillytavern' ? file : null;
            const items = exportItems(list, loaded, base);
            return {
                scope,
                uids: list.map((e) => e.uid),
                fileName: editedName(base ? base.file.fileName : file ? `${file.name} ${SOURCE_LABELS[scope.source].toLowerCase()} scripts` : st.scriptFileName(`${scope.source} scripts`)),
                text: base ? st.exportRegexFile(items, base.file.text) : st.exportScripts(items, true),
                review: reviewChanges(reviewList(loadedList), reviewList(list)),
            };
        }
        case 'preset': {
            const preset = loaded?.files.find(isStPreset);
            if (!preset) throw new Error('No SillyTavern preset is open.');
            const list = entries.filter((e) => e.source === 'preset');
            const loadedList = baseline.filter((e) => e.origin?.fileId === preset.file.id);
            return {
                scope,
                uids: list.map((e) => e.uid),
                fileName: editedName(preset.file.fileName),
                text: st.exportPreset(preset.file.text, exportItems(list, loaded, preset)),
                review: reviewChanges(reviewList(loadedList), reviewList(list)),
            };
        }
    }
}

/** `14 changes in 9 scripts`, or `No changes`. */
export function reviewSummary(review: Review): string {
    if (review.changeCount === 0) return 'No changes';
    const changes = `${review.changeCount} ${review.changeCount === 1 ? 'change' : 'changes'}`;
    return `${changes} in ${review.scriptCount} ${review.scriptCount === 1 ? 'script' : 'scripts'}`;
}

/** Starts a download of `text` as `fileName`. */
export function downloadText(text: string, fileName: string): void {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
