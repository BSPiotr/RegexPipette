// Copies SillyTavern's chat CSS into src/render/st-message.css for the preview frame.
// Run: node scripts/extract-st-css.ts (needs reference/sillytavern/).
// The files are copied whole, so theme CSS that targets any SillyTavern selector still
// applies. @import lines are removed, and relative url() references become `none`, since
// SillyTavern's images aren't bundled. src/render/frame.css then fits the page to the frame.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const ST = join(ROOT, 'reference', 'sillytavern');
// The order SillyTavern links them in public/index.html:36-44. The other files there style
// panels and popups outside the chat.
const SOURCES = [
    'public/style.css',
    'public/css/st-tailwind.css',
    'public/css/toggle-dependent.css',
    'public/css/mobile-styles.css',
];

const head = readFileSync(join(ST, '.git', 'HEAD'), 'utf8').trim();
const commit = head.startsWith('ref:') ? readFileSync(join(ST, '.git', head.slice(5)), 'utf8').trim() : head;
const version = (JSON.parse(readFileSync(join(ST, 'package.json'), 'utf8')) as { version: string }).version;

const parts = SOURCES.map((source) => {
    const text = readFileSync(join(ST, source), 'utf8')
        .replace(/\r\n/g, '\n')
        .replace(/^@charset[^;]*;\n?/m, '')
        .replace(/^@import[^;]*;\n?/gm, '')
        .replace(/url\(\s*(?!['"]?(?:data:|https?:|#))[^)]*\)/g, 'none');
    return `/* ${source} */\n${text.trim()}\n`;
});

const header = `/*
 * SillyTavern's chat CSS, copied by scripts/extract-st-css.ts. Do not edit.
 * Source: SillyTavern ${version} (staging), commit ${commit}, files ${SOURCES.join(', ')}.
 * AGPL-3.0, like SillyTavern.
 */

`;
writeFileSync(join(ROOT, 'src', 'render', 'st-message.css'), header + parts.join('\n'));
console.log('Wrote src/render/st-message.css');
