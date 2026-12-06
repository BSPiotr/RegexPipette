// App state: what the session stores, and what the screen derives from it.

import {
    detectFormat,
    loadFormat,
    Placement,
    scanSuiteVariables,
    st,
    type ChatMessage,
    type ConversionNote,
    type FileKind,
    type FrontendId,
    type PipelineContext,
    type RegexScript,
    type ScannedVariable,
    type SuggestedVariable,
    type Target,
    type Variables,
} from '../core/index.ts';
import { parseThemeFile, type StTheme, type WidthPreset } from '../render/index.ts';
import { entriesFromScripts, sortBySource, type Entry, type Source } from './suite.ts';
import type { CleanState } from './unsaved.ts';

export type PasteRole = 'ai' | 'user';

/** A preset or regex file, and the source its scripts belong to. */
export interface ScriptsFile {
    id: string;
    fileName: string;
    text: string;
    source: Source;
}

export type StatusFilter = 'matched' | 'no-matches' | 'skipped' | 'errors' | 'off';

export type EditorTab = 'settings' | 'knobs' | 'matches' | 'input';

export type LeftTab = 'messages' | 'variables' | 'library';

/** A saved version of a message's text, to test how the suite handles a delimiter the model got wrong. */
export interface MessageVariant {
    name: string;
    text: string;
}

export interface Session {
    version: 2;
    /** Loaded preset and regex files, in the order they were opened. At most one preset. */
    files: ScriptsFile[];
    /** The suite as edited in the app. null uses the files' scripts as loaded. */
    entries: Entry[] | null;
    chatFile: { fileName: string; text: string } | null;
    pasted: { text: string; role: PasteRole; depth: number } | null;
    source: 'chat' | 'paste';
    /** Selected message index. null selects the last message. */
    messageIndex: number | null;
    /** Selected swipe per message index, when it differs from the saved one. */
    swipes: Record<number, number>;
    inputIsSaved: boolean;
    /** Depth used for Display and Prompt in place of the message's own. */
    depthOverride: number | null;
    /** `Prompt` depth: `next` adds 1 to the chat depth, as the next request does. */
    promptDepth: 'next' | 'chat';
    userName: string | null;
    charName: string | null;
    /** Chat variables edited in this session. null uses the chat file's. */
    chatVariables: Record<string, string> | null;
    globalVariables: Record<string, string>;
    seed: string;
    target: Target;
    /** `steps` is the step view: each script that changed the text, one at a time. */
    view: 'raw' | 'modified' | 'steps';
    split: boolean;
    width: WidthPreset;
    theme: StTheme | null;
    allowExternalMedia: boolean;
    /** Presets whose `allow` notice was closed. */
    dismissedNotices: string[];
    groupByPrefix: boolean;
    /** Keys of collapsed groups, from groups.ts. */
    collapsedGroups: string[];
    search: string;
    searchPatterns: boolean;
    statusFilters: StatusFilter[];
    /** The script open in the editor. */
    selectedUid: string | null;
    editorTab: EditorTab;
    /** The suite as of the last open or export. null uses the loaded files. */
    clean: CleanState | null;
    leftTab: LeftTab;
    librarySearch: string;
    libraryTag: string | null;
    /** The library entry shown in the Library tab. */
    libraryEntryId: string | null;
    /**
     * Edited message text for this session, by messageKey. The loaded chat file stays as it is.
     * An edit replaces the message's text in every target.
     */
    edits: Record<string, string>;
    /** Saved variants of each message, by messageKey. */
    variants: Record<string, MessageVariant[]>;
    /** `Run edit scripts`: an edited message first goes through the scripts marked `Run On Edit`. */
    runEditScripts: boolean;
    /** The `Variants` panel is open. */
    variantsOpen: boolean;
}

export function newSeed(): string {
    return Math.random().toString(36).slice(2, 8);
}

export const EMPTY_SESSION: Session = {
    version: 2,
    files: [],
    entries: null,
    chatFile: null,
    pasted: null,
    source: 'chat',
    messageIndex: null,
    swipes: {},
    inputIsSaved: true,
    depthOverride: null,
    promptDepth: 'next',
    userName: null,
    charName: null,
    chatVariables: null,
    globalVariables: {},
    seed: 'pipette',
    target: 'display',
    view: 'modified',
    split: false,
    width: 'desktop',
    theme: null,
    allowExternalMedia: false,
    dismissedNotices: [],
    groupByPrefix: true,
    collapsedGroups: [],
    search: '',
    searchPatterns: false,
    statusFilters: [],
    selectedUid: null,
    editorTab: 'settings',
    clean: null,
    leftTab: 'messages',
    librarySearch: '',
    libraryTag: null,
    libraryEntryId: null,
    edits: {},
    variants: {},
    runEditScripts: false,
    variantsOpen: false,
};

