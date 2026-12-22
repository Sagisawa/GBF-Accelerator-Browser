import { app, BrowserWindow, type BaseWindow, type Rectangle } from 'electron'
import type { AppTheme, GamePageMetrics } from '@shared/types'
import { applyWindowIconForTheme } from '../appIcon'
import {
  captureWindowBossKeyVisibility,
  restoreWindowBossKeyVisibility,
} from '../lifecycle'
import { applyOpacityToWindow } from '../windowOpacityController'

export interface TrackedPopupState {
  wasVisibleBeforeBossKey: boolean
  wasMinimizedBeforeBossKey: boolean
  wasMutedBeforeBossKey: boolean
  usesAppIcon: boolean
}

export class WindowOverlayCoordinator {
  private readonly popupWindows = new Map<BrowserWindow, TrackedPopupState>()

  trackPopupWindow(
    popup: BrowserWindow,
    options: {
      isClosingOrDisposed: boolean
      alwaysOnTop: boolean
      windowOpacity?: number
      usesAppIcon?: boolean
    },
  ): void {
    if (popup.isDestroyed()) return
    if (options.isClosingOrDisposed) {
      popup.close()
      return
    }
    this.popupWindows.set(popup, {
      wasVisibleBeforeBossKey: false,
      wasMinimizedBeforeBossKey: false,
      wasMutedBeforeBossKey: false,
      usesAppIcon: options.usesAppIcon ?? true,
    })
    if (options.alwaysOnTop) {
      popup.setAlwaysOnTop(true, 'floating')
    }
    if (typeof options.windowOpacity === 'number' && options.windowOpacity < 1) {
      applyOpacityToWindow(popup, options.windowOpacity)
    }
    popup.once('closed', () => {
      this.popupWindows.delete(popup)
    })
  }

  syncAlwaysOnTop(mainWindow: BaseWindow | null, alwaysOnTop: boolean): void {
    if (mainWindow && !mainWindow.isDestroyed()) {
      for (const child of mainWindow.getChildWindows()) {
        if (!child.isDestroyed()) {
          child.setAlwaysOnTop(alwaysOnTop, 'floating')
        }
      }
    }
    for (const popup of this.popupWindows.keys()) {
      if (!popup.isDestroyed()) {
        popup.setAlwaysOnTop(alwaysOnTop, 'floating')
      }
    }
  }

  syncOpacity(mainWindow: BaseWindow | null, opacity: number): void {
    if (mainWindow && !mainWindow.isDestroyed()) {
      for (const child of mainWindow.getChildWindows()) {
        applyOpacityToWindow(child, opacity)
      }
    }
    for (const popup of this.popupWindows.keys()) {
      applyOpacityToWindow(popup, opacity)
    }
  }

  setTheme(theme: AppTheme): void {
    for (const [popup, state] of this.popupWindows.entries()) {
      if (state.usesAppIcon) {
        applyWindowIconForTheme(popup, theme)
      }
    }
  }

  setKeepRunningInBackground(enabled: boolean): void {
    const allowThrottling = !enabled
    for (const popup of this.popupWindows.keys()) {
      if (!popup.isDestroyed() && !popup.webContents.isDestroyed()) {
        popup.webContents.setBackgroundThrottling(allowThrottling)
      }
    }
  }

  hidePopupsForBossKey(muteOnHide: boolean): void {
    for (const [popup, state] of Array.from(this.popupWindows.entries())) {
      if (popup.isDestroyed()) {
        this.popupWindows.delete(popup)
        continue
      }
      const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(popup)
      state.wasMinimizedBeforeBossKey = wasMinimized
      state.wasVisibleBeforeBossKey = wasVisible
      const pWc = popup.webContents
      state.wasMutedBeforeBossKey = !pWc.isDestroyed() ? pWc.isAudioMuted() : false
      if (muteOnHide && !pWc.isDestroyed()) {
        pWc.setAudioMuted(true)
      }
      if (state.wasVisibleBeforeBossKey) {
        popup.hide()
      }
    }
  }

