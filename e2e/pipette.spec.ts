// Phase 5: the pipette, the Element panel, knobs, Colors, variable knobs, and the selector warning.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PRIVATE_DIR } from '../tests/helpers.ts';
import { bridePreset, fluxChat, frame, freshApp, openFile, publicFile, revealRow, scriptRow, solaChat, solaPreset, vexaChat, vexaPreset, waitForRender } from './helpers.ts';

const hasBride = !!bridePreset && !!fluxChat;

async function openBride(page: Page, chat = fluxChat!): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open preset', bridePreset!);
    await openFile(page, 'Open chat', chat);
    await waitForRender(page);
}

/** Turns pipette mode on and waits for the inspect render. */
async function pipetteOn(page: Page): Promise<void> {
    const before = await page.evaluate(() => window.__pipette!.renderedRun);
    await page.getByRole('button', { name: 'Pipette' }).click();
    await waitForRender(page, before);
    await expect(frame(page).locator('.mes_text [data-rp-src]').first()).toBeAttached();
}

const elementPanel = (page: Page) => page.getByRole('region', { name: 'Element' });

/** Picks the scene strip: its children cover it, so pick one and step up to its parent. */
async function pickSceneStrip(page: Page): Promise<void> {
    await frame(page).locator('.custom-ffs-time').click();
    await elementPanel(page).getByRole('navigation', { name: 'Parent elements' }).getByRole('button', { name: 'div.ffs' }).click();
    await expect(elementPanel(page).getByTestId('element-tag')).toContainText('class="ffs"');
}

/** Opens the ledger with Alt+click, which reaches the message in pipette mode. */
async function openLedger(page: Page): Promise<void> {
    const details = frame(page).locator('details.custom-ffl');
    await details.locator('summary').click({ modifiers: ['Alt'] });
    await expect(details).toHaveAttribute('open', '');
}

/** The median of the knob timings recorded so far. */
async function knobTimings(page: Page): Promise<number[]> {
    return page.evaluate(() => window.__pipette?.knobMs ?? []);
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

async function openReview(page: Page) {
    await page.getByRole('button', { name: 'Export' }).click();
    await page.getByRole('menuitem', { name: /Full preset/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Review changes' });
    await expect(dialog).toBeVisible();
    return dialog;
}

test('1. Review changes shows a script turned off as the On switch', async ({ page }) => {
    await freshApp(page);
    await openFile(page, 'Open preset', publicFile('demo-preset.json'));
    await scriptRow(page, 'Mood: Badge').getByRole('switch').click();
    const dialog = await openReview(page);
    const row = dialog.locator('.review-field');
    await expect(row.locator('strong')).toHaveText('On');
    await expect(row).toHaveText('On On → Off');
    await expect(dialog).not.toContainText(/disabled/i);
});

test('2. on Bride, clicking the scene strip selects FF6a5 Scene Strip', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await pipetteOn(page);
    await frame(page).locator('.custom-ffs-time').click();
    await expect(elementPanel(page).getByTestId('created-by')).toHaveText('FF6a5 Scene Strip');
    await pickSceneStrip(page);
    await expect(elementPanel(page).getByTestId('created-by')).toHaveText('FF6a5 Scene Strip');
    await expect(page.getByRole('region', { name: 'Script editor' }).locator('.editor-title')).toHaveText('FF6a5 Scene Strip');
    await expect(scriptRow(page, 'FF6a5 Scene Strip')).toHaveAttribute('aria-selected', 'true');
});

test('2b. the inspect render looks the same as the normal render', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await page.mouse.move(0, 0);
    const shot = () => page.locator('iframe[title="Display preview"]').screenshot({ animations: 'disabled' });
    const normal = await shot();
    await pipetteOn(page);
    await page.mouse.move(0, 0);
    const inspect = await shot();
    expect(inspect.equals(normal)).toBe(true);
});

test('3. an NPC card shows its card script under Created by and the frame under Styled by', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    // The Flux chat has no NPC in its ledgers, so a copy gets one.
    const lines = readFileSync(fluxChat!, 'utf8').trimEnd().split('\n');
    const last = JSON.parse(lines.at(-1)!) as { mes: string; swipes?: string[]; swipe_id?: number };
    const add = (text: string) => text.replace(/(\n\[Flux the Cat:[^\n]*\]\n)/, '$1[Roomba: docked by the pantry; status: charging]\n');
    expect(add(last.mes)).not.toBe(last.mes);
    last.mes = add(last.mes);
    if (last.swipes && typeof last.swipe_id === 'number') last.swipes[last.swipe_id] = add(last.swipes[last.swipe_id]!);
    lines[lines.length - 1] = JSON.stringify(last);
    const dir = join(tmpdir(), 'regex-pipette-e2e');
    mkdirSync(dir, { recursive: true });
    const chat = join(dir, 'Flux the Cat - NPC-Bride.jsonl');
    writeFileSync(chat, lines.join('\n') + '\n');

    await openBride(page, chat);
    await pipetteOn(page);
    const card = frame(page).locator('.custom-ffl-card:not(.custom-ffl-user):not(.custom-ffl-char)');
    await expect(card).toHaveCount(1);
    await openLedger(page);
    await card.click({ position: { x: 2, y: 2 } });
    await expect(elementPanel(page).getByTestId('element-tag')).toContainText('class="ffl-card"');
    await expect(elementPanel(page).getByTestId('created-by')).toHaveText('FF6a5 Ledger: NPC cards');
    await expect(elementPanel(page).locator('[data-testid="styled-rule"][data-script="FF6a5 Ledger: Frame"]').first()).toBeVisible();
});

