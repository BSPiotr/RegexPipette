import { describe, expect, it } from 'vitest';
import { detectFormat, FRONTENDS, loadFormat, runPipeline, type LoadedScripts, type RegexScript } from '../src/core/index.ts';
import { readPublic } from './helpers.ts';

const loadScripts = (name: string): LoadedScripts => {
    const loaded = loadFormat(readPublic(name), name);
    if (loaded.kind === 'chat') throw new Error('expected scripts');
    return loaded;
};

const notesFor = (loaded: LoadedScripts, index: number) => loaded.notes.filter((n) => n.script === index).map((n) => n.message);

describe('format detection across frontends', () => {
    it('gives each public fixture to the right adapter', () => {
        expect(detectFormat(readPublic('demo-preset.json'))).toEqual({ frontend: 'sillytavern', kind: 'preset' });
        expect(detectFormat(readPublic('demo-regex.json'))).toEqual({ frontend: 'sillytavern', kind: 'regex' });
        expect(detectFormat(readPublic('demo-regex-array.json'))).toEqual({ frontend: 'sillytavern', kind: 'regex-array' });
        expect(detectFormat(readPublic('demo-chat.jsonl'))).toEqual({ frontend: 'sillytavern', kind: 'chat' });
        expect(detectFormat(readPublic('lumiverse-regex.json'))).toEqual({ frontend: 'lumiverse', kind: 'regex-array' });
        expect(detectFormat(readPublic('lumiverse-preset.json'))).toEqual({ frontend: 'lumiverse', kind: 'preset' });
        expect(detectFormat(readPublic('tavo-regex.json'))).toEqual({ frontend: 'tavo', kind: 'regex-array' });
    });

    it('reads single scripts and bare arrays', () => {
        const lumiverse = { name: 'a', find_regex: 'x', replace_string: 'y' };
        expect(detectFormat(JSON.stringify(lumiverse))).toEqual({ frontend: 'lumiverse', kind: 'regex' });
        expect(detectFormat(JSON.stringify([lumiverse]))).toEqual({ frontend: 'lumiverse', kind: 'regex-array' });
        const tavo = { name: 'a', findRegex: '/x/g', replaceString: 'y', placements: ['char'], timing: 'display' };
        expect(detectFormat(JSON.stringify(tavo))).toEqual({ frontend: 'tavo', kind: 'regex' });
        expect(detectFormat(JSON.stringify([tavo]))).toEqual({ frontend: 'tavo', kind: 'regex-array' });
    });

    it('leaves files that no adapter reads', () => {
        expect(detectFormat('{"hello": 1}')).toBeNull();
        expect(detectFormat('not json')).toBeNull();
        expect(() => loadFormat('{"hello": 1}')).toThrow(/Regex Pipette reads/);
    });

    it('gives SillyTavern files no notes', () => {
        expect(loadScripts('demo-preset.json').notes).toEqual([]);
    });

    it('lists every frontend with a reference page', () => {
        for (const info of Object.values(FRONTENDS)) expect(info.notes).toMatch(/^docs\/.+\.md$/);
    });
});

