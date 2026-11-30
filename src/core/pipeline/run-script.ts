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
export function runRegexScript(script: RegexScript, rawString: string, envs: ScriptEnvs): ScriptRunOutput {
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
    const output = rawString.replace(findRegex, function (...args: unknown[]) {
        matchCount++;
        let match: unknown = args[0];
        const replaceString = script.replaceString.replace(/{{match}}/gi, '$0');
        const replaceWithGroups = replaceString.replaceAll(
            /\$(\d+)|\$<([^>]+)>/g,
            (_: string, num: string | undefined, groupName: string | undefined) => {
                if (num) {
                    match = args[Number(num)];
                } else if (groupName) {
                    const groups = args[args.length - 1];
                    match = groups && typeof groups === 'object' && (groups as Record<string, unknown>)[groupName];
                }
                if (!match) return '';
                return filterString(match, script.trimStrings, envs.trim) as string;
            },
        );
        return substitute(replaceWithGroups, envs.base);
    });

    return { output, matchCount, regexSource: regexString };
}
