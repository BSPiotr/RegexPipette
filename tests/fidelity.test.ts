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
            // The message text, then the reasoning block when the capture has one.
            const parts = [{ label: 'Message text (.mes_text)', expected: capture.html!, actual: rendered.html, other: reseeded.html }];
            if (capture.reasoningHtml !== undefined) {
                parts.push({
                    label: 'Reasoning (.mes_reasoning)',
                    expected: capture.reasoningHtml,
                    actual: rendered.reasoningHtml,
                    other: reseeded.reasoningHtml,
                });
            }
            const results = parts.map((part) => {
                const actual = normalizeHtml(part.actual);
                const random = seedDependentLines(actual, normalizeHtml(part.other));
                return { label: part.label, ...compareHtml(normalizeHtml(part.expected), actual, random) };
            });
            const randomHunks = results.reduce((n, r) => n + r.randomHunks, 0);
            const otherHunks = results.reduce((n, r) => n + r.otherHunks, 0);
            const diffFile = `${file}.diff.txt`;
            const previewFile = file.replace(/\.html?$/i, '.preview.html');
            if (randomHunks === 0 && otherHunks === 0) {
                rmSync(diffFile, { force: true });
                rmSync(previewFile, { force: true });
                return;
            }
            const header = [
                `Preset: ${basename(resolved.presetFile)}`,
                `Chat: ${basename(resolved.chatFile)}`,
                `Message: ${resolved.messageIndex}`,
                `Changed blocks: ${otherHunks} other, ${randomHunks} from {{random}}`,
                `Unknown macros: ${rendered.unknownMacros.join(', ') || 'none'}`,
                `Unset global variables: ${rendered.unsetGlobalVariables.join(', ') || 'none'}`,
                '',
            ].join('\n');
            const body = results.map((r) => `== ${r.label}: ${r.otherHunks} other, ${r.randomHunks} from {{random}}\n${r.diff}`).join('\n');
            writeFileSync(diffFile, header + body);
            writeFileSync(previewFile, previewPage(rendered.html, rendered.message, resolved, rendered.reasoningHtml));
            const failed = results.filter((r) => !r.matches).map((r) => r.label);
            if (failed.length) expect.fail(`${failed.join(' and ')} differ from the capture. See ${diffFile}`);
        });
    }
});
