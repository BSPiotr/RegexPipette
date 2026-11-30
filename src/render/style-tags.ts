// Ported from SillyTavern public/scripts/chats.js:539-544 (encodeStyleTags) and :641-717
// (decodeStyleTags) at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging).
// AGPL-3.0. Both functions carry "@copyright https://github.com/kwaroran/risuAI" in the source.
// Uses @adobe/css-tools 4.4.4, the version in SillyTavern's package-lock.json.

import css from '@adobe/css-tools';
import { hasExternalCssReference } from './external-media.ts';

/** encodeStyleTags, chats.js:539. DOMPurify keeps <custom-style> and its URI-encoded text. */
export function encodeStyleTags(text: string): string {
    const styleRegex = /<style>(.+?)<\/style>/gims;
    return text.replaceAll(styleRegex, (_, match: string) => `<custom-style>${encodeURIComponent(match)}</custom-style>`);
}

export interface DecodeStyleOptions {
    /** Prefix for every selector. SillyTavern uses '.mes_text ' for messages. */
    prefix: string;
    mediaAllowed: boolean;
    /** Base URL for the external media check. */
    baseUrl: string;
    /** Attributes for the nth `<style>` written, such as ` data-rp-src="s1.0"`. Regex Pipette's inspect render only. */
    styleAttributes?: (index: number) => string;
}

interface RuleLike {
    type?: string;
    selectors?: string[];
    declarations?: { value?: string }[];
    rules?: RuleLike[];
}

/** sanitizeSimpleSelector, chats.js:675. Adds `custom-` to every class unless it already has it. */
function sanitizeSimpleSelector(selector: string): string {
    return selector
        .split(/\s+/)
        .map((part) =>
            part.replace(/\.([\w-]+)/g, (match, className: string) =>
                className.startsWith('custom-') ? match : `.custom-${className}`,
            ),
        )
        .join(' ');
}

/**
 * sanitizeSelector, chats.js:660. Classes inside :has(), :not(), :where(), :is(), :matches(),
 * and :any() are handled first. The pattern stops at the first `)`, so nested parentheses
 * are handled as in the source.
 */
export function sanitizeSelector(selector: string): string {
    const pseudoClasses = ['has', 'not', 'where', 'is', 'matches', 'any'];
    const pseudoRegex = new RegExp(`:(${pseudoClasses.join('|')})\\(([^)]+)\\)`, 'g');
    const withPseudo = selector.replace(
        pseudoRegex,
        (_match, pseudoClass: string, content: string) => `:${pseudoClass}(${sanitizeSimpleSelector(content)})`,
    );
    return sanitizeSimpleSelector(withPseudo);
}

/** decodeStyleTags, chats.js:641 */
export function decodeStyleTags(text: string, { prefix, mediaAllowed, baseUrl, styleAttributes }: DecodeStyleOptions): string {
    let styleIndex = 0;
    const styleDecodeRegex = /<custom-style>(.+?)<\/custom-style>/gms;

    function sanitizeRule(rule: RuleLike): void {
        if (Array.isArray(rule.selectors)) {
            for (let i = 0; i < rule.selectors.length; i++) {
                const selector = rule.selectors[i];
                if (selector) rule.selectors[i] = prefix + sanitizeSelector(selector);
            }
        }
        if (!mediaAllowed && Array.isArray(rule.declarations) && rule.declarations.length > 0) {
            rule.declarations = rule.declarations.filter(
                (declaration) => !hasExternalCssReference(declaration.value, baseUrl),
            );
        }
    }

    function sanitizeRuleSet(ruleSet: RuleLike): void {
        if (Array.isArray(ruleSet.selectors) || Array.isArray(ruleSet.declarations)) sanitizeRule(ruleSet);
        if (Array.isArray(ruleSet.rules)) {
            ruleSet.rules = ruleSet.rules.filter((rule) => rule.type !== 'import');
            for (const mediaRule of ruleSet.rules) sanitizeRuleSet(mediaRule);
        }
    }

    return text.replaceAll(styleDecodeRegex, (_, style: string) => {
        try {
            const styleCleaned = decodeURIComponent(style).replaceAll(/<br\/>/g, '');
            const ast = css.parse(styleCleaned);
            const sheet = ast?.stylesheet;
            if (sheet) sanitizeRuleSet(sheet as unknown as RuleLike);
            const styleText = css.stringify(ast).replace(/<\//g, '<\\/');
            return `<style${styleAttributes?.(styleIndex++) ?? ''}>${styleText}</style>`;
        } catch (error) {
            return `CSS ERROR: ${error}`;
        }
    });
}
