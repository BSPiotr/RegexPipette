// Text output of `npm run gpu-watch`: the console summary and the Markdown report saved with each run.

import type { Candidate, RunRecord, SubjectSnapshot } from './gpu-compare.ts';
import type { SearchResult, SearchStep } from './gpu-search.ts';
import { LAYER_DEFAULTS, type Inventory, type InventoryItem } from './st-tab.ts';

const pct = (n: number | null | undefined) =>
    n === null || n === undefined || !Number.isFinite(n) ? '-' : `${n.toFixed(1)}%`;
const num = (n: number | null | undefined, digits = 1) =>
    n === null || n === undefined || !Number.isFinite(n) ? '-' : n.toFixed(digits);

export function itemLabel(a: InventoryItem): string {
    const where = a.mesid === null ? 'outside messages' : `message ${a.mesid}${a.lastMessage ? ' (last)' : ''}`;
    return `${a.name} on ${shortSelector(a.selector)}${a.pseudo ?? ''}, ${where}`;
}

/** The last 3 parts of a selector path. */
export function shortSelector(selector: string): string {
    const parts = selector.split(' > ');
    return parts.length > 3 ? `… > ${parts.slice(-3).join(' > ')}` : selector;
}

function compositorText(a: InventoryItem): string {
    const c = a.compositor;
    if (c.onCompositor === null) return 'unknown';
    if (c.onCompositor) return 'compositor';
    return `main thread${c.unsupported.length ? ` (${c.unsupported.join(', ')})` : ''}${c.failed ? `, code ${c.failed}` : ''}`;
}

