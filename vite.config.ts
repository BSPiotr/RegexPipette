import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    base: './',
    plugins: [react()],
    worker: {
        format: 'es',
    },
    test: {
        include: ['tests/**/*.test.ts'],
        environment: 'node',
        testTimeout: 60000,
        passWithNoTests: true,
    },
});
