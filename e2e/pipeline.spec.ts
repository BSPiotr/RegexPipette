// End-to-end tests for the phase 3 pipeline list and script editor. Tests that use Bride, the
// Flux chat, or Sola skip when examples/private/ is missing.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PRIVATE_DIR } from '../tests/helpers.ts';
import {
    bridePreset,
    fluxChat,
    frame,
    freshApp,
    openFile,
    pasteText,
    publicFile,
    renderedRun,
    revealRow,
    scriptRow,
    solaChat,
    solaPreset,
    vexaChat,
    vexaPreset,
    waitForRender,
} from './helpers.ts';
import { readFileSync } from 'node:fs';

const hasBride = !!bridePreset && !!fluxChat;
const CARD_TEXT = '[card]\n- apples\n- pears\n[/card]\nShe said "hello" twice.';

async function loadBride(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open preset', bridePreset!);
    await openFile(page, 'Open chat', fluxChat!);
    await waitForRender(page);
}

async function loadCards(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-pipeline-regex.json'), 'Preset');
    await pasteText(page, CARD_TEXT);
    await waitForRender(page);
}

const count = (row: Locator) => row.getByTestId('match-count');
const toggle = (row: Locator) => row.getByRole('switch');

/** The names of the rendered script rows, top to bottom. */
async function rowNames(page: Page): Promise<string[]> {
    return page.getByTestId('script-row').evaluateAll((rows) =>
        rows
            .map((r) => ({ name: r.getAttribute('data-name') ?? '', top: parseFloat((r as HTMLElement).style.top) }))
            .sort((a, b) => a.top - b.top)
            .map((r) => r.name),
    );
}

/** Drags one row's handle to the middle of another row's top edge. */
async function dragRow(page: Page, from: Locator, to: Locator): Promise<string> {
    const handle = from.locator('.drag-handle');
    const a = (await handle.boundingBox())!;
    const b = (await to.boundingBox())!;
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 40, b.y + 6, { steps: 8 });
    await page.mouse.move(b.x + 42, b.y + 4, { steps: 2 });
    const preview = page.getByTestId('drag-preview');
    await expect(preview).toContainText(/Matches here: \S+ \(now/);
    const text = (await preview.textContent()) ?? '';
    await page.mouse.up();
    return text;
}

test.describe('Bride on the Flux chat', () => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');

    test('1. turning off the ledger frame empties the ledger rows', async ({ page }) => {
        await loadBride(page);
        const rows = await revealRow(page, 'FF6a5 Ledger: Rows');
        await expect(count(rows)).not.toHaveText('0');
        await expect(frame(page).locator('.custom-ffl').first()).toBeAttached();
        const frameRow = await revealRow(page, 'FF6a5 Ledger: Frame');
        await toggle(frameRow).click();
        await expect(toggle(frameRow)).toHaveAttribute('aria-checked', 'false');
        await expect(count(await revealRow(page, 'FF6a5 Ledger: Rows'))).toHaveText('0');
        await expect(frame(page).locator('.custom-ffl')).toHaveCount(0);
    });

    test('4. dragging the rows above the frame shows the notice, and Undo restores the order', async ({ page }) => {
        await loadBride(page);
        const before = await rowNames(page);
        const ledgerHtml = await frame(page).locator('.mes_text').innerHTML();
        // Scroll so the frame is near the top and the rows, eight scripts down, are in view too.
        const frameRow = await revealRow(page, 'FF6a5 Ledger: Frame');
        const top = await frameRow.evaluate((el) => parseFloat((el as HTMLElement).style.top));
        await page.getByTestId('pipeline-list').evaluate((el, y) => (el.scrollTop = y - 60), top);
        const rows = scriptRow(page, 'FF6a5 Ledger: Rows');
        await expect(rows).toBeInViewport();
        const rendered = await renderedRun(page);
        const probe = await dragRow(page, rows, frameRow);
        console.log(`Drag preview: ${probe}`);
        expect(probe).toMatch(/Matches here: 0 \(now [1-9]\d*\)/);
        const notice = page.getByRole('status').filter({ hasText: 'This move changed match counts' });
        await expect(notice).toContainText(/This move changed match counts for \d+ scripts?/);
        await expect(notice).toContainText('FF6a5 Ledger: Rows');
        await waitForRender(page, rendered);
        await notice.getByRole('button', { name: 'Undo' }).click();
        await expect(notice).toBeHidden();
        await page.getByTestId('pipeline-list').evaluate((el) => (el.scrollTop = 0));
        await expect.poll(() => rowNames(page)).toEqual(before);
        await expect.poll(() => frame(page).locator('.mes_text').innerHTML()).toBe(ledgerHtml);
    });

    test('the reasoning block starts collapsed, and the frame grows when it opens', async ({ page }) => {
        await loadBride(page);
        const details = frame(page).locator('.mes_reasoning_details');
        await expect(details).not.toHaveAttribute('open', /.*/);
        await expect(frame(page).locator('.mes_reasoning_header_title')).toHaveText('Thought for 9 seconds');
        const iframe = page.locator('iframe[title="Display preview"]');
        const before = (await iframe.boundingBox())!.height;
        await frame(page).locator('.mes_reasoning_summary').click();
        await expect(details).toHaveAttribute('open', '');
        await expect.poll(async () => (await iframe.boundingBox())!.height).toBeGreaterThan(before + 100);
    });

    test('screenshot of Bride with a script open on the Input tab', async ({ page }) => {
        await loadBride(page);
        await (await revealRow(page, 'FF6a5 Ledger: Rows')).click();
        await page.getByRole('tab', { name: 'Input' }).click();
        await expect(page.getByTestId('depends-on')).toContainText('#15 FF6a5 Ledger: Frame');
        await expect(page.getByTestId('input-text').locator('mark').first()).toBeVisible();
        const dir = join(PRIVATE_DIR, 'screenshots');
        mkdirSync(dir, { recursive: true });
        await page.waitForTimeout(300);
        await page.screenshot({ path: join(dir, 'app-bride-input-tab.png') });
    });
});

