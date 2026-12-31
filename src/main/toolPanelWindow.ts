import path from 'node:path'
import {
  BrowserWindow,
  WebContentsView,
  type Rectangle,
  type Session,
  type WebContents,
} from 'electron'
import {
  DEFAULT_GAME_ENTRY,
  DEFAULT_PROFILE_NAME,
  type ActiveRightTab,
  type AppLanguage,
  type AppTheme,
  type GameEntryId,
  type ProfileInfo,
} from '@shared/types'
import { translate } from '@shared/i18n'
import {
  isAlwaysOnTopShortcut,
  isFocusAddressBarShortcut,
  isHardReloadShortcut,
  isImmersiveModeShortcut,
  isResetWindowOpacityShortcut,
} from '@shared/platform'
import { applyWindowIconForTheme, resolveAppIconPath } from './appIcon'
import { applyOpacityToWindow } from './windowOpacityController'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import {
  captureWindowBossKeyVisibility,
  isMacOcclusionHideEvent,
  restoreWindowBossKeyVisibility,
} from './lifecycle'
import type { DiagnosticsSink } from './diagnostics'
import { isSafeDataAudioUrl } from './extensionAudioCache'
import { buildPlayAudioScript } from './extensionAudioPlayer'
import type { ExtensionCompatProfile } from './extensionCompatProfile'
import { createExtensionSidePanelView } from './extensionSidePanelView'
import type { WindowDockManager } from './windowDockManager'

export const TOOL_PANEL_TOP_BAR_HEIGHT = 34
export const TOOL_PANEL_TAB_BAR_HEIGHT = 44
export const TOOL_PANEL_PRIMARY_HEADER_HEIGHT = TOOL_PANEL_TOP_BAR_HEIGHT + TOOL_PANEL_TAB_BAR_HEIGHT
/** @deprecated use TOOL_PANEL_PRIMARY_HEADER_HEIGHT */
export const TOOL_PANEL_TAROU_TOP_OFFSET = TOOL_PANEL_PRIMARY_HEADER_HEIGHT
export const TOOL_PANEL_MIN_WIDTH = 300
export const TOOL_PANEL_MAX_WIDTH = 960
export const TOOL_PANEL_DEFAULT_WIDTH = 400
export const TOOL_PANEL_MIN_HEIGHT = 520
export const TOOL_PANEL_WINDOW_KEY = 'toolPanel:main'

function clampPanelWidth(width: number): number {
  if (!Number.isFinite(width)) return TOOL_PANEL_DEFAULT_WIDTH
  return Math.max(TOOL_PANEL_MIN_WIDTH, Math.min(TOOL_PANEL_MAX_WIDTH, Math.round(width)))
}

function getWindowBgForTheme(theme: AppTheme): string {
  return theme === 'light' ? '#eef2f7' : '#0a101c'
}

function boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export interface ToolPanelWindowOptions {
  preloadDir: string
  rendererDir: string
  dockManager: WindowDockManager
  profile: ProfileInfo
  theme?: AppTheme
  language?: AppLanguage
  gameEntry?: GameEntryId
  initialWidth?: number
  initialActiveTab?: ActiveRightTab
  initialPrimaryManageOpen?: boolean
  /** @deprecated use initialPrimaryManageOpen */
  initialTarouManageOpen?: boolean
  initialVisible?: boolean
  alwaysOnTop?: boolean
  windowOpacity?: number
  keepRunningInBackground?: boolean
  primarySidePanelAudioEnabled?: boolean
  /** @deprecated use primarySidePanelAudioEnabled */
  tarouSoundEnabled?: boolean
  getGameMuted: () => boolean
  getGameTabInfo: () => { id: number; windowId: number; url: string; title: string }
  navigateGame: (url: string) => void
  getExtensionCompatProfile?: () => ExtensionCompatProfile | null
  onCompanionOpenRequested?: (url?: string) => void
  onUserHidden: () => void
  onShown?: (win: BrowserWindow) => void
  onHidden?: (win: BrowserWindow) => void
  onPanelWidthCommitted: (width: number) => void
  onBeforeSidePanelExpand?: () => void
  onToggleImmersiveMode?: () => void
  onToggleAlwaysOnTop?: () => void
  onResetWindowOpacity?: () => void
  onFocusAddressBar?: () => void
  onHardReloadGame?: () => void
  onBeforeInputEvent?: (input: Electron.Input, source: 'shell') => boolean
  onWindowFocusChanged?: (focused: boolean) => void
  trackPopupWindow?: (popup: BrowserWindow, options?: { usesAppIcon?: boolean }) => void
  playAudioFallback?: (audioUrl: string, volume: number) => void
  diagnosticsSink?: DiagnosticsSink
}

