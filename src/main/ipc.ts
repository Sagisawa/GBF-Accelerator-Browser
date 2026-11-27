import fs from 'node:fs'
import { dialog, ipcMain } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { BookmarkConfig, BookmarkItem } from '@shared/bookmarks'
import type {
  ActiveRightTab,
  EngineControlRequest,
  EngineControlResponse,
  TarouViewTarget,
} from '@shared/types'
import type { GestureConfig } from '@shared/gestures'
import { normalizeCacheDir } from './cacheDiscovery'
import type { BookmarkManager } from './bookmarkManager'
import type { EngineManager } from './engineManager'
import type { ExtensionHostBridge } from './extensionHostBridge'
import type { GameSessionController } from './gameSession'
import type { GestureManager, GesturePointerPhase } from './gestureManager'
import type { TarouExtensionHost } from './tarouExtensionHost'
import type { WindowManager } from './windowManager'

export class IpcBridge {
  private readonly engineManager: EngineManager
  private readonly sessionCtrl: GameSessionController
  private readonly windowManager: WindowManager
  private readonly tarouHost: TarouExtensionHost
  private readonly extensionBridge: ExtensionHostBridge
  private readonly gestureManager: GestureManager
  private readonly bookmarkManager: BookmarkManager
  private sseAbort: AbortController | null = null
  private disposed = false

  constructor(deps: {
    engineManager: EngineManager
    sessionCtrl: GameSessionController
    windowManager: WindowManager
    tarouHost: TarouExtensionHost
    extensionBridge: ExtensionHostBridge
    gestureManager: GestureManager
    bookmarkManager: BookmarkManager
  }) {
    this.engineManager = deps.engineManager
    this.sessionCtrl = deps.sessionCtrl
    this.windowManager = deps.windowManager
    this.tarouHost = deps.tarouHost
    this.extensionBridge = deps.extensionBridge
    this.gestureManager = deps.gestureManager
    this.bookmarkManager = deps.bookmarkManager
  }

