// The top bar, the messages column, the variables panel, and the source dialog.

import { useRef, useState } from 'react';
import { formatColor, FRONTENDS, parseColor, type ChatMessage, type RunWrite, type ScannedVariable } from '../core/index.ts';
import { ColorPicker } from './Knobs.tsx';
import { resolveLink } from './links.ts';
import { effectiveDepth, isEdited, newSeed, variableText, type LoadedScripts, type PasteRole, type Session } from './model.ts';
import { SOURCE_LABELS, SOURCES, type Source } from './suite.ts';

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

/** Each kind of notice has its own key, so closing one never hides another for the same file name. */
const conversionNoticeKey = (fileName: string) => `convert:${fileName}`;

export function TopBar({
    scripts,
    session,
    update,
    onOpen,
    onPaste,
    onLink,
    linksLoading,
    onClear,
}: {
    scripts: LoadedScripts | null;
    session: Session;
    update: Update;
    onOpen: (file: File) => void;
    onPaste: () => void;
    onLink: () => void;
    /** Names of the linked files still downloading. */
    linksLoading: string[];
    onClear: () => void;
}) {
    const preset = scripts?.files.find((f) => f.kind === 'preset' && f.frontend === 'sillytavern');
    const showNotice = !!preset && !session.dismissedNotices.includes(preset.name);
    // Files from other frontends run with SillyTavern's rules after conversion.
    const converted = scripts?.files.filter((f) => f.frontend !== 'sillytavern' && !session.dismissedNotices.includes(conversionNoticeKey(f.name))) ?? [];
    const count = scripts?.baseline.length ?? 0;
    return (
        <header className="top-bar">
            <strong className="app-name">Regex Pipette</strong>
            <FileButton label="Open preset" onFile={onOpen} accept=".json" />
            <FileButton label="Open regex file" onFile={onOpen} accept=".json" />
            <FileButton label="Open chat" onFile={onOpen} accept=".jsonl" />
            <button type="button" onClick={onPaste}>
                Paste text
            </button>
            <button type="button" onClick={onLink}>
                Open link
            </button>
            {linksLoading.length > 0 && (
                <span className="loaded" role="status" data-testid="links-loading">
                    Downloading {linksLoading.join(', ')}…
                </span>
            )}
            {scripts && (
                <span className="loaded" data-testid="loaded-scripts">
                    {scripts.name} · {count} {count === 1 ? 'script' : 'scripts'}
                </span>
            )}
            {showNotice && (
                <span className="notice" role="status">
                    SillyTavern runs these scripts only after you allow this preset.
                    <button
                        type="button"
                        aria-label="Close"
                        onClick={() => update({ dismissedNotices: [...session.dismissedNotices, preset.name] })}
                    >
                        ×
                    </button>
                </span>
            )}
            {converted.map((file) => {
                const frontend = FRONTENDS[file.frontend].name;
                const flagged = new Set(file.notes.flatMap((n) => (n.script === null ? [] : [n.script]))).size;
                const general = file.notes.filter((n) => n.script === null).map((n) => n.message);
                return (
                    <span key={file.file.id} className="notice" role="status" data-testid="conversion-notice">
                        {`${file.name} is a ${frontend} file. The preview runs its scripts with SillyTavern's rules.`}
                        {flagged > 0 && ` ${flagged} ${flagged === 1 ? 'script is' : 'scripts are'} marked where ${frontend} differs.`}
                        {general.map((m) => ` ${m}`).join('')}
                        <button type="button" aria-label="Close" onClick={() => update({ dismissedNotices: [...session.dismissedNotices, conversionNoticeKey(file.name)] })}>
                            ×
                        </button>
                    </span>
                );
            })}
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

export function LinkDialog({ onOpen, onCancel }: { onOpen: (link: string) => void; onCancel: () => void }) {
    const [link, setLink] = useState('');
    const [error, setError] = useState('');
    return (
        <form
            className="paste-dialog"
            role="dialog"
            aria-label="Open link"
            onSubmit={(e) => {
                e.preventDefault();
                try {
                    resolveLink(link, window.location.hostname);
                } catch (problem) {
                    setError(problem instanceof Error ? problem.message : String(problem));
                    return;
                }
                onOpen(link);
            }}
        >
            <div className="row">
                <input
                    className="link-field"
                    aria-label="Link"
                    inputMode="url"
                    placeholder="https://github.com/…/preset.json"
                    value={link}
                    onChange={(e) => {
                        setLink(e.target.value);
                        setError('');
                    }}
                    autoFocus
                />
                <button type="button" onClick={onCancel}>
                    Cancel
                </button>
                <button type="submit" disabled={!link.trim()}>
                    Open
                </button>
            </div>
            {error ? (
                <p className="link-error" role="alert">
                    {error}
                </p>
            ) : (
                <p className="hint">Opens a public preset, regex file, chat, or theme. Your browser downloads it from the link's server.</p>
            )}
        </form>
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
                            <span className="depth">{m.isSystem ? `hidden, depth ${m.depth}` : `depth ${m.depth}`}</span>
                            {isEdited(session, m) && (
                                <span className="edited-badge" data-testid="message-edited">
                                    Edited
                                </span>
                            )}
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
                        value={effectiveDepth(session, selected) ?? ''}
                        onChange={(e) => update({ depthOverride: e.target.value === '' ? null : Number(e.target.value) })}
                    />
                </label>
            )}
            {selected && session.target === 'prompt' && session.promptDepth === 'next' && session.depthOverride === null && !selected.isSystem && (
                <p className="hint" data-testid="prompt-depth-note">
                    In the prompt for the next reply, your new message is depth 0, so this message is depth {selected.depth + 1} there and depth{' '}
                    {selected.depth} in the chat. A script with <code>Max Depth</code> 1 reaches your new message and the last reply.
                </p>
            )}
            <label>
                <input type="checkbox" checked={session.inputIsSaved} onChange={(e) => update({ inputIsSaved: e.target.checked })} /> Input is
                already saved
            </label>
            <label title="For an edited message, run the scripts marked Run On Edit first, as SillyTavern does when you save an edit. They run in place of the permanent scripts.">
                <input type="checkbox" checked={session.runEditScripts} onChange={(e) => update({ runEditScripts: e.target.checked })} /> Run edit
                scripts
            </label>
        </section>
    );
}

