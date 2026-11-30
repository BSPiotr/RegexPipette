// Format adapters turn frontend files into the neutral model and back.
// The pipeline only sees src/core/model.ts types, so a new frontend needs a new adapter only.

import type { ChatMessage, RegexScript, Variables } from '../model.ts';

export type FileKind = 'preset' | 'regex' | 'regex-array' | 'chat';

export interface SuggestedVariable {
    scope: 'local' | 'global';
    name: string;
    value: string;
    /** Name of the prompt that sets it. */
    source: string;
    /** Whether that prompt is turned on. */
    enabled: boolean;
}

export interface LoadedScripts {
    kind: 'preset' | 'regex' | 'regex-array';
    scripts: RegexScript[];
    /** Variables that the file's prompts set, for use as suggested values. */
    suggestedVariables: SuggestedVariable[];
}

export interface LoadedChat {
    kind: 'chat';
    messages: ChatMessage[];
    userName: string;
    charName: string;
    variables: Variables;
}

export type LoadedFile = LoadedScripts | LoadedChat;

export interface FormatAdapter {
    /** Short id, e.g. 'sillytavern'. */
    id: string;
    /** Returns the file kind, or null when this adapter can't read the file. */
    detect(text: string, fileName?: string): FileKind | null;
    load(text: string, fileName?: string): LoadedFile;
}
