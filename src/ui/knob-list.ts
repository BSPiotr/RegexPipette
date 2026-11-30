// Knob lists for the UI: knobs per script, cached, and their grouping.

import { findColors, findKnobs, type ColorUse, type Knob, type RegexScript, type Rgba } from '../core/index.ts';
import type { Entry } from './suite.ts';

/** How an edit arrived: one step, a step in a drag, or the end of a drag. */
export type EditPhase = 'commit' | 'drag' | 'end';

export type KnobEdit = (knobIndex: number, text: string, phase: EditPhase) => void;

const knobCache = new WeakMap<RegexScript, Knob[]>();

/** The knobs of a script, cached per script object. */
export function knobsOf(script: RegexScript): Knob[] {
    let knobs = knobCache.get(script);
    if (!knobs) {
        knobs = typeof script.replaceString === 'string' ? findKnobs(script.replaceString) : [];
        knobCache.set(script, knobs);
    }
    return knobs;
}

const colorCache = new WeakMap<RegexScript, ColorUse[]>();

/** The colors in a script's CSS, cached per script object. */
export function colorsOf(script: RegexScript): ColorUse[] {
    let colors = colorCache.get(script);
    if (!colors) {
        colors = typeof script.replaceString === 'string' ? findColors(script.replaceString) : [];
        colorCache.set(script, colors);
    }
    return colors;
}

/** Groups knobs by declaration, keeping text order. */
export function byDeclaration(knobs: Knob[]): Knob[][] {
    const out: Knob[][] = [];
    for (const k of knobs) {
        const last = out.at(-1);
        if (last && last[0]!.declStart === k.declStart) last.push(k);
        else out.push([k]);
    }
    return out;
}

export function groupKey(k: Knob): string {
    return k.owner.type === 'inline' ? `i:${k.owner.tagStart}` : `r:${k.owner.blockStart}:${k.owner.ruleIndex}`;
}

export function groupLabel(k: Knob): string {
    if (k.owner.type === 'inline') {
        const o = k.owner;
        return `<${o.tag}${o.id ? `#${o.id}` : ''}${o.classes.map((c) => `.${c}`).join('')}> style`;
    }
    return [...k.owner.atRules, k.owner.selector].join(' › ');
}


export interface SuiteColor {
    key: string;
    color: Rgba;
    /** How the color is written, most used first. */
    texts: string[];
    count: number;
    /** Uses per script, in list order. */
    scripts: { uid: string; name: string; count: number }[];
}

export function suiteColors(entries: Entry[]): SuiteColor[] {
    const byKey = new Map<string, { color: Rgba; texts: Map<string, number>; count: number; scripts: Map<string, { uid: string; name: string; count: number }> }>();
    for (const entry of entries) {
        for (const use of colorsOf(entry.script)) {
            let item = byKey.get(use.key);
            if (!item) byKey.set(use.key, (item = { color: use.color, texts: new Map(), count: 0, scripts: new Map() }));
            item.count++;
            item.texts.set(use.text, (item.texts.get(use.text) ?? 0) + 1);
            const s = item.scripts.get(entry.uid) ?? { uid: entry.uid, name: entry.script.scriptName || 'Untitled script', count: 0 };
            s.count++;
            item.scripts.set(entry.uid, s);
        }
    }
    return [...byKey]
        .map(([key, item]) => ({
            key,
            color: item.color,
            texts: [...item.texts].sort((a, b) => b[1] - a[1]).map(([t]) => t),
            count: item.count,
            scripts: [...item.scripts.values()],
        }))
        .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** Which uses a Colors change touches: one script's, or the whole suite's. */
export type ColorScope = { kind: 'script'; uid: string } | { kind: 'everywhere' };
