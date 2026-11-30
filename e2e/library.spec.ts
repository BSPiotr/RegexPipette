// End-to-end tests for phase 4: the library, export, and the unsaved-changes prompt.
// Tests that use Bride, the Flux chat, or Sola skip when examples/private/ is missing.

import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Download, type Locator, type Page } from '@playwright/test';
import { PRIVATE_DIR } from '../tests/helpers.ts';
import { bridePreset, fluxChat, freshApp, openFile, pasteText, publicFile, revealRow, scriptRow, solaPreset, waitForRender } from './helpers.ts';

const hasBride = !!bridePreset && !!fluxChat;
const STARTER_COUNT = 15;

async function readDownload(download: Download): Promise<string> {
    return readFileSync((await download.path())!, 'utf8');
}

/** Opens Export, picks an option, and returns the review dialog. */
async function openExport(page: Page, option: string): Promise<Locator> {
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    await page.getByRole('menuitem', { name: option }).click();
    const dialog = page.getByRole('dialog', { name: 'Review changes' });
    await expect(dialog).toBeVisible();
    return dialog;
}

/** Presses Export in the review dialog and returns the file's text. */
async function exportFile(page: Page, dialog: Locator): Promise<{ name: string; text: string }> {
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export', exact: true }).click()]);
    return { name: download.suggestedFilename(), text: await readDownload(download) };
}

async function openLibrary(page: Page): Promise<void> {
    await page.getByRole('tab', { name: 'Library' }).click();
    await expect(page.getByTestId('library-entry').first()).toBeVisible();
}

const libraryEntry = (page: Page, name: string) => page.locator(`[data-testid="library-entry"][data-name="${name}"]`);

function changedLines(a: string, b: string): number {
    const x = a.split('\n');
    const y = b.split('\n');
    expect(y.length).toBe(x.length);
    return x.filter((line, i) => line !== y[i]).length;
}

test('1. a suite exported with no edits is the loaded file, byte for byte', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-regex-array.json'));
    const dialog = await openExport(page, 'Suite');
    await expect(dialog.getByTestId('review-summary')).toHaveText('Suite: No changes');
    const file = await exportFile(page, dialog);
    expect(file.name).toBe('demo-regex-array (edited).json');
    expect(file.text).toBe(readFileSync(publicFile('demo-regex-array.json'), 'utf8'));
});

test('2. turning off one script and exporting Full preset changes exactly one line', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await scriptRow(page, 'Mood: Badge').getByRole('switch').click();
    const dialog = await openExport(page, 'Full preset');
    await expect(dialog.getByTestId('review-summary')).toHaveText('Full preset: 1 change in 1 script');
    // The switch shows as the list shows it, never as SillyTavern's inverted `disabled` field.
    await expect(dialog.locator('.review-field')).toHaveText('On On → Off');
    await expect(dialog.getByTestId('review-script')).not.toContainText(/disabled/i);
    const file = await exportFile(page, dialog);
    expect(file.name).toBe('demo-preset (edited).json');
    expect(changedLines(readFileSync(publicFile('demo-preset.json'), 'utf8'), file.text)).toBe(1);
});

test('2b. Bride exported with no edits is byte for byte the same, and one toggle changes one line', async ({ page }) => {
    test.skip(!bridePreset, 'examples/private has no Bride preset');
    await freshApp(page);
    await openFile(page, 'Open preset', bridePreset!);
    const original = readFileSync(bridePreset!, 'utf8');
    let dialog = await openExport(page, 'Full preset');
    expect((await exportFile(page, dialog)).text).toBe(original);
    const row = await revealRow(page, 'FF6a5 Ledger: Rows');
    await row.getByRole('switch').click();
    dialog = await openExport(page, 'Full preset');
    expect(changedLines(original, (await exportFile(page, dialog)).text)).toBe(1);
});

