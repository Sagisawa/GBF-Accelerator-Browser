import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  redactDiagnosticsText,
  type DiagnosticsEntry,
  type DiagnosticsEntryInput,
  type DiagnosticsEnvironment,
  type DiagnosticsSaveResult,
  type DiagnosticsSnapshot,
} from '@shared/diagnostics'

const MAX_ENTRIES = 2000
const MARKER_FILE = 'diagnostics-enabled.marker'

export interface DiagnosticsSink {
  (input: DiagnosticsEntryInput): void
  isEnabled(): boolean
}

export interface DiagnosticsControllerOptions {
  preloadDir: string
  rendererDir: string
  getEnvironment: () => DiagnosticsEnvironment
  openGameDevTools: () => boolean
}

export function isDiagnosticsEnabled(): boolean {
  if (process.env.GBF_DIAGNOSTICS === '1') return true
  try {
    return fs.existsSync(path.join(process.resourcesPath, MARKER_FILE))
  } catch {
    return false
  }
}

function emptyEnvironment(): DiagnosticsEnvironment {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? 'unknown',
    isPackaged: app.isPackaged,
    debugMarker: isDiagnosticsEnabled(),
    userDataPath: null,
    gameEntry: null,
    profileId: null,
    engineMode: null,
    engineError: null,
    proxyPort: null,
    controlPort: null,
    caFingerprint256: null,
    managedProxyMode: null,
    upstreamProxy: null,
    followSystemProxy: null,
  }
}

export class DiagnosticsController {
  private readonly forcedEnabled: boolean
  private settingEnabled = false
  private enabled: boolean
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly getEnvironment: () => DiagnosticsEnvironment
  private readonly openGameDevTools: () => boolean
  private readonly startedAt = new Date().toISOString()
  private entries: DiagnosticsEntry[] = []
  private seq = 0
  private window: BrowserWindow | null = null
  private ready = false
  private handlersRegistered = false
  private disposed = false

  constructor(options: DiagnosticsControllerOptions) {
    this.forcedEnabled = isDiagnosticsEnabled()
    this.enabled = this.forcedEnabled
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.getEnvironment = options.getEnvironment
    this.openGameDevTools = options.openGameDevTools
  }

  isEnabled(): boolean {
    return this.enabled
  }

  setSettingEnabled(enabled: boolean): void {
    this.settingEnabled = Boolean(enabled)
    this.applyEnabled(false)
  }

  setEnabled(enabled: boolean): void {
    this.settingEnabled = Boolean(enabled)
    this.applyEnabled(true)
  }

  private applyEnabled(activateNow: boolean): void {
    const next = this.forcedEnabled || this.settingEnabled
    if (next === this.enabled) return
    this.enabled = next
    if (!next) {
      if (this.window && !this.window.isDestroyed()) this.window.destroy()
      this.window = null
      this.ready = false
      this.entries = []
      return
    }
    if (activateNow && !this.disposed) {
      this.registerHandlers()
      this.createWindow()
      this.record({
        category: 'app',
        event: 'diagnostics-started',
        message: 'Debug diagnostics enabled; logs are redacted by default.',
      })
    }
  }

  getSink(): DiagnosticsSink {
    const sink = ((input: DiagnosticsEntryInput) => this.record(input)) as DiagnosticsSink
    sink.isEnabled = () => this.isEnabled()
    return sink
  }

  start(): void {
    if (!this.enabled || this.disposed) return
    this.registerHandlers()
    this.createWindow()
    this.record({
      category: 'app',
      event: 'diagnostics-started',
      message: 'Debug diagnostics enabled; logs are redacted by default.',
    })
  }

