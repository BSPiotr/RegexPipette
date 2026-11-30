// Screenshots for the README, made from the public fixtures only. Run with npm run screenshots,
// which saves them in docs/images/. The normal test run skips this file.

import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { frame, freshApp, openFile, pasteText, publicFile, revealRow, waitForRender } from './helpers.ts';

test.skip(process.env.npm_lifecycle_event !== 'screenshots', 'Run with npm run screenshots');

const IMAGES = join(import.meta.dirname, '..', 'docs', 'images');
const runs = (page: Page) => page.evaluate(() => window.__pipette?.runs ?? 0);

test.use({ viewport: { width: 1600, height: 900 } });

async function shot(page: Page, name: string): Promise<void> {
    // The offer to add opened scripts to the library isn't part of the picture.
    const notNow = page.getByRole('region', { name: 'Add to library' }).getByRole('button', { name: 'Not now' });
    if (await notNow.isVisible()) await notNow.click();
    // Let the frame finish fading in, including the status card's 1.5 s delay, and the fonts settle.
    await page.waitForTimeout(2000);
    await page.screenshot({ path: join(IMAGES, name) });
}

test('the main screen: a preset, a chat, and the script editor', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await openFile(page, 'Open regex file', publicFile('demo-pipeline-regex.json'), 'Preset');
    await pasteText(page, '[card]\n- Umbrella: third from the left\n- Weather: light rain\n- Visits: 3\n[/card]\nMx. Vale points to a rack. "Third one from the left..."\n<mood>helpful</mood>');
    await waitForRender(page);
    await (await revealRow(page, 'Card: Rows')).click();
    await expect(frame(page).locator('.custom-card')).toBeVisible();
    await shot(page, 'main-screen.png');
});

test('the pipette with the Element panel and its knobs', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-animation-regex.json'));
    await pasteText(page, 'Vale checks the board. [status: busy]');
    await waitForRender(page);
    const before = await page.evaluate(() => window.__pipette!.renderedRun);
    await page.getByRole('button', { name: 'Pipette' }).click();
    await waitForRender(page, before);
    await expect(frame(page).locator('.mes_text [data-rp-src]').first()).toBeAttached();
    await frame(page).locator('.custom-st-card').click({ position: { x: 3, y: 3 } });
    const element = page.getByRole('region', { name: 'Element' });
    await expect(element.getByTestId('element-tag')).toContainText('st-card');
    await shot(page, 'pipette.png');
});

test('editing a message and comparing variants', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    await page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: /^#2 Mx\. Vale/ }).click();
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    const raw = page.getByTestId('raw-output');
    const original = await raw.inputValue();
    const edit = async (text: string) => {
        const before = await runs(page);
        await raw.fill(text);
        await expect.poll(() => runs(page)).toBeGreaterThan(before);
    };
    await edit(original.replace('</mood>', '<mood>'));
    await page.getByLabel('Variant name').fill('Mood left open');
    await page.getByRole('button', { name: 'Save as variant' }).click();
    await edit(original.replace('<notes>', '<note>'));
    await page.getByLabel('Variant name').fill('Notes tag misspelled');
    await page.getByRole('button', { name: 'Save as variant' }).click();
    await edit(original.replace('</mood>', '<mood>'));
    await expect(page.getByTestId('variants-table')).toBeVisible();
    await shot(page, 'editing-variants.png');
});

test('finding the costly animation in SillyTavern', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-animation-regex.json'));
    const css = Array.from({ length: 6 }, (_, i) => `.dot${i}{display:inline-block;animation:pulse${i} ${1 + i / 4}s ease-in-out infinite}@keyframes pulse${i}{50%{opacity:.3}}`).join('');
    const dots = Array.from({ length: 6 }, (_, i) => `<span class="dot${i}">●</span>`).join(' ');
    await pasteText(page, `Vale checks the board. [status: busy]\n\n<style>${css}</style>${dots}`);
    await waitForRender(page);
    const panel = page.getByRole('region', { name: 'Animations' });
    await panel.getByRole('button', { name: /Animations/ }).click();
    await panel.getByRole('button', { name: 'Find the costly animation' }).click();
    await expect(panel.getByTestId('costly-css')).toBeVisible();
    await shot(page, 'costly-animation.png');
});
