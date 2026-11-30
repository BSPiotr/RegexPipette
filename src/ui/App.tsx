// The app screen: top bar, messages and variables on the left, the preview in the center,
// and the results table on the right. Any change reruns the pipeline after 150 ms.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScriptResult } from '../core/index.ts';
import { applyTheme, createFormatter, createSanitizer, DARK_LITE, DEFAULT_BASE_URL, type FrameMessage } from '../render/index.ts';
import { createBrowserWorker } from '../worker/browser.ts';
import { PipelineWorkerPool, RunCancelledError } from '../worker/pool.ts';
import {
    buildRunInput,
    currentMessages,
    detectFile,
    EMPTY_SESSION,
    loadChat,
    loadScripts,
    variableText,
    type Session,
} from './model.ts';
import { MessagesPanel, PasteDialog, ResultsTable, TopBar, VariablesPanel } from './panels.tsx';
import { PreviewPane } from './PreviewPane.tsx';
import { clearSession, loadSession, saveSession } from './session.ts';
import { timed } from './timing.ts';
import './app.css';

const RERUN_DELAY_MS = 150;

interface RunState {
    output: string;
    results: ScriptResult[];
    totalMs: number;
    wallMs: number;
}

function safe<T>(fn: () => T): { value: T | null; error: string } {
    try {
        return { value: fn(), error: '' };
    } catch (error) {
        return { value: null, error: error instanceof Error ? error.message : String(error) };
    }
}

export function App() {
    const [session, setSession] = useState<Session>(EMPTY_SESSION);
    const [restored, setRestored] = useState(false);
    const [pasting, setPasting] = useState(false);
    const [error, setError] = useState('');
    const [run, setRun] = useState<RunState | null>(null);
    const [runId, setRunId] = useState(0);
    const runIdRef = useRef(0);
    const poolRef = useRef<PipelineWorkerPool | null>(null);

    const update = useCallback((patch: Partial<Session>) => setSession((s) => ({ ...s, ...patch })), []);

    // Restore the session, then save every change.
    useEffect(() => {
        void loadSession<Session>().then((saved) => {
            if (saved?.version === 1) setSession({ ...EMPTY_SESSION, ...saved });
            setRestored(true);
        });
    }, []);
    useEffect(() => {
        if (!restored) return;
        const timer = setTimeout(() => void saveSession(session), 200);
        return () => clearTimeout(timer);
    }, [session, restored]);

    useEffect(() => {
        const pool = new PipelineWorkerPool(createBrowserWorker);
        poolRef.current = pool;
        window.__pipette = { runs: 0, lastWallMs: 0, renderedRun: 0 };
        return () => pool.dispose();
    }, []);

    const scripts = useMemo(() => safe(() => loadScripts(session.scriptsFile)), [session.scriptsFile]);
    const chat = useMemo(() => safe(() => loadChat(session.chatFile)), [session.chatFile]);
    const messages = useMemo(() => currentMessages(session, chat.value), [session, chat.value]);
    const selected = messages.find((m) => m.index === session.messageIndex) ?? messages.at(-1) ?? null;
    const runInput = useMemo(() => (selected ? buildRunInput(session, chat.value, selected) : null), [session, chat.value, selected]);

    // Rerun after a pause. A newer run cancels one still in progress.
    useEffect(() => {
        // With no message selected, the preview and results are hidden, so the old run can stay.
        if (!restored || !runInput) return;
        const list = scripts.value?.scripts ?? [];
        const timer = setTimeout(() => {
            const pool = poolRef.current;
            if (!pool) return;
            const { input, context, ...options } = runInput;
            pool.run(list, input, context, options)
                .then((result) => {
                    setRun({ output: result.output, results: result.results, totalMs: result.totalMs, wallMs: result.wallMs });
                    runIdRef.current += 1;
                    setRunId(runIdRef.current);
                    if (window.__pipette) {
                        window.__pipette.runs = runIdRef.current;
                        window.__pipette.lastWallMs = result.wallMs;
                    }
                    setError('');
                })
                .catch((e: unknown) => {
                    if (e instanceof RunCancelledError) return;
                    setError(e instanceof Error ? e.message : String(e));
                });
        }, RERUN_DELAY_MS);
        return () => clearTimeout(timer);
    }, [restored, runInput, scripts.value]);

    const theme = useMemo(() => applyTheme(session.theme ?? DARK_LITE), [session.theme]);
    const formatter = useMemo(
        () => createFormatter(createSanitizer(window, { mediaAllowed: session.allowExternalMedia, baseUrl: DEFAULT_BASE_URL })),
        [session.allowExternalMedia],
    );
    const frameMessage = useMemo<FrameMessage | null>(() => {
        if (!run || !selected || session.target !== 'display') return null;
        return {
            index: selected.index,
            name: selected.name,
            isUser: selected.isUser,
            isSystem: selected.isSystem,
            swipeId: session.swipes[selected.index] ?? selected.swipeId,
            swipeCount: selected.swipes.length,
            isLast: selected === messages.at(-1),
            html: timed('formatMs',() => formatter.afterRegex(run.output, selected)),
        };
    }, [run, selected, session.target, session.swipes, messages, formatter]);

    const onRendered = useCallback(() => {
        if (window.__pipette) {
            window.__pipette.renderedRun = runIdRef.current;
            window.__pipette.renderedAt = performance.now();
        }
        document.body.dataset.renderedRun = String(runIdRef.current);
    }, []);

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
                default:
                    update({ scriptsFile: { fileName: dropped.fileName, text: dropped.text } });
            }
            setError('');
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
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
                    setRun(null);
                }}
            />
            {(error || loadError) && (
                <p className="error-banner" role="alert">
                    {error || loadError}
                </p>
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
                    <VariablesPanel session={session} update={update} scripts={scripts.value} defaults={defaults} />
                </aside>
                <main className="center">
                    {selected ? (
                        <PreviewPane
                            session={session}
                            update={update}
                            rawText={runInput?.input ?? ''}
                            modifiedText={run?.output ?? null}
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
                    <ResultsTable
                        results={run?.results ?? []}
                        totalMs={run ? run.totalMs : null}
                        showSkipped={session.showSkipped}
                        target={session.target}
                        update={update}
                    />
                </aside>
            </div>
        </div>
    );
}
