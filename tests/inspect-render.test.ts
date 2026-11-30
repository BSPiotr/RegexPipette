// The inspect render adds `data-rp-src` and nothing else. With the attribute removed, its HTML
// is the normal render's, for every capture.

import { JSDOM } from 'jsdom';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { markSources, parseSourceValue } from '../src/render/index.ts';
import { CAPTURE_DIR, listCaptures, readCaptureSettings, renderForCapture } from './fidelity.ts';
import { FROM_MESSAGE, type SourceSpan } from '../src/core/index.ts';

const span = (start: number, end: number, script: number, tpl = -1): SourceSpan => ({ start, end, script, match: 0, tpl });

/** The HTML with every data-rp-src attribute removed, serialized by the same parser. */
function withoutSources(html: string): string {
    const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
    for (const el of dom.window.document.querySelectorAll('[data-rp-src]')) el.removeAttribute('data-rp-src');
    return dom.window.document.body.innerHTML;
}

function normalized(html: string): string {
    return new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body.innerHTML;
}

describe('markSources', () => {
    it('marks start tags, and leaves code, comments, and attribute text alone', () => {
        const text = '<div title="<b>">a</div> `<i>` <!-- <u> --> <br/>';
        const out = markSources(text, [span(0, 5, 2, 0), span(5, text.length, FROM_MESSAGE)]).text;
        expect(out).toBe('<div data-rp-src=s2.0.0  title="<b>">a</div> `<i>` <!-- <u> --> <br data-rp-src=m />');
    });

    it('lists the sources of bare style blocks and leaves every style tag as written', () => {
        const text = '<style>.a{color:red}</style><style media="x">.b{}</style>';
        expect(markSources(text, [span(0, text.length, 1)])).toEqual({ text, styles: ['s1.0'] });
    });

    it('reads attribute values back', () => {
        expect(parseSourceValue('s12.3.456')).toEqual({ script: 12, match: 3, tpl: 456 });
        expect(parseSourceValue('s1.0')).toEqual({ script: 1, match: 0, tpl: null });
        expect(parseSourceValue('m')).toEqual({ script: null, match: -1, tpl: null });
    });
});

const captures = listCaptures();

describe.skipIf(captures.length === 0)('inspect render on the captures', () => {
    for (const name of captures) {
        const settings = readCaptureSettings(join(CAPTURE_DIR, name));
        it.skipIf(typeof settings === 'string')(`${name}: same HTML apart from data-rp-src`, () => {
            const resolved = settings as Exclude<typeof settings, string>;
            const plain = renderForCapture(resolved, 0);
            const inspect = renderForCapture(resolved, 0, true);
            expect(plain.html).not.toContain('data-rp-src');
            expect(inspect.html).toContain('data-rp-src');
            // Every style block names its script.
            expect(inspect.html.match(/<style>/g)).toBeNull();
            expect(withoutSources(inspect.html)).toBe(normalized(plain.html));
            expect(withoutSources(inspect.reasoningHtml)).toBe(normalized(plain.reasoningHtml));
        });
    }
});
