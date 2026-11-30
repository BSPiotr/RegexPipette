// The Export menu, `Review changes` before a file is written, and the prompt about changes
// that aren't exported.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DiffLine, ReviewChange } from '../core/index.ts';
import { reviewSummary, SCOPE_LABELS, type ExportPlan, type ExportScope } from './export.ts';
import { SOURCE_LABELS, SOURCES, type Source } from './suite.ts';

export interface ExportOption {
    kind: ExportScope['kind'];
    enabled: boolean;
    /** Why the option is off, shown as its tooltip. */
    reason?: string;
}

const MENU_WIDTH = 180;

export function ExportMenu({ options, onPick }: { options: ExportOption[]; onPick: (kind: ExportScope['kind']) => void }) {
    /** Where the open menu sits, from the button's position. null while closed. */
    const [at, setAt] = useState<{ top: number; left: number } | null>(null);
    const open = at !== null;
    const setOpen = (value: boolean) => {
        const rect = button.current?.getBoundingClientRect();
        // The columns scroll and clip their content, so the menu is fixed to the window.
        setAt(value && rect ? { top: rect.bottom + 2, left: Math.max(4, Math.min(rect.left, window.innerWidth - MENU_WIDTH - 4)) } : null);
    };
    const root = useRef<HTMLDivElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (!open) return;
        const close = (e: Event) => {
            if (!root.current?.contains(e.target as Node)) setAt(null);
        };
        // Only a scroll that moves the button closes the menu. Other fields scroll on their
        // own, such as the replace string after a knob edit.
        const scrolled = (e: Event) => {
            const target = e.target as Node | null;
            if (target === document || (target && button.current && target.contains(button.current))) setAt(null);
        };
        window.addEventListener('pointerdown', close);
        window.addEventListener('scroll', scrolled, true);
        return () => {
            window.removeEventListener('pointerdown', close);
            window.removeEventListener('scroll', scrolled, true);
        };
    }, [open]);
    return (
        <div className="menu-root" ref={root}>
            <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
                Export
            </button>
            {at && (
                <div className="menu" role="menu" aria-label="Export" style={{ top: at.top, left: at.left, width: MENU_WIDTH }}>
                    {options.map((o) => (
                        <button
                            key={o.kind}
                            type="button"
                            role="menuitem"
                            disabled={!o.enabled}
                            title={o.enabled ? undefined : o.reason}
                            onClick={() => {
                                setOpen(false);
                                onPick(o.kind);
                            }}
                        >
                            {SCOPE_LABELS[o.kind]}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/** Unchanged lines more than this far from a change are folded. */
const CONTEXT = 2;

function Diff({ lines }: { lines: DiffLine[] }) {
    const near = lines.map((_, i) => lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((l) => l.kind !== 'same'));
    const out: ReactNode[] = [];
    let folded = 0;
    lines.forEach((line, i) => {
        if (line.kind === 'same' && !near[i]) {
            folded++;
            return;
        }
        if (folded) {
            out.push(
                <div key={`f${i}`} className="diff-fold">
                    {folded} unchanged {folded === 1 ? 'line' : 'lines'}
                </div>,
            );
            folded = 0;
        }
        out.push(
            <div key={i} className={`diff-${line.kind}`}>
                <span className="diff-mark">{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}</span>
                {line.text || ' '}
            </div>,
        );
    });
    if (folded) out.push(<div key="f-end" className="diff-fold">{`${folded} unchanged ${folded === 1 ? 'line' : 'lines'}`}</div>);
    return <pre className="diff">{out}</pre>;
}

function ChangeItem({ change }: { change: ReviewChange }) {
    switch (change.kind) {
        case 'added':
            return <li className="review-added">Added at #{change.newIndex}</li>;
        case 'removed':
            return <li className="review-removed">Removed from #{change.oldIndex}</li>;
        case 'moved':
            return (
                <li className="review-moved" data-testid="review-move">
                    Moved from #{change.oldIndex} to #{change.newIndex}
                </li>
            );
        case 'field':
            return (
                <li className="review-field">
                    <strong>{change.label}</strong>
                    {change.diff ? (
                        <Diff lines={change.diff} />
                    ) : (
                        <span>
                            {' '}
                            {change.before} → {change.after}
                        </span>
                    )}
                </li>
            );
    }
}

export function ReviewDialog({
    plan,
    sources,
    onSource,
    onExport,
    onCancel,
}: {
    plan: ExportPlan;
    /** Sources a suite export can pick from. */
    sources: Source[];
    onSource: (source: Source) => void;
    onExport: (fileName: string) => void;
    onCancel: () => void;
}) {
    const [fileName, setFileName] = useState(plan.fileName);
    // A new plan, such as another source, brings its own default name.
    const [planName, setPlanName] = useState(plan.fileName);
    if (planName !== plan.fileName) {
        setPlanName(plan.fileName);
        setFileName(plan.fileName);
    }
    const byScript = new Map<string, { name: string; changes: ReviewChange[] }>();
    for (const c of plan.review.changes) {
        const item = byScript.get(c.key) ?? { name: c.name, changes: [] };
        item.changes.push(c);
        byScript.set(c.key, item);
    }
    return (
        <div className="modal-backdrop">
            <div className="modal review-dialog" role="dialog" aria-label="Review changes">
                <h2>Review changes</h2>
                <p className="review-summary" data-testid="review-summary">
                    {SCOPE_LABELS[plan.scope.kind]}: {reviewSummary(plan.review)}
                </p>
                {plan.scope.kind === 'suite' && (
                    <label>
                        Source{' '}
                        <select value={plan.scope.source} onChange={(e) => onSource(e.target.value as Source)}>
                            {SOURCES.filter((s) => sources.includes(s)).map((s) => (
                                <option key={s} value={s}>
                                    {SOURCE_LABELS[s]}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                <ul className="review-list" aria-label="Changes">
                    {[...byScript].map(([key, item]) => (
                        <li key={key} data-testid="review-script" data-name={item.name}>
                            <strong>{item.name}</strong>
                            <ul>
                                {item.changes.map((c, i) => (
                                    <ChangeItem key={i} change={c} />
                                ))}
                            </ul>
                        </li>
                    ))}
                </ul>
                <label className="file-name">
                    File name <input value={fileName} onChange={(e) => setFileName(e.target.value)} />
                </label>
                <div className="row">
                    <span className="spacer" />
                    <button type="button" onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="button" disabled={!fileName.trim()} onClick={() => onExport(fileName.trim())}>
                        Export
                    </button>
                </div>
            </div>
        </div>
    );
}

export function UnsavedDialog({
    text,
    action,
    onExportFirst,
    onProceed,
    onCancel,
}: {
    text: string;
    /** `Open` or `Clear`, for the question and its button. */
    action: 'Open' | 'Clear';
    onExportFirst: () => void;
    onProceed: () => void;
    onCancel: () => void;
}) {
    return (
        <div className="modal-backdrop">
            <div className="modal unsaved-dialog" role="dialog" aria-label="Unsaved changes">
                <p>
                    {text} {action} anyway?
                </p>
                <div className="row">
                    <button type="button" onClick={onExportFirst}>
                        Export first
                    </button>
                    <button type="button" onClick={onProceed}>
                        {action} anyway
                    </button>
                    <button type="button" onClick={onCancel}>
                        Cancel
                    </button>
                </div>
            </div>
        </div>
    );
}
