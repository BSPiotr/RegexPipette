// Knobs: controls for the CSS values in a replace string.
//
// The replace string's `style` attributes and bare `<style>` blocks are parsed with source
// positions. Macros, capture groups, and `{{match}}` are masked first, with the same length, so
// the HTML and CSS around them parse and every position stays true to the original. A knob
// edit replaces only its value's characters.

import { parseDeclarations, parseStyleSheet, splitSelectorList, type CssDeclaration } from './css/parse.ts';
import { unreachableName } from './css/selectors.ts';
import { colorKey, formatColor, KEYWORDS, parseColor, tokenizeValue, type LengthUnit, type Rgba } from './css/values.ts';

export type MaskKind = 'group' | 'match' | 'macro';

export interface MaskRegion {
    start: number;
    end: number;
    kind: MaskKind;
}

/** The text with macros, groups, and `{{match}}` replaced by `x`, and where they were. */
export function maskReplaceString(text: string): { masked: string; regions: MaskRegion[] } {
    const regions: MaskRegion[] = [];
    let i = 0;
    while (i < text.length) {
        if (text.startsWith('{{', i)) {
            let depth = 0;
            let j = i;
            while (j < text.length) {
                if (text.startsWith('{{', j)) {
                    depth++;
                    j += 2;
                } else if (text.startsWith('}}', j)) {
                    depth--;
                    j += 2;
                    if (depth === 0) break;
                } else j++;
            }
            if (depth !== 0) j = text.length;
            regions.push({ start: i, end: j, kind: /^\{\{match\}\}$/i.test(text.slice(i, j)) ? 'match' : 'macro' });
            i = j;
            continue;
        }
        if (text[i] === '$') {
            const m = /^\$(?:\d+|<[^>]+>)/.exec(text.slice(i, i + 64));
            if (m) {
                regions.push({ start: i, end: i + m[0].length, kind: 'group' });
                i += m[0].length;
                continue;
            }
        }
        i++;
    }
    if (!regions.length) return { masked: text, regions };
    let masked = '';
    let last = 0;
    for (const r of regions) {
        masked += text.slice(last, r.start) + 'x'.repeat(r.end - r.start);
        last = r.end;
    }
    return { masked: masked + text.slice(last), regions };
}

export type KnobKind = 'color' | 'length' | 'number' | 'keyword' | 'text';

/** Where a knob's declaration lives. */
export type KnobOwner =
    | {
          type: 'inline';
          /** Offset of the element's `<` in the replace string. */
          tagStart: number;
          tag: string;
          classes: string[];
          id: string | null;
      }
    | {
          type: 'rule';
          /** Offset of the `<style>` block's `<`. */
          blockStart: number;
          selector: string;
          selectorStart: number;
          atRules: string[];
          /** The rule's place among the rules of its block, from 0. */
          ruleIndex: number;
      };

export interface Knob {
    /** Range of the value this knob edits, in the replace string. */
    start: number;
    end: number;
    /** The text in that range. */
    text: string;
    kind: KnobKind;
    property: string;
    /** The whole declaration value's range, and its text. */
    declStart: number;
    declEnd: number;
    declValue: string;
    important: boolean;
    owner: KnobOwner;
    /** Why this value has no picker, when it holds a group, a macro, var(), or color-mix(). */
    note?: string;
    /** The value comes from the message through a capture group or {{match}}. */
    fromMessage?: boolean;
    color?: Rgba;
    number?: number;
    unit?: LengthUnit;
    options?: readonly string[];
}

export interface StyleBlock {
    /** Offset of `<style>`'s `<`. */
    start: number;
    /** Range of the CSS between the tags. */
    cssStart: number;
    cssEnd: number;
}

export interface StyleSources {
    masked: string;
    regions: MaskRegion[];
    blocks: StyleBlock[];
    /** `style` attributes: the element and the value's range. */
    attributes: { tagStart: number; tag: string; classes: string[]; id: string | null; valueStart: number; valueEnd: number }[];
}

