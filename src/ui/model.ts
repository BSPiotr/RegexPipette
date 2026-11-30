// App state: what the session stores, and what the screen derives from it.

import {
    Placement,
    scanSuiteVariables,
    st,
    type ChatMessage,
    type FileKind,
    type PipelineContext,
    type RegexScript,
    type ScannedVariable,
    type SuggestedVariable,
    type Target,
    type Variables,
} from '../core/index.ts';
import { parseThemeFile, type StTheme, type WidthPreset } from '../render/index.ts';

export type PasteRole = 'ai' | 'user';

export interface Session {
    version: 1;
    scriptsFile: { fileName: string; text: string } | null;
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
    userName: string | null;
    charName: string | null;
    /** Chat variables edited in this session. null uses the chat file's. */
    chatVariables: Record<string, string> | null;
    globalVariables: Record<string, string>;
    seed: string;
    target: Target;
    view: 'raw' | 'modified';
    split: boolean;
    width: WidthPreset;
    theme: StTheme | null;
    allowExternalMedia: boolean;
    showSkipped: boolean;
    /** Presets whose `allow` notice was closed. */
    dismissedNotices: string[];
}

export function newSeed(): string {
    return Math.random().toString(36).slice(2, 8);
}

export const EMPTY_SESSION: Session = {
    version: 1,
    scriptsFile: null,
    chatFile: null,
    pasted: null,
    source: 'chat',
    messageIndex: null,
    swipes: {},
    inputIsSaved: true,
    depthOverride: null,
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
    showSkipped: false,
    dismissedNotices: [],
};

export type DroppedFile =
    | { kind: Exclude<FileKind, 'chat'>; fileName: string; text: string }
    | { kind: 'chat'; fileName: string; text: string }
    | { kind: 'theme'; fileName: string; theme: StTheme };

/** Detects a file's type from its contents. Throws with a message for the user. */
export function detectFile(fileName: string, text: string): DroppedFile {
    const kind = st.sillyTavernAdapter.detect(text, fileName);
    if (kind === 'chat') return { kind, fileName, text };
    if (kind) return { kind, fileName, text };
    try {
        return { kind: 'theme', fileName, theme: parseThemeFile(text) };
    } catch {
        throw new Error(`${fileName} is not a SillyTavern preset, regex file, chat, or theme.`);
    }
}

export interface LoadedScripts {
    name: string;
    kind: 'preset' | 'regex' | 'regex-array';
    scripts: RegexScript[];
    suggested: SuggestedVariable[];
    scanned: ScannedVariable[];
}

export function loadScripts(file: Session['scriptsFile']): LoadedScripts | null {
    if (!file) return null;
    const loaded = st.sillyTavernAdapter.load(file.text, file.fileName);
    if (loaded.kind === 'chat') return null;
    return {
        name: file.fileName.replace(/\.json$/i, ''),
        kind: loaded.kind,
        scripts: loaded.scripts,
        suggested: loaded.suggestedVariables,
        scanned: scanSuiteVariables(loaded.scripts),
    };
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

export interface RunInput {
    input: string;
    context: PipelineContext;
    target: Target;
    placement: number;
    depth: number | null;
    inputIsSaved: boolean;
    isFirstMessage: boolean;
    seed: string;
}

export function variableText(value: unknown): string {
    return typeof value === 'string' ? value : value === undefined || value === null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
}

/** Everything one pipeline run needs, from the session and the selected message. */
export function buildRunInput(session: Session, chat: LoadedChat | null, message: ChatMessage): RunInput {
    const swipe = session.swipes[message.index] ?? message.swipeId;
    const swipeText = message.swipes[swipe] ?? message.text;
    const isActiveSwipe = swipe === message.swipeId;
    const { target } = session;
    // Display shows extra.display_text when it is set (script.js:2532).
    const input = target === 'display' && isActiveSwipe && message.displayText ? message.displayText : swipeText;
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
        depth: session.depthOverride ?? message.depth,
        inputIsSaved: session.inputIsSaved,
        isFirstMessage: session.source === 'chat' && message.index === 0 && !message.isUser && !message.isSystem,
        seed: session.seed,
    };
}
