import { describe, expect, it } from 'vitest';
import { runPipeline, type RegexScript } from '../src/core/index.ts';
import { createNodeWorker } from '../src/worker/node.ts';
import { runPipelineSupervised } from '../src/worker/supervisor.ts';

function script(scriptName: string, findRegex: string, replaceString: string): RegexScript {
    return {
        scriptName,
        findRegex,
        replaceString,
        trimStrings: [],
        placement: [2],
        disabled: false,
        markdownOnly: false,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };
}

const context = { user: 'Rin', char: 'Vale' };

describe('worker time limit', () => {
    it('marks a catastrophic-backtracking regex as timed out and runs the rest', async () => {
        const scripts = [
            script('Before', '/^/', '> '),
            // (a+)+$ on "aaa...a!" backtracks exponentially.
            script('Backtracking', '/(a+)+$/', 'never'),
            script('After', '/a/g', 'b'),
        ];
        const input = 'a'.repeat(40) + '!';
        const started = Date.now();
        const result = await runPipelineSupervised(
            createNodeWorker,
            scripts,
            input,
            context,
            { target: 'saved', placement: 2 },
            { timeLimitMs: 300 },
        );
        expect(Date.now() - started).toBeLessThan(10000);
        expect(result.results.map((r) => r.status)).toEqual(['ran', 'timed out', 'ran']);
        const [before, slow, after] = result.results;
        expect(slow!.input).toBe(before!.output);
        expect(slow!.output).toBe(slow!.input);
        expect(after!.input).toBe(slow!.output);
        expect(result.output).toBe('> ' + 'b'.repeat(40) + '!');
    });

    it('gives the same result as an in-process run when nothing times out', async () => {
        const scripts = [script('One', '/x/g', 'y'), script('Two', '/y/g', '[$&]')];
        const supervised = await runPipelineSupervised(createNodeWorker, scripts, 'axbx', context, {
            target: 'saved',
            placement: 2,
        });
        const direct = runPipeline(scripts, 'axbx', context, { target: 'saved', placement: 2 });
        expect(supervised.output).toBe(direct.output);
        expect(supervised.results.map(({ durationMs: _d, ...r }) => r)).toEqual(
            direct.results.map(({ durationMs: _d, ...r }) => r),
        );
    });
});
