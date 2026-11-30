// Checks for find regexes that get slow on long messages.
//
// 1. A pattern that starts with a lookbehind that can read back through any amount of text,
//    where the rest can begin almost anywhere. JavaScript tries the lookbehind at every position the rest allows, and
//    each try reads back through the text, so the time grows with the square of the length.
//    The fix is a lookahead copy of the rest in front of the lookbehind, so the slow
//    lookbehind runs only where the rest already fits.
// 2. A lookbehind at the start with a greedy `*` that can read back through any amount of
//    text, followed by a part that starts with a literal, such as `\[`. The engines skip to
//    each place the literal appears, so the lookbehind runs only there. But a greedy
//    lookbehind reads back as far as it can, to the start of the message, before it looks for
//    its own start, so each try costs the whole message. A lazy `*?` stops at the nearest
//    place its start fits. Moving the literal in front of the lookbehind changes nothing in
//    Chromium, Firefox, or WebKit, since they skip to the literal either way.
// 3. A timing check: the script runs on copies of its input with each line repeated 8 and
//    16 times, so every kind of text grows at the same rate. When the time grows much faster
//    than the text, the script is flagged. This catches patterns that look fine on today's
//    message, such as a lookbehind behind a `^` with the `m` flag, which runs at every line start.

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

// ---- A greedy lookbehind before a literal ----

/** A pattern string split into its parts, when it has the `/pattern/flags` form. */
export function splitRegexString(findRegex: string): { pattern: string; flags: string } | null {
    if (typeof findRegex !== 'string') return null;
    const m = /^\/([\s\S]+)\/([a-z]*)$/i.exec(findRegex);
    return m ? { pattern: m[1]!, flags: m[2]! } : null;
}

const UNBOUNDED_GREEDY = /^(?:[*+]|\{\d+,\})$/;

/**
 * Atoms that can read across both tags and lines: `[\s\S]` and its kin, and negated classes
 * that leave `<` and line breaks in. `[^<]` stops at the next tag, which in a message is near.
 */
function crossesMarkup(text: string): boolean {
    if (text === '\\W' || text === '\\D' || text === '[^]') return true;
    if (text.startsWith('[^')) return !/<|\\s|\\n/.test(text);
    return text.startsWith('[') && isWide(text) && !text.startsWith('[^');
}

function containsCrossing(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        if (atom.open ? !isLookaround(atom.open) && containsCrossing(atom.inner) : crossesMarkup(atom.text)) return true;
        i = atom.end;
    }
    return false;
}

/**
 * Whether a lookbehind's content reads back without limit, across tags and lines, with a
 * greedy quantifier: the case where `*?` in place of `*` stops sooner.
 */
function readsFarBackGreedy(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        const greedy = UNBOUNDED_GREEDY.test(atom.quantifier);
        if (greedy && (atom.open ? !isLookaround(atom.open) && containsCrossing(atom.inner) : crossesMarkup(atom.text))) return true;
        if (atom.open && !isLookaround(atom.open) && readsFarBackGreedy(atom.inner)) return true;
        i = atom.end;
    }
    return false;
}

/** Whether `src` has a capturing group or a backreference, which a rewrite could change. */
function capturesOrRefers(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        if (atom.open === '(' || /^\(\?<[^=!]/.test(atom.open)) return true;
        if (/^\\(?:[1-9]|k<)/.test(src.slice(i, i + 3))) return true;
        if (atom.open && capturesOrRefers(atom.inner)) return true;
        i = atom.end;
    }
    return false;
}

/**
 * Whether the pattern starts with a positive lookbehind whose greedy `*` can read back through
 * any amount of text, where the rest doesn't start almost anywhere (case 1 covers that).
 */
export function hasGreedyLookbehind(findRegex: string): boolean {
    const parts = splitRegexString(findRegex);
    if (!parts || !regexFromString(findRegex)) return false;
    const src = parts.pattern;
    if (!src.startsWith('(?<=')) return false;
    const first = readAtom(src, 0);
    if (!readsFarBackGreedy(first.inner)) return false;
    return !startsAnywhere(src.slice(first.end));
}

