import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { diffText, runPipeline, st, type DiffRow, type Segment } from '../src/core/index.ts';
import { PRIVATE_DIR } from './helpers.ts';

const now = () => performance.now();
const text = (segments: Segment[], kind: Segment['kind']) => segments.filter((s) => s.kind === kind).map((s) => ('text' in s ? s.text : '')).join('');
const changed = (rows: DiffRow[], kind: 'added' | 'removed') =>
    rows.flatMap((r) => (r.kind === kind ? [text(r.segments, kind)] : []));

describe('diffText', () => {
    it('marks added and removed lines, and the changed characters within a changed line', () => {
        const d = diffText('a\nThe cat sat.\nb', 'a\nThe big cat sat down.\nb\nc', now);
        expect(d.added).toBe(2);
        expect(d.removed).toBe(1);
        const rows = d.rows!;
        expect(rows.map((r) => r.kind)).toEqual(['same', 'removed', 'added', 'same', 'added']);
        expect(changed(rows, 'added')).toEqual(['big  down', 'c']);
        expect(changed(rows, 'removed')).toEqual(['']);
    });

    it('folds unchanged lines far from a change, and cuts long unchanged runs within a line', () => {
        const lines = Array.from({ length: 40 }, (_, i) => `line ${i}`);
        const after = [...lines];
        after[20] = 'line twenty';
        const rows = diffText(lines.join('\n'), after.join('\n'), now).rows!;
        expect(rows[0]).toEqual({ kind: 'fold', count: 17 });
        expect(rows.at(-1)).toEqual({ kind: 'fold', count: 16 });
        const long = 'x'.repeat(2000);
        const d = diffText(`${long}A${long}`, `${long}B${long}`, now).rows!;
        const added = d.find((r) => r.kind === 'added')!;
        expect(added.kind === 'added' && added.segments.map((s) => s.kind)).toEqual(['same', 'elided', 'same', 'added', 'same', 'elided', 'same']);
    });

    it('treats a few shared characters between two changes as part of the change', () => {
        const rows = diffText('<p>old words</p>', '<p>new text</p>', now).rows!;
        expect(changed(rows, 'removed')).toEqual(['old words']);
        expect(changed(rows, 'added')).toEqual(['new text']);
    });

    it('returns a note in place of a diff past the time budget', () => {
        let t = 0;
        const slowClock = () => (t += 50);
        const a = Array.from({ length: 3000 }, (_, i) => `a${i}`).join('\n');
        const b = Array.from({ length: 3000 }, (_, i) => `b${i}`).join('\n');
        const d = diffText(a, b, slowClock, 200);
        expect(d.rows).toBeNull();
    });

    const bride = (() => {
        try {
            const files = readdirSync(PRIVATE_DIR);
            const preset = files.find((f) => /bride.*beta.?2.*\.json$/i.test(f));
            const chat = files.find((f) => /^flux the cat-bride\.jsonl$/i.test(f));
            return preset && chat ? { preset: join(PRIVATE_DIR, preset), chat: join(PRIVATE_DIR, chat) } : null;
        } catch {
            return null;
        }
    })();

    it.skipIf(!bride)('shows <details class="ffl" added at FF6a5 Ledger: Frame on the Flux chat', () => {
        const loaded = st.sillyTavernAdapter.load(readFileSync(bride!.preset, 'utf8'));
        if (loaded.kind === 'chat') throw new Error('expected a preset');
        const chat = st.parseChat(readFileSync(bride!.chat, 'utf8'));
        const message = chat.messages.at(-1)!;
        const run = runPipeline(loaded.scripts, message.text, { user: chat.userName, char: chat.charName, localVariables: chat.variables }, { target: 'display', placement: 2, depth: 0, inputIsSaved: true });
        const frame = run.results.find((r) => r.scriptName === 'FF6a5 Ledger: Frame')!;
        const d = diffText(frame.input, frame.output, now);
        expect(changed(d.rows!, 'added').join('')).toContain('<details class="ffl"');
        expect(d.ms).toBeLessThan(200);
    });
});
