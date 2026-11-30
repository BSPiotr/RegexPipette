// Helpers for the fidelity check: find the files a capture names, render the same message,
// and compare normalized HTML. Used by tests/fidelity.test.ts.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { runPipeline, st, type ChatMessage } from '../src/core/index.ts';
import { createFormatter, createSanitizer, DEFAULT_BASE_URL } from '../src/render/index.ts';
import { PRIVATE_DIR } from './helpers.ts';

export const CAPTURE_DIR = join(PRIVATE_DIR, 'captures');

export interface CaptureName {
    preset: string;
    chat: string;
    /** From the file name. The capture's own `mesid` attribute wins when present. */
    messageIndex: number;
}

/**
 * Reads `<preset>__<chat>__<message index>.html`, the documented form, or
 * `<preset>-<chat>-capture <message index>.html`.
 */
export function parseCaptureName(fileName: string): CaptureName | null {
    const stem = fileName.replace(/\.html?$/i, '');
    const documented = /^(.+?)__(.+?)__(\d+)$/.exec(stem);
    if (documented) return { preset: documented[1]!, chat: documented[2]!, messageIndex: Number(documented[3]) };
    const short = /^(.+?)-(.+)-capture\s*(\d+)$/i.exec(stem);
    if (short) return { preset: short[1]!, chat: short[2]!, messageIndex: Number(short[3]) };
    return null;
}

export function listCaptures(): string[] {
    if (!existsSync(CAPTURE_DIR)) return [];
    return readdirSync(CAPTURE_DIR)
        .filter((name) => /\.html?$/i.test(name))
        .sort();
}

const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/**
 * Finds a private file whose name contains every token, ignoring case and punctuation.
 * An exact file stem wins. Otherwise the newest file wins, so `Bride` picks the latest beta.
 */
export function findPrivateFile(tokens: string[], extension: RegExp): string | null {
    if (!existsSync(PRIVATE_DIR)) return null;
    const files = readdirSync(PRIVATE_DIR).filter((name) => extension.test(name));
    const exact = files.find((name) => fold(name.replace(extension, '')) === fold(tokens[0] ?? ''));
    if (exact) return join(PRIVATE_DIR, exact);
    const matches = files.filter((name) => tokens.every((token) => fold(name).includes(fold(token))));
    if (matches.length === 0) return null;
    matches.sort((a, b) => statSync(join(PRIVATE_DIR, b)).mtimeMs - statSync(join(PRIVATE_DIR, a)).mtimeMs);
    return join(PRIVATE_DIR, matches[0]!);
}

export interface LoadedCapture {
    file: string;
    /** Why the capture can't be compared, e.g. it holds no HTML. */
    problem?: string;
    /** Inner HTML of the captured `.mes_text`. */
    html?: string;
    /** `mesid` of a captured `.mes` element. */
    mesId?: number;
}

export function loadCapture(file: string): LoadedCapture {
    const text = readFileSync(file, 'utf8');
    if (!/^\s*</.test(text)) return { file, problem: 'The file holds no HTML.' };
    const dom = new JSDOM(`<!doctype html><body>${text}</body>`);
    const body = dom.window.document.body;
    const mes = body.querySelector('.mes');
    const mesText = body.querySelector('.mes_text');
    if (mes && !mesText) return { file, problem: 'The .mes element has no .mes_text element.' };
    const mesIdAttr = mes?.getAttribute('mesid');
    return {
        file,
        html: mesText ? mesText.innerHTML : body.innerHTML,
        ...(mesIdAttr ? { mesId: Number(mesIdAttr) } : {}),
    };
}

/**
 * Serializes HTML in a stable form: attributes sorted, whitespace in text collapsed, one
 * element per line. CSS text is normalized the same way.
 */
