// Flat ESLint config (ESLint 9) with typescript-eslint.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    // `.livecheck/` holds ad-hoc probes against the real Entur corridor — local
    // only (gitignored), run by hand against backend/dist, never built or shipped.
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/node_modules/**',
      'backend/public/**',
      'backend/.livecheck/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },
  {
    // Named one by one: the plugin's preset also turns on the React Compiler's rules.
    files: ['apps/{web,android}/**/*.{ts,tsx}', 'packages/app-hooks/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    // Plain-node scripts (build tooling in scripts/, infrastructure/packs/*.mjs).
    files: [
      'scripts/**/*.mjs',
      'infrastructure/**/*.mjs',
      'apps/android/e2e/**/*.mjs',
      'apps/android/scripts/**/*.mjs',
      'apps/web/scripts/**/*.mjs',
    ],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['apps/web/scripts/play-review-steps.mjs', 'apps/web/scripts/play-review.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    // Expo config plugins (prebuild) and the Metro config run in node as CommonJS.
    files: ['apps/android/plugins/**/*.js', 'apps/android/metro.config.js'],
    languageOptions: { globals: globals.node, sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
