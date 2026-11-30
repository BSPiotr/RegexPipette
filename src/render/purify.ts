// DOMPurify with SillyTavern's message hooks.
// Ported from SillyTavern public/scripts/chats.js:1993-2168 (addDOMPurifyHooks)
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// Uses DOMPurify 3.4.18, the version in SillyTavern's package-lock.json.
// SillyTavern adds the hooks to its global DOMPurify. Here each sanitizer gets its own
// DOMPurify instance, bound to the window it runs in (the app, or jsdom in tests).
// The warning toast for blocked media is left out.

import createDOMPurify, { type Config, type DOMPurify, type UponSanitizeAttributeHookEvent } from 'dompurify';
import { hasExternalCssReference, isExternalUrl } from './external-media.ts';

export interface SanitizerSettings {
    /** SillyTavern's `forbid_external_media` setting, inverted. Default false. */
    mediaAllowed: boolean;
    /** Base URL for the external media check, the origin SillyTavern would run on. */
    baseUrl: string;
}

/** The config SillyTavern passes in messageFormatting, script.js:1961-1968. */
export const MESSAGE_SANITIZE_CONFIG = {
    RETURN_DOM: false,
    RETURN_DOM_FRAGMENT: false,
    RETURN_TRUSTED_TYPE: false,
    MESSAGE_SANITIZE: true,
    ADD_TAGS: ['custom-style'],
} as const;

type MessageConfig = Config & { MESSAGE_SANITIZE?: boolean; MESSAGE_ALLOW_SYSTEM_UI?: boolean };

export interface Sanitizer {
    sanitize(html: string, overrides?: Partial<MessageConfig>): string;
    settings: SanitizerSettings;
}

export function createSanitizer(window: Window & typeof globalThis, settings: SanitizerSettings): Sanitizer {
    const purify: DOMPurify = createDOMPurify(window);
    const allowed = () => settings.mediaAllowed;
    const external = (url: unknown) => isExternalUrl(url, settings.baseUrl);

    // chats.js:1995
    purify.addHook('afterSanitizeAttributes', function (node) {
        if ('target' in node) {
            node.setAttribute('target', '_blank');
            node.setAttribute('rel', 'noopener');
        }
    });

    // chats.js:2002
    purify.addHook('uponSanitizeAttribute', (node: Element, data: UponSanitizeAttributeHookEvent, config: Config) => {
        const cfg = config as MessageConfig;
        if (!cfg.MESSAGE_SANITIZE) return;
        const permittedNodeTypes = ['BUTTON', 'DIV'];
        if (
            cfg.MESSAGE_ALLOW_SYSTEM_UI &&
            node.classList.contains('menu_button') &&
            permittedNodeTypes.includes(node.nodeName)
        ) {
            return;
        }
        switch (data.attrName) {
            case 'class': {
                if (data.attrValue) {
                    data.attrValue = data.attrValue
                        .split(' ')
                        .map((v) => (v.startsWith('fa-') || v.startsWith('note-') || v === 'monospace' ? v : 'custom-' + v))
                        .join(' ');
                }
                break;
            }
            case 'style': {
                if (data.attrValue && !allowed() && hasExternalCssReference(data.attrValue, settings.baseUrl)) {
                    data.keepAttr = false;
                }
                break;
            }
            case 'background':
            case 'poster': {
                if (data.attrValue && !allowed() && external(data.attrValue)) data.keepAttr = false;
                break;
            }
            case 'src':
            case 'href':
            case 'xlink:href': {
                const loadingElements = ['image', 'feimage', 'use', 'input'];
                if (
                    data.attrValue &&
                    loadingElements.includes(node.nodeName.toLowerCase()) &&
                    !allowed() &&
                    external(data.attrValue)
                ) {
                    data.keepAttr = false;
                }
                break;
            }
        }
    });

    // chats.js:2055
    purify.addHook('uponSanitizeElement', (node: Node, _data, config: Config) => {
        const cfg = config as MessageConfig;
        if (!cfg.MESSAGE_SANITIZE) return;
        const doc = node.ownerDocument ?? window.document;

        if (node instanceof window.HTMLUnknownElement) {
            node.innerHTML = node.innerHTML.trim();
            const candidates: Text[] = [];
            const walker = doc.createTreeWalker(node, window.NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const textNode = walker.currentNode as Text;
                if (!textNode.data.includes('\n')) continue;
                if (textNode.parentElement && textNode.parentElement.closest('pre')) continue;
                candidates.push(textNode);
            }
            for (const textNode of candidates) {
                const parts = textNode.data.split('\n');
                const frag = doc.createDocumentFragment();
                parts.forEach((part, idx) => {
                    if (part.length) frag.appendChild(doc.createTextNode(part));
                    if (idx < parts.length - 1) frag.appendChild(doc.createElement('br'));
                });
                textNode.replaceWith(frag);
            }
        }

        if (allowed()) return;
        if (!(node instanceof window.Element)) return;

        let mediaBlocked = false;
        switch (node.tagName) {
            case 'AUDIO':
            case 'VIDEO':
            case 'SOURCE':
            case 'TRACK':
            case 'EMBED':
            case 'OBJECT':
            case 'IMG': {
                const src = node.getAttribute('src');
                const data = node.getAttribute('data');
                const srcset = node.getAttribute('srcset');
                if (srcset) {
                    for (const srcsetUrl of srcset.split(',')) {
                        const [url] = srcsetUrl.trim().split(' ');
                        if (external(url)) {
                            node.remove();
                            mediaBlocked = true;
                            break;
                        }
                    }
                }
                if (src && external(src)) {
                    mediaBlocked = true;
                    node.remove();
                }
                if (data && external(data)) {
                    mediaBlocked = true;
                    node.remove();
                }
                if (mediaBlocked && node instanceof window.HTMLMediaElement) {
                    node.autoplay = false;
                    try {
                        node.pause();
                    } catch {
                        // jsdom has no media playback.
                    }
                }
                break;
            }
        }
    });

    return {
        settings,
        sanitize(html, overrides = {}) {
            return purify.sanitize(html, { ...MESSAGE_SANITIZE_CONFIG, ...overrides } as Config) as unknown as string;
        },
    };
}
