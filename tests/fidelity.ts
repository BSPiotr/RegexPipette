// Helpers for the fidelity check: read a capture and its settings file, render the same
// message, and compare normalized HTML. Used by tests/fidelity.test.ts.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { Placement, runPipeline, st, type ChatMessage } from '../src/core/index.ts';
import {
    applyTheme,
    applyThemeToDocument,
    buildFrameDocument,
    createFormatter,
    createSanitizer,
    DARK_LITE,
    DEFAULT_BASE_URL,
    parseThemeFile,
    renderMessage,
    type StTheme,
} from '../src/render/index.ts';
import { PRIVATE_DIR, ROOT } from './helpers.ts';

export const CAPTURE_DIR = join(PRIVATE_DIR, 'captures');

export function listCaptures(): string[] {
    if (!existsSync(CAPTURE_DIR)) return [];
    return readdirSync(CAPTURE_DIR)
        // .preview.html files are written by the check itself.
        .filter((name) => /\.html?$/i.test(name) && !/\.preview\.html$/i.test(name))
        .sort();
}

/** `<capture>.settings.json`, see docs/capturing-st-output.md. */
export interface CaptureSettings {
    /** Preset file, relative to examples/private/. */
    preset: string;
    /** Chat file, relative to examples/private/. */
    chat: string;
    /** Message index in the chat, the `#` number SillyTavern shows. */
    messageIndex: number;
    /** `Dark Lite`, or a theme file relative to examples/private/. Default `Dark Lite`. */
    theme?: string;
    /** SillyTavern's `Chat Width` in percent. Default 50. */
    chatWidth?: number;
    /** `Ext. Media` was allowed for the chat. Default false. */
    allowExternalMedia?: boolean;
    global?: Record<string, string>;
    local?: Record<string, string>;
}

export interface ResolvedSettings extends CaptureSettings {
    presetFile: string;
    chatFile: string;
    themeData: StTheme;
}

export function settingsFileFor(captureFile: string): string {
    return captureFile.replace(/\.html?$/i, '.settings.json');
}

/** Reads and checks a capture's settings file. Returns the problem as text when it can't be used. */
export function readCaptureSettings(captureFile: string): ResolvedSettings | string {
    const file = settingsFileFor(captureFile);
    if (!existsSync(file)) return `No settings file. Add ${basename(file)}.`;
    let settings: CaptureSettings;
    try {
        settings = JSON.parse(readFileSync(file, 'utf8')) as CaptureSettings;
    } catch (error) {
        return `${basename(file)} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`;
    }
    if (typeof settings.preset !== 'string' || typeof settings.chat !== 'string') {
        return `${basename(file)} needs "preset" and "chat" file names.`;
    }
    if (!Number.isInteger(settings.messageIndex) || settings.messageIndex < 0) {
        return `${basename(file)} needs "messageIndex", a whole number.`;
    }
    const presetFile = resolve(PRIVATE_DIR, settings.preset);
    const chatFile = resolve(PRIVATE_DIR, settings.chat);
    if (!existsSync(presetFile)) return `The preset ${settings.preset} is not in examples/private.`;
    if (!existsSync(chatFile)) return `The chat ${settings.chat} is not in examples/private.`;
    let themeData = DARK_LITE;
    if (settings.theme && settings.theme !== 'Dark Lite') {
        const themeFile = resolve(PRIVATE_DIR, settings.theme);
        if (!existsSync(themeFile)) return `The theme ${settings.theme} is not in examples/private.`;
        themeData = parseThemeFile(readFileSync(themeFile, 'utf8'));
    }
    if (settings.chatWidth !== undefined && !(settings.chatWidth > 0 && settings.chatWidth <= 100)) {
        return `${basename(file)}: "chatWidth" must be between 1 and 100.`;
    }
    return { ...settings, presetFile, chatFile, themeData };
}

/**
 * A full preview page for a capture, with its theme and chat width, as the app's frame shows
 * it. Open it in a browser window next to SillyTavern to compare the look.
 */
export function previewPage(html: string, message: ChatMessage, settings: ResolvedSettings, reasoningHtml = ''): string {
    const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
    const dom = new JSDOM(
        buildFrameDocument({
            stylesheets: [read('src/render/st-message.css'), read('src/render/frame.css')],
            baseHref: DEFAULT_BASE_URL,
        }),
    );
    const doc = dom.window.document;
    applyThemeToDocument(doc, applyTheme({ ...settings.themeData, chat_width: settings.chatWidth ?? 50 }));
    renderMessage(doc, {
        index: message.index,
        name: message.name,
        isUser: message.isUser,
        isSystem: message.isSystem,
        swipeId: message.swipeId,
        swipeCount: message.swipes.length,
        isLast: true,
        html,
        ...(reasoningHtml ? { reasoningHtml, reasoningDurationMs: st.reasoningForDisplay(message).durationMs } : {}),
    });
    return dom.serialize();
}

