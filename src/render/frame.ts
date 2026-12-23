// The preview frame's document: SillyTavern's CSS, the theme, and one message in the
// markup SillyTavern uses, so selectors written by preset and theme authors match.
// The message markup follows #message_template in SillyTavern public/index.html:7501-7581
// at commit b48ed9ad108d8c54d52da7fdb8b84cd16d2d38b7 (1.20.1, staging), with the attributes
// that updateMessageElement sets (public/script.js:2774-2786). AGPL-3.0.
// The message buttons are left out: they are hidden until hover and do nothing here.

import { escapeHtml } from './format.ts';
import type { AppliedTheme } from './theme.ts';

export type WidthPreset = 'desktop' | 'narrow';

export interface WidthPresetInfo {
    label: string;
    /** Width of the window the frame stands in for. Media queries and vw units use it. */
    viewport: number;
}

export const WIDTH_PRESETS: Record<WidthPreset, WidthPresetInfo> = {
    // A 1920 px window, the common desktop size. #sheld takes chat_width percent of it.
    desktop: { label: 'Desktop', viewport: 1920 },
    // Presets have rules for 480 px. Under 1000 px, #sheld is 100dvw (mobile-styles.css:306-312).
    narrow: { label: 'Narrow', viewport: 480 },
};

/** SillyTavern's mobile layout starts at this window width (mobile-styles.css:2). */
const MOBILE_BREAKPOINT = 1000;

/** The visible width of the chat, #sheld, in pixels. */
export function chatWidthPx(preset: WidthPreset, chatWidthPercent: number): number {
    const { viewport } = WIDTH_PRESETS[preset];
    return viewport <= MOBILE_BREAKPOINT ? viewport : Math.round((viewport * chatWidthPercent) / 100);
}

export interface FrameMessage {
    /** Index in the chat, `mesid`. */
    index: number;
    name: string;
    isUser: boolean;
    isSystem: boolean;
    swipeId: number;
    swipeCount: number;
    /** `extra.type`, e.g. 'narrator'. */
    type?: string;
    isLast: boolean;
    /** HTML for .mes_text. */
    html: string;
    /** HTML for .mes_reasoning. Leave out when the message has no reasoning. */
    reasoningHtml?: string;
    /** `extra.reasoning_duration` in ms, for the reasoning header. */
    reasoningDurationMs?: number | null;
}

/**
 * The reasoning header text, from #updateReasoningTimeUI (public/scripts/reasoning.js:641-661):
 * moment's English `humanize({ s: 50, ss: 3 })` of the duration, or `Thought for some time`.
 */
export function reasoningTitle(durationMs: number | null | undefined): { text: string; seconds: string } {
    if (!durationMs) return { text: 'Thought for some time', seconds: '' };
    const seconds = Math.round(durationMs / 1000);
    const minutes = Math.round(durationMs / 60_000);
    const hours = Math.round(durationMs / 3_600_000);
    const days = Math.round(durationMs / 86_400_000);
    // moment's relativeTime thresholds: ss 3, s 50 (as passed), m 45, h 22, d 26.
    const text =
        seconds <= 3
            ? 'a few seconds'
            : seconds < 50
              ? `${seconds} seconds`
              : minutes <= 1
                ? 'a minute'
                : minutes < 45
                  ? `${minutes} minutes`
                  : hours <= 1
                    ? 'an hour'
                    : hours < 22
                      ? `${hours} hours`
                      : days <= 1
                        ? 'a day'
                        : `${days} days`;
    return { text: `Thought for ${text}`, seconds: String(durationMs / 1000) };
}

/** The frame's document shell. Stylesheets go in order: SillyTavern, fonts, frame overrides. */
export function buildFrameDocument({ stylesheets, baseHref }: { stylesheets: string[]; baseHref: string }): string {
    const styles = stylesheets.map((css, i) => `<style data-sheet="${i}">${css.replace(/<\/style/gi, '<\\/style')}</style>`);
    return [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        `<base href="${escapeHtml(baseHref)}">`,
        ...styles,
        // applyCustomCSS, power-user.js:1162. Added last, as SillyTavern appends it to <head>.
        '<style type="text/css" id="custom-style"></style>',
        '</head>',
        '<body>',
        '<div id="sheld"><div id="chat"></div></div>',
        '</body>',
        '</html>',
    ].join('\n');
}

