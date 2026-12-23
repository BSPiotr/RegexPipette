// The preview: target selector, Raw / Modified switch, Split, widths, and the output itself.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Target } from '../core/index.ts';
import type { AppliedTheme, FrameMessage } from '../render/index.ts';
import type { Session } from './model.ts';
import { FileButton } from './panels.tsx';
import { PreviewFrame, type PipetteProps } from './PreviewFrame.tsx';

const TARGETS: { id: Target; label: string }[] = [
    { id: 'display', label: 'Display' },
    { id: 'prompt', label: 'Prompt' },
    { id: 'saved', label: 'Saved' },
];

function Segmented<T extends string>({
    value,
    options,
    onChange,
    label,
}: {
    value: T;
    options: { id: T; label: string; title?: string }[];
    onChange: (v: T) => void;
    label: string;
}) {
    return (
        <div className="segmented" role="group" aria-label={label}>
            {options.map((o) => (
                <button key={o.id} type="button" aria-pressed={value === o.id} title={o.title} onClick={() => onChange(o.id)}>
                    {o.label}
                </button>
            ))}
        </div>
    );
}

/** The editable `Raw` text: a test copy of the message, kept for this session. */
function RawEditor({
    text,
    edited,
    onEdit,
    onReset,
    onSaveVariant,
}: {
    text: string;
    edited: boolean;
    onEdit: (text: string) => void;
    onReset: () => void;
    onSaveVariant: (name: string) => void;
}) {
    const area = useRef<HTMLTextAreaElement>(null);
    const [name, setName] = useState('');
    // The field grows with its text, so the pane scrolls it, and Split keeps both sides in step.
    useLayoutEffect(() => {
        const el = area.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight + 2}px`;
    }, [text]);
    return (
        <div className="raw-editor">
            <div className="raw-tools">
                {edited ? (
                    <span className="edited-badge" data-testid="raw-edited">
                        Edited
                    </span>
                ) : (
                    <span className="hint">Type to change a test copy of this message. The chat file stays as it is.</span>
                )}
                <button type="button" disabled={!edited} title="Restore the text from the file" onClick={onReset}>
                    Reset message
                </button>
                <span className="spacer" />
                <input aria-label="Variant name" placeholder="Variant name, such as Day with #" value={name} onChange={(e) => setName(e.target.value)} />
                <button
                    type="button"
                    disabled={!edited || !name.trim()}
                    title="Keep this text as a variant of the message, to compare in the Variants panel"
                    onClick={() => {
                        onSaveVariant(name.trim());
                        setName('');
                    }}
                >
                    Save as variant
                </button>
            </div>
            <textarea
                ref={area}
                className="text-output raw-text"
                data-testid="raw-output"
                aria-label="Message text"
                spellCheck={false}
                value={text}
                onChange={(e) => onEdit(e.target.value)}
            />
        </div>
    );
}

export function PreviewPane({
    session,
    update,
    rawText,
    modifiedText,
    reasoningText,
    frameMessage,
    theme,
    onImportTheme,
    runId,
    onRendered,
    copyHtml,
    pipette,
    pipetteOn,
    onPipette,
    pauseAnimations,
    onPauseAnimations,
    stepView,
    edited,
    onEditRaw,
    onResetMessage,
    onSaveVariant,
}: {
    session: Session;
    update: (patch: Partial<Session>) => void;
    rawText: string;
    modifiedText: string | null;
    /** The reasoning after the scripts, for the text targets. null when there is none. */
    reasoningText: string | null;
    frameMessage: FrameMessage | null;
    theme: AppliedTheme;
    onImportTheme: (file: File) => void;
    runId: number;
    onRendered: (doc: Document) => void;
    /** The normal render's HTML, never the inspect render's. */
    copyHtml: () => string;
    /** Pipette mode, or null when it's off. */
    pipette: PipetteProps | null;
    pipetteOn: boolean;
    onPipette: () => void;
    /** `Pause animations`: pauses endless animations and finishes one-time ones, in the preview only. */
    pauseAnimations: boolean;
    onPauseAnimations: (on: boolean) => void;
    /** The step view, shown for the `Steps` view. */
    stepView: ReactNode;
    /** The message has an edit in this session. */
    edited: boolean;
    onEditRaw: (text: string) => void;
    onResetMessage: () => void;
    onSaveVariant: (name: string) => void;
}) {
    const left = useRef<HTMLDivElement>(null);
    const right = useRef<HTMLDivElement>(null);
    const syncing = useRef(false);
    const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
        if (!from || !to || syncing.current) return;
        syncing.current = true;
        const max = from.scrollHeight - from.clientHeight;
        to.scrollTop = max > 0 ? (from.scrollTop / max) * (to.scrollHeight - to.clientHeight) : 0;
        requestAnimationFrame(() => (syncing.current = false));
    };

    const isDisplay = session.target === 'display';
    const text = (value: string, testId: string): ReactNode => (
        <pre className="text-output" data-testid={testId}>
            {value}
        </pre>
    );
    const raw = <RawEditor text={rawText} edited={edited} onEdit={onEditRaw} onReset={onResetMessage} onSaveVariant={onSaveVariant} />;
    const modified = isDisplay ? (
        <PreviewFrame message={frameMessage} theme={theme} width={session.width} onRendered={onRendered} pipette={pipette} />
    ) : (
        <>
            {reasoningText !== null && (
                <details className="text-reasoning">
                    <summary>Reasoning</summary>
                    {text(reasoningText, 'reasoning-output')}
                </details>
            )}
            {text(modifiedText ?? '', 'modified-output')}
        </>
    );

    return (
        <section className="preview" aria-label="Preview" data-run-id={runId}>
            <div className="preview-controls">
                <button
                    type="button"
                    aria-pressed={pipetteOn}
                    title="Click an element in the preview to see the scripts that made and styled it (P). Alt+click opens details and tabs as usual. Esc leaves."
                    onClick={onPipette}
                >
                    Pipette
                </button>
                <Segmented label="Target" value={session.target} options={TARGETS} onChange={(target) => update({ target })} />
                <Segmented
                    label="View"
                    value={session.view}
                    options={[
                        { id: 'raw', label: 'Raw' },
                        { id: 'modified', label: 'Modified' },
                        { id: 'steps', label: 'Steps' },
                    ]}
                    onChange={(view) => update({ view, split: false })}
                />
                <button type="button" aria-pressed={session.split} onClick={() => update({ split: !session.split })}>
                    Split
                </button>
                {session.target === 'prompt' && (
                    <span className="inline-label">Depth</span>
                )}
                {session.target === 'prompt' && (
                    <Segmented
                        label="Prompt depth"
                        value={session.promptDepth}
                        options={[
                            {
                                id: 'next',
                                label: 'Next reply',
                                title: 'Counts depth as the request for the next reply does. Your new message is depth 0, so each message here is 1 deeper than in the chat.',
                            },
                            {
                                id: 'chat',
                                label: 'As in chat',
                                title: 'Counts depth as the chat does. Use this when the chat already ends with your message and you generate without typing a new one.',
                            },
                        ]}
                        onChange={(promptDepth) => update({ promptDepth })}
                    />
                )}
                <button
                    type="button"
                    disabled={modifiedText === null}
                    title="Copy the text the scripts returned"
                    onClick={() => void navigator.clipboard.writeText(modifiedText ?? '')}
                >
                    Copy output
                </button>
                {isDisplay && (
                    <button
                        type="button"
                        disabled={!frameMessage}
                        title="Copy the rendered message HTML, as SillyTavern puts it in .mes_text"
                        onClick={() => void navigator.clipboard.writeText(frameMessage ? copyHtml() : '')}
                    >
                        Copy HTML
                    </button>
                )}
                {isDisplay && (
                    <>
                        <Segmented
                            label="Width"
                            value={session.width}
                            options={[
                                { id: 'desktop', label: 'Desktop' },
                                { id: 'narrow', label: 'Narrow' },
                            ]}
                            onChange={(width) => update({ width })}
                        />
                        <label title="Pause every endless animation in the preview and finish every one-time animation. Nothing stays half faded in, and the scripts stay as they are.">
                            <input type="checkbox" role="switch" checked={pauseAnimations} onChange={(e) => onPauseAnimations(e.target.checked)} /> Pause animations
                        </label>
                        <FileButton label="Import theme" onFile={onImportTheme} accept=".json" />
                        <span className="theme-name">{session.theme?.name ?? 'Dark Lite'}</span>
                        <label>
                            <input
                                type="checkbox"
                                checked={session.allowExternalMedia}
                                onChange={(e) => update({ allowExternalMedia: e.target.checked })}
                            />{' '}
                            Allow external media
                        </label>
                    </>
                )}
            </div>
            {session.split ? (
                <div className="split">
                    <div className="pane" ref={left} data-testid="split-raw" onScroll={() => sync(left.current, right.current)}>
                        {raw}
                    </div>
                    <div className="pane" ref={right} data-testid="split-modified" onScroll={() => sync(right.current, left.current)}>
                        {modified}
                    </div>
                </div>
            ) : (
                <div className="pane single">{session.view === 'raw' ? raw : session.view === 'steps' ? stepView : modified}</div>
            )}
        </section>
    );
}