export interface LoadedCapture {
    file: string;
    /** Why the capture can't be compared, e.g. it holds no HTML. */
    problem?: string;
    /** Inner HTML of the captured `.mes_text`. */
    html?: string;
    /** Inner HTML of the captured `.mes_reasoning`, when the capture has reasoning. */
    reasoningHtml?: string;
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
    // SillyTavern keeps an empty .mes_reasoning in every message, so only one with content counts.
    const reasoning = body.querySelector('.mes_reasoning_details[data-has-content="true"] .mes_reasoning');
    return {
        file,
        html: mesText ? mesText.innerHTML : body.innerHTML,
        ...(reasoning ? { reasoningHtml: reasoning.innerHTML } : {}),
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
    /** The formatted reasoning, or '' when the message has none. */
    reasoningHtml: string;
    unknownMacros: string[];
    unsetGlobalVariables: string[];
}

/**
 * Global values for a capture: what the preset's prompts set with `{{setglobalvar}}`, an
 * enabled prompt first, then the settings file's `global` on top. SillyTavern keeps globals in
 * its own settings, so the capture can't carry them.
 */
function captureGlobals(preset: ReturnType<typeof st.parsePreset>, settings: CaptureSettings): Record<string, string> {
    const global: Record<string, string> = {};
    const suggested = st.scanPresetVariables(preset.raw).filter((v) => v.scope === 'global');
    for (const v of [...suggested.filter((s) => s.enabled), ...suggested.filter((s) => !s.enabled)]) {
        if (!(v.name in global)) global[v.name] = v.value;
    }
    return { ...global, ...settings.global };
}

/** Renders the capture's message the way the app's Display target does. */
/** With `inspect`, the run tracks sources and the HTML is the inspect render. */
export function renderForCapture(settings: ResolvedSettings, seed: number | string = 0, inspect = false): RenderedCapture {
    const { presetFile, chatFile, messageIndex } = settings;
    const preset = st.parsePreset(readFileSync(presetFile, 'utf8'));
    const chat = st.parseChat(readFileSync(chatFile, 'utf8'));
    const message = chat.messages.find((m) => m.index === messageIndex);
    if (!message) throw new Error(`${basename(chatFile)} has no message ${messageIndex}.`);
    const context = {
        user: chat.userName,
        char: chat.charName,
        characterOverride: message.name,
        localVariables: { ...chat.variables, ...settings.local },
        globalVariables: captureGlobals(preset, settings),
    };
    const options = { target: 'display' as const, depth: message.depth, inputIsSaved: true, seed };
    const result = runPipeline(preset.scripts, message.displayText || message.text, context, {
        ...options,
        placement: st.displayPlacement(message),
        isFirstMessage: message.index === 0,
        trackSources: inspect,
    });
    const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost/' });
    const sanitizer = createSanitizer(dom.window as unknown as Window & typeof globalThis, {
        mediaAllowed: settings.allowExternalMedia ?? false,
        baseUrl: DEFAULT_BASE_URL,
    });
    const formatter = createFormatter(sanitizer);
    const html = formatter.afterRegex(
        result.output,
        {
            name: message.name,
            isUser: message.isUser,
            isSystem: message.isSystem,
        },
        inspect ? result.sourceMap : undefined,
    );
    // Reasoning: messageFormatting(reasoning, '', false, false, mesId, {}, true), reasoning.js:585.
    const reasoning = st.reasoningForDisplay(message);
    let reasoningHtml = '';
    if (reasoning.text) {
        const reasoningRun = runPipeline(
            preset.scripts,
            reasoning.text,
            { ...context, characterOverride: '' },
            { ...options, placement: Placement.REASONING, trackSources: inspect },
        );
        reasoningHtml = formatter.afterRegex(
            reasoningRun.output,
            { name: '', isUser: false, isSystem: false, isReasoning: true },
            inspect ? reasoningRun.sourceMap : undefined,
        );
    }
    return {
        presetFile,
        chatFile,
        message,
        html,
        reasoningHtml,
        unknownMacros: result.unknownMacros,
        unsetGlobalVariables: result.unsetGlobalVariables,
    };
}
