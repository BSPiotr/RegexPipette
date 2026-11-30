// Ported from SillyTavern public/scripts/macros/engine/MacroCstWalker.js
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// SillyTavern is AGPL-3.0. Evaluation order, scoped-macro pairing, and error recovery
// are kept as in the source. Variable shorthand writes (=, +=, ++, and so on) change the
// run's own copy of the variables, so they last for one run only.

import type { CstNode, IToken } from 'chevrotain';
import type { MacroEnv } from './env.ts';
import { parseMacroDocument } from './parser.ts';
import {
    createEmptyFlags,
    getMacro,
    getPrimaryMacro,
    isFalseBoolean,
    normalizeMacroResult,
    parseFlags,
    type MacroCall,
} from './registry.ts';

type CstElement = IToken | CstNode;
type Children = Record<string, CstElement[] | undefined>;

interface TokenRange {
    startOffset: number;
    endOffset: number;
}

interface ScopedContent {
    startOffset: number;
    endOffset: number;
    closingEndOffset: number;
}

type DocumentItem =
    | { type: 'plaintext'; startOffset: number; endOffset: number; token: IToken }
    | {
          type: 'macro';
          startOffset: number;
          endOffset: number;
          node: CstNode;
          scopedContent?: ScopedContent;
          keepRaw?: boolean;
      };
type MacroItem = Extract<DocumentItem, { type: 'macro' }>;

export interface EvaluationContext {
    text: string;
    contextOffset: number;
    env: MacroEnv;
    resolveMacro: (call: MacroCall) => string;
    trimContent: (content: string) => string;
}

interface MacroNodeInfo {
    name: string;
    isClosing: boolean;
    startOffset: number;
    endOffset: number;
    argCount: number;
}

function kids(node: CstNode | undefined | null): Children {
    return (node?.children ?? {}) as Children;
}

function firstToken(children: Children, key: string): IToken | undefined {
    return (children[key] ?? [])[0] as IToken | undefined;
}

function firstNode(children: Children, key: string): CstNode | undefined {
    return (children[key] ?? [])[0] as CstNode | undefined;
}

function isCstNode(value: unknown): value is CstNode {
    return !!value && typeof value === 'object' && 'name' in value && 'children' in value;
}

function isRecoveryToken(token: IToken | null | undefined): boolean {
    return (
        token?.isInsertedInRecovery === true ||
        typeof token?.startOffset !== 'number' ||
        Number.isNaN(token?.startOffset)
    );
}

export function getMacroRange(macroNode: CstNode): TokenRange {
    const children = kids(macroNode);
    const startToken = firstToken(children, 'Macro.Start');
    const endToken = firstToken(children, 'Macro.End');
    if (startToken && endToken) {
        return { startOffset: startToken.startOffset, endOffset: endToken.endOffset ?? endToken.startOffset };
    }
    if (macroNode.location) {
        return { startOffset: macroNode.location.startOffset, endOffset: macroNode.location.endOffset ?? 0 };
    }
    return { startOffset: 0, endOffset: 0 };
}

export function getArgumentLocation(argNode: CstNode): TokenRange | null {
    const children = kids(argNode);
    let startOffset = Number.POSITIVE_INFINITY;
    let endOffset = Number.NEGATIVE_INFINITY;
    for (const key of Object.keys(children)) {
        for (const element of children[key] ?? []) {
            if (isCstNode(element)) {
                const location = element.location;
                if (!location) continue;
                if (location.startOffset < startOffset) startOffset = location.startOffset;
                if ((location.endOffset ?? NaN) > endOffset) endOffset = location.endOffset ?? NaN;
            } else if (element) {
                if (element.startOffset < startOffset) startOffset = element.startOffset;
                if ((element.endOffset ?? NaN) > endOffset) endOffset = element.endOffset ?? NaN;
            }
        }
    }
    if (!Number.isFinite(startOffset) || !Number.isFinite(endOffset)) return null;
    return { startOffset, endOffset };
}

function getFirstTokenInNode(node: CstNode): IToken | null {
    const children = kids(node);
    let first: IToken | null = null;
    for (const key of Object.keys(children)) {
        for (const element of children[key] ?? []) {
            if (isCstNode(element)) continue;
            if (typeof element.startOffset !== 'number' || isNaN(element.startOffset)) continue;
            if (first === null || element.startOffset < first.startOffset) first = element;
        }
    }
    return first;
}

