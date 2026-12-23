// npm run references: fetches each frontend's reference clone and reports how far its
// tracked branch has moved past the commit in src/core/frontends.ts, with the commits that
// touch regex code. It changes nothing; docs/frontends.md says how to update.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FRONTENDS } from '../src/core/frontends.ts';

/** Paths whose changes can change regex behavior, per frontend. */
const WATCH: Record<string, string[]> = {
    sillytavern: [
        'public/scripts/extensions/regex',
        'public/scripts/macros',
        'public/scripts/reasoning.js',
        'public/scripts/chats.js',
        'public/script.js',
        'public/scripts/utils.js',
    ],
    lumiverse: [
        'src/types/regex-script.ts',
        'src/services/regex-scripts.service.ts',
        'src/services/display-regex.service.ts',
        'src/services/prompt-assembly.service.ts',
        'src/utils/regex-sandbox-core.ts',
        'src/macros',
        'frontend/src/hooks/useLoomBuilder.ts',
        'frontend/src/lib/loom/service.ts',
        'src/lumihub/installer.ts',
    ],
};

const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

let behind = 0;
for (const info of Object.values(FRONTENDS)) {
    const { repo, branch, commit } = info.reference;
    if (!repo || !branch || !commit) {
        console.log(`${info.name} has no public source. Check the docs in ${info.notes} by hand.`);
        continue;
    }
    const dir = join('reference', info.id);
    if (!existsSync(dir)) {
        console.log(`${info.name}: ${dir} is missing. Clone it with: git clone --branch ${branch} ${repo} ${dir}`);
        continue;
    }
    let tip: string;
    let head: string;
    try {
        git(dir, 'fetch', '--quiet', 'origin', branch);
        tip = git(dir, 'rev-parse', 'FETCH_HEAD');
        head = git(dir, 'rev-parse', 'HEAD');
    } catch (error) {
        console.log(`${info.name}: can't fetch ${branch}: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
        behind++;
        continue;
    }
    if (tip === commit) {
        console.log(`${info.name}: ${branch} is at ${commit.slice(0, 9)}, as recorded.`);
        if (head !== commit) console.log(`  The clone is checked out at ${head.slice(0, 9)}; check out ${commit.slice(0, 9)}.`);
        continue;
    }
    behind++;
    let count = '?';
    let touched: string;
    try {
        count = git(dir, 'rev-list', '--count', `${commit}..${tip}`);
        touched = git(dir, 'log', '--oneline', `${commit}..${tip}`, '--', ...(WATCH[info.id] ?? []));
    } catch {
        touched = '(the recorded commit is not in the clone; fetch more history)';
    }
    console.log(`${info.name}: ${branch} moved ${count} commits past ${commit.slice(0, 9)} to ${tip.slice(0, 9)}.`);
    console.log(touched ? `  Commits that touch regex code:\n${touched.replace(/^/gm, '    ')}` : '  None of them touch regex code.');
}
process.exitCode = behind > 0 ? 1 : 0;
