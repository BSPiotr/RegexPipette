// The top bar, the messages column, the variables panel, and the results table.

import { useRef, useState } from 'react';
import type { ChatMessage, ScriptResult, Target } from '../core/index.ts';
import { newSeed, type LoadedScripts, type PasteRole, type Session } from './model.ts';

type Update = (patch: Partial<Session>) => void;

export function FileButton({ label, onFile, accept = '.json,.jsonl' }: { label: string; onFile: (file: File) => void; accept?: string }) {
    const input = useRef<HTMLInputElement>(null);
    return (
        <>
            <button type="button" onClick={() => input.current?.click()}>
                {label}
            </button>
            <input
                ref={input}
                type="file"
                accept={accept}
                hidden
                aria-label={label}
                onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) onFile(file);
                    e.target.value = '';
                }}
            />
        </>
    );
}

export function TopBar({
    scripts,
    session,
    update,
    onOpen,
    onPaste,
    onClear,
}: {
    scripts: LoadedScripts | null;
    session: Session;
    update: Update;
    onOpen: (file: File) => void;
    onPaste: () => void;
    onClear: () => void;
}) {
    const showNotice = scripts?.kind === 'preset' && !session.dismissedNotices.includes(scripts.name);
    return (
        <header className="top-bar">
            <strong className="app-name">Regex Pipette</strong>
            <FileButton label="Open preset" onFile={onOpen} accept=".json" />
            <FileButton label="Open regex file" onFile={onOpen} accept=".json" />
            <FileButton label="Open chat" onFile={onOpen} accept=".jsonl" />
            <button type="button" onClick={onPaste}>
                Paste text
            </button>
            {scripts && (
                <span className="loaded" data-testid="loaded-scripts">
                    {scripts.name} · {scripts.scripts.length} {scripts.scripts.length === 1 ? 'script' : 'scripts'}
                </span>
            )}
            {showNotice && (
                <span className="notice" role="status">
                    SillyTavern runs these scripts only after you allow this preset.
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => update({ dismissedNotices: [...session.dismissedNotices, scripts.name] })}
                    >
                        ×
                    </button>
                </span>
            )}
            <span className="spacer" />
            <button type="button" onClick={onClear}>
                Clear session
            </button>
        </header>
    );
}

export function PasteDialog({ onDone, onCancel }: { onDone: (pasted: NonNullable<Session['pasted']>) => void; onCancel: () => void }) {
    const [text, setText] = useState('');
    const [role, setRole] = useState<PasteRole>('ai');
    const [depth, setDepth] = useState(0);
    return (
        <div className="paste-dialog" role="dialog" aria-label="Paste text">
            <textarea aria-label="Text" value={text} onChange={(e) => setText(e.target.value)} rows={10} autoFocus />
            <div className="row">
                <label>
                    <input type="radio" name="paste-role" checked={role === 'ai'} onChange={() => setRole('ai')} /> AI reply
                </label>
                <label>
                    <input type="radio" name="paste-role" checked={role === 'user'} onChange={() => setRole('user')} /> User message
                </label>
                <label>
                    Depth <input type="number" min={-1} value={depth} onChange={(e) => setDepth(Number(e.target.value))} />
                </label>
                <span className="spacer" />
                <button type="button" onClick={onCancel}>
                    Cancel
                </button>
                <button type="button" disabled={!text} onClick={() => onDone({ text, role, depth })}>
                    Use text
                </button>
            </div>
        </div>
    );
}

export function MessagesPanel({
    messages,
    selected,
    session,
    update,
}: {
    messages: ChatMessage[];
    selected: ChatMessage | null;
    session: Session;
    update: Update;
}) {
    return (
        <section className="messages" aria-label="Messages">
            <h2>Messages</h2>
            <ol className="message-list">
                {messages.map((m) => (
                    <li key={m.index}>
                        <button
                            type="button"
                            className={m === selected ? 'selected' : ''}
                            aria-current={m === selected}
                            onClick={() => update({ messageIndex: m.index, depthOverride: null })}
                        >
                            <span className="index">#{m.index}</span> <span className="name">{m.name}</span>{' '}
                            <span className="depth">{m.depth === null ? 'hidden' : `depth ${m.depth}`}</span>
                            <span className="first-line">{m.text.split('\n').find((line) => line.trim()) ?? ''}</span>
                        </button>
                    </li>
                ))}
            </ol>
            {selected && selected.swipes.length > 1 && (
                <label>
                    Swipe{' '}
                    <select
                        value={session.swipes[selected.index] ?? selected.swipeId}
                        onChange={(e) => update({ swipes: { ...session.swipes, [selected.index]: Number(e.target.value) } })}
                    >
                        {selected.swipes.map((_, i) => (
                            <option key={i} value={i}>
                                {i + 1} of {selected.swipes.length}
                            </option>
                        ))}
                    </select>
                </label>
            )}
            {selected && (
                <label>
                    Depth{' '}
                    <input
                        type="number"
                        min={-1}
                        aria-label="Depth"
                        value={session.depthOverride ?? selected.depth ?? ''}
                        onChange={(e) => update({ depthOverride: e.target.value === '' ? null : Number(e.target.value) })}
                    />
                </label>
            )}
            <label>
                <input type="checkbox" checked={session.inputIsSaved} onChange={(e) => update({ inputIsSaved: e.target.checked })} /> Input is
                already saved
            </label>
        </section>
    );
}

