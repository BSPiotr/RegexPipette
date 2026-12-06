// Command-line runner: npm run pipette -- --preset <file> --chat <file> [options]

import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
    FRONTENDS,
    loadFormat,
    Placement,
    st,
    type PipelineContext,
    type RegexScript,
    type Target,
    type Variables,
} from '../core/index.ts';
import { createNodeWorker } from '../worker/node.ts';
import { DEFAULT_TIME_LIMIT_MS, runPipelineSupervised } from '../worker/supervisor.ts';

const HELP = `Usage: npm run pipette -- [options]

  --preset <file>      preset to load: SillyTavern, or a Lumiverse Loom preset
  --regex <file>       regex file or array, added after the preset's scripts:
                       SillyTavern, Lumiverse, or Tavo
  --chat <file>        chat file
  --message <n>        message index in the chat, default the last message
  --text <file>        plain text input, used in place of a chat
  --target <name>      display, prompt, or saved (default display)
  --depth <n>          override the message depth
  --out <file>         write the final output here
  --global <name=value>  set a global variable; repeat for more
  --unsaved            treat the input as unsaved, so permanent scripts run first
  --seed <value>       seed for {{random}} (default 0)
  --timeout <ms>       time limit for each script (default ${DEFAULT_TIME_LIMIT_MS})
  --help               show this help
`;

function fail(message: string): never {
    process.stderr.write(`Error: ${message}\n`);
    process.exit(1);
}

