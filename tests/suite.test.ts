// The app's suite model, grouping rule, and warnings. These are pure modules under src/ui.

import { describe, expect, it } from 'vitest';
import { scanMacroCount, type RegexScript } from '../src/core/index.ts';
import { findGroups, nameParts } from '../src/ui/groups.ts';
import {
    buildBaseline,
    commit,
    createHistory,
    dragEdit,
    duplicateEntry,
    endDrag,
    entriesFromScripts,
    entryChange,
    moveByOne,
    moveEntries,
    newScript,
    redo,
    removeEntries,
    resumeIndex,
    revertEntry,
    setDisabled,
    summarizeChanges,
    undo,
    updateScript,
    type Entry,
} from '../src/ui/suite.ts';
import { cleanAfterOpen, cleanStateOf, unexportedUids } from '../src/ui/unsaved.ts';
import { loadsExternalMedia, scriptWarnings } from '../src/ui/warnings.ts';

const base = (scriptName: string, extra: Partial<RegexScript> = {}): RegexScript => ({ ...newScript(scriptName), findRegex: '/x/', ...extra });

function suite(): Entry[] {
    return [
        ...entriesFromScripts('g', 'global', [base('G1')]),
        ...entriesFromScripts('p', 'preset', [base('P1'), base('P2'), base('P3')]),
        ...entriesFromScripts('c', 'character', [base('C1')]),
    ];
}
const names = (entries: Entry[]) => entries.map((e) => `${e.source[0]}:${e.script.scriptName}`).join(' ');

describe('moving scripts', () => {
    it('moves a selection before a position and keeps its order', () => {
        const e = suite();
        expect(names(moveEntries(e, ['p#1', 'p#2'], 1, 'preset'))).toBe('g:G1 p:P2 p:P3 p:P1 c:C1');
    });

    it('moves a script into another source', () => {
        const loaded = suite();
        const moved = moveEntries(loaded, ['c#0'], 0, 'global');
        expect(names(moved)).toBe('g:C1 g:G1 p:P1 p:P2 p:P3');
        expect(entryChange(moved[0]!, buildBaseline(loaded))).toBe('moved to another source');
    });

    it('moves by one, and across a source edge', () => {
        const e = suite();
        expect(names(moveByOne(e, ['p#1'], -1))).toBe('g:G1 p:P2 p:P1 p:P3 c:C1');
        expect(names(moveByOne(e, ['p#0'], -1))).toBe('g:G1 g:P1 p:P2 p:P3 c:C1');
        expect(names(moveByOne(e, ['g#0'], -1))).toBe(names(e));
    });
});

describe('changes, revert, and history', () => {
    it('counts edited, new, and deleted scripts, and reverts one', () => {
        const loaded = suite();
        const baseline = buildBaseline(loaded);
        let e = updateScript(loaded, 'p#0', { findRegex: '/y/' });
        e = removeEntries(e, ['c#0']);
        const dup = duplicateEntry(e, 'g#0')!;
        e = dup.entries;
        expect(names(e)).toBe('g:G1 g:G1 (copy) p:P1 p:P2 p:P3');
        expect(summarizeChanges(e, loaded, baseline)).toEqual({ changed: 3, deleted: 1, reordered: false });
        e = revertEntry(e, 'p#0', baseline);
        expect(entryChange(e.find((x) => x.uid === 'p#0')!, baseline)).toBeNull();
    });

    it('treats a field typed back to its old value as unchanged', () => {
        const loaded = suite();
        const e = updateScript(updateScript(loaded, 'p#0', { findRegex: '/y/' }), 'p#0', { findRegex: '/x/' });
        expect(entryChange(e.find((x) => x.uid === 'p#0')!, buildBaseline(loaded))).toBeNull();
    });

    it('notices a new order', () => {
        const loaded = suite();
        expect(summarizeChanges(moveEntries(loaded, ['p#2'], 1, 'preset'), loaded, buildBaseline(loaded)).reordered).toBe(true);
    });

    it('undoes and redoes, and merges quick edits with the same key', () => {
        let h = createHistory(suite());
        h = commit(h, setDisabled(h.present, ['p#0'], true), null, 0);
        h = commit(h, updateScript(h.present, 'p#1', { replaceString: 'a' }), 'p#1:replaceString', 10);
        h = commit(h, updateScript(h.present, 'p#1', { replaceString: 'ab' }), 'p#1:replaceString', 500);
        expect(h.past).toHaveLength(2);
        h = undo(h);
        expect(h.present[2]!.script.replaceString).toBe('');
        expect(h.present[1]!.script.disabled).toBe(true);
        h = redo(h);
        expect(h.present[2]!.script.replaceString).toBe('ab');
    });

    it('records a knob drag as one undo step when it ends', () => {
        const start = suite();
        let h = createHistory(start);
        for (const value of ['1px', '2px', '3px']) h = dragEdit(h, updateScript(h.present, 'p#1', { replaceString: value }));
        expect(h.past).toHaveLength(0);
        h = endDrag(h);
        expect(h.past).toHaveLength(1);
        expect(h.dragBase).toBeUndefined();
        h = undo(h);
        expect(h.present).toBe(start);
        // Undo in the middle of a drag ends the drag first.
        h = dragEdit(createHistory(start), updateScript(start, 'p#1', { replaceString: 'x' }));
        expect(undo(h).present).toBe(start);
    });
});