test('2. a group switch turns the group off and shows a mixed state', async ({ page }) => {
    await loadCards(page);
    const group = page.locator('[data-testid="group-row"][data-prefix="Card"]');
    const groupSwitch = group.getByRole('switch');
    await expect(groupSwitch).toHaveAttribute('aria-checked', 'true');
    await groupSwitch.click();
    for (const name of ['Card: Frame', 'Card: Rows', 'Card: Badge']) {
        await expect(toggle(scriptRow(page, name))).toHaveAttribute('aria-checked', 'false');
    }
    await expect(groupSwitch).toHaveAttribute('aria-checked', 'false');
    await toggle(scriptRow(page, 'Card: Rows')).click();
    await expect(groupSwitch).toHaveAttribute('aria-checked', 'mixed');
});

test('3. search finds scripts by name, and by pattern with Search patterns too', async ({ page }) => {
    await loadCards(page);
    const search = page.getByLabel('Search scripts');
    await search.fill('rows');
    await expect(page.getByTestId('script-row')).toHaveCount(1);
    await expect(scriptRow(page, 'Card: Rows')).toBeVisible();
    // "badge" is in Card: Badge's name and in its replace string, "#e18a24" only in a replace string.
    await search.fill('#e18a24');
    await expect(page.getByTestId('script-row')).toHaveCount(0);
    await page.getByLabel('Search patterns too').check();
    await expect(page.getByTestId('script-row')).toHaveCount(1);
    await expect(scriptRow(page, 'Color: Quote')).toBeVisible();
});

