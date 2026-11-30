// Syntax highlighting for SillyTavern find regexes: `/pattern/flags`, JavaScript syntax, with
// {{macros}} marked, since `Macros in Find Regex` can substitute them.

import { HighlightStyle, StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language';
import { tags } from '@lezer/highlight';

interface RegexState {
    /** Inside `[...]`. */
    inClass: boolean;
    /** Past the closing slash, in the flags. */
    inFlags: boolean;
    /** At the first character. */
    start: boolean;
    /** The pattern starts with a slash, so a later unescaped slash closes it. */
    delimited: boolean;
}

export const regexLanguage = StreamLanguage.define<RegexState>({
    name: 'regex',
    startState: () => ({ inClass: false, inFlags: false, start: true, delimited: false }),
    token(stream: StringStream, state: RegexState): string | null {
        if (state.start) {
            state.start = false;
            if (stream.eat('/')) {
                state.delimited = true;
                return 'meta';
            }
        }
        if (state.inFlags) {
            stream.skipToEnd();
            return 'meta';
        }
        if (stream.match(/^\{\{[^{}]*\}\}/)) return 'variableName';
        if (stream.match(/^\\(?:u\{[\da-fA-F]+\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|c[A-Za-z]|k<[^>]*>|[pP]\{[^}]*\}|.)/)) return 'escape';
        if (state.inClass) {
            if (stream.eat(']')) {
                state.inClass = false;
                return 'bracket';
            }
            stream.next();
            return 'string';
        }
        if (stream.eat('[')) {
            state.inClass = true;
            stream.eat('^');
            return 'bracket';
        }
        if (stream.match(/^\((?:\?(?:<[=!]|[:=!]|<[^>]*>))?/)) return 'paren';
        if (stream.eat(')')) return 'paren';
        if (stream.match(/^(?:[*+?]|\{\d+(?:,\d*)?\})\??/)) return 'operator';
        if (stream.match(/^[|^$]/)) return 'keyword';
        if (stream.eat('.')) return 'atom';
        if (state.delimited && stream.eat('/')) {
            state.inFlags = true;
            return 'meta';
        }
        stream.next();
        return null;
    },
    tokenTable: {
        meta: tags.meta,
        variableName: tags.variableName,
        escape: tags.escape,
        string: tags.string,
        bracket: tags.bracket,
        paren: tags.paren,
        operator: tags.operator,
        keyword: tags.keyword,
        atom: tags.atom,
    },
});

/** Colors for the dark app theme. Shared by the regex and HTML fields. */
export const highlightStyle = syntaxHighlighting(
    HighlightStyle.define([
        { tag: tags.meta, color: '#919191' },
        { tag: tags.variableName, color: '#e18a24' },
        { tag: tags.escape, color: '#d19a66' },
        { tag: tags.string, color: '#98c379' },
        { tag: [tags.bracket, tags.paren], color: '#61afef' },
        { tag: tags.operator, color: '#c678dd' },
        { tag: tags.keyword, color: '#e06c75' },
        { tag: tags.atom, color: '#56b6c2' },
        { tag: tags.tagName, color: '#e06c75' },
        { tag: tags.attributeName, color: '#d19a66' },
        { tag: tags.attributeValue, color: '#98c379' },
        { tag: tags.angleBracket, color: '#919191' },
        { tag: tags.comment, color: '#7f848e', fontStyle: 'italic' },
        { tag: [tags.propertyName, tags.definition(tags.propertyName)], color: '#61afef' },
        { tag: [tags.number, tags.unit], color: '#d19a66' },
        { tag: [tags.className, tags.labelName], color: '#e5c07b' },
        { tag: tags.color, color: '#56b6c2' },
    ]),
);