export function normalizeHtml(html: string): string {
    const dom = new JSDOM(`<!doctype html><body>${html}</body>`);
    const { document, Node } = dom.window;
    const lines: string[] = [];
    const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();
    const walk = (node: Node, depth: number) => {
        const pad = '  '.repeat(depth);
        if (node.nodeType === Node.TEXT_NODE) {
            const text = collapse(node.textContent ?? '');
            if (text) lines.push(pad + JSON.stringify(text));
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        const element = node as Element;
        const tag = element.tagName.toLowerCase();
        const attrs = [...element.attributes]
            .map((a) => [a.name, a.name === 'style' ? collapse(a.value).replace(/;\s*$/, '') : a.value] as const)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([name, value]) => ` ${name}="${value}"`)
            .join('');
        lines.push(`${pad}<${tag}${attrs}>`);
        if (tag === 'style') {
            for (const rule of collapse(element.textContent ?? '').split(/(?<=[{}])\s*/)) {
                if (rule) lines.push(pad + '  ' + rule);
            }
        } else {
            for (const child of element.childNodes) walk(child, depth + 1);
        }
    };
    for (const child of document.body.childNodes) walk(child, 0);
    return lines.join('\n');
}

/**
 * Lines of `a` that differ from `b`, where both come from the same input with two seeds.
 * These depend on `{{random}}`, which SillyTavern rolls without a seed.
 */
export function seedDependentLines(a: string, b: string): Set<string> {
    const linesB = new Set(b.split('\n'));
    return new Set(a.split('\n').filter((line) => !linesB.has(line)));
}

export type DiffOp = { op: ' ' | '-' | '+'; line: string; random?: boolean };

export interface Comparison {
    /** True when every difference is explained by `{{random}}`. */
    matches: boolean;
    /** Changed blocks whose added lines all depend on the seed. */
    randomHunks: number;
    /** Changed blocks with any other difference. */
    otherHunks: number;
    /** A line diff with context. Lines that depend on the seed are marked `~`. */
    diff: string;
}

/**
 * Compares normalized HTML. A changed block counts as random when it removes as many lines
 * as it adds and every added line is in `randomLines`.
 */
export function compareHtml(expected: string, actual: string, randomLines: Set<string>, context = 3): Comparison {
    const ops = diffOps(expected, actual);
    let randomHunks = 0;
    let otherHunks = 0;
    for (let k = 0; k < ops.length; ) {
        if (ops[k]!.op === ' ') {
            k++;
            continue;
        }
        const hunk: DiffOp[] = [];
        while (k < ops.length && ops[k]!.op !== ' ') hunk.push(ops[k++]!);
        const added = hunk.filter((o) => o.op === '+');
        const removed = hunk.filter((o) => o.op === '-');
        if (added.length === removed.length && added.every((o) => randomLines.has(o.line))) {
            randomHunks++;
            hunk.forEach((o) => (o.random = true));
        } else {
            otherHunks++;
        }
    }
    return { matches: otherHunks === 0, randomHunks, otherHunks, diff: formatDiff(ops, context) };
}

/** A line diff with context, from the longest common subsequence. */
export function lineDiff(expected: string, actual: string, context = 3): string {
    return formatDiff(diffOps(expected, actual), context);
}

function formatDiff(ops: DiffOp[], context: number): string {
    const keep = new Set<number>();
    ops.forEach((o, k) => {
        if (o.op !== ' ') for (let c = k - context; c <= k + context; c++) keep.add(c);
    });
    const out: string[] = ['--- SillyTavern capture', '+++ Regex Pipette', '~ marks a line that changes with the {{random}} seed', ''];
    let last = -1;
    ops.forEach((o, k) => {
        if (!keep.has(k)) return;
        if (k !== last + 1) out.push(`@@ line ${k + 1} @@`);
        out.push((o.random ? '~' : o.op) + ' ' + o.line);
        last = k;
    });
    return out.join('\n') + '\n';
}

