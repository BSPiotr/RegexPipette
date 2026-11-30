// Frontend-neutral data model used by the pipeline. Format adapters in src/core/formats/
// convert files to and from these types. Field names follow SillyTavern's RegexScriptData,
// since SillyTavern is the only supported frontend.

export const Placement = {
    /** Deprecated in SillyTavern. Migrated away on load. */
    MD_DISPLAY: 0,
    USER_INPUT: 1,
    AI_OUTPUT: 2,
    SLASH_COMMAND: 3,
    WORLD_INFO: 5,
    REASONING: 6,
} as const;
export type PlacementValue = (typeof Placement)[keyof typeof Placement];

export const SubstituteRegex = {
    NONE: 0,
    RAW: 1,
    ESCAPED: 2,
} as const;

export interface RegexScript {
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
    substituteRegex: number | boolean;
    minDepth: number | null;
    maxDepth: number | null;
    description?: string;
    [key: string]: unknown;
}

export type Target = 'saved' | 'display' | 'prompt';

export interface ChatMessage {
    /** Position in the chat file, 0-based, header excluded. */
    index: number;
    name: string;
    isUser: boolean;
    isSystem: boolean;
    /** extra.type === 'narrator' */
    isNarrator: boolean;
    text: string;
    /**
     * `extra.display_text`, or ''. SillyTavern shows this in place of `mes` when it is set
     * (script.js:2532), for example after a translation.
     */
    displayText: string;
    swipes: string[];
    swipeId: number;
    /** Reasoning for the active swipe, or '' */
    reasoning: string;
    /** Reasoning for each swipe, from swipe_info[i].extra.reasoning */
    swipeReasoning: string[];
    /** `extra.reasoning_display_text`, shown in place of the reasoning when set, or '' */
    reasoningDisplayText: string;
    /** `extra.reasoning_duration` in ms for each swipe, or null */
    swipeReasoningDuration: (number | null)[];
    /**
     * Depth counted the way SillyTavern counts it: system messages are left out,
     * and the last non-system message is depth 0. null for system messages.
     */
    depth: number | null;
}

export type Variables = Record<string, string | number | boolean | null | object>;
