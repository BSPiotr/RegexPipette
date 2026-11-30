// Finds where values sit in JSON text, so an export can replace one array and keep every
// other byte of the file: key order, spacing, number forms, and escapes.

export interface Span {
    start: number;
    end: number;
}

export interface ArraySpan extends Span {
    /** Nesting depth of the array: 0 for the top-level value, 1 for a key of the top object. */
    depth: number;
    /** Each element of the array, from its first to its last character. */
    items: Span[];
}

const WHITESPACE = new Set([' ', '\t', '\n', '\r', '﻿']);

function skipSpace(text: string, i: number): number {
    while (i < text.length && WHITESPACE.has(text[i]!)) i++;
    return i;
}

/** Index just past the string that opens at `i`. */
function stringEnd(text: string, i: number): number {
    for (let j = i + 1; j < text.length; j++) {
        if (text[j] === '\\') j++;
        else if (text[j] === '"') return j + 1;
    }
    throw new Error('Unterminated string in JSON.');
}

/**
 * Finds the array at `path`, such as `['extensions', 'regex_scripts']`, or `[]` for a
 * top-level array. Returns null when there is no array there. The text must be valid JSON.
 */
export function findArraySpan(text: string, path: readonly string[]): ArraySpan | null {
    let found: ArraySpan | null = null;

    /** Reads the value at `i` and returns the index just past it. */
    const value = (i: number, at: readonly string[] | null, depth: number): number => {
        i = skipSpace(text, i);
        const c = text[i];
        const here = at !== null && at.length === path.length;
        if (c === '{') {
            i = skipSpace(text, i + 1);
            if (text[i] === '}') return i + 1;
            for (;;) {
                const keyEnd = stringEnd(text, i);
                const key = JSON.parse(text.slice(i, keyEnd)) as string;
                i = skipSpace(text, keyEnd) + 1; // past ':'
                const next = at !== null && at.length < path.length && path[at.length] === key ? [...at, key] : null;
                i = skipSpace(text, value(i, next, depth + 1));
                if (text[i] === ',') {
                    i = skipSpace(text, i + 1);
                    continue;
                }
                return i + 1; // past '}'
            }
        }
        if (c === '[') {
            const start = i;
            const items: Span[] = [];
            i = skipSpace(text, i + 1);
            if (text[i] !== ']') {
                for (;;) {
                    const itemStart = skipSpace(text, i);
                    const itemEnd = value(itemStart, null, depth + 1);
                    items.push({ start: itemStart, end: itemEnd });
                    i = skipSpace(text, itemEnd);
                    if (text[i] === ',') {
                        i++;
                        continue;
                    }
                    break;
                }
            }
            if (here) found = { start, end: i + 1, depth, items };
            return i + 1; // past ']'
        }
        if (c === '"') return stringEnd(text, i);
        let j = i;
        while (j < text.length && !WHITESPACE.has(text[j]!) && text[j] !== ',' && text[j] !== ']' && text[j] !== '}') j++;
        return j;
    };

    value(0, [], 0);
    return found;
}
