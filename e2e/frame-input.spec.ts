// Keys pressed and files dropped inside the preview frame, which has a window of its own.

import { expect, test, type Page } from '@playwright/test';
import { frame, freshApp, openFile, pasteText, publicFile, waitForRender } from './helpers.ts';

const pipetteFrame = (page: Page) => page.locator('.preview-frame[data-pipette]');
const focusIsInFrame = (page: Page) => page.evaluate(() => document.activeElement?.tagName === 'IFRAME');

test('1. shortcuts work after a click in the preview', async ({ page }) => {
    await freshApp(page);
    await pasteText(page, 'Hello *there* friend');
    await frame(page).locator('.mes_text em').click();
    expect(await focusIsInFrame(page)).toBe(true);
    await page.keyboard.press('p');
    await expect(pipetteFrame(page)).toBeVisible();
    // Picking an element leaves the keyboard in the frame, and Escape still ends pipette mode.
    await frame(page).locator('.mes_text em').click();
    await expect(page.getByRole('region', { name: 'Element' }).getByTestId('element-tag')).toBeVisible();
    expect(await focusIsInFrame(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(pipetteFrame(page)).toHaveCount(0);
});

test('2. form fields in the message keep the keys they use', async ({ page }) => {
    await freshApp(page);
    await pasteText(page, '<input type="text" class="t"> <label><input type="radio" name="r" class="a" checked>a</label> <label><input type="radio" name="r" class="b">b</label>');
    await waitForRender(page);
    const field = frame(page).locator('input[type="text"]');
    await field.click();
    await page.keyboard.press('p');
    await expect(field).toHaveValue('p');
    await expect(pipetteFrame(page)).toHaveCount(0);

    const radios = frame(page).locator('.mes_text input[type="radio"]');
    await radios.nth(0).click();
    await page.keyboard.press('ArrowRight');
    await expect(radios.nth(1)).toBeChecked();
    await page.keyboard.press('p');
    await expect(pipetteFrame(page)).toBeVisible();
});

test('3. a file dropped on the preview opens in the app', async ({ page, context }) => {
    await freshApp(page);
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    const box = (await frame(page).locator('.mes_text').boundingBox())!;
    const at = { x: box.x + 10, y: box.y + 10 };
    const tabs: string[] = [];
    context.on('page', (opened) => tabs.push(opened.url()));
    const cdp = await context.newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
        await cdp.send('Input.dispatchDragEvent', { type, ...at, data: { items: [], files: [publicFile('demo-preset.json')], dragOperationsMask: 1 } });
    }
    await expect(page.getByTestId('loaded-scripts')).toHaveText('demo-preset · 7 scripts');
    expect(tabs).toEqual([]);
});
