// The animations running in the preview frame, read with document.getAnimations(), and the
// switches that pause them. Pausing changes only the preview, never a script.

import { splitSelectorList } from '../core/index.ts';
import { parseSourceValue, SOURCE_ATTRIBUTE, type ParsedSource } from '../render/index.ts';
import { elementPath, sourceOf, styledBy, type MatchedRule } from './pipette.ts';

export interface FrameAnimation {
    anim: Animation;
    /** Stays the same across renders of the same message: the element's path, pseudo-element, and name. */
    key: string;
    name: string;
    durationMs: number | null;
    /** Infinity for an endless animation. */
    iterations: number;
    /** The properties the keyframes change, such as `opacity`. */
    properties: string[];
    el: Element;
    pseudo: string | null;
}

const kebab = (s: string) => (s.startsWith('--') ? s : s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
const NOT_PROPERTIES = new Set(['offset', 'computedOffset', 'easing', 'composite']);

/** CSS animations in the frame, in document order. Transitions are left out. */
export function listAnimations(doc: Document): FrameAnimation[] {
    const out: FrameAnimation[] = [];
    const seen = new Map<string, number>();
    for (const anim of doc.getAnimations()) {
        // Objects from the frame's window fail `instanceof` against the app's, so check the shape.
        const name = (anim as CSSAnimation).animationName;
        const effect = anim.effect as KeyframeEffect | null;
        if (typeof name !== 'string' || !effect?.target) continue;
        const el = effect.target;
        const pseudo = effect.pseudoElement ?? null;
        const timing = effect.getComputedTiming();
        const properties = new Set<string>();
        for (const frame of effect.getKeyframes()) for (const k of Object.keys(frame)) if (!NOT_PROPERTIES.has(k)) properties.add(kebab(k));
        const base = `${elementPath(el).join('.')}|${pseudo ?? ''}|${name}`;
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        out.push({
            anim,
            key: n ? `${base}|${n}` : base,
            name,
            durationMs: typeof timing.duration === 'number' ? timing.duration : null,
            iterations: timing.iterations ?? 1,
            properties: [...properties],
            el,
            pseudo,
        });
    }
    return out;
}

export interface PauseState {
    /** `Pause animations`: pause every endless animation and finish every one-time one. */
    all: boolean;
    /** Animations paused one by one, by key. */
    keys: ReadonlySet<string>;
}

/** Animations this module paused, so it plays only those again. */
const pausedHere = new WeakSet<Animation>();

/** Pauses, plays, and finishes the frame's animations to match `state`. */
export function applyPause(doc: Document, state: PauseState): void {
    for (const a of listAnimations(doc)) {
        const endless = a.iterations === Infinity;
        if (state.keys.has(a.key) || (state.all && endless)) {
            if (a.anim.playState !== 'paused') {
                a.anim.pause();
                pausedHere.add(a.anim);
            }
        } else if (state.all && !endless) {
            // A fade-in that stays paused leaves its element invisible, so it jumps to its end.
            if (a.anim.playState !== 'finished') a.anim.finish();
        } else if (pausedHere.has(a.anim)) {
            a.anim.play();
            pausedHere.delete(a.anim);
        }
    }
}

const ANIMATION_PROPERTIES = new Set(['animation', 'animation-name']);

/** The rule that starts the animation: the winning rule with an animation declaration that names it. */
export function startingRule(a: FrameAnimation): MatchedRule | null {
    const { rules } = styledBy(a.el);
    const word = new RegExp(`(^|[\\s,])${a.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[\\s,])`);
    const found = rules.filter((r) => r.pseudo === a.pseudo && r.declarations.some((d) => ANIMATION_PROPERTIES.has(d.property) && word.test(d.value)));
    return found.find((r) => r.declarations.some((d) => ANIMATION_PROPERTIES.has(d.property) && !d.overridden)) ?? found[0] ?? null;
}

/** Whether the animation comes from the element's style attribute rather than a rule. */
export function startsInline(a: FrameAnimation): boolean {
    const style = (a.el as HTMLElement).style;
    return !a.pseudo && !!style && (style.animationName === a.name || style.getPropertyValue('animation').includes(a.name));
}

export interface KeyframesOrigin {
    /** The `<style>` block's source in the inspect render, or null when the frame has none. */
    source: ParsedSource | null;
    /** The keyframes are in SillyTavern's stylesheet or the theme's custom CSS. */
    sillyTavern: boolean;
}

/** Where the `@keyframes` rule with this name lives. The last one wins, as in the cascade. */
export function keyframesOrigin(doc: Document, name: string): KeyframesOrigin | null {
    const win = doc.defaultView;
    let found: KeyframesOrigin | null = null;
    const walk = (list: CSSRuleList, owner: Element | null) => {
        for (const rule of Array.from(list)) {
            if (rule instanceof (win?.CSSKeyframesRule ?? CSSKeyframesRule) && (rule as CSSKeyframesRule).name === name) {
                const inMessage = !!owner?.closest('.mes');
                found = { source: inMessage ? parseSourceValue(owner!.getAttribute(SOURCE_ATTRIBUTE)) : null, sillyTavern: !inMessage };
            } else if ('cssRules' in rule) walk((rule as CSSGroupingRule).cssRules, owner);
        }
    };
    for (const sheet of Array.from(doc.styleSheets)) {
        try {
            walk(sheet.cssRules, sheet.ownerNode as Element | null);
        } catch {
            // A sheet from another origin can't be read.
        }
    }
    return found;
}

/**
 * A Custom CSS rule that stops the animation in SillyTavern, for users who can't edit the
 * preset. It uses the selector as SillyTavern rewrote it, such as `.mes_text .custom-x`.
 */
export function customCssFor(a: FrameAnimation, rule: MatchedRule | null): string {
    let selector = rule?.selectorText;
    if (!selector) {
        const classes = [...a.el.classList].map((c) => `.${c}`).join('');
        selector = `.mes_text ${classes || a.el.tagName.toLowerCase()}${a.pseudo ?? ''}`;
    }
    return `${selector} { animation: none !important; }`;
}

/** The selector SillyTavern sees for the animation's element: the rule's parts that match it. */
function stSelector(a: FrameAnimation, rule: MatchedRule | null): string {
    if (!rule?.selectorText) return customCssFor(a, null).replace(/ \{.*$/, '');
    const parts = splitSelectorList(rule.selectorText);
    const matching = parts.filter((part) => {
        try {
            return a.el.matches(part.replace(/::?(before|after)\b/gi, '') || '*');
        } catch {
            return false;
        }
    });
    return (matching.length ? matching : parts).join(', ');
}

/**
 * Custom CSS that pauses these animations in SillyTavern, for one step of `Find the costly
 * animation`. It uses the rewritten names, as `Copy Custom CSS` does. One rule per selector.
 */
export function pauseCssFor(list: { a: FrameAnimation; rule: MatchedRule | null }[]): string {
    const selectors = [...new Set(list.map(({ a, rule }) => stSelector(a, rule)))];
    return selectors.map((s) => `${s} { animation-play-state: paused !important; }`).join('\n');
}

/** The script that started an animation from a style attribute: the one that wrote the element. */
export function inlineSource(a: FrameAnimation): ParsedSource | null {
    return sourceOf(a.el);
}