function readText(file: string): string {
    try {
        return readFileSync(file, 'utf8');
    } catch (error) {
        fail(`Can't read ${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

function parseNumber(value: string | undefined, flag: string, min = -Infinity): number | undefined {
    if (value === undefined) return undefined;
    const n = Number(value);
    // Number('') is 0, so an empty value needs its own check.
    if (value.trim() === '' || !Number.isInteger(n)) fail(`${flag} needs a whole number, got "${value}".`);
    if (n < min) fail(`${flag} needs a number of at least ${min}, got ${n}.`);
    return n;
}

function pad(value: string, width: number): string {
    return value.length >= width ? value.slice(0, width - 1) + '…' : value.padEnd(width);
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            preset: { type: 'string' },
            regex: { type: 'string' },
            chat: { type: 'string' },
            message: { type: 'string' },
            text: { type: 'string' },
            target: { type: 'string', default: 'display' },
            depth: { type: 'string' },
            out: { type: 'string' },
            global: { type: 'string', multiple: true },
            unsaved: { type: 'boolean', default: false },
            seed: { type: 'string', default: '0' },
            timeout: { type: 'string' },
            help: { type: 'boolean', default: false },
        },
        strict: true,
    });

    if (values.help) {
        process.stdout.write(HELP);
        return;
    }

    const target = values.target as Target;
    if (!['display', 'prompt', 'saved'].includes(target)) fail('--target must be display, prompt, or saved.');
    if (!values.preset && !values.regex) fail('Give --preset, --regex, or both.');
    if (!values.chat && !values.text) fail('Give --chat or --text.');
    if (values.chat && values.text) fail('Give --chat or --text, not both.');

    const scripts: RegexScript[] = [];
    for (const file of [values.preset, values.regex]) {
        if (!file) continue;
        let loaded;
        try {
            loaded = loadFormat(readText(file), file);
        } catch (error) {
            fail(`${file}: ${error instanceof Error ? error.message : String(error)}`);
        }
        if (loaded.kind === 'chat') fail(`${file} is a chat. Give it with --chat.`);
        scripts.push(...loaded.scripts);
        // Notes for converted files go to stderr, so --out and stdout stay clean.
        for (const note of loaded.notes) {
            const where = note.script === null ? '' : ` ${loaded.scripts[note.script]?.scriptName ?? ''}:`;
            process.stderr.write(`${FRONTENDS[loaded.frontend].name}${where} ${note.message}\n`);
        }
    }

    const globalVariables: Variables = {};
    for (const pair of values.global ?? []) {
        const at = pair.indexOf('=');
        if (at < 1) fail(`--global needs name=value, got "${pair}".`);
        globalVariables[pair.slice(0, at)] = pair.slice(at + 1);
    }

    let input: string;
    let placement: number = Placement.AI_OUTPUT;
    let depth: number | null = 0;
    let isFirstMessage = false;
    let inputIsSaved = !values.unsaved;
    let context: PipelineContext;
    let label: string;

    if (values.chat) {
        const chat = st.parseChat(readText(values.chat));
        if (chat.messages.length === 0) fail('The chat has no messages.');
        const index = parseNumber(values.message, '--message') ?? chat.messages.length - 1;
        const message = chat.messages[index];
        if (!message) fail(`--message must be between 0 and ${chat.messages.length - 1}.`);
        // Display shows extra.display_text when it is set (script.js:2532).
        input = target === 'display' ? message.displayText || message.text : message.text;
        isFirstMessage = message.index === 0 && !message.isUser && !message.isSystem;
        placement = target === 'prompt' ? st.promptPlacement(message) : st.displayPlacement(message);
        depth = message.depth;
        context = {
            user: chat.userName,
            char: chat.charName,
            localVariables: chat.variables,
            globalVariables,
            // SillyTavern passes the message's name only when it formats a message for display.
            ...(target === 'display' ? { characterOverride: message.name } : {}),
        };
        label = `message ${index} (${message.name}, depth ${message.depth ?? 'none'})`;
    } else {
        input = readText(values.text!);
        inputIsSaved = false;
        context = { user: 'User', char: 'Character', globalVariables };
        label = values.text!;
    }

    const depthOverride = parseNumber(values.depth, '--depth');
    if (depthOverride !== undefined) depth = depthOverride;

    const result = await runPipelineSupervised(
        createNodeWorker,
        scripts,
        input,
        context,
        { target, placement, depth, inputIsSaved, isFirstMessage, seed: values.seed },
        { timeLimitMs: parseNumber(values.timeout, '--timeout', 1) ?? DEFAULT_TIME_LIMIT_MS },
    );

    const lines: string[] = [];
    lines.push(`Input: ${label}, ${input.length} characters`);
    lines.push(
        `Target: ${target}, placement ${placement}, depth ${depth ?? 'none'}, input is saved: ${inputIsSaved ? 'yes' : 'no'}`,
    );
    lines.push('');
    lines.push(
        `${'#'.padStart(4)}  ${pad('Script', 48)}  ${pad('Status', 28)}  ${'Matches'.padStart(7)}  ${'ms'.padStart(8)}`,
    );
    for (const r of result.results) {
        const status = r.status === 'skipped' ? `skipped: ${r.skipReason}` : r.status;
        lines.push(
            `${String(r.index).padStart(4)}  ${pad(r.scriptName ?? '', 48)}  ${pad(status, 28)}  ${String(r.matchCount).padStart(7)}  ${r.durationMs.toFixed(2).padStart(8)}`,
        );
        if (r.error) lines.push(`      ${r.error}`);
    }
    const counts = new Map<string, number>();
    for (const r of result.results) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
    lines.push('');
    lines.push(`Scripts: ${result.results.length} (${[...counts].map(([k, v]) => `${v} ${k}`).join(', ')})`);
    lines.push(`Script time: ${result.totalMs.toFixed(1)} ms (wall time with worker startup: ${result.wallMs} ms)`);
    if (result.unknownMacros.length) lines.push(`Unknown macros: ${result.unknownMacros.join(', ')}`);
    if (result.unsetLocalVariables.length) lines.push(`Unset chat variables: ${result.unsetLocalVariables.join(', ')}`);
    if (result.unsetGlobalVariables.length)
        lines.push(`Unset global variables: ${result.unsetGlobalVariables.join(', ')}`);
    lines.push(`Output: ${result.output.length} characters${values.out ? `, written to ${values.out}` : ''}`);
    process.stdout.write(lines.join('\n') + '\n');

    if (values.out) writeFileSync(values.out, result.output, 'utf8');
}

main().catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
