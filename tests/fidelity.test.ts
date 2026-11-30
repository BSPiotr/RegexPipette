// Compares Regex Pipette's Display rendering with HTML captured from SillyTavern.
// Captures live in examples/private/captures/, see docs/capturing-st-output.md.
// On a mismatch the test writes `<capture>.diff.txt` next to the capture. It skips when no
// captures exist.
//
// SillyTavern rolls {{random}} without a seed, so its output can't be reproduced. The message
// is rendered with two seeds, and blocks that change with the seed aren't counted as
// differences. They are still marked in the diff file.

import { rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    CAPTURE_DIR,
    captureVariables,
    compareHtml,
    findPrivateFile,
    listCaptures,
    loadCapture,
    normalizeHtml,
    parseCaptureName,
    renderForCapture,
    seedDependentLines,
} from './fidelity.ts';

const captures = listCaptures();

describe.skipIf(captures.length === 0)('fidelity with SillyTavern captures', () => {
    for (const name of captures) {
        const file = join(CAPTURE_DIR, name);
        const parsed = parseCaptureName(name);
        const capture = loadCapture(file);
        const presetFile = parsed && findPrivateFile([parsed.preset], /\.json$/i);
        const chatFile = parsed && findPrivateFile([parsed.chat, parsed.preset], /\.jsonl$/i);
        const problem =
            (!parsed && 'The file name has no preset, chat, and message index.') ||
            capture.problem ||
            (!presetFile && `No preset in examples/private matches "${parsed!.preset}".`) ||
            (!chatFile && `No chat in examples/private matches "${parsed!.chat}" and "${parsed!.preset}".`) ||
            '';

        // A capture that can't be compared is reported as skipped, with the reason in its name.
        it.skipIf(!!problem)(`${name}${problem ? ` (skipped: ${problem})` : ''}`, () => {
            const index = capture.mesId ?? parsed!.messageIndex;
            const variables = captureVariables(presetFile!, file);
            const rendered = renderForCapture(presetFile!, chatFile!, index, { variables, seed: 0 });
            const reseeded = renderForCapture(presetFile!, chatFile!, index, { variables, seed: 1 });
            const actual = normalizeHtml(rendered.html);
            const random = seedDependentLines(actual, normalizeHtml(reseeded.html));
            const result = compareHtml(normalizeHtml(capture.html!), actual, random);
            const diffFile = `${file}.diff.txt`;
            if (result.randomHunks === 0 && result.otherHunks === 0) {
                rmSync(diffFile, { force: true });
                return;
            }
            const header = [
                `Preset: ${basename(presetFile!)}`,
                `Chat: ${basename(chatFile!)}`,
                `Message: ${index}`,
                `Changed blocks: ${result.otherHunks} other, ${result.randomHunks} from {{random}}`,
                `Unknown macros: ${rendered.unknownMacros.join(', ') || 'none'}`,
                `Unset global variables: ${rendered.unsetGlobalVariables.join(', ') || 'none'}`,
                '',
            ].join('\n');
            writeFileSync(diffFile, header + result.diff);
            if (!result.matches) expect.fail(`The rendering differs from the capture. See ${diffFile}`);
        });
    }
});
