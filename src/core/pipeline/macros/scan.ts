// Finds variable setters in prompt text without running them.
// Uses the ported macro parser, so the arguments split the same way SillyTavern splits them.

import type { CstNode, IToken } from 'chevrotain';
import { parseMacroDocument } from './parser.ts';
import { hasMacro } from './registry.ts';
import { extractMacroInfo, getArgumentLocation, getMacroRange } from './walker.ts';

export interface VariableSetter {
    scope: 'local' | 'global';
    name: string;
    /** The value as written, with any nested macros left unresolved. */
    value: string;
    /** Offset of the macro in the scanned text. */
    offset: number;
}

const SETTERS: Record<string, 'local' | 'global'> = { setvar: 'local', setglobalvar: 'global' };

function argumentNodes(macroNode: CstNode): CstNode[] {
    const body = (macroNode.children.macroBody?.[0] as CstNode | undefined)?.children;
    const args = (body?.arguments?.[0] as CstNode | undefined)?.children;
    return (args?.argument ?? []) as CstNode[];
}

/** Collects macro nodes at every nesting level, in text order. */
function collectMacros(node: CstNode, out: CstNode[]): void {
    for (const elements of Object.values(node.children)) {
        for (const element of elements ?? []) {
            if ('children' in element) {
                if (element.name === 'macro') out.push(element);
                collectMacros(element, out);
            }
        }
    }
}

/** A macro with its closing braces. The parser recovers from `{{` with no end as a macro too. */
function isClosed(node: CstNode): boolean {
    const end = (node.children['Macro.End'] as IToken[] | undefined)?.[0];
    return !!end && !end.isInsertedInRecovery && typeof end.startOffset === 'number' && !Number.isNaN(end.startOffset);
}

export function scanVariableSetters(text: string): VariableSetter[] {
    const { cst } = parseMacroDocument(text);
    if (!cst) return [];
    const macros: CstNode[] = [];
    collectMacros(cst, macros);
    macros.sort((a, b) => getMacroRange(a).startOffset - getMacroRange(b).startOffset);

    const out: VariableSetter[] = [];
    for (let i = 0; i < macros.length; i++) {
        const node = macros[i]!;
        const end = node.children['Macro.End']?.[0] as IToken | undefined;
        if (!end || end.isInsertedInRecovery) continue;
        const info = extractMacroInfo(node);
        if (!info || info.isClosing) continue;
        const scope = SETTERS[info.name.toLowerCase()];
        if (!scope) continue;

        const rawArgs = argumentNodes(node).map((arg) => {
            const loc = getArgumentLocation(arg);
            return loc ? text.slice(loc.startOffset, loc.endOffset + 1) : '';
        });
        const name = rawArgs[0]?.trim() ?? '';
        if (!name) continue;

        let value: string | undefined = rawArgs.length >= 2 ? rawArgs.slice(1).join('::') : undefined;
        if (value === undefined) {
            // Scoped form: {{setvar::name}}value{{/setvar}}
            const closing = macros.slice(i + 1).find((m) => {
                const mi = extractMacroInfo(m);
                return mi?.isClosing && mi.name.toLowerCase() === info.name.toLowerCase();
            });
            if (!closing) continue;
            value = text.slice(info.endOffset + 1, getMacroRange(closing).startOffset).trim();
        }
        out.push({ scope, name, value, offset: info.startOffset });
    }
    return out;
}

/** Macros that write a variable, from variable-macros.js, with their aliases. */
const WRITERS: Record<string, 'local' | 'global'> = {
    setvar: 'local',
    addvar: 'local',
    incvar: 'local',
    decvar: 'local',
    deletevar: 'local',
    flushvar: 'local',
    setvarkey: 'local',
    setvarindex: 'local',
    setglobalvar: 'global',
    addglobalvar: 'global',
    incglobalvar: 'global',
    decglobalvar: 'global',
    deleteglobalvar: 'global',
    flushglobalvar: 'global',
    setglobalvarkey: 'global',
    setglobalvarindex: 'global',
};

