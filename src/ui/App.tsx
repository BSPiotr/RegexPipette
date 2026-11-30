// The app screen: top bar, messages and variables on the left, the preview in the center,
// and the pipeline list with the script editor on the right. Any change reruns the pipeline
// after a short pause, from the first changed script onward.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { scanVariableReads, type RegexScript, type ScannedVariable, type ScriptResult, type VariableRead } from '../core/index.ts';
import { applyTheme, createFormatter, createSanitizer, DARK_LITE, DEFAULT_BASE_URL, type FrameMessage } from '../render/index.ts';
import { createBrowserWorker } from '../worker/browser.ts';
import { PipelineWorkerPool, RunCancelledError, TaskTimeoutError } from '../worker/pool.ts';
import {
    buildReasoningRunInput,
    buildRunInput,
    currentMessages,
    detectFile,
    EMPTY_SESSION,
    loadChat,
    loadScripts,
    loadScriptsFile,
    restoreSession,
    variableText,
    type RunInput,
    type ScriptsFile,
    type Session,
} from './model.ts';
import { MessagesPanel, PasteDialog, SourceDialog, TopBar, VariablesPanel } from './panels.tsx';
import { PipelineList, type DropTarget, type MoveNotice } from './PipelineList.tsx';
import { PreviewPane } from './PreviewPane.tsx';
import { ScriptEditor, type AsyncValue } from './ScriptEditor.tsx';
import { clearSession, loadSession, saveSession } from './session.ts';
import {
    buildBaseline,
    commit,
    createHistory,
    duplicateEntry,
    entriesFromScripts,
    entryChange,
    insertAfter,
    moveByOne,
    moveEntries,
    newScript,
    newUid,
    redo,
    removeEntries,
    resumeIndex,
    revertEntry,
    setDisabled,
    sortBySource,
    sourceEnd,
    summarizeChanges,
    undo,
    uniqueName,
    updateScript,
    type Entry,
    type History,
    type Source,
} from './suite.ts';
import { timed } from './timing.ts';
import { scalingWarning, scriptWarnings, type ScalingCheck, type ScriptWarning } from './warnings.ts';
import './app.css';

const RERUN_DELAY_MS = 120;
/** The timing check starts this long after the last run, so it never slows down editing. */
const SCALING_DELAY_MS = 1500;
/** Time limit for one script in the timing check. Hitting it counts as slow. */
const SCALING_LIMIT_MS = 6000;

interface RunState {
    /** The entries the run used, so results map back to rows. */
    entries: Entry[];
    output: string;
    results: ScriptResult[];
    totalMs: number;
    wallMs: number;
    reasoningOutput: string | null;
    /** Results of the reasoning run, when the message has reasoning. */
    reasoningResults: ScriptResult[] | null;
    reasoningDurationMs: number | null;
}

interface CachedRun {
    key: string;
    scripts: RegexScript[];
    results: ScriptResult[];
}

function safe<T>(fn: () => T): { value: T | null; error: string } {
    try {
        return { value: fn(), error: '' };
    } catch (error) {
        return { value: null, error: error instanceof Error ? error.message : String(error) };
    }
}

/** A result as the drag preview shows it: the match count, or why the script didn't run. */
function resultText(r: ScriptResult): string {
    return r.status === 'ran' ? String(r.matchCount) : r.status === 'skipped' ? (r.skipReason ?? 'skipped') : r.status;
}

/**
 * The drag preview's line. A script with neither flag skips when the input is already saved,
 * as in the full run, and the line says so in place of a count. `results` is null while the
 * probe is still running.
 */
function probeLine(results: ScriptResult[] | null, now: string | null): string {
    const nowPart = now === null ? '' : ` (now ${now})`;
    if (!results) return `Matches here: …${nowPart}`;
    if (results.length > 0 && results.every((r) => r.status === 'skipped' && r.skipReason === 'input is saved')) {
        return 'Skipped: input is already saved';
    }
    const ran = results.filter((r) => r.status === 'ran');
    const here = ran.length ? String(ran.reduce((n, r) => n + r.matchCount, 0)) : results[0] ? resultText(results[0]) : '0';
    return `Matches here: ${here}${nowPart}`;
}

function errorText(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
}

let fileCounter = 0;
const newFileId = () => `f${Date.now().toString(36)}${++fileCounter}`;

