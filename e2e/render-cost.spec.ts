// Phase 6: the Animations panel, Pause animations, Find the costly animation, the fixes,
// Styled by with longhands, and the step view.

import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { findPrivate, PRIVATE_DIR } from '../tests/helpers.ts';
import { bridePreset, fluxChat, frame, freshApp, openFile, pasteText, publicFile, revealRow, solaChat, solaPreset, waitForRender } from './helpers.ts';

const hasSola = !!solaPreset && !!solaChat;
const panel = (page: Page) => page.getByRole('region', { name: 'Animations' });
const elementPanel = (page: Page) => page.getByRole('region', { name: 'Element' });
const row = (page: Page, name: string) => panel(page).locator(`[data-testid="animation-row"][data-name="${name}"]`);

async function openDemo(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open regex file', publicFile('demo-animation-regex.json'));
    await pasteText(page, 'Vale checks the board. [status: busy]');
    await waitForRender(page);
}

async function openSola(page: Page): Promise<void> {
    await freshApp(page);
    await openFile(page, 'Open preset', solaPreset!);
    await openFile(page, 'Open chat', solaChat!);
    await waitForRender(page);
}

async function openPanel(page: Page, mode?: 'In this preview'): Promise<void> {
    await panel(page).getByRole('button', { name: /Animations/ }).click();
    await expect(panel(page).getByTestId('animation-row').first()).toBeVisible();
    await expect(panel(page).getByRole('radio', { name: 'In SillyTavern' })).toBeChecked();
    if (mode) await panel(page).getByRole('radio', { name: mode }).check();
}

/** Answers each step of `Find the costly animation` so it ends on `target`, and returns the number of answers. */
async function answerToward(page: Page, target: string): Promise<number> {
    const search = panel(page).getByTestId('costly-search');
    let answers = 0;
    while (await search.isVisible()) {
        const testing = await row(page, target).getAttribute('data-testing');
        await search.getByRole('button', { name: testing === null ? 'No' : 'Yes', exact: true }).click();
        answers++;
    }
    return answers;
}

/** Each animation in the frame: its name and play state. */
async function frameAnimations(page: Page): Promise<{ name: string; state: string; endless: boolean }[]> {
    const handle = await page.locator('iframe[title="Display preview"]').elementHandle();
    const f = await handle!.contentFrame();
    return f!.evaluate(() =>
        document.getAnimations().map((a) => ({
            name: (a as CSSAnimation).animationName,
            state: a.playState,
            endless: (a.effect as KeyframeEffect).getComputedTiming().iterations === Infinity,
        })),
    );
}

