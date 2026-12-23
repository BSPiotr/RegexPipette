// Saves a picture of one message as the app's preview shows it: npm run shot -- --preset <file> --text <file> --out <file.png>
//
// The app itself renders the message. It is built in memory, and Playwright answers the
// browser's requests from that build, so there is no server to stop. The options become a saved
// session, which the app restores as it does after a reload.

import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium, type Browser, type Frame, type Page } from '@playwright/test';
import { build } from 'vite';
import type { Session } from '../ui/model.ts';
import { SESSION_DB } from '../ui/session.ts';
import { errorText, fail, INPUT_HELP, INPUT_OPTIONS, loadInput, type CliInput, type TextFile } from './input.ts';

const HELP = `Usage: npm run shot -- [options]

Saves a PNG of one message as the preview shows it in Display.

${INPUT_HELP}
  --out <file.png>     write the picture here
  --width <name>       desktop or narrow, as in the preview (default desktop)
  --open <which>       all opens every <details> before the picture, and none closes
                       them. Without it they stay as the scripts wrote them
  --html <file>        also write the message's HTML, before --open changes it
  --help               show this help
`;

const ROOT = resolve(import.meta.dirname, '..', '..');
/** No request reaches this address. IndexedDB needs a secure origin, so it is https. */
const ORIGIN = 'https://regex-pipette.invalid';
/** Covers a suite of slow scripts, each stopped after a second. */
const RENDER_TIMEOUT_MS = 180_000;

const TYPES: Record<string, string> = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
    woff2: 'font/woff2',
    woff: 'font/woff',
    ttf: 'font/ttf',
    json: 'application/json',
};

type WidthName = 'desktop' | 'narrow';

/** Builds the app in memory. Returns each file's content by its path. */
async function buildApp(): Promise<Map<string, string | Uint8Array>> {
    const result = await build({
        root: ROOT,
        configFile: resolve(ROOT, 'vite.config.ts'),
        base: '/',
        logLevel: 'error',
        build: { write: false },
    });
    const files = new Map<string, string | Uint8Array>();
    for (const bundle of Array.isArray(result) ? result : [result]) {
        if (!('output' in bundle)) continue;
        for (const item of bundle.output) files.set(`/${item.fileName}`, item.type === 'chunk' ? item.code : item.source);
    }
    return files;
}

function sessionFor(input: CliInput, width: WidthName): Partial<Session> {
    const { source } = input;
    // The character source runs after the preset, so the order matches `npm run pipette`.
    const scriptsFile = (file: TextFile | null, id: string, from: 'preset' | 'character') =>
        file ? [{ id, fileName: basename(file.path), text: file.text, source: from }] : [];
    return {
        version: 2,
        files: [...scriptsFile(input.preset, 'f1', 'preset'), ...scriptsFile(input.regex, 'f2', 'character')],
        globalVariables: input.globalVariables,
        depthOverride: input.depth,
        seed: '0',
        target: 'display',
        view: 'modified',
        width,
        ...(source.kind === 'chat'
            ? {
                  source: 'chat',
                  chatFile: { fileName: basename(source.file.path), text: source.file.text },
                  messageIndex: source.index,
                  inputIsSaved: true,
              }
            : {
                  source: 'paste',
                  pasted: { text: source.file.text, role: 'ai', depth: 0 },
                  userName: source.user,
                  charName: source.char,
                  inputIsSaved: false,
              }),
    };
}

/** Saves the session from an empty page of the same origin, where the app isn't running yet. */
async function saveSession(page: Page, session: Partial<Session>): Promise<void> {
    await page.goto(`${ORIGIN}/empty`);
    await page.evaluate(
        ({ db, value }) =>
            new Promise<void>((done, reject) => {
                const request = indexedDB.open(db.name, db.version);
                request.onupgradeneeded = () => request.result.createObjectStore(db.store);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                    const tx = request.result.transaction(db.store, 'readwrite');
                    tx.objectStore(db.store).put(value, db.key);
                    tx.onerror = () => reject(tx.error);
                    tx.oncomplete = () => {
                        request.result.close();
                        done();
                    };
                };
            }),
        { db: SESSION_DB, value: session },
    );
}

