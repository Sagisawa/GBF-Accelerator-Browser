import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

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
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: {
          shellPreload: resolve(__dirname, 'src/preload/shellPreload.ts'),
          gamePreload: resolve(__dirname, 'src/preload/gamePreload.ts'),
          diagnosticsPreload: resolve(__dirname, 'src/preload/diagnosticsPreload.ts'),
          gestureOverlayPreload: resolve(__dirname, 'src/preload/gestureOverlayPreload.ts'),
          bookmarkOverlayPreload: resolve(__dirname, 'src/preload/bookmarkOverlayPreload.ts'),
          floatingBallOverlayPreload: resolve(__dirname, 'src/preload/floatingBallOverlayPreload.ts'),
          tarouNotificationPreload: resolve(__dirname, 'src/preload/tarouNotificationPreload.ts'),
          tabOverflowMenuPreload: resolve(__dirname, 'src/preload/tabOverflowMenuPreload.ts'),
          updateDialogPreload: resolve(__dirname, 'src/preload/updateDialogPreload.ts'),
        },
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
          diagnostics: resolve(__dirname, 'src/renderer/diagnostics.html'),
          gestureOverlay: resolve(__dirname, 'src/renderer/gestureOverlay.html'),
          bookmarkOverlay: resolve(__dirname, 'src/renderer/bookmarkOverlay.html'),
          floatingBallOverlay: resolve(__dirname, 'src/renderer/floatingBallOverlay.html'),
          tarouNotification: resolve(__dirname, 'src/renderer/tarouNotification.html'),
          tabOverflowMenu: resolve(__dirname, 'src/renderer/tabOverflowMenu.html'),
          updateDialog: resolve(__dirname, 'src/renderer/updateDialog.html'),
        },
      },
    },
    resolve: {
      alias: {
        '@renderer': resolve(__dirname, 'src/renderer'),
        '@shared': resolve(__dirname, 'src/shared'),
      },
    },
    plugins: [vue(), tailwindcss()],
  },
})
