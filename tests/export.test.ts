import { describe, expect, it } from 'vitest';
import { diffLines, findArraySpan, parseJsonText, reviewChanges, st, type RegexScript, type ReviewScript } from '../src/core/index.ts';
import { readPrivate, readPublic, type PrivateExample } from './helpers.ts';

type Item = { script: RegexScript; original: Record<string, unknown>; index: number };

/** The scripts at `path` in a file, as the app passes them to an export. */
function itemsOf(text: string, path: string[]): Item[] {
    let value: unknown = parseJsonText(text);
    for (const key of path) value = (value as Record<string, unknown>)[key];
    return (value as Record<string, unknown>[]).map((o, index) => ({ script: o as RegexScript, original: o, index }));
}

const PRESET_PATH = ['extensions', 'regex_scripts'];

function changedLines(a: string, b: string): number {
    const x = a.split('\n');
    const y = b.split('\n');
    if (x.length !== y.length) return Math.abs(x.length - y.length) + 1000;
    return x.filter((line, i) => line !== y[i]).length;
}

describe('findArraySpan', () => {
    it('finds a nested array and its elements', () => {
        const text = '{\n    "a": 1,\n    "extensions": {\n        "regex_scripts": [\n            {"x": "]"},\n            2\n        ]\n    }\n}';
        const span = findArraySpan(text, PRESET_PATH)!;
        expect(span.depth).toBe(2);
        expect(text.slice(span.start, span.end).startsWith('[')).toBe(true);
        expect(span.items.map((s) => text.slice(s.start, s.end))).toEqual(['{"x": "]"}', '2']);
        expect(findArraySpan(text, ['missing'])).toBeNull();
        expect(findArraySpan('[1, [2], 3]', [])!.items).toHaveLength(3);
    });
});

describe('export', () => {
    it('gives back an unedited regex array file byte for byte', () => {
        const text = readPublic('demo-regex-array.json');
        expect(st.exportRegexFile(itemsOf(text, []), text)).toBe(text);
    });

    it('gives back an unedited single regex file byte for byte', () => {
        const text = readPublic('demo-regex.json');
        const object = parseJsonText(text) as Record<string, unknown>;
        expect(st.exportRegexFile([{ script: object as RegexScript, original: object, index: 0 }], text)).toBe(text);
    });

    it('gives back an unedited preset byte for byte', () => {
        const text = readPublic('demo-preset.json');
        expect(st.exportPreset(text, itemsOf(text, PRESET_PATH))).toBe(text);
    });

    it('changes one line when one script is turned off', () => {
        const text = readPublic('demo-preset.json');
        const items = itemsOf(text, PRESET_PATH);
        items[0] = { ...items[0]!, script: { ...items[0]!.script, disabled: !items[0]!.script.disabled } };
        const out = st.exportPreset(text, items);
        expect(changedLines(text, out)).toBe(1);
    });

    it('writes a move as the new order and keeps each script text', () => {
        const text = readPublic('demo-regex-array.json');
        const items = itemsOf(text, []);
        expect(items.length).toBeGreaterThan(1);
        const moved = [items[1]!, items[0]!, ...items.slice(2)];
        const out = st.exportRegexFile(moved, text);
        expect((parseJsonText(out) as RegexScript[]).map((s) => s.scriptName)).toEqual(moved.map((i) => i.script.scriptName));
        expect(out.length).toBe(text.length);
    });

    it('writes a new script with the file indent, and keeps the original key order of an edit', () => {
        const text = readPublic('demo-preset.json');
        const items = itemsOf(text, PRESET_PATH);
        const edited = { ...items[0]!, script: { ...items[0]!.script, scriptName: 'Renamed', extra: 1 } };
        const added = { script: { ...items[0]!.script, id: 'new-id', scriptName: 'Added' } };
        const out = st.exportPreset(text, [edited, ...items.slice(1), added]);
        const list = (parseJsonText(out) as { extensions: { regex_scripts: Record<string, unknown>[] } }).extensions.regex_scripts;
        expect(Object.keys(list[0]!)).toEqual([...Object.keys(items[0]!.original), 'extra']);
        expect(list.at(-1)!.scriptName).toBe('Added');
        expect(out).toContain('\n            {\n                "id": "new-id"');
        // Everything outside the array is the same.
        const span = findArraySpan(text, PRESET_PATH)!;
        expect(out.startsWith(text.slice(0, span.start))).toBe(true);
        expect(out.endsWith(text.slice(span.end))).toBe(true);
    });

    it('writes one script or an array the way SillyTavern exports them', () => {
        const script = parseJsonText(readPublic('demo-regex.json')) as RegexScript;
        expect(st.exportScripts([{ script }])).toBe(JSON.stringify(script, null, 4));
        expect(st.exportScripts([{ script }, { script }])).toBe(JSON.stringify([script, script], null, 4));
        expect(st.scriptFileName('Color: Speech v1.2')).toBe('regex-color__speech_v1_2.json');
    });

    const presets: PrivateExample[] = ['bride', 'shiro', 'sola', 'vexa'];
    for (const key of presets) {
        const text = readPrivate(key);
        it.skipIf(!text)(`round-trips ${key} byte for byte, and one toggle changes one line`, () => {
            const items = itemsOf(text!, PRESET_PATH);
            expect(st.exportPreset(text!, items)).toBe(text);
            const k = Math.floor(items.length / 2);
            items[k] = { ...items[k]!, script: { ...items[k]!.script, disabled: !items[k]!.script.disabled } };
            expect(changedLines(text!, st.exportPreset(text!, items))).toBe(1);
        });
    }
});

