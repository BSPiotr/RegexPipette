import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '..');
export const PUBLIC_DIR = join(ROOT, 'examples', 'public');
// REGEX_PIPETTE_PRIVATE_DIR points the private tests elsewhere, e.g. at a missing folder to check that they skip.
export const PRIVATE_DIR = process.env.REGEX_PIPETTE_PRIVATE_DIR ?? join(ROOT, 'examples', 'private');

export function readPublic(name: string): string {
    return readFileSync(join(PUBLIC_DIR, name), 'utf8');
}

/**
 * Private examples are matched by pattern, since their file names carry dates and emoji
 * that change between downloads. Returns null when the folder or file is missing.
 */
const PRIVATE_PATTERNS = {
    // Beta 2 fixes the ledger lookbehinds. Beta 1 stays in the folder for comparison only.
    bride: /bride.*beta.?2.*\.json$/i,
    shiro: /shiro.*\.json$/i,
    // The SillyTavern presets. The folder also holds Lumiverse and Tavo files of both.
    vexa: /^st\b.*vexa.*\.json$/i,
    // Pyrxpia's WIP03 test packs also have Sola in their names.
    sola: /^(?!wip).*sola.*\bst\b.*\.json$/i,
    solaWipFull: /^wip03.*sola.*full.*\.json$/i,
    solaWipLite: /^wip03.*sola.*lite.*\.json$/i,
    fluxChat: /^flux.*bride\.jsonl$/i,
} as const;

export type PrivateExample = keyof typeof PRIVATE_PATTERNS;

export function findPrivate(key: PrivateExample): string | null {
    if (!existsSync(PRIVATE_DIR)) return null;
    const name = readdirSync(PRIVATE_DIR).find((file) => PRIVATE_PATTERNS[key].test(file));
    return name ? join(PRIVATE_DIR, name) : null;
}

export function readPrivate(key: PrivateExample): string | null {
    const path = findPrivate(key);
    return path ? readFileSync(path, 'utf8') : null;
}

export function listPrivateFiles(): string[] {
    if (!existsSync(PRIVATE_DIR)) return [];
    return readdirSync(PRIVATE_DIR)
        .filter((file) => /\.jsonl?$/i.test(file))
        .map((file) => join(PRIVATE_DIR, file));
}