export function extractMacroInfo(macroNode: CstNode): MacroNodeInfo | null {
    const children = kids(macroNode);
    if (firstNode(children, 'variableExpr')) return null;
    const startToken = firstToken(children, 'Macro.Start');
    const endToken = firstToken(children, 'Macro.End');
    if (!startToken || !endToken) return null;

    const bodyChildren = kids(firstNode(children, 'macroBody'));
    const name = firstToken(bodyChildren, 'Macro.identifier')?.image || '';
    if (!name) return null;

    const argumentNodes = (kids(firstNode(bodyChildren, 'arguments')).argument ?? []) as CstNode[];
    const flagTokens = (children.flags ?? []) as IToken[];
    let isClosing = flagTokens.some((token) => token.image === '/');

    // {{///}} lexes as a comment whose argument starts with '/'. SillyTavern treats it as a closing tag.
    if (!isClosing && name === '//') {
        const firstArgNode = argumentNodes[0];
        if (firstArgNode) {
            const token = getFirstTokenInNode(firstArgNode);
            if (token?.image?.startsWith('/')) isClosing = true;
        }
    }

    return {
        name,
        isClosing,
        startOffset: startToken.startOffset,
        endOffset: endToken.endOffset ?? endToken.startOffset,
        argCount: argumentNodes.length,
    };
}

function flattenIncompleteMacro(macroNode: CstNode, excludeToken: IToken | undefined, items: DocumentItem[]): void {
    const children = kids(macroNode);
    for (const key of Object.keys(children)) {
        for (const element of children[key] ?? []) {
            if (element === excludeToken) continue;
            if (!isCstNode(element) && typeof element.startOffset === 'number') {
                items.push({
                    type: 'plaintext',
                    startOffset: element.startOffset,
                    endOffset: element.endOffset ?? element.startOffset,
                    token: element,
                });
            } else if (isCstNode(element)) {
                const nestedChildren = kids(element);
                const nestedEnd = firstToken(nestedChildren, 'Macro.End');
                const nestedStart = firstToken(nestedChildren, 'Macro.Start');
                if (nestedStart && nestedEnd) {
                    if (!isRecoveryToken(nestedEnd)) {
                        const range = getMacroRange(element);
                        items.push({
                            type: 'macro',
                            startOffset: range.startOffset,
                            endOffset: range.endOffset,
                            node: element,
                        });
                    } else {
                        flattenIncompleteMacro(element, nestedEnd, items);
                    }
                } else {
                    flattenIncompleteMacro(element, excludeToken, items);
                }
            }
        }
    }
}

function collectDocumentItems(cst: CstNode): DocumentItem[] {
    const children = kids(cst);
    const plaintextTokens = (children.plaintext ?? []) as IToken[];
    const macroNodes = (children.macro ?? []) as CstNode[];
    const items: DocumentItem[] = [];

    for (const token of plaintextTokens) {
        if (typeof token.startOffset !== 'number' || typeof token.endOffset !== 'number') continue;
        items.push({ type: 'plaintext', startOffset: token.startOffset, endOffset: token.endOffset, token });
    }

    for (const macroNode of macroNodes) {
        const endToken = firstToken(kids(macroNode), 'Macro.End');
        if (isRecoveryToken(endToken)) {
            flattenIncompleteMacro(macroNode, endToken, items);
            continue;
        }
        const range = getMacroRange(macroNode);
        items.push({ type: 'macro', startOffset: range.startOffset, endOffset: range.endOffset, node: macroNode });
    }

    items.sort((a, b) => (a.startOffset !== b.startOffset ? a.startOffset - b.startOffset : a.endOffset - b.endOffset));
    return items;
}

function canAcceptScopedContent(macroNode: CstNode, macroName: string): boolean {
    const def = getPrimaryMacro(macroName);
    if (!def) return true;
    const bodyChildren = kids(firstNode(kids(macroNode), 'macroBody'));
    const argumentNodes = (kids(firstNode(bodyChildren, 'arguments')).argument ?? []) as CstNode[];
    if (def.list) return false;
    const newArgCount = argumentNodes.length + 1;
    return newArgCount >= def.minArgs && newArgCount <= def.maxArgs;
}

interface MacroInfoEntry {
    index: number;
    item: MacroItem;
    name: string;
    isClosing: boolean;
    matched: boolean;
}

function findMatchingClosingMacro(macroInfos: MacroInfoEntry[], openingIdx: number): number {
    const targetName = macroInfos[openingIdx]!.name.toLowerCase();
    let depth = 1;
    for (let i = openingIdx + 1; i < macroInfos.length; i++) {
        const info = macroInfos[i]!;
        if (info.name.toLowerCase() !== targetName) continue;
        if (info.matched) continue;
        if (info.isClosing) {
            depth--;
            if (depth === 0) return i;
        } else if (canAcceptScopedContent(info.item.node, info.name)) {
            depth++;
        }
    }
    return -1;
}

