// Ported from SillyTavern public/scripts/extensions/regex/engine.js:304-465
// (sanitizeRegexMacro, runRegexScript, filterString)
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// The replacement logic keeps SillyTavern's quirks on purpose:
// - `{{match}}` becomes `$0` before group substitution.
// - `$n` reads the replacer's nth argument. A number past the last group reads the
//   match offset or the input string, as in the source.
// - An empty or missing group becomes ''.
// - Trim strings apply only to text inserted through `$n`, `$<name>`, or `{{match}}`.
// - Macros run on the whole replacement after groups are inserted, so macros inside
//   captured text are also replaced.

import type { RegexScript } from '../model.ts';
import type { MacroEnv } from './macros/env.ts';
import { evaluateMacros } from './macros/engine.ts';
import { regexErrorText, regexFromString } from './regex-from-string.ts';
import { realignPieces, type EditPiece, type SourceEdit } from './sources.ts';

/** sanitizeRegexMacro, engine.js:304 */
export function sanitizeRegexMacro(x: string): string {
    return x && typeof x === 'string'
        ? x.replaceAll(/[\n\r\t\v\f\0.^$*+?{}[\]\\/|()]/gs, (s) => {
              switch (s) {
                  case '\n':
                      return '\\n';
                  case '\r':
                      return '\\r';
                  case '\t':
                      return '\\t';
                  case '\v':
                      return '\\v';
                  case '\f':
                      return '\\f';
                  case '\0':
                      return '\\0';
                  default:
                      return '\\' + s;
              }
          })
        : x;
}

export interface ScriptEnvs {
    /** Names from the run context. Used for findRegex and replaceString. */
    base: MacroEnv;
    /** Same as base, with `{{char}}` set to the message's name. Used for trimStrings. */
    trim: MacroEnv;
}

/** One match, as the Matches tab shows it. */
export interface MatchInfo {
    /** Position of the match in the input. */
    offset: number;
    text: string;
    /** Numbered groups as `$1`, `$2`, then named groups as `$<name>`. Unmatched groups are undefined. */
    groups: { name: string; value: string | undefined }[];
    /** What the match was replaced with. */
    replacement: string;
}

export interface ScriptRunOutput {
    output: string;
    matchCount: number;
    /** The findRegex after macro substitution. */
    regexSource: string;
    error?: string;
}

/** substituteParams with the given env. substituteParams returns '' for empty input. */
function substitute(content: string, env: MacroEnv): string {
    if (!content) return '';
    return evaluateMacros(typeof content === 'string' ? content : String(content), env);
}

function getRegexString(script: RegexScript, env: MacroEnv): string {
    switch (Number(script.substituteRegex)) {
        case 0:
            return script.findRegex;
        case 1:
            return substitute(script.findRegex, env);
        case 2:
            return substitute(script.findRegex, { ...env, postProcess: sanitizeRegexMacro });
        default:
            // engine.js:406 warns and uses the raw regex.
            return script.findRegex;
    }
}

/** filterString, engine.js:457 */
function filterString(rawString: unknown, trimStrings: string[], env: MacroEnv): unknown {
    let finalString = rawString;
    trimStrings.forEach((trimString) => {
        const subTrimString = substitute(trimString, env);
        finalString = (finalString as string).replaceAll(subTrimString, '');
    });
    return finalString;
}

/**
 * runRegexScript, engine.js:391. The caller checks `disabled`, `findRegex`, and empty input,
 * since those are reported as skip reasons.
 */
export function runRegexScript(
    script: RegexScript,
    rawString: string,
    envs: ScriptEnvs,
    onMatch?: (match: MatchInfo) => void,
    trace?: (edit: SourceEdit) => void,
): ScriptRunOutput {
    const regexString = getRegexString(script, envs.base);
    const findRegex = regexFromString(regexString);
    if (!findRegex) {
        return {
            output: rawString,
            matchCount: 0,
            regexSource: regexString,
            error: `Invalid find regex: ${regexErrorText(regexString) || regexString}`,
        };
    }
    if (findRegex.global || findRegex.sticky) findRegex.lastIndex = 0;

    let matchCount = 0;
    const tplMap = trace ? matchTokenMap(script.replaceString) : null;
    const output = rawString.replace(findRegex, function (...args: unknown[]) {
        matchCount++;
        let match: unknown = args[0];
        const replaceString = script.replaceString.replace(/{{match}}/gi, '$0');
        // Source tracking: the pieces of replaceWithGroups, in order.
        const pieces: EditPiece[] | null = tplMap ? [] : null;
        let last = 0;
        const replaceWithGroups = replaceString.replaceAll(
            /\$(\d+)|\$<([^>]+)>/g,
            (token: string, num: string | undefined, groupName: string | undefined, at: number) => {
                if (num) {
                    match = args[Number(num)];
                } else if (groupName) {
                    const groups = args[args.length - 1];
                    match = groups && typeof groups === 'object' && (groups as Record<string, unknown>)[groupName];
                }
                const value = !match ? '' : (filterString(match, script.trimStrings, envs.trim) as string);
                if (pieces && tplMap) {
                    pushLiteral(pieces, tplMap, last, at);
                    pushInsert(pieces, args, match, value);
                    last = at + token.length;
                }
                return value;
            },
        );
        const replacement = substitute(replaceWithGroups, envs.base);
        if (onMatch) onMatch(describeMatch(args, replacement));
        if (trace && pieces && tplMap) {
            pushLiteral(pieces, tplMap, last, replaceString.length);
            const { offset } = matchPosition(args);
            trace({ offset, length: String(args[0]).length, pieces: realignPieces(pieces, replaceWithGroups, replacement) });
        }
        return replacement;
    });

    return { output, matchCount, regexSource: regexString };
}