test.describe('the demo animations', () => {
    test('the panel lists each animation with the scripts that wrote its keyframes and its rule', async ({ page }) => {
        await openDemo(page);
        await expect(panel(page).getByTestId('animation-count')).toHaveText('3 running, 2 endless');
        await openPanel(page);
        const dot = row(page, 'stDotBlink');
        await expect(dot).toContainText('1.2 s');
        await expect(dot).toContainText('endless');
        await expect(dot).toContainText('opacity');
        await expect(dot.getByTestId('animation-element')).toHaveText('span.st-dot');
        await expect(dot.getByTestId('animation-script')).toHaveText(['Status: Card', 'Status: Card']);
        await expect(row(page, 'stGlow').getByTestId('animation-script')).toHaveText(['Status: Glow', 'Status: Card']);
        await expect(row(page, 'stGlow')).toContainText('letter-spacing');

        // A row's switch pauses only that animation, in the preview.
        await dot.getByRole('switch').uncheck();
        await expect.poll(async () => (await frameAnimations(page)).find((a) => a.name === 'stDotBlink')?.state).toBe('paused');
        expect((await frameAnimations(page)).find((a) => a.name === 'stGlow')?.state).toBe('running');
        await dot.getByRole('switch').check();
        await expect.poll(async () => (await frameAnimations(page)).find((a) => a.name === 'stDotBlink')?.state).toBe('running');
    });

    test('2. Pause animations stops endless animations and finishes one-time ones', async ({ page }) => {
        await openDemo(page);
        // The card fades in after 1.5 s, so right after the render it's still at opacity 0.
        await page.getByRole('switch', { name: 'Pause animations' }).check();
        await expect.poll(async () => (await frameAnimations(page)).map((a) => `${a.name} ${a.state}`).sort()).toEqual([
            'stCardIn finished',
            'stDotBlink paused',
            'stGlow paused',
        ]);
        const zero = await frame(page)
            .locator('.mes_text *')
            .evaluateAll((els) => els.filter((el) => getComputedStyle(el).opacity === '0').map((el) => el.className));
        expect(zero).toEqual([]);
        // A new render gets the same treatment.
        await pasteText(page, 'Vale checks the board again. [status: free]');
        await expect.poll(async () => (await frameAnimations(page)).map((a) => `${a.name} ${a.state}`).sort()).toEqual([
            'stCardIn finished',
            'stDotBlink paused',
            'stGlow paused',
        ]);
        await page.getByRole('switch', { name: 'Pause animations' }).uncheck();
        await expect.poll(async () => (await frameAnimations(page)).filter((a) => a.endless).map((a) => a.state)).toEqual(['running', 'running']);
    });

    const n = 13;
    const css = Array.from({ length: n }, (_, i) => `.b${i}{display:inline-block;animation:spin${i} ${1 + i / 10}s linear infinite}@keyframes spin${i}{to{transform:rotate(1turn)}}`).join('');
    const spans = Array.from({ length: n }, (_, i) => `<span class="b${i}">${i}</span>`).join(' ');

    test('In SillyTavern mode gives a Custom CSS snippet for each step and ends on the override', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await openDemo(page);
        await pasteText(page, `<style>${css}</style>${spans}`);
        await expect(panel(page).getByTestId('animation-count')).toHaveText(`${n} running, ${n} endless`);
        await openPanel(page);
        await panel(page).getByRole('button', { name: 'Find the costly animation' }).click();
        const search = panel(page).getByTestId('costly-search');
        await expect(search).toContainText('User Settings > Custom CSS');
        await expect(search.getByTestId('costly-step')).toHaveText('This snippet pauses 7 of the 13 animations still in question.');
        const first = Array.from({ length: 7 }, (_, i) => `.mes_text .custom-b${i} { animation-play-state: paused !important; }`).join('\n');
        await expect(search.getByTestId('costly-css')).toHaveText(first);
        await search.getByRole('button', { name: 'Copy', exact: true }).click();
        // The Windows clipboard turns line breaks into CRLF.
        expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(first);
        // The preview keeps playing: the user watches SillyTavern.
        await expect.poll(async () => (await frameAnimations(page)).filter((a) => a.state !== 'running').length).toBe(0);
        // No: the next snippet holds half of the other 6.
        await search.getByRole('button', { name: 'No', exact: true }).click();
        await expect(search.getByTestId('costly-css')).toHaveText([7, 8, 9].map((i) => `.mes_text .custom-b${i} { animation-play-state: paused !important; }`).join('\n'));
        expect(await answerToward(page, 'spin9')).toBeLessThanOrEqual(3);
        const result = panel(page).getByTestId('costly-result');
        await expect(result.getByTestId('costly-override')).toHaveText('.mes_text .custom-b9 { animation: none !important; }');
        await result.getByRole('button', { name: 'Copy Custom CSS' }).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('.mes_text .custom-b9 { animation: none !important; }');
    });

    test('Find the costly animation needs at most 4 answers for 13 animations, and Not sure repeats the step', async ({ page }) => {
        await openDemo(page);
        await pasteText(page, `<style>${css}</style>${spans}`);
        await expect(panel(page).getByTestId('animation-count')).toHaveText(`${n} running, ${n} endless`);
        await openPanel(page, 'In this preview');
        for (const target of ['spin0', 'spin8', 'spin12']) {
            await panel(page).getByRole('button', { name: 'Find the costly animation' }).click();
            const search = panel(page).getByTestId('costly-search');
            await expect(search.getByTestId('costly-step')).toContainText('7 of the 13');
            await search.getByRole('button', { name: 'Not sure' }).click();
            await expect(search.getByTestId('costly-step')).toContainText('7 of the 13');
            let answers = 0;
            while (await search.isVisible()) {
                const testing = await row(page, target).getAttribute('data-testing');
                await search.getByRole('button', { name: testing === null ? 'No' : 'Yes', exact: true }).click();
                answers++;
            }
            expect(answers).toBeLessThanOrEqual(4);
            await expect(row(page, target)).toHaveAttribute('aria-selected', 'true');
            await expect(elementPanel(page).getByTestId('element-tag')).toContainText(`class="b${target.slice(4)}"`);
        }
        // The search pauses nothing once it ends.
        await expect.poll(async () => (await frameAnimations(page)).filter((a) => a.state !== 'running').length).toBe(0);
    });

    test('10. Styled by marks border-color overridden by a later border', async ({ page }) => {
        await openDemo(page);
        await page.getByRole('button', { name: 'Pipette' }).click();
        await expect(frame(page).locator('.mes_text [data-rp-src]').first()).toBeAttached();
        await frame(page).locator('.custom-st-card').click({ position: { x: 2, y: 2 } });
        await expect(elementPanel(page).getByTestId('element-tag')).toContainText('class="st-card"');
        const rules = elementPanel(page).locator('[data-testid="styled-rule"]');
        const first = rules.filter({ has: page.locator('.knob-property', { hasText: /^border-color$/ }) });
        const later = rules.filter({ has: page.locator('.knob-property', { hasText: /^border$/ }) });
        await expect(first.locator('.knob-row', { hasText: 'border-color' })).toHaveClass(/overridden/);
        await expect(later.locator('.knob-row', { hasText: /^border/ })).not.toHaveClass(/overridden/);
        // SillyTavern's own rules sit in a closed group.
        const st = elementPanel(page).getByTestId('sillytavern-styles');
        await expect(st).toBeVisible();
        await expect(st).not.toHaveAttribute('open', '');
    });
});

