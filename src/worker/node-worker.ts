// Node worker_threads entry, used by the CLI and the tests.

import { parentPort } from 'node:worker_threads';
import type { WorkerMessage, WorkerRequest } from './protocol.ts';
import { handleMessage, warmUp } from './runner.ts';

if (!parentPort) throw new Error('node-worker.ts must run in a worker thread.');
const port = parentPort;

port.on('message', (request: WorkerRequest) => handleMessage(request, (message: WorkerMessage) => port.postMessage(message)));
warmUp();
port.postMessage({ type: 'ready' } satisfies WorkerMessage);
