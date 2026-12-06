// A small CSS parser that keeps source positions, for knobs and selector checks.
// It reads rules, at-rules with blocks (@media, @supports, @keyframes, ...), and
// declarations, and recovers from errors the way browsers do: a broken declaration ends at the
// next `;` or `}`. Positions are offsets in the text passed in, plus `base`.

export interface CssDeclaration {
    property: string;
    /** The value as written, trimmed, without `!important`. */
    value: string;
    /** Range of `value`. */
    start: number;
    end: number;
    /** Where the property name starts. */
    propertyStart: number;
    important: boolean;
}

export interface CssRule {
    /** The selector as written, trimmed. For keyframes, the step such as `from` or `50%`. */
    selector: string;
    selectorStart: number;
    selectorEnd: number;
    declarations: CssDeclaration[];
    /** Enclosing at-rule preludes, outermost first, such as `@media (max-width: 600px)`. */
    atRules: string[];
}

/** Skips a comment or string at `i`. Returns the index after it, or `i` when there is none. */
function skipAtom(text: string, i: number): number {
    const c = text[i];
    if (c === '/' && text[i + 1] === '*') {
        const end = text.indexOf('*/', i + 2);
        return end === -1 ? text.length : end + 2;
    }
    if (c === '"' || c === "'") {
        for (let j = i + 1; j < text.length; j++) {
            if (text[j] === '\\') j++;
            else if (text[j] === c || text[j] === '\n') return j + 1;
        }
        return text.length;
    }
    return i;
}

/** Index of the first of `stops` at depth 0 from `i`, skipping strings, comments, and brackets. */
function findStop(text: string, i: number, stops: string): number {
    let depth = 0;
    while (i < text.length) {
        const after = skipAtom(text, i);
        if (after !== i) {
            i = after;
            continue;
        }
        const c = text[i]!;
        if (depth === 0 && stops.includes(c)) return i;
        if (c === '(' || c === '[') depth++;
        else if ((c === ')' || c === ']') && depth > 0) depth--;
        i++;
    }
    return text.length;
}

/** The index of the `}` that closes the block opened at `open`, or text.length. */
function blockEnd(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; ) {
        const after = skipAtom(text, i);
        if (after !== i) {
            i = after;
            continue;
        }
        const c = text[i];
        if (c === '{') depth++;
        else if (c === '}' && --depth === 0) return i;
        i++;
    }
    return text.length;
}

function trimRange(text: string, a: number, b: number): [number, number] {
    while (a < b && /\s/.test(text[a]!)) a++;
    while (b > a && /\s/.test(text[b - 1]!)) b--;
    // Comments around a selector or value are not part of it.
    while (text.startsWith('/*', a)) {
        const end = text.indexOf('*/', a + 2);
        if (end === -1 || end + 2 > b) break;
        a = end + 2;
        while (a < b && /\s/.test(text[a]!)) a++;
    }
    return [a, b];
}

/** Parses `prop: value; ...` over [from, to) of `text`. */
function declarationsIn(text: string, from: number, to: number, base: number): CssDeclaration[] {
    const out: CssDeclaration[] = [];
    let i = from;
    while (i < to) {
        const end = Math.min(findStop(text, i, ';{}'), to);
        // A nested rule inside a declaration list (CSS nesting) is skipped.
        if (text[end] === '{') {
            i = blockEnd(text, end) + 1;
            continue;
        }
        const colon = findStop(text, i, ':;');
        if (colon < end && text[colon] === ':') {
            const [ps, pe] = trimRange(text, i, colon);
            let [vs, ve] = trimRange(text, colon + 1, end);
            let important = false;
            const bang = /!\s*important\s*$/i.exec(text.slice(vs, ve));
            if (bang) {
                important = true;
                [vs, ve] = trimRange(text, vs, ve - bang[0].length);
            }
            const property = text.slice(ps, pe);
            // Custom properties can start with `_`, a digit, or any non-ASCII letter after `--`.
            if (/^-?[a-zA-Z][\w-]*$/.test(property) || /^--[^\s:;]+$/.test(property)) {
                out.push({ property: property.toLowerCase().startsWith('--') ? property : property.toLowerCase(), value: text.slice(vs, ve), start: base + vs, end: base + ve, propertyStart: base + ps, important });
            }
        }
        i = end + 1;
    }
    return out;
}

/** Parses the declarations of a `style` attribute. */
export function parseDeclarations(text: string, base = 0): CssDeclaration[] {
    return declarationsIn(text, 0, text.length, base);
}

const GROUPING = /^@(media|supports|container|layer|document|-moz-document|scope|starting-style)\b/i;

/** Parses a style sheet into rules, with the at-rules around each. */
export function parseStyleSheet(text: string, base = 0): CssRule[] {
    const rules: CssRule[] = [];
    const walk = (from: number, to: number, atRules: string[]) => {
        let i = from;
        while (i < to) {
            const stop = Math.min(findStop(text, i, '{;}'), to);
            const [ps, pe] = trimRange(text, i, stop);
            const prelude = text.slice(ps, pe);
            if (stop >= to || text[stop] !== '{') {
                // A statement at-rule such as @import, or a stray `;` or `}`.
                i = stop + 1;
                continue;
            }
            const close = Math.min(blockEnd(text, stop), to);
            if (prelude.startsWith('@')) {
                if (GROUPING.test(prelude) || /^@(-\w+-)?keyframes\b/i.test(prelude)) {
                    walk(stop + 1, close, [...atRules, prelude]);
                } else {
                    // @font-face, @page, and others hold declarations.
                    rules.push({ selector: prelude, selectorStart: base + ps, selectorEnd: base + pe, declarations: declarationsIn(text, stop + 1, close, base), atRules });
                }
            } else if (prelude) {
                rules.push({
                    selector: prelude,
                    selectorStart: base + ps,
                    selectorEnd: base + pe,
                    declarations: declarationsIn(text, stop + 1, close, base),
                    atRules,
                });
            }
            i = close + 1;
        }
    };
    walk(0, text.length, []);
    return rules;
}

/** Splits a selector list on its top-level commas. */
export function splitSelectorList(selector: string): string[] {
    const parts: string[] = [];
    let i = 0;
    while (i <= selector.length) {
        const comma = findStop(selector, i, ',');
        const part = selector.slice(i, comma).trim();
        if (part) parts.push(part);
        i = comma + 1;
    }
    return parts;
}
