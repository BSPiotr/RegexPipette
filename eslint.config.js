import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    { ignores: ['dist', 'reference', 'examples', 'node_modules'] },
    {
        files: ['**/*.{ts,tsx}'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        languageOptions: {
            ecmaVersion: 2024,
            globals: { ...globals.browser, ...globals.node },
        },
        rules: {
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
            ],
        },
    },
    {
        files: ['src/ui/**/*.{ts,tsx}'],
        plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
        rules: {
            ...reactHooks.configs.recommended.rules,
            'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
        },
    },
    {
        // src/core must stay free of DOM and browser globals.
        files: ['src/core/**/*.ts'],
        languageOptions: { globals: { ...globals.es2024 } },
        rules: {
            'no-restricted-imports': [
                'error',
                { patterns: ['react', 'react-dom', 'react/*', '**/ui/**', '**/worker/**'] },
            ],
            'no-restricted-globals': ['error', 'window', 'document', 'navigator', 'localStorage', 'self'],
        },
    },
);