test('5. changing a color in a replace string updates the preview within 300 ms', async ({ page }) => {
    await loadCards(page);
    await expect(frame(page).locator('.custom-quote')).toHaveAttribute('style', /#e18a24/);
    await scriptRow(page, 'Color: Quote').click();
    const field = page.getByRole('textbox', { name: 'Replace With' });
    await field.click();
    await page.keyboard.press('Control+a');
    const before = await renderedRun(page);
    await page.evaluate(() => {
        document.addEventListener('input', () => ((window as unknown as { __t0: number }).__t0 = performance.now()), { capture: true, once: true });
    });
    // One input event, as a paste would make.
    await page.keyboard.insertText('<span class="quote" style="color: #1e90ff">$1</span>');
    await waitForRender(page, before);
    await expect(frame(page).locator('.custom-quote')).toHaveAttribute('style', /#1e90ff/);
    const t = await page.evaluate(() => ({ ...window.__pipette!, t0: (window as unknown as { __t0: number }).__t0 }));
    const elapsed = t.renderedAt! - t.t0;
    console.log(`Color edit: ${elapsed.toFixed(0)} ms from the edit to the rendered preview (${t.lastWallMs} ms in the worker)`);
    expect(elapsed).toBeLessThan(300);
});

test('6. an invalid regex shows its error, and the other scripts still run', async ({ page }) => {
    await loadCards(page);
    await scriptRow(page, 'Card: Badge').click();
    const field = page.getByRole('textbox', { name: 'Find Regex' });
    await field.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('/(unclosed/g');
    await expect(page.locator('.field-error')).toContainText('Invalid find regex');
    await expect(count(scriptRow(page, 'Card: Badge'))).toHaveText('error');
    await expect(count(scriptRow(page, 'Card: Rows'))).toHaveText('2');
    await expect(count(scriptRow(page, 'Color: Quote'))).toHaveText('1');
    await expect(frame(page).locator('.custom-row')).toHaveCount(2);
});

test('7. each warning appears for a script that triggers it', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-warnings-regex.json'));
    await pasteText(page, 'Plain text.');
    await waitForRender(page);
    const expected: [string, string][] = [
        ['Warn: Style with attributes', 'SillyTavern deletes <style> tags that have attributes.'],
        ['Warn: External image', 'This script loads external media, which SillyTavern blocks by default.'],
        ['Warn: Macro in pattern', 'This pattern has a macro, but macros in the pattern are turned off.'],
        ['Warn: Saved text', 'This script changes the saved chat text.'],
        ['Warn: No placement', 'This script has no placement, so it runs only from slash commands.'],
        ['Warn: Unknown macro', 'Unknown macro: {{weather}}'],
    ];
    for (const [name, text] of expected) {
        const row = scriptRow(page, name);
        await expect(row.getByRole('img', { name: 'Warnings' })).toHaveAttribute('title', text);
        await row.click();
        await expect(page.getByRole('list', { name: 'Warnings' })).toHaveText(`⚠ ${text}`);
    }
    // Allowing external media clears that warning.
    await page.getByLabel('Allow external media').check();
    await expect(scriptRow(page, 'Warn: External image').getByRole('img', { name: 'Warnings' })).toHaveCount(0);
});

test('8. undo and redo work across a toggle, an edit, and a move', async ({ page }) => {
    await loadCards(page);
    const order = () => rowNames(page);
    const start = await order();
    await toggle(scriptRow(page, 'Color: Quote')).click();
    await scriptRow(page, 'Card: Badge').click();
    const name = page.getByLabel('Script Name');
    await name.fill('Card: Label');
    await scriptRow(page, 'Card: Label').click();
    await page.getByTestId('pipeline-list').focus();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(order).toEqual(['Card: Frame', 'Card: Label', 'Card: Rows', 'Color: Quote']);

    await page.getByTestId('pipeline-list').focus();
    await page.keyboard.press('Control+z');
    await expect.poll(order).toEqual(['Card: Frame', 'Card: Rows', 'Card: Label', 'Color: Quote']);
    await page.keyboard.press('Control+z');
    await expect.poll(order).toEqual(start);
    await page.keyboard.press('Control+z');
    await expect(toggle(scriptRow(page, 'Color: Quote'))).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('Control+Shift+z');
    await expect(toggle(scriptRow(page, 'Color: Quote'))).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Control+Shift+z');
    await expect(scriptRow(page, 'Card: Label')).toBeVisible();
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(order).toEqual(['Card: Frame', 'Card: Label', 'Card: Rows', 'Color: Quote']);
});

test('9. edits survive a reload, and Revert all restores the loaded file', async ({ page }) => {
    await loadCards(page);
    await toggle(scriptRow(page, 'Card: Frame')).click();
    await scriptRow(page, 'Color: Quote').click();
    await page.getByLabel('Script Name').fill('Color: Speech');
    await expect(page.getByTestId('change-summary')).toContainText('2 changes');
    await page.waitForTimeout(500);
    await page.reload();
    await expect(scriptRow(page, 'Color: Speech')).toBeVisible();
    await expect(toggle(scriptRow(page, 'Card: Frame'))).toHaveAttribute('aria-checked', 'false');
    await expect(scriptRow(page, 'Color: Speech').getByRole('img', { name: /Changed/ })).toBeVisible();
    await page.getByRole('button', { name: 'Revert all' }).click();
    await expect(scriptRow(page, 'Color: Quote')).toBeVisible();
    await expect(toggle(scriptRow(page, 'Card: Frame'))).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('change-summary')).toHaveText('4 scripts');
});