describe('resumeIndex', () => {
    const scripts = suite().map((e) => e.script);
    const saved = { target: 'display' as const, inputIsSaved: true };

    it('resumes from the first changed script', () => {
        const next = [...scripts];
        next[2] = { ...next[2]!, disabled: true };
        expect(resumeIndex(scripts, next, saved)).toBe(2);
        expect(resumeIndex(scripts, [...scripts], saved)).toBe(-1);
        next[0] = { ...next[0]!, disabled: true };
        expect(resumeIndex(scripts, next, saved)).toBeNull();
    });

    it('with unsaved input, stops at a changed script in the Saved pass', () => {
        const mixed = [base('A'), base('Perm', { markdownOnly: false }), base('B')];
        const next = [...mixed];
        next[1] = { ...next[1]!, findRegex: '/z/' };
        // The Saved pass runs Perm first, so nothing can be reused.
        expect(resumeIndex(mixed, next, { target: 'display', inputIsSaved: false })).toBeNull();
    });
});

describe('grouping by name prefix', () => {
    it('reads numbers and labels', () => {
        expect(nameParts('03.07 Story Movement - Sustain')).toEqual({ number: '03', label: 'Story Movement' });
        expect(nameParts('FF6a5 Ledger: Rows')).toEqual({ number: null, label: 'FF6a5 Ledger' });
        expect(nameParts('35 - Voice: Peach')).toEqual({ number: '35', label: 'Voice' });
        expect(nameParts('23 Scene Bar')).toEqual({ number: '23', label: 'Scene Bar' });
        expect(nameParts('Hapuppy Hide Thoughts')).toEqual({ number: null, label: null });
    });

    it('groups neighbors by number first, then by label', () => {
        const entries = entriesFromScripts(
            'f',
            'preset',
            ['01 Props: a', '02 Props: b', '03.01 Chip: x', '03.02 Card: y', 'Vexa - one', 'Vexa - two', 'Lone'].map((n) => base(n)),
        );
        const groups = findGroups(entries);
        expect(groups.map((g) => [g.title, g.start, g.end])).toEqual([
            ['Props', 0, 1],
            ['03 Chip, Card', 2, 3],
            ['Vexa', 4, 5],
        ]);
    });
});

describe('warnings', () => {
    const off = { allowExternalMedia: false };
    const ids = (s: RegexScript, settings = off) => scriptWarnings(s, settings).map((w) => w.id);

    it('flags each condition', () => {
        expect(ids(base('a', { replaceString: '<style type="text/css">.a{}</style>' }))).toContain('style-attributes');
        expect(ids(base('a', { replaceString: '<style>.a{}</style>' }))).not.toContain('style-attributes');
        expect(ids(base('a', { replaceString: '<img src="https://example.com/a.png">' }))).toContain('external-media');
        expect(ids(base('a', { replaceString: '<img src="https://example.com/a.png">' }), { allowExternalMedia: true })).not.toContain(
            'external-media',
        );
        expect(ids(base('a', { findRegex: '/{{char}}:/' }))).toContain('macro-not-substituted');
        expect(ids(base('a', { findRegex: '/{{char}}:/', substituteRegex: 2 }))).not.toContain('macro-not-substituted');
        expect(ids(base('a', { markdownOnly: false }))).toContain('saved-text');
        expect(ids(base('a', { markdownOnly: false, placement: [5] }))).not.toContain('saved-text');
        expect(ids(base('a', { placement: [] }))).toContain('no-placement');
        expect(scriptWarnings(base('a', { replaceString: '{{weather}}' }), off).map((w) => w.text)).toContain('Unknown macro: {{weather}}');
        expect(ids(base('a'))).toEqual([]);
    });

    it('counts media only, not links', () => {
        expect(loadsExternalMedia('<a href="https://example.com">x</a>')).toBe(false);
        expect(loadsExternalMedia('<div style="background: url(https://example.com/a.png)">')).toBe(true);
        expect(loadsExternalMedia('<style>.a { background: url("https://example.com/a.png") }</style>')).toBe(true);
        expect(loadsExternalMedia('<img src="$1">')).toBe(false);
    });

    it('counts only closed macros in a pattern', () => {
        expect(scanMacroCount('/a{2}b{{/')).toBe(0);
        expect(scanMacroCount('/{{user}}/')).toBe(1);
    });
});

describe('unexported changes across a file open', () => {
    it('keeps edits made before the open unexported, and the new rows clean', () => {
        const preset = entriesFromScripts('p', 'preset', [base('A'), base('B')]);
        const clean = cleanStateOf(preset);
        const edited = updateScript(preset, preset[0]!.uid, { replaceString: 'changed' });
        expect([...unexportedUids(edited, clean)]).toEqual([preset[0]!.uid]);

        const added = entriesFromScripts('r', 'global', [base('G')]);
        const next = [...added, ...edited];
        expect([...unexportedUids(next, cleanAfterOpen(clean, new Set(), added))]).toEqual([preset[0]!.uid]);
    });

    it('drops the rows of a replaced preset', () => {
        const old = entriesFromScripts('p', 'preset', [base('A')]);
        const clean = cleanStateOf(old);
        const fresh = entriesFromScripts('q', 'preset', [base('Z')]);
        expect(unexportedUids(fresh, cleanAfterOpen(clean, new Set(old.map((e) => e.uid)), fresh)).size).toBe(0);
    });
});