test('3. a moved script appears as a move in Review changes, and the export has the new order', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-regex-array.json'));
    await scriptRow(page, 'Mood: Save tag').click();
    await page.keyboard.press('Alt+ArrowDown');
    const dialog = await openExport(page, 'Suite');
    await expect(dialog.getByTestId('review-summary')).toHaveText('Suite: 1 change in 1 script');
    const moved = dialog.locator('[data-testid="review-script"][data-name="Mood: Save tag"]');
    await expect(moved.getByTestId('review-move')).toHaveText('Moved from #0 to #1');
    const file = await exportFile(page, dialog);
    expect((JSON.parse(file.text) as { scriptName: string }[]).map((s) => s.scriptName)).toEqual(['Mood: Badge', 'Mood: Save tag']);
});

test('4. Add all on Bride adds its scripts, and adding Bride again adds nothing', async ({ page }) => {
    test.skip(!bridePreset, 'examples/private has no Bride preset');
    await freshApp(page);
    await openFile(page, 'Open preset', bridePreset!);
    const offer = page.getByRole('region', { name: 'Add to library' });
    await expect(offer).toContainText(/^Add 39 scripts from Frankenstein's Bride_Beta_2 to your library\?/);
    await offer.getByRole('button', { name: 'Add all' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Added' })).toHaveText(/^Added 39 scripts in \d+ entries\.$/);
    await openLibrary(page);
    const count = await page.getByTestId('library-entry').count();
    expect(count).toBeGreaterThan(STARTER_COUNT);

    await openFile(page, 'Open preset', bridePreset!);
    await offer.getByRole('button', { name: 'Add all' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Added' })).toHaveText('Added nothing. 39 scripts were already in your library.');
    await expect(page.getByTestId('library-entry')).toHaveCount(count);
});

test('4b. Choose adds a group as a bundle and single scripts on their own', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await page.getByRole('region', { name: 'Add to library' }).getByRole('button', { name: 'Choose' }).click();
    const dialog = page.getByRole('dialog', { name: 'Choose scripts for the library' });
    await dialog.getByRole('button', { name: 'Clear all' }).click();
    await dialog.getByRole('checkbox', { name: /Mood/ }).first().check();
    await dialog.getByRole('checkbox', { name: 'Debug: Show raw tags' }).check();
    await dialog.getByRole('button', { name: 'Add 3 scripts' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Added' })).toHaveText('Added 3 scripts in 2 entries.');
    await openLibrary(page);
    await expect(libraryEntry(page, 'Mood')).toContainText('2 scripts');
    await expect(libraryEntry(page, 'Debug: Show raw tags')).toBeVisible();
});

test('5. a bundle dragged from the library inserts its scripts in order, with new IDs', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-pipeline-regex.json'), 'Preset');
    await pasteText(page, 'Mara walked on.\n\n<details><summary>Tracker</summary>\nLocation: North road\nMood: wary\n</details>');
    await waitForRender(page);
    await openLibrary(page);

    const handle = libraryEntry(page, 'Tracker card').locator('.drag-handle');
    const target = scriptRow(page, 'Card: Badge');
    const a = (await handle.boundingBox())!;
    const b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 60, b.y + 6, { steps: 10 });
    await page.mouse.move(b.x + 62, b.y + 4, { steps: 2 });
    await expect(page.getByTestId('drag-preview')).toContainText(/Matches here: [1-9]/);
    await page.mouse.up();

    const names = await page.getByTestId('script-row').evaluateAll((rows) =>
        rows
            .map((r) => ({ name: r.getAttribute('data-name') ?? '', top: parseFloat((r as HTMLElement).style.top) }))
            .sort((x, y) => x.top - y.top)
            .map((r) => r.name),
    );
    expect(names).toEqual(['Card: Frame', 'Card: Rows', 'Tracker: card', 'Tracker: rows', 'Card: Badge', 'Color: Quote']);

    // The inserted rows stay selected, so Selected scripts exports them.
    const dialog = await openExport(page, 'Selected scripts');
    const file = await exportFile(page, dialog);
    const scripts = JSON.parse(file.text) as { id: string; scriptName: string }[];
    expect(scripts.map((s) => s.scriptName)).toEqual(['Tracker: card', 'Tracker: rows']);
    const starter = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'library', 'starter.json'), 'utf8')) as {
        entries: { name: string; scripts: { id: string }[] }[];
    };
    const original = starter.entries.find((e) => e.name === 'Tracker card')!.scripts.map((s) => s.id);
    for (const s of scripts) expect(original).not.toContain(s.id);
    expect(new Set(scripts.map((s) => s.id)).size).toBe(2);
});

test('5b. Add to pipeline inserts after the open script', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-pipeline-regex.json'), 'Preset');
    await scriptRow(page, 'Card: Frame').click();
    await openLibrary(page);
    await libraryEntry(page, 'Color quoted dialogue').getByRole('button').click();
    await page.getByRole('button', { name: 'Add to pipeline' }).click();
    await expect(scriptRow(page, 'Dialogue: color')).toHaveClass(/open/);
});