export function VariablesPanel({
    session,
    update,
    scripts,
    defaults,
}: {
    session: Session;
    update: Update;
    scripts: LoadedScripts | null;
    defaults: { user: string; char: string; chatVariables: Record<string, string> };
}) {
    const chatVariables = session.chatVariables ?? defaults.chatVariables;
    const globals = scripts?.scanned.filter((v) => v.scope === 'global') ?? [];
    return (
        <section className="variables" aria-label="Variables">
            <h2>Variables</h2>
            <label>
                {'{{user}}'}{' '}
                <input value={session.userName ?? defaults.user} onChange={(e) => update({ userName: e.target.value })} />
            </label>
            <label>
                {'{{char}}'}{' '}
                <input value={session.charName ?? defaults.char} onChange={(e) => update({ charName: e.target.value })} />
            </label>
            <h3>Chat variables</h3>
            {Object.keys(chatVariables).length === 0 && <p className="hint">The chat has no variables.</p>}
            {Object.entries(chatVariables).map(([name, value]) => (
                <label key={name}>
                    {name} <input value={value} onChange={(e) => update({ chatVariables: { ...chatVariables, [name]: e.target.value } })} />
                </label>
            ))}
            <h3>Global variables</h3>
            {globals.length === 0 && <p className="hint">The scripts read no global variables.</p>}
            {globals.map((v) => {
                const value = session.globalVariables[v.name] ?? '';
                const suggestions = [...new Set(scripts!.suggested.filter((s) => s.scope === 'global' && s.name === v.name).map((s) => s.value))];
                const set = (next: string) => update({ globalVariables: { ...session.globalVariables, [v.name]: next } });
                return (
                    <div className="global" key={v.name}>
                        <label title={`Read by ${v.scripts.length} ${v.scripts.length === 1 ? 'script' : 'scripts'}`}>
                            {v.name} {value === '' && <span className="not-set">not set</span>}
                            <input value={value} onChange={(e) => set(e.target.value)} />
                        </label>
                        {suggestions.length > 0 && (
                            <select aria-label={`Values for ${v.name}`} value="" onChange={(e) => set(e.target.value)}>
                                <option value="">Values from the preset</option>
                                {suggestions.map((s) => (
                                    <option key={s} value={s}>
                                        {s}
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>
                );
            })}
            <h3>Seed</h3>
            <label>
                Seed <input value={session.seed} onChange={(e) => update({ seed: e.target.value })} />
            </label>
            <button type="button" onClick={() => update({ seed: newSeed() })}>
                New seed
            </button>
        </section>
    );
}

export function ResultsTable({
    results,
    totalMs,
    showSkipped,
    target,
    update,
}: {
    results: ScriptResult[];
    totalMs: number | null;
    showSkipped: boolean;
    target: Target;
    update: Update;
}) {
    const rows = showSkipped ? results : results.filter((r) => r.status !== 'skipped');
    return (
        <section className="results" aria-label="Results">
            <h2>Results</h2>
            <div className="row">
                <label>
                    <input type="checkbox" checked={showSkipped} onChange={(e) => update({ showSkipped: e.target.checked })} /> Show skipped
                </label>
                <span className="total" data-testid="total-time">
                    {totalMs === null ? '' : `Total ${totalMs.toFixed(1)} ms`}
                </span>
            </div>
            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Script</th>
                        <th>Status</th>
                        <th>Skip reason</th>
                        <th>Matches</th>
                        <th>Time (ms)</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((r, i) => (
                        <tr key={`${r.pass}-${r.index}-${i}`} className={r.status === 'error' || r.status === 'timed out' ? 'failed' : r.status}>
                            <td>{r.index}</td>
                            <td>
                                {r.scriptName}
                                {r.pass === 'saved' && target !== 'saved' && <span className="pass"> (Saved pass)</span>}
                                {r.error && <div className="error-message">{r.error}</div>}
                            </td>
                            <td>{r.status}</td>
                            <td>{r.skipReason ?? ''}</td>
                            <td>{r.matchCount}</td>
                            <td>{r.durationMs.toFixed(2)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </section>
    );
}
