// `npm run shot`: the picture of a message, from the app's own preview.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ROOT } from '../tests/helpers.ts';
import { publicFile } from './helpers.ts';

function shot(args: string[], env: Record<string, string> = {}) {
    return spawnSync(process.execPath, [join(ROOT, 'src/cli/shot.ts'), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

/** The picture's size, and how many colors its last 1000 rows have. */
async function readPicture(page: Page, path: string) {
    return page.evaluate(
        async (url) => {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement('canvas');
            const { width, height } = image;
            canvas.width = width;
            // The bottom 1000 rows, since a canvas is limited in size.
            const rows = (canvas.height = Math.min(height, 1000));
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, rows - height);
            const data = new Uint32Array(context.getImageData(0, 0, width, rows).data.buffer);
            return { width, height, colors: new Set(data).size };
        },
        `data:image/png;base64,${readFileSync(path).toString('base64')}`,
    );
}

test('1. shot saves the demo message as a picture that is not blank', async ({ page }, info) => {
    const dir = info.outputPath("it's a folder");
    const args = ['--preset', publicFile('demo-preset.json'), '--chat', publicFile('demo-chat.jsonl'), '--message', '2'];
    const out = join(dir, 'a shot.png');
    const html = join(dir, 'a shot.html');
    const run = shot([...args, '--out', out, '--html', html]);
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    const picture = await readPicture(page, out);
    expect(picture.width).toBe(960);
    expect(picture.height).toBeGreaterThan(60);
    expect(picture.colors).toBeGreaterThan(20);
    expect(readFileSync(html, 'utf8')).toContain('points to a rack');

    const narrow = join(dir, 'narrow.png');
    expect(shot([...args, '--width', 'narrow', '--out', narrow]).status).toBe(0);
    expect((await readPicture(page, narrow)).width).toBe(480);
});

test('2. --open changes every <details>, and a very tall message is captured to its end', async ({ page }, info) => {
    mkdirSync(info.outputPath(), { recursive: true });
    const text = info.outputPath('tall.txt');
    const lines = Array.from({ length: 700 }, (_, i) => `Line ${i}`).join('\n\n');
    writeFileSync(text, `<details name="a"><summary>One</summary>\n\n${lines}\n\n</details>\n<details name="a" open><summary>Two</summary>\n\nEnd\n\n</details>`);
    const args = ['--preset', publicFile('demo-preset.json'), '--text', text];
    const heights: number[] = [];
    for (const open of [['--open', 'none'], [], ['--open', 'all']]) {
        const out = info.outputPath(`tall-${heights.length}.png`);
        const run = shot([...args, ...open, '--out', out]);
        expect(run.stderr).toBe('');
        const picture = await readPicture(page, out);
        expect(picture.colors).toBeGreaterThan(20);
        heights.push(picture.height);
    }
    expect(heights[1]).toBeGreaterThan(heights[0]!);
    expect(heights[2]).toBeGreaterThan(16_384);
});

test('3. shot names the command that installs a missing Chromium, and rejects wrong options', async ({ browserName: _ }, info) => {
    const out = info.outputPath('none.png');
    const args = ['--preset', publicFile('demo-preset.json'), '--chat', publicFile('demo-chat.jsonl'), '--out', out];
    const missing = shot(args, { PLAYWRIGHT_BROWSERS_PATH: info.outputPath('no browsers') });
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('npx playwright install chromium');
    expect(shot([...args, '--width', 'wide']).stderr).toContain('--width must be desktop or narrow.');
    expect(existsSync(out)).toBe(false);
});
