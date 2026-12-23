// Command-line runner: npm run pipette -- --preset <file> --chat <file> [options]

import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { Placement, st, type PipelineContext, type ScriptResult, type Target } from '../core/index.ts';
import { createNodeWorker } from '../worker/node.ts';
import { DEFAULT_TIME_LIMIT_MS, runPipelineSupervised } from '../worker/supervisor.ts';
import { errorText, fail, INPUT_HELP, INPUT_OPTIONS, loadInput, parseNumber } from './input.ts';

const HELP = `Usage: npm run pipette -- [options]

${INPUT_HELP}
  --target <name>      display, prompt, or saved (default display)
  --out <file>         write the final output here
  --unsaved            treat the input as unsaved, so permanent scripts run first
  --seed <value>       seed for {{random}} (default 0)
  --timeout <ms>       time limit for each script (default ${DEFAULT_TIME_LIMIT_MS})
  --json               print one JSON object in place of the table. With npm, use
                       npm run -s pipette, since npm prints its own lines first
  --strict             exit with code 1 when a script errors or times out
  --help               show this help
`;

function pad(value: string, width: number): string {
    return value.length >= width ? value.slice(0, width - 1) + '…' : value.padEnd(width);
}

function jsonResult(r: ScriptResult) {
    return {
        index: r.index,
        name: r.scriptName,
        status: r.status,
        skipReason: r.skipReason ?? null,
        matchCount: r.matchCount,
        durationMs: Number(r.durationMs.toFixed(3)),
        error: r.error ?? null,
    };
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            ...INPUT_OPTIONS,
            target: { type: 'string', default: 'display' },
            out: { type: 'string' },
            unsaved: { type: 'boolean', default: false },
            seed: { type: 'string', default: '0' },
            timeout: { type: 'string' },
            json: { type: 'boolean', default: false },
            strict: { type: 'boolean', default: false },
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
    const loaded = loadInput(values);
    const { scripts, source, globalVariables } = loaded;

    let input: string;
    let placement: number = Placement.AI_OUTPUT;
    let depth: number | null = 0;
    let isFirstMessage = false;
    let inputIsSaved = !values.unsaved;
    let context: PipelineContext;
    let label: string;

    if (source.kind === 'chat') {
        const { chat, index } = source;
        const message = chat.messages[index]!;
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
        input = source.file.text;
        inputIsSaved = false;
        context = { user: source.user, char: source.char, globalVariables };
        label = source.file.path;
    }
    if (loaded.depth !== null) depth = loaded.depth;

    const result = await runPipelineSupervised(
        createNodeWorker,
        scripts,
        input,
        context,
        { target, placement, depth, inputIsSaved, isFirstMessage, seed: values.seed },
        { timeLimitMs: parseNumber(values.timeout, '--timeout', 1) ?? DEFAULT_TIME_LIMIT_MS },
    );

    if (values.out) writeFileSync(values.out, result.output, 'utf8');
    if (values.strict && result.results.some((r) => r.status === 'error' || r.status === 'timed out')) process.exitCode = 1;

    if (values.json) {
        const report = {
            input: {
                source: source.kind,
                file: source.file.path,
                message: source.kind === 'chat' ? source.index : null,
                user: context.user,
                char: context.char,
                length: input.length,
                saved: inputIsSaved,
            },
            target,
            placement,
            depth,
            scripts: result.results.map(jsonResult),
            unknownMacros: result.unknownMacros,
            unsetVariables: { chat: result.unsetLocalVariables, global: result.unsetGlobalVariables },
            outputLength: result.output.length,
        };
        process.stdout.write(JSON.stringify(report, null, 2) + '\n');
        return;
    }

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
}

main().catch((error: unknown) => fail(errorText(error)));
