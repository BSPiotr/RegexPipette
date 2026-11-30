// The Variants panel below the preview: the suite's match counts on the message and on each
// saved variant, side by side, so a script that stops matching when the model gets a delimiter
// wrong stands out.

import { useState } from 'react';
import type { LibraryEntry } from '../core/index.ts';
import type { MessageVariant } from './model.ts';
import type { AsyncValue } from './ScriptEditor.tsx';
import { variantRows, type VariantRuns } from './variants.ts';

export interface VariantsPanelProps {
    variants: MessageVariant[];
    open: boolean;
    onToggle: () => void;
    runs: AsyncValue<VariantRuns>;
    /** The column whose text the message shows now: 0 for the original, or a variant's column. -1 for other text. */
    current: number;
    /** Shows a column's text in the message, 0 for the original, and opens the script in the editor. */
    onOpen: (column: number, uid: string | null) => void;
    onDelete: (variant: number) => void;
    library: LibraryEntry[];
    libraryEntryId: string | null;
    onUseAsSample: (entryId: string, variant: number) => void;
}

export function VariantsPanel(props: VariantsPanelProps) {
    const { variants, open, runs } = props;
    const [sampleTarget, setSampleTarget] = useState<string>('');
    const target = props.library.some((e) => e.id === sampleTarget) ? sampleTarget : (props.libraryEntryId ?? props.library[0]?.id ?? '');
    const columns = ['Original', ...variants.map((v) => v.name)];
    const rows = runs.state === 'done' ? variantRows(runs.value) : [];
    return (
        <section className="variants-panel" aria-label="Variants">
            <div className="animations-head">
                <button type="button" className="link" aria-expanded={open} onClick={props.onToggle}>
                    {open ? '▾' : '▸'} Variants
                </button>
                <span className="hint" data-testid="variant-count">
                    {variants.length === 0 ? 'Edit the message and use Save as variant to compare versions.' : `${variants.length} saved for this message`}
                </span>
            </div>
            {open && variants.length > 0 && (
                <>
                    <ul className="variant-list">
                        {variants.map((v, i) => (
                            <li key={v.name} data-testid="variant" data-name={v.name}>
                                <button type="button" className="link" aria-current={props.current === i + 1} onClick={() => props.onOpen(i + 1, null)}>
                                    {v.name}
                                </button>{' '}
                                <button
                                    type="button"
                                    disabled={!target}
                                    title="Copy this variant's text into the sample text of the library entry chosen on the right"
                                    onClick={() => props.onUseAsSample(target, i)}
                                >
                                    Use as sample
                                </button>{' '}
                                <button type="button" className="link" onClick={() => props.onDelete(i)}>
                                    Delete
                                </button>
                            </li>
                        ))}
                    </ul>
                    {props.library.length > 0 && (
                        <label className="hint">
                            Library entry for <code>Use as sample</code>{' '}
                            <select aria-label="Library entry" value={target} onChange={(e) => setSampleTarget(e.target.value)}>
                                {props.library.map((e) => (
                                    <option key={e.id} value={e.id}>
                                        {e.name}
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    {runs.state === 'running' && <p className="hint">Running the suite on each variant…</p>}
                    {runs.state === 'failed' && <p className="hint">The runs stopped: {runs.error}</p>}
                    {runs.state === 'done' && rows.length === 0 && <p className="hint">No script matches in the message or its variants.</p>}
                    {runs.state === 'done' && rows.length > 0 && (
                        <table className="variants-table" data-testid="variants-table">
                            <thead>
                                <tr>
                                    <th>Script</th>
                                    {columns.map((c, k) => (
                                        <th key={k} aria-current={props.current === k}>
                                            {c}
                                        </th>
                                    ))}
                                </tr>
                            </thead>
                            <tbody>
                                {rows.map((row) => {
                                    const entry = runs.value.entries[row.index];
                                    const name = entry?.script.scriptName || 'Untitled script';
                                    return (
                                        <tr key={row.index} data-testid="variant-row" data-name={name}>
                                            <td>{name}</td>
                                            {row.counts.map((n, k) => {
                                                // A script that matches in the message and stops matching in a variant.
                                                const dropped = k > 0 && row.counts[0]! > 0 && n === 0;
                                                return (
                                                    <td key={k} className={dropped ? 'dropped' : undefined} data-dropped={dropped ? '' : undefined}>
                                                        <button
                                                            type="button"
                                                            className="link"
                                                            data-testid="variant-cell"
                                                            data-column={columns[k]}
                                                            title={`Show ${k === 0 ? 'the original message' : `the variant ${columns[k]}`} and open ${name}`}
                                                            onClick={() => props.onOpen(k, entry?.uid ?? null)}
                                                        >
                                                            {n}
                                                        </button>
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </>
            )}
        </section>
    );
}
