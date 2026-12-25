import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BrowserWindow, clipboard, dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  redactDiagnosticsText,
  type DiagnosticsEntry,
  type DiagnosticsEntryInput,
  type DiagnosticsEnvironment,
  type DiagnosticsProcessMetric,
  type DiagnosticsSaveResult,
  type DiagnosticsSnapshot,
} from '@shared/diagnostics'
import { applyLocalWindowNavigationGuards, resolveLocalRendererUrl } from './localWindowNavigation'
import {
  captureWindowBossKeyVisibility,
  restoreWindowBossKeyVisibility,
} from './lifecycle'
import { applyOpacityToWindow } from './windowOpacityController'
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

const MAX_ENTRIES = 2000
const MAX_DIAGNOSTICS_STRING = 4000
const MAX_DIAGNOSTICS_DEPTH = 4

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Redacts secrets and the OS home directory from one diagnostics string. */
function sanitizeDiagnosticsString(value: string): string {
  let text = redactDiagnosticsText(value, MAX_DIAGNOSTICS_STRING)
  try {
    const home = os.homedir()
    if (home) {
      const flags = process.platform === 'win32' ? 'gi' : 'g'
      text = text.replace(new RegExp(escapeRegExp(home), flags), '<home>')
    }
  } catch {
    // A missing home directory must never break logging.
  }
  return text
}

/** Recursively sanitizes string values inside a diagnostics `data` payload. */
function sanitizeDiagnosticsData(
  value: unknown,
  depth = MAX_DIAGNOSTICS_DEPTH,
): unknown {
  if (typeof value === 'string') return sanitizeDiagnosticsString(value)
  if (!value || typeof value !== 'object') return value
  if (depth <= 0) return '[truncated]'
  if (Array.isArray(value)) return value.map((entry) => sanitizeDiagnosticsData(entry, depth - 1))
  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[sanitizeDiagnosticsString(key)] = sanitizeDiagnosticsData(entry, depth - 1)
  }
  return out
}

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

/**
 * Samples per-process resource usage so a report carries numbers alongside the event timeline.
 * A user reporting "it feels slow" otherwise leaves us guessing between a rendering problem and a
 * resident timer; the wake-up rate settles that without reading the source.
 *
 * Returns an empty list rather than throwing: diagnostics must never break a report, and
 * `getAppMetrics` is unavailable before the app is ready (and in tests).
 */
function collectProcessMetrics(): DiagnosticsProcessMetric[] {
  try {
    const metrics = app.getAppMetrics()
    if (!Array.isArray(metrics)) return []
    return metrics
      .map((metric) => {
        // Only Utility processes carry `name`; GPU and some utilities expose `serviceName`
        // instead, which is not in the typed surface. Without the fallback those rows would be
        // indistinguishable from each other in the report.
        const serviceName = (metric as { serviceName?: unknown }).serviceName
        const label =
          typeof metric.name === 'string' && metric.name
            ? metric.name
            : typeof serviceName === 'string' && serviceName
              ? serviceName
              : null
        return {
          type: typeof metric.type === 'string' ? metric.type : 'unknown',
          name: label,
          pid: Math.round(metric.pid ?? 0),
          cpuPercent: Math.round((metric.cpu?.percentCPUUsage ?? 0) * 10) / 10,
          // Electron reports the working set in kilobytes.
          memoryMB: Math.round((metric.memory?.workingSetSize ?? 0) / 1024),
          idleWakeupsPerSecond: Math.round(metric.cpu?.idleWakeupsPerSecond ?? 0),
        }
      })
      .sort((a, b) => b.cpuPercent - a.cpuPercent)
  } catch {
    return []
  }
}

function emptyEnvironment(): DiagnosticsEnvironment {
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    electronVersion: process.versions.electron ?? 'unknown',
    chromiumVersion: process.versions.chrome ?? 'unknown',
    isPackaged: app.isPackaged,
    debugMarker: false,
    userDataPath: null,
    gameEntry: null,
    profileId: null,
    engineMode: null,
    engineError: null,
    engineBinary: null,
    proxyPort: null,
    controlPort: null,
    caFingerprint256: null,
    managedProxyMode: null,
    upstreamProxy: null,
    followSystemProxy: null,
    theme: null,
    language: null,
    trackpadSwipeEnabled: null,
    trackpadSwipeBackDirection: null,
    swipeMonitorActive: null,
    systemSwipeBetweenPages: null,
  }
}

export class DiagnosticsController {
  private settingEnabled = false
  private enabled = false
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
  private windowOpacity = 1
  private alwaysOnTop = false
  private bossKeyHidden = false
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false

