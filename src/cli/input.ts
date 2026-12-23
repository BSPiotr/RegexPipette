// The input options that `npm run pipette` and `npm run shot` share, and the files they name.

import { readFileSync } from 'node:fs';
import { FRONTENDS, loadFormat, st, type RegexScript } from '../core/index.ts';

export const INPUT_OPTIONS = {
    preset: { type: 'string' },
    regex: { type: 'string' },
    chat: { type: 'string' },
    message: { type: 'string' },
    text: { type: 'string' },
    user: { type: 'string' },
    char: { type: 'string' },
    depth: { type: 'string' },
    global: { type: 'string', multiple: true },
} as const;

export const INPUT_HELP = `  --preset <file>      preset to load: SillyTavern, or a Lumiverse Loom preset
  --regex <file>       regex file or array, added after the preset's scripts:
                       SillyTavern, Lumiverse, or Tavo
  --chat <file>        chat file
  --message <n>        message index in the chat, default the last message
  --text <file>        plain text input, read as an AI reply, used in place of a chat
  --user <name>        {{user}} for --text (default User)
  --char <name>        {{char}} for --text (default Character)
  --depth <n>          override the message depth
  --global <name=value>  set a global variable; repeat for more`;

export interface InputValues {
    preset?: string;
    regex?: string;
    chat?: string;
    message?: string;
    text?: string;
    user?: string;
    char?: string;
    depth?: string;
    global?: string[];
}

export interface TextFile {
    path: string;
    text: string;
}

export interface CliInput {
    preset: TextFile | null;
    regex: TextFile | null;
    /** The preset's scripts, then the regex file's. */
    scripts: RegexScript[];
    source:
        | { kind: 'chat'; file: TextFile; chat: st.StChatFile; index: number }
        | { kind: 'text'; file: TextFile; user: string; char: string };
    depth: number | null;
    globalVariables: Record<string, string>;
}

export function fail(message: string): never {
    process.stderr.write(`Error: ${message}\n`);
    process.exit(1);
}

export function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function readText(file: string): string {
    try {
        return readFileSync(file, 'utf8');
    } catch (error) {
        fail(`Can't read ${file}: ${errorText(error)}`);
    }
}

export function parseNumber(value: string | undefined, flag: string, min = -Infinity): number | undefined {
    if (value === undefined) return undefined;
    const n = Number(value);
    // Number('') is 0, so an empty value needs its own check.
    if (value.trim() === '' || !Number.isInteger(n)) fail(`${flag} needs a whole number, got "${value}".`);
    if (n < min) fail(`${flag} needs a number of at least ${min}, got ${n}.`);
    return n;
}

/** Reads the files the options name. Ends the program with a message when an option is wrong. */
export function loadInput(values: InputValues): CliInput {
    if (!values.preset && !values.regex) fail('Give --preset, --regex, or both.');
    if (!values.chat && !values.text) fail('Give --chat or --text.');
    if (values.chat && values.text) fail('Give --chat or --text, not both.');
    if (values.chat && (values.user !== undefined || values.char !== undefined)) {
        fail('--user and --char work with --text. A chat file has its own names.');
    }

    const scripts: RegexScript[] = [];
    const open = (path: string | undefined): TextFile | null => {
        if (!path) return null;
        const file = { path, text: readText(path) };
        let loaded;
        try {
            loaded = loadFormat(file.text, path);
        } catch (error) {
            fail(`${path}: ${errorText(error)}`);
        }
        if (loaded.kind === 'chat') fail(`${path} is a chat. Give it with --chat.`);
        scripts.push(...loaded.scripts);
        // Notes for converted files go to stderr, so --out and stdout stay clean.
        for (const note of loaded.notes) {
            const where = note.script === null ? '' : ` ${loaded.scripts[note.script]?.scriptName ?? ''}:`;
            process.stderr.write(`${FRONTENDS[loaded.frontend].name}${where} ${note.message}\n`);
        }
        return file;
    };
    const preset = open(values.preset);
    const regex = open(values.regex);

    const globalVariables: Record<string, string> = {};
    for (const pair of values.global ?? []) {
        const at = pair.indexOf('=');
        if (at < 1) fail(`--global needs name=value, got "${pair}".`);
        globalVariables[pair.slice(0, at)] = pair.slice(at + 1);
    }
    const common = { preset, regex, scripts, globalVariables, depth: parseNumber(values.depth, '--depth') ?? null };

    if (values.chat) {
        const file = { path: values.chat, text: readText(values.chat) };
        let chat;
        try {
            chat = st.parseChat(file.text);
        } catch (error) {
            fail(`${file.path}: ${errorText(error)}`);
        }
        if (chat.messages.length === 0) fail('The chat has no messages.');
        const index = parseNumber(values.message, '--message') ?? chat.messages.length - 1;
        if (!chat.messages[index]) fail(`--message must be between 0 and ${chat.messages.length - 1}.`);
        return { ...common, source: { kind: 'chat', file, chat, index } };
    }
    const file = { path: values.text!, text: readText(values.text!) };
    return { ...common, source: { kind: 'text', file, user: values.user ?? 'User', char: values.char ?? 'Character' } };
}
