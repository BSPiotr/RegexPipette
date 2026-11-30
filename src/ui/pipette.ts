// The pipette's reading of the preview frame: which element was picked, which script wrote
// it, and which CSS rules apply to it. Works on the inspect render, where start tags and style
// blocks carry `data-rp-src`.

import { compareSpecificity, specificity, splitSelectorList, type Specificity } from '../core/index.ts';
import { parseSourceValue, SOURCE_ATTRIBUTE, type ParsedSource } from '../render/index.ts';

/** Elements the pipette can pick: the message text and the reasoning block. */
const ROOTS = '.mes_text, .mes_reasoning';

/** The pickable element at or above `target`, or null outside the message. */
export function pickable(target: EventTarget | null): Element | null {
    // Nodes in the frame come from its own window, so `instanceof Node` fails on them.
    const node = target as Node | null;
    const el = node && typeof node.nodeType === 'number' ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null;
    if (!el) return null;
    const root = el.closest(ROOTS);
    if (!root || el === root) return null;
    return el;
}

/** Child indices from `#chat` down to the element, so a pick survives a new render. */
export function elementPath(el: Element): number[] {
    const path: number[] = [];
    for (let node: Element | null = el; node && node.id !== 'chat'; node = node.parentElement) {
        const parent = node.parentElement;
        if (!parent) return [];
        path.unshift(Array.prototype.indexOf.call(parent.children, node));
    }
    return path;
}

export function resolvePath(doc: Document, path: readonly number[]): Element | null {
    let node: Element | null = doc.getElementById('chat');
    for (const i of path) {
        node = node?.children[i] ?? null;
        if (!node) return null;
    }
    return node && pickable(node) ? node : null;
}

/** A class name as the preset wrote it, without DOMPurify's `custom-` prefix. */
export const presetClass = (c: string) => c.replace(/^custom-/, '');

/** `div.ffs.row` style label for an element. */
export function elementLabel(el: Element): string {
    const classes = [...el.classList].map(presetClass);
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : '') + classes.map((c) => `.${c}`).join('');
}

/** A selector as the preset wrote it: without `.mes_text ` and the `custom-` prefixes. */
export function presetSelector(selectorText: string): string {
    return splitSelectorList(selectorText)
        .map((part) => part.replace(/^\.mes_text\s+/, '').replace(/\.custom-([\w-])/g, '.$1'))
        .join(', ');
}

export function sourceOf(el: Element | null): ParsedSource | null {
    return el ? parseSourceValue(el.getAttribute(SOURCE_ATTRIBUTE)) : null;
}

export interface Declaration {
    property: string;
    value: string;
    important: boolean;
    /** Another rule, or the inline style, wins for this property. */
    overridden: boolean;
}

export interface MatchedRule {
    /** The rule's selector as SillyTavern rewrote it. */
    selectorText: string;
    /** The source of its `<style>` element. */
    source: ParsedSource | null;
    /** The rule's place among the style rules of its block, counting rules inside @media. */
    ruleIndex: number;
    atRules: string[];
    specificity: Specificity;
    /** Order in the document, for ties. */
    order: number;
    /** `::before` or `::after` when the rule styles a pseudo-element of the element. */
    pseudo: string | null;
    declarations: Declaration[];
}

export interface StyledBy {
    /** The element's style attribute, when it has one. */
    inline: { declarations: Declaration[] } | null;
    /** Matching rules from the message's style blocks, the most specific first. */
    rules: MatchedRule[];
}

function declarationsOf(style: CSSStyleDeclaration): Omit<Declaration, 'overridden'>[] {
    const out: Omit<Declaration, 'overridden'>[] = [];
    for (let i = 0; i < style.length; i++) {
        const property = style.item(i);
        out.push({ property, value: style.getPropertyValue(property), important: style.getPropertyPriority(property) === 'important' });
    }
    return out;
}

/** Declarations as written in the rule's text, so shorthands stay whole. */
function writtenDeclarations(rule: CSSStyleRule): Omit<Declaration, 'overridden'>[] {
    const body = rule.cssText.slice(rule.cssText.indexOf('{') + 1, rule.cssText.lastIndexOf('}'));
    const out: Omit<Declaration, 'overridden'>[] = [];
    for (const part of body.split(/;(?![^(]*\))/)) {
        const colon = part.indexOf(':');
        if (colon === -1) continue;
        const property = part.slice(0, colon).trim();
        let value = part.slice(colon + 1).trim();
        const important = /!\s*important$/i.test(value);
        if (important) value = value.replace(/\s*!\s*important$/i, '');
        if (property) out.push({ property, value, important });
    }
    return out.length ? out : declarationsOf(rule.style);
}

const PSEUDO_ELEMENT = /::?(before|after|marker|first-line|first-letter|placeholder|selection)$/i;

