import { describe, expect, it } from 'vitest';
import { evaluateMacros } from '../src/core/pipeline/macros/engine.ts';
import { createMacroReport, createVariableStore, type MacroEnv } from '../src/core/pipeline/macros/env.ts';
import { scanSuiteVariables, scanVariableReads, scanVariableSetters, scanVariableWrites } from '../src/core/pipeline/macros/scan.ts';
import { scriptWarnings } from '../src/ui/warnings.ts';
import { sanitizeRegexMacro } from '../src/core/pipeline/run-script.ts';
import { createRandom } from '../src/core/pipeline/random.ts';

function makeEnv(local: Record<string, unknown> = {}, global: Record<string, unknown> = {}, seed = 'test'): MacroEnv {
    const report = createMacroReport();
    return {
        names: { user: 'Rin', char: 'Mx. Vale' },
        variables: {
            local: createVariableStore(local as never, (n) => report.unsetLocalVariables.add(n)),
            global: createVariableStore(global as never, (n) => report.unsetGlobalVariables.add(n)),
        },
        postProcess: (x) => x,
        random: createRandom(seed),
        report,
    };
}

describe('macro engine', () => {
    it('replaces {{user}} and {{char}}, case-insensitively', () => {
        expect(evaluateMacros('{{user}} meets {{CHAR}}.', makeEnv())).toBe('Rin meets Mx. Vale.');
    });

    it('rewrites legacy <USER> and <BOT> markers', () => {
        expect(evaluateMacros('<USER> / <bot>', makeEnv())).toBe('Rin / Mx. Vale');
    });

    it('reads chat variables and turns numeric strings into numbers', () => {
        const env = makeEnv({ weather: 'rain', count: '007' });
        expect(evaluateMacros('{{getvar::weather}} {{getvar::count}} {{getvar weather}}', env)).toBe('rain 7 rain');
    });

    it('reports unset variables and returns an empty string for them', () => {
        const env = makeEnv();
        expect(evaluateMacros('[{{getvar::missing}}][{{getglobalvar::theme.main}}]', env)).toBe('[][]');
        expect([...env.report.unsetLocalVariables]).toEqual(['missing']);
        expect([...env.report.unsetGlobalVariables]).toEqual(['theme.main']);
    });

    it('reads variable shorthand and its read-only operators', () => {
        const env = makeEnv({ a: '2' }, { g: 'x' });
        expect(evaluateMacros('{{.a}} {{$g}} {{.b||none}} {{.a==2}} {{.a>1}}', env)).toBe('2 x none true true');
    });

    it('leaves unknown macros in place, resolves macros nested in them, and reports them', () => {
        const env = makeEnv();
        expect(evaluateMacros('{{time::{{user}}}} {{time}}', env)).toBe('{{time::Rin}} {{time}}');
        expect([...env.report.unknownMacros]).toEqual(['time']);
    });

    it('runs variable writes in text order', () => {
        const env = makeEnv({ n: '1' }, { g: 'a' });
        const text =
            '{{getvar::n}}{{setvar::n::5}}{{getvar::n}} {{incvar::n}} {{addvar::n::2}}{{getvar::n}} {{decvar::n}}';
        expect(evaluateMacros(text, env)).toBe('15 6 8 7');
        const globals =
            '{{addglobalvar::g::b}}{{getglobalvar::g}} {{hasglobalvar::g}} {{deleteglobalvar::g}}{{globalvarexists::g}}';
        expect(evaluateMacros(globals, env)).toBe('ab true false');
        expect(env.report.unknownMacros.size).toBe(0);
    });

    it('sets and reads keys in JSON variables', () => {
        const env = makeEnv();
        expect(evaluateMacros('{{setvarkey::o::mood::calm}}{{getvarkey::o::mood}} {{getvar::o}}', env)).toBe(
            'calm {"mood":"calm"}',
        );
        expect(evaluateMacros('{{setvar::list::[1,2]}}{{addvar::list::3}}{{getvar::list}}', env)).toBe('[1,2,"3"]');
    });

    it('runs the scoped form of setvar', () => {
        const env = makeEnv();
        expect(evaluateMacros('{{setvar::long}}\n  two\n{{/setvar}}[{{getvar::long}}]', env)).toBe('[two]');
    });

    it('runs variable shorthand writes', () => {
        const env = makeEnv({ a: '2' });
        const text =
            '{{.x = 1}}{{.x}} {{.x++}} {{.x += 3}}{{.x}} {{.x -= 1}}{{.x}} {{.y ||= z}} {{.y ??= w}} {{$g = q}}{{$g}}';
        expect(evaluateMacros(text, env)).toBe('1 2 5 4 z z q');
        expect(env.report.unknownMacros.size).toBe(0);
    });

    it('removes comments, including scoped ones', () => {
        expect(evaluateMacros('a{{// note}}b{{//}}two\nlines{{///}}c', makeEnv())).toBe('abc');
    });

    it('removes {{trim}} with the newlines around it', () => {
        expect(evaluateMacros('one\n\n{{trim}}\ntwo', makeEnv())).toBe('onetwo');
    });

    it('trims scoped {{trim}} content', () => {
        expect(evaluateMacros('[{{trim}}\n  padded  \n{{/trim}}]', makeEnv())).toBe('[padded]');
    });

    it('unescapes \\{ and \\} after evaluation', () => {
        expect(evaluateMacros('\\{\\{user\\}\\} and {{user}}', makeEnv())).toBe('{{user}} and Rin');
        // The post-processor runs even when the text has no macros.
        expect(evaluateMacros('a \\{ b', makeEnv())).toBe('a { b');
    });

    it('keeps an unclosed macro as text', () => {
        expect(evaluateMacros('{{user and more', makeEnv())).toBe('{{user and more');
    });

    it('picks {{random}} items with a seed, the same way each time', () => {
        const a = evaluateMacros('{{random::red::green::blue}}', makeEnv({}, {}, 's1'));
        const b = evaluateMacros('{{random::red::green::blue}}', makeEnv({}, {}, 's1'));
        expect(a).toBe(b);
        expect(['red', 'green', 'blue']).toContain(a);
    });

    it('splits the legacy comma form of {{random}}', () => {
        const out = evaluateMacros('{{random:a\\,b,c}}', makeEnv());
        expect(['a,b', 'c']).toContain(out);
    });

    it('applies postProcess to resolved macros only', () => {
        const env = { ...makeEnv(), postProcess: sanitizeRegexMacro };
        expect(evaluateMacros('{{char}}|a.b', env)).toBe('Mx\\. Vale|a.b');
    });
});

