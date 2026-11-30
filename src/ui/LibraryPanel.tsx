// The Library tab: search and tags, the entry list, the selected entry with a small preview,
// and the dialogs for adding a file's scripts to the library.

import { useMemo, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { LibraryEntry } from '../core/index.ts';
import type { AppliedTheme, FrameMessage } from '../render/index.ts';
import { filterLibrary, libraryTags, type Choice } from './library.ts';
import type { Group } from './groups.ts';
import { FileButton } from './panels.tsx';
import { PreviewFrame } from './PreviewFrame.tsx';
import type { Entry } from './suite.ts';

/** The library preview: rendered HTML for Display, text for the prompt. */
export type LibraryPreview =
    | { state: 'idle' }
    | { state: 'running' }
    | { state: 'done'; message: FrameMessage | null; text: string; target: string; matches: number }
    | { state: 'failed'; error: string };

export interface LibraryPanelProps {
    library: LibraryEntry[];
    search: string;
    tag: string | null;
    onSearch: (search: string, tag: string | null) => void;
    selectedId: string | null;
    onSelect: (id: string) => void;
    checked: ReadonlySet<string>;
    onCheck: (id: string, on: boolean) => void;
    preview: LibraryPreview;
    theme: AppliedTheme;
    notice: string;
    onAddToPipeline: (entry: LibraryEntry) => void;
    onDragStart: (entry: LibraryEntry, e: ReactPointerEvent) => void;
    onSave: (entry: LibraryEntry) => void;
    onDelete: (id: string) => void;
    onImport: (file: File) => void;
    onExport: () => void;
    onRestore: () => void;
}

/** Width of the left column while the Library tab is open, in pixels. */
export const LIBRARY_COLUMN = 360;
const PREVIEW_SCALE = (LIBRARY_COLUMN - 28) / 480;

function EntryEditor({ entry, onSave, onCancel }: { entry: LibraryEntry; onSave: (entry: LibraryEntry) => void; onCancel: () => void }) {
    const [name, setName] = useState(entry.name);
    const [description, setDescription] = useState(entry.description);
    const [tags, setTags] = useState(entry.tags.join(', '));
    const [sample, setSample] = useState(entry.sample);
    return (
        <form
            className="library-edit"
            aria-label="Edit entry"
            onSubmit={(e) => {
                e.preventDefault();
                const list = [...new Set(tags.split(',').map((t) => t.trim()).filter(Boolean))];
                onSave({ ...entry, name: name.trim() || entry.name, description, tags: list, sample });
            }}
        >
            <label>
                Name
                <input value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label>
                Description
                <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label>
                Tags
                <input value={tags} placeholder="Separate tags with commas" onChange={(e) => setTags(e.target.value)} />
            </label>
            <label>
                Sample text
                <textarea rows={6} value={sample} onChange={(e) => setSample(e.target.value)} />
            </label>
            <div className="row">
                <button type="submit">Save</button>
                <button type="button" onClick={onCancel}>
                    Cancel
                </button>
            </div>
        </form>
    );
}

function PreviewBox({ preview, theme }: { preview: LibraryPreview; theme: AppliedTheme }) {
    if (preview.state === 'idle') return null;
    if (preview.state === 'running') return <p className="hint">Running the sample…</p>;
    if (preview.state === 'failed') return <p className="error">{preview.error}</p>;
    return (
        <div className="library-preview" data-testid="library-preview">
            <p className="hint">
                {preview.target} · {preview.matches} {preview.matches === 1 ? 'match' : 'matches'}
            </p>
            {preview.message ? (
                <PreviewFrame message={preview.message} theme={theme} width="narrow" scale={PREVIEW_SCALE} title="Library preview" />
            ) : (
                <pre className="library-text">{preview.text}</pre>
            )}
        </div>
    );
}

export function LibraryPanel(props: LibraryPanelProps) {
    const { library, selectedId, checked } = props;
    const [editing, setEditing] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const tags = useMemo(() => libraryTags(library), [library]);
    const shown = useMemo(() => filterLibrary(library, props.search, props.tag), [library, props.search, props.tag]);
    const selected = library.find((e) => e.id === selectedId) ?? null;

    const select = (id: string) => {
        setEditing(false);
        setConfirmDelete(false);
        props.onSelect(id);
    };

    return (
        <section className="library" aria-label="Library">
            <div className="library-actions">
                <FileButton label="Import to library" onFile={props.onImport} accept=".json" />
                <button type="button" onClick={props.onExport} disabled={library.length === 0}>
                    Export library
                </button>
                <button type="button" onClick={props.onRestore}>
                    Restore starter library
                </button>
            </div>
            {props.notice && (
                <p className="library-notice" role="status">
                    {props.notice}
                </p>
            )}
            <div className="library-search">
                <input
                    type="search"
                    aria-label="Search the library"
                    placeholder="Search names, descriptions, tags"
                    value={props.search}
                    onChange={(e) => props.onSearch(e.target.value, props.tag)}
                />
                <select aria-label="Tag" value={props.tag ?? ''} onChange={(e) => props.onSearch(props.search, e.target.value || null)}>
                    <option value="">All tags</option>
                    {tags.map((t) => (
                        <option key={t} value={t}>
                            {t}
                        </option>
                    ))}
                </select>
            </div>
            <p className="hint">
                {checked.size > 0
                    ? `${checked.size} checked for export. Drag an entry into the scripts list to insert it.`
                    : `${shown.length} of ${library.length} ${library.length === 1 ? 'entry' : 'entries'}. Drag an entry into the scripts list to insert it.`}
            </p>
            <ul className="library-list" aria-label="Library entries">
                {shown.map((e) => (
                    <li key={e.id} className={e.id === selectedId ? 'selected' : ''} data-testid="library-entry" data-name={e.name}>
                        <input
                            type="checkbox"
                            aria-label={`Check ${e.name} for export`}
                            checked={checked.has(e.id)}
                            onChange={(ev) => props.onCheck(e.id, ev.target.checked)}
                        />
                        <span className="drag-handle" aria-label={`Drag ${e.name}`} onPointerDown={(ev) => props.onDragStart(e, ev)}>
                            ⠿
                        </span>
                        <button type="button" className="library-name" aria-current={e.id === selectedId} onClick={() => select(e.id)}>
                            {e.name}
                        </button>
                        {e.kind === 'bundle' && (
                            <span className="chip" title="A bundle of scripts that work together">
                                {e.scripts.length} scripts
                            </span>
                        )}
                    </li>
                ))}
            </ul>
            {selected && (
                <div className="library-detail" data-testid="library-detail">
                    <h3>{selected.name}</h3>
                    {editing ? (
                        <EntryEditor
                            key={selected.id}
                            entry={selected}
                            onCancel={() => setEditing(false)}
                            onSave={(entry) => {
                                props.onSave(entry);
                                setEditing(false);
                            }}
                        />
                    ) : (
                        <>
                            {selected.description && <p className="library-description">{selected.description}</p>}
                            <p className="hint">
                                {selected.kind === 'bundle' ? `Bundle of ${selected.scripts.length} scripts` : selected.scripts[0]!.scriptName}
                                {selected.tags.length > 0 && ` · ${selected.tags.join(', ')}`}
                                {selected.source && ` · from ${selected.source.preset ?? selected.source.file}`}
                            </p>
                            <div className="row">
                                <button type="button" onClick={() => props.onAddToPipeline(selected)}>
                                    Add to pipeline
                                </button>
                                <button type="button" onClick={() => setEditing(true)}>
                                    Edit
                                </button>
                                <button type="button" onClick={() => setConfirmDelete(true)}>
                                    Delete
                                </button>
                            </div>
                            {confirmDelete && (
                                <div className="confirm" role="alertdialog" aria-label="Delete entry">
                                    <span>Delete {selected.name} from your library?</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setConfirmDelete(false);
                                            props.onDelete(selected.id);
                                        }}
                                    >
                                        Delete
                                    </button>
                                    <button type="button" onClick={() => setConfirmDelete(false)}>
                                        Cancel
                                    </button>
                                </div>
                            )}
                            {selected.sample ? <PreviewBox preview={props.preview} theme={props.theme} /> : <p className="hint">This entry has no sample text. Use Edit to add one.</p>}
                        </>
                    )}
                </div>
            )}
        </section>
    );
}

