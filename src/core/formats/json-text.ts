// Reads and writes JSON text so an unedited file comes back byte for byte.

export interface JsonStyle {
    /** Indent unit, e.g. 4 spaces, 2 spaces, a tab, or '' for one-line JSON. */
    indent: string;
    /** End of line used between lines. */
    eol: '\n' | '\r\n';
    trailingNewline: boolean;
    bom: boolean;
}

/** SillyTavern writes presets and regex files with 4 spaces and no trailing newline. */
export const SILLYTAVERN_JSON_STYLE: JsonStyle = { indent: '    ', eol: '\n', trailingNewline: false, bom: false };

export function detectJsonStyle(text: string): JsonStyle {
    const bom = text.charCodeAt(0) === 0xfeff;
    const body = bom ? text.slice(1) : text;
    const eol = body.includes('\r\n') ? '\r\n' : '\n';
    const trailingNewline = body.endsWith('\n');
    const indentMatch = body.match(/^[[{]\r?\n([ \t]+)\S/);
    const indent = indentMatch ? indentMatch[1]! : '';
    return { indent, eol, trailingNewline, bom };
}

export function parseJsonText(text: string): unknown {
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
}

export function stringifyJson(value: unknown, style: JsonStyle = SILLYTAVERN_JSON_STYLE): string {
    let out = JSON.stringify(value, null, style.indent || undefined);
    if (style.eol === '\r\n') out = out.replace(/\n/g, '\r\n');
    if (style.trailingNewline) out += style.eol;
    if (style.bom) out = String.fromCharCode(0xfeff) + out;
    return out;
}
