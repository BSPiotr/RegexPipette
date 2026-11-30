// Browser worker entry. Load with
// new Worker(new URL('./pipeline.worker.ts', import.meta.url), { type: 'module' }).

import type { WorkerMessage, WorkerRequest } from './protocol.ts';
import { handleMessage, warmUp } from './runner.ts';

const scope = globalThis as unknown as {
    postMessage: (message: WorkerMessage) => void;
    onmessage: ((event: MessageEvent<WorkerRequest>) => void) | null;
};

scope.onmessage = (event) => {
    handleMessage(event.data, (message) => scope.postMessage(message));
};
warmUp();
scope.postMessage({ type: 'ready' });
