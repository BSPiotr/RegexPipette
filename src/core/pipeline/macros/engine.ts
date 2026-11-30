// Ported from SillyTavern public/scripts/macros/engine/MacroEngine.js
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// SillyTavern is AGPL-3.0. Pre- and post-processors run in the same order as the source.

import type { MacroEnv } from './env.ts';
import { parseMacroDocument } from './parser.ts';
import { executeMacro, hasMacro, type MacroCall } from './registry.ts';
import { evaluateDocument } from './walker.ts';

/** core-macros.js:20 */
const ELSE_MARKER = '\u0000\u001FELSE\u001F\u0000';

const preProcessors: ((text: string) => string)[] = [
    // MacroEngine.js:278, priority 10
    (text) => text.replace(/{{time_(UTC[+-]\d+)}}/gi, (_match, utcOffset: string) => `{{time::${utcOffset}}}`),
    // MacroEngine.js:285, priority 20
    (text) =>
        text
            .replace(/<USER>/gi, '{{user}}')
            .replace(/<BOT>/gi, '{{char}}')
            .replace(/<CHAR>/gi, '{{char}}')
            .replace(/<GROUP>/gi, '{{group}}')
            .replace(/<CHARIFNOTGROUP>/gi, '{{charIfNotGroup}}'),
];

const postProcessors: ((text: string) => string)[] = [
    // MacroEngine.js:305, priority 10
    (text) => text.replace(/\\([{}])/g, '$1'),
    // MacroEngine.js:313, priority 20
    (text) => text.replace(/(?:\r?\n)*{{trim}}(?:\r?\n)*/gi, ''),
    // MacroEngine.js:319, priority 30
    (text) => text.replaceAll(ELSE_MARKER, ''),
];

/** MacroEngine.trimScopedContent, MacroEngine.js:372 */
export function trimScopedContent(content: string, { trimIndent = true }: { trimIndent?: boolean } = {}): string {
    if (!content) return '';
    if (!trimIndent) return content.trim();
    const lines = content.split('\n');
    let baseIndent = 0;
    for (const line of lines) {
        if (line.trim() !== '') {
            baseIndent = line.match(/^[ \t]*/)?.[0].length ?? 0;
            break;
        }
    }
    if (baseIndent === 0) return content.trim();
    return lines
        .map((line) => {
            const lineIndent = line.match(/^[ \t]*/)?.[0].length ?? 0;
            return lineIndent >= baseIndent ? line.slice(baseIndent) : line.trimStart();
        })
        .join('\n')
        .trim();
}

/** MacroEngine.#resolveMacro, MacroEngine.js:167. Dynamic macros are not used by the regex engine. */
function resolveMacro(call: MacroCall): string {
    const raw = `{{${call.rawInner}}}`;
    if (!call.name) return raw;
    if (!hasMacro(call.name)) {
        call.env.report.unknownMacros.add(call.name);
        return raw;
    }
    try {
        const result = executeMacro(call);
        try {
            return call.env.postProcess(result);
        } catch {
            return result;
        }
    } catch {
        return raw;
    }
}

// Characters that can start a macro or a legacy marker. Text without them only needs the post-processors.
const MACRO_HINT = /{{|<(?:user|bot|char|group|charifnotgroup)>/i;

/** MacroEngine.evaluate, MacroEngine.js:117 */
export function evaluateMacros(input: string, env: MacroEnv): string {
    if (!input) return '';

    let text = input;
    if (MACRO_HINT.test(text)) {
        for (const processor of preProcessors) text = processor(text);
        const { cst } = parseMacroDocument(text);
        if (!cst || typeof cst !== 'object' || !cst.children) return input;
        try {
            text = evaluateDocument(cst, {
                text,
                contextOffset: 0,
                env,
                resolveMacro,
                trimContent: (content) => trimScopedContent(content),
            });
        } catch {
            return input;
        }
    }

    for (const processor of postProcessors) text = processor(text);
    return text;
}
