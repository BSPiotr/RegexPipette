// The browser side of `npm run gpu-watch`: a SillyTavern tab reached through the Chrome DevTools
// Protocol. It lists the tab's animations, pauses and resumes them, adds and removes CSS, and
// records layers, traces and computed styles. It never clicks, types or changes settings, and
// `cleanup()` undoes every pause and every added style sheet.

import type { Browser, CDPSession, Page } from '@playwright/test';
import { ST_CLASSES } from '../../src/core/css/selectors.ts';
import { traceEvents, traceSpan, type TraceEvent } from './gpu.ts';

/** CDP's `Animation.Animation`, the fields this tool reads. */
interface CdpAnimation {
    id: string;
    name: string;
    playState: string;
    type: string;
    source?: { backendNodeId?: number; duration?: number; iterations?: number; keyframesRule?: { name?: string } };
}

export interface Tab {
    page: Page;
    title: string;
    url: string;
}

/** Every tab in the browser that has SillyTavern's `#chat`. */
export async function findTabs(browser: Browser): Promise<Tab[]> {
    const tabs: Tab[] = [];
    for (const context of browser.contexts()) {
        for (const page of context.pages()) {
            const url = page.url();
            if (!/^(https?|file):/.test(url)) continue;
            try {
                if (await page.evaluate(() => !!document.getElementById('chat')))
                    tabs.push({ page, title: await page.title(), url });
            } catch {
                // A tab that is closing or navigating.
            }
        }
    }
    return tabs;
}

/** The process id of the browser's GPU process, from `SystemInfo.getProcessInfo`. */
export async function gpuProcessId(browser: Browser): Promise<number | null> {
    const session = await browser.newBrowserCDPSession();
    try {
        const { processInfo } = (await session.send('SystemInfo.getProcessInfo')) as {
            processInfo: { type: string; id: number }[];
        };
        return processInfo.find((p) => p.type === 'GPU')?.id ?? null;
    } catch {
        return null;
    } finally {
        await session.detach().catch(() => {});
    }
}

export interface Compositor {
    /** True when Chromium runs it on the compositor, false when the main thread drives it, null when unknown. */
    onCompositor: boolean | null;
    /** Chromium's `compositeFailed` bit field, as the trace's `Animation` event gives it. */
    failed: number | null;
    /** The properties that kept it off the compositor. */
    unsupported: string[];
}

export interface InventoryItem {
    /** The CDP animation id. Stable for the life of the animation in this connection. */
    id: string;
    name: string;
    type: string;
    duration: number;
    iterations: number | 'infinite';
    endless: boolean;
    playState: string;
    properties: string[];
    selector: string;
    pseudo: string | null;
    /** `mesid` of the message the element is in, or null outside messages. */
    mesid: number | null;
    /** Whether that message has `last_mes`. Null outside messages. */
    lastMessage: boolean | null;
    width: number;
    height: number;
    /** Rendered and inside the visible part of `#chat`. */
    visibleInChat: boolean;
    /** Not hidden by `display: none`, `content-visibility`, or a closed `<details>`. */
    rendered: boolean;
    /** A rule that stops animations and matches this element as written, but not after SillyTavern's rewriting. */
    gate: string | null;
    compositor: Compositor;
    backendNodeId: number | null;
}

/** A style rule that stops animations in a message, and what it matches. */
export interface GateRule {
    /** The selector as it is in the page, after SillyTavern's rewriting. */
    selector: string;
    /** The selector as the preset author wrote it. */
    written: string;
    /** Elements the rule matches in the page. */
    matches: number;
    /** Elements it would match as written. */
    matchesAsWritten: number;
}

export interface Inventory {
    items: InventoryItem[];
    /** Animations `document.getAnimations()` sees in the tab and its frames. */
    domCount: number;
    gates: GateRule[];
    /** Running endless animations in messages that aren't the last one. */
    endlessInOlder: number;
}

export interface LayerInfo {
    layerId: string;
    /** The element the layer belongs to. */
    owner: string;
    /** Whether the animated element has a layer of its own. */
    own: boolean;
    width: number;
    height: number;
    compositingReasons: string[];
    /** Times the layer painted during the measurement. */
    paints: number;
}

