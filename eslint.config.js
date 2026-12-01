import js from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  globalIgnores([
    'web/icons/',
    'web/vendor/',
    'web/sw.js',
    'web/js/*.bundle.js',
    'web/wasm/*.js',
    'playwright-report/',
    'test-results/',
  ]),
  js.configs.recommended,
  {
    rules: {
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', { args: 'after-used', caughtErrors: 'all' }],
    },
  },
  {
    files: [
      'eslint.config.js',
      'playwright.config.js',
      'scripts/*.mjs',
      'web/editor-tests/**/*.js',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    // Playwright evaluate callbacks run in a separate browser realm.
    files: ['web/editor-tests/browser/*.spec.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['web/js/*.js'],
    ignores: ['web/js/pawn-*-worker.js', 'web/js/pawn-worker-output.js'],
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'web/js/ppg-editor.js',
      'web/js/ppg-workspace.js',
      'web/js/ppg-run.js',
      'web/js/ppg-share-link.js',
    ],
    languageOptions: { globals: { $: 'readonly', bootstrap: 'readonly' } },
  },
  {
    files: ['web/js/pawn-*-worker.js', 'web/js/pawn-worker-output.js'],
    languageOptions: { sourceType: 'script', globals: globals.worker },
  },
  {
    files: ['web/js/pawn-compiler-worker.js', 'web/js/pawn-runner-worker.js'],
    languageOptions: {
      globals: { PawnCompiler: 'readonly', PawnRunner: 'readonly' },
    },
  },
  {
    files: ['scripts/service-worker.js'],
    languageOptions: { sourceType: 'script', globals: globals.serviceworker },
  },
  prettier,
]);