/** Applies a theme to a frame document, as SillyTavern applies it to its own page. */
export function applyThemeToDocument(doc: Document, theme: AppliedTheme): void {
    const vars = Object.entries(theme.rootStyle)
        .map(([name, value]) => `${name}: ${value};`)
        .join(' ');
    // SillyTavern sets these on documentElement.style, which beats any :root rule.
    doc.documentElement.setAttribute('style', vars);
    doc.body.className = theme.bodyClasses.join(' ');
    const custom = doc.getElementById('custom-style');
    if (custom) custom.innerHTML = theme.customCss;
}

/** A plain grey circle in place of the character's avatar, which the app doesn't have. */
const AVATAR_PLACEHOLDER =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Crect width='1' height='1' fill='%23555'/%3E%3C/svg%3E";

function messageMarkup(message: FrameMessage): string {
    const attr = (value: string | number | boolean) => escapeHtml(String(value));
    // SillyTavern shows swipe controls only on the last character message.
    const lastSwipe = message.isLast && !message.isUser && message.swipeId === message.swipeCount - 1;
    const classes = ['mes', message.isLast ? 'last_mes' : '', message.reasoningHtml ? 'reasoning' : '', lastSwipe ? 'last_swipe' : '']
        .filter(Boolean)
        .join(' ');
    const title = reasoningTitle(message.reasoningDurationMs);
    const duration = title.seconds ? ` data-duration="${attr(title.seconds)}"` : '';
    // Collapsed: power_user.reasoning.auto_expand is off by default (reasoning.js:102, :388).
    const reasoning = message.reasoningHtml
        ? `<details class="mes_reasoning_details" data-state="done" data-type="model" data-has-content="true"${duration}>
<summary class="mes_reasoning_summary flex-container"><div class="mes_reasoning_header_block flex-container"><div class="mes_reasoning_header flex-container"><span class="mes_reasoning_header_title"${title.seconds ? ` title="${attr(title.seconds)} seconds"` : ''}${duration}>${escapeHtml(title.text)}</span><div class="mes_reasoning_arrow fa-solid fa-chevron-up"></div></div></div></summary>
<div class="mes_reasoning"></div>
</details>`
        : `<details class="mes_reasoning_details"><summary class="mes_reasoning_summary flex-container"></summary><div class="mes_reasoning"></div></details>`;
    const swipes = !message.isUser && message.swipeCount > 1 ? `${message.swipeId + 1}/${message.swipeCount}` : '';
    return `<div class="${classes}" mesid="${attr(message.index)}" swipeid="${attr(message.swipeId)}" ch_name="${attr(message.name)}" is_user="${attr(message.isUser)}" is_system="${attr(message.isSystem)}" bookmark_link="" force_avatar="false" timestamp="" type="${attr(message.type ?? '')}"${message.reasoningHtml ? ' data-reasoning-state="done"' : ''}>
<div class="for_checkbox"></div><input type="checkbox" class="del_checkbox">
<div class="mesAvatarWrapper"><div class="avatar"><img src="${AVATAR_PLACEHOLDER}" alt=""></div><div class="mesIDDisplay">#${attr(message.index)}</div><div class="mes_timer"></div><div class="tokenCounterDisplay"></div></div>
<div class="swipe_left fa-solid fa-chevron-left"></div>
<div class="mes_block">
<div class="ch_name flex-container justifySpaceBetween"><div class="flex-container flex1 alignitemscenter"><div class="flex-container alignItemsBaseline"><span class="name_text">${escapeHtml(message.name)}</span><i class="mes_ghost fa-solid fa-ghost"></i><small class="timestamp"></small></div></div></div>
${reasoning}
<div class="mes_text"></div>
<div class="mes_swipe_tool_calls"></div>
<div class="mes_media_wrapper"></div>
<div class="mes_file_wrapper"></div>
<div class="mes_bias"></div>
</div>
<div class="flex-container swipeRightBlock flexFlowColumn flexNoGap"><div class="swipe_right fa-solid fa-chevron-right"></div><div class="swipes-counter">${swipes}</div></div>
</div>`;
}

/** Puts one message into the frame document's #chat. Returns its .mes_text element. */
export function renderMessage(doc: Document, message: FrameMessage): HTMLElement {
    const chat = doc.getElementById('chat')!;
    chat.innerHTML = messageMarkup(message);
    const mesText = chat.querySelector<HTMLElement>('.mes_text')!;
    mesText.innerHTML = message.html;
    const reasoning = chat.querySelector<HTMLElement>('.mes_reasoning');
    if (reasoning && message.reasoningHtml) reasoning.innerHTML = message.reasoningHtml;
    return mesText;
}
