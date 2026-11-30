// Phase 7: message editing, Run edit scripts, and variants.

import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { bridePreset, fluxChat, frame, freshApp, openFile, publicFile, waitForRender } from './helpers.ts';

const raw = (page: Page) => page.getByTestId('raw-output');
const messages = (page: Page) => page.getByRole('region', { name: 'Messages' });
const variants = (page: Page) => page.getByRole('region', { name: 'Variants' });

/** Finished runs so far. Saved and Prompt render no frame, so the tests wait on runs. */
const runs = (page: Page) => page.evaluate(() => window.__pipette?.runs ?? 0);

async function waitForRun(page: Page, after: number): Promise<void> {
    await expect.poll(() => runs(page), { timeout: 20_000 }).toBeGreaterThan(after);
}

/** Picks the message whose list row starts with `label`, such as `#2 Mx. Vale`. */
async function pickMessage(page: Page, label: string): Promise<void> {
    const button = messages(page).getByRole('button', { name: new RegExp(`^${label}`) });
    if ((await button.getAttribute('aria-current')) === 'true') return;
    const before = await runs(page);
    await button.click();
    await waitForRun(page, before);
}

/** Opens the demo preset and chat, on Mx. Vale's reply with a <mood> tag, message 2. */
async function openDemo(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    await pickMessage(page, '#2 Mx. Vale');
}

/** Shows the Raw view next to the preview. */
async function showSplit(page: Page): Promise<void> {
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    await expect(page.getByTestId('split-raw')).toBeVisible();
}

/** Replaces the Raw text and waits for the preview to show the result. */
async function editRaw(page: Page, text: string): Promise<void> {
    const before = await runs(page);
    await raw(page).fill(text);
    await waitForRun(page, before);
}

test.describe('editing the demo chat', () => {
    test('1. editing a message updates the preview, and the chat file in memory stays the same', async ({ page }) => {
        await openDemo(page);
        const fileText = readFileSync(publicFile('demo-chat.jsonl'), 'utf8');
        await expect.poll(() => page.evaluate(() => window.__pipette?.chatFileText)).toBe(fileText);
        await showSplit(page);
        await expect(raw(page)).toHaveValue(/<mood>/);
        await expect(frame(page).locator('.mes_text')).not.toContainText('sleepy');
        const original = await raw(page).inputValue();
        await editRaw(page, original.replace(/<mood>\w+<\/mood>/, '<mood>sleepy</mood>'));
        await expect(frame(page).locator('.mes_text')).toContainText('sleepy');
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(1);
        await expect(page.getByTestId('raw-edited')).toBeVisible();
        expect(await page.evaluate(() => window.__pipette?.chatFileText)).toBe(fileText);
        // The message list still shows the text from the file.
        await expect(messages(page).locator('.first-line').last()).not.toContainText('sleepy');
        // Edits survive a reload.
        await page.reload();
        await waitForRender(page);
        await expect(frame(page).locator('.mes_text')).toContainText('sleepy');
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(1);
    });

    test('3. Reset message restores the original text and clears Edited, and Clear session removes edits', async ({ page }) => {
        await openDemo(page);
        await showSplit(page);
        const original = await raw(page).inputValue();
        await editRaw(page, original + '\nMore text.');
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(1);
        const before = await runs(page);
        await page.getByRole('button', { name: 'Reset message' }).click();
        await waitForRun(page, before);
        await expect(raw(page)).toHaveValue(original);
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Reset message' })).toBeDisabled();
        // Typing the file's text back is no edit either.
        await editRaw(page, original + 'x');
        await editRaw(page, original);
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(0);
        await editRaw(page, original + 'x');
        await page.getByRole('button', { name: 'Clear session' }).click();
        await openFile(page, 'Open preset', publicFile('demo-preset.json'));
        await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
        await waitForRender(page);
        await expect(messages(page).getByTestId('message-edited')).toHaveCount(0);
    });

    test('Run edit scripts runs the Run On Edit scripts on an edited message before the display scripts', async ({ page }) => {
        await openDemo(page);
        await showSplit(page);
        await editRaw(page, 'Mx. Vale nods. [mood: calm]');
        // The chat is saved text, so the permanent Mood: Save tag doesn't run in Display.
        await expect(frame(page).locator('.mes_text')).toContainText('[mood: calm]');
        const before = await runs(page);
        await messages(page).getByLabel('Run edit scripts').check();
        await waitForRun(page, before);
        await expect(frame(page).locator('.mes_text')).not.toContainText('[mood: calm]');
        await expect(frame(page).locator('.mes_text')).toContainText('calm');
        // A message without an edit runs as before.
        await pickMessage(page, '#1 Rin');
        await expect(page.getByTestId('raw-edited')).toHaveCount(0);
    });

    test('5. the Variants table highlights a script that matches in the original and drops to 0 in a variant', async ({ page }) => {
        await openDemo(page);
        await showSplit(page);
        const original = await raw(page).inputValue();
        await editRaw(page, original.replace('</mood>', '<mood>'));
        await page.getByLabel('Variant name').fill('Mood left open');
        await page.getByRole('button', { name: 'Save as variant' }).click();
        await editRaw(page, original + '\nOne more line.');
        await page.getByLabel('Variant name').fill('Extra line');
        await page.getByRole('button', { name: 'Save as variant' }).click();
        const table = variants(page).getByTestId('variants-table');
        await expect(table).toBeVisible();
        await expect(table.locator('th')).toHaveText(['Script', 'Original', 'Mood left open', 'Extra line']);
        const badge = table.locator('[data-testid="variant-row"][data-name="Mood: Badge"]');
        await expect(badge.locator('td')).toHaveText(['Mood: Badge', '1', '0', '1']);
        await expect(badge.locator('td[data-dropped]')).toHaveCount(1);
        await expect(badge.locator('td').nth(2)).toHaveAttribute('data-dropped', '');
        await expect(table.locator('td[data-dropped]')).toHaveCount(1);
        // Clicking the cell shows that variant with the script open.
        const before = await runs(page);
        await badge.locator('td').nth(2).getByRole('button').click();
        await waitForRun(page, before);
        await expect(raw(page)).toHaveValue(original.replace('</mood>', '<mood>'));
        await expect(page.getByRole('region', { name: 'Script editor' }).getByLabel('Script Name')).toHaveValue('Mood: Badge');
        await expect(table.locator('th[aria-current="true"]')).toHaveText('Mood left open');
        // Variants are kept with the session.
        await page.reload();
        await waitForRender(page);
        await expect(variants(page).getByTestId('variant')).toHaveCount(2);
    });

    test('Use as sample copies a variant into a library entry', async ({ page }) => {
        await openDemo(page);
        await showSplit(page);
        const original = await raw(page).inputValue();
        await editRaw(page, original + '\nSample line.');
        await page.getByLabel('Variant name').fill('For the library');
        await page.getByRole('button', { name: 'Save as variant' }).click();
        const select = variants(page).getByLabel('Library entry');
        await expect(select).toBeVisible();
        const name = (await select.locator('option:checked').textContent())!;
        await variants(page).getByRole('button', { name: 'Use as sample' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'sample text' })).toContainText(`The sample text of ${name} is now For the library.`);
        await page.getByRole('tab', { name: 'Library' }).click();
        await page.getByRole('region', { name: 'Library' }).getByText(name, { exact: true }).first().click();
        await page.getByRole('region', { name: 'Library' }).getByRole('button', { name: 'Edit' }).click();
        await expect(page.getByRole('region', { name: 'Library' }).getByLabel('Sample text')).toHaveValue(original + '\nSample line.');
    });
});

