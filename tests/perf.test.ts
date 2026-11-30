import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { hasSlowLookbehind, measureScaling, padText, runPipeline, st, type RegexScript } from '../src/core/index.ts';
import { scalingWarning, scriptWarnings } from '../src/ui/warnings.ts';
import { PRIVATE_DIR, readPrivate } from './helpers.ts';

function script(findRegex: string, extra: Partial<RegexScript> = {}): RegexScript {
    return {
        scriptName: 'Test',
        findRegex,
        replaceString: 'x',
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
        ...extra,
    };
}

describe('hasSlowLookbehind', () => {
    it('flags a lookbehind that reads back through any text, before a part that starts anywhere', () => {
        expect(hasSlowLookbehind(String.raw`/(?<=<box>(?:(?!<\/box>)[\s\S])*?)\s*\[x\]/g`)).toBe(true);
        expect(hasSlowLookbehind(String.raw`/(?<=class="card".*)[ \t]*\|/g`)).toBe(true);
        expect(hasSlowLookbehind(String.raw`/(?<!<box>[^]*),?\s*\bstep\b/g`)).toBe(true);
        expect(hasSlowLookbehind(String.raw`/(?<=<box>[\s\S]*)/g`)).toBe(true);
    });

    it('passes patterns where the lookbehind runs only in a few places', () => {
        // A lookahead copy of the rest in front of the lookbehind: the fix.
        expect(hasSlowLookbehind(String.raw`/(?=\s*\[x\])(?<=<box>(?:(?!<\/box>)[\s\S])*?)\s*\[x\]/g`)).toBe(false);
        // The rest starts with a literal.
        expect(hasSlowLookbehind(String.raw`/(?<=<box>[\s\S]*?);\s*items/g`)).toBe(false);
        // Line starts only. The timing check covers these.
        expect(hasSlowLookbehind(String.raw`/(?<=<box>[\s\S]*?)^\w+:/gm`)).toBe(false);
        // The lookbehind reads back over whitespace only, or a bounded amount.
        expect(hasSlowLookbehind(String.raw`/(?<=<\/(?:p|li)>|<br\s*\/?>)[^\S\n]*\n/g`)).toBe(false);
        expect(hasSlowLookbehind(String.raw`/(?<=<b>[^<]{0,60})\s*!/g`)).toBe(false);
        expect(hasSlowLookbehind('/(?<=a)b/g')).toBe(false);
        expect(hasSlowLookbehind('/no lookbehind/')).toBe(false);
        expect(hasSlowLookbehind('/(?<=broken/')).toBe(false);
    });

    it('shows as a script warning', () => {
        const ids = scriptWarnings(script(String.raw`/(?<=<box>[\s\S]*?)\s*!/g`), { allowExternalMedia: false }).map((w) => w.id);
        expect(ids).toContain('slow-lookbehind');
    });
});

describe('padText', () => {
    const text = 'First paragraph of prose.\n\n<details><summary>Notes</summary>\n\nKey: value\nOther: thing\n</details>\n\nLast paragraph.';

    it('makes the text about 4 times as long and keeps markup blocks whole', () => {
        const padded = padText(text, 4);
        expect(padded.length / text.length).toBeGreaterThan(3.5);
        expect(padded.length / text.length).toBeLessThan(5.5);
        expect(padded).toContain('<details><summary>Notes</summary>\n\nKey: value\nOther: thing\n</details>');
        expect(padded.endsWith('Last paragraph.')).toBe(true);
        expect(padText(text, 4)).toBe(padded);
    });

    it('pads a single line at its start', () => {
        const padded = padText('one line', 4);
        expect(padded.endsWith('one line')).toBe(true);
        expect(padded.length).toBeGreaterThan(24);
    });
});

describe('measureScaling', () => {
    const context = { user: 'Rin', char: 'Vale' };
    const options = { target: 'display' as const, placement: 2, depth: 0 };
    const now = () => performance.now();
    const prose = Array.from({ length: 40 }, (_, i) => `Line ${i} of the story goes on for a while with plain words in it.`).join('\n\n');
    const input = `${prose}\n\n<box>\nName: Vale\nMood: calm\n</box>`;

    // Timings jump when other test files run in parallel, so a miss gets another try.
    it('flags a script whose time grows with the square of the text', { retry: 3 }, () => {
        const slow = script(String.raw`/(?<=<box>(?:(?!<\/box>)[\s\S])*?)^\w+:/gm`);
        const result = measureScaling(slow, input, context, options, now);
        expect(result.slow).toBe(true);
        expect(result.growth).toBeGreaterThan(1.4);
        expect(scalingWarning(result)?.id).toBe('slow-growth');
    });

    it('passes the same script with a lookahead in front', () => {
        const fixed = script(String.raw`/(?=^\w+:)(?<=<box>(?:(?!<\/box>)[\s\S])*?)^\w+:/gm`);
        expect(measureScaling(fixed, input, context, options, now).slow).toBe(false);
        expect(scalingWarning(measureScaling(script('/Line/g'), input, context, options, now))).toBeNull();
    });

    it('turns a timeout into a warning', () => {
        expect(scalingWarning('timeout')?.id).toBe('slow-growth');
    });
});

function scriptsOf(text: string): RegexScript[] {
    const loaded = st.sillyTavernAdapter.load(text);
    if (loaded.kind === 'chat') throw new Error('expected a preset');
    return loaded.scripts;
}

describe('Bride ledger lookbehinds', () => {
    const files = (() => {
        try {
            return readdirSync(PRIVATE_DIR);
        } catch {
            return [];
        }
    })();
    const beta1 = files.find((f) => /bride.*beta.?1.*\.json$/i.test(f));
    const beta2 = readPrivate('bride');

    it.skipIf(!beta1 || !beta2)('flags the Beta 1 ledger scripts and none in Beta 2', () => {
        const old = scriptsOf(readFileSync(join(PRIVATE_DIR, beta1!), 'utf8'));
        const current = scriptsOf(beta2!);
        const flagged = old.filter((s) => hasSlowLookbehind(s.findRegex)).map((s) => s.scriptName);
        expect(flagged.length).toBeGreaterThanOrEqual(5);
        expect(flagged.every((name) => name.includes('Ledger'))).toBe(true);
        expect(current.filter((s) => hasSlowLookbehind(s.findRegex))).toEqual([]);
    });

    it.skipIf(!beta1)('the timing check flags Beta 1 Rows, which the pattern check misses', () => {
        const scripts = scriptsOf(readFileSync(join(PRIVATE_DIR, beta1!), 'utf8'));
        const chatFile = files.find((f) => /^flux.*bride\.jsonl$/i.test(f));
        if (!chatFile) return;
        const chat = st.parseChat(readFileSync(join(PRIVATE_DIR, chatFile), 'utf8'));
        const message = chat.messages.at(-1)!;
        const context = { user: chat.userName, char: chat.charName, localVariables: chat.variables };
        const run = runPipeline(scripts, message.text, context, { target: 'display', placement: 2, depth: 0, inputIsSaved: true });
        const rows = run.results.find((r) => r.scriptName === 'FF6a5 Ledger: Rows')!;
        expect(hasSlowLookbehind(scripts[rows.index]!.findRegex)).toBe(false);
        const result = measureScaling(scripts[rows.index]!, rows.input, context, { target: 'display', placement: 2, depth: 0 }, () => performance.now());
        expect(result.slow).toBe(true);
    });
});
