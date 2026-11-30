import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * GitHub Pages serves the app at https://<user>.github.io/RegexPipette/. The build and
 * `vite preview` use that path. The dev server, which the Playwright tests use, stays at /.
 */
export const PAGES_BASE = '/RegexPipette/';

export default defineConfig(({ command, isPreview }) => ({
    base: command === 'build' || isPreview ? PAGES_BASE : '/',
    plugins: [react()],
    build: {
        rolldownOptions: {
            output: {
                // Libraries in chunks of their own, so no chunk passes the size limit and an app
                // update leaves them cached.
                codeSplitting: {
                    groups: [
                        { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
                        { name: 'codemirror', test: /node_modules[\\/](@codemirror|@lezer|style-mod|w3c-keyname|crelt)[\\/]/ },
                        { name: 'macro-parser', test: /node_modules[\\/](chevrotain|@chevrotain|lodash-es|regexp-to-ast)[\\/]/ },
                        { name: 'render', test: /node_modules[\\/](dompurify|showdown|@adobe[\\/]css-tools)[\\/]/ },
                    ],
                },
            },
        },
        // highlight.js with every language is about 910 kB. SillyTavern bundles every language,
        // and auto-detection picks among them, so the preview keeps them all. It loads only
        // when a message has a code block.
        chunkSizeWarningLimit: 950,
    },
    worker: {
        format: 'es',
    },
    test: {
        include: ['tests/**/*.test.ts'],
        environment: 'node',
        testTimeout: 60000,
        passWithNoTests: true,
    },
}));
