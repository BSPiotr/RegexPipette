// The app screen: top bar, messages and variables on the left, the preview in the center,
// and the pipeline list with the script editor on the right. Any change reruns the pipeline
// after a short pause, from the first changed script onward.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    entryPreviewSettings,
    FRONTENDS,
    limitLoops,
    lookbehindRewrites,
    scanVariableReads,
    serializeLibraryPack,
    replaceColor,
    setKnobValue,
    type AnimationOwner,
    type LibraryEntry,
    type Rgba,
    type RegexScript,
    type RewriteCheck,
    type RewriteInput,
    type SourceSpan,
    type StepDiff,
    type ScannedVariable,
    type RunWrite,
    type ScriptResult,
    type VariableRead,
} from '../core/index.ts';
import { applyTheme, createFormatter, createSanitizer, DARK_LITE, DEFAULT_BASE_URL, type FrameMessage } from '../render/index.ts';
import { createBrowserWorker } from '../worker/browser.ts';
import { PipelineWorkerPool, RunCancelledError, TaskTimeoutError } from '../worker/pool.ts';
import {
    buildReasoningRunInput,
    buildRunInput,
    currentMessages,
    detectFile,
    EMPTY_SESSION,
    isEdited,
    keepOtherSources,
    loadChat,
    loadScripts,
    loadScriptsFile,
    messageKey,
    originalText,
    restoreSession,
    variableText,
    type RunInput,
    type ScriptsFile,
    type LeftTab,
    type Session,
} from './model.ts';
import { addressWithoutLinks, fetchLinkedFile, linkName, linksFromAddress, type LinkedFile } from './links.ts';
import { ExportMenu, ReviewDialog, UnsavedDialog, type ExportOption } from './ExportDialogs.tsx';
import { canExport, downloadText, planExport, type ExportScope } from './export.ts';
import { findGroups } from './groups.ts';
import { chooseAll, entriesForChoice, groupsOf, insertAfterRow, insertAt, librarySource, makeLibraryEntry, suiteEntriesFor, type Choice } from './library.ts';
import { ChooseDialog, LIBRARY_COLUMN, LibraryOffer, LibraryPanel, type LibraryPreview } from './LibraryPanel.tsx';
import { LinkDialog, MessagesPanel, PasteDialog, SourceDialog, TopBar, VariablesPanel, type VariableWriteRow } from './panels.tsx';
import { PipelineList, type DropTarget, type MoveNotice } from './PipelineList.tsx';
import { PreviewPane } from './PreviewPane.tsx';
import { ScriptEditor, type AsyncValue } from './ScriptEditor.tsx';
import { ElementPanel } from './ElementPanel.tsx';
import { AnimationsPanel } from './AnimationsPanel.tsx';
import { VariantsPanel } from './VariantsPanel.tsx';
import type { VariantRuns } from './variants.ts';
import { applyPause } from './animations.ts';
import { StepView, type Step } from './StepView.tsx';
import { colorsOf, knobsOf, type ColorScope, type EditPhase } from './knob-list.ts';
import { ColorsPanel } from './ColorsPanel.tsx';
import { elementPath, resolvePath, sourceOf } from './pipette.ts';
import { clearSession, loadSession, saveSession } from './session.ts';
import {
    buildBaseline,
    commit,
    createHistory,
    dragEdit,
    duplicateEntry,
    endDrag,
    entriesFromScripts,
    entryChange,
    insertAfter,
    moveByOne,
    moveEntries,
    newScript,
    newUid,
    originKey,
    redo,
    removeEntries,
    resumeIndex,
    revertEntry,
    setDisabled,
    sortBySource,
    sourceEnd,
    SOURCES,
    summarizeChanges,
    undo,
    uniqueName,
    updateScript,
    uuid,
    type Entry,
    type History,
    type Source,
} from './suite.ts';
import { timed } from './timing.ts';
import { cleanAfterOpen, cleanStateOf, markExported, unexportedUids, unsavedText, type CleanState } from './unsaved.ts';
import { useLibrary } from './useLibrary.ts';
import { conversionWarning, scalingWarning, scriptWarnings, type ScalingCheck, type ScriptWarning } from './warnings.ts';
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
    /** Which script wrote each part of the output, when the run tracked sources for the pipette. */
    sourceMap: SourceSpan[] | null;
    reasoningSourceMap: SourceSpan[] | null;
    /** Variable writes in the message's run, then in the reasoning's run. */
    writes: VariableWriteRow[];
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
    if (r.status === 'skipped' && r.skipReason === 'disabled') return 'off';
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

