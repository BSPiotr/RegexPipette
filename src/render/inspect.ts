// The inspect render: before markdown, each start tag in the text gets a `data-rp-src`
// attribute naming the script that wrote its `<`. The pipette reads it in the frame.
//
// The attribute changes nothing SillyTavern's display steps look at:
// - Its value has no quotes, so the `<q>` wrapping step sees the same tags.
// - `<style>` blocks keep their bare `<style>` tag, since encodeStyleTags only matches that
//   form. Their sources are listed in order instead, and decodeStyleTags adds the attribute
//   to each `<style>` it writes. A CSS comment as a marker doesn't work: showdown reads its
//   asterisks as emphasis.
// - Code spans and fenced code show their text as written, so tags inside them are left out.

import { FROM_MESSAGE, spanAt, type SourceSpan } from '../core/index.ts';

export const SOURCE_ATTRIBUTE = 'data-rp-src';

/** A source as the attribute writes it: `m` for the message, `s<script>.<match>[.<tpl>]` for a script. */
export function sourceValue(span: SourceSpan | null): string {
    if (!span || span.script === FROM_MESSAGE) return 'm';
    return span.tpl >= 0 ? `s${span.script}.${span.match}.${span.tpl}` : `s${span.script}.${span.match}`;
}

export interface ParsedSource {
    /** null for the message. */
    script: number | null;
    match: number;
    /** Offset of the tag's `<` in the script's replace string, or null when it came from a macro. */
    tpl: number | null;
}

export function parseSourceValue(value: string | null | undefined): ParsedSource | null {
    if (!value) return null;
    if (value === 'm') return { script: null, match: -1, tpl: null };
    const m = /^s(\d+)\.(\d+)(?:\.(\d+))?$/.exec(value);
    if (!m) return null;
    return { script: Number(m[1]), match: Number(m[2]), tpl: m[3] === undefined ? null : Number(m[3]) };
}

// Code that showdown shows as text, comments, style blocks as encodeStyleTags finds them, and tag starts.
const SCAN = /```[\s\S]*?```|~~~[\s\S]*?~~~|``[^\n]*?``|`[^`\n]*`|<!--[\s\S]*?-->|(<style>[\s\S]+?<\/style>)|<([a-zA-Z][\w:-]*)(?=[\s/>])/gi;

/** The end of the tag that starts at `from`: the index after its `>`, or -1. Quoted values can hold `>`. */
function tagEnd(text: string, from: number): number {
    let quote = '';
    for (let i = from; i < text.length; i++) {
        const c = text[i]!;
        if (quote) {
            if (c === quote) quote = '';
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '>') return i + 1;
        else if (c === '<') return -1;
    }
    return -1;
}

export interface MarkedText {
    text: string;
    /** The source of each `<style>` block, in order. */
    styles: string[];
}

/** Adds the source attribute to each start tag, given the text's source map. */
export function markSources(text: string, spans: readonly SourceSpan[]): MarkedText {
    let out = '';
    let last = 0;
    const styles: string[] = [];
    SCAN.lastIndex = 0;
    for (let m = SCAN.exec(text); m; m = SCAN.exec(text)) {
        const at = m.index;
        if (m[1]) {
            styles.push(sourceValue(spanAt(spans, at)));
            continue;
        }
        if (!m[2]) continue;
        const nameEnd = at + m[0].length;
        const end = tagEnd(text, nameEnd);
        if (end === -1) continue;
        // `<style` with attributes stays as written, as SillyTavern leaves it.
        if (m[2].toLowerCase() !== 'style') {
            out += text.slice(last, nameEnd) + ` ${SOURCE_ATTRIBUTE}=${sourceValue(spanAt(spans, at))} `;
            last = nameEnd;
        }
        SCAN.lastIndex = end;
    }
    return { text: out + text.slice(last), styles };
}