/** Removes every library entry and keeps the first-run flag, so the starter library stays out. */
async function emptyLibrary(page: Page): Promise<void> {
    await page.evaluate(
        () =>
            new Promise<void>((resolve, reject) => {
                const request = indexedDB.open('regex-pipette-library', 1);
                request.onsuccess = () => {
                    const db = request.result;
                    const tx = db.transaction('entries', 'readwrite');
                    tx.objectStore('entries').clear();
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onerror = () => reject(tx.error);
                };
                request.onerror = () => reject(request.error);
            }),
    );
    await page.reload();
}

test('6. a library pack exported and imported into an empty library gives the same entries', async ({ page }) => {
    await freshApp(page);
    await openLibrary(page);
    const [first] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export library' }).click()]);
    const pack = await readDownload(first);
    const path = (await first.path())!;
    expect(JSON.parse(pack).entries).toHaveLength(STARTER_COUNT);

    await emptyLibrary(page);
    await page.getByRole('tab', { name: 'Library' }).click();
    await expect(page.getByTestId('library-entry')).toHaveCount(0);
    await page.getByLabel('Import to library', { exact: true }).setInputFiles({ name: 'pack.json', mimeType: 'application/json', buffer: readFileSync(path) });
    await expect(page.getByTestId('library-entry')).toHaveCount(STARTER_COUNT);
    const [second] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export library' }).click()]);
    expect(JSON.parse(await readDownload(second))).toEqual(JSON.parse(pack));
});

