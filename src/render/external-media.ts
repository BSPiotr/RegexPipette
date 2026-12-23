// Ported from SillyTavern public/scripts/chats.js:597-672 (isExternalUrl, unescapeCss,
// getCssStrings, hasExternalCssReference)
// at commit b48ed9ad108d8c54d52da7fdb8b84cd16d2d38b7 (1.20.1, staging). AGPL-3.0.
// SillyTavern resolves URLs against window.location. Here the base URL is passed in, so the
// check runs the same way in the app, in a jsdom test, and in the preview frame.

/** isExternalUrl, chats.js:597 */
export function isExternalUrl(url: unknown, baseUrl: string): boolean {
    const value = String(url ?? '').trim();
    if (!value) return false;
    try {
        const base = new URL(baseUrl);
        const resolved = new URL(value, base);
        const networkProtocols = ['http:', 'https:', 'ws:', 'wss:', 'ftp:'];
        return networkProtocols.includes(resolved.protocol) && resolved.origin !== base.origin;
    } catch {
        return true;
    }
}

/** unescapeCss, chats.js:619 */
function unescapeCss(text: string, mapEscaped: (char: string) => string = (char) => char): string {
    return text.replace(/\\(?:([0-9a-f]{1,6})[ \t\n]?|([\s\S]))/gi, (_, hex: string | undefined, char: string) => {
        if (!hex) return char === '\n' ? '' : mapEscaped(char);
        const codePoint = parseInt(hex, 16);
        return mapEscaped(codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : '�');
    });
}

/** getCssStrings, chats.js:633 */
function getCssStrings(text: string): string[] {
    const strings: string[] = [];
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '\\') {
            i++;
        } else if (char === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end === -1 ? text.length : end + 1;
        } else if (char === '"' || char === "'") {
            let end = i + 1;
            while (end < text.length && text[end] !== char && text[end] !== '\n') {
                end += text[end] === '\\' ? 2 : 1;
            }
            strings.push(text.slice(i + 1, end));
            i = end;
        }
    }
    return strings;
}

/** hasExternalCssReference, chats.js:660 */
export function hasExternalCssReference(value: unknown, baseUrl: string): boolean {
    const text = String(value ?? '').replace(/\r\n?|\f/g, '\n');
    const leadingNoise = /^(?:\s|\/\*[\s\S]*?\*\/)*/;
    const escapedParenthesis = '';
    for (const match of unescapeCss(text, (char) => (char === ')' ? escapedParenthesis : char)).matchAll(
        /url\(([^)]*)/gi,
    )) {
        const reference = match[1]!.replaceAll(escapedParenthesis, ')').replace(leadingNoise, '').replace(/^["']/, '');
        if (isExternalUrl(reference, baseUrl)) return true;
    }
    return getCssStrings(text).some((string) => isExternalUrl(unescapeCss(string), baseUrl));
}
