// SillyTavern .jsonl chats. Line 1 is a header with user_name, character_name, and
// chat_metadata. Each later line is one message. SillyTavern writes each line with
// JSON.stringify and no indent.

import { Placement, type ChatMessage, type Variables } from '../../model.ts';

export interface StChatFile {
    kind: 'chat';
    header: Record<string, unknown> | null;
    /** Parsed message objects, untouched. */
    rawMessages: Record<string, unknown>[];
    messages: ChatMessage[];
    /** {{user}}: the name on the last user message, then the header's user_name. */
    userName: string;
    /** {{char}}: the name on the last character message, then the header's character_name. */
    charName: string;
    /** chat_metadata.variables */
    variables: Variables;
    eol: '\n' | '\r\n';
    trailingNewline: boolean;
    /** The file starts with a byte order mark, as some editors save it. */
    bom: boolean;
}

function isHeader(value: Record<string, unknown>): boolean {
    return 'chat_metadata' in value || ('user_name' in value && 'character_name' in value && !('mes' in value));
}

function str(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

export function isChatText(text: string): boolean {
    const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    const firstLine = body.split(/\r?\n/, 1)[0] ?? '';
    try {
        const value = JSON.parse(firstLine) as unknown;
        if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
        const v = value as Record<string, unknown>;
        return isHeader(v) || ('mes' in v && 'name' in v);
    } catch {
        return false;
    }
}

export function parseChat(file: string): StChatFile {
    const bom = file.charCodeAt(0) === 0xfeff;
    const text = bom ? file.slice(1) : file;
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const trailingNewline = text.endsWith('\n');
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
    const objects = lines.map((line, i) => {
        try {
            return JSON.parse(line) as Record<string, unknown>;
        } catch (error) {
            throw new Error(
                `Line ${i + 1} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
                {
                    cause: error,
                },
            );
        }
    });

    const header = objects[0] && isHeader(objects[0]) ? objects[0] : null;
    const rawMessages = header ? objects.slice(1) : objects;

    // Depth counts non-system messages only, last one at 0 (script.js:1851-1853, :4524-4531).
    const usable = rawMessages.filter((m) => !m.is_system).length;
    let seen = 0;
    const messages: ChatMessage[] = rawMessages.map((m, index) => {
        const extra = (m.extra ?? {}) as Record<string, unknown>;
        const swipes = Array.isArray(m.swipes) ? m.swipes.map(str) : [str(m.mes)];
        const swipeInfo = Array.isArray(m.swipe_info) ? (m.swipe_info as Record<string, unknown>[]) : [];
        const swipeExtra = (i: number) => (swipeInfo[i]?.extra ?? {}) as Record<string, unknown>;
        const swipeReasoning = swipes.map((_, i) => str(swipeExtra(i).reasoning));
        const swipeId = typeof m.swipe_id === 'number' ? m.swipe_id : 0;
        const duration = (value: unknown) => (typeof value === 'number' && value > 0 ? value : null);
        // The active swipe's reasoning lives in extra; the others in swipe_info (reasoning.js:1534-1553).
        const swipeReasoningDuration = swipes.map((_, i) =>
            i === swipeId ? duration(extra.reasoning_duration) : duration(swipeExtra(i).reasoning_duration),
        );
        const isSystem = !!m.is_system;
        let depth: number | null = null;
        if (!isSystem) {
            depth = usable - seen - 1;
            seen++;
        }
        return {
            index,
            name: str(m.name),
            isUser: !!m.is_user,
            isSystem,
            isNarrator: extra.type === 'narrator',
            text: str(m.mes),
            displayText: str(extra.display_text),
            swipes,
            swipeId,
            reasoning: str(extra.reasoning),
            swipeReasoning,
            reasoningDisplayText: str(extra.reasoning_display_text),
            swipeReasoningDuration,
            depth,
        };
    });

    const lastUser = [...messages].reverse().find((m) => m.isUser && !m.isSystem && m.name);
    const lastChar = [...messages].reverse().find((m) => !m.isUser && !m.isSystem && !m.isNarrator && m.name);
    const metadata = (header?.chat_metadata ?? {}) as Record<string, unknown>;
    const variables = (
        metadata.variables && typeof metadata.variables === 'object' ? metadata.variables : {}
    ) as Variables;

    return {
        kind: 'chat',
        header,
        rawMessages,
        messages,
        userName: lastUser?.name || str(header?.user_name),
        charName: lastChar?.name || str(header?.character_name),
        variables,
        eol,
        trailingNewline,
        bom,
    };
}

/** The placement SillyTavern uses to display a message, script.js:1836-1851 (reasoning aside). */
export function displayPlacement(message: Pick<ChatMessage, 'isUser' | 'isNarrator'>): number {
    if (message.isUser) return Placement.USER_INPUT;
    if (message.isNarrator) return Placement.SLASH_COMMAND;
    return Placement.AI_OUTPUT;
}

/**
 * The reasoning SillyTavern shows above a message, before the regex scripts: the active
 * swipe's `reasoning_display_text` or reasoning, trimmed because `trim_spaces` is on by default
 * (ReasoningHandler.updateDom, public/scripts/reasoning.js:577-585; power-user.js:209).
 * Empty when the swipe has no reasoning.
 */
export function reasoningForDisplay(
    message: Pick<ChatMessage, 'swipeId' | 'reasoning' | 'reasoningDisplayText' | 'swipeReasoning' | 'swipeReasoningDuration'>,
    swipe = message.swipeId,
): { text: string; durationMs: number | null } {
    const active = swipe === message.swipeId;
    const raw = active ? message.reasoningDisplayText || message.reasoning : (message.swipeReasoning[swipe] ?? '');
    return { text: raw.trim(), durationMs: message.swipeReasoningDuration[swipe] ?? null };
}

/** The placement SillyTavern uses when it builds the prompt, script.js:4528-4531. */
export function promptPlacement(message: Pick<ChatMessage, 'isUser'>): number {
    return message.isUser ? Placement.USER_INPUT : Placement.AI_OUTPUT;
}

export function serializeChat(chat: StChatFile): string {
    const lines = [...(chat.header ? [chat.header] : []), ...chat.rawMessages].map((o) => JSON.stringify(o));
    return (chat.bom ? String.fromCharCode(0xfeff) : '') + lines.join(chat.eol) + (chat.trailingNewline ? chat.eol : '');
}
