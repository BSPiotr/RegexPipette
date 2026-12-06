// Writes regex scripts back to SillyTavern files.
//
// SillyTavern exports one script as `regex-<name>.json` and a selection as
// `regex-<ISO date>.json`, both with JSON.stringify(value, null, 4), and a preset as
// `<preset name>.json` the same way (public/scripts/extensions/regex/index.js:703-705, :1908-1910;
// public/scripts/preset-manager.js:1097-1098). Its import reads one script or an array, from one
// or more files (index.js:1542-1560, :1752-1765).
//
// An export keeps the loaded file's bytes where it can. Unchanged scripts keep their original
// text, and the rest of a preset is never rewritten.

import type { RegexScript } from '../../model.ts';
import { findArraySpan } from '../json-spans.ts';
import { detectJsonStyle, parseJsonText, SILLYTAVERN_JSON_STYLE, stringifyJson, type JsonStyle } from '../json-text.ts';
import { parsePreset, serializePreset } from './preset.ts';
import { applyScriptEdits, isRegexScriptObject } from './regex-file.ts';

/** A script to write, with the object it came from in the loaded file, if any. */
export interface ExportScript {
    script: RegexScript;
    /** The parsed object from the loaded file. Its key order and unchanged values are kept. */
    original?: Record<string, unknown> | null;
    /**
     * Position of `original` in the file's script array, counting every element. Presets can
     * hold elements that aren't scripts, so this can differ from the position among scripts.
     */
    index?: number | null;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The object to write: the original with the edits applied, or the script itself. */
export function exportObject(item: ExportScript): Record<string, unknown> {
    return item.original ? applyScriptEdits(item.original, item.script) : item.script;
}

/** JSON for a value that sits at `depth` in a file, with the file's indent and line ends. */
function stringifyAt(value: unknown, depth: number, style: JsonStyle): string {
    const text = JSON.stringify(value, null, style.indent || undefined);
    if (!style.indent) return text;
    return text.replace(/\n/g, style.eol + style.indent.repeat(depth));
}

/**
 * Replaces the array at `path` in `text` with `items`. Each item that is an unchanged
 * original keeps its text from the file. With every original unchanged and in place, the
 * text comes back as it was. Returns null when the file has no array at `path`.
 */
export function spliceScriptArray(text: string, path: readonly string[], items: readonly ExportScript[]): string | null {
    const span = findArraySpan(text, path);
    if (!span) return null;
    let originals: unknown = parseJsonText(text);
    for (const key of path) originals = (originals as Record<string, unknown> | undefined)?.[key];
    if (!Array.isArray(originals) || originals.length !== span.items.length) return null;
    const style = detectJsonStyle(text);
    let unchanged = items.length === originals.length;
    const parts = items.map((item, k) => {
        // `original` can be null for an array element that isn't a script, such as a stray `null`.
        const at = item.original !== undefined && typeof item.index === 'number' && item.index < originals.length ? item.index : -1;
        const object = exportObject(item);
        if (at !== -1 && sameJson(object, originals[at])) {
            if (at !== k) unchanged = false;
            const itemSpan = span.items[at]!;
            return text.slice(itemSpan.start, itemSpan.end);
        }
        unchanged = false;
        return stringifyAt(object, span.depth + 1, style);
    });
    if (unchanged) return text;
    const { indent, eol } = style;
    const array =
        parts.length === 0
            ? '[]'
            : indent
              ? `[${eol}${parts.map((p) => indent.repeat(span.depth + 1) + p).join(`,${eol}`)}${eol}${indent.repeat(span.depth)}]`
              : `[${parts.join(',')}]`;
    return text.slice(0, span.start) + array + text.slice(span.end);
}

/**
 * `items` with the preset's array elements that aren't scripts, such as a stray `null`, put
 * back. The app lists only scripts, so these never reach the export otherwise. Each one goes
 * after the script that came before it in the file, or first when none did.
 */
function withNonScripts(presetText: string, items: readonly ExportScript[]): readonly ExportScript[] {
    const list = (parsePreset(presetText).raw.extensions as Record<string, unknown> | undefined)?.regex_scripts;
    if (!Array.isArray(list)) return items;
    const extras = list.flatMap((value, index) => (isRegexScriptObject(value) ? [] : [{ value, index }]));
    if (extras.length === 0) return items;
    const out = [...items];
    // Insert from the last extra back, so earlier positions stay valid.
    for (const { value, index } of extras.reverse()) {
        let after = -1;
        out.forEach((item, k) => {
            if (typeof item.index === 'number' && item.index < index && (after === -1 || item.index > (out[after]!.index as number))) after = k;
        });
        out.splice(after + 1, 0, { script: value as RegexScript, original: value as Record<string, unknown>, index });
    }
    return out;
}

/**
 * The loaded preset with `extensions.regex_scripts` replaced by `items` and every other byte
 * kept. A preset without that array is written whole, with its key order kept.
 */
export function exportPreset(presetText: string, items: readonly ExportScript[]): string {
    const spliced = spliceScriptArray(presetText, ['extensions', 'regex_scripts'], withNonScripts(presetText, items));
    if (spliced !== null) return spliced;
    const preset = parsePreset(presetText);
    return serializePreset(
        preset,
        items.map((item) => exportObject(item) as RegexScript),
    );
}

/**
 * A regex file. With `fileText`, the loaded regex file the scripts came from, unchanged
 * scripts keep their text and an unedited export gives the file back as it was. One script
 * from a one-script file stays a single object; anything else is an array.
 */
export function exportRegexFile(items: readonly ExportScript[], fileText?: string): string {
    if (fileText !== undefined) {
        const data = parseJsonText(fileText);
        if (Array.isArray(data)) {
            const spliced = spliceScriptArray(fileText, [], items);
            if (spliced !== null) return spliced;
        } else if (items.length === 1) {
            const object = exportObject(items[0]!);
            if (items[0]!.original && sameJson(object, data)) return fileText;
            return stringifyJson(object, detectJsonStyle(fileText));
        }
    }
    return exportScripts(items);
}

/** One script as an object, or several as an array, the way SillyTavern writes them. */
export function exportScripts(items: readonly ExportScript[], asArray = items.length !== 1): string {
    const objects = items.map(exportObject);
    return stringifyJson(asArray ? objects : objects[0], SILLYTAVERN_JSON_STYLE);
}

/**
 * sanitizeFileName from public/scripts/extensions/regex/index.js:19: whitespace, dots, and
 * characters that file systems reject become `_`, and the name is lowercased.
 */
export function sanitizeFileName(name: string): string {
    // eslint-disable-next-line no-control-regex
    return name.replace(/[\s.<>:"/\\|?*\x00-\x1F\x7F]/g, '_').toLowerCase();
}

/** `regex-<name>.json`, SillyTavern's name for one exported script. */
export function scriptFileName(scriptName: string): string {
    return `regex-${sanitizeFileName(scriptName)}.json`;
}
