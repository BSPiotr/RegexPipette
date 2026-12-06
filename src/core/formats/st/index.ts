// SillyTavern format adapter.

import type { FileKind, FormatAdapter, LoadedFile } from '../adapter.ts';
import { parseJsonText } from '../json-text.ts';
import { isChatText, parseChat } from './chat.ts';
import { isPresetObject, parsePreset, scanPresetVariables } from './preset.ts';
import { isRegexScriptObject, parseRegexFile } from './regex-file.ts';

export * from './chat.ts';
export * from './export.ts';
export * from './preset.ts';
export * from './regex-file.ts';

export function detectSillyTavernFile(text: string): FileKind | null {
    if (isChatText(text)) return 'chat';
    let data: unknown;
    try {
        data = parseJsonText(text);
    } catch {
        return null;
    }
    if (Array.isArray(data)) return data.length > 0 && data.every(isRegexScriptObject) ? 'regex-array' : null;
    if (isRegexScriptObject(data)) return 'regex';
    if (isPresetObject(data)) return 'preset';
    return null;
}

export const sillyTavernAdapter: FormatAdapter = {
    frontend: 'sillytavern',
    detect: detectSillyTavernFile,
    load(text): LoadedFile {
        const kind = detectSillyTavernFile(text);
        switch (kind) {
            case 'chat': {
                const chat = parseChat(text);
                return {
                    kind: 'chat',
                    frontend: 'sillytavern',
                    messages: chat.messages,
                    userName: chat.userName,
                    charName: chat.charName,
                    variables: chat.variables,
                };
            }
            case 'preset': {
                const preset = parsePreset(text);
                return {
                    kind: 'preset',
                    frontend: 'sillytavern',
                    scripts: preset.scripts,
                    suggestedVariables: scanPresetVariables(preset.raw),
                    notes: [],
                };
            }
            case 'regex':
            case 'regex-array': {
                const file = parseRegexFile(text);
                return { kind: file.kind, frontend: 'sillytavern', scripts: file.scripts, suggestedVariables: [], notes: [] };
            }
            default:
                throw new Error('This is not a SillyTavern preset, regex file, or chat.');
        }
    },
};
