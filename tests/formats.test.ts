import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectFormat, detectJsonStyle, st, stringifyJson } from '../src/core/index.ts';
import { listPrivateFiles, readPublic } from './helpers.ts';

function roundTrip(text: string): string {
    switch (st.detectSillyTavernFile(text)) {
        case 'chat':
            return st.serializeChat(st.parseChat(text));
        case 'preset':
            return st.serializePreset(st.parsePreset(text));
        case 'regex': {
            const file = st.parseRegexFile(text);
            return st.serializeRegexScript(file.scripts[0]!, file.style);
        }
        case 'regex-array': {
            const file = st.parseRegexFile(text);
            return st.serializeRegexArray(file.scripts, file.style);
        }
        default:
            throw new Error('unknown file kind');
    }
}

describe('round-trip of public fixtures', () => {
    for (const name of ['demo-preset.json', 'demo-regex.json', 'demo-regex-array.json', 'demo-chat.jsonl']) {
        it(`${name} comes back byte for byte`, () => {
            const text = readPublic(name);
            expect(roundTrip(text)).toBe(text);
        });
    }
});

describe('round-trip of private examples', () => {
    // Lumiverse and Tavo files only load through their adapters, and nothing writes them back.
    const files = listPrivateFiles().filter((file) => detectFormat(readFileSync(file, 'utf8'), basename(file))?.frontend === 'sillytavern');
    if (files.length === 0) it.skip('examples/private/ is missing', () => {});
    for (const file of files) {
        // All private examples round-trip exactly: JSON.stringify with the detected indent
        // and trailing newline reproduces them. A file with integer-like keys after other keys,
        // or with escaped characters such as \u00e9, could not round-trip byte for byte.
        it(`${basename(file)} comes back byte for byte`, () => {
            const text = readFileSync(file, 'utf8');
            expect(roundTrip(text)).toBe(text);
        });
    }
});

describe('file detection', () => {
    it('tells the four kinds apart', () => {
        expect(st.detectSillyTavernFile(readPublic('demo-preset.json'))).toBe('preset');
        expect(st.detectSillyTavernFile(readPublic('demo-regex.json'))).toBe('regex');
        expect(st.detectSillyTavernFile(readPublic('demo-regex-array.json'))).toBe('regex-array');
        expect(st.detectSillyTavernFile(readPublic('demo-chat.jsonl'))).toBe('chat');
        expect(st.detectSillyTavernFile('{"hello": 1}')).toBeNull();
        expect(st.detectSillyTavernFile('not json')).toBeNull();
    });
});

describe('JSON style', () => {
    it('detects indent and trailing newline', () => {
        expect(detectJsonStyle('{\n    "a": 1\n}')).toMatchObject({ indent: '    ', trailingNewline: false });
        expect(detectJsonStyle('{\n  "a": 1\n}\n')).toMatchObject({ indent: '  ', trailingNewline: true });
        expect(detectJsonStyle('[\n\t1\n]')).toMatchObject({ indent: '\t' });
    });

    it('keeps CRLF and BOM', () => {
        const text = String.fromCharCode(0xfeff) + '{\r\n    "a": 1\r\n}\r\n';
        expect(stringifyJson(JSON.parse(text.slice(1)), detectJsonStyle(text))).toBe(text);
    });
});

describe('preset serializer', () => {
    const text = readPublic('demo-preset.json');
    const preset = st.parsePreset(text);

    it('changes only the edited field of the edited script', () => {
        const edited = preset.scripts.map((s, i) => (i === 1 ? { ...s, disabled: true } : s));
        const out = st.serializePreset(preset, edited);
        const before = text.split('\n');
        const after = out.split('\n');
        expect(after.length).toBe(before.length);
        const changed = after.filter((line, i) => line !== before[i]);
        expect(changed).toEqual(['                "disabled": true,']);
    });

    it('keeps unknown fields and key order', () => {
        const reordered = preset.scripts.slice().reverse();
        const parsed = JSON.parse(st.serializePreset(preset, reordered));
        expect(Object.keys(parsed)).toEqual(Object.keys(JSON.parse(text)));
        expect(parsed.extensions.custom_field).toEqual({ kept: true });
        expect(parsed.extensions.regex_scripts.map((s: { scriptName: string }) => s.scriptName)).toEqual(
            reordered.map((s) => s.scriptName),
        );
    });

    it('adds new fields at the end of a script', () => {
        const edited = preset.scripts.map((s, i) => (i === 0 ? { ...s, newField: 1 } : s));
        const script = JSON.parse(st.serializePreset(preset, edited)).extensions.regex_scripts[0];
        expect(Object.keys(script).at(-1)).toBe('newField');
    });

    it('writes SillyTavern style by default for a new regex file', () => {
        const out = st.serializeRegexScript(preset.scripts[0]!);
        expect(out.startsWith('{\n    "id"')).toBe(true);
        expect(out.endsWith('}')).toBe(true);
    });
});

