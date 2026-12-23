// Files opened from the app's address and from `Open link`. Every request is routed, so no test
// needs the network.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { frame, freshApp, openFile, publicFile, scriptRow, waitForRender } from './helpers.ts';

const HOST = 'https://files.example';
const PRESET = `${HOST}/demo-preset.json`;
const REGEX = `${HOST}/demo-regex.json`;
const CHAT = `${HOST}/demo-chat.jsonl`;

/** Serves the public examples from another site, and counts the requests for each file. */
async function serveFiles(page: Page, delays: Record<string, number> = {}): Promise<Map<string, number>> {
    const requests = new Map<string, number>();
    await page.route(`${HOST}/**`, async (route) => {
        const name = decodeURIComponent(new URL(route.request().url()).pathname.slice(1));
        requests.set(name, (requests.get(name) ?? 0) + 1);
        if (delays[name]) await new Promise((done) => setTimeout(done, delays[name]));
        const headers = { 'access-control-allow-origin': '*' };
        if (name.startsWith('missing')) return route.fulfill({ status: 404, headers });
        await route.fulfill({ body: readFileSync(publicFile(name)), headers, contentType: 'text/plain' });
    });
    return requests;
}

const address = (params: Record<string, string>) => `/?${Object.entries(params).map(([k, v]) => `${k}=${v}`).join('&')}`;
const loaded = (page: Page) => page.getByTestId('loaded-scripts');
const errors = (page: Page) => page.getByTestId('link-errors');
const expectCleanAddress = (page: Page) => expect.poll(() => new URL(page.url()).search).toBe('');

test('1. a preset and a chat open from one address, each requested once', async ({ page }) => {
    await freshApp(page);
    // The chat arrives first, and still opens after the preset.
    const requests = await serveFiles(page, { 'demo-preset.json': 500 });
    await page.goto(address({ chat: CHAT, preset: PRESET }));
    await expect(page.getByTestId('links-loading')).toContainText('Downloading demo-preset.json');
    await expect(loaded(page)).toHaveText('demo-preset · 7 scripts');
    await waitForRender(page);
    await expect(frame(page).locator('.mes_text')).toContainText('Thanks!');
    await expect(page.getByRole('region', { name: 'Add to library' })).toBeVisible();
    await expect(page.getByTestId('links-loading')).toHaveCount(0);
    await expectCleanAddress(page);
    expect([...requests]).toEqual(expect.arrayContaining([['demo-preset.json', 1], ['demo-chat.jsonl', 1]]));
    await expect(errors(page)).toHaveCount(0);
});

test('2. a preset, a regex file, and a chat all stay, and the regex file asks for its source', async ({ page }) => {
    await freshApp(page);
    await serveFiles(page);
    await page.goto(address({ preset: PRESET, regex: REGEX, chat: CHAT }));
    const dialog = page.getByRole('dialog', { name: 'Choose a source' });
    await expect(dialog).toBeVisible();
    // The chat waits for the answer, and the address keeps its links until everything is open.
    await expect(page.getByText('Mx. Vale', { exact: true })).toHaveCount(0);
    expect(new URL(page.url()).search).not.toBe('');
    await dialog.getByRole('button', { name: 'Global', exact: true }).click();
    await expect(loaded(page)).toContainText('demo-preset, demo-regex');
    await waitForRender(page);
    await expect(frame(page).locator('.mes_text')).toContainText('Thanks!');
    await expectCleanAddress(page);
});

test('3. a failed link is named, and the good one still opens', async ({ page }) => {
    await freshApp(page);
    await serveFiles(page);
    await page.goto(address({ preset: `${HOST}/missing%20preset.json`, chat: CHAT }));
    await waitForRender(page);
    await expect(frame(page).locator('.mes_text')).toContainText('Thanks!');
    // The finished run clears other errors, and this one stays.
    await expect(errors(page)).toContainText("missing preset.json didn't open.");
    await expect(errors(page)).toContainText('error 404');
    await expectCleanAddress(page);
    await errors(page).getByRole('button', { name: 'Close' }).click();
    await expect(errors(page)).toHaveCount(0);
});

test('4. a server that blocks other sites is named as the cause', async ({ page }) => {
    await freshApp(page);
    await page.route('https://blocked.example/**', (route) =>
        route.fulfill({ body: '{}', headers: { 'access-control-allow-origin': 'https://elsewhere.example' } }),
    );
    await page.route('https://down.example/**', (route) => route.abort('connectionrefused'));
    await page.goto(address({ preset: 'https://blocked.example/a.json', chat: 'https://down.example/b.jsonl' }));
    await expect(errors(page)).toContainText('blocked.example blocks other sites from reading this file.');
    await expect(errors(page)).toContainText("The browser couldn't read from down.example.");
    await expectCleanAddress(page);
});

test('5. a reload after loading keeps an edit', async ({ page }) => {
    await freshApp(page);
    const requests = await serveFiles(page);
    await page.goto(address({ preset: PRESET, chat: CHAT }));
    await expectCleanAddress(page);
    await scriptRow(page, 'Mood: Badge').getByRole('switch').click();
    await expect(page.getByTestId('unexported')).toHaveText('1 not exported');
    // The session is saved after a short pause.
    await page.waitForTimeout(500);
    await page.reload();
    await expect(page.getByTestId('unexported')).toHaveText('1 not exported');
    await expect(scriptRow(page, 'Mood: Badge').getByRole('switch')).not.toBeChecked();
    expect(requests.get('demo-preset.json')).toBe(1);
});

test('6. a linked preset asks before it replaces edits in the restored session', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await scriptRow(page, 'Mood: Badge').getByRole('switch').click();
    await expect(page.getByTestId('unexported')).toHaveText('1 not exported');
    await page.waitForTimeout(500);
    await serveFiles(page);
    await page.goto(address({ preset: PRESET, chat: CHAT }));
    const prompt = page.getByRole('dialog', { name: 'Unsaved changes' });
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    // The edits stay, and the chat after it opens.
    await waitForRender(page);
    await expect(frame(page).locator('.mes_text')).toContainText('Thanks!');
    await expect(page.getByTestId('unexported')).toHaveText('1 not exported');
    await expectCleanAddress(page);
});

test('7. Open link detects the kind, reads GitHub page links, and rejects other addresses', async ({ page }) => {
    await freshApp(page);
    await page.route('https://raw.githubusercontent.com/o/r/main/My%20preset.json', (route) =>
        route.fulfill({ body: readFileSync(publicFile('demo-preset.json')), headers: { 'access-control-allow-origin': '*' } }),
    );
    await page.getByRole('button', { name: 'Open link' }).click();
    const dialog = page.getByRole('dialog', { name: 'Open link' });
    await dialog.getByLabel('Link', { exact: true }).fill('http://example.com/a.json');
    await dialog.getByRole('button', { name: 'Open' }).click();
    await expect(dialog.getByRole('alert')).toHaveText('A link must start with https://.');
    await dialog.getByLabel('Link', { exact: true }).fill('https://github.com/o/r/blob/main/My%20preset.json');
    await dialog.getByLabel('Link', { exact: true }).press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(loaded(page)).toHaveText('My preset · 7 scripts');
});
