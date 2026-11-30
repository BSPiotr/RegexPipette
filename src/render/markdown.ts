// Ported from SillyTavern at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging):
// - fixMarkdown: public/scripts/power-user.js:430
// - countOccurrences, isOdd: public/scripts/utils.js:1010, :1067
// - reloadMarkdownProcessor (converter options): public/script.js:522-540
// - markdownUnderscoreExt: public/scripts/showdown-underscore.js
// - markdownExclusionExt: public/scripts/showdown-exclusion.js
// AGPL-3.0. Uses showdown 2.1.0, the version in SillyTavern's package-lock.json.

import showdown from 'showdown';

/** countOccurrences, utils.js:1010 */
function countOccurrences(string: string, character: string): number {
    let count = 0;
    for (let i = 0; i < string.length; i++) {
        if (string.substring(i, i + character.length) === character) count++;
    }
    return count;
}

/** isOdd, utils.js:1067 */
function isOdd(number: number): boolean {
    return number % 2 !== 0;
}

/** fixMarkdown, power-user.js:430 */
export function fixMarkdown(text: string, forDisplay: boolean): string {
    const format = /([*_]{1,2})([\s\S]*?)\1/gm;
    const matches: RegExpExecArray[] = [];
    let match: RegExpExecArray | null;
    while ((match = format.exec(text)) !== null) matches.push(match);

    let newText = text;
    for (let i = matches.length - 1; i >= 0; i--) {
        const matchText = matches[i]![0];
        const replacementText = matchText.replace(
            /(\*|_)([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)|([\t \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]+)(\*|_)/g,
            '$1$4',
        );
        newText =
            newText.slice(0, matches[i]!.index) + replacementText + newText.slice(matches[i]!.index + matchText.length);
    }

    if (!forDisplay) return newText;

    const splitText = newText.split('\n');
    for (let index = 0; index < splitText.length; index++) {
        const line = splitText[index]!;
        const charsToCheck = ['*', '"'];
        for (const char of charsToCheck) {
            if (line.includes(char) && isOdd(countOccurrences(line, char))) {
                splitText[index] = line.trimEnd() + char;
            }
        }
    }
    return splitText.join('\n');
}

/** markdownUnderscoreExt, showdown-underscore.js */
function markdownUnderscoreExt(): showdown.ShowdownExtension[] {
    return [
        {
            type: 'output',
            regex: new RegExp(
                '(<code(?:\\s+[^>]*)?>[\\s\\S]*?<\\/code>|<style(?:\\s+[^>]*)?>[\\s\\S]*?<\\/style>)|\\b(?<!_)_(?!_)(.*?)(?<!_)_(?!_)\\b',
                'gi',
            ),
            replace: function (match: string, tagContent: string | undefined, italicContent: string | undefined) {
                if (tagContent) return match;
                if (italicContent) return '<em>' + italicContent + '</em>';
                return match;
            },
        } as showdown.ShowdownExtension,
    ];
}

/**
 * markdownExclusionExt, showdown-exclusion.js. SillyTavern's `Non-markdown strings` setting
 * is empty by default, and then the extension does nothing. SillyTavern runs macros on the
 * setting first; the app passes the strings already resolved.
 */
function markdownExclusionExt(escapeStrings: string): showdown.ShowdownExtension[] {
    if (!escapeStrings) return [];
    return [
        {
            type: 'lang',
            filter: (text: string) => {
                const escapedExclusions = escapeStrings
                    .split(',')
                    .filter((element) => element.length > 0)
                    .map(
                        (element) =>
                            `(${element
                                .split('')
                                .map((char) => `\\${char}`)
                                .join('')})`,
                    );
                if (escapedExclusions.length === 0) return text;
                const replaceRegex = new RegExp(`^(${escapedExclusions.join('|')})\n`, 'gm');
                return text.replace(replaceRegex, (match) => match.replace(replaceRegex, `\u0000${match} \n`));
            },
        },
    ];
}

/** reloadMarkdownProcessor, script.js:522 */
export function createMarkdownConverter(markdownEscapeStrings = ''): showdown.Converter {
    const converter = new showdown.Converter({
        emoji: true,
        literalMidWordUnderscores: true,
        parseImgDimensions: true,
        tables: true,
        underline: true,
        simpleLineBreaks: true,
        strikethrough: true,
        disableForced4SpacesIndentedSublists: true,
        extensions: [markdownUnderscoreExt()],
    });
    converter.addExtension(markdownExclusionExt(markdownEscapeStrings), 'exclusion');
    return converter;
}

/**
 * Wraps quoted text in <q>, script.js:1903-1930. `<style>` blocks and code spans are matched
 * first and returned unchanged.
 */
export function wrapQuotes(mes: string): string {
    return mes.replace(
        /<style>[\s\S]*?<\/style>|```[\s\S]*?```|~~~[\s\S]*?~~~|``[\s\S]*?``|`[\s\S]*?`|(".*?")|(“.*?”)|(«.*?»)|(「.*?」)|(『.*?』)|(＂.*?＂)/gim,
        function (match, p1?: string, p2?: string, p3?: string, p4?: string, p5?: string, p6?: string) {
            if (p1) return `<q>"${p1.slice(1, -1)}"</q>`;
            if (p2) return `<q>“${p2.slice(1, -1)}”</q>`;
            if (p3) return `<q>«${p3.slice(1, -1)}»</q>`;
            if (p4) return `<q>「${p4.slice(1, -1)}」</q>`;
            if (p5) return `<q>『${p5.slice(1, -1)}』</q>`;
            if (p6) return `<q>＂${p6.slice(1, -1)}＂</q>`;
            return match;
        },
    );
}
