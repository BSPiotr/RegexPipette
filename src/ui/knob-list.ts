// Knob lists for the UI: knobs per script, cached, and their grouping.

import { findKnobs, type Knob, type RegexScript } from '../core/index.ts';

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

