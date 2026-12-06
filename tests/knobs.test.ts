// CSS parsing with positions, colors, knobs, and selector checks.

import { describe, expect, it } from 'vitest';
import {
    colorKey,
    findColors,
    findKnobs,
    formatColor,
    parseColor,
    parseDeclarations,
    parseStyleSheet,
    replaceColor,
    setKnobValue,
    specificity,
    st,
    unreachableName,
    unreachableSelectors,
} from '../src/core/index.ts';
import { readPrivate } from './helpers.ts';

describe('CSS parser', () => {
    it('keeps the position of each value', () => {
        const css = 'color: red; border : 1px solid #fab387 !important ;';
        const decls = parseDeclarations(css, 10);
        expect(decls.map((d) => [d.property, d.value, d.important])).toEqual([
            ['color', 'red', false],
            ['border', '1px solid #fab387', true],
        ]);
        for (const d of decls) expect(css.slice(d.start - 10, d.end - 10)).toBe(d.value);
    });

    it('reads rules inside @media and @keyframes, and skips comments', () => {
        const css = '/* a */ .a, .b { color: red } @media (max-width: 600px) { .c { margin: 0 } } @keyframes k { from { opacity: 0 } }';
        const rules = parseStyleSheet(css);
        expect(rules.map((r) => [r.selector, r.atRules])).toEqual([
            ['.a, .b', []],
            ['.c', ['@media (max-width: 600px)']],
            ['from', ['@keyframes k']],
        ]);
        expect(css.slice(rules[1]!.declarations[0]!.start, rules[1]!.declarations[0]!.end)).toBe('0');
    });

    it('recovers from a broken declaration', () => {
        expect(parseDeclarations('color red; margin: 2px').map((d) => d.property)).toEqual(['margin']);
    });
});

describe('colors', () => {
    it('parses hex, rgb, hsl, and named colors', () => {
        expect(parseColor('#FAB387')).toEqual({ r: 250, g: 179, b: 135, a: 1 });
        expect(parseColor('rgba(250, 179, 135, .5)')).toEqual({ r: 250, g: 179, b: 135, a: 0.5 });
        expect(parseColor('rgb(250 179 135 / 50%)')).toEqual({ r: 250, g: 179, b: 135, a: 0.5 });
        expect(colorKey(parseColor('hsl(0, 100%, 50%)')!)).toBe('255,0,0,1');
        expect(parseColor('tomato')).toEqual({ r: 255, g: 99, b: 71, a: 1 });
        expect(parseColor('currentColor')).toBeNull();
    });

    it('treats case as the same color and alpha as a different one', () => {
        expect(colorKey(parseColor('#fab387')!)).toBe(colorKey(parseColor('#FAB387')!));
        expect(colorKey(parseColor('rgba(0,0,0,.2)')!)).not.toBe(colorKey(parseColor('rgba(0,0,0,.3)')!));
    });

    it('writes a new color in the old one’s format', () => {
        const c = { r: 16, g: 32, b: 48, a: 1 };
        expect(formatColor(c, '#FAB387')).toBe('#102030');
        expect(formatColor(c, '#fab387')).toBe('#102030');
        expect(formatColor({ ...c, a: 0.5 }, '#fab387')).toBe('#10203080');
        expect(formatColor({ ...c, a: 0.5 }, 'rgba(1, 2, 3, .2)')).toBe('rgba(16, 32, 48, 0.5)');
        expect(formatColor(c, 'rgb(1 2 3)')).toBe('rgb(16 32 48)');
        expect(formatColor(c, 'hsl(0, 0%, 0%)')).toMatch(/^hsl\(210, 50%, 12\.5%\)$/);
        expect(formatColor(c, 'red')).toBe('#102030');
    });
});

const REPLACE = [
    '<div class="strip box" style="border: 1px solid #fab387; opacity: .8; display: flex; color: $1">',
    '<style>.strip { padding: 4px 1.5em; color: {{getvar::c}}; background: var(--x, #FAB387); text-align: center }',
    '.mes:not(.last_mes) .strip { font-family: serif }</style>',
    '</div>',
].join('');