export interface TraceSummary {
    seconds: number;
    frames: number;
    /** ms per second */
    paint: number;
    raster: number;
    gpu: number;
    /** Repainted area per drawn frame, in CSS pixels. */
    paintAreaPerFrame: number;
    painted: { node: string; layerId: number | null; area: number; count: number }[];
    invalidations: { event: string; reason: string; node: string; count: number }[];
}

export interface Ancestor {
    label: string;
    values: Record<string, string>;
}

export const LAYER_PROPERTIES = [
    'transform',
    'will-change',
    'filter',
    'backdrop-filter',
    'mix-blend-mode',
    'opacity',
    'position',
    'overflow',
    'contain',
    'isolation',
    'clip-path',
    'mask',
    'box-shadow',
    'z-index',
] as const;

/** Each property's initial computed value; anything else counts as set. */
export const LAYER_DEFAULTS: Record<string, string[]> = {
    transform: ['none'],
    'will-change': ['auto'],
    filter: ['none'],
    'backdrop-filter': ['none'],
    'mix-blend-mode': ['normal'],
    opacity: ['1'],
    position: ['static'],
    overflow: ['visible', 'visible visible'],
    contain: ['none'],
    isolation: ['auto'],
    'clip-path': ['none'],
    mask: ['none', ''],
    'box-shadow': ['none'],
    'z-index': ['auto'],
};

export interface PageState {
    window: { width: number; height: number };
    devicePixelRatio: number;
    chat: { scrollTop: number; scrollHeight: number; clientHeight: number; width: number } | null;
    sheldWidth: number | null;
    chatWidthSetting: number | null;
    theme: string | null;
    blurStrength: number | string | null;
    reducedMotion: { setting: boolean | null; system: boolean; bodyClass: boolean };
    bodyClasses: string[];
    extensions: { loaded: string[]; disabled: string[] };
    messages: number;
}

export const TRACE_CATEGORIES_FULL = [
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
    'disabled-by-default-devtools.timeline.invalidationTracking',
    'disabled-by-default-devtools.timeline.frame',
    'blink.animations',
    'cc',
    'gpu',
    'viz',
];

/** Frames only: light enough to run during every measurement. */
export const TRACE_CATEGORIES_FRAMES = ['disabled-by-default-devtools.timeline.frame'];
export const TRACE_CATEGORIES_PAINT = [
    'disabled-by-default-devtools.timeline.frame',
    'devtools.timeline',
    'disabled-by-default-devtools.timeline',
];

const ANIMATION_CATEGORIES = ['blink.animations', 'devtools.timeline'];

/** Remote objects this tool holds, released together. */
const OBJECT_GROUP = 'gpu-watch';

// ---------------------------------------------------------------------------------------------
// Code that runs in the page. These functions are sent as text, so they use nothing from outside.

