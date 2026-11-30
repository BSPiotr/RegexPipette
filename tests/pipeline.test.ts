import { describe, expect, it } from 'vitest';
import { runPipeline, st, type PipelineContext, type RegexScript } from '../src/core/index.ts';
import { readPublic } from './helpers.ts';

const preset = st.parsePreset(readPublic('demo-preset.json'));
const chat = st.parseChat(readPublic('demo-chat.jsonl'));
const scripts = preset.scripts;
const byName = (name: string) => scripts.findIndex((s) => s.scriptName === name);

const context: PipelineContext = {
    user: chat.userName,
    char: chat.charName,
    localVariables: chat.variables,
};

function script(overrides: Partial<RegexScript>): RegexScript {
    return {
        scriptName: 'Test',
        findRegex: '/x/g',
        replaceString: '',
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        ...overrides,
    };
}

function runOne(s: Partial<RegexScript>, input: string, ctx: Partial<PipelineContext> = {}) {
    return runPipeline([script(s)], input, { ...context, ...ctx }, { target: 'saved', placement: 2 }).results[0]!;
}

describe('targets', () => {
    it('Saved runs only scripts with neither flag set', () => {
        const r = runPipeline(scripts, 'Hello [mood: calm]', context, { target: 'saved', placement: 2 });
        expect(r.output).toBe('Hello <mood>calm</mood>');
        expect(r.results[byName('Mood: Save tag')]!.status).toBe('ran');
        expect(r.results[byName('Mood: Badge')]!.skipReason).toBe('wrong target');
        expect(r.results[byName('Ellipsis: Both targets')]!.skipReason).toBe('wrong target');
    });

    it('Display runs markdownOnly scripts on saved text', () => {
        const r = runPipeline(scripts, 'Wait... <mood>calm</mood>', context, {
            target: 'display',
            placement: 2,
            depth: 0,
            inputIsSaved: true,
        });
        expect(r.output).toBe('Wait… <span class="mood" title="light rain">calm</span>');
        expect(r.results.find((x) => x.scriptName === 'Mood: Save tag')!.skipReason).toBe('input is saved');
        expect(r.results.find((x) => x.scriptName === 'Notes: Drop old notes from prompt')!.skipReason).toBe(
            'wrong target',
        );
    });

    it('Prompt runs promptOnly scripts, and a script with both flags runs in both', () => {
        const r = runPipeline(scripts, '<notes>n</notes>\nOK...', context, {
            target: 'prompt',
            placement: 2,
            depth: 3,
            inputIsSaved: true,
        });
        expect(r.output).toBe('OK…');
        expect(r.results.find((x) => x.scriptName === 'Mood: Badge')!.skipReason).toBe('wrong target');
    });

    it('runs permanent scripts first when the input is unsaved', () => {
        const r = runPipeline(scripts, 'Hi [mood: calm]', context, { target: 'display', placement: 2, depth: 0 });
        // Script B (Mood: Badge) matches only what script A (Mood: Save tag) wrote.
        expect(r.output).toBe('Hi <span class="mood" title="light rain">calm</span>');
        expect(r.results[0]!.scriptName).toBe('Mood: Save tag');
        expect(r.results[0]!.pass).toBe('saved');
        expect(r.results.find((x) => x.scriptName === 'Mood: Badge')!.matchCount).toBe(1);
    });

    it('skips the chain when script A is off', () => {
        const edited = scripts.map((s) => (s.scriptName === 'Mood: Save tag' ? { ...s, disabled: true } : s));
        const r = runPipeline(edited, 'Hi [mood: calm]', context, { target: 'display', placement: 2, depth: 0 });
        expect(r.results.find((x) => x.scriptName === 'Mood: Save tag')!.skipReason).toBe('disabled');
        expect(r.results.find((x) => x.scriptName === 'Mood: Badge')!.matchCount).toBe(0);
    });
});

