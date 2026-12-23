// The command line's input options, --json, and --strict, run as a user runs them.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PUBLIC_DIR, ROOT } from './helpers.ts';

let dir = '';
beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "pipette it's a test "));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function pipette(...args: string[]) {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, 'src/cli/pipette.ts'), ...args], { encoding: 'utf8' });
    return { status, stdout, stderr };
}

function file(name: string, content: unknown): string {
    const path = join(dir, name);
    writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
    return path;
}

const script = (scriptName: string, findRegex: string, more = {}) => ({
    id: scriptName,
    scriptName,
    findRegex,
    replaceString: '{{user}} and {{char}}{{nosuchmacro}}{{getvar::mood}}{{getglobalvar::theme}}',
    trimStrings: [],
    placement: [2],
    disabled: false,
    markdownOnly: true,
    promptOnly: false,
    runOnEdit: false,
    substituteRegex: 1,
    minDepth: null,
    maxDepth: null,
    ...more,
});

interface Report {
    input: Record<string, unknown>;
    target: string;
    depth: number;
    scripts: { index: number; name: string; status: string; skipReason: string | null; matchCount: number; durationMs: number; error: string | null }[];
    unknownMacros: string[];
    unsetVariables: { chat: string[]; global: string[] };
    outputLength: number;
}

describe('npm run pipette', () => {
    it('--user and --char set the names for --text, and --json prints only the report', () => {
        const regex = file('names.json', [script('Card', '/\\[{{char}}: .*?\\]/g'), script('Off', '/x/', { disabled: true })]);
        const text = file("Violet's reply.txt", '[Violet: waiting]');
        const out = join(dir, 'out.txt');
        const run = pipette('--regex', regex, '--text', text, '--user', 'Api', '--char', 'Violet', '--depth', '2', '--json', '--strict', '--out', out);
        expect(run.stderr).toBe('');
        expect(run.status).toBe(0);
        const report = JSON.parse(run.stdout) as Report;
        expect(report).toMatchObject({
            input: { source: 'text', file: text, message: null, user: 'Api', char: 'Violet', length: 17, saved: false },
            target: 'display',
            depth: 2,
            scripts: [
                { index: 0, name: 'Card', status: 'ran', skipReason: null, matchCount: 1, error: null },
                { index: 1, name: 'Off', status: 'skipped', skipReason: 'disabled', matchCount: 0, error: null },
            ],
            unsetVariables: { chat: ['mood'], global: ['theme'] },
        });
        expect(report.unknownMacros.join()).toContain('nosuchmacro');
        expect(report.scripts[0]!.durationMs).toBeGreaterThanOrEqual(0);

        // Without the names, the same script finds nothing.
        const plain = JSON.parse(pipette('--regex', regex, '--text', text, '--json').stdout) as Report;
        expect(plain.input).toMatchObject({ user: 'User', char: 'Character' });
        expect(plain.scripts[0]!.matchCount).toBe(0);
    });

    it('--strict exits with 1 for a script that errors or times out', () => {
        const text = file('slow.txt', 'a'.repeat(40) + '!');
        const bad = file('bad.json', [script('Bad', '/(/g')]);
        const slow = file('slow.json', [script('Slow', '/^(a+)+$/g')]);
        for (const [regex, status] of [
            [bad, 'error'],
            [slow, 'timed out'],
        ] as const) {
            const args = ['--regex', regex, '--text', text, '--timeout', '200', '--json'];
            const strict = pipette(...args, '--strict');
            expect((JSON.parse(strict.stdout) as Report).scripts[0]!.status).toBe(status);
            expect(strict.status).toBe(1);
            expect(pipette(...args).status).toBe(0);
        }
    });

    it('--json reports the message of a chat, which keeps its own names', () => {
        const args = ['--preset', join(PUBLIC_DIR, 'demo-preset.json'), '--chat', join(PUBLIC_DIR, 'demo-chat.jsonl')];
        const report = JSON.parse(pipette(...args, '--message', '2', '--json').stdout) as Report;
        expect(report.input).toMatchObject({ source: 'chat', message: 2, user: 'Rin', saved: true });
        const named = pipette(...args, '--char', 'Violet', '--json');
        expect(named.status).toBe(1);
        expect(named.stdout).toBe('');
        expect(named.stderr).toContain('--user and --char work with --text.');
    });
});