test('4. a paragraph is created by the markdown step', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await pipetteOn(page);
    await frame(page).locator('.mes_text > p').first().click();
    await expect(elementPanel(page).getByTestId('created-by')).toContainText("Created by SillyTavern's markdown step");
    await expect(elementPanel(page).getByTestId('text-from')).toContainText('From the message');
});

test('5. a border color knob updates the preview, and the review shows only that value', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await pipetteOn(page);
    await pickSceneStrip(page);
    const rule = elementPanel(page).locator('[data-testid="styled-rule"]').filter({ has: page.locator('code', { hasText: /^\.ffs$/ }) });
    const knob = rule.locator('[data-testid="knob-row"][data-property="border"] .knob[data-kind="color"]');
    const old = await knob.getAttribute('data-value');
    expect(old).toBeTruthy();
    const before = await page.evaluate(() => window.__pipette!.renderedRun);
    await knob.getByLabel('Value').fill('rgba(255, 0, 0, 0.5)');
    await knob.getByLabel('Value').press('Enter');
    await waitForRender(page, before);
    await expect.poll(() => frame(page).locator('.custom-ffs').evaluate((el) => getComputedStyle(el).borderTopColor)).toBe('rgba(255, 0, 0, 0.5)');

    const dialog = await openReview(page);
    await expect(dialog.getByTestId('review-summary')).toHaveText('Full preset: 1 change in 1 script');
    const removed = await dialog.locator('.diff-removed').allInnerTexts();
    const added = await dialog.locator('.diff-added').allInnerTexts();
    expect(removed).toHaveLength(1);
    expect(added).toHaveLength(1);
    // The new line is the old one with that one value replaced.
    const [was, now] = [removed[0]!.slice(1), added[0]!.slice(1)];
    expect(was).toContain(old!);
    expect(now).toBe(was.replace(old!, 'rgba(255, 0, 0, 0.5)'));
});

test('6. dragging a length slider updates the preview within 50 ms a frame', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await (await revealRow(page, 'FF6a5 Scene Strip')).click();
    await page.getByRole('tab', { name: 'Knobs' }).click();
    const group = page.locator('[data-testid="knob-group"]').filter({ has: page.locator('summary code', { hasText: /^\.ffs$/ }) });
    const slider = group.locator('[data-testid="knob-row"][data-property="margin"] input[type="range"]').first();
    await slider.scrollIntoViewIfNeeded();
    const box = (await slider.boundingBox())!;
    await page.evaluate(() => (window.__pipette!.knobMs = []));
    const y = box.y + box.height / 2;
    let x = box.x + 6;
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let i = 0; i < 30; i++) {
        x += 3;
        await page.mouse.move(x, y);
        await page.waitForTimeout(40);
    }
    await page.mouse.up();
    await expect.poll(async () => (await knobTimings(page)).length).toBeGreaterThan(5);
    const timings = await knobTimings(page);
    const m = median(timings);
    console.log(`Bride knob drag: ${timings.length} preview updates, median ${m.toFixed(1)} ms, max ${Math.max(...timings).toFixed(1)} ms`);
    expect(m).toBeLessThan(50);
    // The whole drag is one undo step.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.getByTestId('change-summary')).not.toContainText('change');
});