describe('placement and depth', () => {
    it('skips scripts for another placement', () => {
        const r = runPipeline(scripts, '  hi  ', context, { target: 'saved', placement: 1 });
        expect(r.output).toBe('hi');
        expect(r.results[byName('Mood: Save tag')]!.skipReason).toBe('wrong placement');
    });

    it('applies minDepth in the Prompt target', () => {
        const input = '<notes>n</notes>\nText';
        for (const [depth, status] of [
            [0, 'skipped'],
            [1, 'skipped'],
            [2, 'ran'],
            [9, 'ran'],
        ] as const) {
            const r = runPipeline(scripts, input, context, {
                target: 'prompt',
                placement: 2,
                depth,
                inputIsSaved: true,
            });
            const result = r.results[byName('Notes: Drop old notes from prompt')]!;
            expect(result.status, `depth ${depth}`).toBe(status);
            if (status === 'skipped') expect(result.skipReason).toBe('outside depth');
        }
    });

    it('applies maxDepth, and null depth turns limits off', () => {
        const s = { maxDepth: 1, findRegex: '/a/', replaceString: 'b' };
        const run = (depth: number | null) =>
            runPipeline([script(s)], 'a', context, { target: 'saved', placement: 2, depth }).results[0]!;
        // The Saved pass ignores depth, as SillyTavern passes no depth when a message arrives.
        expect(run(5).status).toBe('ran');
        const prompt = (depth: number | null) =>
            runPipeline([script({ ...s, promptOnly: true })], 'a', context, {
                target: 'prompt',
                placement: 2,
                depth,
                inputIsSaved: true,
            }).results[0]!;
        expect(prompt(1).status).toBe('ran');
        expect(prompt(2).skipReason).toBe('outside depth');
        expect(prompt(null).status).toBe('ran');
    });

    it('skips scripts without runOnEdit when the text is an edit', () => {
        const r = runPipeline([script({ runOnEdit: false })], 'x', context, {
            target: 'saved',
            placement: 2,
            isEdit: true,
        });
        expect(r.results[0]!.skipReason).toBe('not run on edit');
    });
});

describe('variable writes', () => {
    const writer = script({ scriptName: 'Writer', findRegex: '/x/g', replaceString: '{{setvar::a::1}}{{addvar::n::2}}{{.s = hi}}{{deletevar::gone}}{{$g++}}' });
    const ctx = { ...context, localVariables: { n: '3', gone: 'yes' }, globalVariables: { g: '1' } };
    const rows = (writes: { scope: string; name: string; old: unknown; value: unknown; script: number | null }[]) =>
        writes.map((w) => `${w.script}:${w.scope}:${w.name}:${String(w.old)}>${String(w.value)}`);

    it('lists each write with its old and new value and the script', () => {
        const r = runPipeline([writer], 'x', ctx, { target: 'saved', placement: 2 });
        expect(rows(r.writes)).toEqual(['0:local:a:undefined>1', '0:local:n:3>5', '0:local:s:undefined>hi', '0:local:gone:yes>undefined', '0:global:g:1>2']);
        expect(r.results[0]!.writes).toHaveLength(5);
        // The context's values stay as they were.
        expect(ctx.localVariables.n).toBe('3');
    });

    it('keeps the writes of results taken from a resumed run', () => {
        const other = script({ scriptName: 'Other', findRegex: '/y/g', replaceString: 'z' });
        const first = runPipeline([writer, other], 'xy', ctx, { target: 'saved', placement: 2 });
        const again = runPipeline([writer, other], 'xy', ctx, { target: 'saved', placement: 2, resume: { fromIndex: 1, results: first.results } });
        expect(rows(again.writes)).toEqual(rows(first.writes));
    });

    it('gives writes from a macro pass on the message no script', () => {
        const r = runPipeline([], '{{setvar::m::1}}text', ctx, { target: 'display', placement: 2, isFirstMessage: true, inputIsSaved: true });
        expect(rows(r.writes)).toEqual(['null:local:m:undefined>1']);
    });
});

