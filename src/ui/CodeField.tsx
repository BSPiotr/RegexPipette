// A CodeMirror field for the find regex and the replace string. It has no undo history of its
// own: Ctrl+Z goes to the suite's history, so every change can be undone in one place.

import { html } from '@codemirror/lang-html';
import { defaultKeymap, indentWithTab } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { Annotation, EditorState, type Extension } from '@codemirror/state';
import { EditorView, keymap, placeholder as placeholderExt } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { highlightStyle, regexLanguage } from './regex-language.ts';

export type CodeLanguage = 'regex' | 'html';

/** Marks a change that came from outside the field, so it isn't reported back as an edit. */
const external = Annotation.define<boolean>();

const theme = EditorView.theme(
    {
        '&': { backgroundColor: '#202020', border: '1px solid #444', borderRadius: '4px', fontSize: '13px' },
        '&.cm-focused': { outline: '1px solid var(--accent)' },
        '.cm-content': { fontFamily: "ui-monospace, 'Noto Sans Mono', monospace", caretColor: '#dcdcd2', padding: '4px 0' },
        '.cm-scroller': { overflow: 'auto' },
        '.cm-cursor': { borderLeftColor: '#dcdcd2' },
        '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': { backgroundColor: '#3e4451' },
        '.cm-placeholder': { color: '#777' },
    },
    { dark: true },
);

/** Lines longer than this turn wrapping off. */
const LONG_LINE = 10_000;

function longestLine(text: string): number {
    let longest = 0;
    let start = 0;
    for (;;) {
        const end = text.indexOf('\n', start);
        longest = Math.max(longest, (end === -1 ? text.length : end) - start);
        if (end === -1) return longest;
        start = end + 1;
    }
}

export interface CodeFieldProps {
    value: string;
    onChange: (value: string) => void;
    language: CodeLanguage;
    label: string;
    /** Maximum height in pixels. The field scrolls past it. */
    maxHeight?: number;
    placeholder?: string;
}

export function CodeField({ value, onChange, language, label, maxHeight = 240, placeholder }: CodeFieldProps) {
    const host = useRef<HTMLDivElement>(null);
    const view = useRef<EditorView | null>(null);
    const onChangeRef = useRef(onChange);
    useLayoutEffect(() => {
        onChangeRef.current = onChange;
    });

    useEffect(() => {
        const extensions: Extension[] = [
            keymap.of([...defaultKeymap, ...searchKeymap, indentWithTab]),
            search(),
            // CodeMirror draws only the visible part of a long line when lines don't wrap.
            // Vexa's 280 KB replace string is one line, and wrapping it made typing lag.
            ...(longestLine(value) > LONG_LINE ? [] : [EditorView.lineWrapping]),
            language === 'regex' ? regexLanguage : html(),
            highlightStyle,
            theme,
            EditorView.theme({ '.cm-scroller': { maxHeight: `${maxHeight}px` } }),
            EditorView.contentAttributes.of({ 'aria-label': label }),
            EditorView.updateListener.of((update) => {
                if (!update.docChanged || update.transactions.some((t) => t.annotation(external))) return;
                onChangeRef.current(update.state.doc.toString());
            }),
            ...(placeholder ? [placeholderExt(placeholder)] : []),
        ];
        const editor = new EditorView({ state: EditorState.create({ doc: value, extensions }), parent: host.current! });
        view.current = editor;
        return () => {
            editor.destroy();
            view.current = null;
        };
        // The editor is built once per language. Later values arrive through the effect below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [language, label, maxHeight, placeholder]);

    // A new value from outside, such as undo or another script: replace the text, keeping the
    // cursor where it fits.
    useEffect(() => {
        const editor = view.current;
        if (!editor) return;
        const current = editor.state.doc.toString();
        if (current === value) return;
        const head = Math.min(editor.state.selection.main.head, value.length);
        editor.dispatch({
            changes: { from: 0, to: current.length, insert: value },
            selection: { anchor: head },
            annotations: external.of(true),
        });
    }, [value]);

    return <div className="code-field" ref={host} data-language={language} data-suite-undo="" />;
}