/** Reads a saved session, including one saved by phase 2 with a single scripts file. */
export function restoreSession(saved: unknown): Session | null {
    const value = saved as
        | (Partial<Session> & { version?: number; scriptsFile?: { fileName: string; text: string } | null; showSkipped?: boolean })
        | undefined;
    if (!value || typeof value !== 'object') return null;
    if (value.version === 2) return { ...EMPTY_SESSION, ...value } as Session;
    if (value.version === 1) {
        const { scriptsFile, showSkipped: _showSkipped, ...rest } = value;
        const files: ScriptsFile[] = [];
        if (scriptsFile) {
            const kind = detectFormat(scriptsFile.text, scriptsFile.fileName)?.kind;
            files.push({ id: 'f1', ...scriptsFile, source: kind === 'preset' ? 'preset' : 'global' });
        }
        return { ...EMPTY_SESSION, ...rest, version: 2, files, entries: null } as Session;
    }
    return null;
}

export type DroppedFile =
    | { kind: Exclude<FileKind, 'chat'>; fileName: string; text: string }
    | { kind: 'chat'; fileName: string; text: string }
    | { kind: 'theme'; fileName: string; theme: StTheme };

/** Detects a file's type from its contents. Throws with a message for the user. */
export function detectFile(fileName: string, text: string): DroppedFile {
    const kind = detectFormat(text, fileName)?.kind;
    if (kind === 'chat') return { kind, fileName, text };
    if (kind) return { kind, fileName, text };
    try {
        return { kind: 'theme', fileName, theme: parseThemeFile(text) };
    } catch {
        throw new Error(
            `${fileName} is not a preset, regex file, chat, or theme that Regex Pipette reads. It reads SillyTavern files, Lumiverse presets and regex files, and Tavo regex files.`,
        );
    }
}

export interface LoadedFile {
    file: ScriptsFile;
    name: string;
    kind: 'preset' | 'regex' | 'regex-array';
    /** The frontend that wrote the file. Exports keep the file's text only for SillyTavern files. */
    frontend: FrontendId;
    scripts: RegexScript[];
    suggested: SuggestedVariable[];
    /** Differences from SillyTavern found while converting the file's scripts. */
    notes: ConversionNote[];
}

const parsedFiles = new WeakMap<ScriptsFile, LoadedFile>();

export function loadScriptsFile(file: ScriptsFile): LoadedFile {
    const cached = parsedFiles.get(file);
    if (cached) return cached;
    const loaded = loadFormat(file.text, file.fileName);
    if (loaded.kind === 'chat') throw new Error(`${file.fileName} is a chat, not a preset or regex file.`);
    const value: LoadedFile = {
        file,
        name: file.fileName.replace(/\.json$/i, ''),
        kind: loaded.kind,
        frontend: loaded.frontend,
        scripts: loaded.scripts,
        suggested: loaded.suggestedVariables,
        notes: loaded.notes,
    };
    parsedFiles.set(file, value);
    return value;
}

export interface LoadedScripts {
    files: LoadedFile[];
    /** File names without `.json`, joined. */
    name: string;
    /** The scripts as loaded, in source order. */
    baseline: Entry[];
    suggested: SuggestedVariable[];
}

export function loadScripts(files: ScriptsFile[]): LoadedScripts | null {
    if (files.length === 0) return null;
    const loaded = files.map(loadScriptsFile);
    return {
        files: loaded,
        name: loaded.map((f) => f.name).join(', '),
        baseline: sortBySource(loaded.flatMap((f) => entriesFromScripts(f.file.id, f.file.source, f.scripts))),
        suggested: loaded.flatMap((f) => f.suggested),
    };
}

export function scanVariables(entries: Entry[]): ScannedVariable[] {
    return scanSuiteVariables(entries.map((e) => e.script));
}

export interface LoadedChat {
    messages: ChatMessage[];
    userName: string;
    charName: string;
    variables: Variables;
}

export function loadChat(file: Session['chatFile']): LoadedChat | null {
    if (!file) return null;
    const chat = st.parseChat(file.text);
    return { messages: chat.messages, userName: chat.userName, charName: chat.charName, variables: chat.variables };
}

/** The message list the screen shows: the chat's messages, or the pasted text as one message. */
export function currentMessages(session: Session, chat: LoadedChat | null): ChatMessage[] {
    if (session.source === 'paste' && session.pasted) {
        const { text, role, depth } = session.pasted;
        const isUser = role === 'user';
        return [
            {
                index: 0,
                name: isUser ? session.userName || chat?.userName || 'User' : session.charName || chat?.charName || 'Character',
                isUser,
                isSystem: false,
                isNarrator: false,
                text,
                displayText: '',
                swipes: [text],
                swipeId: 0,
                reasoning: '',
                swipeReasoning: [''],
                reasoningDisplayText: '',
                swipeReasoningDuration: [null],
                depth,
            },
        ];
    }
    return chat?.messages ?? [];
}