describe('the edit pass', () => {
    const edit = script({ scriptName: 'Edit', findRegex: '/q/g', replaceString: 'z', minDepth: 5 });
    const noEdit = script({ scriptName: 'No edit', findRegex: '/z/g', replaceString: 'c', runOnEdit: false });
    const display = script({ scriptName: 'Display', findRegex: '/z/g', replaceString: 'y', markdownOnly: true });

    it('runs permanent Run On Edit scripts without depth, then trims and replaces macros, then the target', () => {
        const r = runPipeline([display, noEdit, edit], '  q {{char}} ', context, { target: 'display', placement: 2, depth: 0, editPass: true, inputIsSaved: false });
        expect(r.results.map((x) => [x.scriptName, x.pass, x.status, x.skipReason ?? null])).toEqual([
            ['No edit', 'edit', 'skipped', 'not run on edit'],
            ['Edit', 'edit', 'ran', null],
            ['Display', 'display', 'ran', null],
        ]);
        expect(r.editPassOutput).toBe(`z ${chat.charName}`);
        expect(r.output).toBe(`y ${chat.charName.replace(/z/g, 'y')}`);
    });

    it('is all that runs for the Saved target', () => {
        const r = runPipeline([display, noEdit, edit], 'q', context, { target: 'saved', placement: 2, editPass: true });
        expect(r.output).toBe('z');
        expect(r.results.find((x) => x.scriptName === 'Display')!.skipReason).toBe('wrong target');
    });

    it('tracks sources from the text after its macro pass', () => {
        const r = runPipeline([edit, display], ' q{{char}}', context, { target: 'display', placement: 2, editPass: true, trackSources: true });
        expect(r.output).toBe(`y${chat.charName.replace(/z/g, 'y')}`);
        expect(r.sourceMap!.at(-1)!.end).toBe(r.output.length);
        expect(r.sourceMap!.find((x) => x.start === 0)!.script).toBe(1);
    });
});

describe('substituteRegex', () => {
    it('mode 2 escapes macro values before they enter the regex', () => {
        const r = runPipeline(scripts, 'Mx. Vale and Mxx Vale', context, {
            target: 'display',
            placement: 2,
            depth: 0,
            inputIsSaved: true,
        });
        expect(r.output).toBe('<b>Mx. Vale</b> and Mxx Vale');
        expect(r.results[byName('Name: Bold {{char}}')]!.regexSource).toBe('/Mx\\. Vale/g');
    });

    it('mode 1 inserts macro values raw, so "." matches any character', () => {
        const r = runOne({ findRegex: '/{{char}}/g', replaceString: 'X', substituteRegex: 1 }, 'Mx. Vale and Mxx Vale');
        expect(r.output).toBe('X and X');
    });

    it('mode 0 leaves macros in the regex as written', () => {
        // Without the u flag, a lone "{" is a literal, so the regex matches the text "{{char}}".
        const r = runOne({ findRegex: '/{{char}}/g', replaceString: 'X', substituteRegex: 0 }, 'Mx. Vale {{char}}');
        expect(r.output).toBe('Mx. Vale X');
    });
});

