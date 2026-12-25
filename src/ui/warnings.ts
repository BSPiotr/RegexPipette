// Warnings for one script, shown in the editor and as an icon on its row.
// Each check was confirmed against SillyTavern 1.20.1; see docs/st-reference.md, section 12.

import { findAnimations, findRegexProblem, hasGreedyLookbehind, hasSlowLookbehind, hasWholeMatchToken, missingGroups, scanMacroCount, scanUnknownMacros, scanVariableWrites, unreachableSelectors, type MissingGroup, type RegexScript, type ScalingResult } from '../core/index.ts';
import { DEFAULT_BASE_URL, hasExternalCssReference, isExternalUrl } from '../render/index.ts';

export type WarningId =
    | 'style-attributes'
    | 'external-media'
    | 'macro-not-substituted'
    | 'saved-text'
    | 'no-placement'
    | 'pattern-misread'
    | 'whole-match-token'
    | 'missing-group'
    | 'unknown-macro'
    | 'slow-lookbehind'
    | 'slow-growth'
    | 'greedy-lookbehind'
    | 'endless-animations'
    | 'unreachable-selector'
    | 'display-variable-write'
    | 'frontend-difference';

export interface ScriptWarning {
    id: WarningId;
    text: string;
    /** Lines shown under the text, such as the selectors a warning is about. */
    detail?: string[];
}

export interface WarningSettings {
    allowExternalMedia: boolean;
}

/** Display formatting runs on scripts that change the display or the saved text. */
function reachesDisplay(script: RegexScript): boolean {
    return !!script.markdownOnly || !script.promptOnly;
}

/**
 * encodeStyleTags (chats.js:584) hides only a bare `<style>` from DOMPurify, which then
 * removes the element. Any whitespace after `<style` counts, even with no attribute.
 */
export function hasStyleWithAttributes(text: string): boolean {
    return /<style\s[^>]*>/i.test(text);
}

const QUOTED = String.raw`\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))`;

/**
 * Whether the text references external media that SillyTavern blocks by default: media
 * attributes with an external URL (chats.js:2072-2185), and external references in `<style>`
 * blocks and `style` attributes (hasExternalCssReference, chats.js:660). Links are not media.
 */
export function loadsExternalMedia(text: string, baseUrl = DEFAULT_BASE_URL): boolean {
    for (const m of text.matchAll(new RegExp(String.raw`\s(?:src|srcset|poster|background|data)${QUOTED}`, 'gi'))) {
        const value = m[1] ?? m[2] ?? m[3] ?? '';
        const urls = value.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '');
        if (urls.some((url) => url && isExternalUrl(url, baseUrl))) return true;
    }
    for (const m of text.matchAll(new RegExp(String.raw`\sstyle${QUOTED}`, 'gi'))) {
        if (hasExternalCssReference(m[1] ?? m[2] ?? m[3] ?? '', baseUrl)) return true;
    }
    for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)(?:<\/style>|$)/gi)) {
        if (hasExternalCssReference(m[1] ?? '', baseUrl)) return true;
    }
    return false;
}

/** Placements whose output SillyTavern saves to the chat when the script has neither flag. */
const SAVED_PLACEMENTS = [1, 2, 3, 6];

const INSERTS: Record<MissingGroup['inserts'], string> = {
    position: "inserts the match's position",
    message: 'inserts the whole message',
    nothing: 'inserts nothing',
};