function processScopedMacros(items: DocumentItem[]): DocumentItem[] {
    const macroInfos: MacroInfoEntry[] = [];
    for (let i = 0; i < items.length; i++) {
        const item = items[i]!;
        if (item.type !== 'macro') continue;
        const info = extractMacroInfo(item.node);
        if (!info) continue;
        macroInfos.push({ index: i, item, name: info.name, isClosing: info.isClosing, matched: false });
    }

    const pairs: { openingIndex: number; closingIndex: number }[] = [];
    const insideScope = new Set<number>();

    for (let i = 0; i < macroInfos.length; i++) {
        const openInfo = macroInfos[i]!;
        if (openInfo.isClosing || openInfo.matched || insideScope.has(openInfo.index)) continue;
        const closingIdx = findMatchingClosingMacro(macroInfos, i);
        if (closingIdx === -1) continue;
        const closingInfo = macroInfos[closingIdx]!;

        if (!canAcceptScopedContent(openInfo.item.node, openInfo.name)) {
            openInfo.item.keepRaw = true;
            closingInfo.item.keepRaw = true;
            openInfo.matched = true;
            closingInfo.matched = true;
            continue;
        }

        openInfo.matched = true;
        closingInfo.matched = true;
        pairs.push({ openingIndex: openInfo.index, closingIndex: closingInfo.index });
        for (let j = openInfo.index + 1; j < closingInfo.index; j++) insideScope.add(j);
    }

    for (const info of macroInfos) {
        if (info.isClosing && !info.matched) info.item.keepRaw = true;
    }

    if (pairs.length === 0) return items;

    const itemsToRemove = new Set<number>();
    for (const pair of pairs) {
        const openingItem = items[pair.openingIndex] as MacroItem;
        const closingItem = items[pair.closingIndex] as MacroItem;
        openingItem.scopedContent = {
            startOffset: openingItem.endOffset + 1,
            endOffset: closingItem.startOffset - 1,
            closingEndOffset: closingItem.endOffset,
        };
        itemsToRemove.add(pair.closingIndex);
        for (let j = pair.openingIndex + 1; j < pair.closingIndex; j++) itemsToRemove.add(j);
    }
    return items.filter((_, index) => !itemsToRemove.has(index));
}

function evaluateItems(items: DocumentItem[], text: string, context: EvaluationContext): string {
    let result = '';
    let cursor = 0;
    for (const item of items) {
        if (item.startOffset > cursor) result += text.slice(cursor, item.startOffset);
        if (item.type === 'plaintext' || item.keepRaw) {
            result += text.slice(item.startOffset, item.endOffset + 1);
            cursor = item.endOffset + 1;
        } else {
            result += evaluateMacroNode(item.node, context, item.scopedContent);
            cursor =
                item.scopedContent && item.scopedContent.closingEndOffset > item.endOffset
                    ? item.scopedContent.closingEndOffset + 1
                    : item.endOffset + 1;
        }
    }
    if (cursor < text.length) result += text.slice(cursor);
    return result;
}

export function evaluateDocument(cst: CstNode, context: EvaluationContext): string {
    let items = collectDocumentItems(cst);
    items = processScopedMacros(items);
    if (items.length === 0) return context.text;
    return evaluateItems(items, context.text, context);
}

function evaluateRawContent(rawContent: string, newContextOffset: number, context: EvaluationContext): string {
    if (!rawContent) return '';
    const { cst } = parseMacroDocument(rawContent);
    if (!cst || typeof cst !== 'object' || !cst.children) return rawContent;
    const contentContext: EvaluationContext = { ...context, text: rawContent, contextOffset: newContextOffset };
    let items = collectDocumentItems(cst);
    items = processScopedMacros(items);
    if (items.length === 0) return rawContent;
    return evaluateItems(items, rawContent, contentContext);
}

function evaluateArgumentNode(argNode: CstNode, context: EvaluationContext): string {
    const location = getArgumentLocation(argNode);
    if (!location) return '';
    const rawContent = context.text.slice(location.startOffset, location.endOffset + 1);
    return evaluateRawContent(rawContent, context.contextOffset + location.startOffset, context);
}

