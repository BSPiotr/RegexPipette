// Checks for find regexes that get slow on long messages.
//
// 1. A pattern that starts with a lookbehind that can read back through any amount of text,
//    where the rest can begin almost anywhere. JavaScript tries the lookbehind at every position the rest allows, and
//    each try reads back through the text, so the time grows with the square of the length.
// 2. A timing check: the script runs on its input and on a padded copy about four times as
//    long. When the time grows much faster than the text, the script is flagged. This catches
//    patterns that look fine on today's message, such as a lookbehind behind a `^` with the
//    `m` flag, which runs at every line start.
//
// The fix for both is a lookahead copy of the rest in front of the lookbehind, so the slow
// lookbehind runs only where the rest already fits.

import type { RegexScript } from '../model.ts';
import { regexFromString } from './regex-from-string.ts';
import { runPipeline, type PipelineContext, type ScriptResult } from './run.ts';
import type { SingleScriptOptions } from './inspect.ts';

// ---- Reading a pattern ----

/** Index just past the `]` that closes the class opening at `i`. */
function classEnd(src: string, i: number): number {
    let j = i + 1;
    if (src[j] === '^') j++;
    // In JavaScript, `[]` is an empty class and `[^]` matches any character.
    if (src[j] === ']') return j + 1;
    while (j < src.length && src[j] !== ']') j += src[j] === '\\' ? 2 : 1;
    return Math.min(src.length, j + 1);
}

/** Index of the `)` that closes the group opening at `i`, or src.length. */
function groupEnd(src: string, i: number): number {
    let depth = 0;
    for (let j = i; j < src.length; j++) {
        const c = src[j];
        if (c === '\\') j++;
        else if (c === '[') j = classEnd(src, j) - 1;
        else if (c === '(') depth++;
        else if (c === ')' && --depth === 0) return j;
    }
    return src.length;
}

const QUANTIFIER = /^(?:[*+?]|\{\d+(?:,\d*)?\})\??/;

interface Atom {
    text: string;
    /** For a group, the text between the opening and the `)`. */
    inner: string;
    /** For a group, its opening: `(`, `(?:`, `(?=`, `(?<=`, `(?<name>`, and so on. */
    open: string;
    quantifier: string;
    end: number;
}

/** Reads the atom at `i` and the quantifier after it. */
function readAtom(src: string, i: number): Atom {
    let end: number;
    let open = '';
    let inner = '';
    const c = src[i];
    if (c === '\\') end = i + 2;
    else if (c === '[') end = classEnd(src, i);
    else if (c === '(') {
        const close = groupEnd(src, i);
        open = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/.exec(src.slice(i))![0];
        inner = src.slice(i + open.length, close);
        end = close + 1;
    } else end = i + 1;
    const quantifier = QUANTIFIER.exec(src.slice(end))?.[0] ?? '';
    return { text: src.slice(i, end), inner, open, quantifier, end: end + quantifier.length };
}

/** Splits a pattern into its top-level alternatives. */
function alternatives(src: string): string[] {
    const out: string[] = [];
    let start = 0;
    for (let i = 0; i < src.length; ) {
        const c = src[i];
        if (c === '|') {
            out.push(src.slice(start, i));
            start = ++i;
            continue;
        }
        if (c === '\\' || c === '[' || c === '(') i = readAtom(src, i).end;
        else i++;
    }
    out.push(src.slice(start));
    return out;
}

/**
 * Atoms that can stand for any run of text: `.`, `[\s\S]` and its kin, a negated class, and
 * the wide escapes. Whitespace and digits stop at the first other character, so they're left out.
 */
function isWide(text: string): boolean {
    if (text === '.' || text === '\\S' || text === '\\w' || text === '\\W' || text === '\\D') return true;
    if (text.startsWith('[^')) return true;
    return text.startsWith('[') && /\\s.*\\S|\\S.*\\s|\\w.*\\W|\\W.*\\w|\\d.*\\D|\\D.*\\d/.test(text);
}

