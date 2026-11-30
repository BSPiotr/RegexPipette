// CSS values for knobs: colors, lengths, numbers, and keyword sets.

export interface Rgba {
    /** 0-255 */
    r: number;
    g: number;
    b: number;
    /** 0-1 */
    a: number;
}

// CSS Color Module Level 4 named colors.
const NAMED_LIST =
    'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';

export const NAMED_COLORS: ReadonlyMap<string, string> = new Map(NAMED_LIST.split(',').map((pair) => pair.split(':') as [string, string]));

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

function hexToRgba(hex: string): Rgba | null {
    let h = hex.replace(/^#/, '');
    if (!/^[0-9a-f]+$/i.test(h) || ![3, 4, 6, 8].includes(h.length)) return null;
    if (h.length <= 4) h = [...h].map((c) => c + c).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1 };
}

function channel(part: string, scale: number): number | null {
    const m = /^(-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)(%?)$/i.exec(part.trim());
    if (!m) return null;
    const n = Number(m[1]);
    return m[2] ? (n / 100) * scale : n;
}

function hue(part: string): number | null {
    const m = /^(-?(?:\d+\.?\d*|\.\d+))(deg|turn|rad|grad)?$/i.exec(part.trim());
    if (!m) return null;
    const n = Number(m[1]);
    const unit = (m[2] ?? 'deg').toLowerCase();
    const deg = unit === 'turn' ? n * 360 : unit === 'rad' ? (n * 180) / Math.PI : unit === 'grad' ? n * 0.9 : n;
    return ((deg % 360) + 360) % 360;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    const k = (n: number) => (n + h / 30) % 12;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return [f(0) * 255, f(8) * 255, f(4) * 255];
}

export function rgbToHsl({ r, g, b }: Rgba): [number, number, number] {
    const [R, G, B] = [r / 255, g / 255, b / 255];
    const max = Math.max(R, G, B);
    const min = Math.min(R, G, B);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l * 100];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === R ? (G - B) / d + (G < B ? 6 : 0) : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
    return [h * 60, s * 100, l * 100];
}

