// Ported from SillyTavern public/script.js:2482-2499 (addCopyToCodeBlocks)
// at commit c96a1d0c6a8fccf458591829146f9df4acea4d9f (1.19.1, staging). AGPL-3.0.
// SillyTavern runs this on the message element after it sets the HTML. It highlights each
// `pre code` block with highlight.js 11.11.1 and adds a copy icon. The icon's click handlers
// are left out, since the preview frame runs no scripts.

import type { HLJSApi } from 'highlight.js';

export function addCopyToCodeBlocks(messageElement: Element, hljs: HLJSApi): void {
    const codeBlocks = messageElement.querySelectorAll<HTMLElement>('pre code');
    const doc = messageElement.ownerDocument;
    for (const block of codeBlocks) {
        hljs.highlightElement(block);
        const copyButton = doc.createElement('i');
        copyButton.classList.add('fa-solid', 'fa-copy', 'code-copy', 'interactable');
        copyButton.title = 'Copy code';
        block.appendChild(copyButton);
    }
}

let hljsPromise: Promise<HLJSApi> | undefined;

/** Loads highlight.js with all languages, as SillyTavern does, the first time a message has code. */
export function loadHighlighter(): Promise<HLJSApi> {
    // SillyTavern uses the default configuration. Its stscript language only matters for
    // code blocks marked `stscript`, and is left out.
    hljsPromise ??= import('highlight.js').then((module) => module.default);
    return hljsPromise;
}
