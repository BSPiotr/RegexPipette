// SillyTavern regex files: one script object, or an array of them.
// SillyTavern exports a single script with JSON.stringify(script, null, 4)
// (public/scripts/extensions/regex/index.js) and imports either form (index.js:1542).

import type { RegexScript } from '../../model.ts';
import { detectJsonStyle, parseJsonText, stringifyJson, type JsonStyle } from '../json-text.ts';

export interface StRegexFile {
    kind: 'regex' | 'regex-array';
    /** The parsed objects, untouched. Scripts point at these same objects. */
    raw: Record<string, unknown>[];
    scripts: RegexScript[];
    style: JsonStyle;
}

export function isRegexScriptObject(value: unknown): value is Record<string, unknown> {
    return (
        !!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        typeof (value as Record<string, unknown>).findRegex === 'string' &&
        'replaceString' in value
    );
}

export function parseRegexFile(text: string): StRegexFile {
    const data = parseJsonText(text);
    const style = detectJsonStyle(text);
    if (Array.isArray(data)) {
        if (!data.every(isRegexScriptObject)) throw new Error('The array has an item that is not a regex script.');
        return { kind: 'regex-array', raw: data, scripts: data as RegexScript[], style };
    }
    if (!isRegexScriptObject(data)) throw new Error('The file is not a regex script.');
    return { kind: 'regex', raw: [data], scripts: [data as RegexScript], style };
}

export function serializeRegexScript(script: RegexScript, style?: JsonStyle): string {
    return stringifyJson(script, style);
}

export function serializeRegexArray(scripts: RegexScript[], style?: JsonStyle): string {
    return stringifyJson(scripts, style);
}

function sameJson(a: unknown, b: unknown): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Applies an edited script onto the original object. Unchanged fields keep their position
 * and value. New fields go at the end.
 */
export function applyScriptEdits(original: Record<string, unknown>, edited: RegexScript): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(original)) {
        out[key] = key in edited && !sameJson(original[key], edited[key]) ? edited[key] : original[key];
    }
    for (const key of Object.keys(edited)) {
        if (!(key in original)) out[key] = edited[key];
    }
    return out;
}