/** Atoms that hold at most positions of ordinary text: wide atoms, spaces, and word edges. */
function isBroad(atom: Atom): boolean {
    if (isWide(atom.text) || atom.text === ' ' || atom.text === '\\s' || atom.text === '\\b' || atom.text === '\\B') return true;
    return atom.text.startsWith('[') && /\\s| /.test(atom.text);
}

/** Whether a group's content can match any text, counting nested groups. */
function containsWide(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        if (atom.open ? !isLookaround(atom.open) && containsWide(atom.inner) : isWide(atom.text)) return true;
        i = atom.end;
    }
    return false;
}

function isLookaround(open: string): boolean {
    return open === '(?=' || open === '(?!' || open === '(?<=' || open === '(?<!';
}

/**
 * Whether a lookbehind's content can read back through any amount of text: a wide atom, or a
 * group with one in it, under `*`, `+`, or `{n,}`. A bounded count such as `{0,60}` is fine.
 */
function readsFarBack(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        const unbounded = /^(?:[*+]|\{\d+,\})/.test(atom.quantifier);
        if (unbounded && (atom.open ? !isLookaround(atom.open) && containsWide(atom.inner) : isWide(atom.text))) return true;
        if (atom.open && !isLookaround(atom.open) && readsFarBack(atom.inner)) return true;
        i = atom.end;
    }
    return false;
}

/** Whether `src` can start a match at almost any position of ordinary text. */
function startsAnywhere(src: string): boolean {
    if (src === '') return true;
    for (const alt of alternatives(src)) {
        if (alt === '') return true;
        const atom = readAtom(alt, 0);
        // `^` and `$` hold at line ends or the text ends only. The timing check covers them.
        if (atom.text === '^' || atom.text === '$') continue;
        // An optional atom can be skipped, so the rest starts wherever the next part does,
        // and a run of optional spaces holds at every position.
        if (/^(?:[*?]|\{0(?:,\d*)?\})/.test(atom.quantifier)) return true;
        if (atom.open) {
            if (atom.open === '(?!' || atom.open === '(?<!') return true;
            if (startsAnywhere(atom.inner)) return true;
            continue;
        }
        if (isBroad(atom)) return true;
    }
    return false;
}

/**
 * Whether the pattern starts with a lookbehind that can read back through any amount of text,
 * followed by a part that can begin almost anywhere. A lookahead in front of the lookbehind
 * keeps it from running at every position, so such a pattern is fine.
 */
export function hasSlowLookbehind(findRegex: string): boolean {
    const regex = typeof findRegex === 'string' ? regexFromString(findRegex) : null;
    if (!regex) return false;
    const src = regex.source;
    if (!src.startsWith('(?<=') && !src.startsWith('(?<!')) return false;
    const first = readAtom(src, 0);
    if (!readsFarBack(first.inner)) return false;
    return startsAnywhere(src.slice(first.end));
}

// ---- Timing on a padded copy ----

const FILLER_WORDS = 'the old road ran past a quiet field where tall grass bent in the wind and a low wall kept the sheep from the stream'.split(' ');