describe('Lumiverse adapter', () => {
    const file = loadScripts('lumiverse-regex.json');
    const [weather, scratchpad, nameTag, sticky] = file.scripts as [RegexScript, RegexScript, RegexScript, RegexScript];

    it('converts fields to SillyTavern names, in SillyTavern key order', () => {
        expect(file.frontend).toBe('lumiverse');
        expect(weather).toEqual({
            id: 'demo-weather',
            scriptName: 'Bold the weather line',
            findRegex: '/^Weather: (.+)$/gm',
            replaceString: '<b>Weather:</b> $1',
            trimStrings: [],
            placement: [2],
            disabled: false,
            markdownOnly: true,
            promptOnly: false,
            runOnEdit: false,
            substituteRegex: 0,
            minDepth: null,
            maxDepth: null,
            description: 'Wraps the label of a weather line in bold.',
        });
        expect(Object.keys(scratchpad).slice(0, 4)).toEqual(['id', 'scriptName', 'findRegex', 'replaceString']);
        expect(notesFor(file, 0)).toEqual([]);
    });

    it('maps targets to the two flags', () => {
        expect([scratchpad.markdownOnly, scratchpad.promptOnly, scratchpad.minDepth]).toEqual([false, true, 2]);
        expect([nameTag.markdownOnly, nameTag.promptOnly]).toEqual([true, false]);
    });

    it('notes each difference that changes the output', () => {
        const notes = notesFor(file, 2).join('\n');
        expect(notes).toMatch(/memory/);
        expect(notes).toMatch(/each new reply before saving/);
        expect(notes).toMatch(/macros in the replacement as text/);
        expect(notes).toMatch(/trim strings from the whole result/);

        const stickyNotes = notesFor(file, 3).join('\n');
        expect(stickyNotes).toMatch(/no target/);
        expect(stickyNotes).toMatch(/`gy`/);
        expect(stickyNotes).toMatch(/whole text after the replacement/);
        expect(sticky.disabled).toBe(true);
    });

    it('runs a converted script with the pipeline', () => {
        const result = runPipeline([weather], 'Weather: rain\nHello', { user: 'U', char: 'C' }, { target: 'display', placement: 2, depth: 0 });
        expect(result.output).toBe('<b>Weather:</b> rain\nHello');
    });

    it('reads a Loom preset, with its block variables', () => {
        const preset = loadScripts('lumiverse-preset.json');
        expect(preset.kind).toBe('preset');
        expect(preset.scripts.map((s) => s.scriptName)).toEqual(['Mood badge', 'Old SillyTavern script']);
        expect(preset.scripts[0]!.substituteRegex).toBe(1);
        expect(preset.suggestedVariables).toEqual([
            { scope: 'local', name: 'mood', value: 'calm', source: 'Mood setup', enabled: true },
            { scope: 'global', name: 'accent', value: '#c07040', source: 'Theme color', enabled: false },
        ]);
    });

    it('converts a SillyTavern script the way Lumiverse imports it', () => {
        const old = loadScripts('lumiverse-preset.json').scripts[1]!;
        // No flags become `gi`, placement 3 is dropped, and a minDepth of -1 becomes no limit.
        expect(old.findRegex).toBe('/OOC:.*$/gi');
        expect(old.placement).toEqual([2]);
        expect(old.minDepth).toBeNull();
        expect(old.promptOnly).toBe(true);
        const notes = notesFor(loadScripts('lumiverse-preset.json'), 1).join('\n');
        expect(notes).toMatch(/flags `gi`/);
        expect(notes).toMatch(/slash command placement/);
        expect(notes).toMatch(/negative Min Depth/);
    });
});

