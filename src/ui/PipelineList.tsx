// The pipeline list: one section per source, groups by name prefix, search and status
// filters, and drag and drop. Rows are a virtual list, so Sola's 491 scripts scroll smoothly.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import type { ScriptResult } from '../core/index.ts';
import { findGroups, type Group } from './groups.ts';
import { STATUS_FILTERS, statusOf } from './list-status.ts';
import type { Session, StatusFilter } from './model.ts';
import { entryChange, SOURCE_LABELS, SOURCES, sourceEnd, sourceStart, type Baseline, type Entry, type Source } from './suite.ts';
import './timing.ts';
import type { ScriptWarning } from './warnings.ts';

export const ROW_HEIGHT = 30;
const OVERSCAN = 8;

type Row =
    | { kind: 'section'; key: string; source: Source; count: number }
    | { kind: 'group'; key: string; group: Group; uids: string[]; on: number; matches: number; collapsed: boolean }
    | { kind: 'script'; key: string; entry: Entry; index: number; inGroup: boolean };

function badgeText(entry: Entry, result: ScriptResult | undefined): string {
    if (!result) return '';
    if (result.status === 'ran') return String(result.matchCount);
    if (result.status === 'skipped') return result.skipReason ?? 'skipped';
    return result.status;
}

/** Where a drop lands: before the entry now at `index`, in `source`. */
export interface DropTarget {
    index: number;
    source: Source;
}

export interface MoveNotice {
    text: string;
    changes: { name: string; before: number; after: number }[];
}

export interface PipelineListProps {
    entries: Entry[];
    baseline: Baseline;
    results: Map<string, ScriptResult>;
    /** Results on the message's reasoning, only for scripts that ran on it. */
    reasoningResults: Map<string, ScriptResult>;
    warnings: Map<string, ScriptWarning[]>;
    session: Session;
    update: (patch: Partial<Session>) => void;
    selection: ReadonlySet<string>;
    onSelect: (uid: string, mode: 'single' | 'toggle' | 'range', visibleOrder: string[]) => void;
    onToggle: (uids: string[], disabled: boolean) => void;
    onMove: (uids: string[], target: DropTarget) => void;
    onMoveByOne: (direction: -1 | 1) => void;
    /** Called while dragging when the target changes, and with null when the drag ends. */
    onDragTarget: (uids: string[], target: DropTarget | null) => void;
    /** `Matches here: …` for the dragged row. */
    dragProbe: string;
    moveNotice: MoveNotice | null;
    onUndoMove: () => void;
    onCloseNotice: () => void;
    /** Adds rows to the library. A group's rows go in as one bundle named `title`. */
    onAddToLibrary: (uids: string[], title?: string) => void;
    /** An id for the drag from the library in progress, or null. */
    externalDrag: string | null;
    /** Called when the drop position of a library drag changes, and with null off the list. */
    onExternalTarget: (target: DropTarget | null) => void;
    /** `Show step` in a row's menu: the step view at that script. */
    onShowStep: (uid: string) => void;
}

