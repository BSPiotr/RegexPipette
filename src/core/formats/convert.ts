// Helpers for adapters that convert another frontend's scripts to SillyTavern's fields.

import type { RegexScript } from '../model.ts';
import type { ConversionNote } from './adapter.ts';

/**
 * Flags SillyTavern's regexFromString accepts. Ported from public/scripts/utils.js:1404-1416
 * at SillyTavern commit c96a1d0c6a8fccf458591829146f9df4acea4d9f, like regex-from-string.ts.
 */
const ST_FLAGS = /^(?!.*?(.).*?\1)[gmixXsuUAJ]*$/;

/**
 * A `/pattern/flags` string for a pattern and flags stored apart. SillyTavern reads the
 * pattern up to the last `/`, so slashes inside the pattern need no escaping. Its `(.+)`
 * stops at a line break, so line breaks in the pattern become escapes, which match the same text.
 */
export function toRegexLiteral(pattern: string, flags: string): string {
    // Each line terminator becomes a \uXXXX escape, which matches the same character.
    let escaped = '';
    for (const c of pattern) {
        const code = c.charCodeAt(0);
        const lineBreak = code === 0x0a || code === 0x0d || code === 0x2028 || code === 0x2029;
        escaped += lineBreak ? String.fromCharCode(0x5c) + 'u' + code.toString(16).padStart(4, '0') : c;
    }
    return `/${escaped}/${flags}`;
}

/** Whether SillyTavern reads `flags` as flags. With other letters it reads the whole string as the pattern. */
export function isSillyTavernFlags(flags: string): boolean {
    return ST_FLAGS.test(flags);
}

/** The fields of a converted script, in the key order SillyTavern writes them. */
export interface ScriptFields {
    id?: string;
    scriptName: string;
    findRegex: string;
    replaceString: string;
    trimStrings: string[];
    placement: number[];
    disabled: boolean;
    markdownOnly: boolean;
    promptOnly: boolean;
    runOnEdit: boolean;
    substituteRegex: number;
    minDepth: number | null;
    maxDepth: number | null;
    description?: string;
}

export function makeScript(fields: ScriptFields): RegexScript {
    const script: RegexScript = {
        ...(fields.id ? { id: fields.id } : {}),
        scriptName: fields.scriptName,
        findRegex: fields.findRegex,
        replaceString: fields.replaceString,
        trimStrings: fields.trimStrings,
        placement: fields.placement,
        disabled: fields.disabled,
        markdownOnly: fields.markdownOnly,
        promptOnly: fields.promptOnly,
        runOnEdit: fields.runOnEdit,
        substituteRegex: fields.substituteRegex,
        minDepth: fields.minDepth,
        maxDepth: fields.maxDepth,
    };
    if (fields.description) script.description = fields.description;
    return script;
}

export const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

export const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** A depth limit: a whole number, or null for no limit. */
export function depthLimit(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

/** Collects notes for one script at a time. */
export class NoteList {
    readonly notes: ConversionNote[] = [];
    add(script: number | null, message: string): void {
        this.notes.push({ script, message });
    }
}
