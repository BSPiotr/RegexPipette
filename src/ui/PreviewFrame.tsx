// The Display preview: a sandboxed iframe with SillyTavern's CSS, the theme, and the message.
// sandbox="allow-same-origin" without allow-scripts: no script in a message runs, and the app
// can still reach the frame's document to render into it and, later, map clicks to scripts.

import { useEffect, useMemo, useRef, useState } from 'react';
import { pickable, resolvePath } from './pipette.ts';
import {
    addCopyToCodeBlocks,
    applyThemeToDocument,
    buildFrameDocument,
    chatWidthPx,
    loadHighlighter,
    renderMessage,
    WIDTH_PRESETS,
    type AppliedTheme,
    type FrameMessage,
    type WidthPreset,
} from '../render/index.ts';
import frameCss from '../render/frame.css?raw';
import stCss from '../render/st-message.css?raw';
import fontsCss from './frame-fonts.css?inline';
import { timed } from './timing.ts';

export interface PreviewFrameProps {
    message: FrameMessage | null;
    theme: AppliedTheme;
    width: WidthPreset;
    /** Called after each render with the frame's document. */
    onRendered?: (doc: Document) => void;
    /** Shows the frame smaller, such as 0.6 for the library preview. */
    scale?: number;
    title?: string;
    /** Pipette mode: hovering outlines an element, and clicking picks it. */
    pipette?: PipetteProps | null;
}

export interface PipetteProps {
    /** The tooltip for an element: the script that created it. */
    describe: (el: Element) => string;
    onPick: (el: Element) => void;
    /** The picked element's path from `#chat`, outlined after each render. */
    selectedPath: number[] | null;
}

interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
}

/** The pointer over the frame's page: a crosshair while picking. */
function setFrameCursor(doc: Document, cursor: string): void {
    doc.body.style.cursor = cursor;
}

/** Inputs that take no typing. Arrow keys still move between radio buttons. */
const CLICK_INPUTS = new Set(['radio', 'checkbox', 'button', 'submit', 'reset', 'image', 'file', 'color']);