function evaluateMacroNode(macroNode: CstNode, context: EvaluationContext, scopedContent?: ScopedContent): string {
    const { text, contextOffset, env, resolveMacro, trimContent } = context;
    const children = kids(macroNode);

    const variableExprNode = firstNode(children, 'variableExpr');
    if (variableExprNode) {
        return evaluateVariableExpr(macroNode, variableExprNode, context);
    }

    const bodyChildren = kids(firstNode(children, 'macroBody'));
    const name = firstToken(bodyChildren, 'Macro.identifier')?.image || '';
    const flagSymbols = ((children.flags ?? []) as IToken[]).map((token) => token.image);
    const flags = flagSymbols.length > 0 ? parseFlags(flagSymbols) : createEmptyFlags();

    const range = getMacroRange(macroNode);
    const startToken = firstToken(children, 'Macro.Start');
    const endToken = firstToken(children, 'Macro.End');
    const innerStart = startToken ? (startToken.endOffset ?? startToken.startOffset) + 1 : range.startOffset;
    const innerEnd = endToken ? endToken.startOffset - 1 : range.endOffset;

    const argumentNodes = (kids(firstNode(bodyChildren, 'arguments')).argument ?? []) as CstNode[];
    const delayArgResolution = getMacro(name)?.delayArgResolution === true;

    const args: string[] = [];
    const evaluatedArguments: ({ value: string } & TokenRange)[] = [];
    const rawArgs: string[] = [];

    for (const argNode of argumentNodes) {
        const location = getArgumentLocation(argNode);
        const rawArgText = location ? text.slice(location.startOffset, location.endOffset + 1) : '';
        rawArgs.push(rawArgText);
        const argValue = delayArgResolution ? rawArgText : evaluateArgumentNode(argNode, context);
        args.push(argValue);
        if (location) evaluatedArguments.push({ value: argValue, ...location });
    }

    if (scopedContent) {
        if (scopedContent.startOffset > scopedContent.endOffset) {
            args.push('');
            rawArgs.push('');
        } else {
            const rawScopedText = text.slice(scopedContent.startOffset, scopedContent.endOffset + 1);
            rawArgs.push(rawScopedText);
            let scopedValue: string;
            if (delayArgResolution) {
                scopedValue = rawScopedText;
            } else {
                scopedValue = evaluateRawContent(rawScopedText, contextOffset + scopedContent.startOffset, context);
                if (!flags.preserveWhitespace) scopedValue = trimContent(scopedValue);
            }
            args.push(scopedValue);
            evaluatedArguments.push({
                value: scopedValue,
                startOffset: scopedContent.startOffset,
                endOffset: scopedContent.endOffset,
            });
        }
    }

    evaluatedArguments.sort((a, b) => a.startOffset - b.startOffset);

    let rawInner = '';
    if (innerStart <= innerEnd) {
        let cursor = innerStart;
        for (const entry of evaluatedArguments) {
            if (entry.startOffset > cursor) rawInner += text.slice(cursor, entry.startOffset);
            rawInner += entry.value;
            cursor = entry.endOffset + 1;
        }
        if (cursor <= innerEnd) rawInner += text.slice(cursor, innerEnd + 1);
    }

    const call: MacroCall = {
        name,
        args,
        flags,
        isScoped: scopedContent != null,
        rawInner,
        rawWithBraces: text.slice(range.startOffset, range.endOffset + 1),
        rawArgs,
        range,
        globalOffset: contextOffset + range.startOffset,
        cstNode: macroNode,
        env,
    };

    const value = resolveMacro(call);
    return typeof value === 'string' ? value : String(value ?? '');
}

/** The operator switch in MacroCstWalker.js:551-613 */
const OPERATIONS: Record<string, string> = {
    '++': 'inc',
    '--': 'dec',
    '=': 'set',
    '+=': 'add',
    '-=': 'sub',
    '||=': 'logicalOrAssign',
    '??=': 'nullishCoalescingAssign',
    '||': 'logicalOr',
    '??': 'nullishCoalescing',
    '==': 'equals',
    '!=': 'notEquals',
    '>': 'greaterThan',
    '>=': 'greaterThanOrEqual',
    '<': 'lessThan',
    '<=': 'lessThanOrEqual',
};