  registerHandlers(): void {
    ipcMain.handle(IPC_CHANNELS.ENGINE_GET_INFO, () => this.engineManager.getInfo())

    ipcMain.handle(
      IPC_CHANNELS.ENGINE_CONTROL_REQUEST,
      async (_event, req: EngineControlRequest): Promise<EngineControlResponse> => {
        const info = this.engineManager.getInfo()
        if (info.mode === 'unavailable') {
          return { ok: false, status: 503, data: null, error: info.error ?? 'Engine unavailable' }
        }
        const safePath = req.path.startsWith('/') ? req.path : `/${req.path}`
        const url = `http://127.0.0.1:${info.controlPort}${safePath}`
        try {
          const resp = await fetch(url, {
            method: req.method,
            headers: req.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
            body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
            signal: AbortSignal.timeout(8000),
          })
          const text = await resp.text()
          let parsed: unknown = null
          try {
            parsed = text ? JSON.parse(text) : null
          } catch {
            parsed = text
          }
          if (safePath === '/api/health/repair' && resp.ok) {
            await this.sessionCtrl.refreshPinnedCa(info.proxyPort, info.controlPort).catch(() => {})
          }
          return { ok: resp.ok, status: resp.status, data: parsed }
        } catch (err) {
          return {
            ok: false,
            status: 502,
            data: null,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    )

    ipcMain.handle(IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR, async () => {
      const win = this.windowManager.getMainWindow()
      const result = win
        ? await dialog.showOpenDialog(win, {
            title: '选择 GBF 静态资源缓存目录',
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            title: '选择 GBF 静态资源缓存目录',
            properties: ['openDirectory', 'createDirectory'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, path: null }
      }
      return { canceled: false, path: normalizeCacheDir(result.filePaths[0]) }
    })

    // Navigation & Layout
    ipcMain.handle(IPC_CHANNELS.LAYOUT_GET_STATE, () => this.windowManager.getLayoutState())
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH, (_e, width: number) =>
      this.windowManager.setRightWidth(width),
    )
    ipcMain.on(IPC_CHANNELS.LAYOUT_SET_DRAGGING, (_e, dragging: boolean) =>
      this.windowManager.setDragging(Boolean(dragging)),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, (_e, tab: ActiveRightTab) =>
      this.windowManager.setActiveTab(tab),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE, () =>
      this.windowManager.toggleRightCollapse(),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR, () =>
      this.windowManager.toggleMobageBar(),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU, () =>
      this.windowManager.toggleGbfSubmenu(),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, (_e, open: boolean) =>
      this.windowManager.setTarouManageOpen(open),
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, (_e, enabled: boolean) =>
      this.windowManager.setSkipRaidAnimCss(Boolean(enabled)),
    )
    ipcMain.on(IPC_CHANNELS.GAME_METRICS_CHANGED, (event, rawMetrics: unknown) => {
      if (event.sender === this.windowManager.getAliveGameWebContents()) {
        this.windowManager.updateGameMetrics(rawMetrics)
      }
    })
    ipcMain.on(IPC_CHANNELS.NAV_GO, (_e, url: string) => this.windowManager.navigate(url))
    ipcMain.on(IPC_CHANNELS.NAV_BACK, () => this.windowManager.goBack())
    ipcMain.on(IPC_CHANNELS.NAV_RELOAD, () => this.windowManager.reload())
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_MUTE, () => this.windowManager.toggleMute())
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, () => this.windowManager.toggleDevTools())
    ipcMain.handle(IPC_CHANNELS.NAV_COPY_CURRENT_URL, () => this.windowManager.copyCurrentUrl())

    // Tarou Extension Compatibility Host
    ipcMain.handle(IPC_CHANNELS.TAROU_GET_STATUS, () => this.tarouHost.getStatus())

    ipcMain.handle(IPC_CHANNELS.TAROU_SELECT_DIR, async () => {
      const win = this.windowManager.getMainWindow()
      const dialogOpts: Electron.OpenDialogOptions = {
        title: '选择 Tarou 扩展解包目录（包含 manifest.json）',
        properties: ['openDirectory'],
      }
      const result = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts)

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, status: this.tarouHost.getStatus() }
      }
      const gameTabId = this.windowManager.getGameTabInfo().id
      const status = await this.tarouHost.setSourceDir(result.filePaths[0], gameTabId)
      this.windowManager.mountTarouSidePanel(status.sidePanelUrl, this.sessionCtrl.getSession())
      return { canceled: false, status }
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_SET_ENABLED, async (_e, enabled: boolean) => {
      const gameTabId = this.windowManager.getGameTabInfo().id
      const status = await this.tarouHost.setEnabled(enabled, gameTabId)
      this.windowManager.mountTarouSidePanel(status.sidePanelUrl, this.sessionCtrl.getSession())
      return status
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_RELOAD, async () => {
      const gameTabId = this.windowManager.getGameTabInfo().id
      const status = await this.tarouHost.reload(gameTabId)
      this.windowManager.mountTarouSidePanel(status.sidePanelUrl, this.sessionCtrl.getSession())
      return status
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_OPEN_VIEW, (_e, target: TarouViewTarget) => {
      const status = this.tarouHost.getStatus()
      if (!status.loaded) return
      const gameTabId = this.windowManager.getGameTabInfo().id
      const pathMap: Record<TarouViewTarget, string> = {
        WindowPanel: `src/views/popup/main.html?WindowPanel${gameTabId}`,
        ArtifactBox: 'src/views/popup/main.html?ArtifactBox',
        BuildCompare: 'src/views/popup/main.html?BuildCompare',
        options: 'src/views/options/main.html',
        panel: 'src/views/panel/main.html',
      }
      this.extensionBridge.openExtensionPopup(pathMap[target] ?? pathMap.panel)
    })

    // Mouse Gestures
    ipcMain.handle(IPC_CHANNELS.GESTURE_GET_CONFIG, () => this.gestureManager.getConfig())
    ipcMain.handle(IPC_CHANNELS.GESTURE_UPDATE_CONFIG, (_e, patch: Partial<GestureConfig>) =>
      this.gestureManager.updateConfig(patch),
    )
    ipcMain.handle(IPC_CHANNELS.GESTURE_RESET_CONFIG, () => this.gestureManager.resetConfig())
    ipcMain.on(IPC_CHANNELS.GESTURE_POINTER_EVENT, (event, phase: GesturePointerPhase) => {
      if (event.sender !== this.windowManager.getAliveGameWebContents()) return
      if (phase === 'down' || phase === 'move' || phase === 'up' || phase === 'cancel') {
        this.gestureManager.handlePointerEvent(phase)
      }
    })

    // Floating Bookmarks
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_GET_STATE, () => this.bookmarkManager.getState())
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, (_e, patch: Partial<BookmarkConfig>) =>
      this.bookmarkManager.updateConfig(patch),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_SET_LIST, (_e, list: BookmarkItem[]) =>
      this.bookmarkManager.setList(list),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS, () =>
      this.bookmarkManager.resetDefaults(),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_IMPORT_JSON, async () => {
      const win = this.windowManager.getMainWindow()
      const opts: Electron.OpenDialogOptions = {
        title: '导入书签配置文件（兼容 GBF-Bookmark-Config.json）',
        properties: ['openFile'],
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      }
      const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true }
      }
      try {
        const content = fs.readFileSync(result.filePaths[0], 'utf8')
        return { canceled: false, result: this.bookmarkManager.importFromJsonText(content) }
      } catch (err) {
        return {
          canceled: false,
          result: {
            ok: false,
            state: this.bookmarkManager.getState(),
            warnings: [],
            error: err instanceof Error ? err.message : String(err),
          },
        }
      }
    })
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_EXPORT_JSON, async () => {
      const win = this.windowManager.getMainWindow()
      const opts: Electron.SaveDialogOptions = {
        title: '导出书签配置文件',
        defaultPath: 'GBF-Bookmark-Config.json',
        filters: [{ name: 'JSON 配置文件', extensions: ['json'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }
      try {
        const payload = this.bookmarkManager.exportPayload()
        fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8')
        return { canceled: false, filePath: result.filePath }
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX, (_e, index: number) => {
      this.bookmarkManager.activateBookmarkByIndex(index)
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX, (_e, index: number | null) => {
      this.bookmarkManager.setHoveredIndex(index)
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE, (_e, interactive: boolean) => {
      this.bookmarkManager.setOverlayInteractive(Boolean(interactive))
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU, (_e, index: number | null) => {
      this.bookmarkManager.showOverlayContextMenu(index)
    })
    ipcMain.on(IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED, (event, focused: boolean) => {
      if (event.sender !== this.windowManager.getAliveGameWebContents()) return
      this.bookmarkManager.setGameInputFocused(Boolean(focused))
    })
  }

  startSseBridge(): void {
    const info = this.engineManager.getInfo()
    if (info.mode === 'unavailable' || this.disposed) return

    const connect = async () => {
      while (!this.disposed) {
        const controller = new AbortController()
        this.sseAbort = controller
        try {
          const resp = await fetch(`http://127.0.0.1:${info.controlPort}/api/events`, {
            signal: controller.signal,
            headers: { Accept: 'text/event-stream' },
          })
          if (!resp.ok || !resp.body) {
            throw new Error(`SSE HTTP ${resp.status}`)
          }
          const reader = resp.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (!this.disposed) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split(/\r?\n\r?\n/)
            buffer = frames.pop() ?? ''

            for (const frame of frames) {
              this.dispatchSseFrame(frame)
            }
          }
        } catch {
          // Reconnect after brief backoff unless disposed
        }
        if (!this.disposed) {
          await new Promise((r) => setTimeout(r, 2000))
        }
      }
    }

    void connect()
  }

  private dispatchSseFrame(frame: string): void {
    const win = this.windowManager.getMainWindow()
    if (!win || win.isDestroyed()) return

    let eventType = 'message'
    const dataLines: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return
    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData) as unknown
      if (eventType === 'status') {
        win.webContents.send(IPC_CHANNELS.ENGINE_SSE_STATUS, parsed)
      } else if (eventType === 'log') {
        win.webContents.send(IPC_CHANNELS.ENGINE_SSE_LOG, parsed)
      }
    } catch {
      // Ignore malformed SSE JSON payload
    }
  }

  dispose(): void {
    this.disposed = true
    this.sseAbort?.abort()
    this.sseAbort = null
  }
}
