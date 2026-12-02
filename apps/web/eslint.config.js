import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  globalIgnores(['dist', 'coverage']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    rules: {
      // shadcn/ui components export their cva variants next to the component.
      'react-refresh/only-export-components': [
        'error',
        { allowConstantExport: true, allowExportNames: ['badgeVariants', 'buttonVariants'] },
      ],
      // New in eslint-plugin-react-hooks 7.1 (React Compiler advice, not bugs). They flag 21
      // existing data-loading effects; refactoring those safely needs E2E tests first, so the
      // rules stay off until that clean-up lands as its own change.
      'react-hooks/set-state-in-effect': 'off',
      'react-hooks/static-components': 'off',
      // `const { _id, ...rest } = obj` is the idiomatic way to omit a field.
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
]);