test.describe('Sola on its capture chat', () => {
    test.skip(!hasSola, 'examples/private has no Sola preset or Sola chat');

    test('1. the Animations panel lists solaMonRec and links it to the Monitor card', async ({ page }) => {
        await openSola(page);
        await openPanel(page);
        const rec = row(page, 'solaMonRec');
        await expect(rec).toContainText('endless');
        await expect(rec.getByTestId('animation-element')).toHaveText('span.sola-mon-rec');
        await expect(rec.getByTestId('animation-script').first()).toHaveText("04.01 Card: Sola's Monitor");
        await expect(rec.getByTestId('animation-script').last()).toHaveText("04.01 Card: Sola's Monitor");
        if (existsPrivate()) {
            mkdirSync(join(PRIVATE_DIR, 'screenshots'), { recursive: true });
            await page.screenshot({ path: join(PRIVATE_DIR, 'screenshots', 'phase6-animations-sola.png') });
        }
    });

    test('6. Find the costly animation in SillyTavern mode ends on the override for the REC dot', async ({ page }) => {
        await openSola(page);
        await openPanel(page);
        await panel(page).getByRole('button', { name: 'Find the costly animation' }).click();
        const search = panel(page).getByTestId('costly-search');
        let answers = 0;
        while (await search.isVisible()) {
            const testing = await row(page, 'solaMonRec').getAttribute('data-testing');
            // The snippet pauses the REC dot exactly when it is in the half being tested.
            const snippet = await search.getByTestId('costly-css').textContent();
            expect(snippet!.includes('.custom-sola-mon-rec')).toBe(testing !== null);
            await search.getByRole('button', { name: testing === null ? 'No' : 'Yes', exact: true }).click();
            answers++;
            expect(answers).toBeLessThanOrEqual(4);
        }
        await expect(panel(page).getByTestId('costly-override')).toHaveText('.mes_text .custom-sola-mon-rec { animation: none !important; }');
        await expect(row(page, 'solaMonRec')).toHaveAttribute('aria-selected', 'true');
    });

    test('3. Find the costly animation ends on the REC dot within 4 answers', async ({ page }) => {
        await openSola(page);
        await openPanel(page, 'In this preview');
        await panel(page).getByRole('button', { name: 'Find the costly animation' }).click();
        let answers = 0;
        while (await panel(page).getByTestId('costly-search').isVisible()) {
            const testing = await row(page, 'solaMonRec').getAttribute('data-testing');
            await panel(page).getByRole('button', { name: testing === null ? 'No' : 'Yes', exact: true }).click();
            answers++;
            expect(answers).toBeLessThanOrEqual(4);
        }
        await expect(row(page, 'solaMonRec')).toHaveAttribute('aria-selected', 'true');
        await expect(elementPanel(page).getByTestId('element-tag')).toContainText('sola-mon-rec');
        await expect(page.getByTestId('pipette-picked')).toBeVisible();
    });

    test('4 and 5. Limit loops changes only the REC declaration, and Copy Custom CSS gives the override', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        await openSola(page);
        await openPanel(page);
        await row(page, 'solaMonRec').click();
        const fixes = panel(page).getByTestId('animation-fixes');
        await expect(fixes.getByTestId('custom-css')).toHaveText('.mes_text .custom-sola-mon-rec { animation: none !important; }');
        await fixes.getByRole('button', { name: 'Copy Custom CSS' }).click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('.mes_text .custom-sola-mon-rec { animation: none !important; }');

        const before = await page.evaluate(() => window.__pipette?.runs ?? 0);
        await fixes.getByRole('button', { name: 'Limit loops' }).click();
        await expect.poll(() => page.evaluate(() => window.__pipette?.runs ?? 0)).toBeGreaterThan(before);
        await page.getByRole('button', { name: 'Export' }).click();
        await page.getByRole('menuitem', { name: /Full preset/ }).click();
        const dialog = page.getByRole('dialog', { name: 'Review changes' });
        await expect(dialog.getByTestId('review-script')).toHaveCount(1);
        const script = dialog.getByTestId('review-script');
        await expect(script).toHaveAttribute('data-name', "04.01 Card: Sola's Monitor");
        await expect(script.locator('.review-field')).toHaveCount(1);
        await expect(script.locator('.review-field strong')).toHaveText('Replace With');
        const removed = (await script.locator('.diff-removed').allTextContents()).map((t) => t.slice(1));
        const added = (await script.locator('.diff-added').allTextContents()).map((t) => t.slice(1));
        expect(removed.length).toBe(added.length);
        // The only difference between the old and new text is the one count.
        const old = removed.join('\n');
        const now = added.join('\n');
        expect(now).toBe(old.replace('animation:solaMonRec 1.3s ease-in-out infinite', 'animation:solaMonRec 1.3s ease-in-out 3'));
        expect(now).not.toBe(old);
    });
});

