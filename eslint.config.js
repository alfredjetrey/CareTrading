// ESLint flat config for the Node.js back end. The front end has its own config.
import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

export default [
  { ignores: ['**/node_modules/**', 'frontend/**', '**/coverage/**', '**/dist/**', 'deploy/**'] },
  js.configs.recommended,
  security.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_', destructuredArrayIgnorePattern: '^_' }],
      // Paths come from trusted operator config (CA bundle, migration dir), never from users.
      'security/detect-non-literal-fs-filename': 'off',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      eqeqeq: ['error', 'always'],
      // Object-injection rule is noisy for validated keys; we validate all input with zod.
      'security/detect-object-injection': 'off',
    },
  },
  {
    files: ['**/test/**'],
    languageOptions: { globals: { ...globals.node, ...globals.vitest } },
  },
];
