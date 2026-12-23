// End-to-end tests for the phase 2 preview. Tests that use Bride, the Flux chat, or Sola skip
// when examples/private/ is missing.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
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
    scriptRow,
    solaChat,
    solaPreset,
    waitForRender,
} from './helpers.ts';

const hasBride = !!bridePreset && !!fluxChat;

test('Prompt explains that each message is 1 deeper in the request for the next reply', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    await page.getByRole('region', { name: 'Messages' }).getByRole('button', { name: /^#2 Mx\. Vale/ }).click();
    await expect(page.getByTestId('prompt-depth-note')).toHaveCount(0);
    await page.getByRole('button', { name: 'Prompt', exact: true }).click();
    await expect(page.getByLabel('Depth', { exact: true })).toHaveValue('2');
    await expect(page.getByTestId('prompt-depth-note')).toContainText('this message is depth 2 there and depth 1 in the chat');
    await page.getByRole('button', { name: 'As in chat', exact: true }).click();
    await expect(page.getByLabel('Depth', { exact: true })).toHaveValue('1');
    await expect(page.getByTestId('prompt-depth-note')).toHaveCount(0);
});

test('a hidden message shows its depth, and Prompt has no depth note for it', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open chat', publicFile('demo-chat.jsonl'));
    await waitForRender(page);
    const hidden = page.locator('.message-list button').nth(3);
    await expect(hidden).toContainText('hidden, depth 1');
    await hidden.click();
    await expect(page.getByLabel('Depth', { exact: true })).toHaveValue('1');
    await page.getByRole('button', { name: 'Prompt', exact: true }).click();
    await expect(page.getByTestId('prompt-depth-note')).toHaveCount(0);
});

async function loadBride(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open preset', bridePreset!);
    await openFile(page, 'Open chat', fluxChat!);
    await waitForRender(page);
}

test.describe('Bride on the Flux chat', () => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');

    test('1. the last message renders the ledger and scene header classes', async ({ page }) => {
        await loadBride(page);
        await expect(page.getByTestId('loaded-scripts')).toContainText('39 scripts');
        await expect(page.locator('.message-list button[aria-current="true"]')).toContainText('depth 0');
        await expect(frame(page).locator('.custom-ffs').first()).toBeAttached();
        await expect(frame(page).locator('.custom-ffl').first()).toBeAttached();
    });

    test('2. Raw shows the input text', async ({ page }) => {
        await loadBride(page);
        await page.getByRole('button', { name: 'Raw', exact: true }).click();
        const raw = await page.getByTestId('raw-output').inputValue();
        expect(raw?.startsWith('[ 🕰️ Time')).toBe(true);
    });

    test('3. Prompt keeps <internal_states> at depth 0 and removes it at depth 2', async ({ page }) => {
        await loadBride(page);
        await page.getByRole('button', { name: 'Prompt', exact: true }).click();
        // Next reply is the default and counts the last message as depth 1.
        await expect(page.getByLabel('Depth', { exact: true })).toHaveValue('1');
        await page.getByRole('button', { name: 'As in chat', exact: true }).click();
        await expect(page.getByLabel('Depth', { exact: true })).toHaveValue('0');
        await expect(page.getByTestId('modified-output')).toContainText('<internal_states>');
        await page.getByLabel('Depth', { exact: true }).fill('2');
        await expect(page.getByTestId('modified-output')).not.toContainText('<internal_states>');
    });

    test('4. Split shows both panes', async ({ page }) => {
        await loadBride(page);
        await page.getByRole('button', { name: 'Split', exact: true }).click();
        await expect(page.getByTestId('split-raw')).toBeVisible();
        await expect(page.getByTestId('split-modified')).toBeVisible();
        await expect(page.getByTestId('split-raw').getByTestId('raw-output')).toHaveValue(/🕰️/);
        await expect(page.getByTestId('split-modified').locator('iframe')).toBeVisible();
    });

    test('7. a reload restores the preset and the selected message', async ({ page }) => {
        await loadBride(page);
        const third = page.locator('.message-list button').nth(3);
        await third.click();
        await expect(third).toHaveAttribute('aria-current', 'true');
        await page.waitForTimeout(500);
        await page.reload();
        await expect(page.getByTestId('loaded-scripts')).toContainText('39 scripts');
        await expect(page.locator('.message-list button').nth(3)).toHaveAttribute('aria-current', 'true');
    });

    test('9. a rerun updates the preview within 300 ms', async ({ page }) => {
        await loadBride(page);
        await page.getByRole('tab', { name: 'Variables' }).click();
        const before = await renderedRun(page);
        // Time it inside the page, from the input event to the end of the frame render, so the
        // test's own polling doesn't count.
        await page.evaluate(() => {
            document.addEventListener('input', () => ((window as unknown as { __t0: number }).__t0 = performance.now()), {
                capture: true,
                once: true,
            });
        });
        await page.getByLabel('Seed', { exact: true }).fill('another seed');
        await waitForRender(page, before);
        const t = await page.evaluate(() => ({ ...window.__pipette!, t0: (window as unknown as { __t0: number }).__t0 }));
        const elapsed = t.renderedAt! - t.t0;
        console.log(
            `Rerun of Bride on the Flux reply: ${elapsed.toFixed(0)} ms from the change to the rendered preview ` +
                `(120 ms pause, ${t.lastWallMs} ms in the worker, ${t.formatMs?.toFixed(1)} ms formatting, ${t.frameMs?.toFixed(1)} ms in the frame)`,
        );
        expect(elapsed).toBeLessThan(300);
    });

    test('screenshots of Bride on the Flux reply at both widths', async ({ page }) => {
        await page.setViewportSize({ width: 1700, height: 6000 });
        await loadBride(page);
        const dir = join(PRIVATE_DIR, 'screenshots');
        mkdirSync(dir, { recursive: true });
        for (const width of ['Desktop', 'Narrow'] as const) {
            await page.getByRole('button', { name: width, exact: true }).click();
            await page.waitForTimeout(800);
            await page.locator('.preview-frame').screenshot({ path: join(dir, `bride-flux-${width.toLowerCase()}.png`) });
        }
        await page.getByRole('button', { name: 'Desktop', exact: true }).click();
        await page.setViewportSize({ width: 1700, height: 1000 });
        await page.waitForTimeout(500);
        await page.screenshot({ path: join(dir, 'app-bride-flux.png') });
    });
});

