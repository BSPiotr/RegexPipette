// Checks for mistakes that SillyTavern doesn't report: a find regex it reads differently from
// how it's written, and replacement tokens it doesn't fill in.
// docs/st-reference.md, sections 6 and 14, give the source lines.

import type { RegexScript } from '../model.ts';
import { scanMacroCount } from './macros/scan.ts';
import { regexFromString } from './regex-from-string.ts';

export type FindRegexProblem =
    /** A line break ends the part SillyTavern reads. */
    | { kind: 'line-break' }
    /** Text after the last slash that isn't a flag. SillyTavern drops it. */
    | { kind: 'ignored-end'; text: string }
    /** Flags SillyTavern refuses. It then reads the whole text, slashes included, as the pattern. */
    | { kind: 'flags'; flags: string };

/** How SillyTavern's regexFromString misreads a find regex, or null when it reads all of it. */
export function findRegexProblem(findRegex: string): FindRegexProblem | null {
    if (typeof findRegex !== 'string') return null;
    // The two expressions regexFromString uses; see regex-from-string.ts.
    const m = /(\/?)(.+)\1([a-z]*)/i.exec(findRegex);
    if (!m) return null;
    const unread = findRegex.slice(m.index + m[0].length);
    if (unread.trim()) {
        return /[\n\r\u2028\u2029]/.test(findRegex.trim()) ? { kind: 'line-break' } : { kind: 'ignored-end', text: unread.trim() };
    }
    if (m[3] && !/^(?!.*?(.).*?\1)[gmixXsuUAJ]+$/.test(m[3])) return { kind: 'flags', flags: m[3] };
    return null;
}

/** Whether a replacement has `$&`, which SillyTavern prints as text. `$&nbsp;` is a price sign and an entity. */
export function hasWholeMatchToken(replaceString: string): boolean {
    return /\$&(?!#?\w+;)/.test(replaceString);
}

export interface MissingGroup {
    /** The token as written, such as `$3`. */
    token: string;
    /** What SillyTavern inserts in its place. */
    inserts: 'position' | 'message' | 'nothing';
}

/** The number and names of a regex's capture groups, or null when they can't be known. */
function captureGroups(script: RegexScript): { count: number; names: Set<string> } | null {
    // A macro put into the pattern as raw text can add groups.
    if (Number(script.substituteRegex) === 1 && scanMacroCount(script.findRegex) > 0) return null;
    const regex = regexFromString(script.findRegex);
    if (!regex) return null;
    try {
        // An empty alternative makes the regex match '', which lists every group.
        const match = new RegExp(`${regex.source}|`, regex.flags).exec('');
        return match && { count: match.length - 1, names: new Set(Object.keys(match.groups ?? {})) };
    } catch {
        return null;
    }
}

/**
 * Replacement tokens for groups the pattern doesn't have. SillyTavern reads `$n` from the
 * replace callback's arguments, where the match's position and the whole text follow the groups.
 */
export function missingGroups(script: RegexScript): MissingGroup[] {
    const replace = script.replaceString;
    if (typeof script.findRegex !== 'string' || !script.findRegex) return [];
    if (typeof replace !== 'string' || !/\$[\d<]|{{match}}\d/i.test(replace)) return [];
    const groups = captureGroups(script);
    if (!groups) return [];
    const out = new Map<string, MissingGroup>();
    // `{{match}}` becomes `$0` first, so digits after it become part of the number.
    for (const [token, num, afterMatch, name] of replace.matchAll(/\$(\d+)|{{match}}(\d+)|\$<([^>]+)>/gi)) {
        if (name !== undefined) {
            if (!groups.names.has(name)) out.set(token, { token, inserts: 'nothing' });
            continue;
        }
        const past = Number(num ?? afterMatch) - groups.count;
        if (past > 0) out.set(token, { token, inserts: past === 1 ? 'position' : past === 2 ? 'message' : 'nothing' });
    }
    return [...out.values()];
}
