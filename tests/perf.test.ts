import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { checkRewrites, hasGreedyLookbehind, hasSlowLookbehind, lookbehindRewrites, measureScaling, runPipeline, scaleLines, st, timeScaled, type RegexScript } from '../src/core/index.ts';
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

describe('hasGreedyLookbehind', () => {
    it('flags a greedy lookbehind that reads across tags and lines, before a literal', () => {
        expect(hasGreedyLookbehind(String.raw`/(?<=class='box'(?:(?!<\/details>)[\s\S])*)\[\s*Name\s*:/gi`)).toBe(true);
        expect(hasGreedyLookbehind(String.raw`/(?<=<box>[\s\S]*)(?:^|\n)-/g`)).toBe(true);
        expect(hasGreedyLookbehind(String.raw`/(?<=<box>[^"]+);/g`)).toBe(true);
    });

    it('passes lazy lookbehinds, ones that stop at the next tag or line, and the slow-lookbehind case', () => {
        expect(hasGreedyLookbehind(String.raw`/(?<=class='box'(?:(?!<\/details>)[\s\S])*?)\[/gi`)).toBe(false);
        expect(hasGreedyLookbehind(String.raw`/(?<=<span class="pill">[^<]*),[ \t]*/g`)).toBe(false);
        expect(hasGreedyLookbehind(String.raw`/(?<=<b>.*)!/g`)).toBe(false);
        expect(hasGreedyLookbehind(String.raw`/(?<!<box>[\s\S]*)\[/g`)).toBe(false);
        // The rest starts anywhere: hasSlowLookbehind covers it, with a different fix.
        expect(hasGreedyLookbehind(String.raw`/(?<=<box>[\s\S]*)\s*\[/g`)).toBe(false);
    });

    it('shows as a script warning', () => {
        const ids = scriptWarnings(script(String.raw`/(?<=<box>[\s\S]*)\[/g`), { allowExternalMedia: false }).map((w) => w.id);
        expect(ids).toContain('greedy-lookbehind');
    });
});

describe('lookbehindRewrites', () => {
    const tracker = String.raw`/(?<=class='trk-body'(?:(?!<\/details>)[\s\S])*)\[\s*Present\s*:\s*([^\]]*?)\s*\]/gi`;

    it('makes the lookbehind lazy, and moves the literal into and in front of it', () => {
        const rewrites = lookbehindRewrites(tracker);
        expect(rewrites.map((r) => r.id)).toEqual(['lazy', 'literal-first']);
        expect(rewrites[0]!.findRegex).toBe(String.raw`/(?<=class='trk-body'(?:(?!<\/details>)[\s\S])*?)\[\s*Present\s*:\s*([^\]]*?)\s*\]/gi`);
        expect(rewrites[1]!.findRegex).toBe(String.raw`/\[(?<=class='trk-body'(?:(?!<\/details>)[\s\S])*\[)\s*Present\s*:\s*([^\]]*?)\s*\]/gi`);
    });

    it('gives the same output on a tracker', () => {
        const text = "<p>[skip: this]</p><details><div class='trk-body'>\n[ Present : Ann ]\n[Other: x]</div></details>[Present: outside]";
        const run = (findRegex: string) => runPipeline([script(findRegex, { replaceString: '<$1>' })], text, { user: 'U', char: 'C' }, { target: 'display', placement: 2, depth: 0, inputIsSaved: true }).output;
        const before = run(tracker);
        expect(before).toContain('<Ann>');
        for (const r of lookbehindRewrites(tracker)) expect(run(r.findRegex)).toBe(before);
    });

    it('leaves lookbehinds with groups, and patterns without one, alone', () => {
        expect(lookbehindRewrites(String.raw`/(?<=(<box>)[\s\S]*)\[/g`)).toEqual([]);
        expect(lookbehindRewrites('/plain/g')).toEqual([]);
        expect(lookbehindRewrites(String.raw`/(?<=<b>[\s\S]*?)\[|x/g`).map((r) => r.id)).toEqual([]);
    });
});

describe('scaleLines', () => {
    it('repeats each line in place', () => {
        expect(scaleLines('a\nb', 3)).toBe('a\na\na\nb\nb\nb');
        expect(scaleLines('a\nb', 1)).toBe('a\nb');
    });

    it('keeps lines that open or close a block once, so each block stays whole', () => {
        const text = '<details><div class="box">\n[A: <b>x</b>]\n</div></details>\n<br>Prose.';
        expect(scaleLines(text, 2)).toBe('<details><div class="box">\n[A: <b>x</b>]\n[A: <b>x</b>]\n</div></details>\n<br>Prose.\n<br>Prose.');
    });
});

