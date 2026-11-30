// The Animations panel below the preview: every animation running in the frame, a switch to
// pause each one, `Find the costly animation`, and two fixes for an endless animation.

import { useEffect, useMemo, useState } from 'react';
import type { AnimationOwner } from '../core/index.ts';
import { customCssFor, keyframesOrigin, listAnimations, startingRule, startsInline, inlineSource, type FrameAnimation } from './animations.ts';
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

export function AnimationsPanel(props: AnimationsPanelProps) {
    const { doc, renderToken, open, runEntries, paused } = props;
    const [selectedKey, setSelectedKey] = useState<string | null>(null);
    const [search, setSearch] = useState<Search>(null);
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
    useEffect(() => {
        onSearchPause(testing ? new Set(testing) : null);
    }, [testing, onSearchPause]);
    useEffect(() => () => onSearchPause(null), [onSearchPause]);

    const select = (row: Row) => {
        setSelectedKey(row.a.key);
        setCopied(false);
        if (pickable(row.a.el)) props.onPickElement(row.a.el);
    };

    const startSearch = () => {
        const keys = runningEndless.map((r) => r.a.key);
        if (keys.length === 1) {
            select(runningEndless[0]!);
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
            setSearch(null);
            const found = rows.find((r) => r.a.key === candidates[0]);
            if (found) select(found);
            return;
        }
        setSearch({ candidates, answers: search.answers + 1 });
    };

    const uidOf = (entry: Row['starter']) => (entry && entry !== 'message' ? entry.uid : null);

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
            </div>
            {open && search && testing && (
                <div className="costly-search" data-testid="costly-search">
                    <p>
                        Open your system's GPU monitor and place it beside this window. Keep the pointer off the preview while you watch, since hover effects
                        use the GPU too.
                    </p>
                    <ul>
                        <li>
                            Windows: press Ctrl+Shift+Esc to open Task Manager. Open the Performance tab, click GPU in the list on the left, and watch the 3D graph.
                        </li>
                        <li>macOS: open Activity Monitor from Applications › Utilities, then choose Window › GPU History.</li>
                    </ul>
                    <p data-testid="costly-step">
                        {testing.length} of the {search.candidates.length} animations still in question are paused now. Wait about 5 seconds for the graph to
                        settle.
                    </p>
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
                        For SillyTavern's Custom CSS, when you can't edit the preset:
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