export function scriptWarnings(script: RegexScript, settings: WarningSettings): ScriptWarning[] {
    const out: ScriptWarning[] = [];
    const replace = typeof script.replaceString === 'string' ? script.replaceString : '';
    const placement = Array.isArray(script.placement) ? script.placement : [];

    if (reachesDisplay(script) && hasStyleWithAttributes(replace)) {
        out.push({ id: 'style-attributes', text: 'SillyTavern deletes <style> tags that have attributes.' });
    }
    if (!settings.allowExternalMedia && reachesDisplay(script) && loadsExternalMedia(replace)) {
        out.push({ id: 'external-media', text: 'This script loads external media, which SillyTavern blocks by default.' });
    }
    // engine.js:397-407: only 1 and 2 substitute. Any other value uses the pattern as written.
    const mode = Number(script.substituteRegex);
    if (mode !== 1 && mode !== 2 && scanMacroCount(script.findRegex) > 0) {
        out.push({ id: 'macro-not-substituted', text: 'This pattern has a macro, but macros in the pattern are turned off.' });
    }
    // World info always runs with isPrompt (world-info.js:5448), so a script with neither
    // flag never runs there. The other placements save their output.
    if (!script.markdownOnly && !script.promptOnly && placement.some((p) => SAVED_PLACEMENTS.includes(p))) {
        out.push({ id: 'saved-text', text: 'This script changes the saved chat text.' });
    }
    // `/regex name=…` runs a script whatever its placement (index.js:1445-1468).
    if (placement.length === 0) {
        out.push({ id: 'no-placement', text: 'This script has no placement, so it runs only from slash commands.' });
    }
    // regexFromString (utils.js:1376) reads part of these patterns, or reads the slashes as text.
    const misread = findRegexProblem(script.findRegex);
    if (misread) {
        const text = {
            'line-break': 'This pattern has a line break, and SillyTavern reads one line only. Write \\n in place of the line break.',
            'ignored-end': `SillyTavern ignores the end of this pattern: ${misread.kind === 'ignored-end' ? misread.text : ''}`,
            flags: `SillyTavern doesn't accept the flags ${misread.kind === 'flags' ? misread.flags : ''}. It reads the slashes and flags as part of the pattern.`,
        }[misread.kind];
        out.push({ id: 'pattern-misread', text });
    }
    // engine.js:419-445 fills in only $n, $<name>, and {{match}}.
    if (hasWholeMatchToken(replace)) {
        out.push({ id: 'whole-match-token', text: 'SillyTavern prints $& as text. Use {{match}} to insert the whole match.' });
    }
    const missing = missingGroups(script);
    if (missing.length) {
        out.push({
            id: 'missing-group',
            text: "The replacement uses a group that this pattern doesn't have.",
            detail: missing.map((g) => `${g.token} ${INSERTS[g.inserts]}`),
        });
    }
    // decodeStyleTags (chats.js:686-762) runs only on display text.
    if (reachesDisplay(script)) {
        const byName = new Map<string, string[]>();
        for (const w of unreachableSelectors(replace)) byName.set(w.name, [...(byName.get(w.name) ?? []), w.selector]);
        for (const [name, selectors] of byName) {
            out.push({
                id: 'unreachable-selector',
                text: `This selector refers to ${name}, which SillyTavern's CSS rewriting makes unreachable.`,
                detail: selectors,
            });
        }
    }
    // Endless animations keep the browser drawing while the chat sits idle.
    if (reachesDisplay(script)) {
        // Every endless declaration counts, even when the message doesn't use its selector.
        const endless = findAnimations(replace).filter((a) => a.iterations.toLowerCase() === 'infinite').length;
        if (endless > 0) {
            out.push({
                id: 'endless-animations',
                text: endless === 1 ? "This script's CSS has 1 animation that never stops." : `This script's CSS has ${endless} animations that never stop.`,
            });
        }
    }
    // A display script runs on every render of the message (messageFormatting, script.js:1948-1962),
    // and each run carries out its variable writes again.
    if (script.markdownOnly) {
        const texts = [replace, ...(Array.isArray(script.trimStrings) ? script.trimStrings : [])];
        if (Number(script.substituteRegex) === 1 || Number(script.substituteRegex) === 2) texts.push(script.findRegex);
        const sites = texts.flatMap((t) => scanVariableWrites(typeof t === 'string' ? t : ''));
        if (sites.length) {
            const names = [...new Set(sites.map((w) => `${w.name} (${w.scope === 'local' ? 'chat' : 'global'} variable, ${w.macro})`))];
            out.push({
                id: 'display-variable-write',
                text: 'SillyTavern runs this script on every render of the message, so this variable changes each time.',
                detail: names,
            });
        }
    }
    for (const name of scanUnknownMacros(replace)) {
        out.push({ id: 'unknown-macro', text: `Unknown macro: {{${name}}}` });
    }
    if (hasSlowLookbehind(script.findRegex)) {
        out.push({
            id: 'slow-lookbehind',
            text: 'This pattern starts with a lookbehind that can read back through the whole message, and the rest can match almost anywhere. Long messages make it slow. Put a lookahead copy of the rest in front of the lookbehind.',
        });
    }
    if (hasGreedyLookbehind(script.findRegex)) {
        out.push({
            id: 'greedy-lookbehind',
            text: 'This pattern starts with a lookbehind that has a greedy *. The * reads back to the start of the message each time the rest fits. Long messages make it slow. A lazy *? stops at the nearest place where the lookbehind can start.',
        });
    }
    return out;
}

/** What the timing check found for one script: a measurement, or `timeout` when it hit the time limit. */
export type ScalingCheck = ScalingResult | 'timeout';

/** The warning from the timing check on a padded copy of the message, or null. */
export function scalingWarning(check: ScalingCheck | undefined): ScriptWarning | null {
    if (!check) return null;
    if (check === 'timeout') {
        return { id: 'slow-growth', text: 'This script hit the time limit on a copy of this message with each line repeated 16 times.' };
    }
    if (!check.slow || check.ms16 === null) return null;
    const times = Math.round(check.ms16 / Math.max(check.ms1, 0.001));
    return {
        id: 'slow-growth',
        text: `This script slows down faster than the text grows. On a copy of this message with each line repeated 16 times, it took ${times} times as long (${check.ms1.toFixed(2)} ms, then ${check.ms16.toFixed(1)} ms).`,
    };
}

/**
 * The differences a format adapter found when it converted a script from another frontend.
 * The preview runs the converted script with SillyTavern's rules.
 */
export function conversionWarning(frontendName: string, notes: readonly string[]): ScriptWarning {
    return { id: 'frontend-difference', text: `This script can work differently in ${frontendName}.`, detail: [...notes] };
}