function evaluateVariableExpr(_macroNode: CstNode, variableExprNode: CstNode, context: EvaluationContext): string {
    const varChildren = kids(variableExprNode);
    const scopeTokens = (varChildren['Var.scope'] ?? []) as IToken[];
    const isGlobal = !scopeTokens.find((t) => t.tokenType?.name === 'Var.LocalPrefix');
    const varName = firstToken(varChildren, 'Var.identifier')?.image || '';

    const operatorNode = firstNode(varChildren, 'variableOperator');
    const operatorChildren = kids(operatorNode);
    const operatorImage = firstToken(operatorChildren, 'Var.operator')?.image;

    let operation = 'get';
    if (operatorImage !== undefined) {
        // SillyTavern logs an operator it doesn't know and runs a plain read.
        operation = OPERATIONS[operatorImage] ?? 'get';
    }

    let cached: string | null = null;
    const lazyValue = () => (cached ??= evaluateVariableValue(operatorChildren, context));
    const vars = isGlobal ? context.env.variables.global : context.env.variables.local;
    const normalize = normalizeMacroResult;
    const isFalsy = (val: unknown) => !val || isFalseBoolean(normalize(val));
    const numeric = (compare: (a: number, b: number) => boolean) => {
        const currentNum = Number(vars.get(varName));
        const compareNum = Number(lazyValue());
        if (isNaN(currentNum) || isNaN(compareNum)) return 'false';
        return compare(currentNum, compareNum) ? 'true' : 'false';
    };

    // #executeVariableOperation, MacroCstWalker.js:656
    switch (operation) {
        case 'get':
            return normalize(vars.get(varName));
        case 'set':
            vars.set(varName, lazyValue());
            return '';
        case 'inc':
            return normalize(vars.inc(varName));
        case 'dec':
            return normalize(vars.dec(varName));
        case 'add':
            vars.add(varName, lazyValue());
            return '';
        case 'sub': {
            const numValue = Number(lazyValue());
            if (!isNaN(numValue)) vars.add(varName, -numValue);
            return '';
        }
        case 'logicalOrAssign': {
            const currentValue = vars.get(varName);
            if (isFalsy(currentValue)) {
                vars.set(varName, lazyValue());
                return normalize(lazyValue());
            }
            return normalize(currentValue);
        }
        case 'nullishCoalescingAssign': {
            if (!vars.has(varName)) {
                vars.set(varName, lazyValue());
                return normalize(lazyValue());
            }
            return normalize(vars.get(varName));
        }
        case 'logicalOr': {
            const currentValue = vars.get(varName);
            return isFalsy(currentValue) ? normalize(lazyValue()) : normalize(currentValue);
        }
        case 'nullishCoalescing':
            return vars.has(varName) ? normalize(vars.get(varName)) : normalize(lazyValue());
        case 'equals':
            return normalize(vars.get(varName)) === normalize(lazyValue()) ? 'true' : 'false';
        case 'notEquals':
            return normalize(vars.get(varName)) !== normalize(lazyValue()) ? 'true' : 'false';
        case 'greaterThan':
            return numeric((a, b) => a > b);
        case 'greaterThanOrEqual':
            return numeric((a, b) => a >= b);
        case 'lessThan':
            return numeric((a, b) => a < b);
        case 'lessThanOrEqual':
            return numeric((a, b) => a <= b);
        default:
            return '';
    }
}

function evaluateVariableValue(operatorChildren: Children, context: EvaluationContext): string {
    const { text } = context;
    const valueNode = firstNode(operatorChildren, 'Var.value');
    if (!valueNode) return '';
    const valueChildren = kids(valueNode);
    const tokens = [...((valueChildren.Identifier ?? []) as IToken[]), ...((valueChildren.Unknown ?? []) as IToken[])];
    const nestedMacros = (valueChildren.macro ?? []) as CstNode[];
    const allRanges = [
        ...tokens.map((t) => ({ startOffset: t.startOffset, endOffset: t.endOffset ?? t.startOffset })),
        ...nestedMacros.map((m) => getMacroRange(m)),
    ];
    if (allRanges.length === 0) return '';
    const startOffset = Math.min(...allRanges.map((r) => r.startOffset));
    const endOffset = Math.max(...allRanges.map((r) => r.endOffset));
    if (nestedMacros.length === 0) return text.slice(startOffset, endOffset + 1).trim();

    const nestedWithRange = nestedMacros
        .map((node) => ({ node, range: getMacroRange(node) }))
        .sort((a, b) => a.range.startOffset - b.range.startOffset);
    let result = '';
    let cursor = startOffset;
    for (const entry of nestedWithRange) {
        if (entry.range.startOffset > cursor) result += text.slice(cursor, entry.range.startOffset);
        result += evaluateMacroNode(entry.node, context);
        cursor = entry.range.endOffset + 1;
    }
    if (cursor <= endOffset) result += text.slice(cursor, endOffset + 1);
    return result.trim();
}
