import { defineConfig, devices } from '@playwright/test';

const PORT = 5180;

export default defineConfig({
    testDir: 'e2e',
    // The GitHub Pages smoke test runs against the production build: npm run test:pages.
    testIgnore: 'pages/**',
    timeout: 60_000,
    fullyParallel: false,
    workers: 1,
    reporter: [['list']],
    use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://localhost:${PORT}/`,
        viewport: { width: 1700, height: 1000 },
    },
    webServer: {
        command: `npx vite --port ${PORT} --strictPort`,
        url: `http://localhost:${PORT}/`,
        reuseExistingServer: false,
        timeout: 60_000,
    },
});
