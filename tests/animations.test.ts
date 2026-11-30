import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { endlessAnimations, findAnimations, limitLoops, st, type RegexScript } from '../src/core/index.ts';
import { scriptWarnings } from '../src/ui/warnings.ts';
import { PRIVATE_DIR } from './helpers.ts';

const css = `<style>.dot{width:8px;animation:blink 1.2s ease-in-out infinite}.card{animation:cardIn .6s ease-out both, glow calc(var(--beat)*2) linear infinite}.bar{animation-name:fill, pulse;animation-iteration-count:1, infinite}@keyframes blink{50%{opacity:.2}}</style><span style="animation: spin 2s infinite linear">x</span>`;

describe('findAnimations', () => {
    it('reads names and counts from the shorthand, the longhands, and style attributes', () => {
        const uses = findAnimations(css).map((a) => `${a.selector ?? 'inline'} ${a.name} ${a.iterations}`);
        expect(uses).toEqual(['.dot blink infinite', '.card cardIn 1', '.card glow infinite', '.bar fill 1', '.bar pulse infinite', 'inline spin infinite']);
    });

    it('counts the endless ones once per name and selector, and once per element for style attributes', () => {
        expect(endlessAnimations(css).map((a) => a.name)).toEqual(['blink', 'glow', 'pulse', 'spin']);
        expect(endlessAnimations(css + css.replace('<span', '<i').replace('</span>', '</i>')).length).toBe(5);
    });
});

describe('limitLoops', () => {
    it('replaces infinite in that one declaration only', () => {
        const out = limitLoops(css, 'glow', { selector: '.card' }, 3)!;
        expect(out).toBe(css.replace('glow calc(var(--beat)*2) linear infinite', 'glow calc(var(--beat)*2) linear 3'));
        expect(limitLoops(css, 'pulse', { selector: '.bar' }, 2)).toBe(css.replace('animation-iteration-count:1, infinite', 'animation-iteration-count:1, 2'));
        expect(limitLoops(css, 'spin', { selector: null }, 4)).toBe(css.replace('spin 2s infinite', 'spin 2s 4'));
    });

    it('finds the rule by the place the pipette gives', () => {
        const dot = findAnimations(css)[0]!;
        expect(limitLoops(css, 'blink', { owner: dot.owner }, 5)).toBe(css.replace('blink 1.2s ease-in-out infinite', 'blink 1.2s ease-in-out 5'));
    });

    it('returns null when nothing matches', () => {
        expect(limitLoops(css, 'cardIn', { selector: '.card' }, 3)).toBeNull();
        expect(limitLoops(css, 'blink', { selector: '.other' }, 3)).toBeNull();
    });
});

describe('the endless animations warning', () => {
    const script = (replaceString: string): RegexScript => ({
        scriptName: 'Card',
        findRegex: '/x/g',
        replaceString,
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    });

    it('gives the real count of endless declarations', () => {
        const warning = scriptWarnings(script(css), { allowExternalMedia: false }).find((w) => w.id === 'endless-animations');
        expect(warning?.text).toBe("This script's CSS has 4 animations that never stop.");
        const twice = scriptWarnings(script(css + css), { allowExternalMedia: false }).find((w) => w.id === 'endless-animations');
        expect(twice?.text).toBe("This script's CSS has 8 animations that never stop.");
        const one = scriptWarnings(script('<style>.a{animation:x 1s infinite}</style>'), { allowExternalMedia: false }).find((w) => w.id === 'endless-animations');
        expect(one?.text).toBe("This script's CSS has 1 animation that never stops.");
        expect(scriptWarnings(script('<style>.a{animation:x 1s 3}</style>'), { allowExternalMedia: false }).some((w) => w.id === 'endless-animations')).toBe(false);
    });

    const solaFile = (() => {
        try {
            return readdirSync(PRIVATE_DIR).find((f) => /sola.*\.json$/i.test(f)) ?? null;
        } catch {
            return null;
        }
    })();

    it.skipIf(!solaFile)("limits only the REC dot's loops in Sola's Monitor", () => {
        const loaded = st.sillyTavernAdapter.load(readFileSync(join(PRIVATE_DIR, solaFile!), 'utf8'));
        if (loaded.kind === 'chat') throw new Error('expected a preset');
        const monitor = loaded.scripts.find((s) => s.scriptName === "04.01 Card: Sola's Monitor")!;
        const before = monitor.replaceString;
        const after = limitLoops(before, 'solaMonRec', { selector: '.sola-mon-rec' }, 3)!;
        expect(after.length).toBe(before.length - 'infinite'.length + 1);
        expect(after).toContain('animation:solaMonRec 1.3s ease-in-out 3}');
        expect(endlessAnimations(after).length).toBe(endlessAnimations(before).length - 1);
    });
});
