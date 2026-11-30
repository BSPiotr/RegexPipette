// Source tracking: which script wrote each part of a run's output.
//
// A run with `trackSources` records one SourceEdit per match. Replaying the edits from the
// input gives a source map: spans of the final text, each naming the last script that wrote
// those characters, or the message. Text a replacement copies through a capture group or
// `{{match}}` keeps the source it had, so a script that wraps another script's tag in a new
// one is named only for the characters it wrote itself.
//
// Recording reads the same match data String.replace gives the replacer. It never changes
// a script's input or output.

/** Script index for text that was already in the message. */
export const FROM_MESSAGE = -1;

export interface SourceSpan {
    /** Range in the text, end exclusive. */
    start: number;
    end: number;
    /** Index of the script in the run's list, or FROM_MESSAGE. */
    script: number;
    /** Match number within that script's run, from 0. -1 for the message. */
    match: number;
    /**
     * Offset in the script's replace string of the character at `start`, when the span is
     * literal text from the replace string. -1 for macro output and the message.
     */
    tpl: number;
}

/**
 * One part of a replacement: literal text from the replace string (`tpl`, -1 when it came
 * from a macro), or text copied from the script's input starting at `from`.
 */
export type EditPiece = { length: number; tpl: number } | { length: number; from: number };

/** One match: the input range it replaced and the pieces of its replacement. */
export interface SourceEdit {
    offset: number;
    length: number;
    pieces: EditPiece[];
}

/** The source map of an input with no scripts applied. */
export function messageSpans(length: number): SourceSpan[] {
    return length > 0 ? [{ start: 0, end: length, script: FROM_MESSAGE, match: -1, tpl: -1 }] : [];
}

/** Index of the span that contains `pos`, or the first span after it. */
export function spanIndexAt(spans: readonly SourceSpan[], pos: number): number {
    let lo = 0;
    let hi = spans.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid]!.end <= pos) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

/** The span that holds the character at `pos`, or null. */
export function spanAt(spans: readonly SourceSpan[], pos: number): SourceSpan | null {
    const span = spans[spanIndexAt(spans, pos)];
    return span && span.start <= pos && pos < span.end ? span : null;
}

function push(out: SourceSpan[], span: SourceSpan): void {
    if (span.end <= span.start) return;
    const last = out[out.length - 1];
    if (
        last &&
        last.end === span.start &&
        last.script === span.script &&
        last.match === span.match &&
        (last.tpl === -1 ? span.tpl === -1 : span.tpl === last.tpl + (last.end - last.start))
    ) {
        last.end = span.end;
        return;
    }
    out.push(span);
}

/** Copies the spans over [from, to) of the old text to `at` in the new text. */
function copy(out: SourceSpan[], spans: readonly SourceSpan[], from: number, to: number, at: number): void {
    const shift = at - from;
    for (let i = spanIndexAt(spans, from); i < spans.length; i++) {
        const s = spans[i]!;
        if (s.start >= to) break;
        const start = Math.max(s.start, from);
        const end = Math.min(s.end, to);
        push(out, { start: start + shift, end: end + shift, script: s.script, match: s.match, tpl: s.tpl === -1 ? -1 : s.tpl + (start - s.start) });
    }
}

/** The source map after one script's matches, given the map of its input. */
export function applyEdits(spans: readonly SourceSpan[], inputLength: number, edits: readonly SourceEdit[], script: number): SourceSpan[] {
    const out: SourceSpan[] = [];
    let pos = 0;
    let at = 0;
    edits.forEach((edit, match) => {
        copy(out, spans, pos, edit.offset, at);
        at += edit.offset - pos;
        for (const piece of edit.pieces) {
            if ('from' in piece) copy(out, spans, piece.from, piece.from + piece.length, at);
            else push(out, { start: at, end: at + piece.length, script, match, tpl: piece.tpl });
            at += piece.length;
        }
        pos = edit.offset + edit.length;
    });
    copy(out, spans, pos, inputLength, at);
    return out;
}

/** Pieces over [a, b) of a replacement described by `pieces`. */
export function slicePieces(pieces: readonly EditPiece[], a: number, b: number): EditPiece[] {
    const out: EditPiece[] = [];
    let pos = 0;
    for (const p of pieces) {
        const start = Math.max(a, pos);
        const end = Math.min(b, pos + p.length);
        if (end > start) {
            const skip = start - pos;
            const length = end - start;
            if ('from' in p) out.push({ length, from: p.from + skip });
            else out.push({ length, tpl: p.tpl === -1 ? -1 : p.tpl + skip });
        }
        pos += p.length;
        if (pos >= b) break;
    }
    return out;
}

const MACRO = /\{\{[\s\S]*?\}\}/g;

/**
 * Maps the pieces of the text before macros ran onto the text after. Text outside macro
 * calls is found in order in the result. Whatever is left, such as a macro's output, counts
 * as written by the script with no place in the replace string.
 */
export function realignPieces(pieces: readonly EditPiece[], before: string, after: string): EditPiece[] {
    if (before === after) return [...pieces];
    const chunks: [number, number][] = [];
    let last = 0;
    for (const m of before.matchAll(MACRO)) {
        if (m.index > last) chunks.push([last, m.index]);
        last = m.index + m[0].length;
    }
    if (last < before.length) chunks.push([last, before.length]);

    const out: EditPiece[] = [];
    let cursor = 0;
    for (const [a, b] of chunks) {
        let start = a;
        let end = b;
        let found = after.indexOf(before.slice(start, end), cursor);
        if (found === -1) {
            // {{trim}} removes the whitespace around it, so try the chunk without it.
            const text = before.slice(a, b);
            const lead = text.length - text.trimStart().length;
            const trail = text.length - text.trimEnd().length;
            start = a + lead;
            end = Math.max(start, b - trail);
            if (end > start) found = after.indexOf(before.slice(start, end), cursor);
        }
        if (found === -1 || end <= start) continue;
        if (found > cursor) out.push({ length: found - cursor, tpl: -1 });
        out.push(...slicePieces(pieces, start, end));
        cursor = found + (end - start);
    }
    if (cursor < after.length) out.push({ length: after.length - cursor, tpl: -1 });
    return out;
}

/** The final source map of a run, from the input length and each step's edits. */
export function buildSourceMap(
    inputLength: number,
    steps: readonly { script: number; inputLength: number; edits?: readonly SourceEdit[] | undefined }[],
    resets: readonly { step: number; length: number }[] = [],
): SourceSpan[] {
    let spans = messageSpans(inputLength);
    // A macro pass rewrites the whole text. Its output counts as the message. Several can run
    // before the same step, so the last one before it gives the length.
    const resetBefore = (i: number) => {
        const last = resets.filter((r) => r.step === i).at(-1);
        if (last) spans = messageSpans(last.length);
    };
    steps.forEach((step, i) => {
        resetBefore(i);
        if (step.edits && step.edits.length) spans = applyEdits(spans, step.inputLength, step.edits, step.script);
    });
    for (const r of resets) if (r.step >= steps.length) spans = messageSpans(r.length);
    return spans;
}
