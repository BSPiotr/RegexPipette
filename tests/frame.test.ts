// The preview frame's document and SillyTavern theme handling, run in jsdom.

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
    applyTheme,
    applyThemeToDocument,
    buildFrameDocument,
    chatWidthPx,
    DARK_LITE,
    parseThemeFile,
    renderMessage,
} from '../src/render/index.ts';

describe('themes', () => {
    it('applies Dark Lite as SillyTavern does', () => {
        const applied = applyTheme(DARK_LITE);
        expect(applied.rootStyle['--SmartThemeQuoteColor']).toBe('rgba(225, 138, 36, 1)');
        expect(applied.rootStyle['--SmartThemeCheckboxBgColorR']).toBe('220');
        expect(applied.rootStyle['--sheldWidth']).toBe('50vw');
        expect(applied.bodyClasses).toEqual(['no-blur', 'noShadows', 'no-timer', 'no-mesIDDisplay', 'no-tokenCount']);
    });

    it('maps chat display and avatar style to body classes', () => {
        expect(applyTheme({ chat_display: 1, avatar_style: 3 }).bodyClasses).toEqual(['rounded-avatars', 'bubblechat']);
        expect(applyTheme({ chat_display: 2 }).bodyClasses).toEqual(['documentstyle']);
    });

    it('reads a theme file and rejects other JSON', () => {
        expect(parseThemeFile('{"name":"X","quote_text_color":"red","custom_css":".mes{}"}').custom_css).toBe('.mes{}');
        expect(() => parseThemeFile('{"temperature":1}')).toThrow('not a SillyTavern theme');
        expect(() => parseThemeFile('[]')).toThrow('not a SillyTavern theme');
    });
});

describe('frame document', () => {
    const dom = new JSDOM(buildFrameDocument({ stylesheets: ['.a{}'], baseHref: 'http://localhost/' }));
    const doc = dom.window.document;

    it('wraps the message in the containers SillyTavern uses', () => {
        const mesText = renderMessage(doc, {
            index: 6,
            name: 'Flux the Cat',
            isUser: false,
            isSystem: false,
            swipeId: 0,
            swipeCount: 2,
            isLast: true,
            html: '<div class="custom-ffs">x</div>',
            reasoningHtml: '<p>hm</p>',
        });
        expect(mesText.closest('#sheld > #chat > .mes.last_mes > .mes_block')).not.toBeNull();
        const mes = doc.querySelector('.mes')!;
        expect(mes.getAttribute('mesid')).toBe('6');
        expect(mes.getAttribute('ch_name')).toBe('Flux the Cat');
        expect(mes.getAttribute('is_user')).toBe('false');
        expect(doc.querySelector('.mes_text .custom-ffs')).not.toBeNull();
        expect(doc.querySelector('.mes_reasoning')!.innerHTML).toBe('<p>hm</p>');
        expect(doc.querySelector('.swipes-counter')!.textContent).toBe('1/2');
        // The last swipe of the message isn't selected, so it isn't marked as the last swipe.
        expect(mes.classList.contains('last_swipe')).toBe(false);
    });

    it('puts theme variables on the root element and custom CSS last', () => {
        applyThemeToDocument(doc, applyTheme({ ...DARK_LITE, custom_css: '.mes { color: red; }' }));
        expect(doc.documentElement.getAttribute('style')).toContain('--SmartThemeBodyColor: rgba(220, 220, 210, 1);');
        expect(doc.body.className).toContain('noShadows');
        const styles = [...doc.head.querySelectorAll('style')];
        expect(styles.at(-1)!.id).toBe('custom-style');
        expect(styles.at(-1)!.textContent).toBe('.mes { color: red; }');
    });

    it('sizes the chat like SillyTavern', () => {
        expect(chatWidthPx('desktop', 50)).toBe(960);
        expect(chatWidthPx('desktop', 70)).toBe(1344);
        expect(chatWidthPx('narrow', 50)).toBe(480);
    });
});
