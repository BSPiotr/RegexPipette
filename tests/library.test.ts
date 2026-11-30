import { describe, expect, it } from 'vitest';
import { entryPreviewSettings, parseLibraryPack, planAdd, scriptFingerprint, serializeLibraryPack, type LibraryEntry, type RegexScript } from '../src/core/index.ts';

const script = (find: string, extra: Partial<RegexScript> = {}): RegexScript => ({
    id: `id-${find}`,
    scriptName: find,
    findRegex: `/${find}/g`,
    replaceString: 'x',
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

const entry = (id: string, scripts: RegexScript[]): LibraryEntry => ({
    id,
    kind: scripts.length > 1 ? 'bundle' : 'script',
    name: id,
    description: '',
    tags: ['t'],
    sample: 'a b c',
    source: { file: 'test.json', preset: 'Test' },
    addedAt: '2026-11-30T00:00:00.000Z',
    scripts,
});

describe('library packs', () => {
    it('reads back what it writes', () => {
        const entries = [entry('one', [script('a')]), entry('two', [script('b'), script('c')])];
        const text = serializeLibraryPack(entries);
        expect(text.startsWith('{\n    "format": "regex-pipette-library",\n    "version": 1,')).toBe(true);
        expect(parseLibraryPack(text)).toEqual(entries);
    });

    it('refuses other files and fills in missing fields', () => {
        expect(() => parseLibraryPack('{"format":"other"}')).toThrow('not a Regex Pipette library pack');
        expect(() => parseLibraryPack('{"format":"regex-pipette-library","version":2,"entries":[]}')).toThrow('version 2');
        expect(() => parseLibraryPack('{"format":"regex-pipette-library","version":1,"entries":[{"scripts":[]}]}')).toThrow('no scripts');
        const [read] = parseLibraryPack(JSON.stringify({ format: 'regex-pipette-library', version: 1, entries: [{ scripts: [script('a'), script('b')] }] }));
        expect(read!.kind).toBe('bundle');
        expect(read!.name).toBe('a');
        expect(read!.tags).toEqual([]);
    });
});

describe('planAdd', () => {
    it('counts scripts as the same by pattern, replacement, trims, placement, and flags', () => {
        expect(scriptFingerprint(script('a'))).toBe(scriptFingerprint(script('a', { scriptName: 'Other', id: 'x', minDepth: 3 })));
        expect(scriptFingerprint(script('a'))).not.toBe(scriptFingerprint(script('a', { promptOnly: true })));
        expect(scriptFingerprint(script('a'))).not.toBe(scriptFingerprint(script('a', { trimStrings: ['x'] })));
    });

    it('skips scripts already in the library, and bundles only when all their scripts are', () => {
        const existing = [entry('one', [script('a')])];
        const plan = planAdd(existing, [entry('dup', [script('a')]), entry('new', [script('b')]), entry('bundle', [script('a'), script('c')]), entry('again', [script('b')])]);
        expect(plan.added.map((e) => e.id)).toEqual(['new', 'bundle']);
        expect(plan.skipped.map((e) => e.id)).toEqual(['dup', 'again']);
        expect(plan.addedScripts).toBe(3);
        expect(plan.skippedScripts).toBe(2);
    });
});

describe('entryPreviewSettings', () => {
    it('picks a target the scripts change and a depth they all run at', () => {
        expect(entryPreviewSettings({ scripts: [script('a')] })).toEqual({ target: 'display', placement: 2, depth: 0 });
        expect(entryPreviewSettings({ scripts: [script('a', { markdownOnly: false, promptOnly: true, minDepth: 2, placement: [1] })] })).toEqual({
            target: 'prompt',
            placement: 1,
            depth: 2,
        });
    });
});