/** Every rule in the frame's message style blocks that applies to `el`. */
export function styledBy(el: Element): StyledBy {
    const doc = el.ownerDocument;
    const win = doc.defaultView;
    const rules: MatchedRule[] = [];
    let order = 0;
    for (const style of doc.querySelectorAll<HTMLStyleElement>(`.mes style[${SOURCE_ATTRIBUTE}]`)) {
        const sheet = style.sheet;
        if (!sheet) continue;
        const source = parseSourceValue(style.getAttribute(SOURCE_ATTRIBUTE));
        let ruleIndex = 0;
        const walk = (list: CSSRuleList, atRules: string[], active: boolean) => {
            for (const rule of Array.from(list)) {
                order++;
                if (rule instanceof (win?.CSSStyleRule ?? CSSStyleRule)) {
                    const index = ruleIndex++;
                    if (!active) continue;
                    let best: { spec: Specificity; pseudo: string | null } | null = null;
                    for (const part of splitSelectorList(rule.selectorText)) {
                        const pseudo = PSEUDO_ELEMENT.exec(part);
                        const base = pseudo ? part.slice(0, pseudo.index) : part;
                        let matches: boolean;
                        try {
                            matches = !!base && el.matches(base);
                        } catch {
                            // A selector the browser can't test, such as one with a vendor prefix.
                            matches = false;
                        }
                        if (!matches) continue;
                        const spec = specificity(part);
                        if (!best || compareSpecificity(spec, best.spec) > 0) best = { spec, pseudo: pseudo ? `::${pseudo[1]!.toLowerCase()}` : null };
                    }
                    if (best) {
                        rules.push({
                            selectorText: rule.selectorText,
                            source,
                            ruleIndex: index,
                            atRules,
                            specificity: best.spec,
                            order,
                            pseudo: best.pseudo,
                            declarations: writtenDeclarations(rule).map((d) => ({ ...d, overridden: false })),
                        });
                    }
                } else if (rule instanceof (win?.CSSMediaRule ?? CSSMediaRule)) {
                    const applies = active && (win?.matchMedia(rule.media.mediaText).matches ?? true);
                    walk(rule.cssRules, [...atRules, `@media ${rule.media.mediaText}`], applies);
                } else if (rule instanceof (win?.CSSKeyframesRule ?? CSSKeyframesRule)) {
                    // Keyframe steps count as rules in the block, in the parser's order, but never match.
                    ruleIndex += rule.cssRules.length;
                } else if ('cssRules' in rule) {
                    const grouping = rule as CSSGroupingRule;
                    walk(grouping.cssRules, [...atRules, rule.cssText.slice(0, rule.cssText.indexOf('{')).trim()], active);
                } else if (rule.cssText.includes('{')) {
                    // @font-face, @page, and @property hold declarations, and count as one rule.
                    ruleIndex++;
                }
            }
        };
        walk(sheet.cssRules, [], true);
    }

    const styleAttr = el.getAttribute('style');
    const inline = styleAttr ? { declarations: declarationsOf((el as HTMLElement).style).map((d) => ({ ...d, overridden: false })) } : null;

    // The cascade among these rules and the inline style, per property and per target.
    rules.sort((a, b) => compareSpecificity(b.specificity, a.specificity) || b.order - a.order);
    // Rank: !important, inline, then specificity and order. Compared item by item.
    const compareRank = (a: number[], b: number[]) => {
        for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
        return 0;
    };
    const winners = new Map<string, { rank: number[]; decl: Declaration }>();
    const consider = (decl: Declaration, rank: number[], pseudo: string | null) => {
        const key = `${pseudo ?? ''}|${decl.property}`;
        const current = winners.get(key);
        if (!current || compareRank(rank, current.rank) > 0) {
            if (current) current.decl.overridden = true;
            winners.set(key, { rank, decl });
        } else decl.overridden = true;
    };
    for (const d of inline?.declarations ?? []) consider(d, [d.important ? 1 : 0, 1, 0, 0, 0, 0], null);
    for (const rule of rules) {
        const [a, b, c] = rule.specificity;
        for (const d of rule.declarations) consider(d, [d.important ? 1 : 0, 0, a, b, c, rule.order], rule.pseudo);
    }
    return { inline, rules };
}

/**
 * The longest stretch of the element's own text, for finding which script wrote it. An element
 * with no text of its own uses its longest text inside.
 */
export function sampleText(el: Element): string {
    const longest = (nodes: Iterable<Node>) => {
        let best = '';
        for (const node of nodes) {
            if (node.nodeType !== 3) continue;
            const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
            if (text.length > best.length) best = text;
        }
        return best;
    };
    let best = longest(Array.from(el.childNodes));
    if (!best) {
        const walker = el.ownerDocument.createTreeWalker(el, 4);
        const all: Node[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) all.push(n);
        best = longest(all);
    }
    // Cut on whole characters, so an emoji isn't split.
    return Array.from(best).slice(0, 60).join('');
}

/** The line of `text` that holds `needle`, for showing the markdown source of an element. */
export function lineWith(text: string, needle: string): string | null {
    if (!needle) return null;
    const probe = needle.slice(0, 30);
    const at = text.indexOf(probe);
    if (at === -1) return null;
    const start = text.lastIndexOf('\n', at) + 1;
    const end = text.indexOf('\n', at);
    const line = text.slice(start, end === -1 ? undefined : end).trim();
    return line.length > 240 ? `${line.slice(0, 240)}…` : line;
}
