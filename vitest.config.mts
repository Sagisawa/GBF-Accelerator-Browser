import { resolve } from 'node:path'
import { defineConfig, type ViteUserConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'

const VIRTUAL_PLATFORM_FONTS_ID = 'virtual:platform-fonts'
const RESOLVED_VIRTUAL_PLATFORM_FONTS_ID = `\0${VIRTUAL_PLATFORM_FONTS_ID}`

// Node 25+ exposes an experimental `globalThis.localStorage` getter that returns
// `undefined` without `--localstorage-file`, shadowing happy-dom's `window.localStorage`.
const workerExecArgv = process.allowedNodeEnvironmentFlags.has('--no-experimental-webstorage')
  ? ['--no-experimental-webstorage']
  : []

function virtualPlatformFontsStubPlugin() {
  return {
    name: 'virtual-platform-fonts-test-stub',
    resolveId(id: string) {
      return id === VIRTUAL_PLATFORM_FONTS_ID ? RESOLVED_VIRTUAL_PLATFORM_FONTS_ID : null
    },
    load(id: string) {
      return id === RESOLVED_VIRTUAL_PLATFORM_FONTS_ID ? 'export {}\n' : null
    },
  }
}

export default defineConfig({
  plugins: [vue(), virtualPlatformFontsStubPlugin()] as unknown as NonNullable<ViteUserConfig['plugins']>,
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
    ...(workerExecArgv.length > 0
      ? {
          poolOptions: {
            forks: { execArgv: workerExecArgv },
            threads: { execArgv: workerExecArgv },
          },
        }
      : {}),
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
