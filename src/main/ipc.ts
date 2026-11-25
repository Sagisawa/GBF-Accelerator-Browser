import { dialog, ipcMain, shell } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AspectMode, EngineControlRequest, EngineControlResponse } from '@shared/types'
import { normalizeCacheDir } from './cacheDiscovery'
import type { EngineManager } from './engineManager'
import type { GameSessionController } from './gameSession'
import type { PacketRecorder } from './packetRecorder'
import type { WindowManager } from './windowManager'

export class IpcBridge {
  private readonly engineManager: EngineManager
  private readonly sessionCtrl: GameSessionController
  private readonly windowManager: WindowManager
  private readonly recorder: PacketRecorder
  private sseAbort: AbortController | null = null
  private disposed = false

  constructor(deps: {
    engineManager: EngineManager
    sessionCtrl: GameSessionController
    windowManager: WindowManager
    recorder: PacketRecorder
  }) {
    this.engineManager = deps.engineManager
    this.sessionCtrl = deps.sessionCtrl
    this.windowManager = deps.windowManager
    this.recorder = deps.recorder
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
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_ASPECT_MODE, (_e, mode: AspectMode) =>
      this.windowManager.setAspectMode(mode),
    )
    ipcMain.on(IPC_CHANNELS.NAV_GO, (_e, url: string) => this.windowManager.navigate(url))
    ipcMain.on(IPC_CHANNELS.NAV_BACK, () => this.windowManager.goBack())
    ipcMain.on(IPC_CHANNELS.NAV_RELOAD, () => this.windowManager.reload())
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_MUTE, () => this.windowManager.toggleMute())
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, () => this.windowManager.toggleDevTools())

    // Recorder
    ipcMain.handle(IPC_CHANNELS.RECORDER_GET_STATUS, () => this.recorder.getStatus())
    ipcMain.handle(IPC_CHANNELS.RECORDER_START, () => this.recorder.start())
    ipcMain.handle(IPC_CHANNELS.RECORDER_STOP, () => this.recorder.stop())
    ipcMain.handle(IPC_CHANNELS.RECORDER_CLEAR, () => this.recorder.clear())
    ipcMain.handle(IPC_CHANNELS.RECORDER_OPEN_DIR, async () => {
      const target = this.recorder.getStatus().sessionDir ?? this.recorder.getCaptureRootDir()
      return shell.openPath(target)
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