/** Shorthand writes, MacroCstWalker.js:551-613: `{{.x = 1}}`, `{{$x++}}`, `+=`, `-=`, `||=`, `??=`. */
const SHORTHAND_WRITE = /\{\{\s*([.$])([\w-]+)\s*(?:\+\+|--|\+=|-=|\|\|=|\?\?=|=(?!=))/g;

export interface VariableWriteSite {
    scope: 'local' | 'global';
    name: string;
    /** The macro, such as `setvar`, or the shorthand operator, such as `+=`. */
    macro: string;
}

/** Every place the text writes a variable when its macros run: the variable macros and the shorthand. */
export function scanVariableWrites(text: string): VariableWriteSite[] {
    if (typeof text !== 'string' || !text.includes('{{')) return [];
    const out: VariableWriteSite[] = [];
    for (const m of text.matchAll(SHORTHAND_WRITE)) {
        const op = /(\+\+|--|\+=|-=|\|\|=|\?\?=|=)$/.exec(m[0])![1]!;
        out.push({ scope: m[1] === '.' ? 'local' : 'global', name: m[2]!, macro: op });
    }
    if (!/(?:set|add|inc|dec|delete|flush)(?:global)?var/i.test(text)) return out;
    const { cst } = parseMacroDocument(text);
    if (!cst) return out;
    const macros: CstNode[] = [];
    collectMacros(cst, macros);
    for (const node of macros) {
        if (!isClosed(node)) continue;
        const info = extractMacroInfo(node);
        if (!info || info.isClosing) continue;
        const scope = WRITERS[info.name.toLowerCase()];
        if (!scope) continue;
        const first = argumentNodes(node)[0];
        const loc = first ? getArgumentLocation(first) : null;
        const name = loc ? text.slice(loc.startOffset, loc.endOffset + 1).trim() : '';
        if (name) out.push({ scope, name, macro: info.name.toLowerCase() });
    }
    return out;
}

const READERS: Record<string, 'local' | 'global'> = {
    getvar: 'local',
    getvarkey: 'local',
    getvarindex: 'local',
    hasvar: 'local',
    varexists: 'local',
    getglobalvar: 'global',
    getglobalvarkey: 'global',
    getglobalvarindex: 'global',
    hasglobalvar: 'global',
    globalvarexists: 'global',
};

export interface VariableRead {
    scope: 'local' | 'global';
    /** The name as written. A name built from other macros keeps them unresolved. */
    name: string;
}

function variableExprRead(macroNode: CstNode): VariableRead | null {
    const expr = macroNode.children.variableExpr?.[0] as CstNode | undefined;
    if (!expr) return null;
    const scope = (expr.children['Var.scope'] ?? []) as IToken[];
    const identifier = (expr.children['Var.identifier'] as IToken[] | undefined)?.[0];
    if (!identifier?.image) return null;
    const isGlobal = !scope.find((t) => t.tokenType?.name === 'Var.LocalPrefix');
    return { scope: isGlobal ? 'global' : 'local', name: identifier.image };
}

/**
 * Finds every variable read in the text: `{{getvar}}`, `{{getglobalvar}}`, their key and
 * exists forms, and shorthand such as `{{.name}}` and `{{$name}}`. Nothing is evaluated.
 */
export function scanVariableReads(text: string): VariableRead[] {
    if (!text || !text.includes('{{')) return [];
    const { cst } = parseMacroDocument(text);
    if (!cst) return [];
    const macros: CstNode[] = [];
    collectMacros(cst, macros);
    const out: VariableRead[] = [];
    for (const node of macros) {
        const shorthand = variableExprRead(node);
        if (shorthand) {
            out.push(shorthand);
            continue;
        }
        const info = extractMacroInfo(node);
        if (!info || info.isClosing) continue;
        const scope = READERS[info.name.toLowerCase()];
        if (!scope) continue;
        const first = argumentNodes(node)[0];
        const loc = first ? getArgumentLocation(first) : null;
        const name = loc ? text.slice(loc.startOffset, loc.endOffset + 1).trim() : '';
        if (name) out.push({ scope, name });
    }
    return out;
}

export interface ScannedVariable {
    scope: 'local' | 'global';
    name: string;
    /** Indices of the scripts that read it, in list order. */
    scripts: number[];
}

/**
 * Lists every variable that a suite's find regexes, replace strings, and trim strings read,
 * whether or not the script matches. Sorted by scope, then name.
 */
export function scanSuiteVariables(
    scripts: { findRegex: string; replaceString: string; trimStrings?: string[] }[],
): ScannedVariable[] {
    const found = new Map<string, ScannedVariable>();
    scripts.forEach((script, index) => {
        const texts = [script.findRegex, script.replaceString, ...(script.trimStrings ?? [])];
        for (const text of texts) {
            for (const read of scanVariableReads(typeof text === 'string' ? text : '')) {
                const key = `${read.scope}\u0000${read.name}`;
                const entry = found.get(key) ?? { ...read, scripts: [] };
                if (entry.scripts.at(-1) !== index) entry.scripts.push(index);
                found.set(key, entry);
            }
        }
    });
    return [...found.values()].sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
}

/**
 * Names of the macros in the text that the engine doesn't support, in text order without
 * repeats. The engine leaves these in place. Variable shorthand and closing tags don't count.
 */
export function scanUnknownMacros(text: string): string[] {
    if (!text || !text.includes('{{')) return [];
    const { cst } = parseMacroDocument(text);
    if (!cst) return [];
    const macros: CstNode[] = [];
    collectMacros(cst, macros);
    const out: string[] = [];
    for (const node of macros) {
        if (!isClosed(node) || node.children.variableExpr) continue;
        const info = extractMacroInfo(node);
        if (!info || info.isClosing || !info.name) continue;
        if (!hasMacro(info.name) && !out.includes(info.name)) out.push(info.name);
    }
    return out;
}

/** The number of macros in the text, variable shorthand included, as the engine parses it. */
export function scanMacroCount(text: string): number {
    if (!text || typeof text !== 'string' || !text.includes('{{')) return 0;
    const { cst } = parseMacroDocument(text);
    if (!cst) return 0;
    const macros: CstNode[] = [];
    collectMacros(cst, macros);
    return macros.filter(isClosed).length;
}
