import { describe, expect, it } from 'vitest';
import { findRegexProblem, hasWholeMatchToken, missingGroups, runPipeline, type RegexScript } from '../src/core/index.ts';
import { scriptWarnings } from '../src/ui/warnings.ts';

const script = (findRegex: string, replaceString = 'y', rest: Partial<RegexScript> = {}): RegexScript => ({
    id: 'a',
    scriptName: 'a',
    findRegex,
    replaceString,
    trimStrings: [],
    placement: [2],
    disabled: false,
    markdownOnly: true,
    promptOnly: false,
    runOnEdit: true,
    substituteRegex: 0,
    minDepth: null,
    maxDepth: null,
    ...rest,
});

const run = (s: RegexScript, input: string) =>
    runPipeline([s], input, { user: 'U', char: 'C' }, { target: 'display', placement: 2, inputIsSaved: true }).output;
const ids = (s: RegexScript) => scriptWarnings(s, { allowExternalMedia: false }).map((w) => w.id);

describe('a find regex SillyTavern misreads', () => {
    it('reports a line break, and the script then misses its text', () => {
        const s = script('/<t>\nfoo/g', 'Z');
        expect(findRegexProblem(s.findRegex)).toEqual({ kind: 'line-break' });
        expect(run(s, '<t>\nfoo')).toBe('<t>\nfoo');
        expect(run(script('/<t>\\nfoo/g', 'Z'), '<t>\nfoo')).toBe('Z');
    });

    it('reports flags SillyTavern refuses', () => {
        expect(findRegexProblem('/x/gd')).toEqual({ kind: 'flags', flags: 'gd' });
        expect(findRegexProblem('/x/gg')).toEqual({ kind: 'flags', flags: 'gg' });
        expect(run(script('/x/gd', 'Z'), 'x')).toBe('x');
    });

    it('reports text after the last slash', () => {
        expect(findRegexProblem('/x/ g')).toEqual({ kind: 'ignored-end', text: 'g' });
        // Without the g flag, only the first match is replaced.
        expect(run(script('/x/ g', 'Z'), 'xx')).toBe('Zx');
    });

    it('accepts patterns it reads in full', () => {
        for (const ok of ['/x/g', '/a\\/b/gims', '/a/b/g', 'plain', 'a/b', '/x/', '/x/g\n', '', '/\\n/']) expect(findRegexProblem(ok), ok).toBeNull();
    });
});

describe('replacement tokens SillyTavern does not fill in', () => {
    it('reports $&, except before an HTML entity', () => {
        expect(hasWholeMatchToken('[$&]')).toBe(true);
        expect(hasWholeMatchToken('5 $&nbsp;')).toBe(false);
        expect(hasWholeMatchToken('$&#36;')).toBe(false);
        expect(hasWholeMatchToken('$1 & $2')).toBe(false);
        expect(run(script('/b/', '[$&]'), 'b')).toBe('[$&]');
    });

    it('says what each missing group inserts, as the pipeline does', () => {
        const cases: [string, string, string][] = [
            ['$2', 'position', '2'],
            ['$3', 'message', 'a xb'],
            ['$10', 'nothing', ''],
            ['{{match}}2', 'position', '2'],
        ];
        for (const [token, inserts, text] of cases) {
            const s = script('/x(b)/', `[${token}]`);
            expect(missingGroups(s), token).toEqual([{ token, inserts }]);
            expect(run(s, 'a xb'), token).toBe(`a [${text}]`);
        }
        expect(missingGroups(script('/x(?<b>b)/', '$<b>$<nope>'))).toEqual([{ token: '$<nope>', inserts: 'nothing' }]);
    });

    it('accepts groups the pattern has', () => {
        expect(missingGroups(script('/(a)|(?<n>b)(?:c)/g', '$0 $1 $2 $<n> {{match}}'))).toEqual([]);
        expect(missingGroups(script('/(?<=(x))y/', '$1'))).toEqual([]);
        expect(missingGroups(script('/(unclosed/', '$4'))).toEqual([]);
    });

    it('skips a pattern whose macros can add groups', () => {
        expect(missingGroups(script('/{{getvar::p}}/', '$1', { substituteRegex: 1 }))).toEqual([]);
        expect(missingGroups(script('/{{user}}/', '$1', { substituteRegex: 2 }))).toHaveLength(1);
    });
});

describe('the warnings for them', () => {
    it('shows one for each problem', () => {
        expect(ids(script('/a\nb/'))).toEqual(['pattern-misread']);
        expect(ids(script('/a/gd'))).toEqual(['pattern-misread']);
        expect(ids(script('/a/', '$&'))).toEqual(['whole-match-token']);
        expect(ids(script('/a/', '$1$2'))).toEqual(['missing-group']);
        expect(ids(script('/(a)/g', '$1'))).toEqual([]);
    });

    it('names the flags and the fix', () => {
        const text = (s: RegexScript) => scriptWarnings(s, { allowExternalMedia: false })[0]!;
        expect(text(script('/a/gd')).text).toContain('the flags gd');
        expect(text(script('/a\nb/')).text).toContain('Write \\n in place');
        expect(text(script('/(a)/', '$3')).detail).toEqual(['$3 inserts the whole message']);
    });
});