describe('replacement quirks ported from SillyTavern', () => {
    it('{{match}} inserts the whole match', () => {
        expect(runOne({ findRegex: '/b+/g', replaceString: '[{{match}}]' }, 'abbc').output).toBe('a[bb]c');
    });

    it('numbered and named groups', () => {
        const r = runOne({ findRegex: '/(?<k>\\w+)=(\\w+)/g', replaceString: '$2<-$<k>' }, 'a=1 b=2');
        expect(r.output).toBe('1<-a 2<-b');
    });

    it('a missing group becomes empty', () => {
        expect(runOne({ findRegex: '/a(b)?/g', replaceString: '[$1]' }, 'ac').output).toBe('[]c');
    });

    it('a group number past the last group reads the match offset', () => {
        // args = [match, $1, offset, input]. $2 is the offset.
        expect(runOne({ findRegex: '/(b)/', replaceString: '$2' }, 'abc').output).toBe('a1c');
    });

    it('$& and $$ stay literal', () => {
        expect(runOne({ findRegex: '/b/', replaceString: '$&$$' }, 'abc').output).toBe('a$&$$c');
    });

    it('trim strings apply only to inserted groups', () => {
        // Trim strings run in order: "X" first, then "{{char}}" (Mx. Vale).
        const r = runOne(
            { findRegex: '/\\[(.*?)\\]/g', replaceString: 'X-$1-X', trimStrings: ['X', '{{char}}'] },
            '[aXb Mx. Vale]',
        );
        expect(r.output).toBe('X-ab -X');
    });

    it('trim strings use the message name when characterOverride is set', () => {
        const r = runOne(
            { findRegex: '/\\[(.*?)\\]/g', replaceString: '$1', trimStrings: ['{{char}}'] },
            '[Rin says hi]',
            {
                characterOverride: 'Rin',
            },
        );
        expect(r.output).toBe(' says hi');
    });

    it('macros inside captured text are replaced too', () => {
        expect(runOne({ findRegex: '/<(.*?)>/', replaceString: '$1' }, '<{{user}}>').output).toBe('Rin');
    });

    it('a regex without the g flag replaces the first match only', () => {
        const r = runOne({ findRegex: '/a/', replaceString: 'b' }, 'aaa');
        expect(r.output).toBe('baa');
        expect(r.matchCount).toBe(1);
    });

    it('a string without slashes is used as the pattern', () => {
        expect(runOne({ findRegex: 'a.c', replaceString: 'X' }, 'abc').output).toBe('X');
    });

    it('an invalid regex is an error and leaves the text unchanged', () => {
        const r = runOne({ findRegex: '/(/g', replaceString: 'X' }, 'abc');
        expect(r.status).toBe('error');
        expect(r.output).toBe('abc');
        expect(r.error).toMatch(/Invalid find regex/);
    });

    it('a script with an empty find regex is skipped', () => {
        expect(runOne({ findRegex: '' }, 'abc').skipReason).toBe('no find regex');
    });
});

describe('results and resume', () => {
    it('returns one result per script with timing and output', () => {
        const r = runPipeline(scripts, 'Hi [mood: calm]', context, { target: 'display', placement: 2, depth: 0 });
        expect(r.results).toHaveLength(scripts.length);
        expect(new Set(r.results.map((x) => x.index)).size).toBe(scripts.length);
        for (const x of r.results) {
            expect(x.durationMs).toBeGreaterThanOrEqual(0);
            expect(typeof x.output).toBe('string');
        }
        // Each step's input is the previous step's output.
        for (let i = 1; i < r.results.length; i++) expect(r.results[i]!.input).toBe(r.results[i - 1]!.output);
    });

    it('resumes from a script index with cached results', () => {
        const options = { target: 'display' as const, placement: 2, depth: 0 };
        const first = runPipeline(scripts, 'Hi... [mood: calm]', context, options);
        const fromIndex = byName('Name: Bold {{char}}');
        const edited = scripts.map((s, i) => (i === fromIndex ? { ...s, replaceString: '<i>{{match}}</i>' } : s));
        let ran = 0;
        const resumed = runPipeline(edited, 'Hi... [mood: calm] Mx. Vale', context, {
            ...options,
            onScriptStart: () => ran++,
            resume: { fromIndex, results: first.results },
        });
        // The input changed, so the cache doesn't line up and every script runs again.
        expect(ran).toBeGreaterThan(0);

        let reused = -1;
        const again = runPipeline(edited, 'Hi... [mood: calm]', context, {
            ...options,
            onCacheReused: (count) => (reused = count),
            resume: { fromIndex, results: first.results },
        });
        const position = first.results.findIndex((x) => x.index === fromIndex);
        expect(reused).toBe(position);
        expect(again.results.slice(0, position)).toEqual(first.results.slice(0, position));
        expect(again.output).toBe(runPipeline(edited, 'Hi... [mood: calm]', context, options).output);
        expect(resumed.output).toContain('<i>Mx. Vale</i>');
    });

    it('gives the same {{random}} result for the same seed, and per-script streams', () => {
        const s = script({ findRegex: '/x/g', replaceString: '{{random::a::b::c::d::e::f::g::h}}' });
        const run = (seed: string) =>
            runPipeline([s, s], 'xxxxxxxx', context, { target: 'saved', placement: 2, seed }).output;
        expect(run('one')).toBe(run('one'));
        expect(run('one')).toMatch(/^[a-h]{8}$/);
    });

    it('lists unknown macros and unset variables on the run result', () => {
        const s = script({ findRegex: '/x/', replaceString: '{{getglobalvar::demo.theme}}{{time}}' });
        const r = runPipeline([s], 'x', context, { target: 'saved', placement: 2 });
        expect(r.unsetGlobalVariables).toEqual(['demo.theme']);
        expect(r.unknownMacros).toEqual(['time']);
        expect(r.output).toBe('{{time}}');
    });
});

