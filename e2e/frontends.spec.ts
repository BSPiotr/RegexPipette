// Files from Lumiverse and Tavo open, show what differs from SillyTavern, and export as SillyTavern files.

import { expect, test, type Page } from '@playwright/test';
import { freshApp, openFile, publicFile, scriptRow } from './helpers.ts';

async function exportMenu(page: Page) {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    return page.getByRole('menu', { name: 'Export' });
}

test('1. a Lumiverse preset opens with a notice, marked scripts, and a SillyTavern suite export', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('lumiverse-preset.json'));
    await expect(page.getByTestId('loaded-scripts')).toHaveText('lumiverse-preset · 2 scripts');

    const notice = page.getByTestId('conversion-notice');
    await expect(notice).toContainText("lumiverse-preset is a Lumiverse file. The preview runs its scripts with SillyTavern's rules.");
    await expect(notice).toContainText('1 script is marked where Lumiverse differs.');
    // SillyTavern's notice about allowing preset scripts is for SillyTavern presets only.
    await expect(page.getByText('SillyTavern runs these scripts only after you allow this preset.')).toHaveCount(0);

    await scriptRow(page, 'Old SillyTavern script').click();
    const warnings = page.getByRole('list', { name: 'Warnings' });
    await expect(warnings).toContainText('Lumiverse gives a SillyTavern script with no flags the flags `gi` when it imports it.');
    await expect(warnings).toContainText('Lumiverse drops the slash command placement');
    await scriptRow(page, 'Mood badge').click();
    await expect(page.getByRole('list', { name: 'Warnings' })).toHaveCount(0);

    const menu = await exportMenu(page);
    const fullPreset = menu.getByRole('menuitem', { name: 'Full preset' });
    await expect(fullPreset).toBeDisabled();
    await expect(fullPreset).toHaveAttribute('title', 'Full preset writes SillyTavern presets only. Export the Lumiverse scripts with Suite.');
    await menu.getByRole('menuitem', { name: 'Suite' }).click();
    const dialog = page.getByRole('dialog', { name: 'Review changes' });
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export', exact: true }).click()]);
    const text = await download.createReadStream().then(async (stream) => {
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(chunk as Buffer);
        return Buffer.concat(chunks).toString('utf8');
    });
    const scripts = JSON.parse(text) as { scriptName: string; findRegex: string }[];
    expect(scripts.map((s) => s.scriptName)).toEqual(['Mood badge', 'Old SillyTavern script']);
    expect(scripts[1]!.findRegex).toBe('/OOC:.*$/gi');
});

test('2. a Lumiverse regex file marks the scripts that work differently there', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('lumiverse-regex.json'));
    await expect(page.getByTestId('conversion-notice')).toContainText('2 scripts are marked where Lumiverse differs.');
    await scriptRow(page, 'Name tag with trim').click();
    const warnings = page.getByRole('list', { name: 'Warnings' });
    await expect(warnings).toContainText('This script can work differently in Lumiverse.');
    await expect(warnings).toContainText('Lumiverse removes trim strings from the whole result.');
});

test('3. a Tavo regex group opens and says its format is unconfirmed', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('tavo-regex.json'));
    await expect(page.getByTestId('loaded-scripts')).toHaveText('tavo-regex · 3 scripts');
    await expect(page.getByTestId('conversion-notice')).toContainText("hasn't been checked against a Tavo export yet.");
    await page.getByTestId('conversion-notice').getByRole('button', { name: 'Close' }).click();
    await expect(page.getByTestId('conversion-notice')).toHaveCount(0);
});

test('4. a SillyTavern script with no trimStrings field opens in the editor', async ({ page }) => {
    await freshApp(page);
    const script = { scriptName: 'Bare', findRegex: '/x/g', replaceString: 'y' };
    await page.getByLabel('Open regex file', { exact: true }).setInputFiles({ name: 'bare.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(script)) });
    await page.getByRole('dialog', { name: 'Choose a source' }).getByRole('button', { name: 'Global', exact: true }).click();
    await scriptRow(page, 'Bare').click();
    await page.getByRole('tab', { name: 'Settings' }).click();
    await expect(page.getByLabel('Trim Out')).toHaveValue('');
    await expect(page.getByTestId('loaded-scripts')).toHaveText('bare · 1 script');
});
