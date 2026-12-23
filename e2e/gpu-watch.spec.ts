// Phase 8: `npm run gpu-watch` against a Chromium started with a debugging port.
// The tests never check GPU numbers. They check what the tool does to the page.

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { StTab } from '../scripts/lib/st-tab.ts';

const ROOT = resolve(import.meta.dirname, '..');
const FIXTURE = pathToFileURL(join(ROOT, 'e2e', 'fixtures', 'st-animations.html')).href;

let chrome: ChildProcess;
let port: number;
let profile: string;
let out: string;
let browser: Browser;
let page: Page;
let chromeLog = '';

async function freePort(): Promise<number> {
    return new Promise((done) => {
        const server = createServer();
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            server.close(() => done(typeof address === 'object' && address ? address.port : 0));
        });
    });
}

async function waitForPort(p: number): Promise<void> {
    for (let i = 0; i < 300; i++) {
        if (chrome.exitCode !== null) break;
        try {
            const r = await fetch(`http://127.0.0.1:${p}/json/version`);
            if (r.ok) return;
        } catch {
            // Not up yet.
        }
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Chromium did not open its debugging port.\n${chromeLog}`);
}

/** Runs the CLI and returns its exit code and output. */
function gpuWatch(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; output: string }> {
    return new Promise((done) => {
        const child = spawn(
            process.execPath,
            [join(ROOT, 'scripts', 'gpu-watch.ts'), '--port', String(port), '--out', out, ...args],
            {
                cwd: ROOT,
                env: { ...process.env, ...env },
                stdio: ['ignore', 'pipe', 'pipe'],
            },
        );
        let output = '';
        child.stdout.on('data', (d: Buffer) => (output += d.toString()));
        child.stderr.on('data', (d: Buffer) => (output += d.toString()));
        child.on('exit', (code) => done({ code, output }));
    });
}

/** Each animation's name and play state, and what the tool could have left in the page. */
async function pageState(p: Page) {
    return p.evaluate(() => ({
        animations: document
            .getAnimations()
            .map((a) => ({ name: (a as CSSAnimation).animationName, state: a.playState })),
        adopted: document.adoptedStyleSheets.length,
        styles: document.querySelectorAll('style').length,
        marker: '__gpuWatchSheets' in window,
    }));
}

test.describe('gpu-watch', () => {
    test.describe.configure({ timeout: 180_000 });

    test.beforeAll(async () => {
        port = await freePort();
        profile = mkdtempSync(join(tmpdir(), 'gpu-watch-profile-'));
        out = mkdtempSync(join(tmpdir(), 'gpu-watch-out-'));
        chrome = spawn(
            chromium.executablePath(),
            [
                '--headless=new',
                // Playwright's own launch() adds this too. Ubuntu 24.04 runners block the sandbox.
                '--no-sandbox',
                `--remote-debugging-port=${port}`,
                `--user-data-dir=${profile}`,
                '--no-first-run',
                '--no-default-browser-check',
                FIXTURE,
            ],
            {
                stdio: ['ignore', 'ignore', 'pipe'],
            },
        );
        chrome.stderr!.on('data', (d: Buffer) => (chromeLog += d.toString()));
        await waitForPort(port);
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
        await expect
            .poll(() =>
                browser
                    .contexts()[0]
                    ?.pages()
                    .find((p) => p.url().startsWith('file:')),
            )
            .toBeTruthy();
        page = browser
            .contexts()[0]!
            .pages()
            .find((p) => p.url().startsWith('file:'))!;
        await page.waitForSelector('#chat');
    });

    test.afterAll(async () => {
        chrome?.kill();
        await new Promise((r) => setTimeout(r, 500));
        for (const dir of [profile, out]) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });

    test('attaches, lists the animations, and leaves every one running when it exits', async () => {
        const before = await pageState(page);
        expect(before.animations).toHaveLength(4);
        const { code, output } = await gpuWatch(['--inventory']);
        expect(code, output).toBe(0);
        expect(output).toContain(
            'CDP reports 4 running animations and document.getAnimations() reports 4. 4 are endless.',
        );
        expect(output).toMatch(/glow\s+message\s+3\s+2\s+/);
        expect(output).toMatch(/spin\s+page\s+1\s+0\s+/);
        const after = await pageState(page);
        expect(after.animations.every((a) => a.state === 'running')).toBe(true);
        // The tool disconnects without closing the browser.
        expect((await fetch(`http://127.0.0.1:${port}/json/version`)).ok).toBe(true);
    });

    test('runs a search, saves the report, and resumes the animations', async () => {
        const { code, output } = await gpuWatch([
            '--metric',
            'paint',
            '--settle',
            '0',
            '--window',
            '0.3',
            '--confirm',
            '1',
        ]);
        expect(code, output).toBe(0);
        expect(output).toContain('Searching 4 endless animations.');
        const folders = readdirSync(out).filter((f) => existsSync(join(out, f, 'run-1.json')));
        expect(folders.length).toBeGreaterThan(0);
        const state = await pageState(page);
        expect(state.animations.every((a) => a.state === 'running')).toBe(true);
    });

    test('resumes every animation after an error', async () => {
        // Measurement 2 is the one with every animation paused.
        const { code, output } = await gpuWatch(['--metric', 'paint', '--settle', '0', '--window', '0.3'], {
            GPU_WATCH_FAIL_AT: '2',
        });
        expect(code).toBe(1);
        expect(output).toContain('Test failure at measurement 2.');
        const state = await pageState(page);
        expect(state.animations).toHaveLength(4);
        expect(state.animations.every((a) => a.state === 'running')).toBe(true);
    });

    test('resumes the animations when the library code throws', async () => {
        const tab = await StTab.attach(browser, page);
        const inv = await tab.inventory();
        const scope = inv.items.map((a) => a.id);
        await expect(async () => {
            try {
                await tab.setRunning(scope, new Set());
                const paused = await pageState(page);
                expect(paused.animations.every((a) => a.state === 'paused')).toBe(true);
                throw new Error('boom');
            } finally {
                await tab.cleanup();
            }
        }).rejects.toThrow('boom');
        expect((await pageState(page)).animations.every((a) => a.state === 'running')).toBe(true);
    });

    test('--try leaves no added CSS in the page', async () => {
        const before = await pageState(page);
        // While the CSS is in, the dots stop.
        const tab = await StTab.attach(browser, page);
        const handle = await tab.addCss('.mes_text .custom-dot { animation-play-state: paused !important; }');
        expect(
            await page.evaluate(() => getComputedStyle(document.querySelector('.custom-dot')!).animationPlayState),
        ).toBe('paused');
        await tab.removeCss(handle);
        expect(
            await page.evaluate(() => getComputedStyle(document.querySelector('.custom-dot')!).animationPlayState),
        ).toBe('running');
        await tab.cleanup();

        const { code, output } = await gpuWatch([
            '--metric',
            'paint',
            '--settle',
            '0',
            '--window',
            '0.3',
            '--try',
            '.mes_text .custom-dot { animation: none !important; }',
        ]);
        expect(code, output).toBe(0);
        expect(output).toContain('with the CSS');
        const after = await pageState(page);
        expect(after.adopted).toBe(before.adopted);
        expect(after.styles).toBe(before.styles);
        expect(after.marker).toBe(false);
        expect(after.animations.every((a) => a.state === 'running')).toBe(true);
    });

    test('marks animations in older messages and flags the gate that matches nothing', async () => {
        const tab = await StTab.attach(browser, page);
        try {
            const inv = await tab.inventory();
            const dots = inv.items.filter((a) => a.name === 'glow').sort((a, b) => (a.mesid ?? 0) - (b.mesid ?? 0));
            expect(dots.map((a) => [a.mesid, a.lastMessage])).toEqual([
                [0, false],
                [1, false],
                [2, true],
            ]);
            expect(dots[0]!.gate).toBe('.mes_text .custom-mes:not(.custom-last_mes) .custom-dot');
            expect(dots[1]!.gate).not.toBeNull();
            expect(dots[2]!.gate).toBeNull();
            expect(inv.endlessInOlder).toBe(2);
            expect(inv.gates).toEqual([
                {
                    selector: '.mes_text .custom-mes:not(.custom-last_mes) .custom-dot',
                    written: '.mes:not(.last_mes) .custom-dot',
                    matches: 0,
                    matchesAsWritten: 2,
                },
            ]);
            const spinner = inv.items.find((a) => a.name === 'spin')!;
            expect(spinner.mesid).toBeNull();
            expect(spinner.compositor.onCompositor).toBe(true);
            expect(dots[0]!.compositor).toMatchObject({ onCompositor: false, unsupported: ['box-shadow'] });
            expect(dots[0]!.properties).toEqual(['box-shadow']);
        } finally {
            await tab.cleanup();
        }
        const { output } = await gpuWatch(['--inventory']);
        expect(output).toContain('2 endless animations run in older messages (not the last one).');
        expect(output).toContain(
            '.mes_text .custom-mes:not(.custom-last_mes) .custom-dot  matches nothing; as written it would match 2',
        );
    });
});
