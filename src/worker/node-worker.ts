// Node worker_threads entry, used by the CLI and the tests.

import { parentPort } from 'node:worker_threads';
import type { RunRequest, WorkerMessage } from './protocol.ts';
import { handleRequest, warmUp } from './runner.ts';

if (!parentPort) throw new Error('node-worker.ts must run in a worker thread.');
const port = parentPort;

port.on('message', (request: RunRequest) => {
    if (request?.type === 'run') handleRequest(request, (message: WorkerMessage) => port.postMessage(message));
});
warmUp();
port.postMessage({ type: 'ready' } satisfies WorkerMessage);