describe('reviewChanges', () => {
    const s = (name: string, extra: Partial<RegexScript> = {}): RegexScript => ({
        scriptName: name,
        findRegex: '/a/g',
        replaceString: 'b',
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        ...extra,
    });
    const list = (names: string[]): ReviewScript[] => names.map((n) => ({ key: n, script: s(n) }));

    it('shows one script moved down as one move, with both positions', () => {
        const before = list(['A', 'B', 'C', 'D', 'E', 'F']);
        const after = [before[1]!, before[2]!, before[3]!, before[4]!, before[0]!, before[5]!];
        const review = reviewChanges(before, after);
        expect(review.changes).toEqual([{ kind: 'moved', key: 'A', name: 'A', oldIndex: 0, newIndex: 4 }]);
        expect(review.changeCount).toBe(1);
        expect(review.scriptCount).toBe(1);
    });

    it('reports the script moved down past its neighbor as the move', () => {
        const before = list(['A', 'B']);
        expect(reviewChanges(before, [before[1]!, before[0]!]).changes).toEqual([{ kind: 'moved', key: 'A', name: 'A', oldIndex: 0, newIndex: 1 }]);
    });

    it('lists added and removed scripts and each changed field', () => {
        const before = list(['A', 'B', 'C']);
        const after: ReviewScript[] = [
            { key: 'A', script: s('A', { disabled: true, findRegex: '/x/g', placement: [1, 2] }) },
            before[2]!,
            { key: 'new', script: s('N') },
        ];
        const review = reviewChanges(before, after);
        const kinds = review.changes.map((c) => (c.kind === 'field' ? `field:${c.label}` : c.kind));
        expect(kinds).toEqual(['removed', 'field:Find Regex', 'field:Affects', 'field:On', 'added']);
        expect(review.changeCount).toBe(5);
        expect(review.scriptCount).toBe(3);
        const find = review.changes.find((c) => c.kind === 'field' && c.field === 'findRegex');
        expect(find && find.kind === 'field' && find.diff).toEqual([
            { kind: 'removed', text: '/a/g' },
            { kind: 'added', text: '/x/g' },
        ]);
        const placement = review.changes.find((c) => c.kind === 'field' && c.field === 'placement');
        expect(placement && placement.kind === 'field' && placement.after).toBe('User Input, AI Output');
    });

    it('shows a script turned off as the On switch going from On to Off', () => {
        const before: ReviewScript[] = [{ key: 'A', script: s('A') }, { key: 'B', script: s('B', { disabled: true }) }];
        const after: ReviewScript[] = [
            { key: 'A', script: s('A', { disabled: true, promptOnly: true }) },
            { key: 'B', script: s('B', { disabled: false }) },
        ];
        const text = reviewChanges(before, after).changes.map((c) => (c.kind === 'field' ? `${c.label}: ${c.before} → ${c.after}` : c.kind));
        expect(text).toEqual(['On: On → Off', 'Alter Outgoing Prompt: Off → On', 'On: Off → On']);
        expect(text.join(' | ')).not.toMatch(/disabled/i);
    });

    it('diffs lines with common lines kept', () => {
        expect(diffLines('a\nb\nc\nd', 'a\nc\nx\nd')).toEqual([
            { kind: 'same', text: 'a' },
            { kind: 'removed', text: 'b' },
            { kind: 'same', text: 'c' },
            { kind: 'added', text: 'x' },
            { kind: 'same', text: 'd' },
        ]);
    });
});

describe('preset arrays with elements that are not scripts', () => {
    const a = { scriptName: 'A', findRegex: '/a/g', replaceString: 'b' };
    const c = { scriptName: 'C', findRegex: '/c/g', replaceString: 'd' };
    const text = JSON.stringify({ prompts: [], extensions: { regex_scripts: [a, null, c] } }, null, 4);
    // The app passes only the scripts, with their positions in the file.
    const scripts = [
        { script: a as unknown as RegexScript, original: a, index: 0 },
        { script: c as unknown as RegexScript, original: c, index: 2 },
    ];

    it('keep them on an unedited export', () => {
        expect(st.exportPreset(text, scripts)).toBe(text);
    });

    it('keep them in place when a script changes', () => {
        const edited = [scripts[0]!, { ...scripts[1]!, script: { ...c, replaceString: 'e' } as unknown as RegexScript }];
        const list = (parseJsonText(st.exportPreset(text, edited)) as { extensions: { regex_scripts: unknown[] } }).extensions.regex_scripts;
        expect(list).toEqual([a, null, { ...c, replaceString: 'e' }]);
    });
});