/** Parses a color value, or returns null. `currentColor` and `inherit` are not colors here. */
export function parseColor(text: string): Rgba | null {
    const t = text.trim().toLowerCase();
    if (t.startsWith('#')) return hexToRgba(t);
    if (t === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    const named = NAMED_COLORS.get(t);
    if (named) return hexToRgba(named);
    const fn = /^(rgba?|hsla?)\(([^()]*)\)$/.exec(t);
    if (!fn) return null;
    const body = fn[2]!.trim();
    let parts: string[];
    let alphaPart: string | undefined;
    if (body.includes(',')) {
        parts = body.split(',').map((p) => p.trim());
        if (parts.length === 4) alphaPart = parts.pop();
    } else {
        const [main, alpha] = body.split('/');
        parts = main!.trim().split(/\s+/);
        alphaPart = alpha?.trim();
    }
    if (parts.length !== 3) return null;
    const a = alphaPart === undefined ? 1 : channel(alphaPart, 1);
    if (a === null) return null;
    if (fn[1]!.startsWith('rgb')) {
        const [r, g, b] = parts.map((p) => channel(p, 255));
        if (r == null || g == null || b == null) return null;
        return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
    }
    const h = hue(parts[0]!);
    const s = channel(parts[1]!, 1);
    const l = channel(parts[2]!, 1);
    if (h === null || s === null || l === null) return null;
    // hsl() saturation and lightness are percentages. Plain numbers count as percentages too.
    const pct = (x: number, raw: string) => (raw.trim().endsWith('%') ? x : x / 100);
    const [r, g, b] = hslToRgb(h, clamp(pct(s, parts[1]!), 0, 1), clamp(pct(l, parts[2]!), 0, 1));
    return { r, g, b, a: clamp(a, 0, 1) };
}

/** Colors with the same channels and alpha share a key, whatever their format or case. */
export function colorKey(c: Rgba): string {
    return `${Math.round(c.r)},${Math.round(c.g)},${Math.round(c.b)},${Math.round(c.a * 1000) / 1000}`;
}

const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
const round = (n: number, digits = 3) => String(Math.round(n * 10 ** digits) / 10 ** digits);

export function toHex(c: Rgba, withAlpha = c.a < 1): string {
    return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${withAlpha ? hex2(c.a * 255) : ''}`;
}

/** Writes a color in the format of `like`, the value it replaces: hex, rgb(), or hsl(). */
export function formatColor(c: Rgba, like: string): string {
    const t = like.trim();
    const lower = t.toLowerCase();
    const upper = t.startsWith('#') && t === t.toUpperCase() && /[A-F]/.test(t);
    if (lower.startsWith('rgb') || lower.startsWith('hsl')) {
        const modern = !t.includes(',');
        const isHsl = lower.startsWith('hsl');
        const alpha = c.a < 1 || /^(rgba|hsla)/.test(lower) || (modern && t.includes('/'));
        let parts: string[];
        if (isHsl) {
            const [h, s, l] = rgbToHsl(c);
            parts = [round(h, 1), `${round(s, 1)}%`, `${round(l, 1)}%`];
        } else {
            parts = [c.r, c.g, c.b].map((n) => String(Math.round(n)));
        }
        const name = isHsl ? 'hsl' : 'rgb';
        if (modern) return `${name}(${parts.join(' ')}${alpha ? ` / ${round(c.a)}` : ''})`;
        return alpha ? `${name}a(${parts.join(', ')}, ${round(c.a)})` : `${name}(${parts.join(', ')})`;
    }
    const hex = toHex(c, c.a < 1 || (t.startsWith('#') && (t.length === 5 || t.length === 9)));
    return upper ? hex.toUpperCase() : hex;
}

export const LENGTH_UNITS = ['px', 'em', 'rem', '%', 'vw', 'vh'] as const;
export type LengthUnit = (typeof LENGTH_UNITS)[number];

export type ValueToken =
    | { kind: 'color'; start: number; end: number; text: string; color: Rgba }
    | { kind: 'length'; start: number; end: number; text: string; value: number; unit: LengthUnit }
    | { kind: 'number'; start: number; end: number; text: string; value: number };

// Strings, url(), color functions, hex colors, identifiers, numbers with a unit or none.
const TOKEN =
    /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\burl\([^)]*\)|\b(?:rgba?|hsla?)\([^()]*\)|#[0-9a-fA-F]+\b|-?-?[a-zA-Z_][\w-]*|(-?(?:\d+\.?\d*|\.\d+))([a-zA-Z%]*)/g;

/** The colors, lengths, and numbers in a value, with their positions. Strings and url() are skipped. */
export function tokenizeValue(value: string): ValueToken[] {
    const out: ValueToken[] = [];
    for (const m of value.matchAll(TOKEN)) {
        const text = m[0];
        const start = m.index;
        const end = start + text.length;
        if (m[1] !== undefined) {
            // A number glued to a word, such as `h1` or `2n`, isn't a value.
            const before = value[start - 1];
            if (before && /[\w.#-]/.test(before)) continue;
            const unit = m[2]!.toLowerCase();
            const n = Number(m[1]);
            if (!unit) out.push({ kind: 'number', start, end, text, value: n });
            else if ((LENGTH_UNITS as readonly string[]).includes(unit)) out.push({ kind: 'length', start, end, text, value: n, unit: unit as LengthUnit });
            continue;
        }
        if (text.startsWith('"') || text.startsWith("'") || /^url\(/i.test(text)) continue;
        if (text.startsWith('-')) continue;
        const color = parseColor(text);
        if (color && (text.startsWith('#') || text.includes('(') || NAMED_COLORS.has(text.toLowerCase()) || text.toLowerCase() === 'transparent')) {
            out.push({ kind: 'color', start, end, text, color });
        }
    }
    return out;
}

/** Keyword sets that get a dropdown. */
export const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
    display: ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'none', 'contents', 'table', 'list-item'],
    'text-align': ['left', 'right', 'center', 'justify', 'start', 'end'],
    'font-style': ['normal', 'italic', 'oblique'],
    'font-weight': ['normal', 'bold', 'bolder', 'lighter'],
    'border-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'],
    'border-top-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'],
    'border-bottom-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'],
    'border-left-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'],
    'border-right-style': ['none', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'inset', 'outset', 'hidden'],
    position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
    overflow: ['visible', 'hidden', 'scroll', 'auto', 'clip'],
    'overflow-x': ['visible', 'hidden', 'scroll', 'auto', 'clip'],
    'overflow-y': ['visible', 'hidden', 'scroll', 'auto', 'clip'],
    visibility: ['visible', 'hidden', 'collapse'],
    'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'],
    'text-decoration': ['none', 'underline', 'overline', 'line-through'],
    'text-decoration-line': ['none', 'underline', 'overline', 'line-through'],
    'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap', 'pre-line', 'break-spaces'],
    'flex-direction': ['row', 'row-reverse', 'column', 'column-reverse'],
    'flex-wrap': ['nowrap', 'wrap', 'wrap-reverse'],
    'justify-content': ['flex-start', 'flex-end', 'center', 'space-between', 'space-around', 'space-evenly', 'start', 'end', 'stretch'],
    'align-items': ['stretch', 'flex-start', 'flex-end', 'center', 'baseline', 'start', 'end'],
    'align-self': ['auto', 'stretch', 'flex-start', 'flex-end', 'center', 'baseline'],
    'box-sizing': ['content-box', 'border-box'],
    float: ['none', 'left', 'right'],
    clear: ['none', 'left', 'right', 'both'],
    'vertical-align': ['baseline', 'top', 'middle', 'bottom', 'text-top', 'text-bottom', 'sub', 'super'],
    'word-break': ['normal', 'break-all', 'keep-all', 'break-word'],
    cursor: ['auto', 'default', 'pointer', 'text', 'move', 'not-allowed', 'help', 'wait', 'crosshair', 'grab'],
    'list-style-type': ['none', 'disc', 'circle', 'square', 'decimal'],
    'font-variant': ['normal', 'small-caps'],
    'pointer-events': ['auto', 'none'],
    'user-select': ['auto', 'none', 'text', 'all'],
    'mix-blend-mode': ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference'],
    'object-fit': ['fill', 'contain', 'cover', 'none', 'scale-down'],
};

/** Slider limits and step for a number or length knob. */
export function sliderRange(property: string, value: number, unit: string | null): { min: number; max: number; step: number } {
    const p = property.toLowerCase();
    if (!unit) {
        if (p === 'opacity' || p.endsWith('-opacity')) return { min: 0, max: 1, step: 0.01 };
        if (p === 'font-weight') return { min: 100, max: 900, step: 100 };
        if (p === 'line-height') return { min: 0, max: Math.max(3, value * 2), step: 0.05 };
        if (p === 'z-index' || p === 'order') return { min: Math.min(0, value * 2), max: Math.max(10, value * 2), step: 1 };
        const integer = Number.isInteger(value);
        return { min: Math.min(0, value * 2), max: Math.max(integer ? 10 : 1, Math.abs(value) * 2), step: integer ? 1 : 0.01 };
    }
    if (unit === '%' || unit === 'vw' || unit === 'vh') return { min: Math.min(0, value * 2), max: Math.max(100, Math.abs(value) * 2), step: 1 };
    if (unit === 'em' || unit === 'rem') return { min: Math.min(0, value * 2), max: Math.max(4, Math.abs(value) * 2), step: 0.05 };
    return { min: Math.min(0, value * 2), max: Math.max(100, Math.abs(value) * 2), step: 1 };
}

/** A number written short, as CSS authors write it: `0.5` stays `0.5`, `.5` stays `.5`. */
export function formatNumber(n: number, like: string): string {
    const text = String(Math.round(n * 1000) / 1000);
    return /^-?\./.test(like) ? text.replace(/^(-?)0\./, '$1.') : text;
}
