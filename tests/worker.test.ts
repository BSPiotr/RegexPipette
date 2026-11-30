import { describe, expect, it } from 'vitest';
import { runPipeline, type RegexScript } from '../src/core/index.ts';
import { createNodeWorker } from '../src/worker/node.ts';
import { PipelineWorkerPool, RunCancelledError } from '../src/worker/pool.ts';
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

    it('keeps one worker between runs, and swaps in the spare after a timeout or a cancel', async () => {
        const pool = new PipelineWorkerPool(createNodeWorker, 300);
        try {
            const quick = [script('One', '/x/g', 'y')];
            const options = { target: 'saved' as const, placement: 2 };
            expect((await pool.run(quick, 'xx', context, options)).output).toBe('yy');
            expect((await pool.run(quick, 'xxx', context, options)).output).toBe('yyy');
            expect(pool.started).toBe(2);

            const slow = [script('Backtracking', '/(a+)+$/', 'never'), script('After', '/a/g', 'b')];
            const timed = await pool.run(slow, 'a'.repeat(40) + '!', context, options);
            expect(timed.results.map((r) => r.status)).toEqual(['timed out', 'ran']);
            expect(pool.started).toBe(3);
            expect((await pool.run(quick, 'x', context, options)).output).toBe('y');

            // A newer run cancels a busy one, and the newer one still finishes.
            const first = pool.run(slow, 'a'.repeat(40) + '!', context, options);
            await new Promise((resolve) => setTimeout(resolve, 50));
            const second = pool.run(quick, 'xx', context, options);
            await expect(first).rejects.toBeInstanceOf(RunCancelledError);
            expect((await second).output).toBe('yy');
        } finally {
            pool.dispose();
        }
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
