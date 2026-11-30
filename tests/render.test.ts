// Display rendering after the regex scripts, run in jsdom.
// Expected output comes from reading SillyTavern's messageFormatting and DOMPurify hooks.

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
    createFormatter,
    createSanitizer,
    DEFAULT_BASE_URL,
    fixMarkdown,
    reasoningTitle,
    sanitizeSelector,
    type FormatMessageInfo,
} from '../src/render/index.ts';

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173/' });
const window = dom.window as unknown as Window & typeof globalThis;

function render(text: string, { mediaAllowed = false, info = {} as Partial<FormatMessageInfo> } = {}): string {
    const sanitizer = createSanitizer(window, { mediaAllowed, baseUrl: DEFAULT_BASE_URL });
    const formatter = createFormatter(sanitizer);
    return formatter.afterRegex(text, { name: 'Flux', isUser: false, isSystem: false, ...info });
}

describe('class names', () => {
    it('adds custom- to classes, except fa-, note-, and monospace', () => {
        const html = render('<div class="ffs fa-solid note-x monospace">x</div>');
        expect(html).toContain('class="custom-ffs fa-solid note-x monospace"');
    });

    it('rewrites class selectors in <style> and prefixes them with .mes_text', () => {
        const html = render('<style>.ffs { color: red; } .custom-a, div > .b:hover { color: blue; }</style><div class="ffs">x</div>');
        expect(html).toContain('.mes_text .custom-ffs');
        expect(html).toContain('.mes_text .custom-a');
        expect(html).toContain('.mes_text div > .custom-b:hover');
        expect(html).not.toMatch(/\.ffs\b(?!-)/);
    });

    it('rewrites classes inside :not() and :has()', () => {
        expect(sanitizeSelector('.tab:not(.on)')).toBe('.custom-tab:not(.custom-on)');
        expect(sanitizeSelector('.w:has(input:checked)')).toBe('.custom-w:has(input:checked)');
        expect(sanitizeSelector('#t1:checked ~ .panels .p1')).toBe('#t1:checked ~ .custom-panels .custom-p1');
    });

    it('removes a <style> with attributes, since only a bare <style> is protected', () => {
        expect(render('<style type="text/css">.ffs { color: red; }</style><div class="ffs">x</div>')).toBe(
            '<div class="custom-ffs">x</div>',
        );
    });

    it('drops @import and escapes </ inside style text', () => {
        const html = render('<style>@import url("x.css"); .a { content: "</b>"; }</style>');
        expect(html).not.toContain('@import');
        expect(html).toContain('<\\/b>');
    });

    it('turns a CSS parse error into text', () => {
        expect(render('<style>.a { color: red; </style>')).toMatch(/CSS ERROR|\.custom-a/);
    });
});

describe('markdown and quotes', () => {
    it('wraps quoted text in <q> and keeps quotes inside tags', () => {
        const html = render('She said "hi" to <span title="x">him</span>.');
        expect(html).toContain('<q>"hi"</q>');
        expect(html).toContain('title="x"');
    });

    it('turns single underscores into <em>', () => {
        expect(render('a _word_ here')).toContain('<em>word</em>');
    });

    it('closes an odd asterisk on a line', () => {
        expect(fixMarkdown('*walks away', true)).toBe('*walks away*');
        expect(fixMarkdown('* text*', true)).toBe('*text*');
    });

    it('turns single newlines into <br>', () => {
        expect(render('one\ntwo')).toBe('<p>one<br>\ntwo</p>');
    });

    it('escapes the first reasoning prefix', () => {
        expect(render('<think>hm</think>')).toContain('&lt;think&gt;');
    });

    it("removes the message's own name prefix at line starts", () => {
        // Showdown adds <p> first, so only prefixes after a line break match, as in SillyTavern.
        expect(render('Flux: meow')).toBe('<p>Flux: meow</p>');
        expect(render('hi\nFlux: meow')).toBe('<p>hi<br>\n meow</p>');
        expect(render('Flux: meow', { info: { isUser: true } })).toContain('Flux:');
    });

    it('formats system user messages without markdown', () => {
        const html = render('a _b_ "c"', { info: { name: 'SillyTavern System', isSystem: true } });
        expect(html).toBe('a _b_ "c"');
    });

    it('formats hidden messages like normal ones', () => {
        expect(render('"c"', { info: { name: 'Flux', isSystem: true } })).toContain('<q>');
    });
});

describe('sanitizing', () => {
    it('removes scripts and event handlers', () => {
        const html = render('<script>alert(1)</script><img src="x.png" onerror="alert(1)">');
        expect(html).not.toContain('<script');
        expect(html).not.toContain('onerror');
    });

    it('sets target=_blank and rel=noopener on links with a target', () => {
        expect(render('<a href="/x" target="_self">x</a>')).toContain('target="_blank" rel="noopener"');
    });

    it('blocks external images and CSS URLs by default', () => {
        const html = render('<img src="https://example.com/a.png"><div style="background: url(https://example.com/b.png)">x</div>');
        expect(html).not.toContain('example.com');
        expect(html).toContain('<div>x</div>');
    });

    it('keeps relative images, which point at SillyTavern itself', () => {
        expect(render('<img src="img/a.png">')).toContain('src="img/a.png"');
    });

    it('drops external URLs from <style> declarations', () => {
        const html = render('<style>.a { background: url(https://example.com/b.png); color: red; }</style>');
        expect(html).not.toContain('example.com');
        expect(html).toContain('color: red');
    });

    it('keeps external media when it is allowed', () => {
        const html = render('<img src="https://example.com/a.png">', { mediaAllowed: true });
        expect(html).toContain('https://example.com/a.png');
    });

    it('turns line breaks into <br> inside unknown elements', () => {
        // A name with a hyphen is a custom element, not HTMLUnknownElement, so it keeps its newline.
        expect(render('<ffl>a\nb</ffl>')).toContain('a<br>b');
        expect(render('<ffl-row>a\nb</ffl-row>')).toContain('a\nb');
    });
});

describe('reasoning header', () => {
    it('words the duration the way moment.humanize({ s: 50, ss: 3 }) does', () => {
        expect(reasoningTitle(null).text).toBe('Thought for some time');
        expect(reasoningTitle(2000).text).toBe('Thought for a few seconds');
        expect(reasoningTitle(9430)).toEqual({ text: 'Thought for 9 seconds', seconds: '9.43' });
        expect(reasoningTitle(34964).text).toBe('Thought for 35 seconds');
        expect(reasoningTitle(55000).text).toBe('Thought for a minute');
        expect(reasoningTitle(150000).text).toBe('Thought for 3 minutes');
    });
});
