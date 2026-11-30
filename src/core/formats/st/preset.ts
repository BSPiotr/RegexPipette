// SillyTavern chat completion presets. Preset regex scripts live in
// extensions.regex_scripts (public/scripts/extensions/regex/engine.js:126 reads them
// through preset-manager.js:853 readPresetExtensionField with path 'regex_scripts').

import type { RegexScript } from '../../model.ts';
import type { SuggestedVariable } from '../adapter.ts';
import { detectJsonStyle, parseJsonText, stringifyJson, type JsonStyle } from '../json-text.ts';
import { scanVariableSetters } from '../../pipeline/macros/scan.ts';
import { applyScriptEdits, isRegexScriptObject } from './regex-file.ts';

export interface StPrompt {
    identifier?: string;
    name?: string;
    content?: string;
    enabled?: boolean;
    [key: string]: unknown;
}

export interface StPresetFile {
    kind: 'preset';
    /** The parsed preset, untouched. */
    raw: Record<string, unknown>;
    scripts: RegexScript[];
    style: JsonStyle;
}

export function isPresetObject(value: unknown): value is Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const v = value as Record<string, unknown>;
    return (
        Array.isArray(v.prompts) ||
        Array.isArray(v.prompt_order) ||
        (!!v.extensions && typeof v.extensions === 'object')
    );
}

export function parsePreset(text: string): StPresetFile {
    const raw = parseJsonText(text);
    if (!isPresetObject(raw)) throw new Error('The file is not a SillyTavern preset.');
    const extensions = raw.extensions as Record<string, unknown> | undefined;
    const list = extensions?.regex_scripts;
    const scripts = Array.isArray(list) ? (list.filter(isRegexScriptObject) as RegexScript[]) : [];
    return { kind: 'preset', raw, scripts, style: detectJsonStyle(text) };
}

/**
 * Writes the preset with extensions.regex_scripts replaced and every other field kept.
 * Each script in `scripts` that has an original with the same id keeps that original's
 * key order and unchanged values.
 */
export function serializePreset(
    preset: StPresetFile,
    scripts: RegexScript[] = preset.scripts,
    style: JsonStyle = preset.style,
): string {
    const originalList = ((preset.raw.extensions as Record<string, unknown> | undefined)?.regex_scripts ??
        []) as Record<string, unknown>[];
    const byId = new Map(originalList.filter((s) => typeof s?.id === 'string').map((s) => [s.id as string, s]));
    const nextScripts = scripts.map((script) => {
        const original = typeof script.id === 'string' ? byId.get(script.id) : undefined;
        return original ? applyScriptEdits(original, script) : script;
    });

    const out: Record<string, unknown> = {};
    let wroteExtensions = false;
    for (const key of Object.keys(preset.raw)) {
        if (key === 'extensions') {
            out.extensions = withRegexScripts(preset.raw.extensions, nextScripts);
            wroteExtensions = true;
        } else {
            out[key] = preset.raw[key];
        }
    }
    if (!wroteExtensions && nextScripts.length > 0) out.extensions = { regex_scripts: nextScripts };
    return stringifyJson(out, style);
}

function withRegexScripts(extensions: unknown, scripts: unknown[]): Record<string, unknown> {
    const source = extensions && typeof extensions === 'object' ? (extensions as Record<string, unknown>) : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) out[key] = key === 'regex_scripts' ? scripts : source[key];
    if (!('regex_scripts' in out)) out.regex_scripts = scripts;
    return out;
}

/**
 * Whether each prompt is turned on. SillyTavern reads this from the prompt_order entry
 * (PromptManager.js:1198, :1523). Presets store the default order under character_id 100001.
 */
function getPromptEnabledMap(raw: Record<string, unknown>): Map<string, boolean> | null {
    const order = raw.prompt_order;
    if (!Array.isArray(order) || order.length === 0) return null;
    const entry = order.find((o) => (o as { character_id?: unknown })?.character_id === 100001) ?? order[0];
    const list = (entry as { order?: unknown })?.order;
    if (!Array.isArray(list)) return null;
    const map = new Map<string, boolean>();
    for (const item of list) {
        const { identifier, enabled } = item as { identifier?: unknown; enabled?: unknown };
        if (typeof identifier === 'string') map.set(identifier, enabled === true);
    }
    return map;
}

/** Collects every {{setvar}} and {{setglobalvar}} in the preset's prompts. */
export function scanPresetVariables(raw: Record<string, unknown>): SuggestedVariable[] {
    const prompts = Array.isArray(raw.prompts) ? (raw.prompts as StPrompt[]) : [];
    const enabledMap = getPromptEnabledMap(raw);
    const out: SuggestedVariable[] = [];
    for (const prompt of prompts) {
        if (!prompt || typeof prompt.content !== 'string' || !prompt.content.includes('{{')) continue;
        const id = prompt.identifier ?? '';
        const enabled = enabledMap ? (enabledMap.get(id) ?? false) : prompt.enabled !== false;
        for (const setter of scanVariableSetters(prompt.content)) {
            out.push({
                scope: setter.scope,
                name: setter.name,
                value: setter.value,
                source: prompt.name ?? id,
                enabled,
            });
        }
    }
    return out;
}