describe('measureScaling', () => {
    const context = { user: 'Rin', char: 'Vale' };
    const options = { target: 'display' as const, placement: 2, depth: 0 };
    const now = () => performance.now();
    const prose = Array.from({ length: 40 }, (_, i) => `Line ${i} of the story goes on for a while with plain words in it.`).join('\n\n');
    const input = `${prose}\n\n<box>\nName: Vale\nMood: calm\n</box>`;

    it('flags a script whose time grows with the square of the text', () => {
        const slow = script(String.raw`/(?<=<box>(?:(?!<\/box>)[\s\S])*?)^\w+:/gm`);
        const result = measureScaling(slow, input, context, options, now);
        expect(result.slow).toBe(true);
        expect(result.exponent).toBeGreaterThan(1.4);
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

describe('Shiro tracker lookbehinds', () => {
    const preset = readPrivate('shiro');
    const chatPath = (() => {
        try {
            return readdirSync(PRIVATE_DIR).find((f) => /^flux.*shiro\.jsonl$/i.test(f)) ?? null;
        } catch {
            return null;
        }
    })();
    const ready = !!preset && !!chatPath;
    const TRACKER = ['26 Tracker: Your Card', '27 Tracker: Side Characters', '28 Tracker: Open Threads', '29 Tracker: Thread Items', '30 Tracker: Character Cards'];
    const options = { target: 'display' as const, placement: 2, depth: 0 };

    /** Shiro's scripts and the reply with a tracker, run as the app runs them. */
    const load = () => {
        const scripts = scriptsOf(preset!);
        const chat = st.parseChat(readFileSync(join(PRIVATE_DIR, chatPath!), 'utf8'));
        const message = chat.messages.at(-1)!;
        expect(message.text).toContain('Tracker=');
        const context = { user: chat.userName, char: chat.charName, localVariables: chat.variables };
        const run = runPipeline(scripts, message.text, context, { ...options, inputIsSaved: true });
        return { scripts, message, context, run };
    };

    it.skipIf(!ready)('the pattern check flags scripts 26 to 30 and no other', () => {
        const flagged = scriptsOf(preset!).filter((s) => hasGreedyLookbehind(s.findRegex) || hasSlowLookbehind(s.findRegex));
        expect(flagged.map((s) => s.scriptName)).toEqual(TRACKER);
    });

    it.skipIf(!ready)('the timing check flags scripts 26 to 30, and passes the frame script 25', () => {
        const { scripts, context, run } = load();
        for (const name of ['25 Tracker: Frame', ...TRACKER]) {
            const r = run.results.find((x) => x.scriptName === name)!;
            expect(r.status).toBe('ran');
            const result = measureScaling(scripts[r.index]!, r.input, context, options, () => performance.now());
            expect({ name, slow: result.slow }).toEqual({ name, slow: name !== '25 Tracker: Frame' });
        }
    });

    it.skipIf(!ready)('the lazy lookbehind gives identical output on the tracker chain and runs faster at 16 times the length', () => {
        const { scripts, message, context } = load();
        const chain = scripts.filter((s) => s.scriptName.startsWith('25 Tracker') || TRACKER.includes(s.scriptName));
        const fix = (id: 'lazy' | 'literal-first') =>
            chain.map((s) => {
                const r = lookbehindRewrites(s.findRegex).find((x) => x.id === id);
                return r ? { ...s, findRegex: r.findRegex } : s;
            });
        const lazy = fix('lazy');
        const literal = fix('literal-first');
        for (const factor of [1, 8, 16]) {
            const text = scaleLines(message.text, factor);
            const runChain = (list: RegexScript[]) => runPipeline(list, text, context, { ...options, inputIsSaved: true }).output;
            const before = runChain(chain);
            expect(runChain(lazy)).toBe(before);
            // Same output. It isn't offered: Chromium, Firefox, and WebKit skip to the literal
            // either way, so it runs no faster.
            expect(runChain(literal)).toBe(before);
        }
        for (const name of TRACKER) {
            const i = chain.findIndex((s) => s.scriptName === name);
            const input = load().run.results.find((r) => r.scriptName === name)!.input;
            const now = () => performance.now();
            const before = timeScaled(chain[i]!, input, context, options, now).ms16;
            const after = timeScaled(lazy[i]!, input, context, options, now).ms16;
            expect({ name, faster: after < before }).toEqual({ name, faster: true });
        }
    });

    it.skipIf(!ready)('checkRewrites offers the lazy lookbehind for 26 to 30, with the same output on every message', () => {
        const { scripts, context, run } = load();
        const chat = st.parseChat(readFileSync(join(PRIVATE_DIR, chatPath!), 'utf8'));
        const messages = chat.messages
            .filter((m) => !m.isUser && !m.isSystem)
            .map((m) => ({ input: m.text, context, options: { ...options, depth: m.depth ?? 0 } }));
        for (const name of TRACKER) {
            const r = run.results.find((x) => x.scriptName === name)!;
            const checks = checkRewrites(scripts, r.index, { input: r.input, context, options }, messages, () => performance.now());
            const lazy = checks.find((c) => c.id === 'lazy')!;
            expect({ name, differences: lazy.differences, offer: lazy.offer }).toEqual({ name, differences: 0, offer: true });
            expect(lazy.inputs).toBeGreaterThan(3);
            expect(checks.every((c) => c.differences === 0)).toBe(true);
        }
    });
});