/** Describes each animation. `this` is unused; the animations come as arguments. */
function describeInPage(stClasses: string[], ...animations: Animation[]) {
    const props = (effect: KeyframeEffect | null) => {
        if (!effect) return [] as string[];
        const skip = new Set(['offset', 'computedOffset', 'easing', 'composite']);
        return [...new Set(effect.getKeyframes().flatMap((k) => Object.keys(k).filter((p) => !skip.has(p))))]
            .map((p) => p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
            .sort();
    };
    const path = (el: Element) => {
        const parts: string[] = [];
        for (let n: Element | null = el; n; n = n.parentElement) {
            if (n.id) {
                parts.unshift(`#${CSS.escape(n.id)}`);
                break;
            }
            let p = n.tagName.toLowerCase();
            if (n.hasAttribute('mesid')) p = `.mes[mesid="${n.getAttribute('mesid')}"]`;
            else {
                const cls = [...n.classList].slice(0, 2);
                if (cls.length) p += cls.map((c) => `.${CSS.escape(c)}`).join('');
            }
            parts.unshift(p);
        }
        return parts.join(' > ');
    };
    const stopping = (style: CSSStyleDeclaration) =>
        style.getPropertyValue('animation-name') === 'none' ||
        /(^|\s|,)none(\s|,|$)/.test(style.getPropertyValue('animation')) ||
        /paused/.test(style.getPropertyValue('animation-play-state'));
    const stripPseudo = (sel: string) =>
        sel.replace(/::?(before|after|marker|placeholder|selection|first-line|first-letter)\b/g, '');
    // The selector list with only SillyTavern's `.mes_text ` prefix removed. When this equals
    // `asWritten`, the rewriting changed nothing that matters and the rule isn't a broken gate.
    const unprefixed = (sel: string) =>
        sel
            .split(',')
            .map((s) => s.trim().replace(/^\.mes_text\s+/, ''))
            .join(', ');
    const asWritten = (sel: string) =>
        sel
            .split(',')
            .map((s) =>
                s
                    .trim()
                    .replace(/^\.mes_text\s+/, '')
                    .replace(/\.custom-([\w-]+)/g, (m, c: string) => (stClasses.includes(c) ? `.${c}` : m)),
            )
            .join(', ');
    const safeMatches = (el: Element, sel: string) => {
        try {
            return el.matches(stripPseudo(sel));
        } catch {
            return false;
        }
    };
    // Rules that stop animations, from style sheets in messages, where SillyTavern rewrote them.
    const gates: { selector: string; written: string }[] = [];
    const visit = (rules: CSSRuleList, inMessage: boolean) => {
        for (const r of rules) {
            const rule = r as CSSStyleRule & { cssRules?: CSSRuleList };
            if (rule.selectorText !== undefined && rule.style && inMessage && stopping(rule.style)) {
                const written = asWritten(rule.selectorText);
                if (written !== unprefixed(rule.selectorText)) gates.push({ selector: rule.selectorText, written });
            }
            if (rule.cssRules) visit(rule.cssRules, inMessage);
        }
    };
    for (const sheet of document.styleSheets) {
        try {
            const owner = sheet.ownerNode as Element | null;
            visit(sheet.cssRules, !!owner?.closest?.('.mes_text'));
        } catch {
            // Another origin's style sheet.
        }
    }
    const chat = document.getElementById('chat');
    const chatRect = chat?.getBoundingClientRect();
    return animations.map((a) => {
        const effect = a.effect as KeyframeEffect | null;
        const el = effect?.target ?? null;
        const timing = effect?.getComputedTiming();
        const iterations = timing?.iterations ?? 1;
        const mes = el?.closest('[mesid]') ?? null;
        const rect = el?.getBoundingClientRect();
        const rendered = !!el && (el as Element & { checkVisibility?: () => boolean }).checkVisibility?.() !== false;
        const visibleInChat = !!(
            rendered &&
            rect &&
            chatRect &&
            rect.width > 0 &&
            rect.height > 0 &&
            rect.bottom > chatRect.top &&
            rect.top < chatRect.bottom &&
            rect.right > chatRect.left &&
            rect.left < chatRect.right
        );
        const gate = el ? gates.find((g) => safeMatches(el, g.written) && !safeMatches(el, g.selector)) : undefined;
        return {
            name: (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.id ?? '(script)',
            type: a.constructor.name,
            duration: Number(timing?.duration ?? 0),
            iterations: iterations === Infinity ? 'infinite' : iterations,
            endless: iterations === Infinity,
            playState: a.playState,
            properties: props(effect),
            selector: el ? path(el) : '?',
            pseudo: effect?.pseudoElement ?? null,
            mesid: mes ? Number(mes.getAttribute('mesid')) : null,
            lastMessage: mes ? mes.classList.contains('last_mes') : null,
            width: Math.round(rect?.width ?? 0),
            height: Math.round(rect?.height ?? 0),
            visibleInChat,
            rendered,
            gate: gate ? gate.selector : null,
        };
    });
}

/** Every rule in messages that stops animations, and how many elements it matches before and after the rewriting. */
function gatesInPage(stClasses: string[]) {
    const stopping = (style: CSSStyleDeclaration) =>
        style.getPropertyValue('animation-name') === 'none' ||
        /(^|\s|,)none(\s|,|$)/.test(style.getPropertyValue('animation')) ||
        /paused/.test(style.getPropertyValue('animation-play-state'));
    const stripPseudo = (sel: string) =>
        sel.replace(/::?(before|after|marker|placeholder|selection|first-line|first-letter)\b/g, '');
    // The selector list with only SillyTavern's `.mes_text ` prefix removed. When this equals
    // `asWritten`, the rewriting changed nothing that matters and the rule isn't a broken gate.
    const unprefixed = (sel: string) =>
        sel
            .split(',')
            .map((s) => s.trim().replace(/^\.mes_text\s+/, ''))
            .join(', ');
    const asWritten = (sel: string) =>
        sel
            .split(',')
            .map((s) =>
                s
                    .trim()
                    .replace(/^\.mes_text\s+/, '')
                    .replace(/\.custom-([\w-]+)/g, (m, c: string) => (stClasses.includes(c) ? `.${c}` : m)),
            )
            .join(', ');
    const count = (sel: string) => {
        try {
            return document.querySelectorAll(stripPseudo(sel)).length;
        } catch {
            return 0;
        }
    };
    const seen = new Map<string, { selector: string; written: string; matches: number; matchesAsWritten: number }>();
    const visit = (rules: CSSRuleList, inMessage: boolean) => {
        for (const r of rules) {
            const rule = r as CSSStyleRule & { cssRules?: CSSRuleList };
            if (
                rule.selectorText !== undefined &&
                rule.style &&
                inMessage &&
                stopping(rule.style) &&
                !seen.has(rule.selectorText)
            ) {
                const written = asWritten(rule.selectorText);
                if (written !== unprefixed(rule.selectorText))
                    seen.set(rule.selectorText, {
                        selector: rule.selectorText,
                        written,
                        matches: count(rule.selectorText),
                        matchesAsWritten: count(written),
                    });
            }
            if (rule.cssRules) visit(rule.cssRules, inMessage);
        }
    };
    for (const sheet of document.styleSheets) {
        try {
            const owner = sheet.ownerNode as Element | null;
            visit(sheet.cssRules, !!owner?.closest?.('.mes_text'));
        } catch {
            // Another origin's style sheet.
        }
    }
    return [...seen.values()];
}

function ancestorsInPage(this: Element, props: string[], pseudo: string | null) {
    const label = (n: Element) => {
        if (n.id) return `${n.tagName.toLowerCase()}#${n.id}`;
        if (n.hasAttribute('mesid')) return `.mes[mesid="${n.getAttribute('mesid')}"]`;
        return (
            n.tagName.toLowerCase() +
            [...n.classList]
                .slice(0, 2)
                .map((c) => `.${c}`)
                .join('')
        );
    };
    const read = (style: CSSStyleDeclaration) => Object.fromEntries(props.map((p) => [p, style.getPropertyValue(p)]));
    const out: { label: string; values: Record<string, string> }[] = [];
    if (pseudo) out.push({ label: `${label(this)}${pseudo}`, values: read(getComputedStyle(this, pseudo)) });
    // eslint-disable-next-line @typescript-eslint/no-this-alias -- `this` is the element the walk starts from.
    for (let n: Element | null = this; n; n = n.parentElement)
        out.push({ label: label(n), values: read(getComputedStyle(n)) });
    return out;
}

function stateInPage(): PageState {
    const w = window as unknown as {
        SillyTavern?: {
            getContext?: () => {
                powerUserSettings?: Record<string, unknown>;
                extensionSettings?: { disabledExtensions?: string[] };
            };
        };
    };
    let ctx: ReturnType<NonNullable<NonNullable<typeof w.SillyTavern>['getContext']>> | undefined;
    try {
        ctx = w.SillyTavern?.getContext?.();
    } catch {
        ctx = undefined;
    }
    const pu = ctx?.powerUserSettings ?? {};
    const chat = document.getElementById('chat');
    const sheld = document.getElementById('sheld');
    const loaded = new Set<string>();
    for (const n of document.querySelectorAll('script[src], link[href]')) {
        const u = n.getAttribute('src') ?? n.getAttribute('href') ?? '';
        const m = /scripts\/extensions\/(third-party\/[^/]+|[^/]+)\//.exec(u);
        if (m) loaded.add(m[1]!);
    }
    const blurVar = getComputedStyle(document.documentElement).getPropertyValue('--blurStrength').trim();
    return {
        window: { width: innerWidth, height: innerHeight },
        devicePixelRatio,
        chat: chat
            ? {
                  scrollTop: Math.round(chat.scrollTop),
                  scrollHeight: chat.scrollHeight,
                  clientHeight: chat.clientHeight,
                  width: chat.clientWidth,
              }
            : null,
        sheldWidth: sheld ? Math.round(sheld.getBoundingClientRect().width) : null,
        chatWidthSetting: typeof pu.chat_width === 'number' ? pu.chat_width : null,
        theme: typeof pu.theme === 'string' ? pu.theme : null,
        blurStrength: typeof pu.blur_strength === 'number' ? pu.blur_strength : blurVar || null,
        reducedMotion: {
            setting: typeof pu.reduced_motion === 'boolean' ? pu.reduced_motion : null,
            system: matchMedia('(prefers-reduced-motion: reduce)').matches,
            bodyClass: document.body.classList.contains('reduced-motion'),
        },
        bodyClasses: [...document.body.classList].sort(),
        extensions: {
            loaded: [...loaded].sort(),
            disabled: [...(ctx?.extensionSettings?.disabledExtensions ?? [])].sort(),
        },
        messages: document.querySelectorAll('#chat .mes').length,
    };
}

// ---------------------------------------------------------------------------------------------

/** One attached SillyTavern tab. */
export class StTab {
    readonly browser: Browser;
    readonly page: Page;
    session!: CDPSession;
    /** Animations CDP has reported, by id. */
    readonly animations = new Map<string, CdpAnimation>();
    /** Animations this tool paused and hasn't resumed. */
    readonly paused = new Set<string>();
    /** Style sheets this tool added, by handle. */
    private sheets = 0;
    private layers: {
        layerId: string;
        backendNodeId?: number;
        width: number;
        height: number;
        paintCount: number;
        drawsContent: boolean;
    }[] = [];
    private layerTreeOn = false;
    private closed = false;

    private constructor(browser: Browser, page: Page) {
        this.browser = browser;
        this.page = page;
    }

    static async attach(browser: Browser, page: Page): Promise<StTab> {
        const tab = new StTab(browser, page);
        tab.session = await page.context().newCDPSession(page);
        tab.session.on('Animation.animationStarted', (e: { animation: CdpAnimation }) =>
            tab.animations.set(e.animation.id, e.animation),
        );
        // Chromium also sends `animationCanceled` when an animation is paused, so the ids stay
        // known until the page itself drops the animation (see `inventory()`).
        tab.session.on('LayerTree.layerTreeDidChange', (e: { layers?: StTab['layers'] }) => {
            if (e.layers) tab.layers = e.layers;
        });
        await tab.session.send('Animation.enable');
        // Animations already running are reported right after `enable`.
        await page.waitForTimeout(500);
        return tab;
    }

    /** The full list of animations, with what the page and the trace say about each. */
    async inventory(): Promise<Inventory> {
        // CDP's playState is the one from when the animation started. The page's own is checked below.
        const running = [...this.animations.values()];
        const items: InventoryItem[] = [];
        const compositor = await this.compositorInfo(running.map((a) => a.id));
        for (let i = 0; i < running.length; i += 100) {
            const chunk = running.slice(i, i + 100);
            const objects: string[] = [];
            const kept: CdpAnimation[] = [];
            for (const a of chunk) {
                const objectId = await this.resolve(a.id);
                if (objectId) {
                    objects.push(objectId);
                    kept.push(a);
                } else this.animations.delete(a.id);
            }
            if (objects.length === 0) continue;
            const { result } = (await this.session.send('Runtime.callFunctionOn', {
                functionDeclaration: describeInPage.toString(),
                objectId: objects[0]!,
                arguments: [{ value: [...ST_CLASSES] }, ...objects.map((objectId) => ({ objectId }))],
                returnByValue: true,
            })) as { result: { value: Omit<InventoryItem, 'id' | 'compositor' | 'backendNodeId'>[] } };
            result.value.forEach((info, j) => {
                const a = kept[j]!;
                if (info.playState !== 'running' && !this.paused.has(a.id)) return;
                items.push({
                    ...info,
                    id: a.id,
                    compositor: compositor.get(a.id) ?? { onCompositor: null, failed: null, unsupported: [] },
                    backendNodeId: a.source?.backendNodeId ?? null,
                });
            });
            await this.releaseObjects();
        }
        let domCount = 0;
        for (const frame of this.page.frames()) {
            try {
                domCount += await frame.evaluate(
                    () => document.getAnimations().filter((a) => a.playState === 'running').length,
                );
            } catch {
                // A frame from another origin.
            }
        }
        domCount += this.paused.size;
        const gates = (await this.page.evaluate(gatesInPage, [...ST_CLASSES])) as GateRule[];
        const endlessInOlder = items.filter((a) => a.endless && a.lastMessage === false).length;
        return { items, domCount, gates, endlessInOlder };
    }

    /**
     * Whether each animation runs on the compositor. Chromium decides when an animation starts,
     * so this pauses and resumes them during a short trace, then reads the `Animation` events.
     */
    private async compositorInfo(ids: string[]): Promise<Map<string, Compositor>> {
        const out = new Map<string, Compositor>();
        const live = ids.filter((id) => !this.paused.has(id));
        if (live.length === 0) return out;
        const events = await this.trace(ANIMATION_CATEGORIES, async () => {
            await this.setPaused(live, true);
            await this.page.waitForTimeout(100);
            await this.setPaused(live, false);
            await this.page.waitForTimeout(700);
        });
        const byLocal = new Map<string, string>();
        for (const e of events) {
            if (e.name !== 'Animation' || e.ph !== 'b') continue;
            const id = e.args?.data?.id;
            const local = e.id2?.local ?? String(e.id ?? '');
            if (typeof id === 'string' && local) {
                byLocal.set(local, id);
                if (!out.has(id)) out.set(id, { onCompositor: true, failed: null, unsupported: [] });
            }
        }
        for (const e of events) {
            if (e.name !== 'Animation' || e.ph !== 'n') continue;
            const failed = e.args?.data?.compositeFailed;
            if (typeof failed !== 'number') continue;
            const id = byLocal.get(e.id2?.local ?? String(e.id ?? ''));
            if (!id) continue;
            const unsupported = (e.args?.data?.unsupportedProperties as string[] | undefined) ?? [];
            out.set(id, { onCompositor: failed === 0, failed, unsupported });
        }
        return out;
    }

    async setPaused(ids: string[], paused: boolean): Promise<void> {
        const known = ids.filter((id) => this.animations.has(id));
        if (known.length === 0) return;
        try {
            await this.session.send('Animation.setPaused', { animations: known, paused });
        } catch {
            // One id the page has dropped fails the whole call. Retry one by one and skip the gone ones.
            for (const id of known) {
                try {
                    await this.session.send('Animation.setPaused', { animations: [id], paused });
                } catch {
                    this.animations.delete(id);
                    this.paused.delete(id);
                }
            }
        }
        for (const id of known) {
            if (!this.animations.has(id)) continue;
            if (paused) this.paused.add(id);
            else this.paused.delete(id);
        }
    }

    /** Lets only `running` play among `scope`. The rest of `scope` is paused. */
    async setRunning(scope: readonly string[], running: ReadonlySet<string>): Promise<void> {
        await this.setPaused(
            scope.filter((id) => running.has(id) && this.paused.has(id)),
            false,
        );
        await this.setPaused(
            scope.filter((id) => !running.has(id) && !this.paused.has(id)),
            true,
        );
    }

    /** Adds CSS to the page as a constructed style sheet, and returns a handle to remove it. */
    async addCss(css: string): Promise<number> {
        const handle = ++this.sheets;
        await this.page.evaluate(
            ([text, h]) => {
                const w = window as unknown as { __gpuWatchSheets?: Map<number, CSSStyleSheet> };
                const sheet = new CSSStyleSheet();
                sheet.replaceSync(text);
                (w.__gpuWatchSheets ??= new Map()).set(h, sheet);
                document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
            },
            [css, handle] as const,
        );
        return handle;
    }

    async removeCss(handle?: number): Promise<void> {
        await this.page.evaluate((h) => {
            const w = window as unknown as { __gpuWatchSheets?: Map<number, CSSStyleSheet> };
            const sheets = w.__gpuWatchSheets;
            if (!sheets) return;
            const gone = h === undefined ? [...sheets.keys()] : [h];
            const drop = new Set(gone.map((k) => sheets.get(k)).filter(Boolean));
            document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !drop.has(s));
            for (const k of gone) sheets.delete(k);
            if (sheets.size === 0) delete w.__gpuWatchSheets;
        }, handle);
    }

    /** Records a trace while `during` runs, and returns its events. */
    async trace(categories: string[], during: () => Promise<unknown>): Promise<TraceEvent[]> {
        await this.browser.startTracing(this.page, { categories });
        let buffer: Buffer;
        try {
            await during();
        } finally {
            buffer = await this.browser.stopTracing();
        }
        return traceEvents(buffer);
    }

    async state(): Promise<PageState> {
        return this.page.evaluate(stateInPage);
    }

    /** The element's and every ancestor's computed values for the properties that make layers. */
    async ancestors(item: InventoryItem): Promise<Ancestor[]> {
        const objectId = await this.elementObject(item);
        if (!objectId) return [];
        try {
            const { result } = (await this.session.send('Runtime.callFunctionOn', {
                functionDeclaration: ancestorsInPage.toString(),
                objectId,
                arguments: [{ value: [...LAYER_PROPERTIES] }, { value: item.pseudo }],
                returnByValue: true,
            })) as { result: { value: Ancestor[] } };
            return result.value;
        } finally {
            await this.releaseObjects();
        }
    }

    /**
     * The animation as a remote object in this tool's object group. `Animation.resolveAnimation`
     * releases its previous result on every call, so each result is copied out at once.
     */
    private async resolve(animationId: string): Promise<string | null> {
        try {
            const { remoteObject } = (await this.session.send('Animation.resolveAnimation', { animationId })) as {
                remoteObject: { objectId?: string };
            };
            if (!remoteObject.objectId) return null;
            const { result } = (await this.session.send('Runtime.callFunctionOn', {
                functionDeclaration: 'function () { return this; }',
                objectId: remoteObject.objectId,
                objectGroup: OBJECT_GROUP,
            })) as { result: { objectId?: string } };
            return result.objectId ?? null;
        } catch {
            return null;
        }
    }

    private async releaseObjects(): Promise<void> {
        await this.session.send('Runtime.releaseObjectGroup', { objectGroup: OBJECT_GROUP }).catch(() => {});
    }

    /** The element an animation runs on, as a remote object id. */
    private async elementObject(item: InventoryItem): Promise<string | null> {
        const animation = await this.resolve(item.id);
        if (!animation) return null;
        try {
            const { result } = (await this.session.send('Runtime.callFunctionOn', {
                functionDeclaration: 'function () { return this.effect && this.effect.target; }',
                objectId: animation,
                objectGroup: OBJECT_GROUP,
            })) as { result: { objectId?: string } };
            return result.objectId ?? null;
        } catch {
            return null;
        }
    }

    /** Backend node ids of the element and its ancestors, nearest first. */
    private async chain(item: InventoryItem): Promise<{ id: number; label: string }[]> {
        const objectId = await this.elementObject(item);
        if (!objectId) return [];
        await this.session.send('DOM.getDocument', { depth: 0 });
        const { result } = (await this.session.send('Runtime.callFunctionOn', {
            functionDeclaration:
                'function () { const a = []; for (let n = this; n; n = n.parentElement) a.push(n); return a; }',
            objectId,
            objectGroup: OBJECT_GROUP,
        })) as { result: { objectId?: string } };
        if (!result.objectId) return [];
        const { result: props } = (await this.session.send('Runtime.getProperties', {
            objectId: result.objectId,
            ownProperties: true,
        })) as {
            result: { name: string; value?: { objectId?: string; description?: string } }[];
        };
        const out: { id: number; label: string }[] = [];
        for (const p of props.filter((x) => /^\d+$/.test(x.name)).sort((a, b) => Number(a.name) - Number(b.name))) {
            if (!p.value?.objectId) continue;
            const { node } = (await this.session.send('DOM.describeNode', { objectId: p.value.objectId })) as {
                node: { backendNodeId: number };
            };
            out.push({ id: node.backendNodeId, label: p.value.description ?? '?' });
        }
        await this.releaseObjects();
        return out;
    }

    async enableLayers(): Promise<void> {
        if (this.layerTreeOn) return;
        await this.session.send('DOM.getDocument', { depth: 0 });
        await this.session.send('LayerTree.enable');
        this.layerTreeOn = true;
        await this.page.waitForTimeout(500);
    }

    /**
     * The layer that paints the element, and the page's layer count and largest layers, with
     * paint counts over `ms` milliseconds.
     */
    async layerReport(
        item: InventoryItem,
        ms: number,
    ): Promise<{ layer: LayerInfo | null; count: number; largest: LayerInfo[] }> {
        await this.enableLayers();
        const chain = await this.chain(item);
        const before = new Map(this.layers.map((l) => [l.layerId, l.paintCount]));
        await this.page.waitForTimeout(ms);
        const layers = this.layers;
        const paints = (l: (typeof layers)[number]) => l.paintCount - (before.get(l.layerId) ?? 0);
        const info = async (l: (typeof layers)[number], owner: string, own: boolean): Promise<LayerInfo> => {
            let reasons: string[] = [];
            try {
                const r = (await this.session.send('LayerTree.compositingReasons', { layerId: l.layerId })) as {
                    compositingReasonIds?: string[];
                    compositingReasons?: string[];
                };
                reasons = r.compositingReasonIds ?? r.compositingReasons ?? [];
            } catch {
                // The layer went away.
            }
            return {
                layerId: l.layerId,
                owner,
                own,
                width: l.width,
                height: l.height,
                compositingReasons: reasons,
                paints: paints(l),
            };
        };
        let layer: LayerInfo | null = null;
        for (const [i, node] of chain.entries()) {
            const match = layers
                .filter((l) => l.backendNodeId === node.id)
                .sort((a, b) => Number(b.drawsContent) - Number(a.drawsContent))[0];
            if (match) {
                layer = await info(match, node.label, i === 0);
                break;
            }
        }
        if (!layer) {
            const root = layers
                .filter((l) => l.drawsContent)
                .sort((a, b) => b.width * b.height - a.width * a.height)[0];
            if (root) layer = await info(root, '(the page)', false);
        }
        const largest: LayerInfo[] = [];
        for (const l of [...layers].sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 5))
            largest.push(await info(l, l.backendNodeId ? `node ${l.backendNodeId}` : '(no element)', false));
        return { layer, count: layers.length, largest };
    }

    /** Undoes everything this tool did to the page. Safe to call more than once. */
    async cleanup(): Promise<void> {
        if (this.closed) return;
        this.closed = true;
        await this.setPaused([...this.paused], false).catch(() => {});
        await this.removeCss().catch(() => {});
        if (this.layerTreeOn) await this.session.send('LayerTree.disable').catch(() => {});
        await this.session.send('Animation.disable').catch(() => {});
        await this.session.detach().catch(() => {});
    }
}

