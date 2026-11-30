// Worker factory for the browser app.

import type { WorkerMessage } from './protocol.ts';
import type { WorkerFactory } from './supervisor.ts';

export const createBrowserWorker: WorkerFactory = () => {
    const worker = new Worker(new URL('./pipeline.worker.ts', import.meta.url), { type: 'module' });
    return {
        post: (request) => worker.postMessage(request),
        onMessage: (listener) =>
            worker.addEventListener('message', (event: MessageEvent<WorkerMessage>) => listener(event.data)),
        onError: (listener) => worker.addEventListener('error', (event) => listener(event.error ?? event.message)),
        terminate: () => worker.terminate(),
    };
};