function diffOps(expected: string, actual: string): DiffOp[] {
    const a = expected.split('\n');
    const b = actual.split('\n');
    // Trim the shared start and end, so the table covers only the changed middle.
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let endA = a.length;
    let endB = b.length;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
        endA--;
        endB--;
    }
    const midA = a.slice(start, endA);
    const midB = b.slice(start, endB);
    const n = midA.length;
    const m = midB.length;
    const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
        for (let j = m - 1; j >= 0; j--) {
            lcs[i]![j] = midA[i] === midB[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
        }
    }
    const ops: { op: ' ' | '-' | '+'; line: string }[] = a.slice(0, start).map((line) => ({ op: ' ', line }));
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
        if (i < n && j < m && midA[i] === midB[j]) {
            ops.push({ op: ' ', line: midA[i]! });
            i++;
            j++;
        } else if (j < m && (i === n || lcs[i]![j + 1]! >= lcs[i + 1]![j]!)) {
            ops.push({ op: '+', line: midB[j++]! });
        } else {
            ops.push({ op: '-', line: midA[i++]! });
        }
    }
    ops.push(...a.slice(endA).map((line) => ({ op: ' ' as const, line })));
    return ops;
}

export interface RenderedCapture {
    presetFile: string;
    chatFile: string;
    message: ChatMessage;
    html: string;
    unknownMacros: string[];
    unsetGlobalVariables: string[];
}

export interface CaptureSettings {
    global?: Record<string, string>;
    local?: Record<string, string>;
    /** The capture was made with `Ext. Media` allowed in SillyTavern. */
    allowExternalMedia?: boolean;
}

/**
 * Settings for a capture. Global values start from what the preset's prompts set with
 * `{{setglobalvar}}`, an enabled prompt first. `<capture>.settings.json` goes on top.
 * SillyTavern keeps globals and the media setting in its own settings, so the capture
 * can't carry them.
 */
export function captureSettings(presetFile: string, captureFile: string): CaptureSettings {
    const preset = st.parsePreset(readFileSync(presetFile, 'utf8'));
    const global: Record<string, string> = {};
    const suggested = st.scanPresetVariables(preset.raw).filter((v) => v.scope === 'global');
    for (const v of [...suggested.filter((s) => s.enabled), ...suggested.filter((s) => !s.enabled)]) {
        if (!(v.name in global)) global[v.name] = v.value;
    }
    const sidecar = captureFile.replace(/\.html?$/i, '.settings.json');
    if (!existsSync(sidecar)) return { global };
    const extra = JSON.parse(readFileSync(sidecar, 'utf8')) as CaptureSettings;
    return { ...extra, global: { ...global, ...extra.global } };
}

/** Renders a message the way the app's Display target does, with default settings. */
export function renderForCapture(
    presetFile: string,
    chatFile: string,
    messageIndex: number,
    { variables = {}, seed = 0 }: { variables?: CaptureSettings; seed?: number | string } = {},
): RenderedCapture {
    const preset = st.parsePreset(readFileSync(presetFile, 'utf8'));
    const chat = st.parseChat(readFileSync(chatFile, 'utf8'));
    const message = chat.messages.find((m) => m.index === messageIndex);
    if (!message) throw new Error(`${basename(chatFile)} has no message ${messageIndex}.`);
    const result = runPipeline(
        preset.scripts,
        message.displayText || message.text,
        {
            user: chat.userName,
            char: chat.charName,
            characterOverride: message.name,
            localVariables: { ...chat.variables, ...variables.local },
            globalVariables: variables.global ?? {},
        },
        {
            target: 'display',
            placement: st.displayPlacement(message),
            depth: message.depth,
            inputIsSaved: true,
            isFirstMessage: message.index === 0,
            seed,
        },
    );
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
    const sanitizer = createSanitizer(dom.window as unknown as Window & typeof globalThis, {
        mediaAllowed: variables.allowExternalMedia ?? false,
        baseUrl: DEFAULT_BASE_URL,
    });
    const html = createFormatter(sanitizer).afterRegex(result.output, {
        name: message.name,
        isUser: message.isUser,
        isSystem: message.isSystem,
    });
    return {
        presetFile,
        chatFile,
        message,
        html,
        unknownMacros: result.unknownMacros,
        unsetGlobalVariables: result.unsetGlobalVariables,
    };
}