/** Sums a trace into the numbers the snapshot reports. */
export function summarizeTrace(events: TraceEvent[]): TraceSummary {
    const seconds = traceSpan(events) || 1;
    const frames = events.filter(
        (e) => e.name === 'DrawFrame' && (e.ph === 'X' || e.ph === 'I' || e.ph === 'i' || e.ph === 'B'),
    ).length;
    const ms = (name: string) =>
        events.filter((e) => e.name === name && e.ph === 'X').reduce((n, e) => n + (e.dur ?? 0), 0) / 1000 / seconds;
    const painted = new Map<string, { node: string; layerId: number | null; area: number; count: number }>();
    let area = 0;
    for (const e of events) {
        if (e.name !== 'Paint' || e.ph !== 'X') continue;
        const data = e.args?.data ?? {};
        const clip = data.clip as number[] | undefined;
        const a = clip && clip.length === 8 ? quadArea(clip) : 0;
        area += a;
        const node = String(data.nodeName ?? '?');
        const layerId = typeof data.layerId === 'number' ? data.layerId : null;
        const key = `${node}\n${layerId}`;
        const entry = painted.get(key) ?? { node, layerId, area: 0, count: 0 };
        entry.area += a;
        entry.count++;
        painted.set(key, entry);
    }
    const invalidations = new Map<string, { event: string; reason: string; node: string; count: number }>();
    for (const e of events) {
        if (!/InvalidationTracking$/.test(e.name)) continue;
        const data = e.args?.data ?? {};
        const reason = String(data.reason ?? data.changedClass ?? data.changedAttribute ?? '?');
        const node = String(data.nodeName ?? '?');
        const key = `${e.name}\n${reason}\n${node}`;
        const entry = invalidations.get(key) ?? { event: e.name, reason, node, count: 0 };
        entry.count++;
        invalidations.set(key, entry);
    }
    return {
        seconds,
        frames: frames / seconds,
        paint: ms('Paint'),
        raster: ms('RasterTask'),
        gpu: ms('GPUTask'),
        paintAreaPerFrame: frames ? Math.round(area / frames) : 0,
        painted: [...painted.values()].sort((a, b) => b.area - a.area).slice(0, 8),
        invalidations: [...invalidations.values()].sort((a, b) => b.count - a.count).slice(0, 8),
    };
}

/** The area of a quad's bounding box. Chrome gives paint clips as 4 corners. */
function quadArea(q: number[]): number {
    const xs = [q[0]!, q[2]!, q[4]!, q[6]!];
    const ys = [q[1]!, q[3]!, q[5]!, q[7]!];
    return Math.max(0, Math.max(...xs) - Math.min(...xs)) * Math.max(0, Math.max(...ys) - Math.min(...ys));
}
