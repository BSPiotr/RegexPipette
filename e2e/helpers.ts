// Shared steps for the end-to-end tests.

import { expect, type FrameLocator, type Page } from '@playwright/test';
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
export const publicFile = (name: string) => join(PUBLIC_DIR, name);

/** Opens the app on an empty session. */
export async function freshApp(page: Page): Promise<void> {
    await page.goto('/');
    await page.getByRole('button', { name: 'Clear session' }).click();
    await page.reload();
}

export async function openFile(page: Page, label: 'Open preset' | 'Open regex file' | 'Open chat', path: string): Promise<void> {
    await page.getByLabel(label, { exact: true }).setInputFiles(path);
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