/** Endless animations grouped by name and where they run, for the console. */
export function inventoryLines(inv: Inventory): string[] {
    const endless = inv.items.filter((a) => a.endless);
    const lines = [
        `${inv.items.length} running animations through CDP, ${inv.domCount} through document.getAnimations(). ${endless.length} are endless.`,
        `${inv.endlessInOlder} endless animations run in older messages (not the last one).`,
    ];
    const groups = new Map<string, InventoryItem[]>();
    for (const a of endless) {
        const key = `${a.name}\n${a.mesid === null ? 'page' : 'message'}\n${compositorText(a)}`;
        groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    lines.push(
        '',
        `${'name'.padEnd(28)} ${'where'.padEnd(8)} ${'count'.padStart(5)} ${'older'.padStart(5)} ${'visible'.padStart(7)} ${'gate'.padStart(4)}  runs on`,
    );
    for (const list of [...groups.values()].sort((a, b) => b.length - a.length)) {
        const a = list[0]!;
        const older = list.filter((x) => x.lastMessage === false).length;
        const visible = list.filter((x) => x.visibleInChat).length;
        const gated = list.filter((x) => x.gate).length;
        lines.push(
            `${a.name.slice(0, 28).padEnd(28)} ${(a.mesid === null ? 'page' : 'message').padEnd(8)} ${String(list.length).padStart(5)} ${String(older).padStart(5)} ${String(visible).padStart(7)} ${String(gated).padStart(4)}  ${compositorText(a)}`,
        );
    }
    if (inv.gates.length) {
        lines.push('', 'Rules in messages that stop animations:');
        for (const g of inv.gates) {
            const verdict =
                g.matches === 0
                    ? `matches nothing${g.matchesAsWritten ? `; as written it would match ${g.matchesAsWritten}` : ''}`
                    : `matches ${g.matches}`;
            lines.push(`  ${g.selector}  ${verdict}`);
        }
    }
    return lines;
}

function stepRow(s: SearchStep): string {
    const extra = s.extra ?? {};
    return `| ${s.phase} | ${s.label} | ${s.running} | ${pct(s.value)} | ${s.low ? 'drop' : ''} | ${pct(extra.dwm)} | ${pct(extra.total)} | ${num(extra.frames, 0)} |`;
}

export function searchLines(result: SearchResult, byId: Map<string, InventoryItem>): string[] {
    const name = (id: string) => (byId.get(id) ? itemLabel(byId.get(id)!) : id);
    const lines = [`Baseline ${pct(result.baseline)}, all paused ${pct(result.paused)}.`];
    if (result.kind === 'not-animations') {
        lines.push('Pausing every animation does not lower GPU use, so animations are not the cause.');
        return lines;
    }
    if (result.keys.length === 1) lines.push(`The costly animation: ${name(result.keys[0]!)}.`);
    else
        lines.push(
            `No single animation explains the load. The smallest set that does${result.partial ? ' (the search ran out of steps)' : ''}:`,
            ...result.keys.map((k) => `  - ${name(k)}`),
        );
    if (result.halving) {
        lines.push(`Halving ended on ${name(result.halving)}. Confirm rounds, paused then resumed:`);
        result.confirm.forEach((c, i) => lines.push(`  ${i + 1}. ${pct(c.paused)} -> ${pct(c.resumed)}`));
        if (result.alone !== null) lines.push(`With only that one running: ${pct(result.alone)}.`);
    }
    const gap = result.baseline - result.paused;
    if (gap < 10 || !result.confirmed) {
        lines.push(
            `Treat this answer with care: the gap between all running and all paused is ${gap.toFixed(1)} points${result.confirmed ? '' : ", and pausing the halving's answer did not lower the load in most confirm rounds"}.`,
            'When any one of several animations keeps the browser drawing every frame, pausing a single one changes little, and runs can end on different animations.',
            'Run again with --window 8 and --repeat 3, and test whole groups with --try.',
        );
    }
    return lines;
}

function subjectSection(s: SubjectSnapshot): string[] {
    const a = s.animation;
    const out = [
        `### ${s.role === 'costly' ? 'Costly' : 'Cheap'}: ${a.name}`,
        '',
        `- element: \`${a.selector}${a.pseudo ?? ''}\`, ${a.width}x${a.height} px, ${a.visibleInChat ? 'visible in #chat' : 'not visible in #chat'}`,
        `- message: ${a.mesid === null ? 'none' : `${a.mesid}${a.lastMessage ? ', the last one' : ', an older one'}`}${a.gate ? `; a gate rule exists but doesn't match: \`${a.gate}\`` : ''}`,
        `- keyframes change: ${a.properties.join(', ') || '-'}; ${a.duration} ms, ${a.iterations} iterations; runs on ${compositorText(a)}`,
        `- GPU use with only this running: ${pct(s.gpu)}`,
    ];
    if (s.layer)
        out.push(
            `- layer: ${s.layer.own ? 'its own' : `painted into ${s.layer.owner}`}, ${s.layer.width}x${s.layer.height}, ${s.layer.paints} paints in the measurement, reasons: ${s.layer.compositingReasons.join(', ') || 'none'}`,
        );
    out.push(`- layers on the page: ${s.layerCount}`);
    if (s.trace) {
        const t = s.trace;
        out.push(
            `- trace: ${num(t.frames, 0)} frames/s, paint ${num(t.paint)} ms/s, raster ${num(t.raster)} ms/s, GPU thread ${num(t.gpu)} ms/s, ${t.paintAreaPerFrame} px² repainted per frame`,
        );
        if (t.painted.length)
            out.push(
                `- painted: ${t.painted.map((p) => `${p.node} (layer ${p.layerId ?? '-'}, ${p.count}x, ${Math.round(p.area)} px²)`).join('; ')}`,
            );
        if (t.invalidations.length)
            out.push(
                `- invalidated by: ${t.invalidations.map((i) => `${i.event} ${i.reason} on ${i.node} (${i.count}x)`).join('; ')}`,
            );
    }
    const set = s.ancestors.flatMap((x) =>
        Object.entries(x.values)
            .filter(([p, v]) => !isDefaultValue(p, v))
            .map(([p, v]) => `${x.label} ${p}: ${v}`),
    );
    if (set.length) out.push('- set on the element and its ancestors:', ...set.map((l) => `  - \`${l}\``));
    return out;
}

const isDefaultValue = (p: string, v: string) => (LAYER_DEFAULTS[p] ?? []).includes(v.trim());

export function runMarkdown(run: RunRecord, result: SearchResult, inv: Inventory): string {
    const byId = new Map(inv.items.map((a) => [a.id, a]));
    const st = run.state;
    const lines = [
        `# GPU watch run, ${run.startedAt}`,
        '',
        `Tab: ${run.tab.title} (${run.tab.url})`,
        '',
        '## Result',
        '',
        ...searchLines(result, byId),
        '',
        '## Page',
        '',
        `- window ${st.window.width}x${st.window.height}, device pixel ratio ${st.devicePixelRatio}`,
        `- #chat: scroll ${st.chat?.scrollTop ?? '-'} of ${st.chat?.scrollHeight ?? '-'}, ${st.chat?.clientHeight ?? '-'} px high, ${st.chat?.width ?? '-'} px wide; #sheld ${st.sheldWidth ?? '-'} px; chat width setting ${st.chatWidthSetting ?? '-'}`,
        `- theme ${st.theme ?? '-'}, Blur Strength ${st.blurStrength ?? '-'}, reduced motion ${st.reducedMotion.setting ?? '-'} (system ${st.reducedMotion.system})`,
        `- body classes: ${st.bodyClasses.join(' ') || '-'}`,
        `- extensions loaded: ${st.extensions.loaded.join(', ') || '-'}; disabled: ${st.extensions.disabled.join(', ') || '-'}`,
        `- ${st.messages} messages in the page`,
        '',
        '## Animations',
        '',
        '```',
        ...inventoryLines(inv),
        '```',
        '',
        '## Search steps',
        '',
        '| phase | step | running | GPU | | dwm | total | frames/s |',
        '|---|---|---:|---:|---|---:|---:|---:|',
        ...result.steps.map(stepRow),
        '',
        '## Snapshots',
        '',
        ...run.snapshots.flatMap((s) => [...subjectSection(s), '']),
    ];
    if (run.snapshots[0]?.largestLayers.length) {
        lines.push('### Largest layers', '');
        for (const l of run.snapshots[0].largestLayers)
            lines.push(
                `- ${l.owner}: ${l.width}x${l.height}, ${l.paints} paints, ${l.compositingReasons.join(', ') || 'no reasons'}`,
            );
        lines.push('');
    }
    return lines.join('\n');
}

export function compareMarkdown(candidates: Candidate[], runs: RunRecord[]): string {
    const lines = ['# GPU watch comparison', '', `${runs.length} runs.`, ''];
    for (const [i, r] of runs.entries()) {
        const costly = r.snapshots.filter((s) => s.role === 'costly').map((s) => itemLabel(s.animation));
        lines.push(
            `- run ${i + 1} (${r.startedAt}): ${costly.join('; ') || 'nothing found'}; ${r.inventory.endlessInOlder} endless animations in older messages`,
        );
    }
    lines.push('', '## Candidate cause', '');
    if (candidates.length === 0)
        lines.push('No snapshot item is the same for every costly animation and different for every cheap one.');
    else {
        lines.push('| item | costly | cheap |', '|---|---|---|');
        for (const c of candidates) lines.push(`| ${c.item} | ${c.costly} | ${c.cheap.join(' / ')} |`);
    }
    return lines.join('\n') + '\n';
}
