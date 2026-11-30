// Knob controls for CSS values in a replace string, and the editor's Knobs tab.

import { useEffect, useMemo, useRef, useState } from 'react';
import { formatColor, formatNumber, parseColor, sliderRange, toHex, type Knob, type RegexScript, type Rgba } from '../core/index.ts';
import { byDeclaration, groupKey, groupLabel, knobsOf, type EditPhase, type KnobEdit } from './knob-list.ts';

/** A color picker with an alpha slider. */
/** A color picker with an alpha slider. Picks report as a drag, and closing the picker ends it. */
export function ColorPicker({ color, onEdit, label = 'Color' }: { color: Rgba; onEdit: (c: Rgba, phase: EditPhase) => void; label?: string }) {
    const picker = useRef<HTMLInputElement>(null);
    const alpha = color.a;
    // React's onChange is the input event. The native change event marks the end of a pick.
    useEffect(() => {
        const el = picker.current;
        if (!el) return;
        const end = () => onEdit({ ...parseColor(el.value)!, a: alpha }, 'end');
        el.addEventListener('change', end);
        return () => el.removeEventListener('change', end);
    }, [onEdit, alpha]);
    return (
        <>
            <input ref={picker} type="color" aria-label={label} value={toHex(color, false)} onChange={(e) => onEdit({ ...parseColor(e.target.value)!, a: alpha }, 'drag')} />
            <Slider label={`${label} alpha`} value={Math.round(alpha * 100) / 100} min={0} max={1} step={0.01} onEdit={(a, phase) => onEdit({ ...color, a }, phase)} />
        </>
    );
}

function ColorKnob({ knob, onEdit }: { knob: Knob; onEdit: (text: string, phase: EditPhase) => void }) {
    const color = knob.color ?? parseColor(knob.text) ?? { r: 0, g: 0, b: 0, a: 1 };
    return (
        <span className="knob-color">
            <ColorPicker color={color} onEdit={(c, phase) => onEdit(formatColor(c, knob.text), phase)} />
            <TextValue knob={knob} onEdit={(text) => onEdit(text, 'commit')} />
        </span>
    );
}

/** A range slider that reports drags and their end. Keys and clicks without a drag are one step. */
export function Slider({ value, min, max, step, label, onEdit }: { value: number; min: number; max: number; step: number; label: string; onEdit: (v: number, phase: EditPhase) => void }) {
    const dragging = useRef(false);
    const [draft, setDraft] = useState<number | null>(null);
    const shown = draft ?? value;
    const end = () => {
        if (!dragging.current) return;
        dragging.current = false;
        onEdit(shown, 'end');
        setDraft(null);
    };
    return (
        <input
            type="range"
            aria-label={label}
            min={Math.min(min, shown)}
            max={Math.max(max, shown)}
            step={step}
            value={shown}
            onPointerDown={(e) => {
                dragging.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerUp={end}
            onLostPointerCapture={end}
            onChange={(e) => {
                const v = Number(e.target.value);
                if (dragging.current) {
                    setDraft(v);
                    onEdit(v, 'drag');
                } else onEdit(v, 'commit');
            }}
        />
    );
}

/** A text field that commits on Enter or when it loses focus. */
/** Text typed into a field, kept until the value it was typed over changes. */
function useTypedText(value: string): [string, (text: string) => void] {
    const [typed, setTyped] = useState({ text: value, over: value });
    if (typed.over !== value) {
        setTyped({ text: value, over: value });
        return [value, (text) => setTyped({ text, over: value })];
    }
    return [typed.text, (text) => setTyped({ text, over: value })];
}

function TextValue({ knob, onEdit, label = 'Value' }: { knob: Pick<Knob, 'text'>; onEdit: (text: string) => void; label?: string }) {
    const [draft, setDraft] = useTypedText(knob.text);
    const commit = () => {
        if (draft !== knob.text) onEdit(draft);
    };
    return (
        <input
            className="knob-text"
            aria-label={label}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
                if (e.key === 'Enter') commit();
                if (e.key === 'Escape') setDraft(knob.text);
            }}
        />
    );
}

/** A number with an optional unit: slider and number field. */
function NumberKnob({ knob, onEdit }: { knob: Knob; onEdit: (text: string, phase: EditPhase) => void }) {
    const value = knob.number ?? 0;
    const unit = knob.unit ?? '';
    const range = useMemo(() => sliderRange(knob.property, value, knob.unit ?? null), [knob.property, knob.unit, knob.start]); // eslint-disable-line react-hooks/exhaustive-deps
    const write = (n: number, phase: EditPhase) => onEdit(`${formatNumber(n, knob.text)}${unit}`, phase);
    const [draft, setDraft] = useTypedText(String(value));
    return (
        <span className="knob-number">
            <Slider label={`${knob.property} slider`} value={value} min={range.min} max={range.max} step={range.step} onEdit={write} />
            <input
                type="number"
                aria-label={knob.property}
                step={range.step}
                value={draft}
                onChange={(e) => {
                    setDraft(e.target.value);
                    if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) write(Number(e.target.value), 'commit');
                }}
            />
            {unit && <span className="knob-unit">{unit}</span>}
        </span>
    );
}

