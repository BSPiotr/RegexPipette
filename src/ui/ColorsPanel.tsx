// The Colors panel: every distinct color in the suite's CSS, with its uses, and a picker that
// changes it in one script or everywhere.

import { useMemo, useState } from 'react';
import { colorKey, toHex, type Rgba } from '../core/index.ts';
import { ColorPicker } from './Knobs.tsx';
import { suiteColors, type ColorScope, type EditPhase, type SuiteColor } from './knob-list.ts';
import type { Entry } from './suite.ts';

/** A swatch over a checkerboard, so alpha shows. */
function Swatch({ color }: { color: Rgba }) {
    return (
        <span className="swatch-chip">
            <span style={{ background: `rgba(${Math.round(color.r)}, ${Math.round(color.g)}, ${Math.round(color.b)}, ${color.a})` }} />
        </span>
    );
}

export function ColorsPanel({
    entries,
    openUid,
    onEdit,
    onOpenScript,
    onClose,
}: {
    entries: Entry[];
    /** The script open in the editor, the default for `This script only`. */
    openUid: string | null;
    /** Changes every use of the color `key` in scope to `color`. */
    onEdit: (key: string, color: Rgba, scope: ColorScope, phase: EditPhase) => void;
    onOpenScript: (uid: string) => void;
    onClose: () => void;
}) {
    const colors = useMemo(() => suiteColors(entries), [entries]);
    // The color being changed. It keeps its first key during a drag, while the list already shows the new color.
    const [editing, setEditing] = useState<{ key: string; color: Rgba; item: SuiteColor; scope: ColorScope } | null>(null);
    const total = colors.reduce((n, c) => n + c.count, 0);

    const pick = (item: SuiteColor) => {
        const own = item.scripts.find((s) => s.uid === openUid) ?? item.scripts[0]!;
        setEditing({ key: item.key, color: item.color, item, scope: item.scripts.length === 1 ? { kind: 'script', uid: own.uid } : { kind: 'everywhere' } });
    };
    const change = (color: Rgba, phase: EditPhase) => {
        if (!editing) return;
        onEdit(editing.key, color, editing.scope, phase);
        // Once a change is in, later changes start from the new color.
        setEditing({ ...editing, color, ...(phase === 'drag' ? {} : { key: colorKey(color) }) });
    };

    return (
        <section className="colors-panel" aria-label="Colors">
            <div className="editor-head">
                <strong className="editor-title">Colors</strong>
                <span className="hint">
                    {colors.length} {colors.length === 1 ? 'color' : 'colors'}, {total} {total === 1 ? 'use' : 'uses'}
                </span>
                <button type="button" onClick={onClose}>
                    Close
                </button>
            </div>
            {colors.length === 0 && <p className="hint">No script's CSS has a color.</p>}
            <div className="swatches" role="list">
                {colors.map((c) => (
                    <button
                        key={c.key}
                        type="button"
                        role="listitem"
                        className="swatch"
                        data-testid="swatch"
                        data-value={c.texts[0]!.toLowerCase()}
                        aria-pressed={editing?.key === c.key}
                        title={`${c.texts.join(', ')}: ${c.count} ${c.count === 1 ? 'use' : 'uses'} in ${c.scripts.length} ${c.scripts.length === 1 ? 'script' : 'scripts'}`}
                        onClick={() => pick(c)}
                    >
                        <Swatch color={c.color} />
                        <span className="swatch-count">{c.count}</span>
                    </button>
                ))}
            </div>
            {editing && (
                <div className="swatch-editor" data-testid="swatch-editor">
                    <p>
                        <Swatch color={editing.color} /> <code>{editing.item.texts.join(', ')}</code> → <code>{toHex(editing.color)}</code>
                    </p>
                    <div className="row">
                        <ColorPicker color={editing.color} onEdit={change} label="New color" />
                    </div>
                    <div className="row" role="radiogroup" aria-label="Change">
                        <label>
                            <input
                                type="radio"
                                name="color-scope"
                                checked={editing.scope.kind === 'script'}
                                onChange={() => {
                                    const own = editing.item.scripts.find((s) => s.uid === openUid) ?? editing.item.scripts[0]!;
                                    setEditing({ ...editing, scope: { kind: 'script', uid: own.uid } });
                                }}
                            />{' '}
                            This script only
                        </label>
                        {editing.scope.kind === 'script' && (
                            <select
                                aria-label="Script"
                                value={editing.scope.uid}
                                onChange={(e) => setEditing({ ...editing, scope: { kind: 'script', uid: e.target.value } })}
                            >
                                {editing.item.scripts.map((s) => (
                                    <option key={s.uid} value={s.uid}>
                                        {s.name} ({s.count})
                                    </option>
                                ))}
                            </select>
                        )}
                        <label>
                            <input type="radio" name="color-scope" checked={editing.scope.kind === 'everywhere'} onChange={() => setEditing({ ...editing, scope: { kind: 'everywhere' } })} /> Everywhere in the suite
                        </label>
                    </div>
                    <ul className="swatch-scripts">
                        {editing.item.scripts.map((s) => (
                            <li key={s.uid}>
                                <button type="button" className="link" onClick={() => onOpenScript(s.uid)}>
                                    {s.name}
                                </button>{' '}
                                <span className="hint">
                                    {s.count} {s.count === 1 ? 'use' : 'uses'}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}
