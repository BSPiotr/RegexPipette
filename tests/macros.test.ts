import { describe, expect, it } from 'vitest';
import { evaluateMacros } from '../src/core/pipeline/macros/engine.ts';
import { createMacroReport, createVariableReader, type MacroEnv } from '../src/core/pipeline/macros/env.ts';
import { scanVariableSetters } from '../src/core/pipeline/macros/scan.ts';
import { sanitizeRegexMacro } from '../src/core/pipeline/run-script.ts';
import { createRandom } from '../src/core/pipeline/random.ts';

function makeEnv(local: Record<string, unknown> = {}, global: Record<string, unknown> = {}, seed = 'test'): MacroEnv {
    const report = createMacroReport();
    return {
        names: { user: 'Rin', char: 'Mx. Vale' },
        variables: {
            local: createVariableReader(local as never, (n) => report.unsetLocalVariables.add(n)),
            global: createVariableReader(global as never, (n) => report.unsetGlobalVariables.add(n)),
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
        expect(evaluateMacros('{{setvar::x::{{user}}}} {{time}}', env)).toBe('{{setvar::x::Rin}} {{time}}');
        expect([...env.report.unknownMacros].sort()).toEqual(['setvar', 'time']);
    });

    it('leaves variable shorthand writes in place', () => {
        const env = makeEnv();
        expect(evaluateMacros('{{.x = 1}}', env)).toBe('{{.x = 1}}');
        expect([...env.report.unknownMacros]).toEqual(['.x=']);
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
