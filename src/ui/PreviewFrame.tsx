// The Display preview: a sandboxed iframe with SillyTavern's CSS, the theme, and the message.
// sandbox="allow-same-origin" without allow-scripts: no script in a message runs, and the app
// can still reach the frame's document to render into it and, later, map clicks to scripts.

import { useEffect, useMemo, useRef, useState } from 'react';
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
}

export function PreviewFrame({ message, theme, width, onRendered, scale = 1, title = 'Display preview' }: PreviewFrameProps) {
    const frameRef = useRef<HTMLIFrameElement>(null);
    const [loaded, setLoaded] = useState(false);
    const [height, setHeight] = useState(200);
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

    const { viewport } = WIDTH_PRESETS[width];
    const visible = chatWidthPx(width, theme.chatWidth);
    return (
        <div
            className="preview-frame"
            style={{ width: visible * scale, overflow: 'hidden', ...(scale !== 1 ? { height: height * scale } : {}) }}
            data-width={width}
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
        </div>
    );
}