function existsPrivate(): boolean {
    return hasSola;
}

test.describe('the step view', () => {
    test('8. Bride on the Flux chat shows <details class="ffl" added at FF6a5 Ledger: Frame, from Show step', async ({ page }) => {
        test.skip(!bridePreset || !fluxChat, 'examples/private has no Bride preset or Flux chat');
        await freshApp(page);
        await openFile(page, 'Open preset', bridePreset!);
        await openFile(page, 'Open chat', fluxChat!);
        await waitForRender(page);
        const ledger = await revealRow(page, 'FF6a5 Ledger: Frame');
        await ledger.hover();
        await ledger.getByRole('button', { name: 'More for FF6a5 Ledger: Frame' }).click();
        await page.getByRole('menuitem', { name: 'Show step' }).click();
        const view = page.getByTestId('step-view');
        await expect(view.getByTestId('step-script')).toHaveText(/FF6a5 Ledger: Frame$/);
        const added = view.locator('.step-diff mark.diff-char-added');
        await expect.poll(async () => (await added.allTextContents()).join('')).toContain('<details class="ffl"');
        await expect(page.frameLocator('iframe[title="Step preview"]').locator('details.custom-ffl')).toBeAttached();

        // The arrow keys move one step, and the script link selects the script in the list.
        const position = view.getByTestId('step-position');
        const at = Number((await position.textContent())!.match(/Step (\d+)/)![1]);
        await page.locator('body').press('ArrowRight');
        await expect(position).toContainText(`Step ${at + 1} of`);
        await page.locator('body').press('ArrowLeft');
        await expect(position).toContainText(`Step ${at} of`);
        await view.getByTestId('step-script').click();
        await expect(page.getByRole('region', { name: 'Script editor' }).locator('.editor-title')).toHaveText('FF6a5 Ledger: Frame');
        if (existsSync(PRIVATE_DIR)) {
            mkdirSync(join(PRIVATE_DIR, 'screenshots'), { recursive: true });
            await page.screenshot({ path: join(PRIVATE_DIR, 'screenshots', 'phase6-steps-bride.png') });
        }
    });

    test('9. scrubbing through every step of Sola keeps each diff under 200 ms or shows the note', async ({ page }) => {
        test.skip(!hasSola, 'examples/private has no Sola preset or Sola chat');
        await openSola(page);
        await page.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Steps' }).click();
        const view = page.getByTestId('step-view');
        const total = Number((await view.getByTestId('step-position').textContent())!.match(/of (\d+)/)![1]);
        expect(total).toBeGreaterThan(20);
        await expect.poll(() => page.evaluate(() => window.__pipette?.stepMs?.length ?? 0)).toBe(1);
        for (let k = 1; k < total; k++) {
            await page.locator('body').press('ArrowRight');
            await expect.poll(() => page.evaluate(() => window.__pipette?.stepMs?.length ?? 0)).toBe(k + 1);
        }
        const timings = await page.evaluate(() => window.__pipette!.stepMs!);
        expect(timings.length).toBe(total);
        for (const t of timings) expect(t.note || t.diffMs < 200, `step #${t.step}: ${t.diffMs.toFixed(1)} ms`).toBe(true);
        const sorted = timings.map((t) => t.roundTripMs).sort((a, b) => a - b);
        console.log(
            `Sola steps: ${total}, diff max ${Math.max(...timings.map((t) => t.diffMs)).toFixed(1)} ms, round trip median ${sorted[Math.floor(sorted.length / 2)]!.toFixed(1)} ms, max ${sorted.at(-1)!.toFixed(1)} ms, notes ${timings.filter((t) => t.note).length}`,
        );
    });
});

