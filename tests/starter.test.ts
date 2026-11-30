// The starter library: every entry shows its effect on its own sample, raises no warnings,
// and keeps the elements it writes through SillyTavern's sanitizer.

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { entryPreviewSettings, parseLibraryPack, runPipeline, type LibraryEntry } from '../src/core/index.ts';
import { createFormatter, createSanitizer, DEFAULT_BASE_URL } from '../src/render/index.ts';
import { scriptWarnings } from '../src/ui/warnings.ts';
import starter from '../library/starter.json' with { type: 'json' };
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.ts';

const entries = parseLibraryPack(starter);
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:5173/' });
const window = dom.window as unknown as Window & typeof globalThis;
const formatter = createFormatter(createSanitizer(window, { mediaAllowed: false, baseUrl: DEFAULT_BASE_URL }));
const context = { user: 'Rin', char: 'Mara' };

function run(entry: LibraryEntry) {
    const { target, placement, depth } = entryPreviewSettings(entry);
    return runPipeline(entry.scripts, entry.sample, context, { target, placement, depth, inputIsSaved: false, seed: 'starter' });
}

describe('starter library', () => {
    it('has about 15 entries with unique ids, and every field filled in', () => {
        expect(entries.length).toBe(15);
        expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
        expect(new Set(entries.map((e) => e.starterId)).size).toBe(entries.length);
        expect(new Set(entries.flatMap((e) => e.scripts.map((s) => s.id))).size).toBe(entries.flatMap((e) => e.scripts).length);
        for (const e of entries) {
            expect(e.name, e.id).toMatch(/^[A-Z]/);
            expect(e.description.length, e.id).toBeGreaterThan(20);
            expect(e.tags.length, e.id).toBeGreaterThan(0);
            expect(e.sample.length, e.id).toBeGreaterThan(10);
        }
    });

    it('is written with 4 spaces, as the app writes packs', () => {
        const text = readFileSync(join(ROOT, 'library', 'starter.json'), 'utf8');
        expect(text).toBe(JSON.stringify(starter, null, 4));
    });

    for (const entry of entries) {
        describe(entry.name, () => {
            it('matches its sample at least once', () => {
                const result = run(entry);
                const matches = result.results.reduce((n, r) => n + r.matchCount, 0);
                expect(matches).toBeGreaterThan(0);
                expect(result.output).not.toBe(entry.sample);
                expect(result.results.every((r) => r.status !== 'error' && r.status !== 'timed out')).toBe(true);
            });

            it('triggers no warnings', () => {
                for (const script of entry.scripts) expect(scriptWarnings(script, { allowExternalMedia: false }), script.scriptName).toEqual([]);
            });

            it('keeps its elements and classes through the sanitizer', () => {
                const { target } = entryPreviewSettings(entry);
                if (target !== 'display') return;
                const output = run(entry).output;
                const html = formatter.afterRegex(output, { name: 'Mara', isUser: false, isSystem: false });
                const written = new JSDOM(`<body>${output}</body>`).window.document.body;
                const shown = new JSDOM(`<body>${html}</body>`).window.document.body;
                for (const el of written.querySelectorAll('*')) {
                    const tag = el.tagName.toLowerCase();
                    expect(shown.querySelectorAll(tag).length, `<${tag}> in ${entry.name}`).toBeGreaterThan(0);
                    for (const cls of el.classList) expect(shown.querySelector(`.custom-${cls}`), `.${cls} in ${entry.name}`).not.toBeNull();
                    const style = el.getAttribute('style');
                    if (style) expect(html, `style in ${entry.name}`).toContain(style.split(';')[0]!);
                }
                expect(html).not.toContain('CSS ERROR');
            });
        });
    }
});
