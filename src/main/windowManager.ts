import fs from 'node:fs'
import path from 'node:path'
import {
  BrowserWindow,
  Menu,
  WebContentsView,
  type MenuItemConstructorOptions,
  type Session,
  type WebContents,
} from 'electron'
import type { ActiveRightTab, AspectMode, LayoutState } from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { TarouContextMenuItem } from './extensionHostBridge'
import { GAME_PARTITION } from './gameSession'
import { isAllowedPopupUrl, isGBFGameApiHost } from './gbfDomains'

const LEFT_SIDEBAR_WIDTH = 56
const SPLITTER_WIDTH = 6
const RIGHT_HEADER_HEIGHT = 40
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 760
const MIN_CENTER_WIDTH = 320
const DEFAULT_GAME_URL = 'https://game.granbluefantasy.jp/'

interface PersistedLayout {
  rightWidth: number
  aspectMode: AspectMode
  activeTab: ActiveRightTab
  rightCollapsed: boolean
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private gameView: WebContentsView | null = null
  private tarouSidePanelView: WebContentsView | null = null
  private readonly layoutPath: string
  private readonly preloadDir: string
  private readonly rendererDir: string

  private rightWidth = 400
  private aspectMode: AspectMode = 'fill'
  private activeTab: ActiveRightTab = 'tarou'
  private rightCollapsed = false
  private isDragging = false
  private isMuted = false
  private isDevToolsOpen = false
  private currentUrl = DEFAULT_GAME_URL
  private currentTitle = 'Granblue Fantasy'
  private tarouSidePanelUrl: string | null = null
  private tarouContextMenuItems: TarouContextMenuItem[] = []
  private onGameWebContentsCreated?: (wc: WebContents) => void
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
        if (data.aspectMode === 'fill' || data.aspectMode === 'mobile') {
          this.aspectMode = data.aspectMode
        }
        if (data.activeTab === 'tarou' || data.activeTab === 'accelerator') {
          this.activeTab = data.activeTab
        }
        if (typeof data.rightCollapsed === 'boolean') {
          this.rightCollapsed = data.rightCollapsed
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
        aspectMode: this.aspectMode,
        activeTab: this.activeTab,
        rightCollapsed: this.rightCollapsed,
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

  getSidePanelInfo(): { mounted: boolean; url: string | null } {
    const wc = this.tarouSidePanelView?.webContents
    const mounted = Boolean(wc && !wc.isDestroyed() && this.tarouSidePanelUrl)
    return {
      mounted,
      url: mounted ? this.tarouSidePanelUrl : null,
    }
  }

  playAudioInSidePanel(audioUrl: string): void {
    const wc = this.tarouSidePanelView?.webContents
    if (!wc || wc.isDestroyed()) return
    void wc
      .executeJavaScript(`new Audio(${JSON.stringify(audioUrl)}).play().catch(() => {})`)
      .catch(() => {})
  }

  getLayoutState(): LayoutState {
    return {
      rightWidth: this.rightWidth,
      aspectMode: this.aspectMode,
      activeTab: this.activeTab,
      rightCollapsed: this.rightCollapsed,
      isMuted: this.isMuted,
      isDevToolsOpen: this.isDevToolsOpen,
      currentUrl: this.currentUrl,
    }
  }

  private emitLayoutState(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return
    this.mainWindow.webContents.send(IPC_CHANNELS.GAME_STATE_CHANGED, this.getLayoutState())
  }

  createWindows(): { mainWindow: BrowserWindow; gameView: WebContentsView } {
    const mainWindow = new BrowserWindow({
      width: 1480,
      height: 920,
      minWidth: 960,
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

    mainWindow.on('resize', () => this.updateViewBounds())
    mainWindow.on('maximize', () => this.updateViewBounds())
    mainWindow.on('unmaximize', () => this.updateViewBounds())

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void mainWindow.loadURL(rendererUrl)
    } else {
      void mainWindow.loadFile(path.join(this.rendererDir, 'index.html'))
    }

    const gameView = this.mountGameView(DEFAULT_GAME_URL)
    return { mainWindow, gameView }
  }

  mountTarouSidePanel(sidePanelUrl: string | null, gameSession: Session): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return

    if (!sidePanelUrl) {
      this.unmountTarouSidePanel()
      return
    }

    if (this.tarouSidePanelView) {
      const wc = this.tarouSidePanelView.webContents
      if (!wc.isDestroyed()) {
        this.tarouSidePanelUrl = sidePanelUrl
        void wc.loadURL(sidePanelUrl)
        this.updateViewBounds()
        return
      }
      this.unmountTarouSidePanel()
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

  unmountTarouSidePanel(): void {
    if (!this.tarouSidePanelView) return
    const view = this.tarouSidePanelView
    this.tarouSidePanelView = null
    this.tarouSidePanelUrl = null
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
    if (changed) {
      this.savePersistedLayout()
      this.updateViewBounds()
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
    this.mainWindow.contentView.addChildView(gameView)
    this.gameView = gameView

    const wc = gameView.webContents
    wc.setAudioMuted(this.isMuted)
    this.configureWindowOpenHandler(wc)

    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url
      this.emitLayoutState()
    })
    wc.on('did-navigate-in-page', (_e, url) => {
      this.currentUrl = url
      this.emitLayoutState()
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
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      const template: MenuItemConstructorOptions[] = []

      const matchingTarouItems = this.tarouContextMenuItems.filter((item) => {
        if (item.contexts.includes('image') && !item.contexts.includes('all')) {
          return params.mediaType === 'image' && Boolean(params.srcURL)
        }
        return true
      })

      if (matchingTarouItems.length > 0) {
        for (const item of matchingTarouItems) {
          template.push({
            label: `Tarou: ${item.title}`,
            click: () => {
              this.onContextMenuAction?.(item.id, {
                srcUrl: params.srcURL || undefined,
                pageUrl: params.pageURL || wc.getURL(),
              })
            },
          })
        }
        template.push({ type: 'separator' })
      }

      template.push(
        { label: '后退', enabled: wc.navigationHistory.canGoBack(), click: () => this.goBack() },
        { label: '刷新游戏页', click: () => this.reload() },
        { type: 'separator' },
        { role: 'copy', label: '复制', enabled: Boolean(params.selectionText) },
        { role: 'paste', label: '粘贴', enabled: params.isEditable },
        { type: 'separator' },
        { label: '检查元素 (DevTools)', click: () => wc.inspectElement(params.x, params.y) },
      )

      Menu.buildFromTemplate(template).popup({ window: this.mainWindow })
    })

    wc.on('destroyed', () => {
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      if (this.gameView === gameView) {
        try {
          this.mainWindow.contentView.removeChildView(gameView)
        } catch {
          // Ignore if already removed
        }
        this.gameView = null
        this.isDevToolsOpen = false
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
    const [cw] = this.mainWindow.getContentSize()
    const maxAllowed = Math.max(
      MIN_RIGHT_WIDTH,
      Math.min(MAX_RIGHT_WIDTH, cw - LEFT_SIDEBAR_WIDTH - SPLITTER_WIDTH - MIN_CENTER_WIDTH),
    )
    this.rightWidth = Math.round(Math.min(maxAllowed, Math.max(MIN_RIGHT_WIDTH, width)))
    this.savePersistedLayout()
    this.updateViewBounds()
    return this.getLayoutState()
  }

  setDragging(dragging: boolean): void {
    this.isDragging = dragging
    if (this.gameView && this.getAliveGameWebContents()) {
      this.gameView.setVisible(!dragging)
    }
    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      this.tarouSidePanelView.setVisible(
        !dragging && !this.rightCollapsed && this.activeTab === 'tarou' && Boolean(this.tarouSidePanelUrl),
      )
    }
    if (!dragging) {
      this.updateViewBounds()
    }
  }

  setAspectMode(mode: AspectMode): LayoutState {
    this.aspectMode = mode
    this.savePersistedLayout()
    this.updateViewBounds()
    return this.getLayoutState()
  }

  setActiveTab(tab: ActiveRightTab): LayoutState {
    this.activeTab = tab
    if (this.rightCollapsed) {
      this.rightCollapsed = false
    }
    this.savePersistedLayout()
    this.updateViewBounds()
    return this.getLayoutState()
  }

  toggleRightCollapse(): LayoutState {
    this.rightCollapsed = !this.rightCollapsed
    this.savePersistedLayout()
    this.updateViewBounds()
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
    return this.getLayoutState()
  }

  updateViewBounds(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || this.isDragging) {
      return
    }
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    const rightAllocation = this.rightCollapsed ? 0 : this.rightWidth + SPLITTER_WIDTH
    const availableCenterWidth = Math.max(
      MIN_CENTER_WIDTH,
      contentWidth - LEFT_SIDEBAR_WIDTH - rightAllocation,
    )
    const centerX = LEFT_SIDEBAR_WIDTH

    if (this.gameView && this.getAliveGameWebContents()) {
      if (this.aspectMode === 'mobile') {
        const targetWidth = Math.min(
          availableCenterWidth,
          Math.max(360, Math.round((contentHeight * 9) / 16)),
        )
        const offsetX = centerX + Math.floor((availableCenterWidth - targetWidth) / 2)
        this.gameView.setBounds({
          x: offsetX,
          y: 0,
          width: targetWidth,
          height: contentHeight,
        })
      } else {
        this.gameView.setBounds({
          x: centerX,
          y: 0,
          width: availableCenterWidth,
          height: contentHeight,
        })
      }
    }

    if (this.tarouSidePanelView && !this.tarouSidePanelView.webContents.isDestroyed()) {
      const shouldShowSidePanel =
        !this.rightCollapsed && this.activeTab === 'tarou' && Boolean(this.tarouSidePanelUrl)
      if (shouldShowSidePanel) {
        this.tarouSidePanelView.setVisible(true)
        this.tarouSidePanelView.setBounds({
          x: Math.max(0, contentWidth - this.rightWidth),
          y: RIGHT_HEADER_HEIGHT,
          width: this.rightWidth,
          height: Math.max(0, contentHeight - RIGHT_HEADER_HEIGHT),
        })
      } else {
        this.tarouSidePanelView.setVisible(false)
      }
    }
  }
}
