import { resolve } from 'node:path'
import { defineConfig, type ViteUserConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()] as unknown as NonNullable<ViteUserConfig['plugins']>,
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@main': resolve(__dirname, 'src/main'),
      '@renderer': resolve(__dirname, 'src/renderer'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text-summary', 'json-summary'],
      // Renderer SFCs need a DOM harness; gate the shared, main, and testable
      // renderer logic layers executed by the unit test suite.
      include: [
        'src/shared/**/*.ts',
        'src/main/**/*.ts',
        'src/renderer/lib/**/*.ts',
        'src/renderer/stores/**/*.ts',
      ],
      exclude: ['src/shared/i18n/types.ts'],
      thresholds: {
        statements: 55,
        branches: 55,
        functions: 55,
        lines: 55,
      },
    },
  },
})
