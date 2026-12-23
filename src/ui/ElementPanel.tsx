// The Element panel: what the pipette picked, which scripts made and styled it, and knobs
// for its values.

import { useMemo } from 'react';
import type { Knob, ScriptResult } from '../core/index.ts';
import { DeclarationRow } from './Knobs.tsx';
import { byDeclaration, knobsOf, type EditPhase } from './knob-list.ts';
import { elementLabel, elementPath, lineWith, presetClass, presetSelector, sampleText, sourceOf, styledBy, type MatchedRule } from './pipette.ts';
import type { Entry } from './suite.ts';

export interface ElementPanelProps {
    el: Element;
    /** The entries the shown run used. Source indices point into this list. */
    runEntries: Entry[];
    /** The current entries, which knob edits change. */
    entries: Entry[];
    runInput: string;
    runOutput: string;
    results: ScriptResult[];
    onPick: (path: number[]) => void;
    onOpenScript: (uid: string) => void;
    onEdit: (uid: string, knobIndex: number, text: string, phase: EditPhase) => void;
    onClose: () => void;
}

const norm = (s: string) => s.replace(/\s+/g, '').replace(/::/g, ':').replace(/["']/g, '').toLowerCase();

/** The knobs that belong to a matched rule, by the rule's place in its block, checked by selector. */
function ruleKnobs(knobs: Knob[], blockStart: number, rule: MatchedRule): Knob[] {
    const inBlock = knobs.filter((k) => k.owner.type === 'rule' && k.owner.blockStart === blockStart);
    const want = norm(presetSelector(rule.selectorText));
    const byIndex = inBlock.filter((k) => k.owner.type === 'rule' && k.owner.ruleIndex === rule.ruleIndex);
    if (byIndex.length && norm(byIndex[0]!.owner.type === 'rule' ? byIndex[0]!.owner.selector : '') === want) return byIndex;
    // The browser dropped a rule it couldn't read, so places shifted. Find the rule by its selector.
    const first = inBlock.find((k) => k.owner.type === 'rule' && norm(k.owner.selector) === want);
    return first && first.owner.type === 'rule' ? inBlock.filter((k) => k.owner.type === 'rule' && k.owner.ruleIndex === (first.owner as { ruleIndex: number }).ruleIndex) : [];
}

function ScriptLink({ entry, onOpen }: { entry: Entry | undefined; onOpen: (uid: string) => void }) {
    if (!entry) return <span className="hint">a script no longer in the list</span>;
    return (
        <button type="button" className="link" data-testid="script-link" onClick={() => onOpen(entry.uid)}>
            {entry.script.scriptName || 'Untitled script'}
        </button>
    );
}

export function ElementPanel(props: ElementPanelProps) {
    const { el, runEntries, entries, runInput, results } = props;
    const source = sourceOf(el);
    const styled = useMemo(() => styledBy(el), [el]);
    const messageRules = styled.rules.filter((r) => !r.sillyTavern);
    const stRules = styled.rules.filter((r) => r.sillyTavern);
    const text = sampleText(el);

    // Knobs come from the script as it ran, since the frame's positions point into that text.
    // Controls use the current script's knobs at the same places, so edits build on the latest.
    const knobView = (scriptIndex: number, pick: (knobs: Knob[]) => Knob[]) => {
        const ran = runEntries[scriptIndex];
        if (!ran) return null;
        const ranKnobs = knobsOf(ran.script);
        const picked = pick(ranKnobs);
        const current = entries.find((e) => e.uid === ran.uid);
        const currentKnobs = current ? knobsOf(current.script) : ranKnobs;
        const same = currentKnobs.length === ranKnobs.length;
        const shown = same ? picked.map((k) => currentKnobs[ranKnobs.indexOf(k)]!) : picked;
        const indexOf = (k: Knob) => (same ? currentKnobs.indexOf(k) : ranKnobs.indexOf(k));
        return { entry: ran, knobs: shown, indexOf, uid: ran.uid };
    };
    const edit = (uid: string) => (knobIndex: number, value: string, phase: EditPhase) => props.onEdit(uid, knobIndex, value, phase);

    const createdBy = source?.script != null ? runEntries[source.script] : undefined;
    const markdownSource = !source ? lineWith(props.runOutput, text) : null;

    // Text from: the first step whose output holds the element's text.
    const textFrom = (() => {
        if (!text) return null;
        if (runInput.includes(text)) return { kind: 'message' as const };
        const step = results.find((r) => r.status === 'ran' && r.output.includes(text));
        return step ? { kind: 'script' as const, entry: runEntries[step.index] } : { kind: 'none' as const };
    })();

    const parents: Element[] = [];
    for (let p = el.parentElement; p && !p.matches('.mes_text, .mes_reasoning'); p = p.parentElement) parents.unshift(p);

    const inlineView = source?.script != null && source.tpl != null ? knobView(source.script, (ks) => ks.filter((k) => k.owner.type === 'inline' && k.owner.tagStart === source.tpl)) : null;
    const overriddenInline = new Set(styled.inline?.declarations.filter((d) => d.overridden).map((d) => d.property));

    return (
        <section className="element-panel" aria-label="Element">
            <div className="editor-head">
                <strong className="editor-title">Element</strong>
                <button type="button" onClick={props.onClose} title="Esc leaves pipette mode">
                    Close
                </button>
            </div>
            <p className="element-tag" data-testid="element-tag">
                <code>
                    &lt;{el.tagName.toLowerCase()}
                    {el.id ? ` id="${el.id}"` : ''}
                    {el.classList.length ? ` class="${[...el.classList].map(presetClass).join(' ')}"` : ''}&gt;
                </code>
            </p>
            {parents.length > 0 && (
                <nav className="element-path" aria-label="Parent elements">
                    {parents.map((p, i) => (
                        <button key={i} type="button" className="link" onClick={() => props.onPick(elementPath(p))}>
                            {elementLabel(p)}
                        </button>
                    ))}
                    <span>{elementLabel(el)}</span>
                </nav>
            )}

            <h3>Created by</h3>
            <div data-testid="created-by">
                {source?.script != null ? (
                    <p>
                        <ScriptLink entry={createdBy} onOpen={props.onOpenScript} />
                        {source.tpl === null && <span className="hint"> (from a macro)</span>}
                    </p>
                ) : source ? (
                    <p>From the message</p>
                ) : (
                    <>
                        <p>Created by SillyTavern's markdown step</p>
                        {markdownSource && <pre className="element-source">{markdownSource}</pre>}
                    </>
                )}
            </div>

            <h3>Styled by</h3>
            <ul className="styled-by" data-testid="styled-by">
                {styled.inline && (
                    <li className="styled-rule" data-testid="styled-inline">
                        <div className="styled-head">
                            <code>Inline style</code>{' '}
                            {source?.script != null ? <ScriptLink entry={createdBy} onOpen={props.onOpenScript} /> : <span className="hint">From the message</span>}
                        </div>
                        {inlineView && inlineView.knobs.length ? (
                            <ul className="knob-list">
                                {byDeclaration(inlineView.knobs).map((d) => (
                                    <DeclarationRow
                                        key={d[0]!.start}
                                        knobs={d}
                                        indexOf={inlineView.indexOf}
                                        onEdit={edit(inlineView.uid)}
                                        overridden={overriddenInline.has(d[0]!.property)}
                                        fromMessageOnly
                                    />
                                ))}
                            </ul>
                        ) : (
                            <ul className="knob-list">
                                {styled.inline.declarations.map((d) => (
                                    <li key={d.property} className={`knob-row${d.overridden ? ' overridden' : ''}`}>
                                        <span className="knob-property">{d.property}</span>
                                        <span className="knob-controls">
                                            <code>{d.value}</code> {source?.script == null && <span className="hint">From the message</span>}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </li>
                )}
                {messageRules.map((rule, i) => {
                    const view = rule.source?.script != null && rule.source.tpl != null ? knobView(rule.source.script, (ks) => ruleKnobs(ks, rule.source!.tpl!, rule)) : null;
                    const overridden = new Set(rule.declarations.filter((d) => d.overridden).map((d) => d.property));
                    const scriptEntry = rule.source?.script != null ? runEntries[rule.source.script] : undefined;
                    return (
                        <li key={i} className="styled-rule" data-testid="styled-rule" data-script={scriptEntry?.script.scriptName ?? ''}>
                            <div className="styled-head">
                                {rule.atRules.length > 0 && <span className="hint">{rule.atRules.join(' › ')} › </span>}
                                <code>
                                    {presetSelector(rule.selectorText)}
                                </code>{' '}
                                {rule.source?.script != null ? <ScriptLink entry={scriptEntry} onOpen={props.onOpenScript} /> : <span className="hint">From the message</span>}
                            </div>
                            <ul className="knob-list">
                                {view && view.knobs.length
                                    ? byDeclaration(view.knobs).map((d) => (
                                          <DeclarationRow key={d[0]!.start} knobs={d} indexOf={view.indexOf} onEdit={edit(view.uid)} overridden={overridden.has(d[0]!.property)} fromMessageOnly />
                                      ))
                                    : rule.declarations.map((d) => (
                                          <li key={d.property} className={`knob-row${d.overridden ? ' overridden' : ''}`}>
                                              <span className="knob-property">{d.property}</span>
                                              <span className="knob-controls">
                                                  <code>{d.value}</code>
                                              </span>
                                          </li>
                                      ))}
                            </ul>
                        </li>
                    );
                })}
                {!styled.inline && messageRules.length === 0 && <li className="hint">This element has no style attribute, and no rule in the message's style blocks matches it.</li>}
                {stRules.length > 0 && (
                    <li className="styled-st">
                        <details data-testid="sillytavern-styles">
                            <summary>SillyTavern styles ({stRules.length})</summary>
                            <ul className="styled-by">
                                {stRules.map((rule, i) => (
                                    <li key={i} className="styled-rule" data-testid="st-rule">
                                        <div className="styled-head">
                                            {rule.atRules.length > 0 && <span className="hint">{rule.atRules.join(' › ')} › </span>}
                                            <code>{rule.selectorText}</code>
                                        </div>
                                        <ul className="knob-list">
                                            {rule.declarations.map((d) => (
                                                <li key={d.property} className={`knob-row${d.overridden ? ' overridden' : ''}`}>
                                                    <span className="knob-property">{d.property}</span>
                                                    <span className="knob-controls">
                                                        <code>{d.value}</code>
                                                    </span>
                                                </li>
                                            ))}
                                        </ul>
                                    </li>
                                ))}
                            </ul>
                        </details>
                    </li>
                )}
            </ul>

            {text && (
                <>
                    <h3>Text from</h3>
                    <div data-testid="text-from">
                        <p className="element-text">
                            <q>{text}</q>
                        </p>
                        {textFrom?.kind === 'message' && <p>From the message</p>}
                        {textFrom?.kind === 'script' && (
                            <p>
                                <ScriptLink entry={textFrom.entry} onOpen={props.onOpenScript} />
                            </p>
                        )}
                        {textFrom?.kind === 'none' && <p className="hint">No step's output holds this text as written. Markdown or entities changed it.</p>}
                    </div>
                </>
            )}
        </section>
    );
}
