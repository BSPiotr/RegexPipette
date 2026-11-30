// The step view: each script that changed the text, one at a time, with a diff of its input and
// output beside the rendered Display result at that step.

import type { DiffRow, Segment, StepDiff } from '../core/index.ts';
import type { AppliedTheme, FrameMessage, WidthPreset } from '../render/index.ts';
import { PreviewFrame } from './PreviewFrame.tsx';
import type { AsyncValue } from './ScriptEditor.tsx';

export interface Step {
    /** The script's place in the list. */
    index: number;
    uid: string | undefined;
    name: string;
    input: string;
    output: string;
}

export interface StepViewProps {
    steps: Step[];
    /** Position in `steps`. */
    at: number;
    onMove: (at: number) => void;
    /** The script `Show step` asked for, when it changed nothing and the view shows the next step that did. */
    unchanged: { index: number; name: string } | null;
    diff: AsyncValue<StepDiff>;
    /** The step's output rendered for Display, or null for the other targets. */
    message: FrameMessage | null;
    showRender: boolean;
    theme: AppliedTheme;
    width: WidthPreset;
    onOpenScript: (uid: string) => void;
}

function SegmentSpan({ s }: { s: Segment }) {
    if (s.kind === 'elided') return <span className="diff-elided">{` … ${s.count} unchanged characters … `}</span>;
    if (s.kind === 'same') return <>{s.text}</>;
    return <mark className={`diff-char-${s.kind}`}>{s.text}</mark>;
}

function Row({ row }: { row: DiffRow }) {
    if (row.kind === 'fold') return <div className="diff-fold">{`${row.count} unchanged ${row.count === 1 ? 'line' : 'lines'}`}</div>;
    if (row.kind === 'same') return <div className="diff-same">{row.text || ' '}</div>;
    return (
        <div className={`diff-${row.kind}`}>
            <span className="diff-mark">{row.kind === 'added' ? '+' : '−'}</span>
            {row.segments.length ? row.segments.map((s, i) => <SegmentSpan key={i} s={s} />) : ' '}
        </div>
    );
}

export function StepView(props: StepViewProps) {
    const { steps, at, diff } = props;
    const step = steps[at];
    if (!step) return <p className="empty">No script changed this message.</p>;
    return (
        <div className="step-view" data-testid="step-view">
            <div className="step-bar">
                <button type="button" aria-label="Previous step" disabled={at === 0} onClick={() => props.onMove(at - 1)}>
                    ‹
                </button>
                <input
                    type="range"
                    aria-label="Step"
                    min={0}
                    max={steps.length - 1}
                    value={at}
                    onChange={(e) => props.onMove(Number(e.target.value))}
                />
                <button type="button" aria-label="Next step" disabled={at === steps.length - 1} onClick={() => props.onMove(at + 1)}>
                    ›
                </button>
                <span data-testid="step-position">
                    Step {at + 1} of {steps.length}
                </span>
                {step.uid ? (
                    <button type="button" className="link" data-testid="step-script" title="Select this script in the list" onClick={() => props.onOpenScript(step.uid!)}>
                        #{step.index} {step.name || 'Untitled script'}
                    </button>
                ) : (
                    <span data-testid="step-script">
                        #{step.index} {step.name}
                    </span>
                )}
                {diff.state === 'done' && (
                    <span className="hint" data-testid="step-stats" data-ms={diff.value.ms.toFixed(1)}>
                        {diff.value.rows ? `+${diff.value.added} −${diff.value.removed} lines` : ''}
                    </span>
                )}
            </div>
            {props.unchanged && (
                <p className="hint" data-testid="step-unchanged">
                    #{props.unchanged.index} {props.unchanged.name} changed nothing in this message. This is the next script that did.
                </p>
            )}
            <div className={`step-body${props.showRender ? '' : ' text-only'}`}>
                <div className="step-diff" data-testid="step-diff">
                    {diff.state === 'running' && <p className="hint">Comparing…</p>}
                    {diff.state === 'failed' && <p className="hint">The diff stopped: {diff.error}</p>}
                    {diff.state === 'done' &&
                        (diff.value.rows ? (
                            <pre className="diff">
                                {diff.value.rows.map((r, i) => (
                                    <Row key={i} row={r} />
                                ))}
                            </pre>
                        ) : (
                            <p className="hint" data-testid="step-note">
                                This diff would take more than 200 ms, so it's left out. The render beside it shows the result.
                            </p>
                        ))}
                </div>
                {props.showRender && (
                    <div className="step-render">
                        <PreviewFrame message={props.message} theme={props.theme} width={props.width} scale={0.5} title="Step preview" />
                    </div>
                )}
            </div>
        </div>
    );
}