describe('variable writes', () => {
    const writer = script({
        scriptName: 'Write',
        findRegex: '/a/',
        replaceString: '{{setvar::seen::yes}}{{incglobalvar::count}}A',
    });
    const reader = script({ scriptName: 'Read', findRegex: '/A/', replaceString: '[{{getvar::seen}} {{getglobalvar::count}}]' });
    const saved = { target: 'saved' as const, placement: 2 };

    // incglobalvar returns the new value, so the output starts with 5.
    it('carry from one script to the next in the same run', () => {
        const r = runPipeline([writer, reader], 'a', { ...context, globalVariables: { count: '4' } }, saved);
        expect(r.output).toBe('5[yes 5]');
        expect(r.results[0]!.variables?.global.count).toBe(5);
        expect(r.results[1]!.variables).toBeUndefined();
        expect(r.variables.local.seen).toBe('yes');
        expect(r.unsetLocalVariables).toEqual([]);
    });

    it('last for one run only, and leave the context unchanged', () => {
        const globals = { count: '4' };
        const ctx = { ...context, globalVariables: globals };
        const first = runPipeline([writer, reader], 'a', ctx, saved);
        const second = runPipeline([writer, reader], 'a', ctx, saved);
        expect(second.output).toBe(first.output);
        expect(globals).toEqual({ count: '4' });
    });

    it('are restored when a run resumes from cached results', () => {
        const ctx = { ...context, globalVariables: { count: '4' } };
        const full = runPipeline([writer, reader], 'a', ctx, saved);
        const resumed = runPipeline([writer, reader], 'a', ctx, {
            ...saved,
            resume: { fromIndex: 1, results: full.results },
        });
        expect(resumed.results[0]).toBe(full.results[0]);
        expect(resumed.output).toBe('5[yes 5]');
    });
});

describe('first message macro pass', () => {
    const tagger = script({ findRegex: '/Ash/g', replaceString: '<b>{{match}}</b>', markdownOnly: true });

    it('replaces macros before the Display scripts, with {{char}} set to the message name', () => {
        const r = runPipeline(
            [tagger],
            'Hi, {{char}}.',
            { ...context, characterOverride: 'Ash' },
            { target: 'display', placement: 2, isFirstMessage: true, inputIsSaved: true },
        );
        expect(r.macroPassOutput).toBe('Hi, Ash.');
        expect(r.output).toBe('Hi, <b>Ash</b>.');
    });

    it('runs after the Saved pass when the input is unsaved, and only in Display', () => {
        const permanent = script({ findRegex: '/HI/', replaceString: '{{user}} says {{{{char}}}}' });
        const r = runPipeline(
            [permanent],
            'HI',
            { ...context, characterOverride: 'Ash' },
            { target: 'display', placement: 2, isFirstMessage: true },
        );
        expect(r.results[0]!.output).toBe(`${context.user} says {{${context.char}}}`);
        expect(r.macroPassOutput).toBe(`${context.user} says {{${context.char}}}`);
        const prompt = runPipeline([], '{{char}}', context, { target: 'prompt', placement: 2, isFirstMessage: true });
        expect(prompt.output).toBe('{{char}}');
    });

    it('skips everything on empty input', () => {
        const r = runPipeline(scripts, '', context, { target: 'saved', placement: 2 });
        expect(r.results.filter((x) => x.status === 'ran')).toHaveLength(0);
    });
});
