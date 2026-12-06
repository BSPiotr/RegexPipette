// Selector checks for `<style>` blocks in replace strings.
//
// SillyTavern puts `.mes_text ` in front of every selector and `custom-` in front of every
// class (decodeStyleTags, chats.js:641-717; see docs/st-reference.md, section 9). A selector
// that names the page around the message, such as `:root`, `body`, `#chat`, or `.mes`, can't
// match after that: those elements are outside `.mes_text`, and their classes have no
// `custom-` prefix.

/** Classes on SillyTavern's message element and its parts outside `.mes_text` (public/index.html:7454-7533, script.js:1504-1522). */
export const ST_CLASSES = new Set([
    'mes',
    'last_mes',
    'last_swipe',
    'mes_block',
    'mes_text',
    'mesAvatarWrapper',
    'avatar',
    'name_text',
    'ch_name',
    'timestamp',
    'mesIDDisplay',
    'mes_timer',
    'tokenCounterDisplay',
    'mes_buttons',
    'mes_button',
    'extraMesButtons',
    'mes_edit_buttons',
    'swipe_left',
    'swipe_right',
    'swipeRightBlock',
    'swipes-counter',
    'mes_reasoning',
    'mes_reasoning_details',
    'mes_reasoning_header',
    'mes_reasoning_summary',
    'mes_bias',
    'mes_media_wrapper',
    'mes_file_wrapper',
    // Theme classes on <body> (power-user.js:1105-1165).
    'bubblechat',
    'documentstyle',
    'flatchat',
]);

/** Page elements around the chat (public/index.html). */
const ST_IDS = new Set([
    'chat',
    'sheld',
    'form_sheld',
    'send_form',
    'send_textarea',
    'send_but',
    'top-bar',
    'top-settings-holder',
    'bg1',
    'bg_custom',
    'leftSendForm',
    'rightSendForm',
    'nonQRFormItems',
    'movingDivs',
    'character_popup',
    'right-nav-panel',
    'left-nav-panel',
    'expression-wrapper',
    'expression-image',
]);

/** The selector with strings and attribute brackets blanked, so names inside them don't count. */
function blankStrings(selector: string): string {
    return selector.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\]]*\]/g, (m) => ' '.repeat(m.length));
}

/**
 * The first name in a selector that SillyTavern's rewriting makes unreachable, as written
 * (`:root`, `body`, `#chat`, `.mes`), or null.
 */
export function unreachableName(selector: string, ownClasses: ReadonlySet<string> = new Set()): string | null {
    const text = blankStrings(selector);
    const found: { at: number; name: string }[] = [];
    for (const m of text.matchAll(/:root\b/gi)) found.push({ at: m.index, name: ':root' });
    for (const m of text.matchAll(/(^|[\s>+~(,])(html|body|head)(?=$|[\s>+~.#:[),])/gi)) found.push({ at: m.index + m[1]!.length, name: m[2]!.toLowerCase() });
    for (const m of text.matchAll(/#([\w-]+)/g)) if (ST_IDS.has(m[1]!)) found.push({ at: m.index, name: m[0] });
    // A class the script puts on its own elements still matches: SillyTavern prefixes `custom-`
    // onto both the selector and the class attribute (chats.js:679-684, :2021).
    for (const m of text.matchAll(/\.([\w-]+)/g)) if (ST_CLASSES.has(m[1]!) && !ownClasses.has(m[1]!)) found.push({ at: m.index, name: m[0] });
    found.sort((a, b) => a.at - b.at);
    return found[0]?.name ?? null;
}

export type Specificity = [number, number, number];

const LEGACY_PSEUDO_ELEMENTS = new Set(['before', 'after', 'first-line', 'first-letter']);

/** Specificity of one complex selector (no top-level commas), as Selectors Level 4 counts it. */
export function specificity(selector: string): Specificity {
    // Blank strings and attribute contents, but keep the brackets: each `[...]` counts as a class.
    const text = selector
        .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, (m) => ' '.repeat(m.length))
        .replace(/\[[^\]]*\]/g, (m) => `[${' '.repeat(m.length - 2)}]`);
    const total: Specificity = [0, 0, 0];
    const add = (s: Specificity) => {
        total[0] += s[0];
        total[1] += s[1];
        total[2] += s[2];
    };
    let i = 0;
    while (i < text.length) {
        const c = text[i]!;
        if (c === '#') {
            const m = /^#[\w-]+/.exec(text.slice(i));
            total[0]++;
            i += m ? m[0].length : 1;
        } else if (c === '.') {
            const m = /^\.[\w-]+/.exec(text.slice(i));
            total[1]++;
            i += m ? m[0].length : 1;
        } else if (c === '[') {
            total[1]++;
            i = text.indexOf(']', i) + 1 || text.length;
        } else if (c === ':') {
            const m = /^(::?)([\w-]+)(\()?/.exec(text.slice(i));
            if (!m) {
                i++;
                continue;
            }
            const name = m[2]!.toLowerCase();
            i += m[0].length;
            let args = '';
            if (m[3]) {
                let depth = 1;
                const start = i;
                while (i < text.length && depth > 0) {
                    if (text[i] === '(') depth++;
                    else if (text[i] === ')') depth--;
                    i++;
                }
                args = text.slice(start, i - 1);
            }
            if (m[1] === '::' || LEGACY_PSEUDO_ELEMENTS.has(name)) total[2]++;
            else if (name === 'where') continue;
            else if (['is', 'not', 'has', 'matches', 'any'].includes(name)) {
                const parts = args.split(',').map((p) => specificity(p.trim()));
                add(parts.reduce((best, s) => (compareSpecificity(s, best) > 0 ? s : best), [0, 0, 0] as Specificity));
            } else total[1]++;
        } else if (/[a-zA-Z_-]/.test(c)) {
            const m = /^[\w-]+/.exec(text.slice(i))!;
            total[2]++;
            i += m[0].length;
        } else i++;
    }
    return total;
}

export function compareSpecificity(a: Specificity, b: Specificity): number {
    return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