/**
 * A variable's value: a color picker next to the text when it parses as a color, a number field
 * when it's a number, and a text field otherwise.
 */
function VariableField({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }) {
    const color = parseColor(value);
    if (color) {
        return (
            <span className="variable-color">
                <ColorPicker color={color} label={`${name} color`} onEdit={(c) => onChange(formatColor(c, value))} />
                <input aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} />
            </span>
        );
    }
    if (value.trim() !== '' && Number.isFinite(Number(value))) {
        return <input type="number" step="any" aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} />;
    }
    return <input aria-label={name} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** One write in the current run, with the script that made it. */
export interface VariableWriteRow extends RunWrite {
    /** null for a macro pass on the message itself. */
    scriptName: string | null;
    /** The write happened while the message's reasoning ran. */
    reasoning: boolean;
}

const shownValue = (value: unknown) => (value === undefined ? 'not set' : JSON.stringify(variableText(value)));

/** The `Variable writes` list: what the run's macros wrote. Each run starts again from the session's values. */
function VariableWrites({ writes, onKeep }: { writes: VariableWriteRow[]; onKeep: () => void }) {
    return (
        <>
            <h3>Variable writes</h3>
            {writes.length === 0 ? (
                <p className="hint">This run writes no variables.</p>
            ) : (
                <>
                    <p className="hint">Writes last for one run. Each run starts from the values above.</p>
                    <ol className="variable-writes" data-testid="variable-writes">
                        {writes.map((w, i) => (
                            <li key={i} data-testid="variable-write" data-name={w.name}>
                                <code>{w.name}</code> <span className="hint">{w.scope === 'local' ? 'chat' : 'global'}</span>{' '}
                                <span data-testid="write-values">
                                    {shownValue(w.old)} → {shownValue(w.value)}
                                </span>
                                <span className="write-script">
                                    {w.scriptName ?? 'the message'}
                                    {w.reasoning ? ', reasoning' : ''}
                                </span>
                            </li>
                        ))}
                    </ol>
                    <button type="button" title="Copy each variable's last written value into the variables above, so the next run starts from it" onClick={onKeep}>
                        Keep these values
                    </button>
                </>
            )}
        </>
    );
}

export function VariablesPanel({
    session,
    update,
    scripts,
    scanned,
    defaults,
    writes,
    onKeep,
}: {
    session: Session;
    update: Update;
    scripts: LoadedScripts | null;
    scanned: ScannedVariable[];
    defaults: { user: string; char: string; chatVariables: Record<string, string> };
    writes: VariableWriteRow[];
    onKeep: () => void;
}) {
    const chatVariables = session.chatVariables ?? defaults.chatVariables;
    const globals = scanned.filter((v) => v.scope === 'global');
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
                <div className="variable" key={name}>
                    <span>{name}</span> <VariableField name={name} value={value} onChange={(next) => update({ chatVariables: { ...chatVariables, [name]: next } })} />
                </div>
            ))}
            <h3>Global variables</h3>
            {globals.length === 0 && <p className="hint">The scripts read no global variables.</p>}
            {globals.map((v) => {
                const value = session.globalVariables[v.name] ?? '';
                const suggestions = [...new Set((scripts?.suggested ?? []).filter((s) => s.scope === 'global' && s.name === v.name).map((s) => s.value))];
                const set = (next: string) => update({ globalVariables: { ...session.globalVariables, [v.name]: next } });
                return (
                    <div className="global" key={v.name}>
                        <div className="variable" title={`Read by ${v.scripts.length} ${v.scripts.length === 1 ? 'script' : 'scripts'}`}>
                            <span>{v.name}</span> {value === '' && <span className="not-set">not set</span>}
                            <VariableField name={v.name} value={value} onChange={set} />
                        </div>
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
            <VariableWrites writes={writes} onKeep={onKeep} />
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

/** Asks which source a regex file's scripts belong to, as SillyTavern keeps them in three lists. */
export function SourceDialog({ fileName, onChoose, onCancel }: { fileName: string; onChoose: (source: Source) => void; onCancel: () => void }) {
    return (
        <div className="source-dialog" role="dialog" aria-label="Choose a source">
            <p>
                Where do the scripts in <strong>{fileName}</strong> live in SillyTavern? SillyTavern runs global scripts first, then preset
                scripts, then character scripts.
            </p>
            <div className="row">
                {SOURCES.map((source) => (
                    <button key={source} type="button" onClick={() => onChoose(source)}>
                        {SOURCE_LABELS[source]}
                    </button>
                ))}
                <span className="spacer" />
                <button type="button" onClick={onCancel}>
                    Cancel
                </button>
            </div>
        </div>
    );
}
