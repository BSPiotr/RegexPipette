// Picks the adapter for a file. Adapters for other frontends go first: a Lumiverse Loom
// preset or a Tavo entry also passes SillyTavern's looser checks, but the reverse can't happen.

import type { FrontendId } from '../frontends.ts';
import type { FileKind, FormatAdapter, LoadedFile } from './adapter.ts';
import { lumiverseAdapter } from './lumiverse/index.ts';
import { sillyTavernAdapter } from './st/index.ts';
import { tavoAdapter } from './tavo/index.ts';

export const ADAPTERS: readonly FormatAdapter[] = [lumiverseAdapter, tavoAdapter, sillyTavernAdapter];

export interface DetectedFormat {
    frontend: FrontendId;
    kind: FileKind;
}

/** The frontend and kind of a file, or null when no adapter reads it. */
export function detectFormat(text: string, fileName?: string): DetectedFormat | null {
    for (const adapter of ADAPTERS) {
        const kind = adapter.detect(text, fileName);
        if (kind) return { frontend: adapter.frontend, kind };
    }
    return null;
}

/** Loads a file with the first adapter that reads it. Throws with a message for the user. */
export function loadFormat(text: string, fileName?: string): LoadedFile {
    for (const adapter of ADAPTERS) {
        if (adapter.detect(text, fileName)) return adapter.load(text, fileName);
    }
    throw new Error('This is not a preset, regex file, or chat that Regex Pipette reads.');
}