/** Adds `?` after every greedy unbounded quantifier in `src`, outside nested lookarounds. */
function makeLazy(src: string): string {
    let out = '';
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        const body = atom.open && !isLookaround(atom.open) ? atom.open + makeLazy(atom.inner) + ')' : atom.text;
        out += body + atom.quantifier + (UNBOUNDED_GREEDY.test(atom.quantifier) ? '?' : '');
        i = atom.end;
    }
    return out;
}

/** Characters that stand for themselves in a pattern. */
const PLAIN = /^[^\\^$.|?*+()[\]{}]$/;
/** Escapes that stand for one fixed character. */
const LITERAL_ESCAPE = /^\\(?:[^\w\s]|[ntrfv0])$/;

/** `src` with every capturing group, named or not, made non-capturing, nested ones too. */
function nonCapturing(src: string): string {
    let out = '';
    for (let i = 0; i < src.length; ) {
        const atom = readAtom(src, i);
        if (atom.open) {
            const open = atom.open === '(' || /^\(\?<[^=!]/.test(atom.open) ? '(?:' : atom.open;
            out += open + nonCapturing(atom.inner) + ')' + atom.quantifier;
        } else out += atom.text + atom.quantifier;
        i = atom.end;
    }
    return out;
}

/** Whether `src` has a backreference, which a copy without groups can't follow. */
function hasBackreference(src: string): boolean {
    for (let i = 0; i < src.length; ) {
        if (/^\\(?:[1-9]|k<)/.test(src.slice(i, i + 3))) return true;
        const atom = readAtom(src, i);
        if (atom.open && hasBackreference(atom.inner)) return true;
        i = atom.end;
    }
    return false;
}

/** One fix for a pattern that starts with an unlimited lookbehind. */
export type FixId = 'lazy' | 'literal-first' | 'check-ahead';

const FIX_ORDER: FixId[] = ['lazy', 'literal-first', 'check-ahead'];
const FIX_LABELS: Record<FixId, string> = {
    lazy: 'Make the lookbehind lazy',
    'literal-first': 'Move the literal first',
    'check-ahead': 'Check ahead first',
};

export interface PatternRewrite {
    /** The fixes joined with `+`, such as `lazy+check-ahead`. */
    id: string;
    fixes: FixId[];
    label: string;
    findRegex: string;
}

/** `Make the lookbehind lazy and check ahead first`: the first label, then the rest in lower case. */
function comboLabel(fixes: FixId[]): string {
    const labels = fixes.map((f, i) => (i === 0 ? FIX_LABELS[f] : FIX_LABELS[f][0]!.toLowerCase() + FIX_LABELS[f].slice(1)));
    if (labels.length === 1) return labels[0]!;
    if (labels.length === 2) return `${labels[0]} and ${labels[1]}`;
    return `${labels.slice(0, -1).join(', ')}, and ${labels.at(-1)}`;
}

/**
 * Rewrites of a pattern that starts with a lookbehind that reads back without limit, which
 * should give the same matches. Each one still has to be checked on real inputs before it's
 * offered. Every fix that applies is returned alone and in each combination.
 * - `lazy`: `*?` in place of `*` in the leading lookbehind. A lookbehind only asserts, so with
 *   no groups in it, greedy and lazy find a match at the same places.
 * - `literal-first`: the literal after the lookbehind goes in front of it, and into its end, so
 *   `(?<=X)\[` becomes `\[(?<=X\[)`.
 * - `check-ahead`: the rest goes into a lookahead in front of the lookbehind, with its groups
 *   made non-capturing, so `(?<=X)^a(b)` becomes `(?=^a(?:b))(?<=X)^a(b)`. The lookbehind then
 *   runs only where the rest matches.
 * Older engines, such as V8 12.4, run the lookbehind at every position in front of a literal.
 * The last two fixes help there. Current engines skip to the literal either way.
 */
export function lookbehindRewrites(findRegex: string): PatternRewrite[] {
    const parts = splitRegexString(findRegex);
    if (!parts || !regexFromString(findRegex)) return [];
    const src = parts.pattern;
    if (!src.startsWith('(?<=') && !src.startsWith('(?<!')) return [];
    const first = readAtom(src, 0);
    if (first.quantifier || capturesOrRefers(first.inner) || !readsFarBack(first.inner)) return [];
    const rest = src.slice(first.end);
    // With `|` at the top, the lookbehind belongs to the first alternative only.
    if (alternatives(rest).length > 1) return [];
    let literal = '';
    for (let i = 0; i < rest.length; ) {
        const atom = readAtom(rest, i);
        if (atom.quantifier || atom.open || !(PLAIN.test(atom.text) || LITERAL_ESCAPE.test(atom.text))) break;
        literal += atom.text;
        i = atom.end;
    }
    const available = new Set<FixId>();
    if (src.startsWith('(?<=') && readsFarBackGreedy(first.inner)) available.add('lazy');
    if (literal) available.add('literal-first');
    if (rest && !hasBackreference(rest)) available.add('check-ahead');

    const build = (fixes: Set<FixId>): string | null => {
        const inner = fixes.has('lazy') ? makeLazy(first.inner) : first.inner;
        const lead = fixes.has('literal-first') ? literal : '';
        const after = rest.slice(lead.length);
        if (fixes.has('check-ahead') && !after) return null;
        const ahead = fixes.has('check-ahead') ? `(?=${nonCapturing(after)})` : '';
        return `/${lead}${ahead}${first.open}${inner}${lead})${after}/${parts.flags}`;
    };
    const fixes = FIX_ORDER.filter((f) => available.has(f));
    const out: PatternRewrite[] = [];
    // Singles first, then pairs, then all three.
    const subsets: FixId[][] = [];
    for (let mask = 1; mask < 1 << fixes.length; mask++) subsets.push(fixes.filter((_, i) => mask & (1 << i)));
    subsets.sort((a, b) => a.length - b.length);
    for (const subset of subsets) {
        const rewritten = build(new Set(subset));
        if (rewritten && rewritten !== findRegex) out.push({ id: subset.join('+'), fixes: subset, label: comboLabel(subset), findRegex: rewritten });
    }
    return out;
}

// ---- Timing on longer copies ----

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const TAG = /<(\/?)([a-zA-Z][\w:-]*)(?:[^<>"']|"[^"]*"|'[^']*')*?(\/?)>/g;

/**
 * Whether every tag the line opens, it also closes, and it closes none from earlier lines. Prose,
 * list items, and tracker entries are balanced. A block's opening and closing lines aren't.
 */
function isBalanced(line: string): boolean {
    if (/^\s*(?:```|~~~)/.test(line)) return false;
    const open: string[] = [];
    for (const m of line.matchAll(TAG)) {
        const name = m[2]!.toLowerCase();
        if (VOID_TAGS.has(name) || m[3]) continue;
        if (!m[1]) open.push(name);
        else if (open.at(-1) === name) open.pop();
        else return false;
    }
    return open.length === 0 && !/<[a-zA-Z][^>]*$/.test(line);
}

/**
 * A longer copy of `text`, the way a longer reply would be: each balanced line repeated `factor`
 * times in place. Lines that open or close a block appear once, so each block stays one block
 * with more inside it. Repeating them too made a card's pattern backtrack without end on eight
 * opening tags in a row, which no reply has.
 */
export function scaleLines(text: string, factor: number): string {
    if (factor <= 1) return text;
    const out: string[] = [];
    for (const line of text.split('\n')) {
        const times = isBalanced(line) ? factor : 1;
        for (let k = 0; k < times; k++) out.push(line);
    }
    return out.join('\n');
}

export interface ScalingResult {
    /** Median time on the input itself, in ms. */
    ms1: number;
    /** Median time on the copy with each line 16 times, or null when the 8 times copy was already fast. */
    ms16: number | null;
    /** How the time grows with the text: time = length ^ exponent. 1 is the same rate, 2 is the square. */
    exponent: number;
    slow: boolean;
}

/** A first run on the 8 times copy under this is too fast to matter, even if it grows. */
const SKIP_MS = 0.75;
/** Times on the 16 times copy under this don't matter, however they grow. */
const MIN_MS = 3;
/** Flag a script when its time grows with the length to this power or more. */
export const SLOW_EXPONENT = 1.4;
/** Below this exponent between the input and the 8 times copy, a script is plainly linear. */
const QUICK_EXPONENT = 1.2;

function timeOnce(run: () => void, now: () => number): number {
    const t0 = now();
    run();
    return now() - t0;
}

/** Runs each test in turn, in rounds, and returns each one's median time per run. */
export function medianTimes(runs: (() => void)[], first: number[], rounds: number, now: () => number): number[] {
    // Fast runs go in batches of about 1 ms, so the timer's resolution doesn't decide the result.
    const batch = first.map((ms) => Math.min(64, Math.max(1, Math.ceil(1 / Math.max(ms, 0.001)))));
    const samples: number[][] = runs.map(() => []);
    // Rounds alternate between the tests, so a busy machine slows both alike.
    for (let r = 0; r < rounds; r++) {
        runs.forEach((run, k) => {
            const t0 = now();
            for (let b = 0; b < batch[k]!; b++) run();
            samples[k]!.push((now() - t0) / batch[k]!);
        });
    }
    return samples.map((list) => {
        const sorted = [...list].sort((a, b) => a - b);
        return sorted[Math.floor(sorted.length / 2)]!;
    });
}

let scaledCache: { input: string; x8: string; x16: string } | null = null;
function scaledCopies(input: string): { x8: string; x16: string } {
    if (scaledCache?.input !== input) scaledCache = { input, x8: scaleLines(input, 8), x16: scaleLines(input, 16) };
    return scaledCache;
}

/** Runs one script alone, as it would run if nothing skipped it. */
export function runForced(script: RegexScript, text: string, context: PipelineContext, options: SingleScriptOptions): ScriptResult {
    const forced: RegexScript = { ...script, disabled: false, placement: [options.placement], minDepth: null, maxDepth: null, runOnEdit: true };
    const permanent = !script.markdownOnly && !script.promptOnly;
    const target = permanent ? 'saved' : script.markdownOnly && options.target !== 'prompt' ? 'display' : script.promptOnly ? 'prompt' : 'display';
    return runPipeline([forced], text, context, { ...options, target, inputIsSaved: true }).results[0]!;
}

/**
 * Median times on the input and on the copy with each line 16 times. The two far-apart lengths
 * keep the exponent steady when other work slows the machine: a 1.5 times error in one time
 * moves it by 0.15.
 */
export function timeScaled(
    script: RegexScript,
    input: string,
    context: PipelineContext,
    options: SingleScriptOptions,
    now: () => number,
): { ms1: number; ms16: number; exponent: number } {
    const { x16 } = scaledCopies(input);
    const run1 = () => void runForced(script, input, context, options);
    const run16 = () => void runForced(script, x16, context, options);
    const first1 = timeOnce(run1, now);
    const first16 = timeOnce(run16, now);
    const rounds = first16 > 300 ? 1 : first16 > 60 ? 3 : 5;
    const [ms1, ms16] = medianTimes([run1, run16], [first1, first16], rounds, now) as [number, number];
    const exponent = Math.log(ms16 / Math.max(ms1, 0.0005)) / Math.log(x16.length / Math.max(1, input.length));
    return { ms1, ms16, exponent };
}

/**
 * Times a script, as it would run if nothing skipped it, on its input and on a copy with each
 * line repeated 16 times. Run it in a worker with a time limit: a slow pattern on the larger
 * copy can take seconds.
 */
export function measureScaling(
    script: RegexScript,
    input: string,
    context: PipelineContext,
    options: SingleScriptOptions,
    now: () => number,
): ScalingResult {
    // The first run compiles the regex, so later timings leave that out.
    const ms = timeOnce(() => runForced(script, input, context, options), now);
    const { x8 } = scaledCopies(input);
    // One run settles most scripts: when even the 8 times copy is fast, there's nothing to flag.
    const once = timeOnce(() => runForced(script, x8, context, options), now);
    if (once < SKIP_MS) return { ms1: ms, ms16: null, exponent: 1, slow: false };
    // A quick look settles most of the rest: one run on the 8 times copy against the input. A
    // script whose time grows with the square shows an exponent near 2 here, and a busy machine
    // moves it by about 0.3, so under QUICK_EXPONENT the full timing isn't needed.
    const [quick1] = medianTimes([() => void runForced(script, input, context, options)], [ms], 3, now) as [number];
    const quick = Math.log(once / Math.max(quick1, 0.0005)) / Math.log(x8.length / Math.max(1, input.length));
    if (quick < QUICK_EXPONENT) return { ms1: quick1, ms16: null, exponent: quick, slow: false };
    const { ms1, ms16, exponent } = timeScaled(script, input, context, options, now);
    return { ms1, ms16, exponent, slow: exponent >= SLOW_EXPONENT && ms16 >= MIN_MS };
}

// ---- Checking a rewrite before it's offered ----

/**
 * Whether `after` is slower than `before` by more than timing noise: a fifth, and a tenth of a
 * millisecond. A rewrite that makes no difference in this browser times within that.
 */
export function isSlower(after: number, before: number): boolean {
    return after > before * 1.2 && after - before > 0.1;
}

export interface RewriteInput {
    input: string;
    context: PipelineContext;
    options: SingleScriptOptions & { inputIsSaved?: boolean; isFirstMessage?: boolean };
}

export interface RewriteCheck {
    id: string;
    fixes: FixId[];
    label: string;
    findRegex: string;
    /** Inputs both versions ran on: the script's input in each message that reaches it, and longer copies of the current one. */
    inputs: number;
    /** Inputs where the outputs differ. */
    differences: number;
    /** Median times on the current input with each line 16 times, before and after. */
    beforeMs: number;
    afterMs: number;
    /** Same output everywhere, and no slower than the pattern as it is. */
    offer: boolean;
}

/**
 * Applies each rewrite to a copy of the script at `index`, and runs both versions on the
 * script's input in every message (`messages`), and on the current input with each line 8 and
 * 16 times. The scripts before `index` run first, so each message gives the input the script
 * gets in a full run. A message where the script doesn't run is left out.
 */
export function checkRewrites(
    scripts: RegexScript[],
    index: number,
    current: RewriteInput,
    messages: RewriteInput[],
    now: () => number,
): RewriteCheck[] {
    const script = scripts[index]!;
    const rewrites = lookbehindRewrites(script.findRegex);
    if (!rewrites.length) return [];
    const inputs: RewriteInput[] = [current, { ...current, input: scaleLines(current.input, 8) }, { ...current, input: scaleLines(current.input, 16) }];
    for (const m of messages) {
        const run = runPipeline(scripts.slice(0, index + 1), m.input, m.context, { ...m.options, inputIsSaved: m.options.inputIsSaved ?? true });
        const r = run.results[index];
        if (r?.status === 'ran') inputs.push({ ...m, input: r.input });
    }
    const expected = inputs.map((x) => runForced(script, x.input, x.context, x.options).output);
    // The current input with each line 16 times. The first run compiled both patterns above.
    const x16 = inputs[2]!.input;
    const runBefore = () => void runForced(script, x16, current.context, current.options);
    const firstBefore = timeOnce(runBefore, now);
    return rewrites.map((rewrite) => {
        const copy: RegexScript = { ...script, findRegex: rewrite.findRegex };
        let differences = 0;
        inputs.forEach((x, k) => {
            if (runForced(copy, x.input, x.context, x.options).output !== expected[k]) differences++;
        });
        // A rewrite that changes the output isn't offered, so it needn't be timed. The others
        // run in rounds with the pattern as it is, so a busy machine slows both alike.
        let before = firstBefore;
        let after = firstBefore;
        if (!differences) {
            const runAfter = () => void runForced(copy, x16, current.context, current.options);
            const firstAfter = timeOnce(runAfter, now);
            const slowest = Math.max(firstBefore, firstAfter);
            const rounds = slowest > 300 ? 1 : slowest > 60 ? 3 : 5;
            [before, after] = medianTimes([runBefore, runAfter], [firstBefore, firstAfter], rounds, now) as [number, number];
        }
        return {
            id: rewrite.id,
            fixes: rewrite.fixes,
            label: rewrite.label,
            findRegex: rewrite.findRegex,
            inputs: inputs.length,
            differences,
            beforeMs: before,
            afterMs: after,
            offer: differences === 0 && !isSlower(after, before),
        };
    });
}