/** The question after opening a preset or regex file. */
export function LibraryOffer({ count, name, onAddAll, onChoose, onDismiss }: { count: number; name: string; onAddAll: () => void; onChoose: () => void; onDismiss: () => void }) {
    return (
        <div className="library-offer" role="region" aria-label="Add to library">
            <span>
                Add {count} {count === 1 ? 'script' : 'scripts'} from {name} to your library?
            </span>
            <button type="button" onClick={onAddAll}>
                Add all
            </button>
            <button type="button" onClick={onChoose}>
                Choose
            </button>
            <button type="button" onClick={onDismiss}>
                Not now
            </button>
        </div>
    );
}

/** A checklist of a file's scripts, grouped like the pipeline list. Whole groups go in as bundles. */
export function ChooseDialog({ rows, groups, onAdd, onCancel }: { rows: Entry[]; groups: Group[]; onAdd: (choice: Choice) => void; onCancel: () => void }) {
    const [uids, setUids] = useState<Set<string>>(() => new Set(rows.map((r) => r.uid)));
    const [bundles, setBundles] = useState<Set<string>>(() => new Set(groups.map((g) => g.key)));
    const groupAt = new Map(groups.map((g) => [g.start, g]));
    const toggle = (ids: string[], on: boolean) =>
        setUids((current) => {
            const next = new Set(current);
            for (const id of ids) if (on) next.add(id);
            else next.delete(id);
            return next;
        });

    const items: ReactNode[] = [];
    for (let i = 0; i < rows.length; ) {
        const group = groupAt.get(i);
        if (group) {
            const members = rows.slice(group.start, group.end + 1);
            const on = members.filter((m) => uids.has(m.uid)).length;
            const together = bundles.has(group.key);
            items.push(
                <li key={`g:${group.key}:${i}`} className="choose-group">
                    <label>
                        <input
                            type="checkbox"
                            checked={on === members.length}
                            ref={(el) => {
                                if (el) el.indeterminate = on > 0 && on < members.length;
                            }}
                            onChange={(e) => toggle(
                                members.map((m) => m.uid),
                                e.target.checked,
                            )}
                        />{' '}
                        <strong>{group.title}</strong> <span className="hint">{members.length} scripts</span>
                    </label>
                    <label className="hint">
                        <input
                            type="checkbox"
                            checked={together}
                            onChange={(e) =>
                                setBundles((current) => {
                                    const next = new Set(current);
                                    if (e.target.checked) next.add(group.key);
                                    else next.delete(group.key);
                                    return next;
                                })
                            }
                        />{' '}
                        Keep together as a bundle
                    </label>
                    <ul>
                        {members.map((m) => (
                            <li key={m.uid}>
                                <label>
                                    <input type="checkbox" checked={uids.has(m.uid)} onChange={(e) => toggle([m.uid], e.target.checked)} /> {m.script.scriptName}
                                </label>
                            </li>
                        ))}
                    </ul>
                </li>,
            );
            i = group.end + 1;
            continue;
        }
        const row = rows[i]!;
        items.push(
            <li key={row.uid}>
                <label>
                    <input type="checkbox" checked={uids.has(row.uid)} onChange={(e) => toggle([row.uid], e.target.checked)} /> {row.script.scriptName}
                </label>
            </li>,
        );
        i++;
    }

    return (
        <div className="modal-backdrop">
            <div className="modal choose-dialog" role="dialog" aria-label="Choose scripts for the library">
                <h2>Choose scripts for the library</h2>
                <p className="hint">A whole group goes in as one bundle when Keep together as a bundle is on. Other scripts go in one by one.</p>
                <div className="row">
                    <button type="button" onClick={() => setUids(new Set(rows.map((r) => r.uid)))}>
                        Check all
                    </button>
                    <button type="button" onClick={() => setUids(new Set())}>
                        Clear all
                    </button>
                </div>
                <ul className="choose-list">{items}</ul>
                <div className="row">
                    <span className="spacer" />
                    <button type="button" onClick={onCancel}>
                        Cancel
                    </button>
                    <button type="button" disabled={uids.size === 0} onClick={() => onAdd({ uids, bundles })}>
                        Add {uids.size} {uids.size === 1 ? 'script' : 'scripts'}
                    </button>
                </div>
            </div>
        </div>
    );
}