test('7. Colors changes #fab387 everywhere in Bride in one undo step', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await openBride(page);
    await page.getByRole('button', { name: 'Colors' }).click();
    const colors = page.getByRole('region', { name: 'Colors' });
    const swatch = (value: string) => colors.locator(`[data-testid="swatch"][data-value="${value}"]`);
    const uses = await swatch('#fab387').locator('.swatch-count').innerText();
    expect(Number(uses)).toBeGreaterThan(1);
    await swatch('#fab387').click();
    await colors.getByLabel('Everywhere in the suite').check();
    const t0 = Date.now();
    await colors.getByLabel('New color', { exact: true }).fill('#00ff00');
    await expect(swatch('#00ff00').locator('.swatch-count')).toHaveText(uses);
    console.log(`Colors change on Bride: ${Date.now() - t0} ms to update the list`);
    await expect(swatch('#fab387')).toHaveCount(0);
    await expect.poll(() => frame(page).locator('.custom-ffs').evaluate((el) => getComputedStyle(el).borderLeftColor)).toBe('rgb(0, 255, 0)');
    await page.screenshot({ path: join(PRIVATE_DIR, 'screenshots', 'phase5-colors-bride.png') });

    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(swatch('#fab387').locator('.swatch-count')).toHaveText(uses);
    await expect(swatch('#00ff00')).toHaveCount(0);
});

test('8. a Vexa palette color gets a picker that changes the preview', async ({ page }) => {
    test.skip(!vexaPreset || !vexaChat, 'examples/private has no Vexa preset or chat');
    await freshApp(page);
    await openFile(page, 'Open preset', vexaPreset!);
    await openFile(page, 'Open chat', vexaChat!);
    await waitForRender(page);
    await page.getByRole('tab', { name: 'Variables' }).click();
    const variables = page.getByRole('region', { name: 'Variables' });
    await variables.getByLabel('frankenSIM.custom.base', { exact: true }).fill('#112233');
    const picker = variables.getByLabel('frankenSIM.custom.base color', { exact: true });
    await expect(picker).toHaveValue('#112233');
    const styles = () => frame(page).locator('.mes_text').evaluate((el) => [...el.querySelectorAll('style')].map((s) => s.textContent).join('\n'));
    await expect.poll(styles).toContain('#112233');
    const before = await page.evaluate(() => window.__pipette!.renderedRun);
    await picker.fill('#445566');
    await waitForRender(page, before);
    await expect.poll(styles).toContain('#445566');
    // Every palette entry with a color value gets a picker.
    for (const name of ['mantle', 'crust', 'surface']) await variables.getByLabel(`frankenSIM.custom.${name}`, { exact: true }).fill('#000000');
    await expect(variables.locator('input[type="color"][aria-label^="frankenSIM.custom."]')).toHaveCount(4);
});

test('9. Sola shows the selector warning on its .mes:not(.last_mes) rules', async ({ page }) => {
    test.skip(!solaPreset, 'examples/private has no Sola preset');
    await freshApp(page);
    await openFile(page, 'Open preset', solaPreset!);
    if (solaChat) await openFile(page, 'Open chat', solaChat);
    await (await revealRow(page, '10.01 Header: Explicit Override (Dusk)')).click();
    const warning = page.locator('[data-warning="unreachable-selector"]');
    await expect(warning).toContainText("This selector refers to .mes, which SillyTavern's CSS rewriting makes unreachable.");
    await expect(warning.locator('code').first()).toContainText('.mes:not(.last_mes)');
});

test('10. with pipette mode off, Copy HTML and the captures have no data-rp-src', async ({ page, context }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openBride(page);
    await page.getByRole('button', { name: 'Copy HTML' }).click();
    const html = await page.evaluate(() => navigator.clipboard.readText());
    expect(html).toContain('ffs');
    expect(html).not.toContain('data-rp-src');
    await expect(frame(page).locator('[data-rp-src]')).toHaveCount(0);
    // In pipette mode the frame has the attribute, and Copy HTML still doesn't.
    await pipetteOn(page);
    await page.getByRole('button', { name: 'Copy HTML' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(html);
    // Leaving pipette mode brings back the normal render.
    await page.keyboard.press('Escape');
    await expect(frame(page).locator('[data-rp-src]')).toHaveCount(0);
});

test('screenshot: pipette mode with a ledger card and the Element panel', async ({ page }) => {
    test.skip(!hasBride, 'examples/private has no Bride preset or Flux chat');
    await page.setViewportSize({ width: 2300, height: 1200 });
    await openBride(page);
    await page.keyboard.press('p');
    await expect(frame(page).locator('.mes_text [data-rp-src]').first()).toBeAttached();
    await openLedger(page);
    const card = frame(page).locator('.custom-ffl-card.custom-ffl-char');
    await card.scrollIntoViewIfNeeded();
    await card.click({ position: { x: 2, y: 2 } });
    await expect(elementPanel(page).getByTestId('created-by')).toHaveText('FF6a5 Ledger: {{char}} card');
    await card.hover({ position: { x: 20, y: 6 } });
    mkdirSync(join(PRIVATE_DIR, 'screenshots'), { recursive: true });
    await page.screenshot({ path: join(PRIVATE_DIR, 'screenshots', 'phase5-pipette-ledger-card.png') });
});
