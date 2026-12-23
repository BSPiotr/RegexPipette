// The script editor below the list: Settings, Matches, and Input tabs.
// Field labels are SillyTavern's (public/scripts/extensions/regex/editor.html:40-160).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { regexErrorText, regexFromString, type InspectResult, type MatchInfo, type RegexScript, type RewriteCheck, type ScriptResult } from '../core/index.ts';
import { CodeField } from './CodeField.tsx';
import type { EditorTab } from './model.ts';
import type { ChangeKind, Entry } from './suite.ts';
import type { ScriptWarning } from './warnings.ts';
import { KnobsTab } from './Knobs.tsx';
import type { KnobEdit } from './knob-list.ts';

const PLACEMENTS: { value: number; label: string; title: string }[] = [
    { value: 1, label: 'User Input', title: 'Messages sent by the user.' },
    { value: 2, label: 'AI Output', title: 'Messages received from the Generation API.' },
    { value: 3, label: 'Slash Commands', title: 'Messages sent using STscript commands.' },
    { value: 5, label: 'World Info', title: "Lorebook/World Info entry contents. Requires 'Only Format Prompt' to be checked!" },
    { value: 6, label: 'Reasoning', title: 'Reasoning block contents.' },
];

export type AsyncValue<T> = { state: 'idle' } | { state: 'running' } | { state: 'done'; value: T } | { state: 'failed'; error: string };

export interface ScriptEditorProps {
    entry: Entry;
    result: ScriptResult | undefined;
    change: ChangeKind;
    warnings: ScriptWarning[];
    /** A knob edit in the Knobs tab. */
    onKnobEdit: KnobEdit;
    tab: EditorTab;
    onTab: (tab: EditorTab) => void;
    /** `key` names the field, so quick edits to one field merge into one undo step. */
    onChange: (patch: Partial<RegexScript>, key: string) => void;
    onRevert: () => void;
    inspect: AsyncValue<InspectResult>;
    /** The earliest script this one depends on, as `#index name`, or null for none. */
    dependsOn: AsyncValue<string | null>;
    /** Faster versions of the find regex, checked on this chat's messages. null when the pattern has none to try. */
    rewrites: AsyncValue<RewriteCheck[]> | null;
    onApplyRewrite: (findRegex: string) => void;
}

const ms = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} ms`;

/** The rewrites from checkRewrites: a button for each one that gives the same output faster. */
function FasterPatterns({ value, onApply }: { value: AsyncValue<RewriteCheck[]>; onApply: (findRegex: string) => void }) {
    if (value.state === 'idle') return null;
    return (
        <div className="faster-patterns" data-testid="faster-patterns">
            <strong>Faster pattern</strong>
            {value.state === 'running' && <p className="hint">Checking faster versions of this pattern on every message…</p>}
            {value.state === 'failed' && <p className="hint">The check stopped: {value.error}</p>}
            {value.state === 'done' &&
                value.value.map((c) => (
                    <p key={c.id} data-rewrite={c.id} data-offered={c.offer ? '' : undefined}>
                        {c.offer ? (
                            <button type="button" onClick={() => onApply(c.findRegex)}>
                                {c.label}
                            </button>
                        ) : (
                            <span className="rewrite-label">{c.label}</span>
                        )}{' '}
                        {c.differences > 0
                            ? `changes the output on ${c.differences} of ${c.inputs} inputs, so it isn't offered.`
                            : c.offer
                              ? `gives the same output on ${c.inputs} inputs. With each line repeated 16 times, it takes ${ms(c.afterMs)} in place of ${ms(c.beforeMs)} in this browser.`
                              : `gives the same output on ${c.inputs} inputs, but it runs slower in this browser: ${ms(c.afterMs)} in place of ${ms(c.beforeMs)} with each line repeated 16 times.`}
                    </p>
                ))}
            {value.state === 'done' && value.value.some((c) => c.fixes.includes('literal-first') || c.fixes.includes('check-ahead')) && (
                <p className="hint" data-testid="older-browsers">
                    Moving the literal first or checking ahead first helps on older browsers. These include older Chrome versions and some Android WebViews. On current
                    ones, moving the literal first makes no difference. Checking ahead first still helps when the rest of the pattern rules out most places.
                </p>
            )}
        </div>
    );
}