describe('Lumiverse edge cases', () => {
    const load = (value: unknown) => {
        const loaded = loadFormat(JSON.stringify(value));
        if (loaded.kind === 'chat') throw new Error('expected scripts');
        return loaded;
    };

    it('escapes a line break in a pattern, so SillyTavern reads the whole pattern', () => {
        const script = load({ name: 'a', find_regex: 'foo\nbar', flags: 'g' }).scripts[0]!;
        expect(script.findRegex).toBe('/foo\\u000abar/g');
        const result = runPipeline([{ ...script, markdownOnly: true }], 'xfoo\nbarx', { user: 'U', char: 'C' }, { target: 'display', placement: 2 });
        expect(result.output).toBe('xx');
    });

    it('skips scripts that Lumiverse skips, and says how many', () => {
        const loaded = load([
            { name: 'kept', find_regex: 'x' },
            { name: 'no pattern', find_regex: '' },
            { name: '', find_regex: 'y' },
        ]);
        expect(loaded.scripts.map((s) => s.scriptName)).toEqual(['kept']);
        expect(loaded.notes.find((n) => n.script === null)?.message).toMatch(/skips 2 scripts/);
    });

    it('reads an object with scriptName as a SillyTavern script, as Lumiverse does', () => {
        const loaded = load({
            type: 'lumiverse_regex_scripts',
            scripts: [{ scriptName: 'A', find_regex: '/x/g', placement: [2], markdownOnly: true }],
        });
        expect(loaded.scripts[0]).toMatchObject({ findRegex: '/x/g', placement: [2], markdownOnly: true });
    });

    it('reads one target written as a plain string', () => {
        const loaded = load({ name: 'a', find_regex: 'x', target: 'display' });
        expect(loaded.scripts[0]).toMatchObject({ markdownOnly: true, promptOnly: false });
        expect(load({ name: 'a', find_regex: 'x' }).scripts[0]).toMatchObject({ markdownOnly: false, promptOnly: false });
    });

    it('lists scripts by sort_order, with each note on its own script', () => {
        const s = (name: string, sort_order?: number, trim_strings: string[] = []) => ({ name, find_regex: 'x', target: ['display'], sort_order, trim_strings });
        const loaded = load([s('third', 3), s('second', 2, ['-']), s('first', 0), s('also first')]);
        // Equal numbers keep the file's order, and a script without one counts as 0.
        expect(loaded.scripts.map((x) => x.scriptName)).toEqual(['first', 'also first', 'second', 'third']);
        expect(loaded.notes.filter((n) => n.script !== null).map((n) => n.script)).toEqual([2]);
        expect(loaded.notes.find((n) => n.script === null)?.message).toMatch(/follows `sort_order`/);
        expect(load([s('a', 1), s('b', 2)]).notes).toEqual([]);
    });

    it('notes a placement with no SillyTavern equivalent', () => {
        const loaded = load({ name: 'a', find_regex: 'x', placement: ['slash_command'], target: ['display'] });
        expect(loaded.notes.map((n) => n.message).join()).toMatch(/SillyTavern has no equivalent for this script.s placement `slash_command`/);
    });

    it('reads block variables from a backend preset', () => {
        const loaded = load({
            prompt_order: [{ name: 'b', content: '{{setglobalvar::x::1}}', enabled: true }],
            parameters: {},
            prompts: {},
            metadata: {},
        });
        expect(loaded.kind).toBe('preset');
        expect(loaded.suggestedVariables).toEqual([{ scope: 'global', name: 'x', value: '1', source: 'b', enabled: true }]);
    });
});

describe('Tavo adapter', () => {
    const file = loadScripts('tavo-regex.json');
    const [thoughts, notes, tidy] = file.scripts as [RegexScript, RegexScript, RegexScript];

    it('converts entries to SillyTavern fields', () => {
        expect(file.frontend).toBe('tavo');
        expect(thoughts).toMatchObject({
            scriptName: 'Pipette Demo: Italic thoughts',
            findRegex: '/\\(\\((.+?)\\)\\)/g',
            placement: [2],
            markdownOnly: true,
            promptOnly: false,
            disabled: false,
        });
        expect(notes).toMatchObject({ placement: [1, 2], markdownOnly: false, promptOnly: true, minDepth: 1 });
        expect(tidy).toMatchObject({ markdownOnly: false, promptOnly: false, runOnEdit: true, disabled: true });
    });

    it('says the format is unconfirmed', () => {
        expect(file.notes.find((n) => n.script === null)?.message).toMatch(/hasn't been checked against a Tavo export/);
        expect(FRONTENDS.tavo.support).toBe('unconfirmed');
    });

    it('notes values it does not know', () => {
        const odd = { name: 'a', findRegex: '/x/g', replaceString: 'y', placements: ['narrator'], timing: 'later', substitution: 'odd' };
        const loaded = loadFormat(JSON.stringify(odd));
        if (loaded.kind === 'chat') throw new Error('expected scripts');
        const messages = loaded.notes.filter((n) => n.script === 0).map((n) => n.message);
        expect(messages).toHaveLength(3);
        expect(loaded.scripts[0]!.markdownOnly).toBe(true);
    });
});

describe('solo chat name macros', () => {
    it('resolve as SillyTavern does with no group selected', () => {
        const script = { scriptName: 'n', findRegex: '/x/', replaceString: '{{group}}|{{charIfNotGroup}}|{{groupNotMuted}}|{{notChar}}|<GROUP>', trimStrings: [], placement: [2], disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: false, substituteRegex: 0, minDepth: null, maxDepth: null };
        const result = runPipeline([script], 'x', { user: 'Uma', char: 'Cal' }, { target: 'display', placement: 2 });
        expect(result.output).toBe('Cal|Cal|Cal|Uma|Cal');
    });
});