  record(input: DiagnosticsEntryInput): void {
    if (!this.enabled || this.disposed) return
    this.seq += 1
    const entry: DiagnosticsEntry = {
      seq: this.seq,
      t: new Date().toISOString(),
      category: input.category,
      event: input.event,
      ...(input.message ? { message: redactDiagnosticsText(input.message) } : {}),
      ...(input.data ? { data: input.data } : {}),
    }
    this.entries.push(entry)
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES)
    }
    this.sendEntry(entry)
  }

  getSnapshot(): DiagnosticsSnapshot {
    return {
      enabled: this.enabled,
      startedAt: this.startedAt,
      entries: [...this.entries],
      environment: this.safeEnvironment(),
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy()
    }
    this.window = null
    this.ready = false
    this.entries = []
  }

  private safeEnvironment(): DiagnosticsEnvironment {
    try {
      return { ...emptyEnvironment(), ...this.getEnvironment() }
    } catch {
      return emptyEnvironment()
    }
  }

  private buildReport(): string {
    const snapshot = this.getSnapshot()
    return `${JSON.stringify(snapshot, null, 2)}\n`
  }

  private isDiagnosticsSender(event: IpcMainInvokeEvent): boolean {
    return Boolean(
      this.window &&
        !this.window.isDestroyed() &&
        !this.window.webContents.isDestroyed() &&
        event.sender === this.window.webContents,
    )
  }

  private registerHandlers(): void {
    if (this.handlersRegistered) return
    this.handlersRegistered = true

    ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT, (event) =>
      this.isDiagnosticsSender(event) ? this.getSnapshot() : null,
    )

    ipcMain.handle(
      IPC_CHANNELS.DIAGNOSTICS_SAVE_REPORT,
      async (event): Promise<DiagnosticsSaveResult> => {
        if (!this.isDiagnosticsSender(event) || !this.window) {
          return { ok: false, error: 'Unauthorized sender' }
        }
        try {
          const defaultPath = path.join(
            app.getPath('downloads'),
            `gbf-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
          )
          const result = await dialog.showSaveDialog(this.window, {
            title: 'Save diagnostics report',
            defaultPath,
            filters: [{ name: 'JSON', extensions: ['json'] }],
          })
          if (result.canceled || !result.filePath) {
            return { ok: false, error: 'Cancelled' }
          }
          fs.writeFileSync(result.filePath, this.buildReport(), 'utf8')
          this.record({
            category: 'app',
            event: 'diagnostics-report-saved',
            data: { path: result.filePath },
          })
          return { ok: true, path: result.filePath }
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : String(err) }
        }
      },
    )

    ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_COPY_REPORT, (event) => {
      if (!this.isDiagnosticsSender(event)) return false
      try {
        clipboard.writeText(this.buildReport())
        this.record({ category: 'app', event: 'diagnostics-report-copied' })
        return true
      } catch {
        return false
      }
    })

    ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_OPEN_GAME_DEVTOOLS, (event) => {
      if (!this.isDiagnosticsSender(event)) return false
      const opened = this.openGameDevTools()
      this.record({ category: 'app', event: 'game-devtools-requested', data: { opened } })
      return opened
    })
  }

  private createWindow(): void {
    if (this.window && !this.window.isDestroyed()) {
      this.window.showInactive()
      return
    }
    const win = new BrowserWindow({
      width: 1040,
      height: 720,
      minWidth: 720,
      minHeight: 480,
      title: 'GBF ACC · DEBUG DIAGNOSTICS',
      autoHideMenuBar: true,
      backgroundColor: '#0b1220',
      webPreferences: {
        preload: path.join(this.preloadDir, 'diagnosticsPreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    })
    win.setMenuBarVisibility(false)
    win.once('closed', () => {
      this.window = null
      this.ready = false
    })
    win.webContents.once('did-finish-load', () => {
      this.ready = true
      this.record({
        category: 'app',
        event: 'diagnostics-window-ready',
        data: { entries: this.entries.length },
      })
    })

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void win.loadURL(new URL('diagnostics.html', rendererUrl).toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'diagnostics.html'))
    }
    this.window = win
    win.showInactive()
  }

  private sendEntry(entry: DiagnosticsEntry): void {
    if (!this.ready || !this.window || this.window.isDestroyed()) return
    try {
      this.window.webContents.send(IPC_CHANNELS.DIAGNOSTICS_ENTRY, entry)
    } catch {
      // Ignore teardown races
    }
  }
}