/** Whether a key belongs to a form field in the message, such as text typed in it. */
function messageKeepsKey(e: KeyboardEvent): boolean {
    const el = e.target as HTMLElement | null;
    if (!el?.tagName) return false;
    if (el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    return el.tagName === 'INPUT' && (!CLICK_INPUTS.has((el as HTMLInputElement).type) || e.key.startsWith('Arrow'));
}

function boxOf(el: Element, scale: number): Box {
    const r = el.getBoundingClientRect();
    return { left: r.left * scale, top: r.top * scale, width: r.width * scale, height: r.height * scale };
}

export function PreviewFrame({ message, theme, width, onRendered, scale = 1, title = 'Display preview', pipette = null }: PreviewFrameProps) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [loaded, setLoaded] = useState(false);
    const [height, setHeight] = useState(200);
    const [hover, setHover] = useState<{ box: Box; label: string; x: number; y: number } | null>(null);
    const [picked, setPicked] = useState<Box | null>(null);
    const pipetteRef = useRef(pipette);
    useEffect(() => {
        pipetteRef.current = pipette;
    });
    const pipetteOn = !!pipette;
    const srcDoc = useMemo(
        // SillyTavern links Font Awesome before its own CSS (public/index.html:24-36).
        () => buildFrameDocument({ stylesheets: [fontsCss, stCss, frameCss], baseHref: document.baseURI }),
        [],
    );

    // Render the message and theme into the frame.
    useEffect(() => {
        const doc = frameRef.current?.contentDocument;
        if (!loaded || !doc?.body) return;
        applyThemeToDocument(doc, theme);
        const mesText = timed('frameMs', () => {
            const element = message ? renderMessage(doc, message) : (doc.getElementById('chat')!.replaceChildren(), null);
            // Reading a size forces style and layout, so the timing includes them.
            void doc.body.offsetHeight;
            return element;
        });
        if (mesText?.querySelector('pre code')) {
            void loadHighlighter().then((hljs) => {
                if (mesText.isConnected) addCopyToCodeBlocks(mesText.closest('.mes') ?? mesText, hljs);
            });
        }
        onRendered?.(doc);
    }, [loaded, message, theme, onRendered]);

    // The frame's height follows its content, including tabs and <details> opened inside it.
    useEffect(() => {
        const doc = frameRef.current?.contentDocument;
        if (!loaded || !doc?.documentElement) return;
        // documentElement.scrollHeight never drops below the frame's own height, so measure
        // the page content instead.
        const measure = () => {
            const sheld = doc.getElementById('sheld');
            const bottom = sheld ? sheld.getBoundingClientRect().bottom + (doc.defaultView?.scrollY ?? 0) : 0;
            setHeight(Math.max(40, Math.ceil(Math.max(bottom, doc.body.scrollHeight))));
        };
        // Resizing the frame inside the observer callback would start a new observer loop, so
        // the height is set on the next frame. The observer comes from the frame's own window:
        // one from the app's window watching an element in the frame reported "ResizeObserver
        // loop completed with undelivered notifications" when the page closed.
        const FrameResizeObserver = (doc.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver;
        const observer = new FrameResizeObserver(() => requestAnimationFrame(measure));
        // The root element takes the frame's own height, so only the content is observed.
        observer.observe(doc.getElementById('sheld') ?? doc.body);
        doc.addEventListener('load', measure, true);
        doc.addEventListener('toggle', measure, true);
        doc.addEventListener('change', measure, true);
        measure();
        return () => {
            observer.disconnect();
            doc.removeEventListener('load', measure, true);
            doc.removeEventListener('toggle', measure, true);
            doc.removeEventListener('change', measure, true);
        };
    }, [loaded, width]);

    // A click in the message moves the keyboard to the frame, and a file dropped there goes to
    // the frame too. The app listens on its own window, so the frame passes both on.
    useEffect(() => {
        const frame = frameRef.current;
        const doc = frame?.contentDocument;
        if (!loaded || !frame || !doc) return;
        const onKey = (e: KeyboardEvent) => {
            if (messageKeepsKey(e)) return;
            const { key, code, ctrlKey, metaKey, altKey, shiftKey, repeat } = e;
            const copy = new KeyboardEvent('keydown', { key, code, ctrlKey, metaKey, altKey, shiftKey, repeat, bubbles: true, cancelable: true });
            if (!frame.dispatchEvent(copy)) e.preventDefault();
        };
        const onFile = (e: DragEvent) => {
            if (!e.dataTransfer?.types.includes('Files')) return;
            // Without this, the browser opens the file in a new tab.
            e.preventDefault();
            if (e.type === 'drop') frame.dispatchEvent(new DragEvent('drop', { dataTransfer: e.dataTransfer, bubbles: true, cancelable: true }));
        };
        doc.addEventListener('keydown', onKey);
        doc.addEventListener('dragover', onFile);
        doc.addEventListener('drop', onFile);
        return () => {
            doc.removeEventListener('keydown', onKey);
            doc.removeEventListener('dragover', onFile);
            doc.removeEventListener('drop', onFile);
        };
    }, [loaded]);

    // Pipette: outline the element under the pointer, and pick it on click. Plain clicks don't
    // reach the message, so links, <details>, and tabs stay as they are while picking.
    useEffect(() => {
        const doc = frameRef.current?.contentDocument;
        if (!loaded || !doc?.body || !pipetteOn) {
            setHover(null);
            return;
        }
        const move = (e: MouseEvent) => {
            const el = pickable(e.target);
            const p = pipetteRef.current;
            setHover(el && p ? { box: boxOf(el, scale), label: p.describe(el), x: e.clientX * scale, y: e.clientY * scale } : null);
        };
        const leave = () => setHover(null);
        const click = (e: MouseEvent) => {
            // Alt+click works the message as usual, such as opening <details> or switching tabs.
            if (e.altKey) return;
            e.preventDefault();
            e.stopPropagation();
            const el = pickable(e.target);
            if (el) pipetteRef.current?.onPick(el);
        };
        const block = (e: Event) => {
            e.preventDefault();
            e.stopPropagation();
        };
        doc.addEventListener('mousemove', move, true);
        doc.addEventListener('mouseleave', leave);
        doc.addEventListener('click', click, true);
        doc.addEventListener('auxclick', block, true);
        doc.addEventListener('dblclick', block, true);
        setFrameCursor(doc, 'crosshair');
        return () => {
            doc.removeEventListener('mousemove', move, true);
            doc.removeEventListener('mouseleave', leave);
            doc.removeEventListener('click', click, true);
            doc.removeEventListener('auxclick', block, true);
            doc.removeEventListener('dblclick', block, true);
            setFrameCursor(doc, '');
        };
    }, [loaded, pipetteOn, scale]);

    // The picked element's outline, found again after each render and resize.
    const selectedPath = pipette?.selectedPath ?? null;
    useEffect(() => {
        const doc = frameRef.current?.contentDocument;
        const el = loaded && doc && selectedPath ? resolvePath(doc, selectedPath) : null;
        setPicked(el ? boxOf(el, scale) : null);
    }, [loaded, message, selectedPath, height, scale]);

    const { viewport } = WIDTH_PRESETS[width];
    const visible = chatWidthPx(width, theme.chatWidth);
    return (
        <div
            className="preview-frame"
            style={{ width: visible * scale, overflow: 'hidden', position: 'relative', ...(scale !== 1 ? { height: height * scale } : {}) }}
            data-width={width}
            data-pipette={pipetteOn ? '' : undefined}
        >
            <iframe
                ref={frameRef}
                title={title}
                sandbox="allow-same-origin"
                srcDoc={srcDoc}
                onLoad={() => setLoaded(true)}
                style={{
                    width: viewport,
                    height,
                    border: 0,
                    display: 'block',
                    ...(scale !== 1 ? { transform: `scale(${scale})`, transformOrigin: '0 0' } : {}),
                }}
            />
            {pipetteOn && picked && <div className="pipette-picked" data-testid="pipette-picked" style={picked} />}
            {pipetteOn && hover && (
                <>
                    <div className="pipette-hover" style={hover.box} />
                    <div
                        className="pipette-tip"
                        role="tooltip"
                        data-testid="pipette-tip"
                        // On the right half, the tip sits left of the pointer so the frame's edge doesn't cut it.
                        style={hover.x > (visible * scale) / 2 ? { left: hover.x - 12, top: hover.y + 16, transform: 'translateX(-100%)' } : { left: hover.x + 12, top: hover.y + 16 }}
                    >
                        {hover.label}
                    </div>
                </>
            )}
        </div>
    );
}