/**
 * Detached, dockable tool panel BrowserWindow that owns the functional tabs UI and Tarou sidePanel view.
 */
export class ToolPanelWindow {
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly dockManager: WindowDockManager
  private readonly options: ToolPanelWindowOptions

  private win: BrowserWindow | null = null
  private primarySidePanelView: WebContentsView | null = null
  private primarySidePanelUrl: string | null = null
  private sidePanelSession: Session | null = null
  private lastSidePanelBounds: Rectangle | null = null
  private widthCommitTimer: NodeJS.Timeout | null = null

  private profile: ProfileInfo
  private theme: AppTheme
  private language: AppLanguage
  private gameEntry: GameEntryId
  private panelWidth: number
  private activeTab: ActiveRightTab
  private sidePanelManageOpen: boolean
  private visibleDesired: boolean
  private alwaysOnTop: boolean
  private windowOpacity: number
  private keepRunningInBackground: boolean
  private primarySidePanelAudioEnabled: boolean

  private allowRealClose = false
  private isDisposed = false
  private suppressingWidthCommit = false
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false

  constructor(options: ToolPanelWindowOptions) {
    this.options = options
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.dockManager = options.dockManager
    this.profile = { ...options.profile }
    this.theme = options.theme ?? 'light'
    this.language = options.language ?? 'zh'
    this.gameEntry = options.gameEntry ?? DEFAULT_GAME_ENTRY
    this.panelWidth = clampPanelWidth(options.initialWidth ?? TOOL_PANEL_DEFAULT_WIDTH)
    this.activeTab = options.initialActiveTab ?? 'tarou'
    this.sidePanelManageOpen = Boolean(
      options.initialPrimaryManageOpen ?? options.initialTarouManageOpen,
    )
    this.visibleDesired = Boolean(options.initialVisible)
    this.alwaysOnTop = Boolean(options.alwaysOnTop)
    this.windowOpacity = typeof options.windowOpacity === 'number' ? options.windowOpacity : 1
    this.keepRunningInBackground = options.keepRunningInBackground ?? true
    this.primarySidePanelAudioEnabled = Boolean(
      options.primarySidePanelAudioEnabled ?? options.tarouSoundEnabled,
    )
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.language, key, params)
  }

  private buildTitle(): string {
    const profileLabel =
      !this.profile.name || (this.profile.isDefault && this.profile.name === DEFAULT_PROFILE_NAME)
        ? this.t('common.defaultAccount')
        : this.profile.name
    return this.t('toolPanel.title', { name: profileLabel })
  }

  private isPrimarySidePanelActiveMode(): boolean {
    return (
      !this.isDisposed &&
      this.visibleDesired &&
      this.activeTab === 'tarou' &&
      !this.sidePanelManageOpen &&
      Boolean(this.win && !this.win.isDestroyed() && this.win.isVisible() && !this.win.isMinimized())
    )
  }

  getWindow(): BrowserWindow | null {
    if (!this.win || this.win.isDestroyed()) return null
    return this.win
  }

  getWebContents(): WebContents | null {
    const win = this.getWindow()
    if (!win || win.webContents.isDestroyed()) return null
    return win.webContents
  }

  getPrimarySidePanelWebContents(): WebContents | null {
    const wc = this.primarySidePanelView?.webContents
    if (!wc || wc.isDestroyed()) return null
    return wc
  }

  /** @deprecated use getPrimarySidePanelWebContents */
  getTarouSidePanelWebContents(): WebContents | null {
    return this.getPrimarySidePanelWebContents()
  }

  ownsWebContents(wc: WebContents): boolean {
    const shellWc = this.getWebContents()
    if (shellWc && shellWc === wc) return true
    const sideWc = this.getPrimarySidePanelWebContents()
    return Boolean(sideWc && sideWc === wc)
  }

  isVisibleDesired(): boolean {
    return this.visibleDesired
  }

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    const wc = this.getPrimarySidePanelWebContents()
    const mounted = Boolean(this.isPrimarySidePanelActiveMode() && wc && this.primarySidePanelUrl)
    return {
      mounted,
      url: mounted ? this.primarySidePanelUrl : null,
    }
  }

  setProfile(profile: ProfileInfo): void {
    this.profile = { ...profile }
    const win = this.getWindow()
    if (win) {
      win.setTitle(this.buildTitle())
    }
  }

  setGameEntry(entry: GameEntryId): void {
    this.gameEntry = entry
  }

  setTheme(theme: AppTheme): void {
    this.theme = theme
    const win = this.getWindow()
    if (!win) return
    win.setBackgroundColor(getWindowBgForTheme(theme))
    applyWindowIconForTheme(win, theme)
  }

  setLanguage(language: AppLanguage): void {
    this.language = language
    const win = this.getWindow()
    if (win) {
      win.setTitle(this.buildTitle())
    }
  }

  setKeepRunningInBackground(enabled: boolean): void {
    this.keepRunningInBackground = Boolean(enabled)
    const sideWc = this.getPrimarySidePanelWebContents()
    if (sideWc) {
      sideWc.setBackgroundThrottling(!this.keepRunningInBackground)
    }
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.alwaysOnTop = Boolean(alwaysOnTop)
    const win = this.getWindow()
    if (win) {
      win.setAlwaysOnTop(this.alwaysOnTop, 'floating')
    }
  }

  syncOpacity(opacity: number): void {
    this.windowOpacity = opacity
    const win = this.getWindow()
    if (win) {
      applyOpacityToWindow(win, opacity)
      for (const child of win.getChildWindows()) {
        applyOpacityToWindow(child, opacity)
      }
    }
  }

  setPrimarySidePanelAudioEnabled(enabled: boolean): void {
    this.primarySidePanelAudioEnabled = Boolean(enabled)
    const sideWc = this.getPrimarySidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(this.options.getGameMuted() || !this.primarySidePanelAudioEnabled)
    }
  }

  /** @deprecated use setPrimarySidePanelAudioEnabled */
  setTarouSoundEnabled(enabled: boolean): void {
    this.setPrimarySidePanelAudioEnabled(enabled)
  }

  syncGameMuted(muted: boolean): void {
    const sideWc = this.getPrimarySidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(muted || !this.primarySidePanelAudioEnabled)
    }
  }

  playAudioInSidePanel(audioUrl: string, volume = 1): void {
    if (!this.primarySidePanelAudioEnabled || this.options.getGameMuted()) return
    const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
    if (safeVolume <= 0) return

    const sideWc = this.getPrimarySidePanelWebContents()
    if (sideWc && !sideWc.isDestroyed()) {
      void sideWc.executeJavaScript(buildPlayAudioScript(audioUrl, safeVolume), true).catch(() => {})
      return
    }
    if (this.options.playAudioFallback) {
      this.options.playAudioFallback(audioUrl, safeVolume)
      return
    }
    const shellWc = this.getWebContents()
    if (shellWc && !shellWc.isDestroyed() && isSafeDataAudioUrl(audioUrl)) {
      void shellWc.executeJavaScript(buildPlayAudioScript(audioUrl, safeVolume), true).catch(() => {})
    }
  }

  setActiveTabState(tab: ActiveRightTab, sidePanelManageOpen: boolean): void {
    this.activeTab = tab
    this.sidePanelManageOpen = Boolean(sidePanelManageOpen)
    if (this.visibleDesired && this.activeTab === 'tarou' && !this.sidePanelManageOpen) {
      this.ensureSidePanelMountedWhenVisible()
    } else {
      this.unmountPrimarySidePanel(true)
    }
    this.updateSidePanelBounds()
  }

  setPanelWidth(width: number): void {
    const nextWidth = clampPanelWidth(width)
    if (nextWidth === this.panelWidth) return
    this.panelWidth = nextWidth
    const win = this.getWindow()
    if (!win) return

    const currentBounds = win.getBounds()
    const [cw, ch] = win.getContentSize()
    const frameWidth = Math.max(0, currentBounds.width - cw)
    const targetOuterWidth = nextWidth + frameWidth
    if (currentBounds.width === targetOuterWidth) return

    const baseHeight =
      process.platform === 'win32'
        ? Math.max(TOOL_PANEL_MIN_HEIGHT, ch)
        : currentBounds.height || Math.max(TOOL_PANEL_MIN_HEIGHT, ch)

    this.suppressingWidthCommit = true
    try {
      win.setBounds({
        x: currentBounds.x,
        y: currentBounds.y,
        width: targetOuterWidth,
        height: baseHeight,
      })
      if (process.platform === 'win32') {
        const [, afterCH] = win.getContentSize()
        const heightDrift = afterCH - ch
        if (heightDrift !== 0) {
          const compensatedHeight = Math.max(TOOL_PANEL_MIN_HEIGHT, baseHeight - heightDrift)
          if (compensatedHeight !== baseHeight) {
            win.setBounds({
              x: currentBounds.x,
              y: currentBounds.y,
              width: targetOuterWidth,
              height: compensatedHeight,
            })
          }
        }
      }
      // Width-only resize: do not feed raw `getBounds().height` back into `desiredSize.height`,
      // which would bake fractional-DPI rounding drift into subsequent dock syncs.
      this.dockManager.syncWindowSize(TOOL_PANEL_WINDOW_KEY, {
        width: targetOuterWidth,
      })
      this.dockManager.syncAllDockedWindows()
    } finally {
      this.suppressingWidthCommit = false
    }
    this.updateSidePanelBounds()
  }

  ensureWindow(): BrowserWindow {
    const existing = this.getWindow()
    if (existing) return existing

    const initialDock = this.dockManager.resolveInitialBounds({
      windowKey: TOOL_PANEL_WINDOW_KEY,
      kind: 'toolPanel',
      defaultSize: { width: this.panelWidth, height: 820 },
      matchAnchorHeightWhenDocked: true,
      autoFlipSideWhenBlocked: true,
    })
    const initialWidth = Math.max(
      TOOL_PANEL_MIN_WIDTH,
      Math.min(TOOL_PANEL_MAX_WIDTH + 32, Math.round(initialDock.bounds.width)),
    )

    const iconPath = resolveAppIconPath(this.theme)
    const win = new BrowserWindow({
      x: initialDock.bounds.x,
      y: initialDock.bounds.y,
      width: initialWidth,
      height: initialDock.bounds.height,
      minWidth: TOOL_PANEL_MIN_WIDTH,
      minHeight: TOOL_PANEL_MIN_HEIGHT,
      maximizable: false,
      show: false,
      ...(iconPath ? { icon: iconPath } : {}),
      backgroundColor: getWindowBgForTheme(this.theme),
      title: this.buildTitle(),
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 10, y: 8 } } : {}),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(this.preloadDir, 'shellPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: true,
      },
    })

    this.win = win
    if (this.alwaysOnTop) {
      win.setAlwaysOnTop(true, 'floating')
    }
    if (this.windowOpacity < 1) {
      applyOpacityToWindow(win, this.windowOpacity)
    }

    win.webContents.on('page-title-updated', (event) => {
      event.preventDefault()
    })
    win.webContents.on('before-input-event', (event, input) => {
      if (isImmersiveModeShortcut(input, process.platform)) {
        this.options.onToggleImmersiveMode?.()
        event.preventDefault()
        return
      }
      if (isResetWindowOpacityShortcut(input, process.platform)) {
        this.options.onResetWindowOpacity?.()
        event.preventDefault()
        return
      }
      if (isAlwaysOnTopShortcut(input, process.platform)) {
        this.options.onToggleAlwaysOnTop?.()
        event.preventDefault()
        return
      }
      if (isFocusAddressBarShortcut(input, process.platform)) {
        this.options.onFocusAddressBar?.()
        event.preventDefault()
        return
      }
      if (isHardReloadShortcut(input, process.platform)) {
        this.options.onHardReloadGame?.()
        event.preventDefault()
        return
      }
      if (this.options.onBeforeInputEvent?.(input, 'shell')) {
        event.preventDefault()
      }
    })
    win.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
      this.options.diagnosticsSink?.({
        category: 'error',
        event: 'tool-panel-load-failed',
        data: { errorCode, errorDescription },
      })
    })
    win.webContents.on('render-process-gone', (_event, details) => {
      this.options.diagnosticsSink?.({
        category: 'error',
        event: 'tool-panel-renderer-gone',
        data: { reason: details.reason, exitCode: details.exitCode },
      })
    })

    win.on('show', () => {
      this.updateSidePanelBounds()
      this.ensureSidePanelMountedWhenVisible()
    })
    win.on('focus', () => {
      this.options.onWindowFocusChanged?.(true)
    })
    win.on('blur', () => {
      this.options.onWindowFocusChanged?.(false)
    })
    win.on('restore', () => {
      this.updateSidePanelBounds()
      this.ensureSidePanelMountedWhenVisible()
    })
    win.on('hide', () => {
      // On macOS, covering the panel with a larger popup (e.g. a download window) emits
      // 'hide' while isVisible() stays true; unmounting would close the opener WebContentsView
      // and tear down the child popup before the Save dialog appears.
      if (isMacOcclusionHideEvent(win)) return
      this.unmountPrimarySidePanel(true)
    })
    win.on('minimize', () => {
      this.unmountPrimarySidePanel(true)
    })
    win.on('resize', () => {
      this.updateSidePanelBounds()
      if (
        this.suppressingWidthCommit ||
        this.dockManager.isSyncingBounds() ||
        this.dockManager.isMatchingSyncedSize(TOOL_PANEL_WINDOW_KEY) ||
        win.isDestroyed() ||
        win.isMinimized()
      ) {
        return
      }
      if (this.widthCommitTimer) {
        clearTimeout(this.widthCommitTimer)
      }
      this.widthCommitTimer = setTimeout(() => {
        this.widthCommitTimer = null
        if (this.isDisposed || win.isDestroyed() || win.isMinimized()) return
        const [cw] = win.getContentSize()
        const nextWidth = clampPanelWidth(cw)
        if (nextWidth !== this.panelWidth) {
          this.panelWidth = nextWidth
          this.options.onPanelWidthCommitted(nextWidth)
        }
      }, 120)
    })
    win.on('close', (event) => {
      if (this.allowRealClose || this.isDisposed) return
      event.preventDefault()
      this.hide()
      this.options.onUserHidden()
    })
    win.on('closed', () => {
      if (this.widthCommitTimer) {
        clearTimeout(this.widthCommitTimer)
        this.widthCommitTimer = null
      }
      this.unmountPrimarySidePanel(false)
      if (this.win === win) {
        this.win = null
      }
    })

    this.dockManager.registerWindow({
      windowKey: TOOL_PANEL_WINDOW_KEY,
      kind: 'toolPanel',
      win,
      initialSize: { width: initialWidth, height: initialDock.bounds.height },
      defaultDockSide: initialDock.dockSide,
      matchAnchorHeightWhenDocked: true,
      autoFlipSideWhenBlocked: true,
      shouldAutoShowWithAnchor: () => this.visibleDesired,
    })

    // The detached tool panel is a local shell surface: it only shows its own document.
    applyLocalWindowNavigationGuards(
      win.webContents,
      resolveLocalRendererUrl(this.rendererDir, 'toolPanel.html'),
    )
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const targetUrl = new URL('toolPanel.html', rendererUrl.endsWith('/') ? rendererUrl : `${rendererUrl}/`)
      void win.loadURL(targetUrl.toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'toolPanel.html'))
    }

    return win
  }

  show(options?: { focus?: boolean }): void {
    if (this.isDisposed) return
    this.visibleDesired = true
    const win = this.ensureWindow()
    const wasVisible = win.isVisible()
    if (win.isMinimized()) {
      win.restore()
    }
    if (!win.isVisible()) {
      this.dockManager.prepareWindowForShow(TOOL_PANEL_WINDOW_KEY)
      if (options?.focus === false) {
        win.showInactive()
      } else {
        win.show()
      }
    } else if (options?.focus !== false) {
      win.focus()
    }
    this.dockManager.syncAllDockedWindows()
    this.updateSidePanelBounds()
    this.ensureSidePanelMountedWhenVisible()
    if (!wasVisible) {
      this.options.onShown?.(win)
    }
  }

  hide(): void {
    this.visibleDesired = false
    this.unmountPrimarySidePanel(true)
    const win = this.getWindow()
    if (!win) return
    if (win.isVisible() || win.isMinimized()) {
      win.hide()
    }
    this.dockManager.syncAllDockedWindows()
    this.options.onHidden?.(win)
  }

  hideForBossKey(): void {
    const win = this.getWindow()
    if (!win || !this.visibleDesired) {
      this.wasVisibleBeforeBossKey = false
      this.wasMinimizedBeforeBossKey = false
      return
    }
    const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(win)
    this.wasMinimizedBeforeBossKey = wasMinimized
    this.wasVisibleBeforeBossKey = wasVisible
    if (wasVisible) {
      this.unmountPrimarySidePanel(true)
      win.hide()
    }
  }

  restoreFromBossKey(): void {
    const wasVisible = this.wasVisibleBeforeBossKey
    const wasMinimized = this.wasMinimizedBeforeBossKey
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    restoreWindowBossKeyVisibility(this.getWindow(), {
      wasVisible,
      wasMinimized,
      onBeforeShow: () => {
        this.dockManager.prepareWindowForShow(TOOL_PANEL_WINDOW_KEY)
      },
      onAfterShow: () => {
        if (!wasMinimized) {
          this.dockManager.syncAllDockedWindows()
          this.updateSidePanelBounds()
          this.ensureSidePanelMountedWhenVisible()
        }
      },
    })
  }

  mountPrimarySidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    if (this.isDisposed) return

    if (!sidePanelUrl) {
      this.sidePanelSession = null
      this.unmountPrimarySidePanel(false)
      return
    }

    this.primarySidePanelUrl = sidePanelUrl
    this.sidePanelSession = gameSession

    if (!this.isPrimarySidePanelActiveMode()) {
      this.unmountPrimarySidePanel(true)
      return
    }

    const win = this.ensureWindow()
    if (win.isDestroyed()) return

    this.options.onBeforeSidePanelExpand?.()

    if (this.primarySidePanelView) {
      const wc = this.primarySidePanelView.webContents
      if (!wc.isDestroyed()) {
        void wc.loadURL(sidePanelUrl)
        this.updateSidePanelBounds()
        return
      }
      this.unmountPrimarySidePanel(true)
    }

    const panelView = createExtensionSidePanelView({
      gameSession,
      getMenuWindow: () => this.getWindow(),
      getTheme: () => this.theme,
      getLanguage: () => this.language,
      getGameEntry: () => this.gameEntry,
      getKeepRunningInBackground: () => this.keepRunningInBackground,
      getAudioMuted: () => this.options.getGameMuted() || !this.primarySidePanelAudioEnabled,
      getGameTabInfo: () => this.options.getGameTabInfo(),
      navigateGame: (url) => this.options.navigateGame(url),
      getCompatProfile: this.options.getExtensionCompatProfile,
      onCompanionOpenRequested: this.options.onCompanionOpenRequested,
      onResetWindowOpacity: this.options.onResetWindowOpacity,
      onHardReloadGame: this.options.onHardReloadGame,
      trackPopupWindow: this.options.trackPopupWindow,
    })
    win.contentView.addChildView(panelView)
    this.primarySidePanelView = panelView
    this.primarySidePanelUrl = sidePanelUrl

    this.updateSidePanelBounds()
    void panelView.webContents.loadURL(sidePanelUrl)
  }

  /** @deprecated use mountPrimarySidePanel */
  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    this.mountPrimarySidePanel(sidePanelUrl, gameSession)
  }

  unmountPrimarySidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.primarySidePanelUrl = null
    }
    if (!this.primarySidePanelView) return
    const view = this.primarySidePanelView
    this.primarySidePanelView = null
    this.lastSidePanelBounds = null
    const win = this.getWindow()
    try {
      if (win && !win.isDestroyed()) {
        win.contentView.removeChildView(view)
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // Ignore teardown errors
    }
  }

  /** @deprecated use unmountPrimarySidePanel */
  unmountTarouSidePanel(keepUrl = false): void {
    this.unmountPrimarySidePanel(keepUrl)
  }

  private ensureSidePanelMountedWhenVisible(): void {
    if (!this.isPrimarySidePanelActiveMode()) return
    if (!this.primarySidePanelView && this.primarySidePanelUrl && this.sidePanelSession) {
      this.mountPrimarySidePanel(this.primarySidePanelUrl, this.sidePanelSession)
    }
  }

  private updateSidePanelBounds(): void {
    const view = this.primarySidePanelView
    if (!view || view.webContents.isDestroyed()) return
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return

    if (!this.isPrimarySidePanelActiveMode()) {
      view.setVisible(false)
      return
    }

    const [cw, ch] = win.getContentSize()
    const target: Rectangle = {
      x: 0,
      y: TOOL_PANEL_PRIMARY_HEADER_HEIGHT,
      width: Math.max(0, cw),
      height: Math.max(0, ch - TOOL_PANEL_PRIMARY_HEADER_HEIGHT),
    }

    if (target.width <= 0 || target.height <= 0) {
      view.setVisible(false)
      return
    }

    view.setVisible(true)
    if (!boundsEqual(this.lastSidePanelBounds, target)) {
      view.setBounds(target)
      this.lastSidePanelBounds = target
    }
  }

  dispose(): void {
    if (this.isDisposed) return
    this.isDisposed = true
    this.allowRealClose = true
    if (this.widthCommitTimer) {
      clearTimeout(this.widthCommitTimer)
      this.widthCommitTimer = null
    }
    this.dockManager.unregisterWindow(TOOL_PANEL_WINDOW_KEY)
    this.unmountPrimarySidePanel(false)
    this.sidePanelSession = null
    const win = this.win
    this.win = null
    if (win && !win.isDestroyed()) {
      try {
        win.destroy()
      } catch {
        // Ignore teardown errors
      }
    }
  }
}