/** Plain words, `length` characters long, the same every time. */
function filler(length: number, seed: number): string {
    let out = '';
    for (let k = seed; out.length < length; k++) out += (out ? ' ' : '') + FILLER_WORDS[k % FILLER_WORDS.length];
    return out.slice(0, Math.max(1, length)).trimEnd() + '.';
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG = /<(\/?)([a-zA-Z][\w:-]*)[^<>]*?(\/?)>/g;

/**
 * Positions after a blank line where no tag is open, such as the breaks between paragraphs of
 * prose. Text added there leaves every block of markup whole.
 */
function paragraphBreaks(text: string): number[] {
    const open: string[] = [];
    const tags = [...text.matchAll(TAG)];
    const out: number[] = [];
    let t = 0;
    for (const m of text.matchAll(/\n[ \t]*\n/g)) {
        const at = m.index + m[0].length;
        for (; t < tags.length && tags[t]!.index < at; t++) {
            const [, closing, name, selfClosing] = tags[t]!;
            const tag = name!.toLowerCase();
            if (VOID_TAGS.has(tag) || selfClosing) continue;
            if (!closing) open.push(tag);
            else {
                const k = open.lastIndexOf(tag);
                if (k !== -1) open.length = k;
            }
        }
        if (open.length === 0) out.push(at);
    }
    return out;
}

/**
 * A copy of `text` about `factor` times as long, the way a longer reply would be: paragraphs
 * of plain words go at the start and at each paragraph break outside markup. Blocks of markup
 * stay whole, so a pattern that expects lines in a row still finds them, and only patterns
 * whose time grows with the whole text stand out.
 */
export function padText(text: string, factor = 4): string {
    const breaks = [0, ...paragraphBreaks(text)];
    const lines = text.split('\n').filter((l) => l.trim());
    const lineLength = Math.min(400, Math.max(60, Math.round(lines.reduce((n, l) => n + l.length, 0) / Math.max(1, lines.length))));
    const perBreak = Math.ceil((text.length * (factor - 1)) / breaks.length);
    let out = '';
    let last = 0;
    breaks.forEach((at, i) => {
        out += text.slice(last, at);
        const paragraph: string[] = [];
        for (let n = 0; n < perBreak; n += lineLength + 1) paragraph.push(filler(lineLength, i * 7 + paragraph.length));
        out += paragraph.join('\n') + '\n\n';
        last = at;
    });
    return out + text.slice(last);
}

export interface ScalingResult {
    /** Time on a copy padded to about 4 times the input, in ms. */
    paddedMs: number;
    /** Time on a copy padded to about 8 times the input, or null when the first was fast. */
    doubledMs: number | null;
    /** How much faster the time grew than the text between the two copies. 1 is the same rate, 2 is the square. */
    growth: number;
    slow: boolean;
}

/** Times under this on the first padded copy are too small to judge. */
const MIN_PADDED_MS = 2;
/** Flag a script when its time grows this many times faster than the text. */
const SLOW_GROWTH = 1.4;
/** Repeat a run until this much time has passed, and keep the fastest. */
const SAMPLE_MS = 20;

/** The fastest of several runs, in ms. */
function fastest(run: () => void, now: () => number, maxRuns: number): number {
    let best = Infinity;
    const start = now();
    for (let k = 0; k < maxRuns; k++) {
        const t0 = now();
        run();
        best = Math.min(best, now() - t0);
        if (now() - start >= SAMPLE_MS) break;
    }
    return best;
}

/**
 * Times a script, as it would run if nothing skipped it, on copies of `input` padded to about
 * 4 and 8 times its length. Both copies are padded, so a fixed cost from the first padding
 * doesn't count as growth. Run it in a worker with a time limit: a slow pattern on the larger
 * copy can take seconds.
 */
export function measureScaling(
    script: RegexScript,
    input: string,
    context: PipelineContext,
    options: SingleScriptOptions,
    now: () => number,
): ScalingResult {
    const forced: RegexScript = { ...script, disabled: false, placement: [options.placement], minDepth: null, maxDepth: null, runOnEdit: true };
    const permanent = !script.markdownOnly && !script.promptOnly;
    const target = permanent ? 'saved' : script.markdownOnly && options.target !== 'prompt' ? 'display' : script.promptOnly ? 'prompt' : 'display';
    const runOn = (text: string): ScriptResult => runPipeline([forced], text, context, { ...options, target, inputIsSaved: true }).results[0]!;
    const padded = padText(input, 4);
    // One run settles most scripts: when even the padded copy is fast, there's nothing to flag.
    // It also compiles the regex, so later timings leave that out.
    const first = now();
    runOn(padded);
    const once = now() - first;
    if (once < MIN_PADDED_MS) return { paddedMs: once, doubledMs: null, growth: 1, slow: false };
    const doubled = padText(input, 8);
    const paddedMs = once >= SAMPLE_MS ? once : Math.min(once, fastest(() => runOn(padded), now, 5));
    const doubledMs = fastest(() => runOn(doubled), now, 3);
    const growth = doubledMs / Math.max(paddedMs, 0.001) / (doubled.length / padded.length);
    return { paddedMs, doubledMs, growth, slow: growth >= SLOW_GROWTH };
}