test('10. Sola renders in under 200 ms and scrolls without dropped frames', async ({ page }) => {
    test.skip(!solaPreset || !solaChat, 'examples/private has no Sola preset or chat');
    await freshApp(page);
    await openFile(page, 'Open chat', solaChat!);
    await waitForRender(page);
    const chatOnly = await renderedRun(page);
    await openFile(page, 'Open preset', solaPreset!);
    await expect(page.getByTestId('loaded-scripts')).toContainText('491 scripts');
    await expect.poll(() => page.evaluate(() => window.__pipette?.listRenderMs ?? null)).not.toBeNull();
    const renderMs = await page.evaluate(() => window.__pipette!.listRenderMs!);
    // Scroll once the first Sola preview is in, so the run and the frame don't share the frames.
    await waitForRender(page, chatOnly);
    await page.waitForTimeout(500);
    // Scroll the list through every row, one step per frame, and time the frames.
    const frames = await page.getByTestId('pipeline-list').evaluate(
        (el) =>
            new Promise<number[]>((resolve) => {
                const times: number[] = [];
                let last = performance.now();
                const step = () => {
                    const now = performance.now();
                    times.push(now - last);
                    last = now;
                    el.scrollTop += 90;
                    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 1 || times.length > 600) resolve(times.slice(1));
                    else requestAnimationFrame(step);
                };
                requestAnimationFrame(step);
            }),
    );
    const median = [...frames].sort((a, b) => a - b)[Math.floor(frames.length / 2)]!;
    // A frame that takes longer than 1.5 normal frames dropped at least one.
    const dropped = frames.filter((t) => t > median * 1.5 + 2).length;
    console.log(`Slow frames: ${frames.map((t, i) => [i, t.toFixed(1)]).filter(([, t]) => Number(t) > median * 1.5 + 2).map(([i, t]) => `${i}:${t}`).join(' ')}`);
    console.log(
        `Sola list: ${renderMs.toFixed(0)} ms from opening the preset to the list render; ` +
            `scrolled ${frames.length} frames, median ${median.toFixed(1)} ms, ${dropped} dropped`,
    );
    expect(renderMs).toBeLessThan(200);
    expect(dropped).toBe(0);
});

test('11. Alt+Up moves the selected row', async ({ page }) => {
    await loadCards(page);
    await scriptRow(page, 'Color: Quote').click();
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => rowNames(page)).toEqual(['Card: Frame', 'Card: Rows', 'Color: Quote', 'Card: Badge']);
    await expect(scriptRow(page, 'Color: Quote')).toHaveAttribute('aria-selected', 'true');
});

test("the replace field stays responsive with Vexa's 280 KB replace string", async ({ page }) => {
    test.skip(!vexaPreset || !vexaChat, 'examples/private has no Vexa preset or chat');
    const scripts = JSON.parse(readFileSync(vexaPreset!, 'utf8')).extensions.regex_scripts as { scriptName: string; replaceString: string }[];
    const big = scripts.reduce((a, b) => (b.replaceString.length > a.replaceString.length ? b : a));
    await freshApp(page);
    await openFile(page, 'Open preset', vexaPreset!);
    await openFile(page, 'Open chat', vexaChat!);
    await waitForRender(page);
    await (await revealRow(page, big.scriptName)).click();
    const field = page.getByRole('textbox', { name: 'Replace With' });
    await field.click();
    await page.keyboard.press('Control+End');
    // Time each keystroke from keydown to the second frame after it, inside the page.
    await page.evaluate(() => {
        const w = window as unknown as { __keys: number[] };
        w.__keys = [];
        document.addEventListener(
            'keydown',
            () => {
                const t = performance.now();
                requestAnimationFrame(() => requestAnimationFrame(() => w.__keys.push(performance.now() - t)));
            },
            true,
        );
    });
    for (const ch of 'abcdefghij') {
        await page.keyboard.type(ch);
        await page.waitForTimeout(60);
    }
    await page.waitForTimeout(500);
    const keys = await page.evaluate(() => (window as unknown as { __keys: number[] }).__keys);
    const median = [...keys].sort((a, b) => a - b)[Math.floor(keys.length / 2)]!;
    console.log(`Vexa replace field, ${big.replaceString.length} chars: keystroke to second frame ${keys.map((k) => k.toFixed(0)).join(' ')} ms, median ${median.toFixed(0)}`);
    expect(median).toBeLessThan(50);
});
