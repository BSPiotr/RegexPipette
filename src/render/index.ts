// Display rendering: the steps SillyTavern runs on a message after the regex scripts.
// Needs a DOM for DOMPurify, so it lives outside src/core. The app passes its window,
// and tests pass a jsdom window.

export { createSanitizer, MESSAGE_SANITIZE_CONFIG, type Sanitizer, type SanitizerSettings } from './purify.ts';
export {
    createFormatter,
    DEFAULT_DISPLAY_SETTINGS,
    escapeHtml,
    isSystemForDisplay,
    SYSTEM_USER_NAME,
    type DisplaySettings,
    type FormatMessageInfo,
    type Formatter,
} from './format.ts';
export { markSources, parseSourceValue, sourceValue, SOURCE_ATTRIBUTE, type MarkedText, type ParsedSource } from './inspect.ts';
export { createMarkdownConverter, fixMarkdown, wrapQuotes } from './markdown.ts';
export { decodeStyleTags, encodeStyleTags, sanitizeSelector } from './style-tags.ts';
export { hasExternalCssReference, isExternalUrl } from './external-media.ts';
export { addCopyToCodeBlocks, loadHighlighter } from './code-blocks.ts';
export { applyTheme, DARK_LITE, parseThemeFile, type AppliedTheme, type StTheme } from './theme.ts';
export {
    applyThemeToDocument,
    buildFrameDocument,
    chatWidthPx,
    reasoningTitle,
    renderMessage,
    WIDTH_PRESETS,
    type FrameMessage,
    type WidthPreset,
} from './frame.ts';

/**
 * SillyTavern's default for external media: `forbid_external_media: true`
 * (public/scripts/power-user.js:337), so external images and CSS URLs are blocked.
 */
export const DEFAULT_ALLOW_EXTERNAL_MEDIA = false;

/** The origin SillyTavern runs on by default. Relative URLs resolve against it. */
export const DEFAULT_BASE_URL = 'http://127.0.0.1:8000/';
