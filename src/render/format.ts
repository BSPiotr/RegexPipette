// The display steps after the regex scripts.
// Ported from SillyTavern public/script.js:1803-1973 (messageFormatting)
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// The steps before the scripts (the macro pass on message 0) and the scripts themselves run in
// src/core, in the worker. Extension hooks (MessageFormatter stages) are not run: no
// extensions are loaded. Settings default to SillyTavern's power_user defaults.

import type showdown from 'showdown';
import { createMarkdownConverter, fixMarkdown, wrapQuotes } from './markdown.ts';
import type { Sanitizer } from './purify.ts';
import type { SourceSpan } from '../core/index.ts';
import { markSources, SOURCE_ATTRIBUTE } from './inspect.ts';
import { decodeStyleTags, encodeStyleTags } from './style-tags.ts';

/** script.js:407 */
export const SYSTEM_USER_NAME = 'SillyTavern System';
/** slash-commands.js:3773 */
export const COMMENT_NAME_DEFAULT = 'Note';

/**
 * Display settings from power-user.js. The defaults are what a new SillyTavern user starts
 * with: `default/content/settings.json`, which is copied for each new user
 * (default/content/index.json:3), then power-user.js for keys that file leaves out.
 */
export interface DisplaySettings {
    /**
     * `auto_fix_generated_markdown`. power-user.js:186 says true, but
     * default/content/settings.json:134 sets false, so a new user starts with it off.
     */
    autoFixMarkdown: boolean;
    /** `encode_tags`, default false (power-user.js:302) */
    encodeTags: boolean;
    /** `allow_name2_display`, default false (power-user.js:192) */
    allowName2Display: boolean;
    /** `reasoning.prefix` and `reasoning.suffix`, default `<think>` and `</think>` (power-user.js:281) */
    reasoningPrefix: string;
    reasoningSuffix: string;
    /** `markdown_escape_strings`, default '' (power-user.js:132) */
    markdownEscapeStrings: string;
}

export const DEFAULT_DISPLAY_SETTINGS: DisplaySettings = {
    autoFixMarkdown: false,
    encodeTags: false,
    allowName2Display: false,
    reasoningPrefix: '<think>',
    reasoningSuffix: '</think>',
    markdownEscapeStrings: '',
};

export interface FormatMessageInfo {
    /** The message's name, `ch_name`. */
    name: string;
    isUser: boolean;
    /** `is_system` in the chat file. */
    isSystem: boolean;
    isReasoning?: boolean;
}

/** escapeHtml, utils.js:154 */
export function escapeHtml(str: string | null | undefined): string {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** escapeRegex, utils.js:1394 */
function escapeRegex(string: string): string {
    return string.replace(/[/\-\\^$*+?.()|[\]{}]/g, '\\$&');
}

/**
 * Whether SillyTavern formats the message as a system message, script.js:1819-1827.
 * Comments and hidden messages count as normal messages. Only the system user's messages
 * skip regex and markdown.
 */
export function isSystemForDisplay(info: Pick<FormatMessageInfo, 'name' | 'isSystem' | 'isUser'>): boolean {
    let isSystem = info.isSystem;
    if (info.name === COMMENT_NAME_DEFAULT && isSystem && !info.isUser) isSystem = false;
    if (isSystem && info.name !== SYSTEM_USER_NAME) isSystem = false;
    return isSystem;
}

export interface Formatter {
    /**
     * Runs the steps after the regex scripts on `mes`, the text the scripts returned.
     * Returns HTML ready for the `.mes_text` element. With `sources`, the source map of `mes`,
     * this is the inspect render: start tags carry `data-rp-src`. Without it, the HTML never
     * has that attribute.
     */
    afterRegex(mes: string, info: FormatMessageInfo, sources?: readonly SourceSpan[]): string;
    settings: DisplaySettings;
}

export function createFormatter(sanitizer: Sanitizer, settings: Partial<DisplaySettings> = {}): Formatter {
    const resolved: DisplaySettings = { ...DEFAULT_DISPLAY_SETTINGS, ...settings };
    const converter: showdown.Converter = createMarkdownConverter(resolved.markdownEscapeStrings);
    return {
        settings: resolved,
        afterRegex(input, info, sources) {
            let mes = input;
            if (!mes) return '';
            const isSystem = isSystemForDisplay(info);
            // With encode_tags on, tags show as text, so there is nothing to mark.
            const inspect = !!sources && !(resolved.encodeTags && !isSystem);
            let styles: string[] | null = null;
            if (inspect) ({ text: mes, styles } = markSources(mes, sources));
            const { name: chName, isUser } = info;
            const power = resolved;

            // script.js:1874
            if (power.autoFixMarkdown) mes = fixMarkdown(mes, true);

            // script.js:1878
            if (!isSystem && power.encodeTags) {
                mes = mes.replaceAll('<', '&lt;').replace(new RegExp('(?<!^|\\n\\s*)>', 'g'), '&gt;');
            }

            // script.js:1885
            [power.reasoningPrefix, power.reasoningSuffix].forEach((reasoningString) => {
                if (!reasoningString || !reasoningString.trim().length) return;
                if (mes.includes(reasoningString)) mes = mes.replace(reasoningString, escapeHtml(reasoningString));
            });

            if (!isSystem) {
                // script.js:1897
                if (!power.encodeTags) {
                    mes = mes.replace(/<([^>]+)>/g, (_, contents: string) => '<' + contents.replace(/"/g, '￾') + '>');
                }
                mes = wrapQuotes(mes);
                if (!power.encodeTags) mes = mes.replace(/￾/g, '"');

                // script.js:1936
                mes = mes.replaceAll('\\begin{align*}', '$$');
                mes = mes.replaceAll('\\end{align*}', '$$');
                mes = converter.makeHtml(mes);

                // script.js:1940
                mes = mes.replace(/<code(.*)>[\s\S]*?<\/code>/g, (match) => match.replace(/\n/gm, '\u0000'));
                // eslint-disable-next-line no-control-regex -- ported as written
                mes = mes.replace(/\u0000/g, '\n');
                mes = mes.trim();
                mes = mes.replace(/<code(.*)>[\s\S]*?<\/code>/g, (match) => match.replace(/&amp;/g, '&'));
            }

            // script.js:1956
            if (!power.allowName2Display && chName && !isUser && !isSystem) {
                mes = mes.replace(new RegExp(`(^|\n)${escapeRegex(chName)}:`, 'g'), '$1');
            }

            // script.js:1969-1971
            mes = encodeStyleTags(mes);
            mes = sanitizer.sanitize(mes, inspect ? {} : { FORBID_ATTR: [SOURCE_ATTRIBUTE] });
            // Style sources go on in order, when the blocks line up with the ones marked.
            const styleSources = styles && styles.length === (mes.match(/<custom-style>/g)?.length ?? 0) ? styles : null;
            mes = decodeStyleTags(mes, {
                prefix: '.mes_text ',
                mediaAllowed: sanitizer.settings.mediaAllowed,
                baseUrl: sanitizer.settings.baseUrl,
                ...(styleSources ? { styleAttributes: (i: number) => ` ${SOURCE_ATTRIBUTE}="${styleSources[i]}"` } : {}),
            });
            return mes;
        },
    };
}
