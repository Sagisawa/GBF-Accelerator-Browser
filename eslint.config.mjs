import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import pluginVue from 'eslint-plugin-vue'
import globals from 'globals'

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'out/**',
      'dist/**',
      'release*/**',
      'coverage/**',
      'debug-artifacts/**',
      'debug-artifacts-v2/**',
      '.tmp-frames/**',
      '.workbuddy-ai/**',
      '.ci-go-accelerator/**',
      'cache/**',
      'resources/engine/**',
      'native/**',
      'docs/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  ...pluginVue.configs['flat/essential'],
  {
    files: ['**/*.vue'],
    languageOptions: {
      parserOptions: {
        parser: tseslint.parser,
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
  },
  {
    files: ['src/**/*.{ts,vue}', 'tests/**/*.ts', 'scripts/**/*.mjs', '*.mjs', '*.mts'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      // Deliberate, documented best-effort cleanups in this codebase.
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      // Electron main/preload share types across sandboxed boundaries.
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-require-imports': 'error',
      'no-console': 'off',
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  {
    files: ['src/main/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='setPosition']",
          message:
            'Avoid win.setPosition() in main process: on Windows fractional DPI scaling it triggers getBounds()->setBounds() size inflation. Use win.setBounds() with tracked logical width/height instead.',
        },
      ],
    },
  },
  {
    files: ['src/renderer/**/*.{ts,vue}'],
    rules: {
      'vue/multi-word-component-names': 'off',
    },
  },
  {
    files: ['src/renderer/views/**/*.{ts,vue}', 'src/renderer/components/**/*.{ts,vue}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='gbfShell']",
          message:
            'Do not call window.gbfShell directly from views/components; wrap preload IPC calls inside src/renderer/stores/shell/* actions.',
        },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      // vi.hoisted() callbacks run before static imports, so require() is the only option there.
      '@typescript-eslint/no-require-imports': 'off',
    },
  },
)