test('7. the starter library loads on first run, and Restore starter library brings back a deleted entry', async ({ page }) => {
    await freshApp(page);
    await openLibrary(page);
    await expect(page.getByTestId('library-entry')).toHaveCount(STARTER_COUNT);
    await libraryEntry(page, 'Letter prop').getByRole('button').click();
    await page.getByTestId('library-detail').getByRole('button', { name: 'Delete' }).click();
    await page.getByRole('alertdialog', { name: 'Delete entry' }).getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByTestId('library-entry')).toHaveCount(STARTER_COUNT - 1);
    await expect(libraryEntry(page, 'Letter prop')).toHaveCount(0);
    await page.getByRole('button', { name: 'Restore starter library' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Restored' })).toHaveText('Restored 1 starter entry.');
    await expect(libraryEntry(page, 'Letter prop')).toBeVisible();
});

test('7b. search, tags, Edit, and the preview work on a starter entry', async ({ page }) => {
    await freshApp(page);
    await openLibrary(page);
    await page.getByLabel('Search the library').fill('phone');
    await expect(page.getByTestId('library-entry')).toHaveCount(1);
    await page.getByLabel('Search the library').fill('');
    await page.getByLabel('Tag').selectOption('bundle');
    await expect(page.getByTestId('library-entry')).toHaveCount(2);
    await page.getByLabel('Tag').selectOption('');
    await libraryEntry(page, 'Scene header chips').getByRole('button').click();
    const preview = page.frameLocator('iframe[title="Library preview"]');
    await expect(preview.locator('.custom-pp-chip')).toHaveCount(3);
    await page.getByTestId('library-detail').getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('form', { name: 'Edit entry' }).getByLabel('Name').fill('Scene chips');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(libraryEntry(page, 'Scene chips')).toBeVisible();
});

test('8. the unsaved-changes prompt appears before opening another preset, and Export first opens the review', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await scriptRow(page, 'Mood: Badge').getByRole('switch').click();
    await expect(page.getByTestId('unexported')).toHaveText('1 not exported');
    await page.getByLabel('Open preset', { exact: true }).setInputFiles(publicFile('demo-preset.json'));
    const prompt = page.getByRole('dialog', { name: 'Unsaved changes' });
    await expect(prompt).toHaveText(/You have changes to 1 script that isn't exported\. Open anyway\?/);
    await prompt.getByRole('button', { name: 'Cancel' }).click();
    await expect(prompt).toBeHidden();

    await page.getByLabel('Open preset', { exact: true }).setInputFiles(publicFile('demo-preset.json'));
    await prompt.getByRole('button', { name: 'Export first' }).click();
    const review = page.getByRole('dialog', { name: 'Review changes' });
    await expect(review.getByTestId('review-summary')).toHaveText('Full preset: 1 change in 1 script');
    await exportFile(page, review);
    // After the export, the file opens and the edit is gone.
    await expect(scriptRow(page, 'Mood: Badge').getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('unexported')).toHaveCount(0);
});

test('9. the drag preview for a permanent script shows the skip message when Input is already saved is on', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-regex-array.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    await expect(page.getByLabel('Input is already saved')).toBeChecked();
    const handle = scriptRow(page, 'Mood: Save tag').locator('.drag-handle');
    const target = scriptRow(page, 'Mood: Badge');
    const a = (await handle.boundingBox())!;
    const b = (await target.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 40, b.y + b.height - 2, { steps: 8 });
    await page.mouse.move(b.x + 42, b.y + b.height + 4, { steps: 2 });
    await expect(page.getByTestId('drag-preview')).toContainText('Skipped: input is already saved');
    await page.keyboard.press('Escape');
    await page.mouse.up();
});

test('a search blocks dragging and says how to reorder', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-pipeline-regex.json'));
    await page.getByLabel('Search scripts').fill('Card');
    const handle = scriptRow(page, 'Card: Rows').locator('.drag-handle');
    const box = (await handle.boundingBox())!;
    await page.mouse.move(box.x + 3, box.y + 3);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.getByText('Clear the search to reorder.')).toBeVisible();
});