/** A text input that keeps what you type until it parses, such as trim strings or depth. */
function useDraft<T>(value: T, format: (v: T) => string, parse: (text: string) => T, same: (a: T, b: T) => boolean) {
    const [draft, setDraft] = useState(() => ({ text: format(value), value }));
    // A new value from outside, such as undo, replaces the text unless the text already means it.
    if (draft.value !== value) {
        const text = same(parse(draft.text), value) ? draft.text : format(value);
        setDraft({ text, value });
        return [text, (t: string) => setDraft({ text: t, value })] as const;
    }
    return [draft.text, (t: string) => setDraft({ text: t, value })] as const;
}

function DepthField({ label, value, min, onChange }: { label: string; value: number | null; min: number; onChange: (v: number | null) => void }) {
    const parse = (t: string) => (t.trim() === '' || isNaN(parseInt(t)) ? null : parseInt(t));
    const [text, setText] = useDraft(value, (v) => (v === null || v === undefined || Number.isNaN(v) ? '' : String(v)), parse, (a, b) => a === b);
    return (
        <label>
            {label}
            <input
                type="number"
                min={min}
                max={9999}
                placeholder="Unlimited"
                value={text}
                onChange={(e) => {
                    setText(e.target.value);
                    onChange(parse(e.target.value));
                }}
            />
        </label>
    );
}

/** One empty list for scripts with no trim strings, so the draft sees the same value each render. */
const NO_TRIM_STRINGS: string[] = [];