/** Runs the pipeline, resuming from the first changed script when the last run had the same input. */
async function runCached(pool: PipelineWorkerPool, cache: { current: CachedRun | null }, scripts: RegexScript[], run: RunInput) {
    const { input, context, ...options } = run;
    const key = JSON.stringify(run);
    const previous = cache.current;
    const from = previous && previous.key === key ? resumeIndex(previous.scripts, scripts, options) : null;
    const result = await pool.run(scripts, input, context, {
        ...options,
        ...(from !== null && previous ? { resume: { fromIndex: from, results: previous.results } } : {}),
    });
    cache.current = { key, scripts, results: result.results };
    return result;
}

/** Variable reads per script object, so an edit rescans only the edited script. */
const readsCache = new WeakMap<RegexScript, VariableRead[]>();
function scanEntries(entries: Entry[]): ScannedVariable[] {
    const found = new Map<string, ScannedVariable>();
    entries.forEach((entry, index) => {
        let reads = readsCache.get(entry.script);
        if (!reads) {
            const s = entry.script;
            reads = [s.findRegex, s.replaceString, ...(Array.isArray(s.trimStrings) ? s.trimStrings : [])].flatMap((t) =>
                scanVariableReads(typeof t === 'string' ? t : ''),
            );
            readsCache.set(entry.script, reads);
        }
        for (const read of reads) {
            const key = `${read.scope}\u0000${read.name}`;
            const item = found.get(key) ?? { ...read, scripts: [] };
            if (item.scripts.at(-1) !== index) item.scripts.push(index);
            found.set(key, item);
        }
    });
    return [...found.values()].sort((a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name));
}

const warningsCache = new WeakMap<RegexScript, { media: boolean; list: ScriptWarning[] }>();
function warningsFor(script: RegexScript, allowExternalMedia: boolean): ScriptWarning[] {
    const cached = warningsCache.get(script);
    if (cached && cached.media === allowExternalMedia) return cached.list;
    const list = scriptWarnings(script, { allowExternalMedia });
    warningsCache.set(script, { media: allowExternalMedia, list });
    return list;
}

function isTextInput(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
}