/** The preview's frame, once the app has rendered the message into it. */
async function renderedFrame(page: Page): Promise<Frame> {
    // The app shows its own errors, such as a run that failed, in a banner.
    const outcome = await page.waitForFunction(
        () => {
            const error = document.querySelector('.error-banner')?.textContent;
            return error ? { error } : (window.__pipette?.renderedRun ?? 0) > 0 ? { error: '' } : null;
        },
        undefined,
        { timeout: RENDER_TIMEOUT_MS },
    );
    const { error } = (await outcome.jsonValue())!;
    if (error) throw new Error(error);
    const frame = await (await page.waitForSelector('iframe[title="Display preview"]')).contentFrame();
    if (!frame) throw new Error('The preview has no frame.');
    // Code blocks get their colors after the first render.
    await frame.waitForFunction(() => [...document.querySelectorAll('.mes_text pre code')].every((code) => code.classList.contains('hljs')));
    return frame;
}

/** Waits for the fonts, and for the frame to reach the height of its content. */
async function settle(page: Page, frame: Frame): Promise<{ width: number; height: number }> {
    await frame.evaluate(() => document.fonts.ready.then(() => undefined));
    const preview = page.locator('.preview-frame');
    let last = '';
    for (let same = 0; same < 3; ) {
        await page.waitForTimeout(100);
        const box = await preview.boundingBox();
        const size = JSON.stringify([box?.width, box?.height]);
        same = size === last ? same + 1 : 0;
        last = size;
    }
    const box = (await preview.boundingBox())!;
    return { width: Math.ceil(box.width), height: Math.ceil(box.height) };
}

async function launch(): Promise<Browser> {
    try {
        return await chromium.launch();
    } catch (error) {
        if (/Executable doesn't exist/i.test(errorText(error))) {
            throw new Error('Chromium for Playwright is not installed. Install it with: npx playwright install chromium', { cause: error });
        }
        throw error;
    }
}

function write(file: string, content: string | Uint8Array): void {
    mkdirSync(dirname(resolve(file)), { recursive: true });
    writeFileSync(file, content);
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            ...INPUT_OPTIONS,
            out: { type: 'string' },
            width: { type: 'string', default: 'desktop' },
            open: { type: 'string' },
            html: { type: 'string' },
            help: { type: 'boolean', default: false },
        },
        strict: true,
    });
    if (values.help) {
        process.stdout.write(HELP);
        return;
    }
    const { width, open, out } = values;
    if (width !== 'desktop' && width !== 'narrow') fail('--width must be desktop or narrow.');
    if (open !== undefined && open !== 'all' && open !== 'none') fail('--open must be all or none.');
    if (!out) fail('Give --out, the PNG file to write.');
    const session = sessionFor(loadInput(values), width);

    const browser = await launch();
    try {
        const files = await buildApp();
        const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
        await page.route('**/*', async (route) => {
            const url = new URL(route.request().url());
            // Nothing leaves the computer. The preview blocks external media by default too.
            if (url.origin !== ORIGIN) return route.abort();
            if (url.pathname === '/empty') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
            const path = url.pathname === '/' ? '/index.html' : url.pathname;
            const body = files.get(path);
            if (body === undefined) return route.fulfill({ status: 404 });
            const contentType = TYPES[path.split('.').at(-1)!] ?? 'application/octet-stream';
            await route.fulfill({ contentType, body: typeof body === 'string' ? body : Buffer.from(body) });
        });
        await saveSession(page, session);
        await page.goto(`${ORIGIN}/`);
        const frame = await renderedFrame(page);

        if (values.html) write(values.html, await frame.locator('.mes_text').first().innerHTML());
        if (open) {
            await frame.evaluate((all) => {
                for (const details of document.querySelectorAll('details')) {
                    // Opening one <details> closes the others that share its name.
                    if (all) details.removeAttribute('name');
                    details.open = all;
                }
            }, open === 'all');
        }

        // The preview alone, in the corner of a page of its size.
        await page.addStyleTag({
            content: `body * { visibility: hidden !important; }
                .preview-frame, .preview-frame * { visibility: visible !important; }
                .preview-frame { position: fixed !important; top: 0; left: 0; z-index: 2147483647; }`,
        });
        const size = await settle(page, frame);
        await page.setViewportSize(size);
        const png = await page.screenshot({ animations: 'disabled' });
        write(out, png);
        process.stdout.write(`Saved ${out}, ${size.width} by ${size.height} pixels.\n`);
    } finally {
        await browser.close();
    }
}

main().catch((error: unknown) => fail(errorText(error)));