const ATTRIBUTE = /\s+([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;

/** Finds the `style` attributes and bare `<style>` blocks, as encodeStyleTags finds them. */
export function findStyleSources(text: string): StyleSources {
    const { masked, regions } = maskReplaceString(text);
    const blocks: StyleBlock[] = [];
    const attributes: StyleSources['attributes'] = [];
    const tagRe = /<style>([\s\S]+?)<\/style>|<([a-zA-Z][\w:-]*)/gi;
    for (let m = tagRe.exec(masked); m; m = tagRe.exec(masked)) {
        if (m[1] !== undefined) {
            blocks.push({ start: m.index, cssStart: m.index + 7, cssEnd: m.index + 7 + m[1].length });
            continue;
        }
        const tag = m[2]!.toLowerCase();
        let classes: string[] = [];
        let id: string | null = null;
        let style: [number, number] | null = null;
        let pos = m.index + m[0].length;
        ATTRIBUTE.lastIndex = pos;
        for (let a = ATTRIBUTE.exec(masked); a; a = ATTRIBUTE.exec(masked)) {
            pos = ATTRIBUTE.lastIndex;
            const raw = a[2] ?? a[3] ?? a[4];
            if (raw === undefined) continue;
            // The value ends the match, before its closing quote when it has one.
            const valueEnd = a.index + a[0].length - (a[4] !== undefined ? 0 : 1);
            const valueStart = valueEnd - raw.length;
            const name = a[1]!.toLowerCase();
            if (name === 'style') style = [valueStart, valueEnd];
            else if (name === 'class') classes = text.slice(valueStart, valueEnd).split(/\s+/).filter(Boolean);
            else if (name === 'id') id = text.slice(valueStart, valueEnd);
        }
        if (style) attributes.push({ tagStart: m.index, tag, classes, id, valueStart: style[0], valueEnd: style[1] });
        tagRe.lastIndex = Math.max(pos, m.index + 1);
    }
    return { masked, regions, blocks, attributes };
}

const LOCK_NOTES = {
    group: 'This value comes from the message through a capture group, so it has no picker.',
    match: 'This value comes from the message through {{match}}, so it has no picker.',
    macro: 'This value has a macro, so it has no picker.',
    var: 'This value reads a CSS variable with var(), so it has no picker.',
    mix: 'This value mixes colors with color-mix(), so it has no picker.',
} as const;

function lockOf(decl: CssDeclaration, text: string, regions: MaskRegion[]): { note: string; fromMessage: boolean } | null {
    const inside = regions.filter((r) => r.start < decl.end && r.end > decl.start);
    if (inside.some((r) => r.kind === 'group')) return { note: LOCK_NOTES.group, fromMessage: true };
    if (inside.some((r) => r.kind === 'match')) return { note: LOCK_NOTES.match, fromMessage: true };
    if (inside.length) return { note: LOCK_NOTES.macro, fromMessage: false };
    const value = text.slice(decl.start, decl.end).toLowerCase();
    if (value.includes('var(')) return { note: LOCK_NOTES.var, fromMessage: false };
    if (value.includes('color-mix(')) return { note: LOCK_NOTES.mix, fromMessage: false };
    return null;
}

/** The knobs for one declaration. */
function declarationKnobs(decl: CssDeclaration, text: string, regions: MaskRegion[], owner: KnobOwner): Knob[] {
    const value = text.slice(decl.start, decl.end);
    const base = { property: decl.property, declStart: decl.start, declEnd: decl.end, declValue: value, important: decl.important, owner };
    const whole = (extra: Partial<Knob> & { kind: KnobKind }): Knob => ({ ...base, start: decl.start, end: decl.end, text: value, ...extra });
    if (decl.property.startsWith('--')) {
        // A custom property's value can still be a plain color or length.
        const color = parseColor(value);
        if (color && !regions.some((r) => r.start < decl.end && r.end > decl.start)) return [whole({ kind: 'color', color })];
    }
    const lock = lockOf(decl, text, regions);
    if (lock) return [whole({ kind: 'text', note: lock.note, ...(lock.fromMessage ? { fromMessage: true } : {}) })];
    const options = KEYWORDS[decl.property];
    if (options && options.includes(value.toLowerCase())) return [whole({ kind: 'keyword', options })];
    const tokens = tokenizeValue(value);
    const only = tokens.length === 1 && tokens[0]!.start === 0 && tokens[0]!.end === value.length ? tokens[0]! : null;
    if (only?.kind === 'number') return [whole({ kind: 'number', number: only.value })];
    const parts = tokens.filter((t) => t.kind === 'color' || t.kind === 'length');
    if (!parts.length) return [whole({ kind: 'text' })];
    return parts.map((t) => ({
        ...base,
        start: decl.start + t.start,
        end: decl.start + t.end,
        text: t.text,
        kind: t.kind,
        ...(t.kind === 'color' ? { color: t.color } : {}),
        ...(t.kind === 'length' ? { number: t.value, unit: t.unit } : {}),
    }));
}

/** Every knob in a replace string, in text order. */
export function findKnobs(text: string, sources: StyleSources = findStyleSources(text)): Knob[] {
    const knobs: Knob[] = [];
    const { masked, regions } = sources;
    for (const a of sources.attributes) {
        const owner: KnobOwner = { type: 'inline', tagStart: a.tagStart, tag: a.tag, classes: a.classes, id: a.id };
        for (const decl of parseDeclarations(masked.slice(a.valueStart, a.valueEnd), a.valueStart)) knobs.push(...declarationKnobs(decl, text, regions, owner));
    }
    for (const block of sources.blocks) {
        parseStyleSheet(masked.slice(block.cssStart, block.cssEnd), block.cssStart).forEach((rule, ruleIndex) => {
            const owner: KnobOwner = {
                type: 'rule',
                blockStart: block.start,
                selector: text.slice(rule.selectorStart, rule.selectorEnd),
                selectorStart: rule.selectorStart,
                atRules: rule.atRules,
                ruleIndex,
            };
            for (const decl of rule.declarations) knobs.push(...declarationKnobs(decl, text, regions, owner));
        });
    }
    return knobs.sort((a, b) => a.start - b.start);
}

/** The replace string with one knob's value changed. */
export function setKnobValue(text: string, knob: Pick<Knob, 'start' | 'end'>, value: string): string {
    return text.slice(0, knob.start) + value + text.slice(knob.end);
}

export interface ColorUse {
    start: number;
    end: number;
    text: string;
    key: string;
    color: Rgba;
}

/**
 * Every color in the CSS of a replace string, including colors inside var() fallbacks and
 * gradients. Colors inside macros and groups are left out.
 */
export function findColors(text: string, sources: StyleSources = findStyleSources(text)): ColorUse[] {
    const out: ColorUse[] = [];
    const { masked } = sources;
    const scan = (decls: CssDeclaration[]) => {
        for (const decl of decls) {
            for (const t of tokenizeValue(masked.slice(decl.start, decl.end))) {
                if (t.kind !== 'color') continue;
                const start = decl.start + t.start;
                out.push({ start, end: start + t.text.length, text: text.slice(start, start + t.text.length), key: colorKey(t.color), color: t.color });
            }
        }
    };
    for (const a of sources.attributes) scan(parseDeclarations(masked.slice(a.valueStart, a.valueEnd), a.valueStart));
    for (const block of sources.blocks) for (const rule of parseStyleSheet(masked.slice(block.cssStart, block.cssEnd), block.cssStart)) scan(rule.declarations);
    return out.sort((a, b) => a.start - b.start);
}

/** The replace string with every use of the color `key` replaced by `color`, each in its own format. */
export function replaceColor(text: string, key: string, color: Rgba): string {
    const uses = findColors(text).filter((u) => u.key === key);
    let out = text;
    for (const u of [...uses].reverse()) out = out.slice(0, u.start) + formatColor(color, u.text) + out.slice(u.end);
    return out;
}

export interface SelectorWarning {
    selector: string;
    name: string;
}

/** Selectors in the replace string's `<style>` blocks that name the page around the message. */
export function unreachableSelectors(text: string, sources: StyleSources = findStyleSources(text)): SelectorWarning[] {
    const out: SelectorWarning[] = [];
    const ownClasses = new Set<string>();
    for (const m of text.matchAll(/\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
        for (const name of (m[1] ?? m[2] ?? m[3] ?? '').split(/\s+/)) if (name) ownClasses.add(name);
    }
    for (const block of sources.blocks) {
        for (const rule of parseStyleSheet(sources.masked.slice(block.cssStart, block.cssEnd), block.cssStart)) {
            // Keyframe steps and @font-face aren't selectors.
            if (rule.atRules.some((a) => /keyframes/i.test(a)) || rule.selector.startsWith('@')) continue;
            for (const part of splitSelectorList(text.slice(rule.selectorStart, rule.selectorEnd))) {
                const name = unreachableName(part, ownClasses);
                if (name) out.push({ selector: part, name });
            }
        }
    }
    return out;
}
