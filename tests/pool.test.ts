import { describe, expect, it } from 'vitest';
import type { WorkerHandle } from '../src/worker/supervisor.ts';
import { PipelineWorkerPool } from '../src/worker/pool.ts';
import { createNodeWorker } from '../src/worker/node.ts';

/** A worker that fails to load: it raises an error and never says it's ready. */
function brokenWorker(): WorkerHandle {
    let fail: ((error: unknown) => void) | null = null;
    queueMicrotask(() => fail?.(new Error('The worker script failed to load.')));
    return {
        post: () => {},
        onMessage: () => {},
        onError: (listener) => (fail = listener),
        terminate: () => {},
    };
}

describe('worker pool', () => {
    it('rejects, rather than waiting forever, when its workers fail to load', async () => {
        const pool = new PipelineWorkerPool(brokenWorker, 300);
        await new Promise((resolve) => setTimeout(resolve, 0));
        await expect(pool.run([], 'text', { user: 'U', char: 'C' }, { target: 'display', placement: 2 })).rejects.toThrow(/failed to load/);
        pool.dispose();
    });

    it('replaces a worker that failed while idle', async () => {
        let n = 0;
        // The first worker fails after it starts; the rest are real workers.
        const pool = new PipelineWorkerPool(() => (n++ === 0 ? brokenWorker() : createNodeWorker()), 1000);
        try {
            await new Promise((resolve) => setTimeout(resolve, 0));
            const result = await pool.run([], 'text', { user: 'U', char: 'C' }, { target: 'display', placement: 2 });
            expect(result.output).toBe('text');
        } finally {
            pool.dispose();
        }
    });
});