  restorePopupsFromBossKey(alwaysOnTop: boolean): void {
    for (const [popup, state] of Array.from(this.popupWindows.entries())) {
      if (popup.isDestroyed()) {
        this.popupWindows.delete(popup)
        continue
      }
      const pWc = popup.webContents
      if (!pWc.isDestroyed()) {
        pWc.setAudioMuted(state.wasMutedBeforeBossKey)
      }
      const wasVisible = state.wasVisibleBeforeBossKey
      const wasMinimized = state.wasMinimizedBeforeBossKey
      state.wasVisibleBeforeBossKey = false
      state.wasMinimizedBeforeBossKey = false
      restoreWindowBossKeyVisibility(popup, {
        wasVisible,
        wasMinimized,
        onAfterShow: () => {
          if (alwaysOnTop) {
            popup.setAlwaysOnTop(true, 'floating')
          }
        },
      })
    }
  }

  hideMainWindowForBossKey(mainWindow: BaseWindow | null): boolean {
    if (mainWindow && captureWindowBossKeyVisibility(mainWindow).wasVisible) {
      if (
        process.platform === 'darwin' &&
        mainWindow.isFullScreen() &&
        typeof app?.hide === 'function'
      ) {
        app.hide()
        return true
      }
      mainWindow.hide()
    }
    return false
  }

  restoreMainWindowFromBossKey(
    mainWindow: BaseWindow | null,
    options: {
      wasFullScreenHideViaApp: boolean
      wasVisible: boolean
      wasMinimized: boolean
      alwaysOnTop: boolean
    },
  ): void {
    if (
      options.wasFullScreenHideViaApp &&
      process.platform === 'darwin' &&
      typeof app?.show === 'function'
    ) {
      app.show()
    }
    restoreWindowBossKeyVisibility(mainWindow, {
      wasVisible: options.wasVisible,
      wasMinimized: options.wasMinimized,
      activate: true,
      onAfterShow: () => {
        if (options.alwaysOnTop && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.setAlwaysOnTop(true, 'floating')
          this.syncAlwaysOnTop(mainWindow, true)
        }
      },
    })
  }

  static getGameClipScreenBounds(
    mainWindow: BaseWindow | null,
    clipBounds: Rectangle | null,
  ): Rectangle | null {
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMinimized() ||
      !mainWindow.isVisible()
    ) {
      return null
    }
    const contentBounds = mainWindow.getContentBounds()
    if (!clipBounds || clipBounds.width <= 0 || clipBounds.height <= 0) {
      return null
    }
    return {
      x: contentBounds.x + clipBounds.x,
      y: contentBounds.y + clipBounds.y,
      width: clipBounds.width,
      height: clipBounds.height,
    }
  }

  static shouldShowOverlay(params: {
    mainWindow: BaseWindow | null
    overlayPersistentWhenUnfocused: boolean
    isDragging: boolean
    onboardingActive: boolean
    hasGameLoadError: boolean
    clipScreenBounds: Rectangle | null
    metrics?: GamePageMetrics
    requireGameColumn?: boolean
  }): boolean {
    const { mainWindow } = params
    if (
      !mainWindow ||
      mainWindow.isDestroyed() ||
      mainWindow.isMinimized() ||
      !mainWindow.isVisible() ||
      (!params.overlayPersistentWhenUnfocused && !mainWindow.isFocused()) ||
      params.isDragging ||
      params.onboardingActive ||
      params.hasGameLoadError
    ) {
      return false
    }
    if (params.requireGameColumn && params.metrics) {
      if (!params.metrics.hasGameColumn || params.metrics.hasModalOverlay) {
        return false
      }
    }
    return params.clipScreenBounds !== null
  }

  closeAllPopups(): void {
    for (const popup of Array.from(this.popupWindows.keys())) {
      if (!popup.isDestroyed()) {
        popup.close()
      }
    }
    this.popupWindows.clear()
  }
}
