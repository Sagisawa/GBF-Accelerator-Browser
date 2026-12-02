import path from 'node:path'
import {
  BrowserWindow,
  Menu,
  WebContentsView,
  type Rectangle,
  type Session,
  type WebContents,
} from 'electron'
import {
  DEFAULT_GAME_ENTRY,
  type ActiveRightTab,
  type AppLanguage,
  type AppTheme,
  type GameEntryId,
  type ProfileInfo,
} from '@shared/types'
import { translate } from '@shared/i18n'
import { applyWindowIconForTheme, resolveAppIconPath, resolveExtensionWindowIconPath } from './appIcon'
import type { DiagnosticsSink } from './diagnostics'
import { isAllowedPopupUrl, resolveTarouGbfWindowOpenUrl } from './gbfDomains'
import { attachTarouSidePanelNormalization } from './tarouPanelStyle'
import type { WindowDockManager } from './windowDockManager'

export const TOOL_PANEL_TOP_BAR_HEIGHT = 34
export const TOOL_PANEL_TAB_BAR_HEIGHT = 44
export const TOOL_PANEL_TAROU_TOP_OFFSET = TOOL_PANEL_TOP_BAR_HEIGHT + TOOL_PANEL_TAB_BAR_HEIGHT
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

function getPanelTitleBarOverlay(theme: AppTheme): Electron.TitleBarOverlayOptions {
  return {
    color: '#00000000',
    symbolColor: theme === 'light' ? '#334155' : '#cbd5e1',
    height: TOOL_PANEL_TOP_BAR_HEIGHT - 1,
  }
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
  initialTarouManageOpen?: boolean
  initialVisible?: boolean
  alwaysOnTop?: boolean
  keepRunningInBackground?: boolean
  tarouSoundEnabled?: boolean
  getGameMuted: () => boolean
  getGameTabInfo: () => { id: number; windowId: number; url: string; title: string }
  navigateGame: (url: string) => void
  onCompanionOpenRequested?: (url?: string) => void
  onUserHidden: () => void
  onPanelWidthCommitted: (width: number) => void
  onBeforeSidePanelExpand?: () => void
  onToggleImmersiveMode?: () => void
  onBeforeInputEvent?: (input: Electron.Input, source: 'shell') => boolean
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
  private tarouSidePanelView: WebContentsView | null = null
  private tarouSidePanelUrl: string | null = null
  private sidePanelSession: Session | null = null
  private lastSidePanelBounds: Rectangle | null = null
  private widthCommitTimer: NodeJS.Timeout | null = null

  private profile: ProfileInfo
  private theme: AppTheme
  private language: AppLanguage
  private gameEntry: GameEntryId
  private panelWidth: number
  private activeTab: ActiveRightTab
  private tarouManageOpen: boolean
  private visibleDesired: boolean
  private alwaysOnTop: boolean
  private keepRunningInBackground: boolean
  private tarouSoundEnabled: boolean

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
    this.tarouManageOpen = Boolean(options.initialTarouManageOpen)
    this.visibleDesired = Boolean(options.initialVisible)
    this.alwaysOnTop = Boolean(options.alwaysOnTop)
    this.keepRunningInBackground = options.keepRunningInBackground ?? true
    this.tarouSoundEnabled = Boolean(options.tarouSoundEnabled)
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.language, key, params)
  }

  private buildTitle(): string {
    const label = this.t('toolPanel.title')
    return this.profile.name ? `${label} · ${this.profile.name}` : label
  }

  private isTarouSidePanelActiveMode(): boolean {
    return (
      !this.isDisposed &&
      this.visibleDesired &&
      this.activeTab === 'tarou' &&
      !this.tarouManageOpen &&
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

  getTarouSidePanelWebContents(): WebContents | null {
    const wc = this.tarouSidePanelView?.webContents
    if (!wc || wc.isDestroyed()) return null
    return wc
  }

  ownsWebContents(wc: WebContents): boolean {
    const shellWc = this.getWebContents()
    if (shellWc && shellWc === wc) return true
    const sideWc = this.getTarouSidePanelWebContents()
    return Boolean(sideWc && sideWc === wc)
  }

  isVisibleDesired(): boolean {
    return this.visibleDesired
  }

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    const wc = this.getTarouSidePanelWebContents()
    const mounted = Boolean(this.isTarouSidePanelActiveMode() && wc && this.tarouSidePanelUrl)
    return {
      mounted,
      url: mounted ? this.tarouSidePanelUrl : null,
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
    if (process.platform !== 'darwin' && 'setTitleBarOverlay' in win) {
      try {
        win.setTitleBarOverlay(getPanelTitleBarOverlay(theme))
      } catch {
        // Ignore if unsupported
      }
    }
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
    const wc = this.getWebContents()
    if (wc) {
      wc.setBackgroundThrottling(!this.keepRunningInBackground)
    }
    const sideWc = this.getTarouSidePanelWebContents()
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

  setTarouSoundEnabled(enabled: boolean): void {
    this.tarouSoundEnabled = Boolean(enabled)
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(this.options.getGameMuted() || !this.tarouSoundEnabled)
    }
  }

  syncGameMuted(muted: boolean): void {
    const sideWc = this.getTarouSidePanelWebContents()
    if (sideWc) {
      sideWc.setAudioMuted(muted || !this.tarouSoundEnabled)
    }
  }

  playAudioInSidePanel(audioUrl: string, volume = 1): void {
    if (!this.tarouSoundEnabled || this.options.getGameMuted()) return
    const safeVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1
    if (safeVolume <= 0) return

    const wc = this.getTarouSidePanelWebContents() ?? this.getWebContents()
    if (wc && !wc.isDestroyed()) {
      void wc
        .executeJavaScript(
          `(() => { const a = new Audio(${JSON.stringify(audioUrl)}); a.volume = ${safeVolume}; void a.play().catch(() => {}); })()`,
        )
        .catch(() => {})
      return
    }
    this.options.playAudioFallback?.(audioUrl, safeVolume)
  }

  setActiveTabState(tab: ActiveRightTab, tarouManageOpen: boolean): void {
    this.activeTab = tab
    this.tarouManageOpen = Boolean(tarouManageOpen)
    if (this.visibleDesired && this.activeTab === 'tarou' && !this.tarouManageOpen) {
      this.ensureSidePanelMountedWhenVisible()
    } else {
      this.unmountTarouSidePanel(true)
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
    const [, ch] = win.getContentSize()
    const [cw] = win.getContentSize()
    const frameWidth = Math.max(0, currentBounds.width - cw)
    const targetOuterWidth = nextWidth + frameWidth
    if (currentBounds.width === targetOuterWidth) return

    this.suppressingWidthCommit = true
    try {
      win.setBounds({
        x: currentBounds.x,
        y: currentBounds.y,
        width: targetOuterWidth,
        height: currentBounds.height || Math.max(TOOL_PANEL_MIN_HEIGHT, ch),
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

    const iconPath = resolveAppIconPath(this.theme)
    const win = new BrowserWindow({
      x: initialDock.bounds.x,
      y: initialDock.bounds.y,
      width: initialDock.bounds.width,
      height: initialDock.bounds.height,
      minWidth: TOOL_PANEL_MIN_WIDTH,
      minHeight: TOOL_PANEL_MIN_HEIGHT,
      maximizable: false,
      show: false,
      ...(iconPath ? { icon: iconPath } : {}),
      backgroundColor: getWindowBgForTheme(this.theme),
      title: this.buildTitle(),
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin'
        ? { trafficLightPosition: { x: 10, y: 8 } }
        : { titleBarOverlay: getPanelTitleBarOverlay(this.theme) }),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(this.preloadDir, 'shellPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })

    this.win = win
    if (this.alwaysOnTop) {
      win.setAlwaysOnTop(true, 'floating')
    }

    win.webContents.on('before-input-event', (event, input) => {
      if (
        input.type === 'keyDown' &&
        input.alt &&
        input.shift &&
        !input.control &&
        !input.meta &&
        input.key.toLowerCase() === 'h'
      ) {
        this.options.onToggleImmersiveMode?.()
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
    win.on('restore', () => {
      this.updateSidePanelBounds()
      this.ensureSidePanelMountedWhenVisible()
    })
    win.on('hide', () => {
      this.unmountTarouSidePanel(true)
    })
    win.on('minimize', () => {
      this.unmountTarouSidePanel(true)
    })
    win.on('resize', () => {
      this.updateSidePanelBounds()
      if (this.suppressingWidthCommit || win.isDestroyed() || win.isMinimized()) return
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
      this.tarouSidePanelView = null
      this.lastSidePanelBounds = null
      if (this.win === win) {
        this.win = null
      }
    })

    this.dockManager.registerWindow({
      windowKey: TOOL_PANEL_WINDOW_KEY,
      kind: 'toolPanel',
      win,
      defaultDockSide: initialDock.dockSide,
      matchAnchorHeightWhenDocked: true,
      autoFlipSideWhenBlocked: true,
      shouldAutoShowWithAnchor: () => this.visibleDesired,
    })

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
    if (win.isMinimized()) {
      win.restore()
    }
    const isVisible = win.isVisible()
    if (!isVisible) {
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
  }

  hide(): void {
    this.visibleDesired = false
    this.unmountTarouSidePanel(true)
    const win = this.getWindow()
    if (!win) return
    if (win.isVisible()) {
      win.hide()
    }
    this.dockManager.syncAllDockedWindows()
  }

  hideForBossKey(): void {
    const win = this.getWindow()
    if (!win) {
      this.wasVisibleBeforeBossKey = false
      this.wasMinimizedBeforeBossKey = false
      return
    }
    this.wasMinimizedBeforeBossKey = win.isMinimized()
    this.wasVisibleBeforeBossKey = win.isVisible() || this.wasMinimizedBeforeBossKey
    if (this.wasVisibleBeforeBossKey) {
      this.unmountTarouSidePanel(true)
      win.hide()
    }
  }

  restoreFromBossKey(): void {
    if (!this.wasVisibleBeforeBossKey) return
    const wasMinimized = this.wasMinimizedBeforeBossKey
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    const win = this.getWindow()
    if (!win) return
    if (!wasMinimized) {
      this.dockManager.prepareWindowForShow(TOOL_PANEL_WINDOW_KEY)
    }
    win.showInactive()
    if (wasMinimized) {
      win.minimize()
    } else {
      this.dockManager.syncAllDockedWindows()
      this.updateSidePanelBounds()
      this.ensureSidePanelMountedWhenVisible()
    }
  }

  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    if (this.isDisposed) return

    if (!sidePanelUrl) {
      this.sidePanelSession = null
      this.unmountTarouSidePanel(false)
      return
    }

    this.tarouSidePanelUrl = sidePanelUrl
    this.sidePanelSession = gameSession

    if (!this.isTarouSidePanelActiveMode()) {
      this.unmountTarouSidePanel(true)
      return
    }

    const win = this.ensureWindow()
    if (win.isDestroyed()) return

    this.options.onBeforeSidePanelExpand?.()

    if (this.tarouSidePanelView) {
      const wc = this.tarouSidePanelView.webContents
      if (!wc.isDestroyed()) {
        void wc.loadURL(sidePanelUrl)
        this.updateSidePanelBounds()
        return
      }
      this.unmountTarouSidePanel(true)
    }

    const panelView = new WebContentsView({
      webPreferences: {
        session: gameSession,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: !this.keepRunningInBackground,
      },
    })
    panelView.setBackgroundColor('#0f1623')
    panelView.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
    panelView.webContents.setAudioMuted(this.options.getGameMuted() || !this.tarouSoundEnabled)
    attachTarouSidePanelNormalization(panelView.webContents)
    win.contentView.addChildView(panelView)
    this.tarouSidePanelView = panelView
    this.tarouSidePanelUrl = sidePanelUrl

    panelView.webContents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) return { action: 'deny' }
      const targetGbfUrl = resolveTarouGbfWindowOpenUrl(
        url,
        this.options.getGameTabInfo().url,
        this.gameEntry,
      )
      if (targetGbfUrl) {
        if (this.options.onCompanionOpenRequested) {
          this.options.onCompanionOpenRequested(targetGbfUrl)
        } else {
          this.options.navigateGame(targetGbfUrl)
        }
        return { action: 'deny' }
      }
      const extensionIconPath = resolveExtensionWindowIconPath({
        url,
        session: this.sidePanelSession,
      })
      const childIconPath = extensionIconPath ?? resolveAppIconPath(this.theme)
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 900,
          height: 760,
          ...(childIconPath ? { icon: childIconPath } : {}),
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    panelView.webContents.on('did-create-window', (childWin) => {
      childWin.setMenuBarVisibility(false)
      childWin.webContents.setBackgroundThrottling(!this.keepRunningInBackground)
      const isExtensionUrl = childWin.webContents.getURL().startsWith('chrome-extension://')
      this.options.trackPopupWindow?.(childWin, { usesAppIcon: !isExtensionUrl })
    })

    panelView.webContents.on('context-menu', (_e, params) => {
      const menu = Menu.buildFromTemplate([
        { label: this.t('menus.tarouPanelMenu.reloadPanel'), click: () => panelView.webContents.reload() },
        {
          label: this.t('menus.tarouPanelMenu.openDevTools'),
          click: () => panelView.webContents.openDevTools({ mode: 'detach' }),
        },
        { type: 'separator' },
        { role: 'copy', label: this.t('menus.tarouPanelMenu.copy'), enabled: Boolean(params.selectionText) },
        { role: 'paste', label: this.t('menus.tarouPanelMenu.paste'), enabled: params.isEditable },
      ])
      if (!win.isDestroyed()) {
        menu.popup({ window: win })
      }
    })

    this.updateSidePanelBounds()
    void panelView.webContents.loadURL(sidePanelUrl)
  }

  unmountTarouSidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.tarouSidePanelUrl = null
    }
    if (!this.tarouSidePanelView) return
    const view = this.tarouSidePanelView
    this.tarouSidePanelView = null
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

  private ensureSidePanelMountedWhenVisible(): void {
    if (!this.isTarouSidePanelActiveMode()) return
    this.options.onBeforeSidePanelExpand?.()
    if (!this.tarouSidePanelView && this.tarouSidePanelUrl && this.sidePanelSession) {
      this.mountTarouSidePanel(this.tarouSidePanelUrl, this.sidePanelSession)
    }
  }

  private updateSidePanelBounds(): void {
    const view = this.tarouSidePanelView
    if (!view || view.webContents.isDestroyed()) return
    const win = this.getWindow()
    if (!win || win.isDestroyed()) return

    if (!this.isTarouSidePanelActiveMode()) {
      view.setVisible(false)
      return
    }

    const [cw, ch] = win.getContentSize()
    const target: Rectangle = {
      x: 0,
      y: TOOL_PANEL_TAROU_TOP_OFFSET,
      width: Math.max(0, cw),
      height: Math.max(0, ch - TOOL_PANEL_TAROU_TOP_OFFSET),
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
    this.unmountTarouSidePanel(false)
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