export function KnobControl({ knob, onEdit }: { knob: Knob; onEdit: (text: string, phase: EditPhase) => void }) {
    switch (knob.kind) {
        case 'color':
            return <ColorKnob knob={knob} onEdit={onEdit} />;
        case 'length':
        case 'number':
            return <NumberKnob knob={knob} onEdit={onEdit} />;
        case 'keyword':
            return (
                <select aria-label={knob.property} value={knob.text.toLowerCase()} onChange={(e) => onEdit(e.target.value, 'commit')}>
                    {knob.options!.map((o) => (
                        <option key={o} value={o}>
                            {o}
                        </option>
                    ))}
                </select>
            );
        default:
            return <TextValue knob={knob} onEdit={(text) => onEdit(text, 'commit')} />;
    }
}

/** One declaration's row: the property, then a control for each of its knobs. */
export function DeclarationRow({
    knobs,
    indexOf,
    onEdit,
    overridden = false,
    fromMessageOnly = false,
}: {
    knobs: Knob[];
    indexOf: (k: Knob) => number;
    onEdit: KnobEdit;
    overridden?: boolean;
    /** Show values from the message without controls, as the Element panel does. */
    fromMessageOnly?: boolean;
}) {
    const first = knobs[0]!;
    return (
        <li className={`knob-row${overridden ? ' overridden' : ''}`} data-testid="knob-row" data-property={first.property}>
            <span className="knob-property" title={overridden ? 'Another rule wins for this property' : undefined}>
                {first.property}
            </span>
            <span className="knob-controls">
                {knobs.map((k) =>
                    fromMessageOnly && k.fromMessage ? (
                        <span key={k.start} className="knob-locked">
                            <code>{k.text}</code> <span className="hint">From the message</span>
                        </span>
                    ) : (
                        <span key={k.start} className="knob" data-kind={k.kind} data-value={k.text}>
                            <KnobControl knob={k} onEdit={(text, phase) => onEdit(indexOf(k), text, phase)} />
                            {k.note && !fromMessageOnly && <span className="knob-note">{k.note}</span>}
                        </span>
                    ),
                )}
                {first.important && <span className="hint">!important</span>}
            </span>
        </li>
    );
}

/** The editor's Knobs tab: every knob in the script, grouped by element and by selector. */
export function KnobsTab({ script, onEdit }: { script: RegexScript; onEdit: KnobEdit }) {
    const knobs = knobsOf(script);
    const [filter, setFilter] = useState('');
    const index = useMemo(() => new Map(knobs.map((k, i) => [k, i])), [knobs]);
    const groups = useMemo(() => {
        const map = new Map<string, Knob[]>();
        const q = filter.trim().toLowerCase();
        for (const k of knobs) {
            if (q && !`${groupLabel(k)} ${k.property} ${k.text}`.toLowerCase().includes(q)) continue;
            const key = groupKey(k);
            map.set(key, [...(map.get(key) ?? []), k]);
        }
        return [...map.values()];
    }, [knobs, filter]);
    if (!knobs.length) return <p className="hint">This script's replace string has no style attributes or style blocks.</p>;
    const open = knobs.length <= 80 || filter.trim() !== '';
    return (
        <div className="knobs-tab">
            <input type="search" placeholder="Filter by selector, property, or value" aria-label="Filter knobs" value={filter} onChange={(e) => setFilter(e.target.value)} />
            <p className="hint">
                {knobs.length} {knobs.length === 1 ? 'value' : 'values'} in {groups.length} {groups.length === 1 ? 'group' : 'groups'}
            </p>
            {groups.map((g) => (
                <details key={groupKey(g[0]!)} className="knob-group" open={open} data-testid="knob-group">
                    <summary>
                        <code>{groupLabel(g[0]!)}</code>
                    </summary>
                    <ul className="knob-list">
                        {byDeclaration(g).map((d) => (
                            <DeclarationRow key={d[0]!.start} knobs={d} indexOf={(k) => index.get(k) ?? -1} onEdit={onEdit} />
                        ))}
                    </ul>
                </details>
            ))}
        </div>
    );
}
