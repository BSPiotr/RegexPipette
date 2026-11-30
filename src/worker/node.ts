// Worker factory for Node (CLI and tests).

import { Worker } from 'node:worker_threads';
import type { WorkerMessage } from './protocol.ts';
import type { WorkerFactory } from './supervisor.ts';

const workerUrl = new URL('./node-worker.ts', import.meta.url);

export const createNodeWorker: WorkerFactory = () => {
    const worker = new Worker(workerUrl);
    return {
        post: (request) => worker.postMessage(request),
        onMessage: (listener) => worker.on('message', (message: WorkerMessage) => listener(message)),
        onError: (listener) => worker.on('error', listener),
        terminate: () => void worker.terminate(),
    };
};