export function App() {
    const [session, setSession] = useState<Session>(EMPTY_SESSION);
    const [history, setHistory] = useState<History>(() => createHistory([]));
    const [restored, setRestored] = useState(false);
    const [pasting, setPasting] = useState(false);
    const [pendingRegex, setPendingRegex] = useState<{ fileName: string; text: string } | null>(null);
    const [error, setError] = useState('');
    const [run, setRun] = useState<RunState | null>(null);
    const [runId, setRunId] = useState(0);
    const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
    const [moveNotice, setMoveNotice] = useState<MoveNotice | null>(null);
    const [dragProbe, setDragProbe] = useState('');
    const [inspect, setInspect] = useState<AsyncValue<import('../core/index.ts').InspectResult>>({ state: 'idle' });
    const [dependsOn, setDependsOn] = useState<AsyncValue<string | null>>({ state: 'idle' });
    const [inspectNonce, setInspectNonce] = useState(0);
    const runIdRef = useRef(0);
    const poolRef = useRef<PipelineWorkerPool | null>(null);
    const editorPoolRef = useRef<PipelineWorkerPool | null>(null);
    const dragPoolRef = useRef<PipelineWorkerPool | null>(null);
    const checkPoolRef = useRef<PipelineWorkerPool | null>(null);
    /** Timing check results per script, with the input they were measured on. */
    const scalingChecks = useRef(new WeakMap<RegexScript, { input: string; check: ScalingCheck }>());
    /** Warnings from the timing check, by script. */
    const [slowScripts, setSlowScripts] = useState<ReadonlyMap<RegexScript, ScriptWarning>>(new Map());
    const messageCache = useRef<CachedRun | null>(null);
    const reasoningCache = useRef<CachedRun | null>(null);
    const anchor = useRef<string | null>(null);
    const pendingMove = useRef<{ entries: Entry[]; before: Map<string, number> } | null>(null);

    const update = useCallback((patch: Partial<Session>) => setSession((s) => ({ ...s, ...patch })), []);
    const entries = history.present;
    const commitEntries = useCallback((next: Entry[], key: string | null = null) => setHistory((h) => commit(h, next, key)), []);
    /** Applies an edit to the latest entries, so quick keystrokes never build on stale ones. */
    const editEntries = useCallback((edit: (current: Entry[]) => Entry[], key: string | null = null) => setHistory((h) => commit(h, edit(h.present), key)), []);

    // Restore the session, then save every change.
    useEffect(() => {
        void loadSession<unknown>().then((saved) => {
            const value = restoreSession(saved);
            if (value) {
                setSession(value);
                const loaded = safe(() => loadScripts(value.files)).value;
                setHistory(createHistory(value.entries ?? loaded?.baseline ?? []));
            }
            setRestored(true);
        });
    }, []);
    useEffect(() => {
        if (!restored) return;
        const timer = setTimeout(() => void saveSession({ ...session, entries }), 200);
        return () => clearTimeout(timer);
    }, [session, entries, restored]);

    useEffect(() => {
        const pool = new PipelineWorkerPool(createBrowserWorker);
        const editorPool = new PipelineWorkerPool(createBrowserWorker);
        const dragPool = new PipelineWorkerPool(createBrowserWorker);
        const checkPool = new PipelineWorkerPool(createBrowserWorker);
        checkPoolRef.current = checkPool;
        poolRef.current = pool;
        editorPoolRef.current = editorPool;
        dragPoolRef.current = dragPool;
        window.__pipette = { runs: 0, lastWallMs: 0, renderedRun: 0 };
        return () => {
            pool.dispose();
            editorPool.dispose();
            dragPool.dispose();
            checkPool.dispose();
        };
    }, []);

    const scripts = useMemo(() => safe(() => loadScripts(session.files)), [session.files]);
    const baselineEntries = useMemo(() => scripts.value?.baseline ?? [], [scripts.value]);
    const baseline = useMemo(() => buildBaseline(baselineEntries), [baselineEntries]);
    const changes = useMemo(() => summarizeChanges(entries, baselineEntries, baseline), [entries, baselineEntries, baseline]);
    const chat = useMemo(() => safe(() => loadChat(session.chatFile)), [session.chatFile]);
    const messages = useMemo(() => currentMessages(session, chat.value), [session, chat.value]);
    const selected = messages.find((m) => m.index === session.messageIndex) ?? messages.at(-1) ?? null;
    const runScripts = useMemo(() => entries.map((e) => e.script), [entries]);
    // Warnings and variable reads parse every macro in the edited script, which takes tens of
    // milliseconds for Vexa's 280 KB replace string, so they follow the edits after a pause.
    const [settledEntries, setSettledEntries] = useState(entries);
    useEffect(() => {
        const timer = setTimeout(() => setSettledEntries(entries), 250);
        return () => clearTimeout(timer);
    }, [entries]);
    const scanned = useMemo(() => scanEntries(settledEntries), [settledEntries]);
    const warnings = useMemo(
        () =>
            new Map(
                settledEntries.map((e) => {
                    const list = warningsFor(e.script, session.allowExternalMedia);
                    const slow = slowScripts.get(e.script);
                    return [e.uid, slow ? [...list, slow] : list];
                }),
            ),
        [settledEntries, session.allowExternalMedia, slowScripts],
    );

    // The run inputs keep their identity while their content is the same, so typing in the
    // search box doesn't start a run.
    const runInputFresh = selected ? buildRunInput(session, chat.value, selected) : null;
    const runKey = JSON.stringify(runInputFresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const runInput = useMemo(() => runInputFresh, [runKey]);
    const reasoningFresh = selected && runInput ? buildReasoningRunInput(session, selected, runInput) : null;
    const reasoningKey = JSON.stringify(reasoningFresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    const reasoningInput = useMemo(() => reasoningFresh, [reasoningKey]);

    // Rerun after a pause. A newer run cancels one still in progress.
    useEffect(() => {
        // With no message selected, the preview and results are hidden, so the old run can stay.
        if (!restored || !runInput) return;
        const ranEntries = entries;
        const timer = setTimeout(() => {
            const pool = poolRef.current;
            if (!pool) return;
            void (async () => {
                try {
                    const result = await runCached(pool, messageCache, runScripts, runInput);
                    let reasoningOutput: string | null = null;
                    let reasoningResults: ScriptResult[] | null = null;
                    if (reasoningInput) {
                        const { durationMs: _durationMs, ...reasoningRun } = reasoningInput;
                        const reasoning = await runCached(pool, reasoningCache, runScripts, reasoningRun);
                        reasoningOutput = reasoning.output;
                        reasoningResults = reasoning.results;
                    }
                    setRun({
                        entries: ranEntries,
                        output: result.output,
                        results: result.results,
                        totalMs: result.totalMs,
                        wallMs: result.wallMs,
                        reasoningOutput,
                        reasoningResults,
                        reasoningDurationMs: reasoningInput?.durationMs ?? null,
                    });
                    runIdRef.current += 1;
                    setRunId(runIdRef.current);
                    if (window.__pipette) {
                        window.__pipette.runs = runIdRef.current;
                        window.__pipette.lastWallMs = result.wallMs;
                    }
                    setError('');
                } catch (e) {
                    if (e instanceof RunCancelledError) return;
                    setError(errorText(e));
                }
            })();
        }, RERUN_DELAY_MS);
        return () => clearTimeout(timer);
        // entries and runScripts change together.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [restored, runInput, reasoningInput, runScripts]);

    const resultsByUid = useMemo(() => {
        const map = new Map<string, ScriptResult>();
        if (!run) return map;
        for (const r of run.results) {
            const uid = run.entries[r.index]?.uid;
            if (uid) map.set(uid, r);
        }
        return map;
    }, [run]);

    // Timing check: after the runs settle, each script that ran is timed on padded copies of
    // its input, in a worker of its own. See src/core/pipeline/perf.ts.
    useEffect(() => {
        const pool = checkPoolRef.current;
        if (!run || !runInput || !pool) return;
        let cancelled = false;
        const { context, target, placement, depth, seed } = runInput;
        const timer = setTimeout(() => {
            void (async () => {
                for (const r of run.results) {
                    if (cancelled) return;
                    const script = run.entries[r.index]?.script;
                    if (!script || r.status !== 'ran') continue;
                    if (scalingChecks.current.get(script)?.input === r.input) continue;
                    let check: ScalingCheck;
                    try {
                        check = await pool.task({ kind: 'scaling', script, input: r.input, context, options: { target, placement, depth, seed } }, SCALING_LIMIT_MS);
                    } catch (e) {
                        if (!(e instanceof TaskTimeoutError)) return;
                        check = 'timeout';
                    }
                    if (cancelled) return;
                    scalingChecks.current.set(script, { input: r.input, check });
                    const warning = scalingWarning(check);
                    setSlowScripts((current) => {
                        if (!warning && !current.has(script)) return current;
                        // Keep only scripts still in the run, so old versions of edited scripts go.
                        const live = new Set(run.entries.map((e) => e.script));
                        const next = new Map([...current].filter(([s]) => live.has(s) && s !== script));
                        if (warning) next.set(script, warning);
                        return next;
                    });
                }
            })();
        }, SCALING_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [run, runInput]);

    /** Results on the message's reasoning, for scripts that ran on it. */
    const reasoningByUid = useMemo(() => {
        const map = new Map<string, ScriptResult>();
        for (const r of run?.reasoningResults ?? []) {
            const uid = run!.entries[r.index]?.uid;
            if (uid && r.status === 'ran') map.set(uid, r);
        }
        return map;
    }, [run]);

    // After a move, compare match counts once the run for the new order is in.
    useEffect(() => {
        const pending = pendingMove.current;
        if (!run || !pending || run.entries !== pending.entries) return;
        pendingMove.current = null;
        const changed: MoveNotice['changes'] = [];
        for (const [uid, before] of pending.before) {
            const after = resultsByUid.get(uid)?.matchCount;
            const entry = run.entries.find((e) => e.uid === uid);
            if (after !== undefined && after !== before && entry) changed.push({ name: entry.script.scriptName, before, after });
        }
        setMoveNotice(
            changed.length
                ? { text: `This move changed match counts for ${changed.length} ${changed.length === 1 ? 'script' : 'scripts'}`, changes: changed }
                : null,
        );
    }, [run, resultsByUid]);

    const matchCounts = () => new Map([...resultsByUid].map(([uid, r]) => [uid, r.matchCount]));

    const applyMove = (next: Entry[]) => {
        if (next.length === entries.length && next.every((e, i) => e === entries[i])) return;
        pendingMove.current = { entries: next, before: matchCounts() };
        setMoveNotice(null);
        commitEntries(next);
    };

    const doUndo = useCallback(() => {
        setHistory(undo);
        setMoveNotice(null);
        pendingMove.current = null;
    }, []);
    const doRedo = useCallback(() => {
        setHistory(redo);
        setMoveNotice(null);
        pendingMove.current = null;
    }, []);

    const selectedEntry = entries.find((e) => e.uid === session.selectedUid) ?? null;
    const selectionUids = () => (selection.size ? [...selection] : session.selectedUid ? [session.selectedUid] : []);

    const onMoveByOne = useCallback(
        (direction: -1 | 1) => {
            const uids = selection.size ? [...selection] : session.selectedUid ? [session.selectedUid] : [];
            if (uids.length) applyMove(moveByOne(entries, uids, direction));
        },
        // applyMove reads the current entries.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [selection, session.selectedUid, entries, resultsByUid],
    );

    // Undo and redo for the suite, and moving rows by keyboard.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const key = e.key.toLowerCase();
            const inSuiteField = !!(e.target as HTMLElement | null)?.closest?.('[data-suite-undo]');
            if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
                if (isTextInput(e.target) && !inSuiteField) return;
                e.preventDefault();
                if (key === 'y' || e.shiftKey) doRedo();
                else doUndo();
                return;
            }
            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTextInput(e.target)) {
                e.preventDefault();
                onMoveByOne(e.key === 'ArrowUp' ? -1 : 1);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [doUndo, doRedo, onMoveByOne]);

    // ---- Matches, Input, and Depends on for the open script ----
    const selectedResult = selectedEntry ? resultsByUid.get(selectedEntry.uid) : undefined;
    useEffect(() => {
        const pool = editorPoolRef.current;
        if (!selectedEntry || !selectedResult || !run || !runInput || !pool) {
            setInspect({ state: 'idle' });
            setDependsOn({ state: 'idle' });
            return;
        }
        let cancelled = false;
        setInspect({ state: 'running' });
        setDependsOn({ state: 'running' });
        const { context, target, placement, depth, seed } = runInput;
        const options = { target, placement, depth, seed };
        const script = selectedEntry.script;
        const timer = setTimeout(() => {
            void (async () => {
                try {
                    const value = await pool.task({ kind: 'inspect', script, input: selectedResult.input, context, options });
                    if (cancelled) return;
                    setInspect({ state: 'done', value });
                } catch (e) {
                    if (!cancelled && !(e instanceof RunCancelledError)) setInspect({ state: 'failed', error: errorText(e) });
                    return;
                }
                // Inputs of the steps before this one, without repeats. starts[j] is the first
                // step whose input is inputs[j].
                const step = run.results.indexOf(selectedResult);
                const inputs: string[] = [];
                const starts: number[] = [];
                for (let k = 0; k < step; k++) {
                    const text = run.results[k]!.input;
                    if (inputs.length === 0 || inputs.at(-1) !== text) {
                        inputs.push(text);
                        starts.push(k);
                    }
                }
                try {
                    const dep = await pool.task({ kind: 'dependsOn', script, inputs, current: selectedResult.input, context, options }, 5000);
                    if (cancelled) return;
                    if (dep.step === null) {
                        setDependsOn({ state: 'done', value: null });
                    } else {
                        // The step that turned inputs[j] into the next text.
                        const needed = run.results[(starts[dep.step + 1] ?? step) - 1]!;
                        setDependsOn({ state: 'done', value: `#${needed.index} ${needed.scriptName}` });
                    }
                } catch (e) {
                    if (!cancelled && !(e instanceof RunCancelledError)) setDependsOn({ state: 'failed', error: errorText(e) });
                }
            })();
        }, 120);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // selectedEntry changes identity on every edit to it, which is when this should rerun.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedEntry?.script, selectedResult, run, runInput, inspectNonce]);

    // ---- Drag preview: matches the dragged scripts would get at the position under the pointer ----
    const dragBase = useRef<{ key: string; inputs: Map<string, string>; output: string } | null>(null);
    /** `uids` are the dragged rows. A drag from the library has none, only `scripts`. */
    const dragState = useRef<{ key: string; uids: string[]; scripts: RegexScript[]; target: DropTarget | null } | null>(null);

    const probeDrag = useCallback(() => {
        const state = dragState.current;
        const pool = editorPoolRef.current;
        if (!state || !state.target || !run || !runInput || !pool || state.scripts.length === 0) return;
        const { uids, target } = state;
        const primary = uids.length ? resultsByUid.get(uids[0]!) : undefined;
        const nowText = uids.length ? (primary ? resultText(primary) : '…') : null;
        const firstIndex = Math.min(...uids.map((uid) => entries.findIndex((e) => e.uid === uid)));
        // Above the dragged rows, the current run has the right input. Below them, the input
        // must come from a run without the dragged scripts.
        const atUid = entries[target.index]?.uid;
        let input: string | undefined;
        if (target.index <= firstIndex) {
            input = atUid ? resultsByUid.get(atUid)?.input : run.output;
        } else {
            const base = dragBase.current;
            if (!base || base.key !== state.key) {
                setDragProbe(probeLine(null, nowText));
                return;
            }
            let k = target.index;
            while (k < entries.length && uids.includes(entries[k]!.uid)) k++;
            const uid = entries[k]?.uid;
            input = uid ? base.inputs.get(uid) : base.output;
        }
        if (input === undefined) return;
        const { context, placement, depth, seed, inputIsSaved } = runInput;
        // A drag moves one script, or a selection or group. The probe runs the first one, as the
        // label names it. A library bundle runs whole, since its scripts work together.
        const scripts = uids.length ? state.scripts.slice(0, 1) : state.scripts;
        void pool
            .task({ kind: 'probe', scripts, input, context, options: { target: runInput.target, placement, depth, seed, inputIsSaved } })
            .then((results) => {
                if (dragState.current !== state) return;
                setDragProbe(probeLine(results, nowText));
            })
            .catch(() => {});
    }, [entries, run, runInput, resultsByUid]);

    /** Starts, updates, or ends the probe for a drag. `uids` are rows in the list, or none for a library entry. */
    const setDragTarget = useCallback(
        (key: string, uids: string[], scripts: RegexScript[], target: DropTarget | null) => {
            if (!target) {
                dragState.current = null;
                setDragProbe('');
                // The probes used the editor's worker, so list the matches again.
                setInspectNonce((n) => n + 1);
                return;
            }
            const starting = !dragState.current || dragState.current.key !== key;
            dragState.current = { key, uids, scripts, target };
            if (starting && uids.length && runInput && dragPoolRef.current) {
                dragBase.current = null;
                const remaining = entries.filter((e) => !uids.includes(e.uid));
                const { input, context, ...options } = runInput;
                void dragPoolRef.current
                    .run(
                        remaining.map((e) => e.script),
                        input,
                        context,
                        options,
                    )
                    .then((result) => {
                        if (dragState.current?.key !== key) return;
                        const inputs = new Map<string, string>();
                        for (const r of result.results) inputs.set(remaining[r.index]!.uid, r.input);
                        dragBase.current = { key, inputs, output: result.output };
                        probeDrag();
                    })
                    .catch(() => {});
            }
            probeDrag();
        },
        [entries, runInput, probeDrag],
    );

    const onDragTarget = useCallback(
        (uids: string[], target: DropTarget | null) => {
            const scripts = uids.map((uid) => entries.find((e) => e.uid === uid)?.script).filter((x): x is RegexScript => !!x);
            setDragTarget(`rows:${uids.join(',')}`, uids, scripts, target);
        },
        [entries, setDragTarget],
    );

    // ---- Editing ----
    const onSelect = (uid: string, mode: 'single' | 'toggle' | 'range', order: string[]) => {
        if (mode === 'toggle') {
            const next = new Set(selection);
            if (next.has(uid)) next.delete(uid);
            else next.add(uid);
            setSelection(next);
        } else if (mode === 'range' && anchor.current) {
            const a = order.indexOf(anchor.current);
            const b = order.indexOf(uid);
            if (a !== -1 && b !== -1) setSelection(new Set(order.slice(Math.min(a, b), Math.max(a, b) + 1)));
        } else {
            setSelection(new Set([uid]));
            anchor.current = uid;
        }
        if (mode !== 'range') anchor.current = uid;
        update({ selectedUid: uid });
    };

    const addScript = () => {
        const source: Source = selectedEntry?.source ?? entries.at(-1)?.source ?? 'global';
        const entry: Entry = { uid: newUid(), source, origin: null, script: newScript(uniqueName(entries, 'New script')) };
        commitEntries(insertAfter(entries, entry, selectedEntry?.uid ?? null));
        setSelection(new Set([entry.uid]));
        anchor.current = entry.uid;
        update({ selectedUid: entry.uid, editorTab: 'settings' });
    };

    const duplicate = () => {
        if (!selectedEntry) return;
        const result = duplicateEntry(entries, selectedEntry.uid);
        if (!result) return;
        commitEntries(result.entries);
        setSelection(new Set([result.uid]));
        anchor.current = result.uid;
        update({ selectedUid: result.uid });
    };

    const remove = () => {
        const uids = selectionUids();
        if (!uids.length) return;
        commitEntries(removeEntries(entries, uids));
        setSelection(new Set());
        update({ selectedUid: null });
    };

    // ---- Display ----
    const theme = useMemo(() => applyTheme(session.theme ?? DARK_LITE), [session.theme]);
    const formatter = useMemo(
        () => createFormatter(createSanitizer(window, { mediaAllowed: session.allowExternalMedia, baseUrl: DEFAULT_BASE_URL })),
        [session.allowExternalMedia],
    );
    const frameMessage = useMemo<FrameMessage | null>(() => {
        if (!run || !selected || session.target !== 'display') return null;
        const reasoningHtml = run.reasoningOutput ? formatter.afterRegex(run.reasoningOutput, { name: '', isUser: false, isSystem: false, isReasoning: true }) : '';
        return {
            index: selected.index,
            name: selected.name,
            isUser: selected.isUser,
            isSystem: selected.isSystem,
            swipeId: session.swipes[selected.index] ?? selected.swipeId,
            swipeCount: selected.swipes.length,
            isLast: selected === messages.at(-1),
            html: timed('formatMs', () => formatter.afterRegex(run.output, selected)),
            ...(reasoningHtml ? { reasoningHtml, reasoningDurationMs: run.reasoningDurationMs } : {}),
        };
    }, [run, selected, session.target, session.swipes, messages, formatter]);

    const onRendered = useCallback(() => {
        if (window.__pipette) {
            window.__pipette.renderedRun = runIdRef.current;
            window.__pipette.renderedAt = performance.now();
        }
        document.body.dataset.renderedRun = String(runIdRef.current);
    }, []);

    // ---- Opening files ----
    const resetSuite = (files: ScriptsFile[], next: Entry[]) => {
        if (window.__pipette) window.__pipette.listStartAt = performance.now();
        update({ files, entries: null, selectedUid: null });
        setHistory(createHistory(next));
        setSelection(new Set());
        setMoveNotice(null);
        pendingMove.current = null;
    };

    const addScriptsFile = (fileName: string, text: string, source: Source) => {
        const file: ScriptsFile = { id: newFileId(), fileName, text, source };
        const loaded = loadScriptsFile(file);
        // SillyTavern has one preset selected at a time, so a new preset replaces the old one.
        const replaced = loaded.kind === 'preset' ? session.files.filter((f) => safe(() => loadScriptsFile(f).kind).value === 'preset') : [];
        const gone = new Set(replaced.map((f) => f.id));
        const kept = entries.filter((e) => !e.origin || !gone.has(e.origin.fileId));
        const at = sourceEnd(kept, source);
        const added = entriesFromScripts(file.id, source, loaded.scripts);
        resetSuite([...session.files.filter((f) => !gone.has(f.id)), file], sortBySource([...kept.slice(0, at), ...added, ...kept.slice(at)]));
    };

    async function open(file: File) {
        try {
            const dropped = detectFile(file.name, await file.text());
            switch (dropped.kind) {
                case 'theme':
                    update({ theme: dropped.theme });
                    break;
                case 'chat':
                    update({
                        chatFile: { fileName: dropped.fileName, text: dropped.text },
                        source: 'chat',
                        messageIndex: null,
                        swipes: {},
                        inputIsSaved: true,
                        depthOverride: null,
                        chatVariables: null,
                        userName: null,
                        charName: null,
                    });
                    break;
                case 'preset':
                    addScriptsFile(dropped.fileName, dropped.text, 'preset');
                    break;
                default:
                    setPendingRegex({ fileName: dropped.fileName, text: dropped.text });
            }
            setError('');
        } catch (e) {
            setError(errorText(e));
        }
    }

    // Dropping a file on the window opens it.
    useEffect(() => {
        const over = (e: DragEvent) => e.preventDefault();
        const drop = (e: DragEvent) => {
            e.preventDefault();
            for (const file of e.dataTransfer?.files ?? []) void open(file);
        };
        window.addEventListener('dragover', over);
        window.addEventListener('drop', drop);
        return () => {
            window.removeEventListener('dragover', over);
            window.removeEventListener('drop', drop);
        };
    });

    const loadError = scripts.error || chat.error;
    const defaults = {
        user: chat.value?.userName ?? 'User',
        char: chat.value?.charName ?? 'Character',
        chatVariables: Object.fromEntries(Object.entries(chat.value?.variables ?? {}).map(([k, v]) => [k, variableText(v)])),
    };
    const count = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;

    return (
        <div className="app">
            <TopBar
                scripts={scripts.value}
                session={session}
                update={update}
                onOpen={(file) => void open(file)}
                onPaste={() => setPasting(true)}
                onClear={() => {
                    void clearSession();
                    setSession(EMPTY_SESSION);
                    setHistory(createHistory([]));
                    setSelection(new Set());
                    setRun(null);
                    messageCache.current = null;
                    reasoningCache.current = null;
                }}
            />
            {(error || loadError) && (
                <p className="error-banner" role="alert">
                    {error || loadError}
                </p>
            )}
            {pendingRegex && (
                <SourceDialog
                    fileName={pendingRegex.fileName}
                    onCancel={() => setPendingRegex(null)}
                    onChoose={(source) => {
                        try {
                            addScriptsFile(pendingRegex.fileName, pendingRegex.text, source);
                        } catch (e) {
                            setError(errorText(e));
                        }
                        setPendingRegex(null);
                    }}
                />
            )}
            {pasting && (
                <PasteDialog
                    onCancel={() => setPasting(false)}
                    onDone={(pasted) => {
                        update({ pasted, source: 'paste', inputIsSaved: false, messageIndex: null, depthOverride: null });
                        setPasting(false);
                    }}
                />
            )}
            <div className="columns">
                <aside className="left">
                    <MessagesPanel messages={messages} selected={selected} session={session} update={update} />
                    <VariablesPanel session={session} update={update} scripts={scripts.value} scanned={scanned} defaults={defaults} />
                </aside>
                <main className="center">
                    {selected ? (
                        <PreviewPane
                            session={session}
                            update={update}
                            rawText={runInput?.input ?? ''}
                            modifiedText={run?.output ?? null}
                            reasoningText={session.target !== 'display' ? (run?.reasoningOutput ?? null) : null}
                            frameMessage={frameMessage}
                            theme={theme}
                            onImportTheme={(file) => void open(file)}
                            runId={runId}
                            onRendered={onRendered}
                        />
                    ) : (
                        <p className="empty">Open a chat or paste text to see a message. Open a preset or regex file to run its scripts.</p>
                    )}
                </main>
                <aside className="right">
                    <section className="pipeline" aria-label="Pipeline">
                        <div className="list-head">
                            <h2>Scripts</h2>
                            <span className="hint" data-testid="change-summary">
                                {count(entries.length, 'script')}
                                {changes.changed > 0 && ` · ${count(changes.changed, 'change')}`}
                                {changes.reordered && ' · new order'}
                            </span>
                            <span className="total" data-testid="total-time">
                                {run ? `${run.totalMs.toFixed(1)} ms` : ''}
                            </span>
                            <span className="spacer" />
                            <button type="button" disabled={history.past.length === 0} title="Ctrl+Z" onClick={doUndo}>
                                Undo
                            </button>
                            <button type="button" disabled={history.future.length === 0} title="Ctrl+Shift+Z" onClick={doRedo}>
                                Redo
                            </button>
                            <button
                                type="button"
                                disabled={changes.changed === 0 && !changes.reordered}
                                onClick={() => commitEntries(baselineEntries)}
                            >
                                Revert all
                            </button>
                        </div>
                        <div className="list-actions">
                            <button type="button" onClick={addScript}>
                                New script
                            </button>
                            <button type="button" disabled={!selectedEntry} onClick={duplicate}>
                                Duplicate
                            </button>
                            <button type="button" disabled={selectionUids().length === 0} onClick={remove}>
                                Delete
                            </button>
                        </div>
                        <PipelineList
                            entries={entries}
                            baseline={baseline}
                            results={resultsByUid}
                            reasoningResults={reasoningByUid}
                            warnings={warnings}
                            session={session}
                            update={update}
                            selection={selection}
                            onSelect={onSelect}
                            onToggle={(uids, disabled) => editEntries((current) => setDisabled(current, uids, disabled))}
                            onMove={(uids, target) => applyMove(moveEntries(entries, uids, target.index, target.source))}
                            onMoveByOne={onMoveByOne}
                            onDragTarget={onDragTarget}
                            dragProbe={dragProbe}
                            moveNotice={moveNotice}
                            onUndoMove={doUndo}
                            onCloseNotice={() => setMoveNotice(null)}
                        />
                    </section>
                    {selectedEntry && (
                        <ScriptEditor
                            entry={selectedEntry}
                            result={selectedResult}
                            change={entryChange(selectedEntry, baseline)}
                            warnings={warnings.get(selectedEntry.uid) ?? []}
                            tab={session.editorTab}
                            onTab={(editorTab) => update({ editorTab })}
                            onChange={(patch, key) => editEntries((current) => updateScript(current, selectedEntry.uid, patch), key)}
                            onRevert={() => commitEntries(revertEntry(entries, selectedEntry.uid, baseline))}
                            inspect={inspect}
                            dependsOn={dependsOn}
                        />
                    )}
                </aside>
            </div>
        </div>
    );
}
