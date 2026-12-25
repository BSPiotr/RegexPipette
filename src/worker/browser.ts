// Worker factory for the browser app.

// `inline` puts the worker's code in the app's own bundle. The app starts new workers while it
// runs, and a tab open since before an update can't download the old build's files anymore.
import PipelineWorker from './pipeline.worker.ts?worker&inline';
import type { WorkerMessage } from './protocol.ts';
import type { WorkerFactory } from './supervisor.ts';

export const createBrowserWorker: WorkerFactory = () => {
    const worker = new PipelineWorker();
    return {
        post: (request) => worker.postMessage(request),
        onMessage: (listener) =>
            worker.addEventListener('message', (event: MessageEvent<WorkerMessage>) => listener(event.data)),
        // A worker that fails to load raises an event with neither an error nor a message.
        onError: (listener) =>
            worker.addEventListener('error', (event) =>
                listener(event.error ?? new Error(event.message || "The part of the app that runs scripts didn't start. Reload the page. Your session stays in this browser.")),
            ),
        terminate: () => worker.terminate(),
    };
};