/**
 * Where each run of the replace string lands after `{{match}}` becomes `$0`: pairs of
 * [position after the change, position in the replace string], sorted.
 */
type TokenMap = [number, number][];

function matchTokenMap(template: string): TokenMap {
    const map: TokenMap = [[0, 0]];
    let shift = 0;
    for (const m of template.matchAll(/{{match}}/gi)) {
        const at = m.index - shift;
        // `$0` stands for the whole `{{match}}`, then the text after it follows on.
        map.push([at, m.index], [at + 2, m.index + m[0].length]);
        shift += m[0].length - 2;
    }
    return map;
}

/** Pushes literal replace-string text over [a, b) of the text after `{{match}}` became `$0`. */
function pushLiteral(pieces: EditPiece[], map: TokenMap, a: number, b: number): void {
    if (b <= a) return;
    // The last run that starts at or before a.
    let lo = 0;
    let hi = map.length - 1;
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (map[mid]![0] <= a) lo = mid;
        else hi = mid - 1;
    }
    for (let i = lo; i < map.length && a < b; i++) {
        const [runAt, tplAt] = map[i]!;
        const runEnd = Math.min(b, map[i + 1]?.[0] ?? Infinity);
        if (runEnd <= a) continue;
        pieces.push({ length: runEnd - a, tpl: tplAt + (a - runAt) });
        a = runEnd;
    }
}

/** The match's offset and the whole input, from a String.replace callback's arguments. */
function matchPosition(args: unknown[]): { offset: number; input: string } {
    const named = typeof args[args.length - 1] === 'object' && args[args.length - 1] !== undefined;
    const end = args.length - (named ? 1 : 0);
    return { offset: Number(args[end - 2]), input: String(args[end - 1]) };
}

/**
 * Pushes text a group inserted. It keeps the source it had in the input: the group's text is
 * found in the match, or just outside it for groups in lookarounds.
 */
function pushInsert(pieces: EditPiece[], args: unknown[], raw: unknown, value: string): void {
    if (!value) return;
    if (typeof raw !== 'string') {
        pieces.push({ length: value.length, tpl: -1 });
        return;
    }
    const { offset, input } = matchPosition(args);
    const text = String(args[0]);
    let from: number;
    const inMatch = text.indexOf(raw);
    if (inMatch !== -1) from = offset + inMatch;
    else {
        const before = input.lastIndexOf(raw, offset);
        from = before !== -1 ? before : input.indexOf(raw, offset);
    }
    if (from === -1) {
        pieces.push({ length: value.length, tpl: -1 });
        return;
    }
    // Trim strings shorten the text. Its characters still come from the same place.
    const inRaw = value === raw ? 0 : Math.max(0, raw.indexOf(value));
    pieces.push({ length: value.length, from: Math.min(from + inRaw, input.length - value.length) });
}

/** Reads a String.replace callback's arguments: match, groups, offset, input, named groups. */
function describeMatch(args: unknown[], replacement: string): MatchInfo {
    const named = typeof args[args.length - 1] === 'object' ? (args[args.length - 1] as Record<string, unknown> | undefined) : undefined;
    const numbered = args.length - (named ? 4 : 3);
    const groups: MatchInfo['groups'] = [];
    for (let i = 1; i <= numbered; i++) {
        groups.push({ name: `$${i}`, value: args[i] === undefined ? undefined : String(args[i]) });
    }
    for (const [name, value] of Object.entries(named ?? {})) {
        groups.push({ name: `$<${name}>`, value: value === undefined ? undefined : String(value) });
    }
    return { offset: Number(args[numbered + 1]), text: String(args[0]), groups, replacement };
}
