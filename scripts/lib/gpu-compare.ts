// Snapshots of costly and cheap animations, and the comparison that looks for the cause.
//
// Each snapshot becomes a flat list of items (`layer.own = true`, `ancestor.backdrop-filter =
// blur(10px)`). An item whose value is the same for every costly animation and different for
// every cheap one is a candidate cause.

import {
    LAYER_DEFAULTS,
    type Ancestor,
    type InventoryItem,
    type LayerInfo,
    type PageState,
    type TraceSummary,
} from './st-tab.ts';

export interface SubjectSnapshot {
    role: 'costly' | 'cheap';
    animation: InventoryItem;
    layer: LayerInfo | null;
    layerCount: number;
    largestLayers: LayerInfo[];
    trace: TraceSummary | null;
    ancestors: Ancestor[];
    /** GPU use with only this animation running, when measured. */
    gpu: number | null;
}

export interface RunRecord {
    version: 1;
    startedAt: string;
    tab: { title: string; url: string };
    state: PageState;
    options: Record<string, unknown>;
    inventory: {
        total: number;
        endless: number;
        endlessInOlder: number;
        domCount: number;
        gates: unknown[];
        items: InventoryItem[];
    };
    search: unknown;
    snapshots: SubjectSnapshot[];
}

export interface Candidate {
    item: string;
    costly: string;
    cheap: string[];
}

const isDefault = (prop: string, value: string) => (LAYER_DEFAULTS[prop] ?? []).includes(value.trim());

/** A subject's snapshot as flat items. */
export function features(s: SubjectSnapshot, state?: PageState): Record<string, string> {
    const f: Record<string, string> = {};
    const a = s.animation;
    f['animation.properties'] = a.properties.join(', ');
    f['animation.onCompositor'] = String(a.compositor.onCompositor);
    f['animation.unsupported'] = [...a.compositor.unsupported].sort().join(', ');
    f['animation.duration'] = String(a.duration);
    f['animation.iterations'] = String(a.iterations);
    f['element.size'] = `${a.width}x${a.height}`;
    f['element.visibleInChat'] = String(a.visibleInChat);
    f['element.rendered'] = String(a.rendered);
    f['message.inMessage'] = String(a.mesid !== null);
    f['message.last'] = String(a.lastMessage);
    f['message.unmatchedGate'] = String(a.gate !== null);
    if (s.layer) {
        f['layer.own'] = String(s.layer.own);
        f['layer.reasons'] = [...s.layer.compositingReasons].sort().join(', ');
        f['layer.size'] = `${s.layer.width}x${s.layer.height}`;
        const frames = s.trace?.frames ?? 0;
        const perSecond = s.layer.paints / Math.max(1, s.trace?.seconds ?? 4);
        f['layer.repaints'] =
            perSecond === 0 ? 'never' : frames > 0 && perSecond >= frames / 2 ? 'most frames' : 'sometimes';
    }
    if (s.trace) {
        f['trace.invalidation'] = s.trace.invalidations[0]
            ? `${s.trace.invalidations[0].event}: ${s.trace.invalidations[0].reason}`
            : 'none';
        f['trace.paints'] = s.trace.paint > 0.5 ? 'yes' : 'no';
    }
    const [self, ...up] = s.ancestors;
    if (self) for (const [prop, value] of Object.entries(self.values)) f[`element.${prop}`] = value;
    const props = new Set(s.ancestors.flatMap((x) => Object.keys(x.values)));
    for (const prop of props) {
        const set = up.filter((x) => !isDefault(prop, x.values[prop] ?? ''));
        f[`ancestor.${prop}`] = [...new Set(set.map((x) => x.values[prop]!))].sort().join(' | ') || '(none)';
        f[`ancestor.${prop}.nearest`] = set[0]?.label ?? '(none)';
    }
    if (state) {
        f['page.devicePixelRatio'] = String(state.devicePixelRatio);
        f['page.window'] = `${state.window.width}x${state.window.height}`;
        f['page.theme'] = String(state.theme);
        f['page.blurStrength'] = String(state.blurStrength);
        f['page.reducedMotion'] = String(state.reducedMotion.setting ?? state.reducedMotion.system);
        f['page.bodyClasses'] = state.bodyClasses.join(' ');
    }
    return f;
}

/** Items that are the same for every costly subject and different for every cheap one. */
export function compareSnapshots(subjects: { snapshot: SubjectSnapshot; state?: PageState }[]): Candidate[] {
    const costly = subjects.filter((s) => s.snapshot.role === 'costly').map((s) => features(s.snapshot, s.state));
    const cheap = subjects.filter((s) => s.snapshot.role === 'cheap').map((s) => features(s.snapshot, s.state));
    if (costly.length === 0 || cheap.length === 0) return [];
    const keys = new Set(costly.flatMap((f) => Object.keys(f)));
    const out: Candidate[] = [];
    for (const key of [...keys].sort()) {
        const value = costly[0]![key];
        if (value === undefined || costly.some((f) => f[key] !== value)) continue;
        const others = cheap.map((f) => f[key] ?? '(missing)');
        if (others.every((v) => v !== value)) out.push({ item: key, costly: value, cheap: others });
    }
    return out;
}

/** Every subject from a list of runs, with its run's page state. */
export function subjectsOf(runs: RunRecord[]): { snapshot: SubjectSnapshot; state: PageState }[] {
    return runs.flatMap((r) => r.snapshots.map((snapshot) => ({ snapshot, state: r.state })));
}