const ALL_FIXES = ['lazy', 'literal-first', 'check-ahead', 'lazy+literal-first', 'lazy+check-ahead', 'literal-first+check-ahead', 'lazy+literal-first+check-ahead'];

/** Waits for the faster-pattern check of the open script and returns each rewrite's id, offer, and text. */
async function fasterPatterns(page: Page): Promise<{ id: string; offered: boolean; text: string }[]> {
    const faster = page.getByRole('region', { name: 'Script editor' }).getByTestId('faster-patterns');
    await expect(faster.locator('[data-rewrite]').first()).toBeVisible({ timeout: 30_000 });
    return faster.locator('[data-rewrite]').evaluateAll((els) =>
        els.map((el) => ({ id: el.getAttribute('data-rewrite')!, offered: el.hasAttribute('data-offered'), text: el.textContent ?? '' })),
    );
}

test('7. the editor offers all three fixes for Shiro\'s scripts 26 to 30, and applying all three keeps the preview', async ({ page }) => {
    test.setTimeout(180_000);
    const shiro = findPrivate('shiro');
    const chat = existsSync(PRIVATE_DIR) ? readdirSync(PRIVATE_DIR).find((f) => /^flux.*shiro\.jsonl$/i.test(f)) : undefined;
    test.skip(!shiro || !chat, 'examples/private has no Shiro preset or Shiro chat');
    await freshApp(page);
    await openFile(page, 'Open preset', shiro!);
    await openFile(page, 'Open chat', join(PRIVATE_DIR, chat!));
    await waitForRender(page);
    const before = await frame(page).locator('.mes_text').innerHTML();
    const editor = page.getByRole('region', { name: 'Script editor' });
    const names = ['26 Tracker: Your Card', '27 Tracker: Side Characters', '28 Tracker: Open Threads', '29 Tracker: Thread Items', '30 Tracker: Character Cards'];
    for (const name of names) {
        await (await revealRow(page, name)).click();
        await expect(editor.getByLabel('Script Name')).toHaveValue(name);
        const checks = await fasterPatterns(page);
        // 29 starts with (?:^|\n), which has no literal to move.
        const expected = name.startsWith('29') ? ALL_FIXES.filter((id) => !id.includes('literal-first')) : ALL_FIXES;
        expect({ name, ids: checks.map((c) => c.id) }).toEqual({ name, ids: expected });
        for (const c of checks) expect({ name, id: c.id, offered: c.offered, same: c.text.includes('gives the same output on') }).toEqual({ name, id: c.id, offered: true, same: true });
        await expect(editor.getByTestId('older-browsers')).toBeVisible();
        console.log(`Chromium ${name}: ${checks.map((c) => `${c.id}: ${/takes ([\d.]+ ms) in place of ([\d.]+ ms)/.exec(c.text)?.slice(1).join(' vs ')}`).join('; ')}`);
    }
    await (await revealRow(page, '27 Tracker: Side Characters')).click();
    await expect(editor.locator('[data-warning="greedy-lookbehind"]')).toBeVisible();
    await fasterPatterns(page);
    const runs = await page.evaluate(() => window.__pipette?.runs ?? 0);
    await editor.locator('[data-rewrite="lazy+literal-first+check-ahead"]').getByRole('button', { name: 'Make the lookbehind lazy, move the literal first, and check ahead first' }).click();
    await expect.poll(() => page.evaluate(() => window.__pipette?.runs ?? 0)).toBeGreaterThan(runs);
    await expect(editor.locator('[data-warning="greedy-lookbehind"]')).toHaveCount(0);
    await expect.poll(() => frame(page).locator('.mes_text').innerHTML()).toBe(before);
});

test('8. the editor offers Check ahead first for Bride Beta 1 Rows', async ({ page }) => {
    test.setTimeout(120_000);
    const beta1 = existsSync(PRIVATE_DIR) ? readdirSync(PRIVATE_DIR).find((f) => /bride.*beta.?1.*\.json$/i.test(f)) : undefined;
    test.skip(!beta1 || !fluxChat, 'examples/private has no Bride Beta 1 preset or Flux chat');
    await freshApp(page);
    await openFile(page, 'Open preset', join(PRIVATE_DIR, beta1!));
    await openFile(page, 'Open chat', fluxChat!);
    await waitForRender(page);
    await (await revealRow(page, 'FF6a5 Ledger: Rows')).click();
    const checks = await fasterPatterns(page);
    expect(checks.map((c) => ({ id: c.id, offered: c.offered }))).toEqual([{ id: 'check-ahead', offered: true }]);
    console.log(`Chromium FF6a5 Ledger: Rows: check-ahead: ${/takes ([\d.]+ ms) in place of ([\d.]+ ms)/.exec(checks[0]!.text)?.slice(1).join(' vs ')}`);
});