describe('knobs', () => {
    const knobs = findKnobs(REPLACE);

    it('finds inline and rule values with their types', () => {
        expect(knobs.map((k) => `${k.owner.type}:${k.property}:${k.kind}:${k.text}`)).toEqual([
            'inline:border:length:1px',
            'inline:border:color:#fab387',
            'inline:opacity:number:.8',
            'inline:display:keyword:flex',
            'inline:color:text:$1',
            'rule:padding:length:4px',
            'rule:padding:length:1.5em',
            'rule:color:text:{{getvar::c}}',
            'rule:background:text:var(--x, #FAB387)',
            'rule:text-align:keyword:center',
            'rule:font-family:text:serif',
        ]);
        for (const k of knobs) expect(REPLACE.slice(k.start, k.end)).toBe(k.text);
    });

    it('explains why a value has no picker, and marks values from the message', () => {
        const group = knobs.find((k) => k.text === '$1')!;
        expect(group.fromMessage).toBe(true);
        expect(group.note).toMatch(/capture group/);
        expect(knobs.find((k) => k.text.startsWith('{{'))!.note).toMatch(/macro/);
        expect(knobs.find((k) => k.text.startsWith('var('))!.note).toMatch(/var\(\)/);
    });

    it('names the element or rule each knob belongs to', () => {
        const inline = knobs[0]!.owner;
        expect(inline).toMatchObject({ type: 'inline', tagStart: 0, tag: 'div', classes: ['strip', 'box'] });
        const rule = knobs.find((k) => k.property === 'text-align')!.owner;
        expect(rule).toMatchObject({ type: 'rule', selector: '.strip', ruleIndex: 0, blockStart: REPLACE.indexOf('<style>') });
    });

    it('changes only the value’s characters', () => {
        const border = knobs.find((k) => k.kind === 'color')!;
        const edited = setKnobValue(REPLACE, border, '#ff0000');
        expect(edited).toBe(REPLACE.replace('#fab387', '#ff0000'));
    });

    it('finds every color, including var() fallbacks, and replaces them all', () => {
        const uses = findColors(REPLACE);
        expect(uses.map((u) => u.text)).toEqual(['#fab387', '#FAB387']);
        const out = replaceColor(REPLACE, uses[0]!.key, { r: 0, g: 0, b: 0, a: 1 });
        expect(findColors(out).map((u) => u.text)).toEqual(['#000000', '#000000']);
        expect(out.length).toBe(REPLACE.length);
    });

    it('ignores style tags with attributes, as SillyTavern does', () => {
        expect(findKnobs('<style media="x">.a{color:red}</style>')).toEqual([]);
    });
});

describe('selector checks', () => {
    it('names the page element a selector refers to', () => {
        expect(unreachableName('.mes:not(.last_mes) .x')).toBe('.mes');
        expect(unreachableName(':root')).toBe(':root');
        expect(unreachableName('body .x')).toBe('body');
        expect(unreachableName('#chat .mes_text p')).toBe('#chat');
        expect(unreachableName('.x[title=".mes"]')).toBeNull();
        expect(unreachableName('.messages .bodyText')).toBeNull();
    });

    it('lists warnings for each selector in a list', () => {
        expect(unreachableSelectors(REPLACE)).toEqual([{ selector: '.mes:not(.last_mes) .strip', name: '.mes' }]);
    });

    it('counts specificity', () => {
        expect(specificity('.mes_text .custom-a > p:hover')).toEqual([0, 3, 1]);
        expect(specificity('#x .a:not(.b, #c)')).toEqual([2, 1, 0]);
        expect(specificity('a::before:where(.x)')).toEqual([0, 0, 2]);
        // Attribute selectors count as classes, also inside :not() and :is().
        expect(specificity('.a[data-x]')).toEqual([0, 2, 0]);
        expect(specificity('a[href]')).toEqual([0, 1, 1]);
        expect(specificity(':is([mesid]:not([class~=last_mes]) .x)')).toEqual([0, 3, 0]);
    });
});

const bride = readPrivate('bride');
const sola = readPrivate('sola');
const vexa = readPrivate('vexa');

describe.skipIf(!bride)('knobs on Bride', () => {
    it('uses #fab387 in several scripts', () => {
        const scripts = st.parsePreset(bride!).scripts;
        const key = colorKey(parseColor('#fab387')!);
        const using = scripts.filter((s) => findColors(s.replaceString).some((u) => u.key === key));
        expect(using.length).toBeGreaterThan(1);
    });
});

describe.skipIf(!sola)('selector checks on Sola', () => {
    it('warns about .mes:not(.last_mes)', () => {
        const scripts = st.parsePreset(sola!).scripts;
        const warnings = scripts.flatMap((s) => unreachableSelectors(s.replaceString));
        expect(warnings.some((w) => w.name === '.mes' && w.selector.includes('.mes:not(.last_mes)'))).toBe(true);
    });
});

describe.skipIf(!vexa)('knobs on Vexa', () => {
    it('parses the largest replace string quickly', () => {
        const scripts = st.parsePreset(vexa!).scripts;
        const biggest = scripts.reduce((a, b) => (b.replaceString.length > a.replaceString.length ? b : a));
        const t0 = performance.now();
        const knobs = findKnobs(biggest.replaceString);
        const ms = performance.now() - t0;
        expect(knobs.length).toBeGreaterThan(0);
        for (const k of knobs) expect(biggest.replaceString.slice(k.start, k.end)).toBe(k.text);
        expect(ms).toBeLessThan(500);
    });
});

describe('review fixes', () => {
    it('reads custom properties that start with _ or a digit', () => {
        expect(parseDeclarations('--_accent: red; --1col: 2px').map((d) => d.property)).toEqual(['--_accent', '--1col']);
    });

    it("doesn't flag a SillyTavern class name that the script puts on its own elements", () => {
        const own = '<style>.avatar { border-radius: 50%; }</style><div class="avatar">x</div>';
        expect(unreachableSelectors(own)).toEqual([]);
        expect(unreachableSelectors('<style>.mes .avatar { border: 0; }</style>').map((w) => w.name)).toEqual(['.mes']);
    });
});
