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
      // Renderer SFCs need a DOM harness that does not exist yet; gate the
      // logic layers that unit tests can actually execute today.
      include: ['src/shared/**/*.ts', 'src/main/**/*.ts'],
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
