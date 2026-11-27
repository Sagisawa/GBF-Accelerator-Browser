import fs from 'node:fs'
import path from 'node:path'
import {
  BrowserWindow,
  clipboard,
  Menu,
  screen,
  View,
  WebContentsView,
  type MenuItemConstructorOptions,
  type Rectangle,
  type Session,
  type WebContents,
} from 'electron'
import type { ActiveRightTab, GamePageMetrics, LayoutState } from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { TarouContextMenuItem } from './extensionHostBridge'
import { GAME_PARTITION } from './gameSession'
import {
  computeGameViewportLayout,
  computeWindowFitPlan,
  DEFAULT_GAME_METRICS,
  sanitizeGamePageMetrics,
} from './gameViewport'
import { isAllowedPopupUrl, isGBFGameApiHost } from './gbfDomains'
import { RaidNoAnimCssController } from './raidNoAnimCss'

const LEFT_SIDEBAR_WIDTH = 0
const TOP_TOOLBAR_HEIGHT = 34
const TOP_REVEAL_ZONE_PX = 8
const TOP_HIDE_THRESHOLD_PX = 44
const SPLITTER_WIDTH = 6
const RIGHT_HEADER_HEIGHT = 40
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 760
const MIN_CENTER_WIDTH = 320
const DEFAULT_GAME_COLUMN_ESTIMATE = 480
const DEFAULT_GAME_URL = 'https://game.granbluefantasy.jp/'

interface PersistedLayout {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  skipRaidAnimCss?: boolean
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private gameClipView: View | null = null
  private gameView: WebContentsView | null = null
  private tarouSidePanelView: WebContentsView | null = null
  private topToolbarView: WebContentsView | null = null
  private topToolbarVisible = false
  private topToolbarWatchTimer: NodeJS.Timeout | null = null
  private readonly layoutPath: string
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly raidNoAnimCtrl = new RaidNoAnimCssController(false)

  private rightWidth = 400
  private activeTab: ActiveRightTab = 'tarou'
  private rightCollapsed = false
  // Always start with both GBF/Mobage sidebars hidden; toggled on demand from LeftSidebar
  private mobageBarVisible = false
  private gbfSubmenuVisible = false
  private gameMetrics: GamePageMetrics = { ...DEFAULT_GAME_METRICS }
  private lastClipBounds: Rectangle | null = null
  private lastGameBounds: Rectangle | null = null
  private isProgrammaticResize = false
  private resizeSettleTimer: NodeJS.Timeout | null = null
  private isDragging = false
  private isMuted = false
  private isDevToolsOpen = false
  private currentUrl = DEFAULT_GAME_URL
  private currentTitle = 'Granblue Fantasy'
  private tarouManageOpen = false
  private tarouSidePanelUrl: string | null = null
  private sidePanelSession: Session | null = null
  private tarouContextMenuItems: TarouContextMenuItem[] = []
  private onGameWebContentsCreated?: (wc: WebContents) => void
  private onBeforeSidePanelExpand?: () => void
  private onShouldSuppressContextMenu?: () => boolean
  private onGestureCancel?: () => void
  private isGestureActiveCb?: () => boolean
  private onOverlayBoundsChanged?: () => void
  private onBeforeInputEvent?: (input: Electron.Input, source: 'game' | 'shell') => boolean
  private onGameInputFocusReset?: () => void
  private onContextMenuAction?: (
    menuItemId: string,
    extra: { srcUrl?: string; pageUrl?: string },
  ) => void

  constructor(options: { userDataDir: string; preloadDir: string; rendererDir: string }) {
    this.layoutPath = path.join(options.userDataDir, 'layout.json')
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.loadPersistedLayout()
  }

  setOnGameWebContentsCreated(cb: (wc: WebContents) => void): void {
    this.onGameWebContentsCreated = cb
  }

  setOnBeforeSidePanelExpand(cb: () => void): void {
    this.onBeforeSidePanelExpand = cb
  }

  setOnShouldSuppressContextMenu(cb: () => boolean): void {
    this.onShouldSuppressContextMenu = cb
  }

  setOnGestureCancel(cb: () => void): void {
    this.onGestureCancel = cb
  }

  setIsGestureActive(cb: () => boolean): void {
    this.isGestureActiveCb = cb
  }

  setOnOverlayBoundsChanged(cb: () => void): void {
    this.onOverlayBoundsChanged = cb
  }

  setOnBeforeInputEvent(cb: (input: Electron.Input, source: 'game' | 'shell') => boolean): void {
    this.onBeforeInputEvent = cb
  }

  setOnGameInputFocusReset(cb: () => void): void {
    this.onGameInputFocusReset = cb
  }

