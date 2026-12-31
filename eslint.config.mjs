import js from '@eslint/js';
import globals from 'globals';

const browserAndNode = { ...globals.node, ...globals.browser, DC: 'readonly' };

// Properties of window with names that everybody uses. Without this rule, a forgotten variable is found
// there and nobody notices.
const FALSE_FRIENDS = [
  'blur',
  'close',
  'closed',
  'event',
  'external',
  'find',
  'focus',
  'frames',
  'length',
  'name',
  'open',
  'origin',
  'parent',
  'print',
  'scroll',
  'status',
  'stop',
  'top',
];

export default [
  {
    ignores: [
      'vendor/',
      'dist/',
      '.cache/',
      '.venv/',
      '**/node_modules/',
      'tests/.samples/',
      'tests/.out/',
    ],
  },

  // The page: classic scripts, each in a function of its own that build.mjs adds.
  { files: ['src/**/*.js'], languageOptions: { sourceType: 'script', globals: globals.browser } },

  // The engines: modules, bundled for the page or for a worker.
  {
    files: ['engine-*/src/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },

  // Builds and tests. The tests also contain code that runs in the page.
  { files: ['**/*.mjs'], languageOptions: { globals: browserAndNode } },

  js.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'array-callback-return': 'error',
      'block-scoped-var': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      'no-control-regex': 'off', // file formats are full of control characters
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-lonely-if': 'error',
      'no-new-func': 'error',
      'no-restricted-globals': ['error', ...FALSE_FRIENDS],
      'no-self-compare': 'error',
      'no-throw-literal': 'error',
      'no-unreachable-loop': 'error',
      'no-unused-expressions': ['error', { allowShortCircuit: true, allowTernary: true }],
      'no-unused-vars': ['error', { ignoreRestSiblings: true }],
      'no-useless-return': 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'prefer-promise-reject-errors': 'error',
    },
  },
];
