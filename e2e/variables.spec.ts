// Phase 7: the Variable writes list, Keep these values, and the warning for display scripts
// that write variables.

import { expect, test, type Page } from '@playwright/test';
import { frame, freshApp, openFile, publicFile, revealRow, waitForRender } from './helpers.ts';

const runs = (page: Page) => page.evaluate(() => window.__pipette?.runs ?? 0);
const variables = (page: Page) => page.getByRole('region', { name: 'Variables' });
const writes = (page: Page) => variables(page).getByTestId('variable-write');

/** The demo chat with the variable scripts, on Mx. Vale's reply with this text. */
async function openWithText(page: Page, text: string): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await openFile(page, 'Open regex file', publicFile('demo-variables-regex.json'));
    await waitForRender(page);
    await page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: /^#2 Mx\. Vale/ }).click();
    await page.getByRole('button', { name: 'Split', exact: true }).click();
    const before = await runs(page);
    await page.getByTestId('raw-output').fill(text);
    await expect.poll(() => runs(page)).toBeGreaterThan(before);
}

test('9. a display script with {{setvar}} shows its write and the warning, and Keep these values carries it into the next run', async ({ page }) => {
    await openWithText(page, 'Mx. Vale looks outside. [weather: sunny]');
    await expect(frame(page).locator('.custom-weather')).toHaveText('Weather: sunny');
    await page.getByRole('tab', { name: 'Variables' }).click();
    await expect(writes(page)).toHaveCount(1);
    const write = writes(page).first();
    await expect(write).toHaveAttribute('data-name', 'weather');
    await expect(write.getByTestId('write-values')).toHaveText('"light rain" → "sunny"');
    await expect(write).toContainText('Weather: Note');
    // The chat variable is as loaded: writes last for one run.
    await expect(variables(page).getByLabel('weather', { exact: true })).toHaveValue('light rain');

    await (await revealRow(page, 'Weather: Note')).click();
    const warning = page.getByRole('region', { name: 'Script editor' }).locator('[data-warning="display-variable-write"]');
    await expect(warning).toContainText('SillyTavern runs this script every time the message renders, so this variable changes on every render.');
    await expect(warning).toContainText('weather (chat variable, setvar)');

    const before = await runs(page);
    await variables(page).getByRole('button', { name: 'Keep these values' }).click();
    await expect(variables(page).getByLabel('weather', { exact: true })).toHaveValue('sunny');
    await expect.poll(() => runs(page)).toBeGreaterThan(before);
    // The next run starts from the kept value.
    await expect(writes(page).first().getByTestId('write-values')).toHaveText('"sunny" → "sunny"');
});

test('10. typing 10 characters in a message whose script uses {{addvar}} adds once', async ({ page }) => {
    await openWithText(page, 'Mx. Vale counts. <visit>');
    await expect(frame(page).locator('.custom-visits')).toHaveText('Visit 4');
    const raw = page.getByTestId('raw-output');
    await raw.focus();
    await page.keyboard.press('End');
    const before = await runs(page);
    await raw.pressSequentially(' and again', { delay: 30 });
    await expect(raw).toHaveValue('Mx. Vale counts. <visit> and again');
    await expect.poll(() => runs(page)).toBeGreaterThan(before);
    await expect(frame(page).locator('.mes_text')).toContainText('and again');
    await expect(frame(page).locator('.custom-visits')).toHaveText('Visit 4');
    await page.getByRole('tab', { name: 'Variables' }).click();
    await expect(writes(page)).toHaveCount(1);
    await expect(writes(page).first().getByTestId('write-values')).toHaveText('"3" → "4"');
    await expect(variables(page).getByLabel('visits', { exact: true })).toHaveValue('3');
});