  setOnContextMenuAction(
    cb: (menuItemId: string, extra: { srcUrl?: string; pageUrl?: string }) => void,
  ): void {
    this.onContextMenuAction = cb
  }

  setTarouContextMenuItems(items: TarouContextMenuItem[]): void {
    this.tarouContextMenuItems = items
  }

  private loadPersistedLayout(): void {
    try {
      if (fs.existsSync(this.layoutPath)) {
        const data = JSON.parse(fs.readFileSync(this.layoutPath, 'utf8')) as Partial<PersistedLayout>
        if (typeof data.rightWidth === 'number') {
          this.rightWidth = Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, data.rightWidth))
        }
        if (
          data.activeTab === 'tarou' ||
          data.activeTab === 'accelerator' ||
          data.activeTab === 'bookmarks' ||
          data.activeTab === 'settings' ||
          data.activeTab === 'experimental'
        ) {
          this.activeTab = data.activeTab
        }
        if (typeof data.rightCollapsed === 'boolean') {
          this.rightCollapsed = data.rightCollapsed
        }
        if (typeof data.skipRaidAnimCss === 'boolean') {
          void this.raidNoAnimCtrl.setEnabled(data.skipRaidAnimCss, null)
        }
      }
    } catch {
      // Ignore corrupt layout file
    }
  }

  private savePersistedLayout(): void {
    try {
      const payload: PersistedLayout = {
        rightWidth: this.rightWidth,
        activeTab: this.activeTab,
        rightCollapsed: this.rightCollapsed,
        skipRaidAnimCss: this.raidNoAnimCtrl.isEnabled(),
      }
      fs.writeFileSync(this.layoutPath, JSON.stringify(payload, null, 2), 'utf8')
    } catch {
      // Ignore write error
    }
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow
  }

  getGameView(): WebContentsView | null {
    return this.gameView
  }

  getAliveGameWebContents(): WebContents | null {
    const wc = this.gameView?.webContents
    if (!wc || wc.isDestroyed()) {
      return null
    }
    return wc
  }

  getGameTabInfo(): { id: number; windowId: number; url: string; title: string } {
    const wc = this.getAliveGameWebContents()
    return {
      id: wc ? wc.id : 1,
      windowId: this.mainWindow && !this.mainWindow.isDestroyed() ? this.mainWindow.id : 1,
      url: wc ? wc.getURL() || this.currentUrl : this.currentUrl,
      title: wc ? wc.getTitle() || this.currentTitle : this.currentTitle,
    }
  }

  getGameClipScreenBounds(): Rectangle | null {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.mainWindow.isMinimized()) {
      return null
    }
    const contentBounds = this.mainWindow.getContentBounds()
    const clip = this.gameClipView?.getBounds() ?? this.lastClipBounds
    if (!clip || clip.width <= 0 || clip.height <= 0) {
      return null
    }
    return {
      x: contentBounds.x + clip.x,
      y: contentBounds.y + clip.y,
      width: clip.width,
      height: clip.height,
    }
  }

  shouldShowGameOverlay(): boolean {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      !this.mainWindow.isVisible() ||
      !this.mainWindow.isFocused() ||
      this.isDragging
    ) {
      return false
    }
    if (!this.gameMetrics.hasGameColumn || this.gameMetrics.hasModalOverlay) {
      return false
    }
    return this.getGameClipScreenBounds() !== null
  }

  openBookmarkManager(editIndex?: number): void {
    this.setActiveTab('bookmarks')
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      if (this.mainWindow.isMinimized()) {
        this.mainWindow.restore()
      }
      this.mainWindow.focus()
      this.mainWindow.webContents.send(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER, editIndex)
    }
  }

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    const wc = this.tarouSidePanelView?.webContents
    const isVisibleMode = !this.rightCollapsed && this.activeTab === 'tarou'
    const mounted = Boolean(isVisibleMode && wc && !wc.isDestroyed() && this.tarouSidePanelUrl)
    return {
      mounted,
      url: mounted ? this.tarouSidePanelUrl : null,
    }
  }

  playAudioInSidePanel(audioUrl: string): void {
    const wc =
      this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()
        ? this.tarouSidePanelView.webContents
        : this.mainWindow && !this.mainWindow.isDestroyed()
          ? this.mainWindow.webContents
          : null
    if (!wc || wc.isDestroyed() || this.isMuted) return
    void wc
      .executeJavaScript(`new Audio(${JSON.stringify(audioUrl)}).play().catch(() => {})`)
      .catch(() => {})
  }

  getLayoutState(): LayoutState {
    return {
      rightWidth: this.rightWidth,
      activeTab: this.activeTab,
      rightCollapsed: this.rightCollapsed,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      isMuted: this.isMuted,
      isDevToolsOpen: this.isDevToolsOpen,
      currentUrl: this.currentUrl,
      tarouManageOpen: this.tarouManageOpen,
      skipRaidAnimCss: this.raidNoAnimCtrl.isEnabled(),
    }
  }

  private emitLayoutState(): void {
    const state = this.getLayoutState()
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.webContents.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
    if (this.topToolbarView && !this.topToolbarView.webContents.isDestroyed()) {
      this.topToolbarView.webContents.send(IPC_CHANNELS.GAME_STATE_CHANGED, state)
    }
  }

  private attachTopHoverListener(wc: WebContents): void {
    wc.on('input-event', (_e, inputEvent) => {
      if (inputEvent.type === 'mouseMove' || inputEvent.type === 'mouseEnter') {
        this.handleTopHoverCheck()
      }
    })
  }

  private handleTopHoverCheck(): void {
    if (
      !this.mainWindow ||
      this.mainWindow.isDestroyed() ||
      this.mainWindow.isMinimized() ||
      this.isDragging ||
      this.isGestureActiveCb?.()
    ) {
      return
    }
    const cursor = screen.getCursorScreenPoint()
    const content = this.mainWindow.getContentBounds()
    const localX = cursor.x - content.x
    const localY = cursor.y - content.y
    if (localX >= 0 && localX <= content.width && localY >= 0 && localY <= TOP_REVEAL_ZONE_PX) {
      this.showTopToolbar()
    }
  }

  private ensureTopToolbarZOrder(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || !this.topToolbarView) return
    try {
      this.mainWindow.contentView.addChildView(this.topToolbarView)
    } catch {
      // Ignore view reordering error
    }
  }

  private mountTopToolbarView(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.topToolbarView) return
    const view = new WebContentsView({
      webPreferences: {
        preload: path.join(this.preloadDir, 'shellPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    view.setBackgroundColor('#111827')
    view.setVisible(false)
    this.mainWindow.contentView.addChildView(view)
    const [contentWidth] = this.mainWindow.getContentSize()
    view.setBounds({ x: 0, y: 0, width: Math.max(1, contentWidth), height: TOP_TOOLBAR_HEIGHT })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const toolbarUrl = new URL('topToolbar.html', rendererUrl).toString()
      void view.webContents.loadURL(toolbarUrl)
    } else {
      void view.webContents.loadFile(path.join(this.rendererDir, 'topToolbar.html'))
    }

    view.webContents.on('destroyed', () => {
      if (this.topToolbarView === view) {
        this.topToolbarView = null
        this.hideTopToolbar()
      }
    })

    this.topToolbarView = view
  }

  private showTopToolbar(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (!this.topToolbarView || this.topToolbarView.webContents.isDestroyed()) return

    const [contentWidth] = this.mainWindow.getContentSize()
    this.topToolbarView.setBounds({
      x: 0,
      y: 0,
      width: Math.max(1, contentWidth),
      height: TOP_TOOLBAR_HEIGHT,
    })

    if (!this.topToolbarVisible) {
      this.topToolbarVisible = true
      this.ensureTopToolbarZOrder()
      this.topToolbarView.setVisible(true)
      this.startTopToolbarWatch()
    }
  }

  private startTopToolbarWatch(): void {
    if (this.topToolbarWatchTimer) return
    this.topToolbarWatchTimer = setInterval(() => {
      if (!this.topToolbarVisible || !this.mainWindow || this.mainWindow.isDestroyed()) {
        this.hideTopToolbar()
        return
      }
      if (this.mainWindow.isMinimized() || this.isDragging || this.isGestureActiveCb?.()) {
        this.hideTopToolbar()
        return
      }
      const cursor = screen.getCursorScreenPoint()
      const content = this.mainWindow.getContentBounds()
      const localX = cursor.x - content.x
      const localY = cursor.y - content.y
      const insideToolbarZone =
        localX >= 0 && localX <= content.width && localY >= 0 && localY <= TOP_HIDE_THRESHOLD_PX

      if (!insideToolbarZone) {
        this.hideTopToolbar()
      }
    }, 75)
  }

  hideTopToolbar(): void {
    if (this.topToolbarWatchTimer) {
      clearInterval(this.topToolbarWatchTimer)
      this.topToolbarWatchTimer = null
    }
    this.topToolbarVisible = false
    if (this.topToolbarView && !this.topToolbarView.webContents.isDestroyed()) {
      this.topToolbarView.setVisible(false)
    }
  }

  createWindows(): { mainWindow: BrowserWindow; gameView: WebContentsView } {
    const initialContentWidth =
      LEFT_SIDEBAR_WIDTH +
      DEFAULT_GAME_COLUMN_ESTIMATE +
      (this.rightCollapsed ? 0 : SPLITTER_WIDTH + this.rightWidth)

    const mainWindow = new BrowserWindow({
      width: initialContentWidth,
      height: 920,
      useContentSize: true,
      minWidth: 420,
      minHeight: 640,
      backgroundColor: '#0b0f17',
      title: 'GBF Dedicated Browser',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(this.preloadDir, 'shellPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })

    this.mainWindow = mainWindow

    mainWindow.on('resize', () => this.handleWindowResize())
    mainWindow.on('move', () => this.onOverlayBoundsChanged?.())
    mainWindow.on('maximize', () => this.updateViewBounds())
    mainWindow.on('unmaximize', () => this.syncWindowToLayout())
    mainWindow.on('restore', () => this.onOverlayBoundsChanged?.())
    mainWindow.on('show', () => this.onOverlayBoundsChanged?.())
    mainWindow.on('focus', () => this.onOverlayBoundsChanged?.())
    mainWindow.on('minimize', () => {
      this.onGestureCancel?.()
      this.hideTopToolbar()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('hide', () => {
      this.onGestureCancel?.()
      this.hideTopToolbar()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('blur', () => {
      this.onGestureCancel?.()
      this.hideTopToolbar()
      this.onOverlayBoundsChanged?.()
    })
    mainWindow.on('closed', () => {
      this.onGestureCancel?.()
      this.hideTopToolbar()
      this.onOverlayBoundsChanged?.()
      if (this.resizeSettleTimer) {
        clearTimeout(this.resizeSettleTimer)
        this.resizeSettleTimer = null
      }
    })

    mainWindow.webContents.on('before-input-event', (event, input) => {
      if (this.onBeforeInputEvent?.(input, 'shell')) {
        event.preventDefault()
      }
    })

    this.attachTopHoverListener(mainWindow.webContents)

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void mainWindow.loadURL(rendererUrl)
    } else {
      void mainWindow.loadFile(path.join(this.rendererDir, 'index.html'))
    }

    const gameView = this.mountGameView(DEFAULT_GAME_URL)
    this.mountTopToolbarView()
    return { mainWindow, gameView }
  }

  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    if (!sidePanelUrl) {
      this.sidePanelSession = null
      this.unmountTarouSidePanel(false)
      return
    }

    this.tarouSidePanelUrl = sidePanelUrl
    this.sidePanelSession = gameSession

    // Defer mounting embedded sidePanel WebContentsView while collapsed/on accelerator tab
    // so floating WindowPanel will not trigger Tarou's "only one sidePanel" guard.
    if (this.rightCollapsed || this.activeTab !== 'tarou') {
      this.unmountTarouSidePanel(true)
      return
    }

    this.onBeforeSidePanelExpand?.()

    if (this.tarouSidePanelView) {
      const wc = this.tarouSidePanelView.webContents
      if (!wc.isDestroyed()) {
        void wc.loadURL(sidePanelUrl)
        this.updateViewBounds()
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
      },
    })
    panelView.setBackgroundColor('#0f1623')
    this.mainWindow.contentView.addChildView(panelView)
    this.ensureTopToolbarZOrder()
    this.attachTopHoverListener(panelView.webContents)
    this.tarouSidePanelView = panelView
    this.tarouSidePanelUrl = sidePanelUrl

    panelView.webContents.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) return { action: 'deny' }
      try {
        const parsed = new URL(url)
        if (isGBFGameApiHost(parsed.hostname)) {
          this.navigate(url)
          return { action: 'deny' }
        }
      } catch {
        // Ignore malformed URL
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 900,
          height: 760,
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    panelView.webContents.on('context-menu', (_e, params) => {
      const menu = Menu.buildFromTemplate([
        { label: '刷新太郎面板', click: () => panelView.webContents.reload() },
        {
          label: '打开太郎面板 DevTools',
          click: () => panelView.webContents.openDevTools({ mode: 'detach' }),
        },
        { type: 'separator' },
        { role: 'copy', label: '复制', enabled: Boolean(params.selectionText) },
        { role: 'paste', label: '粘贴', enabled: params.isEditable },
      ])
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        menu.popup({ window: this.mainWindow })
      }
    })

    this.updateViewBounds()
    void panelView.webContents.loadURL(sidePanelUrl)
  }

  unmountTarouSidePanel(keepUrl = false): void {
    if (!keepUrl) {
      this.tarouSidePanelUrl = null
    }
    if (!this.tarouSidePanelView) return
    const view = this.tarouSidePanelView
    this.tarouSidePanelView = null
    try {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.contentView.removeChildView(view)
      }
      if (!view.webContents.isDestroyed()) {
        view.webContents.close()
      }
    } catch {
      // Ignore teardown errors
    }
    this.updateViewBounds()
  }

  closeSidePanelForWindowPanel(): void {
    let changed = false
    if (!this.rightCollapsed) {
      this.rightCollapsed = true
      changed = true
    }
    if (this.tarouSidePanelView) {
      this.unmountTarouSidePanel(true)
    }
    if (changed) {
      this.savePersistedLayout()
      this.syncWindowToLayout()
      this.emitLayoutState()
    }
  }

  private ensureSidePanelMountedWhenVisible(): void {
    if (this.rightCollapsed || this.activeTab !== 'tarou') return
    this.onBeforeSidePanelExpand?.()
    if (!this.tarouSidePanelView && this.tarouSidePanelUrl && this.sidePanelSession) {
      this.mountTarouSidePanel(this.tarouSidePanelUrl, this.sidePanelSession)
    }
  }

  openSidePanel(): void {
    let changed = false
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
      changed = true
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
      changed = true
    }
    if (this.tarouManageOpen) {
      this.tarouManageOpen = false
      changed = true
    }
    this.ensureSidePanelMountedWhenVisible()
    if (changed) {
      this.savePersistedLayout()
      this.syncWindowToLayout()
      this.emitLayoutState()
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.focus()
    }
  }

  private configureWindowOpenHandler(wc: WebContents): void {
    wc.setWindowOpenHandler(({ url }) => {
      if (!isAllowedPopupUrl(url)) {
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 540,
          height: 740,
          autoHideMenuBar: true,
          backgroundColor: '#0b0f17',
        },
      }
    })

    wc.on('did-create-window', (childWin) => {
      childWin.setMenuBarVisibility(false)
      this.configureWindowOpenHandler(childWin.webContents)
    })
  }

  private mountGameView(initialUrl: string): WebContentsView {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      throw new Error('Cannot mount gameView without an active mainWindow')
    }

    const gameView = new WebContentsView({
      webPreferences: {
        partition: GAME_PARTITION,
        preload: path.join(this.preloadDir, 'gamePreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    gameView.setBackgroundColor('#0b0f17')
    if (!this.gameClipView) {
      this.gameClipView = new View()
      this.mainWindow.contentView.addChildView(this.gameClipView, 0)
    }
    this.gameClipView.addChildView(gameView)
    this.gameView = gameView

    const wc = gameView.webContents
    wc.setAudioMuted(this.isMuted)
    this.configureWindowOpenHandler(wc)
    this.attachTopHoverListener(wc)
    this.ensureTopToolbarZOrder()

    wc.on('before-input-event', (event, input) => {
      if (this.onBeforeInputEvent?.(input, 'game')) {
        event.preventDefault()
      }
    })

    wc.on('did-start-navigation', (_e, url, isInPlace, isMainFrame) => {
      if (!isMainFrame || isInPlace) return
      this.raidNoAnimCtrl.onMainFrameNavigationStart()
      this.onGestureCancel?.()
      this.onGameInputFocusReset?.()
      try {
        const hostname = new URL(url).hostname.toLowerCase()
        if (!hostname.endsWith('granbluefantasy.jp')) {
          this.gameMetrics = { ...DEFAULT_GAME_METRICS }
          this.updateViewBounds()
        }
      } catch {
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.updateViewBounds()
      }
      this.onOverlayBoundsChanged?.()
    })

    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url
      this.emitLayoutState()
    })
    wc.on('did-navigate-in-page', (_e, url) => {
      this.currentUrl = url
      this.emitLayoutState()
    })
    wc.on('dom-ready', () => {
      void this.raidNoAnimCtrl.sync(wc)
    })
    wc.on('page-title-updated', (_e, title) => {
      if (title) this.currentTitle = title
    })
    wc.on('devtools-opened', () => {
      this.isDevToolsOpen = true
      this.emitLayoutState()
    })
    wc.on('devtools-closed', () => {
      this.isDevToolsOpen = false
      this.emitLayoutState()
    })

    wc.on('context-menu', (_e, params) => {
      if (this.onShouldSuppressContextMenu?.()) return
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      const template: MenuItemConstructorOptions[] = []

      if (params.mediaType === 'image' && params.srcURL) {
        const imgUrl = params.srcURL
        template.push(
          {
            label: '在新窗口中打开图片',
            enabled: isAllowedPopupUrl(imgUrl),
            click: () => this.openUrlInPopup(imgUrl),
          },
          {
            label: '图片另存为...',
            click: () => wc.downloadURL(imgUrl),
          },
          {
            label: '复制图片',
            click: () => wc.copyImageAt(params.x, params.y),
          },
          {
            label: '复制图片地址',
            click: () => clipboard.writeText(imgUrl),
          },
          { type: 'separator' },
        )
      }

      if (params.linkURL) {
        const linkUrl = params.linkURL
        template.push(
          {
            label: '复制链接地址',
            click: () => clipboard.writeText(linkUrl),
          },
          { type: 'separator' },
        )
      }

      template.push(
        { label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => this.goBack() },
        {
          label: '前进',
          enabled: wc.navigationHistory.canGoForward(),
          click: () => wc.navigationHistory.goForward(),
        },
        { label: '重新加载', click: () => this.reload() },
        { type: 'separator' },
      )

      if (params.isEditable) {
        template.push(
          { role: 'cut', label: '剪切', enabled: params.editFlags.canCut },
          { role: 'copy', label: '复制', enabled: params.editFlags.canCopy },
          { role: 'paste', label: '粘贴', enabled: params.editFlags.canPaste },
        )
      } else if (params.selectionText) {
        template.push({ role: 'copy', label: '复制', enabled: params.editFlags.canCopy })
      }
      template.push({ role: 'selectAll', label: '全选', enabled: params.editFlags.canSelectAll })

      const matchingTarouItems = this.tarouContextMenuItems.filter((item) => {
        if (item.contexts.includes('all') || item.contexts.includes('page')) {
          return true
        }
        if (item.contexts.includes('image') && params.mediaType === 'image' && Boolean(params.srcURL)) {
          return true
        }
        if (item.contexts.includes('link') && Boolean(params.linkURL)) {
          return true
        }
        if (item.contexts.includes('selection') && Boolean(params.selectionText)) {
          return true
        }
        return false
      })

      if (matchingTarouItems.length > 0) {
        template.push(
          { type: 'separator' },
          {
            label: 'Tarou',
            submenu: matchingTarouItems.map((item) => ({
              label: item.title,
              click: () => {
                this.onContextMenuAction?.(item.id, {
                  srcUrl: params.srcURL || undefined,
                  pageUrl: params.pageURL || wc.getURL(),
                })
              },
            })),
          },
        )
      }

      template.push(
        { type: 'separator' },
        { label: '检查', click: () => wc.inspectElement(params.x, params.y) },
      )

      Menu.buildFromTemplate(template).popup({ window: this.mainWindow })
    })

    wc.on('destroyed', () => {
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      if (this.gameView === gameView) {
        try {
          this.gameClipView?.removeChildView(gameView)
        } catch {
          // Ignore if already removed
        }
        this.gameView = null
        this.isDevToolsOpen = false
        this.gameMetrics = { ...DEFAULT_GAME_METRICS }
        this.lastClipBounds = null
        this.lastGameBounds = null
        this.emitLayoutState()
        setImmediate(() => {
          this.ensureGameView(this.currentUrl || DEFAULT_GAME_URL)
        })
      }
    })

    this.updateViewBounds()
    void wc.loadURL(initialUrl)
    return gameView
  }

  private ensureGameView(initialUrl: string = DEFAULT_GAME_URL): WebContents | null {
    const alive = this.getAliveGameWebContents()
    if (alive) {
      return alive
    }
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return null
    }
    const newView = this.mountGameView(initialUrl)
    this.onGameWebContentsCreated?.(newView.webContents)
    return newView.webContents
  }

  setRightWidth(width: number): LayoutState {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return this.getLayoutState()
    }
    this.rightWidth = Math.round(Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, width)))
    this.savePersistedLayout()
    this.syncWindowToLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setDragging(dragging: boolean): void {
    this.isDragging = dragging
    if (dragging) {
      this.onGestureCancel?.()
      this.hideTopToolbar()
    }
    if (this.gameClipView) {
      this.gameClipView.setVisible(!dragging)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      this.gameView.setVisible(!dragging)
    }
    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      this.tarouSidePanelView.setVisible(
        !dragging &&
          !this.tarouManageOpen &&
          !this.rightCollapsed &&
          this.activeTab === 'tarou' &&
          Boolean(this.tarouSidePanelUrl),
      )
    }
    if (!dragging) {
      this.syncWindowToLayout()
    }
    this.onOverlayBoundsChanged?.()
  }

  updateGameMetrics(raw: unknown): void {
    this.gameMetrics = sanitizeGamePageMetrics(raw)
    this.syncWindowToLayout()
  }

  toggleMobageBar(): LayoutState {
    this.mobageBarVisible = !this.mobageBarVisible
    this.syncWindowToLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleGbfSubmenu(): LayoutState {
    this.gbfSubmenuVisible = !this.gbfSubmenuVisible
    this.syncWindowToLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setActiveTab(tab: ActiveRightTab): LayoutState {
    this.activeTab = tab
    this.tarouManageOpen = false
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    this.ensureSidePanelMountedWhenVisible()
    this.savePersistedLayout()
    this.syncWindowToLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  setTarouManageOpen(open: boolean): LayoutState {
    this.tarouManageOpen = Boolean(open)
    if (this.activeTab !== 'tarou') {
      this.activeTab = 'tarou'
    }
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    this.ensureSidePanelMountedWhenVisible()
    this.updateViewBounds()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleRightCollapse(): LayoutState {
    this.rightCollapsed = !this.rightCollapsed
    this.ensureSidePanelMountedWhenVisible()
    this.savePersistedLayout()
    this.syncWindowToLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  async setSkipRaidAnimCss(enabled: boolean): Promise<LayoutState> {
    await this.raidNoAnimCtrl.setEnabled(enabled, this.getAliveGameWebContents())
    this.savePersistedLayout()
    this.emitLayoutState()
    return this.getLayoutState()
  }

  navigate(url: string): void {
    if (!url.startsWith('https://') && !url.startsWith('http://')) {
      return
    }
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(url)
      return
    }
    void wc.loadURL(url)
  }

  goBack(): void {
    const wc = this.getAliveGameWebContents()
    if (wc?.navigationHistory.canGoBack()) {
      wc.navigationHistory.goBack()
    }
  }

  goForward(): void {
    const wc = this.getAliveGameWebContents()
    if (wc?.navigationHistory.canGoForward()) {
      wc.navigationHistory.goForward()
    }
  }

  copyCurrentUrl(): string {
    const url = this.getGameTabInfo().url
    if (url) {
      clipboard.writeText(url)
    }
    return url
  }

  private openUrlInPopup(url: string): void {
    if (!isAllowedPopupUrl(url)) return
    const popup = new BrowserWindow({
      width: 680,
      height: 620,
      autoHideMenuBar: true,
      backgroundColor: '#0b0f17',
      webPreferences: {
        partition: GAME_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    popup.setMenuBarVisibility(false)
    this.configureWindowOpenHandler(popup.webContents)
    void popup.loadURL(url)
  }

  reload(): void {
    const wc = this.getAliveGameWebContents()
    if (!wc) {
      this.ensureGameView(this.currentUrl || DEFAULT_GAME_URL)
      return
    }
    wc.reload()
  }

  toggleMute(): LayoutState {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      this.isMuted = !wc.isAudioMuted()
      wc.setAudioMuted(this.isMuted)
    } else {
      this.isMuted = !this.isMuted
    }
    this.emitLayoutState()
    return this.getLayoutState()
  }

  toggleDevTools(): LayoutState {
    const wc = this.getAliveGameWebContents()
    if (wc) {
      if (wc.isDevToolsOpened()) {
        wc.closeDevTools()
        this.isDevToolsOpen = false
      } else {
        wc.openDevTools({ mode: 'detach' })
        this.isDevToolsOpen = true
      }
    } else {
      this.isDevToolsOpen = false
    }
    this.emitLayoutState()
    return this.getLayoutState()
  }

  private handleWindowResize(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.isProgrammaticResize || this.mainWindow.isMaximized() || this.mainWindow.isFullScreen()) {
      this.updateViewBounds()
      return
    }

    if (
      !this.rightCollapsed &&
      this.gameMetrics.hasGameColumn &&
      !this.gameMetrics.hasModalOverlay &&
      !this.isDragging
    ) {
      const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
      const layout = computeGameViewportLayout({
        contentWidth,
        contentHeight,
        leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
        rightWidth: this.rightWidth,
        rightCollapsed: this.rightCollapsed,
        splitterWidth: SPLITTER_WIDTH,
        minCenterWidth: MIN_CENTER_WIDTH,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        metrics: this.gameMetrics,
      })
      const draggedRight = contentWidth - LEFT_SIDEBAR_WIDTH - layout.desiredClipWidth - SPLITTER_WIDTH
      if (draggedRight >= MIN_RIGHT_WIDTH) {
        const nextRight = Math.min(MAX_RIGHT_WIDTH, Math.round(draggedRight))
        if (nextRight !== this.rightWidth) {
          this.rightWidth = nextRight
          this.emitLayoutState()
        }
      }
    }

    this.updateViewBounds()

    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
    }
    this.resizeSettleTimer = setTimeout(() => {
      this.resizeSettleTimer = null
      if (
        !this.mainWindow ||
        this.mainWindow.isDestroyed() ||
        this.mainWindow.isMaximized() ||
        this.mainWindow.isFullScreen()
      ) {
        return
      }
      if (this.gameMetrics.hasGameColumn && !this.gameMetrics.hasModalOverlay) {
        this.savePersistedLayout()
        this.syncWindowToLayout()
      }
    }, 160)
  }

  private syncWindowToLayout(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    if (this.resizeSettleTimer) {
      clearTimeout(this.resizeSettleTimer)
      this.resizeSettleTimer = null
    }

    if (!this.mainWindow.isMaximized() && !this.mainWindow.isFullScreen()) {
      const [outerW] = this.mainWindow.getSize()
      const [contentW] = this.mainWindow.getContentSize()
      const frameExtraW = Math.max(0, outerW - contentW)
      const currentBounds = this.mainWindow.getBounds()
      const workArea = screen.getDisplayMatching(currentBounds).workArea
      const maxContentWidth = Math.max(420, workArea.width - frameExtraW)

      const plan = computeWindowFitPlan({
        currentContentWidth: contentW,
        maxContentWidth,
        leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
        rightWidth: this.rightWidth,
        minRightWidth: MIN_RIGHT_WIDTH,
        maxRightWidth: MAX_RIGHT_WIDTH,
        rightCollapsed: this.rightCollapsed,
        splitterWidth: SPLITTER_WIDTH,
        mobageBarVisible: this.mobageBarVisible,
        gbfSubmenuVisible: this.gbfSubmenuVisible,
        metrics: this.gameMetrics,
      })

      this.mainWindow.setMinimumSize(plan.minContentWidth + frameExtraW, 640)

      if (plan.shouldResizeWidth) {
        const targetOuterWidth = plan.targetContentWidth + frameExtraW
        let targetX = currentBounds.x
        if (targetX + targetOuterWidth > workArea.x + workArea.width) {
          targetX = Math.max(workArea.x, workArea.x + workArea.width - targetOuterWidth)
        }
        this.isProgrammaticResize = true
        this.mainWindow.setBounds({
          x: targetX,
          y: currentBounds.y,
          width: targetOuterWidth,
          height: currentBounds.height,
        })
        setImmediate(() => {
          this.isProgrammaticResize = false
        })
      }
    }

    this.updateViewBounds()
  }

  private static boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
    if (!a) return false
    return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
  }

  updateViewBounds(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.isDragging) {
      return
    }
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    const layout = computeGameViewportLayout({
      contentWidth,
      contentHeight,
      leftSidebarWidth: LEFT_SIDEBAR_WIDTH,
      rightWidth: this.rightWidth,
      rightCollapsed: this.rightCollapsed,
      splitterWidth: SPLITTER_WIDTH,
      minCenterWidth: MIN_CENTER_WIDTH,
      mobageBarVisible: this.mobageBarVisible,
      gbfSubmenuVisible: this.gbfSubmenuVisible,
      metrics: this.gameMetrics,
    })

    const clipChanged = !WindowManager.boundsEqual(this.lastClipBounds, layout.clipBounds)
    const gameChanged = !WindowManager.boundsEqual(this.lastGameBounds, layout.gameBounds)

    if (this.gameClipView) {
      this.gameClipView.setBounds(layout.clipBounds)
    }
    if (this.gameView && this.getAliveGameWebContents()) {
      if (clipChanged && !gameChanged) {
        // Nudge x by 1px and back so NativeViewHostAura refreshes its clipping_window_ without changing width/height
        this.gameView.setBounds({ ...layout.gameBounds, x: layout.gameBounds.x - 1 })
      }
      this.gameView.setBounds(layout.gameBounds)
    }
    this.lastClipBounds = { ...layout.clipBounds }
    this.lastGameBounds = { ...layout.gameBounds }

    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      const shouldShowSidePanel =
        !this.rightCollapsed &&
        !this.tarouManageOpen &&
        this.activeTab === 'tarou' &&
        Boolean(this.tarouSidePanelUrl) &&
        layout.effectiveRightWidth > 0
      if (shouldShowSidePanel) {
        this.tarouSidePanelView.setVisible(true)
        this.tarouSidePanelView.setBounds({
          x: Math.max(0, contentWidth - layout.effectiveRightWidth),
          y: RIGHT_HEADER_HEIGHT,
          width: layout.effectiveRightWidth,
          height: Math.max(0, contentHeight - RIGHT_HEADER_HEIGHT),
        })
      } else {
        this.tarouSidePanelView.setVisible(false)
      }
    }

    if (this.topToolbarVisible && this.topToolbarView && !this.topToolbarView.webContents.isDestroyed()) {
      this.topToolbarView.setBounds({
        x: 0,
        y: 0,
        width: Math.max(1, contentWidth),
        height: TOP_TOOLBAR_HEIGHT,
      })
    }

    this.onOverlayBoundsChanged?.()
  }
}