export function PipelineList(props: PipelineListProps) {
    const { entries, baseline, results, warnings, session, update, selection } = props;
    /** The row whose menu is open. */
    const [menuUid, setMenuUid] = useState<string | null>(null);
    useEffect(() => {
        if (!menuUid) return;
        const close = (e: Event) => {
            if (e.type === 'keydown' && (e as globalThis.KeyboardEvent).key !== 'Escape') return;
            if (e.type === 'pointerdown' && (e.target as Element | null)?.closest?.('.row-menu')) return;
            setMenuUid(null);
        };
        window.addEventListener('pointerdown', close, true);
        window.addEventListener('keydown', close, true);
        return () => {
            window.removeEventListener('pointerdown', close, true);
            window.removeEventListener('keydown', close, true);
        };
    }, [menuUid]);
    const filtering = session.search.trim() !== '' || session.statusFilters.length > 0;

    const groups = useMemo(() => (session.groupByPrefix ? findGroups(entries) : []), [entries, session.groupByPrefix]);

    const visible = useMemo(() => {
        const query = session.search.trim().toLowerCase();
        const filters = new Set(session.statusFilters);
        return entries.map((entry) => {
            const s = entry.script;
            if (query) {
                const haystack = session.searchPatterns
                    ? `${s.scriptName}\n${s.findRegex}\n${typeof s.replaceString === 'string' ? s.replaceString : ''}`
                    : s.scriptName;
                if (!haystack.toLowerCase().includes(query)) return false;
            }
            if (filters.size > 0) {
                const status = statusOf(entry, results.get(entry.uid));
                if (!status || !filters.has(status)) return false;
            }
            return true;
        });
    }, [entries, results, session.search, session.searchPatterns, session.statusFilters]);

    const rows = useMemo(() => {
        const out: Row[] = [];
        const groupAt = new Map(groups.map((g) => [g.start, g]));
        const collapsed = new Set(session.collapsedGroups);
        for (const source of SOURCES) {
            const start = sourceStart(entries, source);
            const end = sourceEnd(entries, source);
            out.push({ kind: 'section', key: `section:${source}`, source, count: end - start });
            for (let i = start; i < end; ) {
                const group = groupAt.get(i);
                if (group) {
                    const members = entries.slice(group.start, group.end + 1);
                    const shown = members.filter((_, k) => visible[group.start + k]);
                    if (shown.length > 0) {
                        const isCollapsed = !filtering && collapsed.has(group.key);
                        out.push({
                            kind: 'group',
                            key: `group:${group.start}:${group.key}`,
                            group,
                            uids: members.map((e) => e.uid),
                            on: members.filter((e) => !e.script.disabled).length,
                            matches: members.reduce((n, e) => n + (results.get(e.uid)?.matchCount ?? 0), 0),
                            collapsed: isCollapsed,
                        });
                        if (!isCollapsed) {
                            for (let k = group.start; k <= group.end; k++) {
                                if (visible[k]) out.push({ kind: 'script', key: entries[k]!.uid, entry: entries[k]!, index: k, inGroup: true });
                            }
                        }
                    }
                    i = group.end + 1;
                    continue;
                }
                if (visible[i]) out.push({ kind: 'script', key: entries[i]!.uid, entry: entries[i]!, index: i, inGroup: false });
                i++;
            }
        }
        return out;
    }, [entries, groups, visible, results, session.collapsedGroups, filtering]);

    // Time from opening a file to the list showing its scripts, for the end-to-end tests.
    useLayoutEffect(() => {
        const timings = window.__pipette;
        if (timings?.listStartAt !== undefined && entries.length > 0) {
            timings.listRenderMs = performance.now() - timings.listStartAt;
            timings.listStartAt = undefined;
        }
    }, [entries]);

    const visibleOrder = useMemo(() => rows.flatMap((r) => (r.kind === 'script' ? [r.entry.uid] : [])), [rows]);

    // ---- Virtual list ----
    const viewport = useRef<HTMLDivElement>(null);
    const [scrollTop, setScrollTop] = useState(0);
    const [height, setHeight] = useState(400);
    useLayoutEffect(() => {
        const el = viewport.current;
        if (!el) return;
        setHeight(el.clientHeight);
        // Set the height on the next frame, so the observer never resizes what it observes
        // inside its own callback.
        const observer = new ResizeObserver(() => requestAnimationFrame(() => setHeight(el.clientHeight)));
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    const first = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
    const last = Math.min(rows.length, Math.ceil((scrollTop + height) / ROW_HEIGHT) + OVERSCAN);

    // Keep the open script in view when it changes, for example after Alt+Up.
    useEffect(() => {
        const el = viewport.current;
        const at = rows.findIndex((r) => r.kind === 'script' && r.entry.uid === session.selectedUid);
        if (!el || at === -1) return;
        const top = at * ROW_HEIGHT;
        if (top < el.scrollTop) el.scrollTop = top;
        else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
        // Only when the open script or its position changes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.selectedUid, entries]);

    // ---- Drag and drop ----
    const [drag, setDrag] = useState<{ uids: string[]; label: string; gap: number | null; x: number; y: number } | null>(null);
    const pointer = useRef<{ clientY: number } | null>(null);

    const targetForGap = (gap: number): DropTarget | null => {
        const sourceOfRow = (row: Row | undefined): Source => (!row ? 'global' : row.kind === 'section' ? row.source : row.kind === 'group' ? row.group.source : row.entry.source);
        const row = rows[gap];
        if (!row) return { index: entries.length, source: sourceOfRow(rows[gap - 1]) };
        if (row.kind === 'script') return { index: row.index, source: row.entry.source };
        if (row.kind === 'group') return { index: row.group.start, source: row.group.source };
        if (gap === 0) return { index: sourceStart(entries, row.source), source: row.source };
        const previous = sourceOfRow(rows[gap - 1]);
        return { index: sourceEnd(entries, previous), source: previous };
    };

    const gapAt = (clientY: number): number => {
        const el = viewport.current!;
        const y = clientY - el.getBoundingClientRect().top + el.scrollTop;
        return Math.max(1, Math.min(rows.length, Math.round(y / ROW_HEIGHT)));
    };

    const [dragBlocked, setDragBlocked] = useState(false);
    useEffect(() => {
        if (!dragBlocked) return;
        const timer = setTimeout(() => setDragBlocked(false), 4000);
        return () => clearTimeout(timer);
    }, [dragBlocked]);

    const startDrag = (e: ReactPointerEvent, uids: string[], label: string) => {
        if (e.button !== 0) return;
        if (filtering) {
            // Rows outside the search are hidden, so a drop position would be unclear.
            e.preventDefault();
            setDragBlocked(true);
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        viewport.current?.setPointerCapture(e.pointerId);
        pointer.current = { clientY: e.clientY };
        setDrag({ uids, label, gap: null, x: e.clientX, y: e.clientY });
    };

    const lastTarget = useRef<string>('');
    const moveDrag = (clientX: number, clientY: number) => {
        if (!drag) return;
        pointer.current = { clientY };
        const gap = gapAt(clientY);
        setDrag({ ...drag, gap, x: clientX, y: clientY });
        const target = targetForGap(gap);
        const key = target ? `${target.index}:${target.source}` : '';
        if (key !== lastTarget.current) {
            lastTarget.current = key;
            props.onDragTarget(drag.uids, target);
        }
    };

    const endDrag = (drop: boolean) => {
        if (!drag) return;
        const target = drop && drag.gap !== null ? targetForGap(drag.gap) : null;
        setDrag(null);
        pointer.current = null;
        lastTarget.current = '';
        props.onDragTarget(drag.uids, null);
        if (target) props.onMove(drag.uids, target);
    };

    // Scroll while the pointer is near the top or bottom edge.
    useEffect(() => {
        if (!drag) return;
        const timer = setInterval(() => {
            const el = viewport.current;
            const p = pointer.current;
            if (!el || !p) return;
            const rect = el.getBoundingClientRect();
            const step = p.clientY < rect.top + 40 ? -12 : p.clientY > rect.bottom - 40 ? 12 : 0;
            if (step) el.scrollTop += step;
        }, 30);
        return () => clearInterval(timer);
    }, [drag]);

    const dragUids = useMemo(() => new Set(drag?.uids ?? []), [drag]);

    // ---- A drag from the library ----
    const [externalGap, setExternalGap] = useState<number | null>(null);
    const lastExternal = useRef('');
    const setExternal = (gap: number | null) => {
        const target = gap === null || filtering ? null : targetForGap(gap);
        setExternalGap(target ? gap : null);
        if (gap !== null && filtering) setDragBlocked(true);
        const key = `${props.externalDrag}|${target ? `${target.index}:${target.source}` : ''}`;
        if (key !== lastExternal.current) {
            lastExternal.current = key;
            props.onExternalTarget(target);
        }
    };
    if (!props.externalDrag && externalGap !== null) setExternalGap(null);

    const dragUidsFor = (entry: Entry): string[] => {
        if (selection.has(entry.uid) && selection.size > 1) return entries.filter((e) => selection.has(e.uid)).map((e) => e.uid);
        return [entry.uid];
    };

    const onKeyDown = (e: KeyboardEvent) => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            e.stopPropagation();
            props.onMoveByOne(e.key === 'ArrowUp' ? -1 : 1);
        } else if (e.key === 'Escape' && drag) {
            endDrag(false);
        }
    };

    const toggleFilter = (id: StatusFilter) =>
        update({ statusFilters: session.statusFilters.includes(id) ? session.statusFilters.filter((f) => f !== id) : [...session.statusFilters, id] });

    return (
        <div className="pipeline-list">
            <div className="list-search">
                <input
                    type="search"
                    aria-label="Search scripts"
                    placeholder="Search by name"
                    value={session.search}
                    onChange={(e) => update({ search: e.target.value })}
                />
                <label>
                    <input type="checkbox" checked={session.searchPatterns} onChange={(e) => update({ searchPatterns: e.target.checked })} /> Search
                    patterns too
                </label>
                <label>
                    <input type="checkbox" checked={session.groupByPrefix} onChange={(e) => update({ groupByPrefix: e.target.checked })} /> Group by
                    prefix
                </label>
            </div>
            <div className="list-filters" role="group" aria-label="Status filters">
                {STATUS_FILTERS.map((f) => (
                    <button key={f.id} type="button" aria-pressed={session.statusFilters.includes(f.id)} onClick={() => toggleFilter(f.id)}>
                        {f.label}
                    </button>
                ))}
                {dragBlocked && filtering && (
                    <span className="hint drag-blocked" role="status">
                        Clear the search to reorder.
                    </span>
                )}
            </div>
            {props.moveNotice && (
                <div className="move-notice" role="status">
                    <span>{props.moveNotice.text}</span>
                    <button type="button" onClick={props.onUndoMove}>
                        Undo
                    </button>
                    <button type="button" aria-label="Close" onClick={props.onCloseNotice}>
                        ×
                    </button>
                    <ul>
                        {props.moveNotice.changes.slice(0, 8).map((c) => (
                            <li key={c.name}>
                                {c.name}: {c.before} → {c.after}
                            </li>
                        ))}
                        {props.moveNotice.changes.length > 8 && <li>and {props.moveNotice.changes.length - 8} more</li>}
                    </ul>
                </div>
            )}
            <div
                className={`list-viewport${drag ? ' dragging' : ''}`}
                ref={viewport}
                tabIndex={0}
                role="listbox"
                aria-label="Scripts"
                aria-multiselectable="true"
                data-testid="pipeline-list"
                onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                onKeyDown={onKeyDown}
                onPointerMove={(e) => (props.externalDrag ? setExternal(gapAt(e.clientY)) : moveDrag(e.clientX, e.clientY))}
                onPointerLeave={() => props.externalDrag && setExternal(null)}
                onPointerUp={() => endDrag(true)}
                onPointerCancel={() => endDrag(false)}
            >
                <div className="list-inner" style={{ height: rows.length * ROW_HEIGHT }}>
                    {rows.slice(first, last).map((row, k) => {
                        const top = (first + k) * ROW_HEIGHT;
                        if (row.kind === 'section') {
                            return (
                                <div key={row.key} className="list-row section-row" style={{ top }} data-source={row.source}>
                                    <strong>{SOURCE_LABELS[row.source]}</strong>
                                    <span className="hint">
                                        {row.count} {row.count === 1 ? 'script' : 'scripts'}
                                    </span>
                                </div>
                            );
                        }
                        if (row.kind === 'group') {
                            const state = row.on === row.uids.length ? 'true' : row.on === 0 ? 'false' : 'mixed';
                            return (
                                <div key={row.key} className="list-row group-row" style={{ top }} data-testid="group-row" data-prefix={row.group.prefix}>
                                    <span
                                        className="drag-handle"
                                        aria-label={`Drag group ${row.group.title}`}
                                        onPointerDown={(e) => startDrag(e, row.uids, `${row.group.title} (${row.uids.length} scripts)`)}
                                    >
                                        ⠿
                                    </span>
                                    <button
                                        type="button"
                                        role="switch"
                                        className="switch"
                                        aria-checked={state}
                                        aria-label={`Turn group ${row.group.title} on or off`}
                                        onClick={() => props.onToggle(row.uids, state === 'true')}
                                    />
                                    <button
                                        type="button"
                                        className="group-toggle"
                                        aria-expanded={!row.collapsed}
                                        onClick={() =>
                                            update({
                                                collapsedGroups: row.collapsed
                                                    ? session.collapsedGroups.filter((g) => g !== row.group.key)
                                                    : [...session.collapsedGroups, row.group.key],
                                            })
                                        }
                                    >
                                        {row.collapsed ? '▸' : '▾'} {row.group.title}
                                    </button>
                                    <span className="hint">{row.uids.length}</span>
                                    <button
                                        type="button"
                                        className="row-lib"
                                        title="Add to library"
                                        aria-label={`Add group ${row.group.title} to library`}
                                        onClick={() => props.onAddToLibrary(row.uids, row.group.title)}
                                    >
                                        +
                                    </button>
                                    <span className="badge" data-testid="group-matches" title="Matches in this group">
                                        {row.matches}
                                    </span>
                                </div>
                            );
                        }
                        const { entry } = row;
                        const result = results.get(entry.uid);
                        const reasoning = props.reasoningResults.get(entry.uid);
                        const change = entryChange(entry, baseline);
                        const rowWarnings = warnings.get(entry.uid) ?? [];
                        const status = statusOf(entry, result);
                        const s = entry.script;
                        const selected = selection.has(entry.uid);
                        return (
                            <div
                                key={row.key}
                                className={[
                                    'list-row',
                                    'script-row',
                                    row.inGroup ? 'in-group' : '',
                                    selected ? 'selected' : '',
                                    entry.uid === session.selectedUid ? 'open' : '',
                                    dragUids.has(entry.uid) ? 'being-dragged' : '',
                                    status ?? '',
                                ].join(' ')}
                                style={{ top }}
                                role="option"
                                aria-selected={selected}
                                title={typeof s.description === 'string' && s.description ? s.description : undefined}
                                data-testid="script-row"
                                data-name={s.scriptName}
                                data-uid={entry.uid}
                                onClick={(e) => props.onSelect(entry.uid, e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'single', visibleOrder)}
                            >
                                <span
                                    className="drag-handle"
                                    aria-label={`Drag ${s.scriptName}`}
                                    onPointerDown={(e) => {
                                        const uids = dragUidsFor(entry);
                                        startDrag(e, uids, uids.length > 1 ? `${s.scriptName} and ${uids.length - 1} more` : s.scriptName);
                                    }}
                                >
                                    ⠿
                                </span>
                                <button
                                    type="button"
                                    role="switch"
                                    className="switch"
                                    aria-checked={!s.disabled}
                                    aria-label={`Turn ${s.scriptName} on or off`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        props.onToggle([entry.uid], !s.disabled);
                                    }}
                                />
                                <span className="row-index">{row.index}</span>
                                <span className="row-name">{s.scriptName}</span>
                                {rowWarnings.length > 0 && (
                                    <span className="row-warning" role="img" aria-label="Warnings" title={rowWarnings.map((w) => w.text).join('\n')}>
                                        ⚠
                                    </span>
                                )}
                                {change && <span className="changed-dot" role="img" aria-label={`Changed: ${change}`} title={`Changed: ${change}`} />}
                                <button
                                    type="button"
                                    className="row-lib"
                                    title="Add to library"
                                    aria-label={`Add ${s.scriptName} to library`}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        props.onAddToLibrary([entry.uid]);
                                    }}
                                >
                                    +
                                </button>
                                <button
                                    type="button"
                                    className="row-more"
                                    aria-label={`More for ${s.scriptName}`}
                                    aria-haspopup="menu"
                                    aria-expanded={menuUid === entry.uid}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setMenuUid(menuUid === entry.uid ? null : entry.uid);
                                    }}
                                >
                                    ⋯
                                </button>
                                {menuUid === entry.uid && (
                                    <div className="row-menu" role="menu" aria-label={`Menu for ${s.scriptName}`} onClick={(e) => e.stopPropagation()}>
                                        <button
                                            type="button"
                                            role="menuitem"
                                            disabled={result?.status !== 'ran'}
                                            title={result?.status === 'ran' ? 'Open the step view at this script' : "This script didn't run on this message"}
                                            onClick={() => {
                                                setMenuUid(null);
                                                props.onShowStep(entry.uid);
                                            }}
                                        >
                                            Show step
                                        </button>
                                    </div>
                                )}
                                <span className="chips">
                                    {s.markdownOnly && <span className="chip">Display</span>}
                                    {s.promptOnly && <span className="chip">Prompt</span>}
                                    {!s.markdownOnly && !s.promptOnly && <span className="chip saved">Saved</span>}
                                </span>
                                <span className={`badge ${result?.status === 'ran' ? '' : 'muted'}`} data-testid="match-count" title={result?.error}>
                                    {badgeText(entry, result)}
                                </span>
                                {reasoning && (
                                    <span className="badge reasoning-badge" data-testid="reasoning-count" title="Matches in the reasoning">
                                        {reasoning.matchCount}
                                    </span>
                                )}
                            </div>
                        );
                    })}
                    {drag && drag.gap !== null && <div className="drop-line" style={{ top: drag.gap * ROW_HEIGHT - 1 }} />}
                    {externalGap !== null && <div className="drop-line" data-testid="library-drop-line" style={{ top: externalGap * ROW_HEIGHT - 1 }} />}
                </div>
            </div>
            {drag && (
                <div className="drag-preview" data-testid="drag-preview" style={{ left: drag.x + 14, top: drag.y + 10 }}>
                    <div>{drag.label}</div>
                    {props.dragProbe && <div className="probe">{props.dragProbe}</div>}
                </div>
            )}
        </div>
    );
}
