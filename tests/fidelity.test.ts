// Compares Regex Pipette's Display rendering with HTML captured from SillyTavern.
// Captures live in examples/private/captures/. Each one has a `<capture>.settings.json` that
// names its preset, chat, and message, see docs/capturing-st-output.md. File names don't matter.
// On a mismatch the test writes `<capture>.diff.txt` and `<capture>.preview.html` next to the
// capture. It skips when no captures exist.
//
// SillyTavern rolls {{random}} without a seed, so its output can't be reproduced. The message
// is rendered with two seeds, and blocks that change with the seed aren't counted as
// differences. They are still marked in the diff file.

import { rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    CAPTURE_DIR,
    compareHtml,
    listCaptures,
    loadCapture,
    normalizeHtml,
    previewPage,
    readCaptureSettings,
    renderForCapture,
    seedDependentLines,
} from './fidelity.ts';

const captures = listCaptures();

describe.skipIf(captures.length === 0)('fidelity with SillyTavern captures', () => {
    for (const name of captures) {
        const file = join(CAPTURE_DIR, name);
        const capture = loadCapture(file);
        const settings = readCaptureSettings(file);
        const problem = capture.problem || (typeof settings === 'string' ? settings : '');

        // A capture that can't be compared is reported as skipped, with the reason in its name.
        it.skipIf(!!problem)(`${name}${problem ? ` (skipped: ${problem})` : ''}`, () => {
            const resolved = settings as Exclude<typeof settings, string>;
            if (capture.mesId !== undefined && capture.mesId !== resolved.messageIndex) {
                expect.fail(`The capture is message ${capture.mesId}, but the settings name message ${resolved.messageIndex}.`);
            }
            const rendered = renderForCapture(resolved, 0);
            const reseeded = renderForCapture(resolved, 1);
            const actual = normalizeHtml(rendered.html);
            const random = seedDependentLines(actual, normalizeHtml(reseeded.html));
            const result = compareHtml(normalizeHtml(capture.html!), actual, random);
            const diffFile = `${file}.diff.txt`;
            const previewFile = file.replace(/\.html?$/i, '.preview.html');
            if (result.randomHunks === 0 && result.otherHunks === 0) {
                rmSync(diffFile, { force: true });
                rmSync(previewFile, { force: true });
                return;
            }
            const header = [
                `Preset: ${basename(resolved.presetFile)}`,
                `Chat: ${basename(resolved.chatFile)}`,
                `Message: ${resolved.messageIndex}`,
                `Changed blocks: ${result.otherHunks} other, ${result.randomHunks} from {{random}}`,
                `Unknown macros: ${rendered.unknownMacros.join(', ') || 'none'}`,
                `Unset global variables: ${rendered.unsetGlobalVariables.join(', ') || 'none'}`,
                '',
            ].join('\n');
            writeFileSync(diffFile, header + result.diff);
            writeFileSync(previewFile, previewPage(rendered.html, rendered.message, resolved));
            if (!result.matches) expect.fail(`The rendering differs from the capture. See ${diffFile}`);
        });
    }
});