/** A run's variable writes with the names of the scripts that made them, for the Variables tab. */
function writeRows(writes: RunWrite[], entries: Entry[], reasoning: boolean): VariableWriteRow[] {
    return writes.map((w) => ({
        ...w,
        scriptName: w.script === null ? null : entries[w.script]?.script.scriptName || 'Untitled script',
        reasoning,
    }));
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
    const [linking, setLinking] = useState(false);
    /** Names of the linked files still downloading. */
    const [linksLoading, setLinksLoading] = useState<string[]>([]);
    /** Downloaded files waiting to open, one per render. */
    const [linkQueue, setLinkQueue] = useState<LinkedFile[]>([]);
    /** Kept apart from `error`, which the next finished run clears. */
    const [linkErrors, setLinkErrors] = useState<string[]>([]);
    /** The app's address still has its link parameters. */
    const [addressLinks, setAddressLinks] = useState(false);
    const addressRead = useRef(false);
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
    const fixPoolRef = useRef<PipelineWorkerPool | null>(null);
    const stepPoolRef = useRef<PipelineWorkerPool | null>(null);
    /** Runs for the Variants panel. Made the first time the panel runs, since each pool starts two workers. */
    const variantPoolRef = useRef<PipelineWorkerPool | null>(null);
    const [variantRuns, setVariantRuns] = useState<AsyncValue<VariantRuns>>({ state: 'idle' });
    /** The step view's script, by its place in the run. */
    const [stepScript, setStepScript] = useState<number | null>(null);
    const [stepDiff, setStepDiff] = useState<AsyncValue<StepDiff>>({ state: 'idle' });
    const [stepMessage, setStepMessage] = useState<FrameMessage | null>(null);
    const [rewriteChecks, setRewriteChecks] = useState<AsyncValue<RewriteCheck[]> | null>(null);
    /** Timing check results per script, with the input they were measured on. */
    const scalingChecks = useRef(new WeakMap<RegexScript, { input: string; check: ScalingCheck }>());
    const [notice, setNotice] = useState('');
    const lib = useLibrary(setError);
    /** The question after opening a file: add its scripts to the library. */
    const [offer, setOffer] = useState<{ fileId: string; fileName: string; isPreset: boolean; count: number } | null>(null);
    /** The file whose scripts the Choose dialog lists. */
    const [choosing, setChoosing] = useState<string | null>(null);
    const [exportScope, setExportScope] = useState<ExportScope | null>(null);
    const [confirm, setConfirm] = useState<{ action: 'Open' | 'Clear'; proceed: () => void } | null>(null);
    /** What to do after an export started from `Export first`. */
    const afterExport = useRef<(() => void) | null>(null);
    const [libraryChecked, setLibraryChecked] = useState<ReadonlySet<string>>(new Set());
    const [libraryDrag, setLibraryDrag] = useState<{ id: string; entry: LibraryEntry; x: number; y: number } | null>(null);
    const libraryTarget = useRef<DropTarget | null>(null);
    const [libraryPreview, setLibraryPreview] = useState<LibraryPreview>({ state: 'idle' });
    const libraryPoolRef = useRef<PipelineWorkerPool | null>(null);
    /** Warnings from the timing check, by script. */
    const [slowScripts, setSlowScripts] = useState<ReadonlyMap<RegexScript, ScriptWarning>>(new Map());
    const [showColors, setShowColors] = useState(false);
    // ---- Pipette ----
    const [pipette, setPipette] = useState(false);
    /** The picked element's path from `#chat`, kept across renders. */
    const [pickPath, setPickPath] = useState<number[] | null>(null);
    const [pickedEl, setPickedEl] = useState<Element | null>(null);
    const frameDoc = useRef<Document | null>(null);
    /** Counts renders of the preview frame, so panels that read it know when to read again. */
    const [frameRender, setFrameRender] = useState(0);
    const [frameDocument, setFrameDocument] = useState<Document | null>(null);
    // ---- Animations ----
    const [animationsOpen, setAnimationsOpen] = useState(false);
    const [pauseAll, setPauseAll] = useState(false);
    const [pausedKeys, setPausedKeys] = useState<ReadonlySet<string>>(new Set());
    const [searchKeys, setSearchKeys] = useState<ReadonlySet<string> | null>(null);
    /** The run tracks sources for the pipette, and for the Animations panel's script names. */
    const tracking = pipette || animationsOpen;
    /** A knob drag is in progress: runs start on the next frame, one at a time. */
    const dragging = useRef(false);
    const runInFlight = useRef(false);
    const runPending = useRef(false);
    const [runNonce, setRunNonce] = useState(0);
    /** performance.now() of the latest knob change not yet in a run, and per run id once it is. */
    const knobChangeAt = useRef<number | null>(null);
    const knobRunAt = useRef(new Map<number, number>());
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
        // StrictMode runs this twice. Only the last restore counts, so none lands after a linked file opened.
        let cancelled = false;
        void loadSession<unknown>().then((saved) => {
            if (cancelled) return;
            const value = restoreSession(saved);
            if (value) {
                setSession(value);
                const loaded = safe(() => loadScripts(value.files)).value;
                setHistory(createHistory(value.entries ?? loaded?.baseline ?? []));
            }
            setRestored(true);
        });
        return () => {
            cancelled = true;
        };
    }, []);
    useEffect(() => {
        if (!restored) return;
        const timer = setTimeout(() => {
            // A full browser storage rejects the save. Say so, since a reload would lose the work.
            saveSession({ ...session, entries }).catch((e: unknown) => setError(`The session couldn't be saved in the browser: ${errorText(e)}`));
        }, 200);
        return () => clearTimeout(timer);
    }, [session, entries, restored]);

    useEffect(() => {
        const pool = new PipelineWorkerPool(createBrowserWorker);
        const editorPool = new PipelineWorkerPool(createBrowserWorker);
        const dragPool = new PipelineWorkerPool(createBrowserWorker);
        const checkPool = new PipelineWorkerPool(createBrowserWorker);
        checkPoolRef.current = checkPool;
        const fixPool = new PipelineWorkerPool(createBrowserWorker);
        fixPoolRef.current = fixPool;
        const stepPool = new PipelineWorkerPool(createBrowserWorker);
        stepPoolRef.current = stepPool;
        const libraryPool = new PipelineWorkerPool(createBrowserWorker);
        libraryPoolRef.current = libraryPool;
        poolRef.current = pool;
        editorPoolRef.current = editorPool;
        dragPoolRef.current = dragPool;
        window.__pipette = { runs: 0, lastWallMs: 0, renderedRun: 0 };
        return () => {
            pool.dispose();
            editorPool.dispose();
            dragPool.dispose();
            checkPool.dispose();
            fixPool.dispose();
            stepPool.dispose();
            libraryPool.dispose();
            variantPoolRef.current?.dispose();
            variantPoolRef.current = null;
        };
    }, []);

    const scripts = useMemo(() => safe(() => loadScripts(session.files)), [session.files]);
    const baselineEntries = useMemo(() => scripts.value?.baseline ?? [], [scripts.value]);
    const baseline = useMemo(() => buildBaseline(baselineEntries), [baselineEntries]);
    const changes = useMemo(() => summarizeChanges(entries, baselineEntries, baseline), [entries, baselineEntries, baseline]);
    // Changes since the last open or export, for the prompt before opening another file.
    const clean = useMemo(() => session.clean ?? cleanStateOf(baselineEntries), [session.clean, baselineEntries]);
    const unexported = useMemo(() => unexportedUids(entries, clean), [entries, clean]);
    const hasUnexported = unexported.size > 0;
    useEffect(() => {
        if (!hasUnexported) return;
        const warn = (e: BeforeUnloadEvent) => {
            e.preventDefault();
            // Older browsers show the prompt only when returnValue is set.
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', warn);
        return () => window.removeEventListener('beforeunload', warn);
    }, [hasUnexported]);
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
    // Notes from converting another frontend's scripts, by the script's place in its file.
    const conversionWarnings = useMemo(() => {
        const map = new Map<string, ScriptWarning>();
        for (const file of scripts.value?.files ?? []) {
            const byScript = new Map<number, string[]>();
            for (const note of file.notes) {
                if (note.script !== null) byScript.set(note.script, [...(byScript.get(note.script) ?? []), note.message]);
            }
            for (const [index, notes] of byScript) {
                map.set(originKey({ fileId: file.file.id, index }), conversionWarning(FRONTENDS[file.frontend].name, notes));
            }
        }
        return map;
    }, [scripts.value]);
    const warnings = useMemo(
        () =>
            new Map(
                settledEntries.map((e) => {
                    const list = warningsFor(e.script, session.allowExternalMedia);
                    const slow = slowScripts.get(e.script);
                    const converted = e.origin ? conversionWarnings.get(originKey(e.origin)) : undefined;
                    // Reuse the cached list when nothing is added, so rows keep their props.
                    return [e.uid, converted || slow ? [...(converted ? [converted] : []), ...list, ...(slow ? [slow] : [])] : list];
                }),
            ),
        [settledEntries, session.allowExternalMedia, slowScripts, conversionWarnings],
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

    // Rerun after a pause. A newer run cancels one still in progress. During a knob drag the
    // run starts on the next frame instead, and waits for the one in progress, since cancelling
    // a run replaces its worker.
    useEffect(() => {
        // With no message selected, the preview and results are hidden, so the old run can stay.
        if (!restored || !runInput) return;
        if (dragging.current && runInFlight.current) {
            runPending.current = true;
            return;
        }
        const ranEntries = entries;
        const start = () => {
            const pool = poolRef.current;
            if (!pool) return;
            const knobAt = knobChangeAt.current;
            knobChangeAt.current = null;
            runInFlight.current = true;
            void (async () => {
                try {
                    const result = await runCached(pool, messageCache, runScripts, { ...runInput, trackSources: tracking });
                    let reasoningOutput: string | null = null;
                    let reasoningResults: ScriptResult[] | null = null;
                    let reasoningSourceMap: SourceSpan[] | null = null;
                    let reasoningWrites: RunWrite[] = [];
                    if (reasoningInput) {
                        const { durationMs: _durationMs, ...reasoningRun } = reasoningInput;
                        const reasoning = await runCached(pool, reasoningCache, runScripts, { ...reasoningRun, trackSources: tracking });
                        reasoningOutput = reasoning.output;
                        reasoningResults = reasoning.results;
                        reasoningSourceMap = reasoning.sourceMap ?? null;
                        reasoningWrites = reasoning.writes ?? [];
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
                        sourceMap: result.sourceMap ?? null,
                        reasoningSourceMap,
                        writes: [
                            ...writeRows(result.writes ?? [], ranEntries, false),
                            ...writeRows(reasoningWrites, ranEntries, true),
                        ],
                    });
                    runIdRef.current += 1;
                    setRunId(runIdRef.current);
                    if (knobAt !== null) knobRunAt.current.set(runIdRef.current, knobAt);
                    if (window.__pipette) {
                        window.__pipette.runs = runIdRef.current;
                        window.__pipette.lastWallMs = result.wallMs;
                    }
                    setError('');
                } catch (e) {
                    if (e instanceof RunCancelledError) return;
                    setError(errorText(e));
                } finally {
                    runInFlight.current = false;
                    if (runPending.current) {
                        runPending.current = false;
                        setRunNonce((n) => n + 1);
                    }
                }
            })();
        };
        if (dragging.current) {
            const frame = requestAnimationFrame(start);
            return () => cancelAnimationFrame(frame);
        }
        const timer = setTimeout(start, RERUN_DELAY_MS);
        return () => clearTimeout(timer);
        // entries and runScripts change together.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [restored, runInput, reasoningInput, runScripts, tracking, runNonce]);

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
    // Undo or Revert all can remove the open row, so a stale uid doesn't count.
    const selectionUids = () =>
        (selection.size ? [...selection] : session.selectedUid ? [session.selectedUid] : []).filter((uid) => entries.some((e) => e.uid === uid));

    const onMoveByOne = useCallback(
        (direction: -1 | 1) => {
            const uids = selection.size ? [...selection] : session.selectedUid ? [session.selectedUid] : [];
            if (uids.length) applyMove(moveByOne(entries, uids, direction));
        },
        // applyMove reads the current entries.
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [selection, session.selectedUid, entries, resultsByUid],
    );

    const leavePipette = useCallback(() => {
        setPipette(false);
        setPickPath(null);
    }, []);
    const togglePipette = useCallback(() => {
        if (pipette) {
            leavePipette();
            return;
        }
        setPipette(true);
        if (session.target !== 'display') update({ target: 'display' });
    }, [pipette, leavePipette, session.target, update]);

    /** Moves the step view by one step, when it's shown. Read by the key handler below. */
    const stepKeys = useRef<((by: -1 | 1) => void) | null>(null);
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
            if (!e.ctrlKey && !e.metaKey && !e.altKey && key === 'p' && !isTextInput(e.target)) {
                e.preventDefault();
                togglePipette();
                return;
            }
            if (e.key === 'Escape' && pipette && !isTextInput(e.target) && !document.querySelector('[role="dialog"]')) {
                leavePipette();
                return;
            }
            if (stepKeys.current && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !isTextInput(e.target)) {
                e.preventDefault();
                stepKeys.current(e.key === 'ArrowLeft' ? -1 : 1);
                return;
            }
            if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !isTextInput(e.target)) {
                e.preventDefault();
                onMoveByOne(e.key === 'ArrowUp' ? -1 : 1);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [doUndo, doRedo, onMoveByOne, togglePipette, leavePipette, pipette]);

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

    // ---- Faster patterns for the open script, checked on every message of the chat ----
    const selectedIndex = selectedEntry ? entries.indexOf(selectedEntry) : -1;
    const hasRewrites = !!selectedEntry && lookbehindRewrites(selectedEntry.script.findRegex).length > 0;
    useEffect(() => {
        const pool = fixPoolRef.current;
        if (!hasRewrites || !selectedResult || !runInput || !pool || selectedIndex < 0) {
            setRewriteChecks(null);
            return;
        }
        let cancelled = false;
        setRewriteChecks({ state: 'running' });
        const toInput = (r: RunInput): RewriteInput => {
            const { input, context, ...options } = r;
            return { input, context, options };
        };
        const others = messages.filter((m) => m !== selected).map((m) => toInput(buildRunInput(session, chat.value, m)));
        const timer = setTimeout(() => {
            pool
                .task(
                    {
                        kind: 'rewrites',
                        scripts: runScripts,
                        index: selectedIndex,
                        current: { ...toInput(runInput), input: selectedResult.input },
                        messages: [toInput(runInput), ...others],
                    },
                    30_000,
                )
                .then((value) => !cancelled && setRewriteChecks({ state: 'done', value }))
                .catch((e: unknown) => {
                    if (!cancelled && !(e instanceof RunCancelledError)) setRewriteChecks({ state: 'failed', error: errorText(e) });
                });
        }, 400);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // Runs again for a new script text, a new run, or a new message.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasRewrites, selectedEntry?.script, selectedResult, runInput, selectedIndex]);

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

    // ---- Message edits and variants ----
    useEffect(() => {
        if (window.__pipette) window.__pipette.chatFileText = session.chatFile?.text;
    }, [session.chatFile]);
    const selectedKey = selected ? messageKey(session, selected) : null;
    const selectedVariants = useMemo(() => (selectedKey ? (session.variants[selectedKey] ?? []) : []), [selectedKey, session.variants]);
    const onEditRaw = (text: string) => {
        if (!selected) return;
        setSession((s) => {
            const key = messageKey(s, selected);
            const edits = { ...s.edits };
            // Typing the file's text back counts as no edit.
            if (text === originalText(s, selected)) delete edits[key];
            else edits[key] = text;
            return { ...s, edits };
        });
    };
    const resetMessage = () => {
        if (!selected) return;
        setSession((s) => {
            const prefix = `${s.source}:${selected.index}:`;
            return { ...s, edits: Object.fromEntries(Object.entries(s.edits).filter(([k]) => !k.startsWith(prefix))) };
        });
    };
    const saveVariant = (name: string) => {
        if (!selected) return;
        setSession((s) => {
            const key = messageKey(s, selected);
            const text = s.edits[key];
            if (text === undefined) return s;
            const list = (s.variants[key] ?? []).filter((v) => v.name !== name);
            return { ...s, variants: { ...s.variants, [key]: [...list, { name, text }] }, variantsOpen: true };
        });
    };
    /** Shows a Variants column in the message: 0 is the text from the file. */
    const openVariant = (column: number, uid: string | null) => {
        if (!selected) return;
        setSession((s) => {
            const key = messageKey(s, selected);
            const edits = { ...s.edits };
            const variant = (s.variants[key] ?? [])[column - 1];
            if (column === 0 || !variant) delete edits[key];
            else edits[key] = variant.text;
            return { ...s, edits };
        });
        if (uid) openScript(uid);
    };
    const deleteVariant = (i: number) => {
        if (!selectedKey) return;
        setSession((s) => ({ ...s, variants: { ...s.variants, [selectedKey]: (s.variants[selectedKey] ?? []).filter((_, k) => k !== i) } }));
    };
    const copyVariantToSample = (entryId: string, i: number) => {
        const entry = lib.library.find((e) => e.id === entryId);
        const variant = selectedVariants[i];
        if (!entry || !variant) return;
        void lib.save({ ...entry, sample: variant.text }).then(() => setNotice(`The sample text of ${entry.name} is now ${variant.name}.`));
    };
    // The suite's match counts on the message and each variant, while the panel is open.
    const variantInputs = useMemo(() => {
        if (!session.variantsOpen || !selected || selectedVariants.length === 0) return null;
        return [buildRunInput(session, chat.value, selected, null), ...selectedVariants.map((v) => buildRunInput(session, chat.value, selected, v.text))];
        // runKey covers every session field the runs read.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [session.variantsOpen, selectedVariants, runKey]);
    useEffect(() => {
        if (!variantInputs) return;
        let cancelled = false;
        const scripts = runScripts;
        const ranEntries = entries;
        const timer = setTimeout(() => {
            setVariantRuns({ state: 'running' });
            const pool = (variantPoolRef.current ??= new PipelineWorkerPool(createBrowserWorker));
            void (async () => {
                try {
                    const counts: Map<number, number>[] = [];
                    for (const run of variantInputs) {
                        const { input, context, ...options } = run;
                        const result = await pool.run(scripts, input, context, options);
                        if (cancelled) return;
                        counts.push(new Map(result.results.filter((r) => r.status === 'ran').map((r) => [r.index, r.matchCount])));
                    }
                    if (!cancelled) setVariantRuns({ state: 'done', value: { entries: ranEntries, counts } });
                } catch (e) {
                    if (!cancelled && !(e instanceof RunCancelledError)) setVariantRuns({ state: 'failed', error: errorText(e) });
                }
            })();
        }, RERUN_DELAY_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
        // entries and runScripts change together.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [variantInputs, runScripts]);
    /** Which Variants column the message shows now, or -1. */
    const currentVariant = (() => {
        if (!selectedKey) return -1;
        const edit = session.edits[selectedKey];
        if (edit === undefined) return 0;
        const i = selectedVariants.findIndex((v) => v.text === edit);
        return i === -1 ? -1 : i + 1;
    })();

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
    // In pipette mode, and with the Animations panel open, the frame shows the inspect render,
    // once the run has its source map. It looks the same as the normal render.
    const inspecting = tracking && session.target === 'display' && !!run?.sourceMap;
    const frameMessage = useMemo<FrameMessage | null>(() => {
        if (!run || !selected || session.target !== 'display') return null;
        const sources = inspecting ? run.sourceMap! : undefined;
        const reasoningSources = inspecting ? (run.reasoningSourceMap ?? undefined) : undefined;
        const reasoningHtml = run.reasoningOutput
            ? formatter.afterRegex(run.reasoningOutput, { name: '', isUser: false, isSystem: false, isReasoning: true }, reasoningSources)
            : '';
        return {
            index: selected.index,
            name: selected.name,
            isUser: selected.isUser,
            isSystem: selected.isSystem,
            swipeId: session.swipes[selected.index] ?? selected.swipeId,
            swipeCount: selected.swipes.length,
            isLast: selected === messages.at(-1),
            html: timed('formatMs', () => formatter.afterRegex(run.output, selected, sources)),
            ...(reasoningHtml ? { reasoningHtml, reasoningDurationMs: run.reasoningDurationMs } : {}),
        };
    }, [run, selected, session.target, session.swipes, messages, formatter, inspecting]);
    /** `Copy HTML` always takes the normal render. */
    const copyHtml = () => (run && selected ? formatter.afterRegex(run.output, selected) : '');

    // ---- Step view: each script that changed the text ----
    const steps = useMemo<Step[]>(
        () =>
            (run?.results ?? [])
                .filter((r) => r.status === 'ran' && r.output !== r.input)
                .map((r) => ({ index: r.index, uid: run!.entries[r.index]?.uid, name: r.scriptName, input: r.input, output: r.output })),
        [run],
    );
    // The asked-for script, or the next one that changed the text, or the last step.
    const stepAt = (() => {
        if (!steps.length) return 0;
        if (stepScript === null) return 0;
        const k = steps.findIndex((st) => st.index >= stepScript);
        return k === -1 ? steps.length - 1 : k;
    })();
    const currentStep = session.view === 'steps' ? (steps[stepAt] ?? null) : null;
    const stepUnchanged =
        currentStep && stepScript !== null && currentStep.index !== stepScript && run?.entries[stepScript]
            ? { index: stepScript, name: run.entries[stepScript]!.script.scriptName }
            : null;
    const moveStep = useCallback(
        (at: number) => {
            const target = steps[Math.max(0, Math.min(steps.length - 1, at))];
            if (target) setStepScript(target.index);
        },
        [steps],
    );
    // The diff, computed in a worker. A newer step cancels one still being compared.
    useEffect(() => {
        const pool = stepPoolRef.current;
        if (!currentStep || !pool) {
            setStepDiff({ state: 'idle' });
            return;
        }
        let cancelled = false;
        setStepDiff({ state: 'running' });
        const t0 = performance.now();
        pool.task({ kind: 'diff', before: currentStep.input, after: currentStep.output, budgetMs: 200 }, 5000)
            .then((value) => {
                if (cancelled) return;
                setStepDiff({ state: 'done', value });
                if (window.__pipette) (window.__pipette.stepMs ??= []).push({ step: currentStep.index, diffMs: value.ms, roundTripMs: performance.now() - t0, note: !value.rows });
            })
            .catch((e: unknown) => {
                if (cancelled || e instanceof RunCancelledError) return;
                setStepDiff(e instanceof TaskTimeoutError ? { state: 'done', value: { rows: null, added: 0, removed: 0, ms: 5000 } } : { state: 'failed', error: errorText(e) });
            });
        return () => {
            cancelled = true;
        };
    }, [currentStep]);
    // The render at that step follows the scrubber after a pause, since Sola's text takes a while to format.
    useEffect(() => {
        if (!currentStep || !selected || session.target !== 'display') return;
        const timer = setTimeout(() => {
            setStepMessage({
                index: selected.index,
                name: selected.name,
                isUser: selected.isUser,
                isSystem: selected.isSystem,
                swipeId: session.swipes[selected.index] ?? selected.swipeId,
                swipeCount: selected.swipes.length,
                isLast: selected === messages.at(-1),
                html: formatter.afterRegex(currentStep.output, selected),
            });
        }, 150);
        return () => clearTimeout(timer);
    }, [currentStep, selected, session.target, session.swipes, messages, formatter]);

    useEffect(() => {
        stepKeys.current = session.view === 'steps' && !session.split && steps.length ? (by) => moveStep(stepAt + by) : null;
    });

    /** `Show step` in a row's menu: the step view at that script. */
    const showStep = useCallback(
        (uid: string) => {
            const index = run?.entries.findIndex((e) => e.uid === uid) ?? -1;
            if (index === -1) return;
            setStepScript(index);
            update({ view: 'steps', split: false });
        },
        [run, update],
    );

    const pickRef = useRef({ path: pickPath, inspecting });
    useEffect(() => {
        pickRef.current = { path: pickPath, inspecting };
    });
    const onRendered = useCallback(
        (doc: Document) => {
            frameDoc.current = doc;
            const now = performance.now();
            if (window.__pipette) {
                window.__pipette.renderedRun = runIdRef.current;
                window.__pipette.renderedAt = now;
            }
            document.body.dataset.renderedRun = String(runIdRef.current);
            const knobAt = knobRunAt.current.get(runIdRef.current);
            if (knobAt !== undefined) {
                knobRunAt.current.clear();
                const ms = now - knobAt;
                if (window.__pipette) (window.__pipette.knobMs ??= []).push(ms);
                console.debug(`Knob change to updated preview: ${ms.toFixed(1)} ms`);
            }
            const pick = pickRef.current;
            setPickedEl(pick.path && pick.inspecting ? resolvePath(doc, pick.path) : null);
            setFrameRender((n) => n + 1);
            setFrameDocument(doc);
        },
        // Stable, so a new pick doesn't render the frame again and close what was opened in it.
        [],
    );
    // A new pick, or leaving pipette mode, without a new render.
    useEffect(() => {
        const doc = frameDoc.current;
        setPickedEl(doc && pickPath && inspecting ? resolvePath(doc, pickPath) : null);
    }, [pickPath, inspecting]);

    // Pauses and plays the frame's animations after each render and each switch. Animations that
    // start later, such as inside a <details> opened in the frame, get the same treatment.
    useEffect(() => {
        const doc = frameDoc.current;
        if (!doc || session.target !== 'display') return;
        const keys = searchKeys ? new Set([...pausedKeys, ...searchKeys]) : pausedKeys;
        const state = { all: pauseAll, keys };
        applyPause(doc, state);
        if (!pauseAll && keys.size === 0) return;
        let frame = 0;
        const again = () => {
            if (!frame) frame = requestAnimationFrame(() => ((frame = 0), applyPause(doc, state)));
        };
        doc.addEventListener('animationstart', again, true);
        return () => {
            cancelAnimationFrame(frame);
            doc.removeEventListener('animationstart', again, true);
        };
    }, [frameRender, pauseAll, pausedKeys, searchKeys, session.target]);

    const onPauseAnimation = useCallback((key: string, paused: boolean) => {
        setPausedKeys((current) => {
            const next = new Set(current);
            if (paused) next.add(key);
            else next.delete(key);
            return next;
        });
    }, []);

    /** Selects an element from a panel with the pipette, turning pipette mode on. */
    const pickElement = useCallback((el: Element) => {
        setPipette(true);
        setPickPath(elementPath(el));
    }, []);

    /** `Limit loops`: replaces `infinite` with a count in the script, as a normal edit. */
    const onLimitLoops = (uid: string, name: string, owner: AnimationOwner, selector: string | null, count: number) => {
        const entry = entries.find((e) => e.uid === uid);
        if (!entry || typeof entry.script.replaceString !== 'string') return;
        const text = entry.script.replaceString;
        const next = limitLoops(text, name, { owner }, count) ?? limitLoops(text, name, { selector }, count);
        if (next === null) {
            setNotice(`${entry.script.scriptName} has no endless ${name} declaration to limit.`);
            return;
        }
        editEntries((current) => updateScript(current, uid, { replaceString: next }), null);
        setNotice(`${name} in ${entry.script.scriptName} now runs ${count} ${count === 1 ? 'time' : 'times'}. Review changes shows the edit.`);
    };

    /** Opens a script in the editor and shows its row, opening its group when it's closed. */
    const openScript = useCallback(
        (uid: string) => {
            const index = entries.findIndex((e) => e.uid === uid);
            const group = findGroups(entries).find((g) => g.start <= index && index <= g.end);
            setSelection(new Set([uid]));
            anchor.current = uid;
            update({
                selectedUid: uid,
                ...(group && session.collapsedGroups.includes(group.key) ? { collapsedGroups: session.collapsedGroups.filter((k) => k !== group.key) } : {}),
            });
        },
        [entries, session.collapsedGroups, update],
    );

    const describePick = useCallback(
        (el: Element) => {
            const src = sourceOf(el);
            if (!src) return "SillyTavern's markdown step";
            if (src.script === null) return 'From the message';
            return run?.entries[src.script]?.script.scriptName || 'Untitled script';
        },
        [run],
    );
    const onPick = useCallback(
        (el: Element) => {
            setPickPath(elementPath(el));
            setPickedEl(el);
            const src = sourceOf(el);
            const uid = src?.script != null ? run?.entries[src.script]?.uid : undefined;
            if (uid && entries.some((e) => e.uid === uid)) openScript(uid);
        },
        [run, entries, openScript],
    );

    /**
     * Applies an edit by phase. Drag steps start from the entries before the drag and add no
     * undo step. The drag's end adds one. A single change commits as usual.
     */
    const applyEdit = useCallback((apply: (current: Entry[]) => Entry[], phase: EditPhase, key: string | null) => {
        if (phase === 'drag') {
            dragging.current = true;
            setHistory((h) => dragEdit(h, apply(h.dragBase ?? h.present)));
        } else if (phase === 'end') {
            dragging.current = false;
            setHistory((h) => endDrag(dragEdit(h, apply(h.dragBase ?? h.present))));
        } else {
            setHistory((h) => commit(h, apply(h.present), key));
        }
    }, []);

    /**
     * A knob edit. Drag steps change the entries without an undo step, and the drag's end adds
     * one. Each step starts from the entries before the drag, so knob positions stay valid.
     */
    const onKnobEdit = useCallback((uid: string, knobIndex: number, text: string, phase: EditPhase) => {
        knobChangeAt.current = performance.now();
        const apply = (current: Entry[]) => {
            const entry = current.find((e) => e.uid === uid);
            const knob = entry ? knobsOf(entry.script)[knobIndex] : undefined;
            if (!entry || !knob || typeof entry.script.replaceString !== 'string') return current;
            const replaceString = setKnobValue(entry.script.replaceString, knob, text);
            return replaceString === entry.script.replaceString ? current : updateScript(current, uid, { replaceString });
        };
        applyEdit(apply, phase, `${uid}:knob:${knobIndex}`);
        // applyEdit is stable.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** A Colors change: every use of the color `key` in scope, in one undo step. */
    const onColorEdit = (key: string, color: Rgba, scope: ColorScope, phase: EditPhase) => {
        knobChangeAt.current = performance.now();
        const apply = (current: Entry[]) =>
            current.map((e) =>
                (scope.kind === 'everywhere' || e.uid === scope.uid) && colorsOf(e.script).some((u) => u.key === key)
                    ? { ...e, script: { ...e.script, replaceString: replaceColor(e.script.replaceString, key, color) } }
                    : e,
            );
        applyEdit(apply, phase, null);
    };

    // ---- Opening files ----
    const resetSuite = (files: ScriptsFile[], next: Entry[], nextClean: CleanState) => {
        if (window.__pipette) window.__pipette.listStartAt = performance.now();
        update({ files, entries: null, selectedUid: null, clean: nextClean });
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
        const removed = new Set(entries.filter((e) => e.origin && gone.has(e.origin.fileId)).map((e) => e.uid));
        for (const [uid, s] of Object.entries(clean.scripts)) if (gone.has(uid.split('#')[0]!) && s) removed.add(uid);
        resetSuite(
            [...session.files.filter((f) => !gone.has(f.id)), file],
            sortBySource([...kept.slice(0, at), ...added, ...kept.slice(at)]),
            cleanAfterOpen(clean, removed, added),
        );
        setOffer(loaded.scripts.length ? { fileId: file.id, fileName, isPreset: loaded.kind === 'preset', count: loaded.scripts.length } : null);
        setChoosing(null);
    };

    /** Asks before an action that clears the edits, when some aren't exported. */
    const guard = (action: 'Open' | 'Clear', proceed: () => void) => {
        if (unexported.size === 0) proceed();
        else setConfirm({ action, proceed });
    };

    /** Opens a file's text, from this computer or from a link. Throws when the app can't read it. */
    const openText = (fileName: string, text: string) => {
        const dropped = detectFile(fileName, text);
        switch (dropped.kind) {
            case 'theme':
                update({ theme: dropped.theme });
                break;
            case 'chat':
                update({
                    ...keepOtherSources(session, 'chat'),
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
                guard('Open', () => addScriptsFile(dropped.fileName, dropped.text, 'preset'));
                break;
            default:
                guard('Open', () => setPendingRegex({ fileName: dropped.fileName, text: dropped.text }));
        }
        setError('');
    };

    async function open(file: File) {
        try {
            openText(file.name, await file.text());
        } catch (e) {
            setError(errorText(e));
        }
    }

    // ---- Opening links ----
    /** Downloads the links together, and queues the files in the order given. */
    const openLinks = useCallback(async (links: string[]) => {
        setLinkErrors([]);
        setLinksLoading((names) => [...names, ...links.map(linkName)]);
        const downloads = links.map((link) =>
            fetchLinkedFile(link, { appHostname: window.location.hostname }).then(
                (file) => ({ link, file, error: '' }),
                (e: unknown) => ({ link, file: null, error: errorText(e) }),
            ),
        );
        for (const download of downloads) {
            const { link, file, error: reason } = await download;
            if (file) setLinkQueue((queue) => [...queue, file]);
            else setLinkErrors((errors) => [...errors, `${linkName(link)} didn't open. ${reason}`]);
            setLinksLoading((names) => names.filter((_, i) => i !== names.indexOf(linkName(link))));
        }
    }, []);

    // Links in the app's address open once the saved session is back.
    useEffect(() => {
        if (!restored || addressRead.current) return;
        addressRead.current = true;
        const links = linksFromAddress(window.location.search);
        if (links.length === 0) return;
        setAddressLinks(true);
        void openLinks(links);
    }, [restored, openLinks]);

    // One queued file opens per render, since opening reads the suite from its render. The next
    // file waits while a dialog asks about the last one.
    useEffect(() => {
        if (confirm || pendingRegex || exportScope) return;
        const next = linkQueue[0];
        if (next) {
            setLinkQueue((queue) => queue.slice(1));
            try {
                openText(next.fileName, next.text);
            } catch (e) {
                setLinkErrors((errors) => [...errors, errorText(e)]);
            }
        } else if (addressLinks && linksLoading.length === 0) {
            // A reload would open the original files again over the edits.
            window.history.replaceState(window.history.state, '', addressWithoutLinks(window.location.href));
            setAddressLinks(false);
        }
        // openText comes from the same render as the values below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [confirm, pendingRegex, exportScope, linkQueue, addressLinks, linksLoading.length]);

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

    // ---- Library ----
    useEffect(() => {
        if (!notice) return;
        const timer = setTimeout(() => setNotice(''), 8000);
        return () => clearTimeout(timer);
    }, [notice]);

    /** Adds rows to the library: one row as a script, several as a bundle in list order. */
    const addRowsToLibrary = (uids: string[], title?: string) => {
        const rows = entries.filter((e) => uids.includes(e.uid));
        if (rows.length === 0) return;
        const fileIds = new Set(rows.map((e) => e.origin?.fileId ?? null));
        const file = fileIds.size === 1 ? scripts.value?.files.find((f) => f.file.id === [...fileIds][0]) : undefined;
        const source = file ? librarySource(file.file.fileName, file.kind === 'preset') : null;
        // The text the first script got in this run shows the entry's effect, when it matched.
        const matched = rows.some((e) => (resultsByUid.get(e.uid)?.matchCount ?? 0) > 0);
        const sample = matched ? (resultsByUid.get(rows[0]!.uid)?.input ?? '') : '';
        const name = title ?? (rows.length > 1 ? `${rows[0]!.script.scriptName} and ${rows.length - 1} more` : undefined);
        void lib.add([makeLibraryEntry(rows.map((e) => e.script), { source, name, sample })]).then((r) => setNotice(r.message));
    };

    /** Adds the chosen scripts of a file opened in this session. */
    const addFileToLibrary = (fileId: string, pick: (rows: Entry[]) => Choice) => {
        const file = scripts.value?.files.find((f) => f.file.id === fileId);
        const rows = entries.filter((e) => e.origin?.fileId === fileId);
        setOffer(null);
        setChoosing(null);
        if (!file || rows.length === 0) return;
        const t0 = performance.now();
        const add = entriesForChoice(rows, pick(rows), librarySource(file.file.fileName, file.kind === 'preset'));
        void lib.add(add).then((r) => {
            if (window.__pipette) window.__pipette.libraryAddMs = performance.now() - t0;
            setNotice(r.message);
        });
    };

    const insertLibraryEntry = (entry: LibraryEntry, at: DropTarget | null) => {
        const rows = suiteEntriesFor(entry, at?.source ?? selectedEntry?.source ?? entries.at(-1)?.source ?? 'global');
        commitEntries(at ? insertAt(entries, rows, at.index, at.source) : insertAfterRow(entries, rows, selectedEntry?.uid ?? null));
        setSelection(new Set(rows.map((r) => r.uid)));
        anchor.current = rows[0]!.uid;
        update({ selectedUid: rows[0]!.uid });
        setNotice(`Inserted ${rows.length} ${rows.length === 1 ? 'script' : 'scripts'} from ${entry.name}.`);
    };

    // A drag from the library: the pointer is tracked on the window, and the list reports the
    // drop position under it. The list's pointerup runs first, so the target is set by then.
    const endLibraryDrag = useRef<(drop: boolean) => void>(() => {});
    useEffect(() => {
        endLibraryDrag.current = (drop: boolean) => {
            if (!libraryDrag) return;
            const target = libraryTarget.current;
            libraryTarget.current = null;
            setLibraryDrag(null);
            setDragTarget(`library:${libraryDrag.id}`, [], [], null);
            if (drop && target) insertLibraryEntry(libraryDrag.entry, target);
        };
    });
    const libraryDragId = libraryDrag?.id ?? null;
    useEffect(() => {
        if (!libraryDragId) return;
        const move = (e: PointerEvent) => setLibraryDrag((d) => (d ? { ...d, x: e.clientX, y: e.clientY } : d));
        const up = () => endLibraryDrag.current(true);
        const key = (e: KeyboardEvent) => {
            if (e.key === 'Escape') endLibraryDrag.current(false);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', up);
        window.addEventListener('keydown', key);
        return () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            window.removeEventListener('keydown', key);
        };
    }, [libraryDragId]);

    const onLibraryTarget = (target: DropTarget | null) => {
        libraryTarget.current = target;
        if (libraryDrag) setDragTarget(`library:${libraryDrag.id}`, [], libraryDrag.entry.scripts, target);
    };

    // The library preview: the selected entry's scripts alone, on its sample text.
    const libraryEntry = lib.library.find((e) => e.id === session.libraryEntryId) ?? null;
    const previewUser = session.userName ?? chat.value?.userName ?? 'User';
    const previewChar = session.charName ?? chat.value?.charName ?? 'Character';
    const showLibraryPreview = !!libraryEntry && !!libraryEntry.sample && session.leftTab === 'library';
    useEffect(() => {
        const pool = libraryPoolRef.current;
        if (!showLibraryPreview || !libraryEntry || !pool) return;
        let cancelled = false;
        const { target, placement, depth } = entryPreviewSettings(libraryEntry);
        const context = { user: previewUser, char: previewChar, characterOverride: previewChar };
        const timer = setTimeout(() => {
            setLibraryPreview({ state: 'running' });
            void pool
                .run(libraryEntry.scripts, libraryEntry.sample, context, { target, placement, depth, inputIsSaved: false, seed: session.seed })
                .then((result) => {
                    if (cancelled) return;
                    const matches = result.results.reduce((n, r) => n + r.matchCount, 0);
                    const label = target === 'display' ? 'Display' : target === 'prompt' ? `Prompt at depth ${depth}` : 'Saved';
                    const html = target === 'display' ? formatter.afterRegex(result.output, { name: previewChar, isUser: false, isSystem: false }) : '';
                    const message: FrameMessage | null = html
                        ? { index: 0, name: previewChar, isUser: false, isSystem: false, swipeId: 0, swipeCount: 1, isLast: true, html }
                        : null;
                    setLibraryPreview({ state: 'done', message, text: result.output, target: label, matches });
                })
                .catch((e: unknown) => {
                    if (!cancelled && !(e instanceof RunCancelledError)) setLibraryPreview({ state: 'failed', error: errorText(e) });
                });
        }, 0);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [showLibraryPreview, libraryEntry, previewUser, previewChar, session.seed, formatter]);

    // ---- Export ----
    const presetFile = scripts.value?.files.find((f) => f.kind === 'preset');
    // Full preset splices the scripts into the loaded file, which needs a SillyTavern preset.
    const hasPreset = presetFile?.frontend === 'sillytavern';
    const openGroup = useMemo(() => {
        if (!selectedEntry) return null;
        const i = entries.indexOf(selectedEntry);
        const group = findGroups(entries).find((g) => g.start <= i && i <= g.end);
        return group ? { uids: entries.slice(group.start, group.end + 1).map((e) => e.uid), title: group.title } : null;
    }, [entries, selectedEntry]);
    const suiteSources = SOURCES.filter((s) => canExport({ kind: 'suite', source: s }, entries, scripts.value));

    const scopeFor = (kind: ExportScope['kind']): ExportScope | null => {
        switch (kind) {
            case 'script':
                return selectedEntry ? { kind, uid: selectedEntry.uid } : null;
            case 'selection':
                return { kind, uids: entries.filter((e) => selection.has(e.uid)).map((e) => e.uid) };
            case 'group':
                return openGroup ? { kind, ...openGroup } : null;
            case 'suite': {
                const source = selectedEntry?.source ?? entries.find((e) => unexported.has(e.uid))?.source ?? suiteSources[0] ?? 'global';
                return { kind, source };
            }
            case 'preset':
                return hasPreset ? { kind } : null;
        }
    };

    const exportOptions: ExportOption[] = [
        { kind: 'script', enabled: !!selectedEntry, reason: 'Open a script first.' },
        { kind: 'selection', enabled: selection.size > 0, reason: 'Select scripts first.' },
        { kind: 'group', enabled: !!openGroup, reason: 'The open script is not in a group.' },
        { kind: 'suite', enabled: suiteSources.length > 0, reason: 'There are no scripts.' },
        {
            kind: 'preset',
            enabled: hasPreset,
            reason: presetFile ? `Full preset writes SillyTavern presets only. Export the ${FRONTENDS[presetFile.frontend].name} scripts with Suite.` : 'Open a preset first.',
        },
    ];

    const exportPlan = useMemo(() => (exportScope ? safe(() => planExport(exportScope, entries, scripts.value)) : null), [exportScope, entries, scripts.value]);

    const finishExport = (fileName: string) => {
        const plan = exportPlan?.value;
        if (!plan) return;
        downloadText(plan.text, fileName);
        const nextClean = markExported(clean, plan.scope, entries, plan.uids);
        update({ clean: nextClean });
        setExportScope(null);
        setNotice(`Exported ${fileName}.`);
        const next = afterExport.current;
        if (next) {
            // `Export first` exports one source at a time. Go on to the next source with changes
            // before opening the file, so no edits are dropped.
            const left = unexportedUids(entries, nextClean);
            const source = [...left].map((uid) => entries.find((e) => e.uid === uid)?.source ?? nextClean.scripts[uid]?.source).find((s) => !!s);
            if (source) {
                setExportScope({ kind: 'suite', source });
                return;
            }
        }
        afterExport.current = null;
        next?.();
    };

    const exportFirst = () => {
        if (!confirm) return;
        afterExport.current = confirm.proceed;
        setConfirm(null);
        setExportScope(scopeFor(hasPreset ? 'preset' : 'suite'));
    };

    const clearAll = () => {
        void clearSession();
        setSession(EMPTY_SESSION);
        setHistory(createHistory([]));
        setSelection(new Set());
        setRun(null);
        setOffer(null);
        messageCache.current = null;
        reasoningCache.current = null;
    };

    const leftTabs: { id: LeftTab; label: string }[] = [
        { id: 'messages', label: 'Messages' },
        { id: 'variables', label: 'Variables' },
        { id: 'library', label: 'Library' },
    ];
    const choosingRows = choosing ? entries.filter((e) => e.origin?.fileId === choosing) : [];

    const loadError = scripts.error || chat.error;
    const defaults = {
        user: chat.value?.userName ?? 'User',
        char: chat.value?.charName ?? 'Character',
        chatVariables: Object.fromEntries(Object.entries(chat.value?.variables ?? {}).map(([k, v]) => [k, variableText(v)])),
    };
    /** `Keep these values`: the last value of each written variable goes into the session's variables. */
    const keepWrites = (writes: VariableWriteRow[]) => {
        const chatVariables = { ...(session.chatVariables ?? defaults.chatVariables) };
        const globalVariables = { ...session.globalVariables };
        for (const w of writes) {
            const target = w.scope === 'local' ? chatVariables : globalVariables;
            if (w.value === undefined) delete target[w.name];
            else target[w.name] = variableText(w.value);
        }
        update({ chatVariables, globalVariables });
    };
    const count = (n: number, word: string) => `${n} ${n === 1 ? word : `${word}s`}`;
    const showElement = inspecting && !!pickedEl && !!run;

    return (
        <div className="app">
            <TopBar
                scripts={scripts.value}
                session={session}
                update={update}
                onOpen={(file) => void open(file)}
                onPaste={() => setPasting(true)}
                onLink={() => setLinking(true)}
                linksLoading={linksLoading}
                onClear={() => guard('Clear', clearAll)}
            />
            {notice && (
                <p className="notice-banner" role="status">
                    {notice}
                </p>
            )}
            {offer && (
                <LibraryOffer
                    count={offer.count}
                    name={offer.fileName.replace(/\.json$/i, '')}
                    onAddAll={() => addFileToLibrary(offer.fileId, chooseAll)}
                    onChoose={() => {
                        setChoosing(offer.fileId);
                        setOffer(null);
                    }}
                    onDismiss={() => setOffer(null)}
                />
            )}
            {choosing && choosingRows.length > 0 && (
                <ChooseDialog
                    rows={choosingRows}
                    groups={groupsOf(choosingRows)}
                    onCancel={() => setChoosing(null)}
                    onAdd={(choice) => addFileToLibrary(choosing, () => choice)}
                />
            )}
            {confirm && (
                <UnsavedDialog
                    text={unsavedText(unexported.size)}
                    action={confirm.action}
                    onExportFirst={exportFirst}
                    onProceed={() => {
                        const { proceed } = confirm;
                        setConfirm(null);
                        proceed();
                    }}
                    onCancel={() => setConfirm(null)}
                />
            )}
            {exportScope && exportPlan?.value && (
                <ReviewDialog
                    plan={exportPlan.value}
                    sources={suiteSources}
                    onSource={(source) => setExportScope({ kind: 'suite', source })}
                    onExport={finishExport}
                    onCancel={() => {
                        setExportScope(null);
                        afterExport.current = null;
                    }}
                />
            )}
            {exportScope && exportPlan?.error && (
                <p className="error-banner" role="alert">
                    {exportPlan.error}
                </p>
            )}
            {libraryDrag && (
                <div className="drag-preview" data-testid="drag-preview" style={{ left: libraryDrag.x + 14, top: libraryDrag.y + 10 }}>
                    <div>{libraryDrag.entry.name}</div>
                    {dragProbe && <div className="probe">{dragProbe}</div>}
                </div>
            )}
            {(error || loadError) && (
                <p className="error-banner" role="alert">
                    {error || loadError}
                </p>
            )}
            {linkErrors.length > 0 && (
                <div className="error-banner link-errors" role="alert" data-testid="link-errors">
                    <div>
                        {linkErrors.map((text, i) => (
                            <p key={i}>{text}</p>
                        ))}
                    </div>
                    <button type="button" aria-label="Close" onClick={() => setLinkErrors([])}>
                        ×
                    </button>
                </div>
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
            {linking && (
                <LinkDialog
                    onCancel={() => setLinking(false)}
                    onOpen={(link) => {
                        setLinking(false);
                        void openLinks([link]);
                    }}
                />
            )}
            {pasting && (
                <PasteDialog
                    onCancel={() => setPasting(false)}
                    onDone={(pasted) => {
                        update({ ...keepOtherSources(session, 'paste'), pasted, source: 'paste', inputIsSaved: false, messageIndex: null, depthOverride: null, swipes: {} });
                        setPasting(false);
                    }}
                />
            )}
            <div
                className="columns"
                style={{
                    gridTemplateColumns: `${session.leftTab === 'library' ? LIBRARY_COLUMN : 280}px minmax(0, 1fr)${showElement ? ' 380px' : ''} 560px`,
                }}
            >
                <aside className="left">
                    <div className="left-tabs" role="tablist" aria-label="Left column">
                        {leftTabs.map((t) => (
                            <button key={t.id} type="button" role="tab" aria-selected={session.leftTab === t.id} onClick={() => update({ leftTab: t.id })}>
                                {t.label}
                            </button>
                        ))}
                    </div>
                    {session.leftTab === 'messages' && <MessagesPanel messages={messages} selected={selected} session={session} update={update} />}
                    {session.leftTab === 'variables' && (
                        <VariablesPanel
                            session={session}
                            update={update}
                            scripts={scripts.value}
                            scanned={scanned}
                            defaults={defaults}
                            writes={run?.writes ?? []}
                            onKeep={() => keepWrites(run?.writes ?? [])}
                        />
                    )}
                    {session.leftTab === 'library' && (
                        <LibraryPanel
                            library={lib.library}
                            search={session.librarySearch}
                            tag={session.libraryTag}
                            onSearch={(librarySearch, libraryTag) => update({ librarySearch, libraryTag })}
                            selectedId={session.libraryEntryId}
                            onSelect={(libraryEntryId) => update({ libraryEntryId })}
                            checked={libraryChecked}
                            onCheck={(id, on) =>
                                setLibraryChecked((current) => {
                                    const next = new Set(current);
                                    if (on) next.add(id);
                                    else next.delete(id);
                                    return next;
                                })
                            }
                            preview={libraryPreview}
                            theme={theme}
                            notice=""
                            onAddToPipeline={(entry) => insertLibraryEntry(entry, null)}
                            onDragStart={(entry, e) => {
                                if (e.button !== 0) return;
                                e.preventDefault();
                                libraryTarget.current = null;
                                setLibraryDrag({ id: uuid(), entry, x: e.clientX, y: e.clientY });
                            }}
                            onSave={(entry) => void lib.save(entry)}
                            onDelete={(id) => {
                                void lib.remove(id);
                                update({ libraryEntryId: null });
                            }}
                            onImport={(file) => void lib.importFile(file).then(setNotice, (e: unknown) => setError(errorText(e)))}
                            onExport={() => {
                                const picked = lib.library.filter((e) => libraryChecked.has(e.id));
                                const list = picked.length ? picked : lib.library;
                                downloadText(serializeLibraryPack(list), picked.length ? 'regex-pipette-library (selection).json' : 'regex-pipette-library.json');
                                setNotice(`Exported ${list.length} ${list.length === 1 ? 'entry' : 'entries'}.`);
                            }}
                            onRestore={() => void lib.restore().then(setNotice)}
                        />
                    )}
                </aside>
                <main className="center">
                    {selected ? (
                        <PreviewPane
                            session={session}
                            update={update}
                            rawText={runInput?.input ?? ''}
                            edited={isEdited(session, selected)}
                            onEditRaw={onEditRaw}
                            onResetMessage={resetMessage}
                            onSaveVariant={saveVariant}
                            modifiedText={run?.output ?? null}
                            reasoningText={session.target !== 'display' ? (run?.reasoningOutput ?? null) : null}
                            frameMessage={frameMessage}
                            theme={theme}
                            onImportTheme={(file) => void open(file)}
                            runId={runId}
                            onRendered={onRendered}
                            copyHtml={copyHtml}
                            pipette={inspecting ? { describe: describePick, onPick, selectedPath: pickPath } : null}
                            pipetteOn={pipette}
                            onPipette={togglePipette}
                            pauseAnimations={pauseAll}
                            onPauseAnimations={setPauseAll}
                            stepView={
                                <StepView
                                    steps={steps}
                                    at={stepAt}
                                    onMove={moveStep}
                                    unchanged={stepUnchanged}
                                    diff={stepDiff}
                                    message={currentStep && session.target === 'display' ? stepMessage : null}
                                    showRender={session.target === 'display'}
                                    theme={theme}
                                    width={session.width}
                                    onOpenScript={openScript}
                                />
                            }
                        />
                    ) : (
                        <p className="empty">Open a chat or paste text to see a message. Open a preset or regex file to run its scripts.</p>
                    )}
                    {selected && session.target === 'display' && (
                        <AnimationsPanel
                            doc={frameDocument}
                            renderToken={frameRender}
                            open={animationsOpen}
                            onToggle={() => setAnimationsOpen((o) => !o)}
                            runEntries={run?.entries ?? []}
                            paused={pausedKeys}
                            onPause={onPauseAnimation}
                            onSearchPause={setSearchKeys}
                            onPickElement={pickElement}
                            onOpenScript={openScript}
                            onLimitLoops={onLimitLoops}
                        />
                    )}
                    {selected && (
                        <VariantsPanel
                            variants={selectedVariants}
                            open={session.variantsOpen}
                            onToggle={() => update({ variantsOpen: !session.variantsOpen })}
                            runs={variantInputs ? variantRuns : { state: 'idle' }}
                            current={currentVariant}
                            onOpen={openVariant}
                            onDelete={deleteVariant}
                            library={lib.library}
                            libraryEntryId={session.libraryEntryId}
                            onUseAsSample={copyVariantToSample}
                        />
                    )}
                </main>
                {showElement && pickedEl && run && (
                    <aside className="element-column">
                        <ElementPanel
                            el={pickedEl}
                            runEntries={run.entries}
                            entries={entries}
                            runInput={runInput?.input ?? ''}
                            runOutput={run.output}
                            results={run.results}
                            onPick={setPickPath}
                            onOpenScript={openScript}
                            onEdit={onKnobEdit}
                            onClose={() => setPickPath(null)}
                        />
                    </aside>
                )}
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
                            <button type="button" aria-pressed={showColors} onClick={() => setShowColors(!showColors)}>
                                Colors
                            </button>
                            <ExportMenu options={exportOptions} onPick={(kind) => setExportScope(scopeFor(kind))} />
                        </div>
                        {showColors && (
                            <ColorsPanel
                                entries={entries}
                                openUid={session.selectedUid}
                                onEdit={onColorEdit}
                                onOpenScript={openScript}
                                onClose={() => setShowColors(false)}
                            />
                        )}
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
                            <button
                                type="button"
                                disabled={selectionUids().length === 0}
                                title="Several scripts go in as one bundle, in list order"
                                onClick={() => addRowsToLibrary(selectionUids())}
                            >
                                Add to library
                            </button>
                            {hasUnexported && (
                                <span className="hint" data-testid="unexported">
                                    {unexported.size} not exported
                                </span>
                            )}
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
                            onAddToLibrary={addRowsToLibrary}
                            externalDrag={libraryDrag?.id ?? null}
                            onShowStep={showStep}
                            onExternalTarget={onLibraryTarget}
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
                            onKnobEdit={(index, text, phase) => onKnobEdit(selectedEntry.uid, index, text, phase)}
                            inspect={inspect}
                            dependsOn={dependsOn}
                            rewrites={rewriteChecks}
                            onApplyRewrite={(findRegex) => editEntries((current) => updateScript(current, selectedEntry.uid, { findRegex }), null)}
                        />
                    )}
                </aside>
            </div>
        </div>
    );
}
