import fs from 'node:fs'
import path from 'node:path'
import { BrowserWindow, WebContentsView, type WebContents } from 'electron'
import type { AspectMode, LayoutState } from '@shared/types'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { GAME_PARTITION } from './gameSession'
import { isAllowedPopupUrl } from './gbfDomains'

const LEFT_SIDEBAR_WIDTH = 56
const SPLITTER_WIDTH = 6
const MIN_RIGHT_WIDTH = 280
const MAX_RIGHT_WIDTH = 680
const MIN_CENTER_WIDTH = 320
const DEFAULT_GAME_URL = 'https://game.granbluefantasy.jp/'

interface PersistedLayout {
  rightWidth: number
  aspectMode: AspectMode
}

export class WindowManager {
  private mainWindow: BrowserWindow | null = null
  private gameView: WebContentsView | null = null
  private readonly layoutPath: string
  private readonly preloadDir: string
  private readonly rendererDir: string

  private rightWidth = 380
  private aspectMode: AspectMode = 'fill'
  private isDragging = false
  private isMuted = false
  private isDevToolsOpen = false
  private currentUrl = DEFAULT_GAME_URL
  private onGameWebContentsCreated?: (wc: WebContents) => void

  constructor(options: { userDataDir: string; preloadDir: string; rendererDir: string }) {
    this.layoutPath = path.join(options.userDataDir, 'layout.json')
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.loadPersistedLayout()
  }

  setOnGameWebContentsCreated(cb: (wc: WebContents) => void): void {
    this.onGameWebContentsCreated = cb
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

  private getAliveGameWebContents(): WebContents | null {
    const wc = this.gameView?.webContents
    if (!wc || wc.isDestroyed()) {
      return null
    }
    return wc
  }

  getLayoutState(): LayoutState {
    return {
      rightWidth: this.rightWidth,
      aspectMode: this.aspectMode,
      isMuted: this.isMuted,
      isDevToolsOpen: this.isDevToolsOpen,
      currentUrl: this.currentUrl,
    }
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

    mainWindow.on('resize', () => this.updateGameViewBounds())
    mainWindow.on('maximize', () => this.updateGameViewBounds())
    mainWindow.on('unmaximize', () => this.updateGameViewBounds())

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void mainWindow.loadURL(rendererUrl)
    } else {
      void mainWindow.loadFile(path.join(this.rendererDir, 'index.html'))
    }

    const gameView = this.mountGameView(DEFAULT_GAME_URL)
    return { mainWindow, gameView }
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

    const emitGameState = () => {
      if (!this.mainWindow || this.mainWindow.isDestroyed()) return
      this.mainWindow.webContents.send(IPC_CHANNELS.GAME_STATE_CHANGED, this.getLayoutState())
    }

    wc.on('did-navigate', (_e, url) => {
      this.currentUrl = url
      emitGameState()
    })
    wc.on('did-navigate-in-page', (_e, url) => {
      this.currentUrl = url
      emitGameState()
    })
    wc.on('devtools-opened', () => {
      this.isDevToolsOpen = true
      emitGameState()
    })
    wc.on('devtools-closed', () => {
      this.isDevToolsOpen = false
      emitGameState()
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
        emitGameState()
        setImmediate(() => {
          this.ensureGameView(this.currentUrl || DEFAULT_GAME_URL)
        })
      }
    })

    this.updateGameViewBounds()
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
    this.updateGameViewBounds()
    return this.getLayoutState()
  }

  setDragging(dragging: boolean): void {
    this.isDragging = dragging
    if (this.gameView && this.getAliveGameWebContents()) {
      this.gameView.setVisible(!dragging)
    }
    if (!dragging) {
      this.updateGameViewBounds()
    }
  }

  setAspectMode(mode: AspectMode): LayoutState {
    this.aspectMode = mode
    this.savePersistedLayout()
    this.updateGameViewBounds()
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

  updateGameViewBounds(): void {
    if (!this.mainWindow || this.mainWindow.isDestroyed() || !this.gameView || this.isDragging) {
      return
    }
    if (!this.getAliveGameWebContents()) {
      return
    }
    const [contentWidth, contentHeight] = this.mainWindow.getContentSize()
    const availableCenterWidth = Math.max(
      MIN_CENTER_WIDTH,
      contentWidth - LEFT_SIDEBAR_WIDTH - SPLITTER_WIDTH - this.rightWidth,
    )
    const centerX = LEFT_SIDEBAR_WIDTH

    if (this.aspectMode === 'mobile') {
      const targetWidth = Math.min(availableCenterWidth, Math.max(360, Math.round((contentHeight * 9) / 16)))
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
}