test.describe('editing the Bride capture message', () => {
    test.skip(!bridePreset || !fluxChat, 'examples/private has no Bride preset or Flux chat');

    test('2. removing the # from Day #2 fills the day badge', async ({ page }) => {
        await freshApp(page);
        await openFile(page, 'Open preset', bridePreset!);
        await openFile(page, 'Open chat', fluxChat!);
        await waitForRender(page);
        await pickMessage(page, '#6 Flux');
        const day = frame(page).locator('.custom-ffs-day').first();
        await expect(day).toBeAttached();
        await expect(day).toHaveText('');
        await showSplit(page);
        const text = await raw(page).inputValue();
        expect(text).toContain('Day #2');
        await editRaw(page, text.replace('Day #2', 'Day 2'));
        await expect(frame(page).locator('.custom-ffs-day').first()).toHaveText(/2/);
    });

    test('4. Run edit scripts applies Bride\'s Run On Edit scripts to an edited user message', async ({ page }) => {
        await freshApp(page);
        await openFile(page, 'Open preset', bridePreset!);
        await openFile(page, 'Open chat', fluxChat!);
        await waitForRender(page);
        // Api's last message.
        await pickMessage(page, '#5 Api');
        await page.getByRole('button', { name: 'Saved', exact: true }).click();
        await showSplit(page);
        await editRaw(page, '  Flux pads over.$$$Then sits.  ');
        // FF6 Impersonate - $$ to a space, and the trim script, run on an edit.
        const output = page.getByTestId('split-modified').getByTestId('modified-output');
        const before = await runs(page);
        await messages(page).getByLabel('Run edit scripts').check();
        await waitForRun(page, before);
        await expect(output).toHaveText('Flux pads over. Then sits.');
    });
});
