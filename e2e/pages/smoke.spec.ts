// The production build under the GitHub Pages path: the app loads, a public fixture opens, and
// the preview renders. Run with npm run test:pages.

import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { frame, openFile, pasteText, publicFile, waitForRender } from '../helpers.ts';

test('11. the GitHub Pages build loads, opens a public fixture, and renders the preview', async ({ page }) => {
    const failed: string[] = [];
    page.on('response', (r) => {
        if (r.status() >= 400) failed.push(`${r.status()} ${r.url()}`);
    });
    page.on('pageerror', (e) => failed.push(e.message));
    await page.goto('./');
    await expect(page).toHaveURL(/\/RegexPipette\/$/);
    await expect(page.getByRole('banner')).toContainText('Regex Pipette');
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    // The worker, the fonts, and the frame's styles load from under /RegexPipette/.
    await expect(frame(page).locator('.mes_text')).toContainText('Thanks!');
    await expect(page.getByTestId('loaded-scripts')).toContainText('7 scripts');
    expect(failed).toEqual([]);
});

test('12. a link in the address opens under the GitHub Pages path', async ({ page }) => {
    await page.route('https://raw.githubusercontent.com/**', (route) =>
        route.fulfill({ body: readFileSync(publicFile('demo-preset.json')), headers: { 'access-control-allow-origin': '*' } }),
    );
    await page.goto('./?preset=https://github.com/o/r/blob/main/demo-preset.json');
    await expect(page.getByTestId('loaded-scripts')).toHaveText('demo-preset · 7 scripts');
    await expect(page).toHaveURL(/\/RegexPipette\/$/);
});

test('13. a tab left open keeps working after an update removes the old files', async ({ page }) => {
    await page.goto('./');
    await pasteText(page, 'first message');
    await expect(frame(page).locator('.mes_text')).toContainText('first message');
    await page.getByLabel('Open regex file', { exact: true }).setInputFiles({
        name: 'slow.json',
        mimeType: 'application/json',
        buffer: Buffer.from(
            JSON.stringify({ scriptName: 'slow', findRegex: '/(a+)+$/g', replaceString: 'y', trimStrings: [], placement: [2], markdownOnly: true, substituteRegex: 0 }),
        ),
    });
    await page.getByRole('dialog', { name: 'Choose a source' }).getByRole('button', { name: 'Global', exact: true }).click();
    // GitHub Pages serves only the newest build, so the old build's files give a 404.
    await page.route('**/assets/**', (route) => route.fulfill({ status: 404, body: 'gone' }));
    // Each timeout ends a worker, so these need new ones.
    for (const text of [`one ${'a'.repeat(40)}!`, `two ${'a'.repeat(40)}!`, `three ${'a'.repeat(40)}!`, 'last message']) {
        await pasteText(page, text);
        await expect(frame(page).locator('.mes_text')).toContainText(text, { timeout: 15_000 });
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
});
