// The Animations panel below the preview: every animation running in the frame, a switch to
// pause each one, `Find the costly animation`, and two fixes for an endless animation.

import { useEffect, useMemo, useState } from 'react';
import type { AnimationOwner } from '../core/index.ts';
import { customCssFor, keyframesOrigin, listAnimations, pauseCssFor, startingRule, startsInline, inlineSource, type FrameAnimation } from './animations.ts';
import { elementLabel, pickable, presetSelector } from './pipette.ts';
import type { Entry } from './suite.ts';

export interface AnimationsPanelProps {
    doc: Document | null;
    /** Changes after each render of the frame, so the list is read again. */
    renderToken: number;
    open: boolean;
    onToggle: () => void;
    /** The entries the shown run used. Sources point into this list. */
    runEntries: Entry[];
    /** Animations paused one by one. */
    paused: ReadonlySet<string>;
    onPause: (key: string, paused: boolean) => void;
    /** The animations `Find the costly animation` pauses for its current step, or null. */
    onSearchPause: (keys: ReadonlySet<string> | null) => void;
    /** Selects the element with the pipette. */
    onPickElement: (el: Element) => void;
    onOpenScript: (uid: string) => void;
    onLimitLoops: (uid: string, name: string, owner: AnimationOwner, selector: string | null, count: number) => void;
}

interface Row {
    a: FrameAnimation;
    /** The script that wrote the keyframes: its entry, `SillyTavern`, or `message`. */
    keyframes: Entry | 'SillyTavern' | 'message' | null;
    rule: ReturnType<typeof startingRule>;
    /** The script that wrote the rule or style attribute that starts the animation. */
    starter: Entry | 'message' | null;
    owner: AnimationOwner | null;
    inline: boolean;
}

const seconds = (ms: number | null) => (ms === null ? 'auto' : ms >= 1000 ? `${+(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`);

function ScriptName({ entry, onOpen }: { entry: Entry | 'SillyTavern' | 'message' | null; onOpen: (uid: string) => void }) {
    if (entry === 'SillyTavern') return <span className="hint">SillyTavern</span>;
    if (entry === 'message') return <span className="hint">From the message</span>;
    if (!entry) return <span className="hint">Unknown</span>;
    return (
        <button type="button" className="link" data-testid="animation-script" onClick={() => onOpen(entry.uid)}>
            {entry.script.scriptName || 'Untitled script'}
        </button>
    );
}

type Search = { candidates: string[]; answers: number } | null;

/** Where `Find the costly animation` pauses animations: in SillyTavern through Custom CSS, or in the preview. */
type SearchMode = 'sillytavern' | 'preview';

function CopyButton({ text, label }: { text: string; label: string }) {
    const [copied, setCopied] = useState<string | null>(null);
    return (
        <>
            <button
                type="button"
                onClick={() =>
                    void navigator.clipboard.writeText(text).then(
                        () => setCopied(text),
                        () => setCopied(null),
                    )
                }
            >
                {label}
            </button>{' '}
            {copied === text && <span className="hint">Copied.</span>}
        </>
    );
}

function GpuMonitorHelp() {
    return (
        <>
            <p>
                Open your system's GPU monitor and place it beside the window you watch. Keep the pointer off the messages while you watch. Hover effects use the GPU
                too.
            </p>
            <ul>
                <li>Windows: press Ctrl+Shift+Esc to open Task Manager. Open the Performance tab, click GPU in the list on the left, and watch the 3D graph.</li>
                <li>macOS: open Activity Monitor from Applications › Utilities, then choose Window › GPU History.</li>
            </ul>
        </>
    );
}

