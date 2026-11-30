// Shared steps for the end-to-end tests.

import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { join } from 'node:path';
import { findPrivate, PUBLIC_DIR, PRIVATE_DIR } from '../tests/helpers.ts';
import { existsSync, readdirSync } from 'node:fs';

export const bridePreset = findPrivate('bride');
export const fluxChat = findPrivate('fluxChat');
export const solaPreset = findPrivate('sola');
export const solaChat = existsSync(PRIVATE_DIR)
    ? (readdirSync(PRIVATE_DIR)
          .filter((f) => /^flux.*sola\.jsonl$/i.test(f))
          .map((f) => join(PRIVATE_DIR, f))[0] ?? null)
    : null;
export const vexaPreset = findPrivate('vexa');
export const vexaChat = existsSync(PRIVATE_DIR)
    ? (readdirSync(PRIVATE_DIR)
          .filter((f) => /^flux.*vexa\.jsonl$/i.test(f))
          .map((f) => join(PRIVATE_DIR, f))[0] ?? null)
    : null;
export const publicFile = (name: string) => join(PUBLIC_DIR, name);

/** Opens the app on an empty session. */
export async function freshApp(page: Page): Promise<void> {
    // The app asks before the tab closes with changes that aren't exported. Reloads in the
    // tests leave the page on purpose.
    page.on('dialog', (dialog) => void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()));
    await page.goto('/');
    await page.getByRole('button', { name: 'Clear session' }).click();
    await page.reload();
}

export async function openFile(
    page: Page,
    label: 'Open preset' | 'Open regex file' | 'Open chat',
    path: string,
    source: 'Global' | 'Preset' | 'Character' = 'Global',
): Promise<void> {
    await page.getByLabel(label, { exact: true }).setInputFiles(path);
    // A regex file asks which source its scripts belong to.
    if (label === 'Open regex file') {
        await page.getByRole('dialog', { name: 'Choose a source' }).getByRole('button', { name: source, exact: true }).click();
    }
}

/** The list row for a script, found by its name. */
export function scriptRow(page: Page, name: string): Locator {
    return page.locator(`[data-testid="script-row"][data-name="${name.replace(/"/g, '\\"')}"]`);
}

export async function pasteText(page: Page, text: string, role: 'AI reply' | 'User message' = 'AI reply'): Promise<void> {
    await page.getByRole('button', { name: 'Paste text' }).click();
    await page.getByLabel('Text', { exact: true }).fill(text);
    await page.getByLabel(role).check();
    await page.getByRole('button', { name: 'Use text' }).click();
}

/** The number of the last run whose preview finished rendering. */
export async function renderedRun(page: Page): Promise<number> {
    return page.evaluate(() => window.__pipette?.renderedRun ?? 0);
}

/** Waits until a run newer than `after` has rendered. */
export async function waitForRender(page: Page, after = 0): Promise<void> {
    await expect.poll(() => renderedRun(page), { timeout: 20_000 }).toBeGreaterThan(after);
}

export function frame(page: Page): FrameLocator {
    return page.frameLocator('iframe[title="Display preview"]');
}

/**
 * Scrolls the virtual list until the row for `name` is rendered, and returns it. Rows outside
 * the visible part of the list are not in the page.
 */
export async function revealRow(page: Page, name: string): Promise<Locator> {
    const row = scriptRow(page, name);
    const list = page.getByTestId('pipeline-list');
    await expect(list).toBeVisible();
    await list.evaluate((el) => (el.scrollTop = 0));
    for (let i = 0; i < 200; i++) {
        if ((await row.count()) > 0) {
            // The row can re-render while the list settles, so try again on a detached element.
            try {
                await row.scrollIntoViewIfNeeded({ timeout: 2000 });
                return row;
            } catch {
                await page.waitForTimeout(100);
                continue;
            }
        }
        const done = await list.evaluate((el) => {
            const before = el.scrollTop;
            el.scrollTop += el.clientHeight * 0.8;
            return el.scrollTop === before;
        });
        await page.waitForTimeout(30);
        if (done && (await row.count()) === 0) break;
    }
    throw new Error(`No row for ${name}`);
}