function TrimField({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
    // index.js:877: split on newlines, drop empty lines.
    const parse = (t: string) => t.split('\n').filter((line) => line.length !== 0);
    const [text, setText] = useDraft(Array.isArray(value) ? value : NO_TRIM_STRINGS, (v) => v.join('\n'), parse, (a, b) => a.join('\n') === b.join('\n'));
    return (
        <label>
            Trim Out
            <textarea
                rows={2}
                value={text}
                data-suite-undo=""
                placeholder="Globally trims any unwanted parts from a regex match before replacement. Separate each element by an enter."
                onChange={(e) => {
                    setText(e.target.value);
                    onChange(parse(e.target.value));
                }}
            />
        </label>
    );
}

function clip(text: string, max = 400): string {
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

function invalidPattern(script: RegexScript): string {
    // Macros change the pattern before it compiles, so only a pattern with no substitution is
    // checked here. The run reports errors for the rest.
    const mode = Number(script.substituteRegex);
    if ((mode === 1 || mode === 2) && script.findRegex.includes('{{')) return '';
    if (!script.findRegex || regexFromString(script.findRegex)) return '';
    return `Invalid find regex: ${regexErrorText(script.findRegex) || script.findRegex}`;
}

function SettingsTab({ entry, result, onChange }: Pick<ScriptEditorProps, 'entry' | 'result' | 'onChange'>) {
    const s = entry.script;
    const set = (patch: Partial<RegexScript>, key: string) => onChange(patch, `${entry.uid}:${key}`);
    const placement = Array.isArray(s.placement) ? s.placement : [];
    const patternError = invalidPattern(s) || (result?.status === 'error' && result.error?.startsWith('Invalid find regex') ? result.error : '');
    const check = (label: string, field: 'runOnEdit' | 'markdownOnly' | 'promptOnly', title?: string) => (
        <label className="inline" title={title}>
            <input type="checkbox" checked={!!s[field]} onChange={(e) => set({ [field]: e.target.checked }, field)} /> {label}
        </label>
    );
    return (
        <div className="settings-tab">
            <label>
                Script Name
                <input value={s.scriptName} data-suite-undo="" onChange={(e) => set({ scriptName: e.target.value }, 'scriptName')} />
            </label>
            <div className="field">
                <span className="field-label">Find Regex</span>
                <CodeField key={`${entry.uid}:find`} label="Find Regex" language="regex" value={s.findRegex} maxHeight={120} onChange={(v) => set({ findRegex: v }, 'findRegex')} />
                {patternError && (
                    <p className="field-error" role="alert">
                        {patternError}
                    </p>
                )}
            </div>
            <div className="field">
                <span className="field-label">Replace With</span>
                <CodeField
                    key={`${entry.uid}:replace`}
                    label="Replace With"
                    language="html"
                    value={typeof s.replaceString === 'string' ? s.replaceString : ''}
                    maxHeight={260}
                    placeholder="Use {{match}} to include the matched text from the Find Regex, $1, $2, etc. for numbered capture groups, or $<name> for named capture groups."
                    onChange={(v) => set({ replaceString: v }, 'replaceString')}
                />
            </div>
            <TrimField value={s.trimStrings} onChange={(v) => set({ trimStrings: v }, 'trimStrings')} />
            <fieldset>
                <legend>Affects</legend>
                {PLACEMENTS.map((p) => (
                    <label key={p.value} className="inline" title={p.title}>
                        <input
                            type="checkbox"
                            checked={placement.includes(p.value)}
                            onChange={(e) =>
                                set(
                                    {
                                        placement: e.target.checked
                                            ? [...placement, p.value].sort((a, b) => a - b)
                                            : placement.filter((x) => x !== p.value),
                                    },
                                    'placement',
                                )
                            }
                        />{' '}
                        {p.label}
                    </label>
                ))}
                <div className="depth-row">
                    <DepthField label="Min Depth" min={-1} value={s.minDepth} onChange={(v) => set({ minDepth: v }, 'minDepth')} />
                    <DepthField label="Max Depth" min={0} value={s.maxDepth} onChange={(v) => set({ maxDepth: v }, 'maxDepth')} />
                </div>
            </fieldset>
            <fieldset>
                <legend>Other Options</legend>
                <label className="inline" title="SillyTavern's editor shows this as Disabled, checked when the script is off.">
                    <input type="checkbox" checked={!s.disabled} onChange={(e) => set({ disabled: !e.target.checked }, 'disabled')} /> On
                </label>
                {check('Run On Edit', 'runOnEdit', 'Run the regex script when the message belonging a to specified role(s) is edited.')}
                <label title="Substitute {{macros}} in Find Regex before running it">
                    Macros in Find Regex
                    <select value={String(Number(s.substituteRegex) || 0)} onChange={(e) => set({ substituteRegex: Number(e.target.value) }, 'substituteRegex')}>
                        <option value="0">Don't substitute</option>
                        <option value="1">Substitute (raw)</option>
                        <option value="2">Substitute (escaped)</option>
                    </select>
                </label>
            </fieldset>
            <fieldset>
                <legend>Ephemerality</legend>
                {check('Alter Chat Display', 'markdownOnly', "Chat history file contents won't change, but regex will be applied to the messages displayed in the Chat UI.")}
                {check(
                    'Alter Outgoing Prompt',
                    'promptOnly',
                    "Chat history file contents won't change, but regex will be applied to the outgoing prompt before it is sent to the LLM.",
                )}
            </fieldset>
            <label>
                Description
                <textarea
                    rows={2}
                    data-suite-undo=""
                    value={typeof s.description === 'string' ? s.description : ''}
                    onChange={(e) => set({ description: e.target.value }, 'description')}
                />
            </label>
        </div>
    );
}

function statusLine(result: ScriptResult | undefined, inspect: AsyncValue<InspectResult>): ReactNode {
    if (!result) return 'The pipeline hasn’t run this script yet.';
    const would = inspect.state === 'done' ? inspect.value.result.matchCount : null;
    const times = (n: number) => `${n} ${n === 1 ? 'time' : 'times'}`;
    switch (result.status) {
        case 'ran':
            return `${result.matchCount} ${result.matchCount === 1 ? 'match' : 'matches'}`;
        case 'skipped':
            return `Skipped: ${result.skipReason}.${would !== null && would > 0 ? ` If it ran here, it would match ${times(would)}.` : ''}`;
        case 'timed out':
            return 'Timed out. The script hit the time limit, and its input was passed on unchanged.';
        default:
            return result.error ?? 'The script failed.';
    }
}

function MatchesTab({ result, inspect }: Pick<ScriptEditorProps, 'result' | 'inspect'>) {
    return (
        <div className="matches-tab">
            <p className="status-line" data-testid="matches-status">
                {statusLine(result, inspect)}
            </p>
            {inspect.state === 'running' && <p className="hint">Listing matches…</p>}
            {inspect.state === 'failed' && <p className="field-error">{inspect.error}</p>}
            {inspect.state === 'done' && (
                <ol className="match-list">
                    {inspect.value.matches.map((m, i) => (
                        <li key={i}>
                            <div className="hint">At {m.offset}</div>
                            <pre className="match-text">{clip(m.text)}</pre>
                            {m.groups.length > 0 && (
                                <table className="groups">
                                    <tbody>
                                        {m.groups.map((g) => (
                                            <tr key={g.name}>
                                                <th>{g.name}</th>
                                                <td>{g.value === undefined ? <span className="hint">no match</span> : <pre>{clip(g.value, 200)}</pre>}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                            <div className="hint">Replaced with</div>
                            <pre className="match-replacement">{clip(m.replacement)}</pre>
                        </li>
                    ))}
                    {inspect.value.truncated && <li className="hint">Only the first {inspect.value.matches.length} matches are listed.</li>}
                </ol>
            )}
        </div>
    );
}

function groupTitle(m: MatchInfo): string {
    return m.groups.length ? m.groups.map((g) => `${g.name}: ${g.value === undefined ? '(no match)' : clip(g.value, 120)}`).join('\n') : 'No capture groups';
}

function InputTab({ result, inspect, dependsOn }: Pick<ScriptEditorProps, 'result' | 'inspect' | 'dependsOn'>) {
    const input = result?.input ?? '';
    const pre = useRef<HTMLPreElement>(null);
    // Bring the first match into view when the matches arrive.
    useEffect(() => {
        const box = pre.current;
        const mark = box?.querySelector('mark');
        // Scroll only the text box, so the tabs above stay in view.
        if (inspect.state === 'done' && box && mark) box.scrollTop = Math.max(0, mark.offsetTop - box.clientHeight / 3);
    }, [inspect]);
    const parts: ReactNode[] = [];
    if (inspect.state === 'done') {
        let at = 0;
        inspect.value.matches.forEach((m, i) => {
            if (m.offset < at) return;
            parts.push(input.slice(at, m.offset));
            parts.push(
                <mark key={i} title={groupTitle(m)}>
                    {input.slice(m.offset, m.offset + m.text.length) || '​'}
                </mark>,
            );
            at = m.offset + m.text.length;
        });
        parts.push(input.slice(at));
    } else {
        parts.push(input);
    }
    return (
        <div className="input-tab">
            <p className="depends-on" data-testid="depends-on">
                Depends on:{' '}
                {dependsOn.state === 'done'
                    ? dependsOn.value ?? 'no earlier script'
                    : dependsOn.state === 'failed'
                      ? dependsOn.error
                      : 'checking…'}
            </p>
            <pre className="input-text" data-testid="input-text" ref={pre}>
                {parts}
            </pre>
        </div>
    );
}

export function ScriptEditor(props: ScriptEditorProps) {
    const { entry, tab, onTab, warnings, change } = props;
    const tabs: { id: EditorTab; label: string }[] = [
        { id: 'settings', label: 'Settings' },
        { id: 'knobs', label: 'Knobs' },
        { id: 'matches', label: 'Matches' },
        { id: 'input', label: 'Input' },
    ];
    return (
        <section className="script-editor" aria-label="Script editor">
            <div className="editor-head">
                <strong className="editor-title">{entry.script.scriptName || 'Untitled script'}</strong>
                <button type="button" disabled={!change || !entry.origin} onClick={props.onRevert}>
                    Revert script
                </button>
            </div>
            {warnings.length > 0 && (
                <ul className="warnings" aria-label="Warnings">
                    {warnings.map((w) => (
                        <li key={w.text} data-warning={w.id}>
                            ⚠ {w.text}
                            {w.detail && (
                                <ul className="warning-detail">
                                    {w.detail.map((d, i) => (
                                        <li key={i}>
                                            <code>{d}</code>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {props.rewrites && <FasterPatterns value={props.rewrites} onApply={props.onApplyRewrite} />}
            <div className="tabs" role="tablist">
                {tabs.map((t) => (
                    <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => onTab(t.id)}>
                        {t.label}
                    </button>
                ))}
            </div>
            <div className="tab-panel" role="tabpanel">
                {tab === 'settings' && <SettingsTab entry={entry} result={props.result} onChange={props.onChange} />}
                {tab === 'knobs' && <KnobsTab script={entry.script} onEdit={props.onKnobEdit} />}
                {tab === 'matches' && <MatchesTab result={props.result} inspect={props.inspect} />}
                {tab === 'input' && <InputTab result={props.result} inspect={props.inspect} dependsOn={props.dependsOn} />}
            </div>
        </section>
    );
}
