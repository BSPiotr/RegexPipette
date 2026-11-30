// Tests on third-party presets in examples/private/. Each test skips when its file is missing.
// Expectations come from reading the scripts, not from SillyTavern output.

import { beforeAll, describe, expect, it } from 'vitest';
import { runPipeline, st, type ChatMessage, type PipelineContext, type PipelineOptions } from '../src/core/index.ts';
import { readPrivate } from './helpers.ts';

const brideText = readPrivate('bride');
const fluxText = readPrivate('fluxChat');
const solaText = readPrivate('sola');
const vexaText = readPrivate('vexa');

function lastAiReply(chatText: string): { message: ChatMessage; context: PipelineContext } {
    const chat = st.parseChat(chatText);
    const message = [...chat.messages].reverse().find((m) => !m.isUser && !m.isSystem)!;
    return {
        message,
        context: {
            user: chat.userName,
            char: chat.charName,
            characterOverride: message.name,
            localVariables: chat.variables,
        },
    };
}

function display(depth: number | null): PipelineOptions {
    return { target: 'display', placement: 2, depth, inputIsSaved: true };
}

describe.skipIf(!brideText || !fluxText)('Bride on the Flux chat', () => {
    // Parsed lazily, so a skipped suite reads nothing.
    let loaded: { preset: ReturnType<typeof st.parsePreset> } & ReturnType<typeof lastAiReply>;
    beforeAll(() => {
        loaded = { preset: st.parsePreset(brideText!), ...lastAiReply(fluxText!) };
    });
    const find = (results: { scriptName: string }[], name: string) => {
        const found = results.find((r) => r.scriptName === name);
        if (!found) throw new Error(`No script named ${name}`);
        return found as (typeof results)[number] & { status: string; matchCount: number; skipReason?: string };
    };

    it('1. Display: ledger and scene header render, and Ledger: Rows matches', () => {
        const { preset, message, context } = loaded;
        const r = runPipeline(preset.scripts, message.text, context, display(message.depth));
        expect(r.output).toContain('class="ffs"');
        expect(r.output).toContain('class="ffl"');
        expect(find(r.results, 'FF6a5 Ledger: Rows').matchCount).toBeGreaterThan(0);
    });

    it('2. With Ledger: Frame off, Ledger: Rows has no matches', () => {
        const { preset, message, context } = loaded;
        const scripts = preset.scripts.map((s) =>
            s.scriptName === 'FF6a5 Ledger: Frame' ? { ...s, disabled: true } : s,
        );
        const r = runPipeline(scripts, message.text, context, display(message.depth));
        expect(find(r.results, 'FF6a5 Ledger: Frame').skipReason).toBe('disabled');
        expect(find(r.results, 'FF6a5 Ledger: Rows').matchCount).toBe(0);
    });

    it('3. Prompt: Context Saver is skipped at depth 0 and removes <internal_states> at depth 2', () => {
        const { preset, message, context } = loaded;
        expect(message.text).toContain('<internal_states>');
        const prompt = (depth: number) =>
            runPipeline(
                preset.scripts,
                message.text,
                { ...context, characterOverride: undefined },
                {
                    target: 'prompt',
                    placement: 2,
                    depth,
                    inputIsSaved: true,
                },
            );
        const atZero = prompt(0);
        expect(find(atZero.results, 'FF5 - Context Saver (Universal)').skipReason).toBe('outside depth');
        expect(atZero.output).toContain('<internal_states>');

        const atTwo = prompt(2);
        expect(find(atTwo.results, 'FF5 - Context Saver (Universal)').status).toBe('ran');
        expect(find(atTwo.results, 'FF5 - Context Saver (Universal)').matchCount).toBeGreaterThan(0);
        expect(atTwo.output).not.toContain('<internal_states>');
    });
});

describe.skipIf(!solaText || !fluxText)('Sola on the Flux chat', () => {
    it('4. The full suite finishes with no timeouts', () => {
        const preset = st.parsePreset(solaText!);
        const { message, context } = lastAiReply(fluxText!);
        const r = runPipeline(preset.scripts, message.text, context, display(message.depth));
        console.log(`Sola: ${preset.scripts.length} scripts in ${r.totalMs.toFixed(1)} ms`);
        expect(r.results).toHaveLength(preset.scripts.length);
        expect(r.results.filter((x) => x.status === 'timed out' || x.status === 'error')).toEqual([]);
        // The performance target is 500 ms on a desktop. Allow headroom for slow CI machines.
        expect(r.totalMs).toBeLessThan(2000);
    });
});

describe.skipIf(!vexaText)('Vexa with no global variables', () => {
    let preset: ReturnType<typeof st.parsePreset>;
    beforeAll(() => {
        preset = st.parsePreset(vexaText!);
    });

    it('5. lists the unset frankenSIM.* names', () => {
        // Vexa reads its globals only in replace strings, and those run only on a match.
        // This one-line input is Vexa's own deferred-style marker, which two scripts match.
        // The Flux reply is in Bride's format, so no Vexa script that reads globals matches it.
        const r = runPipeline(
            preset.scripts,
            'Text.\n<!--IST_DEFERRED_WRAPPER_STYLE_V1-->',
            { user: 'U', char: 'C' },
            display(0),
        );
        expect(r.unsetGlobalVariables.length).toBeGreaterThan(0);
        expect(r.unsetGlobalVariables.every((name) => name.startsWith('frankenSIM.'))).toBe(true);
        expect(r.unsetGlobalVariables).toContain('frankenSIM.custom.base');
    });

    it('5b. Setting a global variable removes it from the list', () => {
        const r = runPipeline(
            preset.scripts,
            'Text.\n<!--IST_DEFERRED_WRAPPER_STYLE_V1-->',
            { user: 'U', char: 'C', globalVariables: { 'frankenSIM.custom.base': '#111111' } },
            display(0),
        );
        expect(r.unsetGlobalVariables).not.toContain('frankenSIM.custom.base');
    });

    it('5c. The preset scan suggests values for frankenSIM.mainTheme and mainStyle', () => {
        const names = st
            .scanPresetVariables(preset.raw)
            .filter((v) => v.scope === 'global')
            .map((v) => v.name);
        expect(names).toEqual(expect.arrayContaining(['frankenSIM.mainTheme', 'frankenSIM.mainStyle']));
    });
});