export function AnimationsPanel(props: AnimationsPanelProps) {
    const { doc, renderToken, open, runEntries, paused } = props;
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [search, setSearch] = useState<Search>(null);
    const [mode, setMode] = useState<SearchMode>('sillytavern');
    /** The animation the search ended on in `In SillyTavern` mode, for the final override. */
    const [foundKey, setFoundKey] = useState<string | null>(null);
    const [count, setCount] = useState(3);
    const [copied, setCopied] = useState(false);
    // Animations start after the frame's styles apply, so the list is read on the next frame.
    const [readRows, setRows] = useState<Row[]>([]);
    const rows = doc ? readRows : [];
    useEffect(() => {
        if (!doc) return;
        const read = () => {
            const entryAt = (i: number | null | undefined) => (i == null ? 'message' : (runEntries[i] ?? null));
            setRows(
                listAnimations(doc).map((a) => {
                    const origin = open ? keyframesOrigin(doc, a.name) : null;
                    const rule = open ? startingRule(a) : null;
                    const inline = open && !rule && startsInline(a);
                    const src = rule ? rule.source : inline ? inlineSource(a) : null;
                    const owner: AnimationOwner | null =
                        rule?.source?.tpl != null ? { type: 'rule', blockStart: rule.source.tpl, ruleIndex: rule.ruleIndex } : inline && src?.tpl != null ? { type: 'inline', tagStart: src.tpl } : null;
                    return {
                        a,
                        keyframes: !origin ? null : origin.sillyTavern ? 'SillyTavern' : origin.source ? entryAt(origin.source.script) : null,
                        rule,
                        starter: rule?.sillyTavern ? null : src ? entryAt(src.script) : null,
                        owner,
                        inline,
                    };
                }),
            );
        };
        // One read per frame, however many animations start in it.
        let frame = 0;
        const schedule = () => {
            if (!frame) frame = requestAnimationFrame(() => ((frame = 0), read()));
        };
        schedule();
        // Opening a <details> in the frame starts the animations inside it.
        doc.addEventListener('animationstart', schedule, true);
        doc.addEventListener('toggle', schedule, true);
        return () => {
            cancelAnimationFrame(frame);
            doc.removeEventListener('animationstart', schedule, true);
            doc.removeEventListener('toggle', schedule, true);
        };
    }, [doc, renderToken, open, runEntries]);

    const endless = rows.filter((r) => r.a.iterations === Infinity);
    const selected = rows.find((r) => r.a.key === selectedKey) ?? null;
    const runningEndless = endless.filter((r) => !paused.has(r.a.key));

    // The search pauses the first half of the animations still in question.
    const { onSearchPause } = props;
    const testing = useMemo(() => (search ? search.candidates.slice(0, Math.ceil(search.candidates.length / 2)) : null), [search]);
    // In SillyTavern mode the user pastes the pause into Custom CSS, and the preview keeps playing.
    useEffect(() => {
        onSearchPause(testing && mode === 'preview' ? new Set(testing) : null);
    }, [testing, mode, onSearchPause]);
    useEffect(() => () => onSearchPause(null), [onSearchPause]);

    const select = (row: Row) => {
        setSelectedKey(row.a.key);
        setCopied(false);
        if (pickable(row.a.el)) props.onPickElement(row.a.el);
    };

    const finish = (row: Row | undefined) => {
        setSearch(null);
        if (!row) return;
        select(row);
        if (mode === 'sillytavern') setFoundKey(row.a.key);
    };

    const startSearch = () => {
        setFoundKey(null);
        const keys = runningEndless.map((r) => r.a.key);
        if (keys.length === 1) {
            finish(runningEndless[0]);
            return;
        }
        setSearch({ candidates: keys, answers: 0 });
    };

    const answer = (dropped: boolean | null) => {
        if (!search || !testing) return;
        if (dropped === null) {
            // Not sure: the same step again. Its animations play for a moment, then pause again.
            onSearchPause(null);
            setSearch({ ...search });
            return;
        }
        const candidates = dropped ? testing : search.candidates.slice(testing.length);
        if (candidates.length <= 1) {
            finish(rows.find((r) => r.a.key === candidates[0]));
            return;
        }
        setSearch({ candidates, answers: search.answers + 1 });
    };

    const uidOf = (entry: Row['starter']) => (entry && entry !== 'message' ? entry.uid : null);
    const testingRows = testing ? rows.filter((r) => testing.includes(r.a.key)) : [];
    const pauseCss = pauseCssFor(testingRows);
    const found = foundKey ? (rows.find((r) => r.a.key === foundKey) ?? null) : null;
    const answerButtons = (
        <p>
            <strong>Did GPU use drop?</strong>{' '}
            <button type="button" onClick={() => answer(true)}>
                Yes
            </button>{' '}
            <button type="button" onClick={() => answer(false)}>
                No
            </button>{' '}
            <button type="button" onClick={() => answer(null)}>
                Not sure
            </button>{' '}
            <button type="button" className="link" onClick={() => setSearch(null)}>
                Stop
            </button>
        </p>
    );

    return (
        <section className="animations-panel" aria-label="Animations">
            <div className="animations-head">
                <button type="button" className="link" aria-expanded={open} onClick={props.onToggle}>
                    {open ? '▾' : '▸'} Animations
                </button>
                <span className="hint" data-testid="animation-count">
                    {rows.length} running, {endless.length} endless
                </span>
                {open && (
                    <button type="button" disabled={runningEndless.length === 0 || !!search} onClick={startSearch}>
                        Find the costly animation
                    </button>
                )}
                {open && (
                    <span className="costly-mode" role="radiogroup" aria-label="Where to watch GPU use">
                        <label title="Pause animations in SillyTavern with Custom CSS. Use this when the cost shows in SillyTavern only.">
                            <input type="radio" name="costly-mode" checked={mode === 'sillytavern'} disabled={!!search} onChange={() => setMode('sillytavern')} /> In
                            SillyTavern
                        </label>
                        <label title="Pause animations here in the preview.">
                            <input type="radio" name="costly-mode" checked={mode === 'preview'} disabled={!!search} onChange={() => setMode('preview')} /> In this
                            preview
                        </label>
                    </span>
                )}
            </div>
            {open && search && testing && mode === 'preview' && (
                <div className="costly-search" data-testid="costly-search">
                    <GpuMonitorHelp />
                    <p data-testid="costly-step">
                        {testing.length} of the {search.candidates.length} animations still in question are paused now. Wait about 5 seconds for the graph to
                        settle.
                    </p>
                    {answerButtons}
                </div>
            )}
            {open && search && testing && mode === 'sillytavern' && (
                <div className="costly-search" data-testid="costly-search">
                    <GpuMonitorHelp />
                    <ol>
                        <li>Copy the Custom CSS below.</li>
                        <li>
                            In SillyTavern, open <code>User Settings</code> &gt; <code>Custom CSS</code> and paste it at the end. From the second step on, replace the
                            snippet from the step before.
                        </li>
                        <li>Scroll SillyTavern's chat to this message and wait about 5 seconds for the graph to settle.</li>
                        <li>Answer below.</li>
                    </ol>
                    <p data-testid="costly-step">
                        This snippet pauses {testing.length} of the {search.candidates.length} animations still in question.
                    </p>
                    <pre className="costly-css" data-testid="costly-css">
                        {pauseCss}
                    </pre>
                    <p>
                        <CopyButton text={pauseCss} label="Copy" />
                    </p>
                    {answerButtons}
                </div>
            )}
            {open && !search && found && (
                <div className="costly-search" data-testid="costly-result">
                    <p>
                        The costly animation is <code>{found.a.name}</code>. In <code>Custom CSS</code>, replace the test snippet with this override. It stops the
                        animation.
                    </p>
                    <pre className="costly-css" data-testid="costly-override">
                        {customCssFor(found.a, found.rule)}
                    </pre>
                    <p>
                        <CopyButton text={customCssFor(found.a, found.rule)} label="Copy Custom CSS" />{' '}
                        <button type="button" className="link" onClick={() => setFoundKey(null)}>
                            Close
                        </button>
                    </p>
                </div>
            )}
            {open && (
                <table className="animations-table">
                    <thead>
                        <tr>
                            <th title="Pause or play this animation in the preview. The script stays as it is.">Play</th>
                            <th>Keyframes</th>
                            <th>Duration</th>
                            <th>Repeats</th>
                            <th>Changes</th>
                            <th>Element</th>
                            <th>Keyframes from</th>
                            <th>Started by</th>
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => {
                            const { a } = row;
                            const isPaused = paused.has(a.key);
                            return (
                                <tr
                                    key={a.key}
                                    data-testid="animation-row"
                                    data-name={a.name}
                                    aria-selected={a.key === selectedKey}
                                    data-testing={testing?.includes(a.key) ? '' : undefined}
                                    onClick={() => select(row)}
                                >
                                    <td>
                                        <input
                                            type="checkbox"
                                            role="switch"
                                            aria-label={`Play ${a.name}`}
                                            checked={!isPaused}
                                            onClick={(e) => e.stopPropagation()}
                                            onChange={(e) => props.onPause(a.key, !e.target.checked)}
                                        />
                                    </td>
                                    <td>
                                        <code>{a.name}</code>
                                    </td>
                                    <td>{seconds(a.durationMs)}</td>
                                    <td>{a.iterations === Infinity ? 'endless' : a.iterations}</td>
                                    <td className="animation-props">{a.properties.join(', ')}</td>
                                    <td>
                                        {pickable(a.el) ? (
                                            <button type="button" className="link" data-testid="animation-element" onClick={(e) => (e.stopPropagation(), select(row))}>
                                                {elementLabel(a.el)}
                                                {a.pseudo ?? ''}
                                            </button>
                                        ) : (
                                            <span className="hint">{elementLabel(a.el)}</span>
                                        )}
                                    </td>
                                    <td onClick={(e) => e.stopPropagation()}>
                                        <ScriptName entry={row.keyframes} onOpen={props.onOpenScript} />
                                    </td>
                                    <td onClick={(e) => e.stopPropagation()}>
                                        {row.rule ? <code className="animation-rule">{row.rule.sillyTavern ? row.rule.selectorText : presetSelector(row.rule.selectorText)}</code> : row.inline ? <code>style</code> : null}{' '}
                                        <ScriptName entry={row.rule?.sillyTavern ? 'SillyTavern' : row.starter} onOpen={props.onOpenScript} />
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}
            {open && rows.length === 0 && <p className="hint">No animation is running in the preview.</p>}
            {open && selected && selected.a.iterations === Infinity && (
                <div className="animation-fixes" data-testid="animation-fixes">
                    <strong>
                        Fixes for <code>{selected.a.name}</code>
                    </strong>
                    <p>
                        <label>
                            Loops{' '}
                            <input type="number" min={1} max={99} value={count} aria-label="Loops" onChange={(e) => setCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} />
                        </label>{' '}
                        <button
                            type="button"
                            disabled={!uidOf(selected.starter) || !selected.owner}
                            title="Replace infinite with this count in the declaration that starts the animation. Review changes shows the edit."
                            onClick={() =>
                                props.onLimitLoops(
                                    uidOf(selected.starter)!,
                                    selected.a.name,
                                    selected.owner!,
                                    selected.rule && !selected.rule.sillyTavern ? presetSelector(selected.rule.selectorText) : null,
                                    count,
                                )
                            }
                        >
                            Limit loops
                        </button>
                    </p>
                    <p>
                        Use this in SillyTavern's Custom CSS when you can't edit the preset:
                        <br />
                        <code data-testid="custom-css">{customCssFor(selected.a, selected.rule)}</code>{' '}
                        <button
                            type="button"
                            onClick={() =>
                                void navigator.clipboard.writeText(customCssFor(selected.a, selected.rule)).then(
                                    () => setCopied(true),
                                    () => setCopied(false),
                                )
                            }
                        >
                            Copy Custom CSS
                        </button>{' '}
                        {copied && <span className="hint">Copied.</span>}
                    </p>
                </div>
            )}
        </section>
    );
}
