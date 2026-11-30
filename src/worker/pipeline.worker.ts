// Browser worker entry. Load with
// new Worker(new URL('./pipeline.worker.ts', import.meta.url), { type: 'module' }).

import type { RunRequest, WorkerMessage } from './protocol.ts';
import { handleRequest, warmUp } from './runner.ts';

const scope = globalThis as unknown as {
    postMessage: (message: WorkerMessage) => void;
    onmessage: ((event: MessageEvent<RunRequest>) => void) | null;
};

scope.onmessage = (event) => {
    if (event.data?.type === 'run') handleRequest(event.data, (message) => scope.postMessage(message));
};
warmUp();
scope.postMessage({ type: 'ready' });
