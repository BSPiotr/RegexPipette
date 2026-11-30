// The GitHub Pages smoke test: builds the app with the production base path and opens it
// with `vite preview`, as GitHub Pages serves it.

import { defineConfig, devices } from '@playwright/test';
import { PAGES_BASE } from './vite.config.ts';

const PORT = 5181;

export default defineConfig({
    testDir: 'e2e/pages',
    timeout: 60_000,
    workers: 1,
    reporter: [['list']],
    use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://localhost:${PORT}${PAGES_BASE}`,
        viewport: { width: 1700, height: 1000 },
    },
    webServer: {
        command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}${PAGES_BASE}`,
        reuseExistingServer: false,
        timeout: 180_000,
    },
});