/** The key of a message's edits and variants: the source, the message, and the swipe shown. */
export function messageKey(session: Session, message: ChatMessage): string {
    const swipe = session.swipes[message.index] ?? message.swipeId;
    return `${session.source}:${message.index}:${swipe}`;
}

/** Whether any swipe of the message has an edit. */
export function isEdited(session: Session, message: ChatMessage): boolean {
    const prefix = `${session.source}:${message.index}:`;
    return Object.keys(session.edits).some((k) => k.startsWith(prefix));
}

/** Edits and variants with keys from other sources than `source`, for when a new chat or pasted text replaces it. */
export function keepOtherSources(session: Session, source: Session['source']): Pick<Session, 'edits' | 'variants'> {
    const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([k]) => !k.startsWith(`${source}:`)));
    return { edits: keep(session.edits), variants: keep(session.variants) };
}

export interface RunInput {
    input: string;
    context: PipelineContext;
    target: Target;
    placement: number;
    depth: number | null;
    inputIsSaved: boolean;
    isFirstMessage: boolean;
    seed: string;
    /** Record which script wrote each part of the output, for the pipette. */
    trackSources?: boolean;
    /** The input is an edit, and `Run edit scripts` is on. */
    editPass?: boolean;
}

export function variableText(value: unknown): string {
    return typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** The depth a target uses: the typed depth, or the message's, plus 1 for `Next reply`. */
export function effectiveDepth(session: Session, message: ChatMessage): number | null {
    if (session.depthOverride !== null) return session.depthOverride;
    if (message.depth === null) return null;
    return session.target === 'prompt' && session.promptDepth === 'next' ? message.depth + 1 : message.depth;
}

/** The message's text from the file, as the target reads it. */
export function originalText(session: Session, message: ChatMessage): string {
    const swipe = session.swipes[message.index] ?? message.swipeId;
    const swipeText = message.swipes[swipe] ?? message.text;
    const isActiveSwipe = swipe === message.swipeId;
    // Display shows extra.display_text when it is set (script.js:2532).
    return session.target === 'display' && isActiveSwipe && message.displayText ? message.displayText : swipeText;
}

/**
 * Everything one pipeline run needs, from the session and the selected message. For the
 * `Variants` panel, `text` runs in place of the message's text as an edit does, and null runs
 * the text from the file.
 */
export function buildRunInput(session: Session, chat: LoadedChat | null, message: ChatMessage, text?: string | null): RunInput {
    const { target } = session;
    const edited = text === null ? undefined : (text ?? session.edits[messageKey(session, message)]);
    const input = edited ?? originalText(session, message);
    const placement =
        target === 'display'
            ? st.displayPlacement(message)
            : target === 'prompt'
              ? st.promptPlacement(message)
              : message.isUser
                ? Placement.USER_INPUT
                : Placement.AI_OUTPUT;
    const chatVariables = session.chatVariables ?? Object.fromEntries(Object.entries(chat?.variables ?? {}).map(([k, v]) => [k, variableText(v)]));
    const globals = Object.fromEntries(Object.entries(session.globalVariables).filter(([, v]) => v !== ''));
    return {
        input,
        context: {
            user: session.userName ?? chat?.userName ?? 'User',
            char: session.charName ?? chat?.charName ?? 'Character',
            characterOverride: message.name,
            localVariables: chatVariables,
            globalVariables: globals,
        },
        target,
        placement,
        depth: effectiveDepth(session, message),
        inputIsSaved: session.inputIsSaved,
        isFirstMessage: session.source === 'chat' && message.index === 0 && !message.isUser && !message.isSystem,
        seed: session.seed,
        ...(edited !== undefined && session.runEditScripts ? { editPass: true } : {}),
    };
}

/**
 * The run for the message's reasoning, or null when it has none. Display shows it above the
 * message (reasoning.js:585), and Saved runs it as SillyTavern does when a reply arrives.
 * Reasoning reaches the prompt only with `add_to_prompts` on, which is off by default.
 */
export function buildReasoningRunInput(
    session: Session,
    message: ChatMessage,
    run: RunInput,
): (RunInput & { durationMs: number | null }) | null {
    if (session.target === 'prompt') return null;
    const swipe = session.swipes[message.index] ?? message.swipeId;
    const reasoning = st.reasoningForDisplay(message, swipe);
    if (!reasoning.text) return null;
    // Edits change the message text only, so the reasoning has no edit pass.
    const { editPass: _editPass, ...rest } = run;
    return {
        ...rest,
        input: reasoning.text,
        context: { ...run.context, characterOverride: '' },
        placement: Placement.REASONING,
        isFirstMessage: false,
        durationMs: reasoning.durationMs,
    };
}
