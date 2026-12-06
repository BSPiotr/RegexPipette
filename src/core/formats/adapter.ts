// Format adapters turn frontend files into the neutral model and back.
// The pipeline only sees src/core/model.ts types, so a new frontend needs a new adapter only.
// docs/frontends.md describes how to add one.

import type { FrontendId } from '../frontends.ts';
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

/**
 * A difference between the file's frontend and SillyTavern that changes what a script does.
 * The preview runs the converted script, so the note tells the user where it can differ.
 */
export interface ConversionNote {
    /** Position of the script in `scripts`, or null for the whole file. */
    script: number | null;
    /** One sentence for the user, written to docs/readme-style-guide.md. */
    message: string;
}

export interface LoadedScripts {
    kind: 'preset' | 'regex' | 'regex-array';
    /** The frontend that wrote the file. */
    frontend: FrontendId;
    /** Scripts with SillyTavern's fields. */
    scripts: RegexScript[];
    /** Variables that the file's prompts set, for use as suggested values. */
    suggestedVariables: SuggestedVariable[];
    /** Empty for SillyTavern files. */
    notes: ConversionNote[];
}

export interface LoadedChat {
    kind: 'chat';
    frontend: FrontendId;
    messages: ChatMessage[];
    userName: string;
    charName: string;
    variables: Variables;
}

export type LoadedFile = LoadedScripts | LoadedChat;

export interface FormatAdapter {
    /** The frontend whose files this adapter reads. */
    frontend: FrontendId;
    /** Returns the file kind, or null when this adapter can't read the file. */
    detect(text: string, fileName?: string): FileKind | null;
    load(text: string, fileName?: string): LoadedFile;
}