test('5. the frame runs no scripts', async ({ page }) => {
    await freshApp(page);
    await pasteText(page, '<script>parent.__pwned = 1</script><img src="x" onerror="parent.__pwned = 2">Hello');
    await waitForRender(page);
    const sandbox = await page.locator('iframe[title="Display preview"]').getAttribute('sandbox');
    expect(sandbox).toBe('allow-same-origin');
    expect(sandbox).not.toContain('allow-scripts');
    await expect(frame(page).locator('.mes_text')).toContainText('Hello');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
});

test('6. a radio-button tab switches the visible panel', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-tabs-regex.json'));
    await pasteText(page, '[shop tabs]');
    await waitForRender(page);
    const panelA = frame(page).locator('.custom-panel-a');
    const panelB = frame(page).locator('.custom-panel-b');
    await expect(panelA).toBeVisible();
    await expect(panelB).toBeHidden();
    await frame(page).locator('label.custom-tab-b').click();
    await expect(panelB).toBeVisible();
    await expect(panelA).toBeHidden();
});

test('8. a catastrophic regex times out and the preview still updates', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-slow-regex.json'));
    await pasteText(page, 'a'.repeat(40) + '!');
    await waitForRender(page);
    const row = scriptRow(page, 'Slow: Nested repeat');
    await expect(row.getByTestId('match-count')).toHaveText('timed out');
    await expect(row).toHaveClass(/errors/);
    await expect(frame(page).locator('.mes_text')).toContainText('[checked]');
});

test('time from opening Sola to the first preview', async ({ page }) => {
    test.skip(!solaPreset || !solaChat, 'examples/private has no Sola preset or chat');
    await freshApp(page);
    await openFile(page, 'Open chat', solaChat!);
    await waitForRender(page);
    const before = await renderedRun(page);
    const started = Date.now();
    await openFile(page, 'Open preset', solaPreset!);
    await waitForRender(page, before);
    console.log(`Sola: ${Date.now() - started} ms from opening the preset to the first preview`);
});