describe('preset scan', () => {
    it('collects setvar and setglobalvar with the prompt state', () => {
        const preset = st.parsePreset(readPublic('demo-preset.json'));
        expect(st.scanPresetVariables(preset.raw)).toEqual([
            { scope: 'local', name: 'weather', value: 'light rain', source: 'Main Prompt', enabled: true },
            { scope: 'global', name: 'demo.theme', value: 'dusk', source: 'Theme switch', enabled: true },
            { scope: 'local', name: 'notesOn', value: 'yes', source: 'Notes format', enabled: false },
        ]);
    });
});

describe('chat parser', () => {
    const chat = st.parseChat(readPublic('demo-chat.jsonl'));

    it('takes names from messages before the header', () => {
        expect(chat.userName).toBe('Rin');
        expect(chat.charName).toBe('Mx. Vale');
    });

    it('reads chat variables', () => {
        expect(chat.variables).toEqual({ weather: 'light rain', visits: '3' });
    });

    it('counts depth over non-system messages, last one at 0', () => {
        // The hidden message at index 3 has one visible message after it.
        expect(chat.messages.map((m) => m.depth)).toEqual([3, 2, 1, 1, 0]);
    });

    it('gives hidden messages the depth SillyTavern does', () => {
        // The chat in SillyTavern's tests/frontend/RegexDepthHidden.e2e.js.
        const lines = [false, true, false, false, true, false].map((is_system) => JSON.stringify({ name: 'Test', mes: 'word', is_user: false, is_system }));
        expect(st.parseChat(lines.join('\n')).messages.map((m) => m.depth)).toEqual([3, 3, 2, 1, 1, 0]);
    });

    it('reads swipes and reasoning', () => {
        const m = chat.messages[2]!;
        expect(m.swipes).toHaveLength(2);
        expect(m.swipeId).toBe(0);
        expect(m.reasoning).toBe('Rin needs an umbrella.');
        expect(m.swipeReasoning).toEqual(['Rin needs an umbrella.', '']);
        expect(chat.messages[3]!.isNarrator).toBe(true);
    });

    it('picks the reasoning SillyTavern shows for a swipe, trimmed', () => {
        const m = { ...chat.messages[2]!, reasoning: '  Plan.\n', swipeReasoningDuration: [9430, null] };
        expect(st.reasoningForDisplay(m)).toEqual({ text: 'Plan.', durationMs: 9430 });
        expect(st.reasoningForDisplay({ ...m, reasoningDisplayText: 'Shown' })).toEqual({ text: 'Shown', durationMs: 9430 });
        expect(st.reasoningForDisplay(m, 1)).toEqual({ text: '', durationMs: null });
    });

    it('falls back to header names', () => {
        const only = st.parseChat('{"user_name":"U","character_name":"C","chat_metadata":{}}');
        expect([only.userName, only.charName]).toEqual(['U', 'C']);
    });
});

describe('adapter', () => {
    it('loads each kind into the neutral model', () => {
        expect(st.sillyTavernAdapter.load(readPublic('demo-chat.jsonl')).kind).toBe('chat');
        const preset = st.sillyTavernAdapter.load(readPublic('demo-preset.json'));
        expect(preset.kind).toBe('preset');
        if (preset.kind === 'preset') expect(preset.scripts).toHaveLength(7);
        expect(() => st.sillyTavernAdapter.load('[]')).toThrow();
    });
});

describe('chat files with a byte order mark', () => {
    it('load and come back byte for byte', () => {
        const bom = String.fromCharCode(0xfeff);
        const text = bom + readPublic('demo-chat.jsonl');
        const chat = st.parseChat(text);
        expect(chat.messages.length).toBeGreaterThan(0);
        expect(st.serializeChat(chat)).toBe(text);
    });
});