describe('sanitizeRegexMacro', () => {
    it('escapes regex characters and control characters', () => {
        expect(sanitizeRegexMacro('a.b*(c)\n')).toBe('a\\.b\\*\\(c\\)\\n');
    });
});

describe('scanVariableSetters', () => {
    it('finds inline and scoped setters', () => {
        const found = scanVariableSetters(
            'x{{setvar::mood::calm}}y{{setglobalvar::theme.main::dusk}}{{setvar::long}}\n two \n{{/setvar}}',
        );
        expect(found.map(({ scope, name, value }) => ({ scope, name, value }))).toEqual([
            { scope: 'local', name: 'mood', value: 'calm' },
            { scope: 'global', name: 'theme.main', value: 'dusk' },
            { scope: 'local', name: 'long', value: 'two' },
        ]);
    });

    it('keeps nested macros in the value unresolved', () => {
        const [found] = scanVariableSetters('{{setvar::who::{{user}}}}');
        expect(found?.value).toBe('{{user}}');
    });
});

describe('scanVariableWrites', () => {
    it('finds every macro that writes a variable, its aliases, and the shorthand writes', () => {
        const text = '{{setvar::a::1}} {{addvar::b::1}} {{incvar::c}} {{decvar::d}} {{flushvar::e}} {{setvarindex::f::0::x}} {{incglobalvar::g}} {{.h += 2}} {{$i ??= 1}} {{.j == 1}} {{getvar::k}}';
        expect(scanVariableWrites(text).map((w) => `${w.scope} ${w.name} ${w.macro}`)).toEqual([
            'local h +=',
            'global i ??=',
            'local a setvar',
            'local b addvar',
            'local c incvar',
            'local d decvar',
            'local e flushvar',
            'local f setvarindex',
            'global g incglobalvar',
        ]);
        expect(scanVariableWrites('{{getvar::x}} {{.y}} {{.y == 2}}')).toEqual([]);
    });

    it('warns about display scripts only', () => {
        const base = { scriptName: 'S', findRegex: '/x/g', replaceString: '{{addvar::n::1}}', trimStrings: [], placement: [2], disabled: false, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null };
        const ids = (markdownOnly: boolean) => scriptWarnings({ ...base, markdownOnly }, { allowExternalMedia: false }).map((w) => w.id);
        expect(ids(true)).toContain('display-variable-write');
        expect(ids(false)).not.toContain('display-variable-write');
    });
});

describe('variable read scan', () => {
    it('finds getvar, getglobalvar, their key forms, and shorthand reads', () => {
        const reads = scanVariableReads(
            '{{getvar::mood}} {{getglobalvar::theme.main}} {{getvarkey::o::k}} {{.hp}} {{$gold > 2}} {{hasglobalvar::flag}}',
        );
        expect(reads).toEqual([
            { scope: 'local', name: 'mood' },
            { scope: 'global', name: 'theme.main' },
            { scope: 'local', name: 'o' },
            { scope: 'local', name: 'hp' },
            { scope: 'global', name: 'gold' },
            { scope: 'global', name: 'flag' },
        ]);
    });

    it('lists each name once with the scripts that read it', () => {
        const scripts = [
            { findRegex: '/{{getglobalvar::tag}}/', replaceString: '{{getglobalvar::tag}}' },
            { findRegex: '/x/', replaceString: 'none' },
            { findRegex: '/y/', replaceString: '{{getvar::mood}}', trimStrings: ['{{getglobalvar::tag}}'] },
        ];
        expect(scanSuiteVariables(scripts)).toEqual([
            { scope: 'global', name: 'tag', scripts: [0, 2] },
            { scope: 'local', name: 'mood', scripts: [2] },
        ]);
    });
});
