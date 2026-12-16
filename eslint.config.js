// @ts-check
import js from '@eslint/js';
import eslintReact from '@eslint-react/eslint-plugin';
import vitest from '@vitest/eslint-plugin';
import prettier from 'eslint-config-prettier/flat';
import jsdoc from 'eslint-plugin-jsdoc';
// Fork of eslint-plugin-jsx-a11y that supports ESLint 10; switch back once the original does.
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import n from 'eslint-plugin-n';
import reactHooks from 'eslint-plugin-react-hooks';
import sonarjs from 'eslint-plugin-sonarjs';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';

/** AI vendor SDKs: only `src/ai-adapters/<vendor>/` may import these (CODING_PRINCIPLES.md §10). */
const AI_VENDOR_SDK_PATTERNS = {
  group: [
    '@anthropic-ai/*',
    'openai',
    'openai/*',
    '@google/genai',
    '@google/genai/*',
    '@aws-sdk/client-bedrock*',
    '@mistralai/*',
    'cohere-ai',
    'cohere-ai/*',
  ],
  message:
    'AI vendor SDKs may only be imported under src/ai-adapters/<vendor>/. Use the src/ai contracts.',
};

/** Syntax neither the server nor the web app may use. */
const RESTRICTED_SYNTAX = [
  { selector: 'ExportDefaultDeclaration', message: 'Use named exports.' },
  {
    selector: 'ConditionalExpression > ConditionalExpression',
    message: 'No nested ternaries.',
  },
];

/** @type {import('eslint').Linter.RulesRecord} Rules shared by the server and the web app. */
const SHARED_RULES = {
  'no-restricted-syntax': ['error', ...RESTRICTED_SYNTAX],
  'jsdoc/require-jsdoc': [
    'error',
    {
      publicOnly: true,
      require: {
        FunctionDeclaration: true,
        ClassDeclaration: true,
        MethodDefinition: true,
        ArrowFunctionExpression: true,
        FunctionExpression: true,
      },
      contexts: ['ExportNamedDeclaration > VariableDeclaration'],
    },
  ],
  'jsdoc/require-throws': 'error',
  'jsdoc/require-returns': ['error', { publicOnly: true }],
  'jsdoc/no-undefined-types': 'off', // tsc checks JSDoc types with full type information.
  'prefer-const': 'error',
  eqeqeq: ['error', 'always'],
};

const PROCESS_ENV_MESSAGE = 'Read environment variables only in src/config.';

/** `import { env } from 'node:process'` would bypass n/no-process-env, so block it too. */
const PROCESS_ENV_IMPORTS = ['node:process', 'process'].map((name) => ({
  name,
  importNames: ['env'],
  message: PROCESS_ENV_MESSAGE,
}));

export default defineConfig([
  globalIgnores(['node_modules/', 'coverage/', 'infra/cdk.out/', 'web/dist/']),
  {
    files: ['**/*.js'],
    ignores: ['web/**'],
    extends: [
      js.configs.recommended,
      n.configs['flat/recommended-module'],
      jsdoc.configs['flat/recommended-typescript-flavor-error'],
      sonarjs.configs.recommended,
    ],
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'n/no-process-env': 'error',
      'no-restricted-imports': [
        'error',
        { paths: PROCESS_ENV_IMPORTS, patterns: [AI_VENDOR_SDK_PATTERNS] },
      ],
      ...SHARED_RULES,
    },
  },
  {
    files: ['src/config/**/*.js'],
    rules: {
      'n/no-process-env': 'off',
      'no-restricted-imports': ['error', { patterns: [AI_VENDOR_SDK_PATTERNS] }],
    },
  },
  {
    files: ['src/ai-adapters/**/*.js'],
    rules: {
      'no-restricted-imports': ['error', { paths: PROCESS_ENV_IMPORTS }],
    },
  },
  {
    files: ['src/**/*.js'],
    rules: { 'no-console': 'error' },
  },
  {
    files: ['test/**/*.js'],
    extends: [vitest.configs.recommended],
  },
  {
    // The web app runs in the browser: React, hooks and accessibility rules, no Node rules.
    files: ['web/**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      jsdoc.configs['flat/recommended-typescript-flavor-error'],
      sonarjs.configs.recommended,
      eslintReact.configs.recommended,
      reactHooks.configs.flat['recommended-latest'],
      jsxA11y.configs.recommended,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      ...SHARED_RULES,
      // The CSP forbids inline styles (no 'unsafe-inline'), so style attributes would not apply.
      'no-restricted-syntax': [
        'error',
        ...RESTRICTED_SYNTAX,
        {
          selector: 'JSXAttribute[name.name="style"]',
          message: 'Use a CSS class: the CSP blocks inline styles.',
        },
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message: 'Never render raw HTML.',
        },
      ],
    },
  },
  {
    files: ['web/test/**/*.{js,jsx}'],
    extends: [vitest.configs.recommended],
  },
  {
    // Tool configs must default-export their configuration.
    files: ['eslint.config.js', 'vitest.config.js', 'web/vite.config.js', 'playwright.config.js'],
    rules: { 'no-restricted-syntax': 'off' },
  },
  prettier,
]);