  constructor(options: DiagnosticsControllerOptions) {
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
    const next = this.settingEnabled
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
      uptimeMs: Math.round(process.uptime() * 1000),
      category: input.category,
      event: input.event,
      ...(input.message ? { message: sanitizeDiagnosticsString(input.message) } : {}),
      ...(input.data
        ? { data: sanitizeDiagnosticsData(input.data) as Record<string, unknown> }
        : {}),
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
      uptimeMs: Math.round(process.uptime() * 1000),
      entries: [...this.entries],
      environment: this.safeEnvironment(),
      processMetrics: collectProcessMetrics(),
    }
  }

  syncOpacity(opacity: number): void {
    this.windowOpacity = opacity
    applyOpacityToWindow(this.window, opacity)
  }

  syncAlwaysOnTop(alwaysOnTop: boolean): void {
    this.alwaysOnTop = Boolean(alwaysOnTop)
    if (
      this.window &&
      !this.window.isDestroyed() &&
      typeof this.window.setAlwaysOnTop === 'function'
    ) {
      this.window.setAlwaysOnTop(this.alwaysOnTop, 'floating')
    }
  }

  hideForBossKey(): void {
    this.bossKeyHidden = true
    const win = this.window
    if (
      !win ||
      win.isDestroyed() ||
      typeof win.isVisible !== 'function' ||
      typeof win.isMinimized !== 'function'
    ) {
      this.wasVisibleBeforeBossKey = false
      this.wasMinimizedBeforeBossKey = false
      return
    }
    const { wasVisible, wasMinimized } = captureWindowBossKeyVisibility(win)
    this.wasVisibleBeforeBossKey = wasVisible
    this.wasMinimizedBeforeBossKey = wasMinimized
    if (wasVisible && typeof win.hide === 'function') {
      win.hide()
    }
  }

  restoreFromBossKey(alwaysOnTop?: boolean): void {
    this.bossKeyHidden = false
    const wasVisible = this.wasVisibleBeforeBossKey
    const wasMinimized = this.wasMinimizedBeforeBossKey
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    const pinOnTop = typeof alwaysOnTop === 'boolean' ? alwaysOnTop : this.alwaysOnTop
    if (!this.window || this.window.isDestroyed()) return
    restoreWindowBossKeyVisibility(this.window, {
      wasVisible,
      wasMinimized,
      onAfterShow: () => {
        if (
          pinOnTop &&
          this.window &&
          !this.window.isDestroyed() &&
          typeof this.window.setAlwaysOnTop === 'function'
        ) {
          this.window.setAlwaysOnTop(true, 'floating')
        }
      },
    })
  }

  toManagedOverlayEntry(id = 'diagnostics'): ManagedOverlayEntry {
    return {
      id,
      policy: 'lazy',
      syncOpacity: (opacity) => this.syncOpacity(opacity),
      syncAlwaysOnTop: (alwaysOnTop) => this.syncAlwaysOnTop(alwaysOnTop),
      hideForBossKey: () => this.hideForBossKey(),
      restoreFromBossKey: (alwaysOnTop) => this.restoreFromBossKey(alwaysOnTop),
      dispose: () => this.dispose(),
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy()
    }
    this.window = null
    this.ready = false
    this.entries = []
  }

  private safeEnvironment(): DiagnosticsEnvironment {
    try {
      const merged: DiagnosticsEnvironment = { ...emptyEnvironment(), ...this.getEnvironment() }
      const record = merged as unknown as Record<string, unknown>
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === 'string') {
          record[key] = sanitizeDiagnosticsString(value)
        }
      }
      return merged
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
      if (this.bossKeyHidden) {
        this.wasVisibleBeforeBossKey = true
        this.wasMinimizedBeforeBossKey = false
        return
      }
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

    applyLocalWindowNavigationGuards(
      win.webContents,
      resolveLocalRendererUrl(this.rendererDir, 'diagnostics.html'),
    )
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void win.loadURL(new URL('diagnostics.html', rendererUrl).toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'diagnostics.html'))
    }
    if (this.alwaysOnTop && typeof win.setAlwaysOnTop === 'function') {
      win.setAlwaysOnTop(true, 'floating')
    }
    if (this.windowOpacity < 1) {
      applyOpacityToWindow(win, this.windowOpacity)
    }
    this.window = win
    if (this.bossKeyHidden) {
      this.wasVisibleBeforeBossKey = true
      this.wasMinimizedBeforeBossKey = false
      return
    }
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
