// Animations declared in a replace string: which ones never stop, and `Limit loops`, which
// replaces `infinite` with a count in one declaration.

import { findStyleSources, type StyleSources } from '../knobs.ts';
import { parseDeclarations, parseStyleSheet, splitSelectorList, type CssDeclaration } from './parse.ts';

/** Keywords of the `animation` shorthand, which are never the keyframes name. */
const KEYWORDS = new Set([
    'none', 'infinite', 'normal', 'reverse', 'alternate', 'alternate-reverse', 'forwards', 'backwards', 'both', 'running', 'paused',
    'ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end', 'initial', 'inherit', 'unset', 'revert',
]);

interface Token {
    text: string;
    /** Offset in the declaration value. */
    start: number;
}

/** Splits a value on commas and whitespace outside parentheses. */
function splitValue(value: string): Token[][] {
    const groups: Token[][] = [[]];
    let depth = 0;
    let start = -1;
    const end = (i: number) => {
        if (start !== -1) groups.at(-1)!.push({ text: value.slice(start, i), start });
        start = -1;
    };
    for (let i = 0; i < value.length; i++) {
        const c = value[i]!;
        if (c === '(') depth++;
        else if (c === ')') depth = Math.max(0, depth - 1);
        if (depth === 0 && (c === ',' || /\s/.test(c))) {
            end(i);
            if (c === ',') groups.push([]);
            continue;
        }
        if (start === -1) start = i;
    }
    end(value.length);
    return groups;
}

export type AnimationOwner = { type: 'rule'; blockStart: number; ruleIndex: number } | { type: 'inline'; tagStart: number };

export interface AnimationUse {
    /** The keyframes name. */
    name: string;
    /** The iteration count as written, `1` when left out. */
    iterations: string;
    /** The selector of the rule, or null for a `style` attribute. */
    selector: string | null;
    /** Where the declaration lives: a rule by its block and place, as the pipette names it, or an element's `style` attribute. */
    owner: AnimationOwner;
    /** Range of the `infinite` or count token in the replace string, when there is one. */
    countStart: number | null;
    countEnd: number | null;
    /** Range of the declaration's value. */
    declStart: number;
    declEnd: number;
}

const isName = (t: string) => /^-?[a-zA-Z_][\w-]*$/.test(t) && !KEYWORDS.has(t.toLowerCase());
const isCount = (t: string) => t.toLowerCase() === 'infinite' || /^\d*\.?\d+$/.test(t);

/** Animations started by one declaration block: `animation`, or `animation-name` with `animation-iteration-count`. */
function usesIn(declarations: CssDeclaration[], selector: string | null, owner: AnimationOwner, masked: string): AnimationUse[] {
    const out: AnimationUse[] = [];
    for (const d of declarations) {
        if (d.property !== 'animation') continue;
        const value = masked.slice(d.start, d.end);
        for (const group of splitValue(value)) {
            const name = group.find((t) => isName(t.text));
            if (!name) continue;
            const count = group.find((t) => isCount(t.text));
            out.push({
                name: name.text,
                iterations: count?.text ?? '1',
                selector,
                owner,
                countStart: count ? d.start + count.start : null,
                countEnd: count ? d.start + count.start + count.text.length : null,
                declStart: d.start,
                declEnd: d.end,
            });
        }
    }
    // The longhands: names and counts pair up by position, and the counts repeat.
    const names = declarations.filter((d) => d.property === 'animation-name').at(-1);
    const counts = declarations.filter((d) => d.property === 'animation-iteration-count').at(-1);
    if (names) {
        const nameList = splitValue(masked.slice(names.start, names.end)).map((g) => g[0]).filter((t): t is Token => !!t);
        const countList = counts ? splitValue(masked.slice(counts.start, counts.end)).map((g) => g[0]).filter((t): t is Token => !!t) : [];
        nameList.forEach((n, i) => {
            if (!isName(n.text)) return;
            const c = countList.length ? countList[i % countList.length]! : null;
            out.push({
                name: n.text,
                iterations: c?.text ?? '1',
                selector,
                owner,
                countStart: c && counts ? counts.start + c.start : null,
                countEnd: c && counts ? counts.start + c.start + c.text.length : null,
                declStart: (counts ?? names).start,
                declEnd: (counts ?? names).end,
            });
        });
    }
    return out;
}

/** Every animation the replace string's CSS starts, in text order. */
export function findAnimations(text: string, sources: StyleSources = findStyleSources(text)): AnimationUse[] {
    const out: AnimationUse[] = [];
    const { masked } = sources;
    for (const a of sources.attributes) {
        out.push(...usesIn(parseDeclarations(masked.slice(a.valueStart, a.valueEnd), a.valueStart), null, { type: 'inline', tagStart: a.tagStart }, masked));
    }
    for (const block of sources.blocks) {
        parseStyleSheet(masked.slice(block.cssStart, block.cssEnd), block.cssStart).forEach((rule, ruleIndex) => {
            // Keyframe steps hold no animation declarations, but count as rules, as in the knobs.
            if (rule.atRules.some((r) => /^@(-\w+-)?keyframes/i.test(r))) return;
            out.push(...usesIn(rule.declarations, text.slice(rule.selectorStart, rule.selectorEnd), { type: 'rule', blockStart: block.start, ruleIndex }, masked));
        });
    }
    return out.sort((a, b) => a.declStart - b.declStart);
}

/** Animations that never stop: those with `infinite` as their count. One per name and selector. */
export function endlessAnimations(text: string): AnimationUse[] {
    const seen = new Set<string>();
    return findAnimations(text).filter((a) => {
        if (a.iterations.toLowerCase() !== 'infinite') return false;
        // Each element with the animation in its style attribute starts its own.
        const key = `${a.owner.type === 'inline' ? `@${a.owner.tagStart}` : a.selector}\u0000${a.name}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

const normSelector = (s: string) =>
    splitSelectorList(s)
        .map((part) => part.replace(/\s+/g, ' ').trim())
        .join(', ');

/** Which declaration `Limit loops` changes: by its owner as the pipette found it, or by the rule's selector as written. */
export type LoopTarget = { owner: AnimationOwner } | { selector: string | null };

function sameOwner(a: AnimationOwner, b: AnimationOwner): boolean {
    return a.type === 'rule' ? b.type === 'rule' && a.blockStart === b.blockStart && a.ruleIndex === b.ruleIndex : b.type === 'inline' && a.tagStart === b.tagStart;
}

/**
 * Replaces `infinite` with `count` in the one declaration that starts the animation `name` at
 * `target`. Returns null when there's no such endless animation.
 */
export function limitLoops(text: string, name: string, target: LoopTarget, count: number): string | null {
    const matches = (a: AnimationUse) => {
        if ('owner' in target) return sameOwner(target.owner, a.owner);
        if (target.selector === null) return a.selector === null;
        return a.selector !== null && normSelector(a.selector) === normSelector(target.selector);
    };
    const use = findAnimations(text).find((a) => a.name === name && a.iterations.toLowerCase() === 'infinite' && a.countStart !== null && matches(a));
    if (!use) return null;
    return text.slice(0, use.countStart!) + String(count) + text.slice(use.countEnd!);
}