test('the reasoning badge shows matches in the reasoning', async ({ page }) => {
    await freshApp(page);
    const script = {
        id: 'r1',
        scriptName: 'Mark: the',
        findRegex: String.raw`/\bthe\b/gi`,
        replaceString: '<b>$&</b>',
        trimStrings: [],
        placement: [2, 6],
        disabled: false,
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };
    const chat = [
        { user_name: 'Rin', character_name: 'Vale', chat_metadata: {} },
        { name: 'Vale', is_user: false, is_system: false, mes: 'The door opens.', extra: { reasoning: 'Check the gate, then the yard, then the road.' } },
    ]
        .map((line) => JSON.stringify(line))
        .join('\n');
    await page.getByLabel('Open regex file', { exact: true }).setInputFiles({ name: 'mark.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(script)) });
    await page.getByRole('dialog', { name: 'Choose a source' }).getByRole('button', { name: 'Global', exact: true }).click();
    await page.getByLabel('Open chat', { exact: true }).setInputFiles({ name: 'chat.jsonl', mimeType: 'application/jsonl', buffer: Buffer.from(chat) });
    await waitForRender(page);
    const row = scriptRow(page, 'Mark: the');
    await expect(row.getByTestId('match-count')).toHaveText('1');
    await expect(row.getByTestId('reasoning-count')).toHaveText('3');
});

test.describe('screenshots and timings', () => {
    const shots = join(PRIVATE_DIR, 'screenshots');

    test('the Library tab with a starter entry selected', async ({ page }) => {
        test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
        await freshApp(page);
        await openFile(page, 'Open preset', bridePreset!);
        await page.getByRole('region', { name: 'Add to library' }).getByRole('button', { name: 'Not now' }).click();
        await openFile(page, 'Open chat', fluxChat!);
        await waitForRender(page);
        await openLibrary(page);
        await libraryEntry(page, 'Tracker card').getByRole('button').click();
        await expect(page.frameLocator('iframe[title="Library preview"]').locator('.custom-pp-row')).toHaveCount(3);
        mkdirSync(shots, { recursive: true });
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(shots, 'phase4-library-tab.png') });
    });

    test('Review changes after a few Bride edits', async ({ page }) => {
        test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
        await freshApp(page);
        await openFile(page, 'Open preset', bridePreset!);
        await openFile(page, 'Open chat', fluxChat!);
        await waitForRender(page);
        await (await revealRow(page, 'FF6a5 Ledger: Rows')).getByRole('switch').click();
        const age = await revealRow(page, 'FF6a5 Ledger: age');
        await age.click();
        await page.keyboard.press('Alt+ArrowUp');
        await page.getByLabel('Script Name').fill('FF6a5 Ledger: age (tuned)');
        const dialog = await openExport(page, 'Full preset');
        await expect(dialog.getByTestId('review-summary')).toHaveText(/Full preset: \d+ changes? in \d+ scripts?/);
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: join(shots, 'phase4-review-changes.png') });
    });

    test('time to open Sola and Add all', async ({ page }) => {
        test.skip(!solaPreset, 'examples/private has no Sola preset');
        await freshApp(page);
        const t0 = Date.now();
        await openFile(page, 'Open preset', solaPreset!);
        await page.getByRole('region', { name: 'Add to library' }).getByRole('button', { name: 'Add all' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Added' })).toHaveText(/^Added 491 scripts in \d+ entries\.$/, { timeout: 30_000 });
        const wall = Date.now() - t0;
        const addMs = await page.evaluate(() => window.__pipette?.libraryAddMs ?? -1);
        console.log(`Sola Add all: ${addMs.toFixed(0)} ms from Add all to the stored entries; ${wall} ms from opening the preset to the notice`);
        await openLibrary(page);
        const t1 = Date.now();
        await page.getByLabel('Search the library').fill('chip');
        await expect(page.getByTestId('library-entry').first()).toBeVisible();
        console.log(`Library search over ${STARTER_COUNT}+ Sola entries: ${Date.now() - t1} ms`);
    });
});

test('the timing check flags Bride Beta 1 ledger rows in the list', async ({ page }) => {
    const { existsSync, readdirSync } = await import('node:fs');
    const beta1 = existsSync(PRIVATE_DIR) ? readdirSync(PRIVATE_DIR).find((f) => /bride.*beta.?1.*\.json$/i.test(f)) : undefined;
    test.skip(!beta1 || !fluxChat, 'examples/private has no Bride Beta 1 or Flux chat');
    await freshApp(page);
    await openFile(page, 'Open preset', join(PRIVATE_DIR, beta1!));
    await openFile(page, 'Open chat', fluxChat!);
    await waitForRender(page);
    const rows = await revealRow(page, 'FF6a5 Ledger: Rows');
    await expect(rows.getByRole('img', { name: 'Warnings' })).toHaveAttribute('title', /slows down faster than the text grows/, { timeout: 30_000 });
    const breaks = await revealRow(page, 'FF6a5 Ledger: Row breaks');
    await expect(breaks.getByRole('img', { name: 'Warnings' })).toHaveAttribute('title', /starts with a lookbehind/);
});
