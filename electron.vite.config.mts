import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const PRELOAD_ENTRY_NAMES = [
  'shellPreload',
  'gamePreload',
  'diagnosticsPreload',
  'gestureOverlayPreload',
  'topToastOverlayPreload',
  'bookmarkOverlayPreload',
  'floatingBallOverlayPreload',
  'extensionNotificationPreload',
  'tabOverflowMenuPreload',
  'bookmarkOverflowMenuPreload',
  'updateDialogPreload',
  'immersiveHandleOverlayPreload',
  'companionTitlebarPreload',
] as const

const EXPECTED_PRELOAD_FILES = new Set(PRELOAD_ENTRY_NAMES.map((name) => `${name}.js`))

function assertSingleFilePreloadsPlugin() {
  return {
    name: 'assert-single-file-preloads',
    generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; code?: string; imports?: string[] }>) {
      for (const [fileName, output] of Object.entries(bundle)) {
        if (output.type !== 'chunk') continue
        if (!EXPECTED_PRELOAD_FILES.has(fileName)) {
          throw new Error(
            `[preload-guard] Unexpected shared chunk "${fileName}" in out/preload/. Sandboxed preloads must stay single-file.`,
          )
        }
        const relImports = (output.imports ?? []).filter((imp) => imp.startsWith('.') || imp.includes('chunks/'))
        if (relImports.length > 0 || (output.code && /\brequire\(\s*['"]\.\.?\//.test(output.code))) {
          throw new Error(
            `[preload-guard] "${fileName}" imports relative chunk(s) (${relImports.join(', ') || 'relative require'}), which fails under sandbox: true.`,
          )
        }
      }
    },
  }
}

const VIRTUAL_PLATFORM_FONTS_ID = 'virtual:platform-fonts'
const RESOLVED_VIRTUAL_PLATFORM_FONTS_ID = `\0${VIRTUAL_PLATFORM_FONTS_ID}`

function shouldBundleWindowsCjkFonts(): boolean {
  if (process.env.GBF_BUNDLE_WIN_FONTS === '1') return true
  if (process.env.GBF_BUNDLE_WIN_FONTS === '0') return false
  return process.platform === 'win32'
}

function platformFontsPlugin() {
  const includeWinFonts = shouldBundleWindowsCjkFonts()
  return {
    name: 'platform-fonts',
    resolveId(id: string) {
      if (id === VIRTUAL_PLATFORM_FONTS_ID) return RESOLVED_VIRTUAL_PLATFORM_FONTS_ID
      return null
    },
    load(id: string) {
      if (id !== RESOLVED_VIRTUAL_PLATFORM_FONTS_ID) return null
      if (!includeWinFonts) return 'export {}\n'
      return "import '@luzixu/harmonyos-sans'\n"
    },
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
        '@main': resolve(__dirname, 'src/main'),
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin(), assertSingleFilePreloadsPlugin()],
    build: {
      rollupOptions: {
        input: Object.fromEntries(
          PRELOAD_ENTRY_NAMES.map((name) => [name, resolve(__dirname, `src/preload/${name}.ts`)]),
        ),
      },
    },
    resolve: {
      alias: {
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
  },
  renderer: {
    root: resolve(__dirname, 'src/renderer'),
    build: {
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/renderer/index.html'),
          toolPanel: resolve(__dirname, 'src/renderer/toolPanel.html'),
          diagnostics: resolve(__dirname, 'src/renderer/diagnostics.html'),
          gestureOverlay: resolve(__dirname, 'src/renderer/gestureOverlay.html'),
          topToastOverlay: resolve(__dirname, 'src/renderer/topToastOverlay.html'),
          bookmarkOverlay: resolve(__dirname, 'src/renderer/bookmarkOverlay.html'),
          floatingBallOverlay: resolve(__dirname, 'src/renderer/floatingBallOverlay.html'),
          extensionNotification: resolve(__dirname, 'src/renderer/extensionNotification.html'),
          tabOverflowMenu: resolve(__dirname, 'src/renderer/tabOverflowMenu.html'),
          bookmarkOverflowMenu: resolve(__dirname, 'src/renderer/bookmarkOverflowMenu.html'),
          updateDialog: resolve(__dirname, 'src/renderer/updateDialog.html'),
          immersiveHandleOverlay: resolve(__dirname, 'src/renderer/immersiveHandleOverlay.html'),
          companionTitlebar: resolve(__dirname, 'src/renderer/companionTitlebar.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer'),
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
    plugins: [vue(), tailwindcss(), platformFontsPlugin()],
  },
})
