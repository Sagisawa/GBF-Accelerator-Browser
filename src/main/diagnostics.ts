import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import {
  app,
  BaseWindow,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'
import { normalizeAppLanguage, translate } from '@shared/i18n'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { AppLanguage } from '@shared/types'
import { readCachedAppVersion } from './appVersion'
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
import type { ManagedOverlayEntry } from './window/overlayLifecyclePool'

const MAX_ENTRIES = 2000
const MAX_FREEZE_EVENTS = 50
const MAX_PASSIVE_CRASH_EVENTS = 25
const MAX_DIAGNOSTICS_STRING = 4000
const MAX_DIAGNOSTICS_DEPTH = 4
const DEFAULT_EVENT_LOOP_MONITOR_INTERVAL_MS = 250
const DEFAULT_EVENT_LOOP_LAG_THRESHOLD_MS = 300
const DEFAULT_FREEZE_SNAPSHOT_LAG_THRESHOLD_MS = 500
const DEFAULT_FREEZE_SNAPSHOT_COOLDOWN_MS = 3_000
const MAX_FREEZE_SNAPSHOT_PROCESSES = 8
const SUSPECTED_SYSTEM_SUSPEND_MS = 60_000
const DEFAULT_WINDOW_FLUSH_INTERVAL_MS = 40
const MIN_REPORTED_STALL_MS = 200
const MAX_REPORTED_STALL_MS = 3_600_000
const MIN_PROBE_INTERVAL_MS = 50
const MAX_PROBE_INTERVAL_MS = 60_000

/**
 * Freeze, crash, and GPU lifecycle events preserved in a dedicated ring buffer so long
 * sessions with heavy navigation/console traffic never evict root-cause evidence.
 */
export const CRITICAL_FREEZE_EVENTS: ReadonlySet<string> = new Set([
  'main-event-loop-lag',
  'compositor-frame-stall',
  'child-process-gone',
  'render-process-gone',
  'shell-render-process-gone',
  'overlay-render-process-gone',
  'tool-panel-renderer-gone',
  'webcontents-unresponsive',
  'webcontents-responsive',
  'shell-unresponsive',
  'shell-responsive',
  'gpu-info-update',
])

/**
 * Narrow set of rare catastrophic crash / unresponsiveness / engine-loss events captured into
 * a zero-timer, zero-polling passive ring buffer even while debug mode is off.
 */
export const PASSIVE_CRASH_EVENTS: ReadonlySet<string> = new Set([
  'child-process-gone',
  'render-process-gone',
  'shell-render-process-gone',
  'overlay-render-process-gone',
  'tool-panel-renderer-gone',
  'webcontents-unresponsive',
  'engine-bootstrap-failed',
  'engine-crashed',
  'engine-spawn-error',
  'engine-recovery-failed',
  'main-uncaught-exception',
  'main-unhandled-rejection',
])

const FREEZE_SNAPSHOT_TRIGGER_EVENTS: ReadonlySet<string> = new Set([
  'main-event-loop-lag',
  'compositor-frame-stall',
  'child-process-gone',
  'render-process-gone',
  'shell-render-process-gone',
  'overlay-render-process-gone',
  'tool-panel-renderer-gone',
  'webcontents-unresponsive',
  'shell-unresponsive',
])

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
  /**
   * Optional event-driven crash channel for rare catastrophic events (e.g. `render-process-gone`)
   * when full debug diagnostics is disabled, preserving zero-work `isEnabled()` semantics on
   * normal listeners and mock sinks.
   */
  recordPassiveCrash?: (input: DiagnosticsEntryInput) => void
}

export interface DiagnosticsControllerOptions {
  preloadDir: string
  rendererDir: string
  getEnvironment: () => DiagnosticsEnvironment
  openGameDevTools: () => boolean
  /** Optional handler to launch a prefilled GitHub bug report from the diagnostics window. */
  openBugReport?: () => Promise<{ ok: boolean; error?: string }>
  /** Optional PID -> role-tags resolver evaluated on demand when building snapshots. */
  getProcessRoles?: () => ReadonlyMap<number, readonly string[]>
  /** Optional lifecycle hook fired when debug diagnostics toggles on/off. */
  onEnabledChanged?: (enabled: boolean) => void
  /** Optional sampling interval for main-process event loop lag detection (active only when enabled). */
  eventLoopMonitorIntervalMs?: number
  /** Optional lag threshold in ms before emitting `main-event-loop-lag`. */
  eventLoopLagThresholdMs?: number
  /** Optional cooldown in ms between event-triggered process snapshots during freezes. */
  freezeSnapshotCooldownMs?: number
  /** Optional coalescing delay in ms for pushing entries to the live diagnostics window. */
  windowFlushIntervalMs?: number
  /** Optional monotonic clock (ms) for deterministic unit tests; defaults to `performance.now`. */
  now?: () => number
}

/**
 * Samples per-process resource usage so a report carries numbers alongside the event timeline.
 * A user reporting "it feels slow" otherwise leaves us guessing between a rendering problem and a
 * resident timer; the wake-up rate settles that without reading the source.
 *
 * Returns an empty list rather than throwing: diagnostics must never break a report, and
 * `getAppMetrics` is unavailable before the app is ready (and in tests).
 */
function collectProcessMetrics(
  roleMap?: ReadonlyMap<number, readonly string[]> | null,
): DiagnosticsProcessMetric[] {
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
        const pid = Math.round(metric.pid ?? 0)
        const roles = roleMap?.get(pid)
        return {
          type: typeof metric.type === 'string' ? metric.type : 'unknown',
          name: label,
          pid,
          cpuPercent: Math.round((metric.cpu?.percentCPUUsage ?? 0) * 10) / 10,
          // Electron reports the working set in kilobytes.
          memoryMB: Math.round((metric.memory?.workingSetSize ?? 0) / 1024),
          idleWakeupsPerSecond: Math.round(metric.cpu?.idleWakeupsPerSecond ?? 0),
          ...(roles && roles.length > 0 ? { roles: [...roles] } : {}),
        }
      })
      .sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryMB - a.memoryMB)
  } catch {
    return []
  }
}

/**
 * Selects a compact, bounded process slice at the moment a freeze or crash occurs:
 * always retains `Browser` and `GPU` rows (so PID changes / GPU spikes are never dropped)
 * plus the highest CPU/memory processes up to `maxCount`.
 */
export function selectFreezeSnapshotProcesses(
  metrics: readonly DiagnosticsProcessMetric[],
  maxCount = MAX_FREEZE_SNAPSHOT_PROCESSES,
): DiagnosticsProcessMetric[] {
  if (metrics.length <= maxCount) return [...metrics]
  const pinned: DiagnosticsProcessMetric[] = []
  const rest: DiagnosticsProcessMetric[] = []
  for (const item of metrics) {
    if (item.type === 'Browser' || item.type === 'GPU') {
      pinned.push(item)
    } else {
      rest.push(item)
    }
  }
  const combined = [...pinned, ...rest]
  return combined.slice(0, maxCount)
}

function shouldTriggerFreezeProcessSnapshot(
  event: string,
  data?: Record<string, unknown>,
): boolean {
  if (!FREEZE_SNAPSHOT_TRIGGER_EVENTS.has(event)) return false
  if (data && data.processSnapshot !== undefined) return false
  if (event === 'main-event-loop-lag') {
    const lagMs = typeof data?.lagMs === 'number' ? data.lagMs : 0
    return lagMs >= DEFAULT_FREEZE_SNAPSHOT_LAG_THRESHOLD_MS && !data?.suspectedSystemSuspend
  }
  if (event === 'compositor-frame-stall') {
    const stallMs = typeof data?.stallMs === 'number' ? data.stallMs : 0
    return stallMs >= DEFAULT_FREEZE_SNAPSHOT_LAG_THRESHOLD_MS && !data?.suspectedSystemSuspend
  }
  return true
}

function emptyEnvironment(): DiagnosticsEnvironment {
  return {
    appVersion:
      typeof app.getAppPath === 'function'
        ? readCachedAppVersion(app.getAppPath(), app.getVersion())
        : app.getVersion(),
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
    directCompositionDisabled: null,
    angleOpenGLEnabled: null,
    angleOpenGLSetting: null,
    angleCliBackend: null,
    crashReporterEnabled: false,
    crashDumpsPath: null,
    crashDumpCount: null,
    crashReporterError: null,
  }
}

export class DiagnosticsController {
  private settingEnabled = false
  private enabled = false
  private readonly preloadDir: string
  private readonly rendererDir: string
  private readonly getEnvironment: () => DiagnosticsEnvironment
  private readonly openGameDevTools: () => boolean
  private readonly openBugReport?: () => Promise<{ ok: boolean; error?: string }>
  private readonly getProcessRoles?: () => ReadonlyMap<number, readonly string[]>
  private readonly onEnabledChanged?: (enabled: boolean) => void
  private readonly eventLoopMonitorIntervalMs: number
  private readonly eventLoopLagThresholdMs: number
  private readonly freezeSnapshotCooldownMs: number
  private readonly windowFlushIntervalMs: number
  private readonly now: () => number
  private readonly startedAt = new Date().toISOString()
  private entries: DiagnosticsEntry[] = []
  private freezeEvents: DiagnosticsEntry[] = []
  private passiveCrashEvents: DiagnosticsEntry[] = []
  private pendingWindowEntries: DiagnosticsEntry[] = []
  private flushWindowTimer: ReturnType<typeof setTimeout> | null = null
  private eventLoopTimer: ReturnType<typeof setInterval> | null = null
  private lastEventLoopTickAt = 0
  private lastFreezeSnapshotAt = -Infinity
  private stallListener: ((event: IpcMainEvent, payload: unknown) => void) | null = null
  private seq = 0
  private currentLanguage: AppLanguage | null = null
  private window: BrowserWindow | null = null
  private ready = false
  private handlersRegistered = false
  private disposed = false
  private bossKeyHidden = false
  private wasVisibleBeforeBossKey = false
  private wasMinimizedBeforeBossKey = false

  constructor(options: DiagnosticsControllerOptions) {
    this.preloadDir = options.preloadDir
    this.rendererDir = options.rendererDir
    this.getEnvironment = options.getEnvironment
    this.openGameDevTools = options.openGameDevTools
    this.openBugReport = options.openBugReport
    this.getProcessRoles = options.getProcessRoles
    this.onEnabledChanged = options.onEnabledChanged
    this.eventLoopMonitorIntervalMs = Math.max(
      20,
      Math.round(options.eventLoopMonitorIntervalMs ?? DEFAULT_EVENT_LOOP_MONITOR_INTERVAL_MS),
    )
    this.eventLoopLagThresholdMs = Math.max(
      1,
      Math.round(options.eventLoopLagThresholdMs ?? DEFAULT_EVENT_LOOP_LAG_THRESHOLD_MS),
    )
    this.freezeSnapshotCooldownMs = Math.max(
      0,
      Math.round(options.freezeSnapshotCooldownMs ?? DEFAULT_FREEZE_SNAPSHOT_COOLDOWN_MS),
    )
    this.windowFlushIntervalMs = Math.max(
      0,
      Math.round(options.windowFlushIntervalMs ?? DEFAULT_WINDOW_FLUSH_INTERVAL_MS),
    )
    this.now = options.now ?? (() => performance.now())
  }

  isEnabled(): boolean {
    return this.enabled && !this.disposed
  }

  ownsWebContents(wc: WebContents): boolean {
    return Boolean(
      this.window &&
        !this.window.isDestroyed() &&
        !this.window.webContents.isDestroyed() &&
        this.window.webContents === wc,
    )
  }

  setSettingEnabled(enabled: boolean): void {
    this.settingEnabled = Boolean(enabled)
    this.applyEnabled(false)
  }

  setEnabled(enabled: boolean): void {
    this.settingEnabled = Boolean(enabled)
    this.applyEnabled(true)
  }

  private notifyEnabledChanged(enabled: boolean): void {
    if (!this.onEnabledChanged) return
    try {
      this.onEnabledChanged(enabled)
    } catch {
      // Lifecycle observer errors must never break diagnostics toggling.
    }
  }

  private applyEnabled(activateNow: boolean): void {
    const next = this.settingEnabled
    if (next === this.enabled) return
    this.enabled = next
    if (!next) {
      this.stopEventLoopMonitor()
      this.clearPendingWindowFlush()
      if (this.window && !this.window.isDestroyed()) this.window.destroy()
      this.window = null
      this.ready = false
      this.entries = []
      this.freezeEvents = []
      this.lastFreezeSnapshotAt = -Infinity
      this.notifyEnabledChanged(false)
      return
    }
    this.notifyEnabledChanged(true)
    if (!this.disposed) {
      this.startEventLoopMonitor()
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
    sink.recordPassiveCrash = (input: DiagnosticsEntryInput) => this.recordPassiveCrash(input)
    return sink
  }

  start(): void {
    if (!this.enabled || this.disposed) return
    this.startEventLoopMonitor()
    this.registerHandlers()
    this.createWindow()
    this.record({
      category: 'app',
      event: 'diagnostics-started',
      message: 'Debug diagnostics enabled; logs are redacted by default.',
    })
  }

  private collectRoleAnnotatedMetrics(): DiagnosticsProcessMetric[] {
    const roleMap = new Map<number, string[]>()
    if (this.getProcessRoles) {
      try {
        for (const [pid, roles] of this.getProcessRoles().entries()) {
          if (!Number.isFinite(pid) || pid <= 0 || !roles.length) continue
          roleMap.set(pid, [...roles])
        }
      } catch {
        // Ignore role-collection errors so metrics remain available.
      }
    }
    if (this.window && !this.window.isDestroyed() && !this.window.webContents.isDestroyed()) {
      try {
        const diagPid =
          typeof this.window.webContents.getOSProcessId === 'function'
            ? this.window.webContents.getOSProcessId()
            : 0
        if (Number.isFinite(diagPid) && diagPid > 0) {
          const existing = roleMap.get(diagPid) ?? []
          if (!existing.includes('diagnostics')) {
            roleMap.set(diagPid, [...existing, 'diagnostics'])
          }
        }
      } catch {
        // Ignore teardown races
      }
    }
    return collectProcessMetrics(roleMap)
  }

  private appendPassiveCrashEntry(entry: DiagnosticsEntry): void {
    this.passiveCrashEvents.push(entry)
    if (this.passiveCrashEvents.length > MAX_PASSIVE_CRASH_EVENTS) {
      this.passiveCrashEvents = this.passiveCrashEvents.slice(-MAX_PASSIVE_CRASH_EVENTS)
    }
  }

  recordPassiveCrash(input: DiagnosticsEntryInput): void {
    if (this.disposed || !PASSIVE_CRASH_EVENTS.has(input.event)) return
    if (this.enabled) {
      this.record(input)
      return
    }
    this.seq += 1
    const passiveEntry: DiagnosticsEntry = {
      seq: this.seq,
      t: new Date().toISOString(),
      uptimeMs: Math.round(process.uptime() * 1000),
      category: input.category,
      event: input.event,
      ...(input.message ? { message: sanitizeDiagnosticsString(input.message) } : {}),
      ...(input.data ? { data: sanitizeDiagnosticsData(input.data) as Record<string, unknown> } : {}),
    }
    this.appendPassiveCrashEntry(passiveEntry)
  }

  record(input: DiagnosticsEntryInput): void {
    if (this.disposed) return
    if (!this.enabled) {
      this.recordPassiveCrash(input)
      return
    }
    let rawData = input.data
    if (shouldTriggerFreezeProcessSnapshot(input.event, rawData)) {
      const currentNow = this.now()
      if (currentNow - this.lastFreezeSnapshotAt >= this.freezeSnapshotCooldownMs) {
        this.lastFreezeSnapshotAt = currentNow
        const snapshot = selectFreezeSnapshotProcesses(this.collectRoleAnnotatedMetrics())
        if (snapshot.length > 0) {
          rawData = {
            ...(rawData ?? {}),
            processSnapshot: snapshot,
          }
        }
      }
    }

    this.seq += 1
    const entry: DiagnosticsEntry = {
      seq: this.seq,
      t: new Date().toISOString(),
      uptimeMs: Math.round(process.uptime() * 1000),
      category: input.category,
      event: input.event,
      ...(input.message ? { message: sanitizeDiagnosticsString(input.message) } : {}),
      ...(rawData ? { data: sanitizeDiagnosticsData(rawData) as Record<string, unknown> } : {}),
    }
    this.entries.push(entry)
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(-MAX_ENTRIES)
    }
    if (CRITICAL_FREEZE_EVENTS.has(entry.event)) {
      this.freezeEvents.push(entry)
      if (this.freezeEvents.length > MAX_FREEZE_EVENTS) {
        this.freezeEvents = this.freezeEvents.slice(-MAX_FREEZE_EVENTS)
      }
    }
    if (PASSIVE_CRASH_EVENTS.has(entry.event)) {
      this.appendPassiveCrashEntry(entry)
    }
    this.queueEntryForWindow(entry)
  }

  getPassiveCrashCount(): number {
    return this.passiveCrashEvents.length
  }

  getSnapshot(): DiagnosticsSnapshot {
    return {
      enabled: this.enabled,
      startedAt: this.startedAt,
      uptimeMs: Math.round(process.uptime() * 1000),
      entries: [...this.entries],
      freezeEvents: [...this.freezeEvents],
      recentCrashEvents: [...this.passiveCrashEvents],
      environment: this.safeEnvironment(),
      processMetrics: this.collectRoleAnnotatedMetrics(),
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

  restoreFromBossKey(): void {
    this.bossKeyHidden = false
    const wasVisible = this.wasVisibleBeforeBossKey
    const wasMinimized = this.wasMinimizedBeforeBossKey
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    if (!this.window || this.window.isDestroyed()) return
    restoreWindowBossKeyVisibility(this.window, {
      wasVisible,
      wasMinimized,
    })
  }

  private resolveLanguage(): AppLanguage {
    if (this.currentLanguage) return this.currentLanguage
    try {
      return normalizeAppLanguage(this.getEnvironment().language)
    } catch {
      return 'zh'
    }
  }

  private applyWindowLanguage(win: BrowserWindow, language: AppLanguage): void {
    if (win.isDestroyed()) return
    if (typeof win.setTitle === 'function') {
      win.setTitle(translate(language, 'diagnostics.windowTitle'))
    }
    if (!this.ready || win.webContents.isDestroyed()) return
    try {
      win.webContents.send(IPC_CHANNELS.DIAGNOSTICS_LANGUAGE_CHANGED, language)
    } catch {
      // Ignore teardown races
    }
  }

  syncLanguage(language: AppLanguage): void {
    const next = normalizeAppLanguage(language)
    if (this.currentLanguage === next) return
    this.currentLanguage = next
    if (!this.window || this.window.isDestroyed()) return
    this.applyWindowLanguage(this.window, next)
  }

  toManagedOverlayEntry(id = 'diagnostics'): ManagedOverlayEntry {
    return {
      id,
      syncLanguage: (language) => this.syncLanguage(language),
      hideForBossKey: () => this.hideForBossKey(),
      restoreFromBossKey: () => this.restoreFromBossKey(),
      dispose: () => this.dispose(),
    }
  }

  dispose(): void {
    const wasEnabled = this.enabled
    if (this.disposed) return
    this.disposed = true
    this.stopEventLoopMonitor()
    this.clearPendingWindowFlush()
    if (this.stallListener && typeof ipcMain.removeListener === 'function') {
      ipcMain.removeListener(IPC_CHANNELS.DIAGNOSTICS_REPORT_STALL, this.stallListener)
      this.stallListener = null
    }
    this.wasVisibleBeforeBossKey = false
    this.wasMinimizedBeforeBossKey = false
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy()
    }
    this.window = null
    this.ready = false
    this.entries = []
    this.freezeEvents = []
    this.passiveCrashEvents = []
    this.lastFreezeSnapshotAt = -Infinity
    if (wasEnabled) {
      this.notifyEnabledChanged(false)
    }
  }

  private safeEnvironment(): DiagnosticsEnvironment {
    try {
      const merged: DiagnosticsEnvironment = { ...emptyEnvironment(), ...this.getEnvironment() }
      const record = merged as unknown as Record<string, unknown>
      for (const [key, value] of Object.entries(record)) {
        if (typeof value === 'string') {
          record[key] = sanitizeDiagnosticsString(value)
        } else if (value && typeof value === 'object') {
          record[key] = sanitizeDiagnosticsData(value)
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

  /**
   * Opens a native Save dialog and writes the redacted diagnostics snapshot JSON.
   * Works even when full Debug Mode is disabled (includes sanitized environment, process
   * metrics, and passive crash events).
   */
  async saveReportToDialog(parentWin?: BaseWindow | null): Promise<DiagnosticsSaveResult> {
    if (this.disposed) {
      return { ok: false, error: 'Diagnostics unavailable' }
    }
    try {
      const defaultPath = path.join(
        app.getPath('downloads'),
        `gbf-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
      )
      const opts: Electron.SaveDialogOptions = {
        title: translate(this.resolveLanguage(), 'diagnostics.saveDialogTitle'),
        defaultPath,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      }
      const targetWin =
        parentWin && typeof parentWin.isDestroyed === 'function' && !parentWin.isDestroyed()
          ? parentWin
          : null
      const result = targetWin
        ? await dialog.showSaveDialog(targetWin, opts)
        : await dialog.showSaveDialog(opts)
      if (this.disposed) {
        return { ok: false, error: 'Diagnostics unavailable' }
      }
      if (result.canceled || !result.filePath) {
        // Retain `error: 'Cancelled'` alongside `canceled: true` for existing diagnostics callers.
        return { ok: false, canceled: true, error: 'Cancelled' }
      }
      await fs.promises.writeFile(result.filePath, this.buildReport(), 'utf8')
      this.record({
        category: 'app',
        event: 'diagnostics-report-saved',
        data: { path: result.filePath },
      })
      return { ok: true, path: result.filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  private isDiagnosticsSender(event: Pick<IpcMainInvokeEvent | IpcMainEvent, 'sender'>): boolean {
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
        return this.saveReportToDialog(this.window)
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

    ipcMain.handle(IPC_CHANNELS.DIAGNOSTICS_OPEN_BUG_REPORT, async (event) => {
      if (!this.isDiagnosticsSender(event)) {
        return { ok: false, error: 'Unauthorized sender' }
      }
      if (!this.openBugReport) {
        return { ok: false, error: 'Bug report handler unavailable' }
      }
      try {
        const res = await this.openBugReport()
        this.record({
          category: 'app',
          event: 'diagnostics-bug-report-requested',
          data: { ok: res.ok },
        })
        return res
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    })

    if (typeof ipcMain.on === 'function') {
      this.stallListener = (event, rawPayload) => {
        if (!this.isEnabled() || !this.isDiagnosticsSender(event)) return
        if (!rawPayload || typeof rawPayload !== 'object') return
        const payload = rawPayload as { stallMs?: unknown; probeIntervalMs?: unknown }
        if (
          typeof payload.stallMs !== 'number' ||
          !Number.isFinite(payload.stallMs) ||
          payload.stallMs < MIN_REPORTED_STALL_MS ||
          payload.stallMs > MAX_REPORTED_STALL_MS
        ) {
          return
        }
        const stallMs = Math.round(payload.stallMs)
        const probeIntervalMs =
          typeof payload.probeIntervalMs === 'number' &&
          Number.isFinite(payload.probeIntervalMs) &&
          payload.probeIntervalMs >= MIN_PROBE_INTERVAL_MS &&
          payload.probeIntervalMs <= MAX_PROBE_INTERVAL_MS
            ? Math.round(payload.probeIntervalMs)
            : 500
        this.record({
          category: 'error',
          event: 'compositor-frame-stall',
          data: {
            stallMs,
            probeIntervalMs,
            ...(stallMs >= SUSPECTED_SYSTEM_SUSPEND_MS ? { suspectedSystemSuspend: true } : {}),
          },
        })
      }
      ipcMain.on(IPC_CHANNELS.DIAGNOSTICS_REPORT_STALL, this.stallListener)
    }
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
    const initialLanguage = this.resolveLanguage()
    const win = new BrowserWindow({
      show: false,
      width: 1040,
      height: 720,
      minWidth: 720,
      minHeight: 480,
      title: translate(initialLanguage, 'diagnostics.windowTitle'),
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
      this.clearPendingWindowFlush()
      this.window = null
      this.ready = false
    })
    win.webContents.once('did-finish-load', () => {
      if (this.window !== win || !this.enabled || this.disposed) return
      this.ready = true
      const currentLanguage = this.resolveLanguage()
      if (currentLanguage !== initialLanguage) {
        this.applyWindowLanguage(win, currentLanguage)
      }
      this.record({
        category: 'app',
        event: 'diagnostics-window-ready',
        data: { entries: this.entries.length },
      })
    })

    const allowedUrl = resolveLocalRendererUrl(this.rendererDir, 'diagnostics.html')
    applyLocalWindowNavigationGuards(win.webContents, allowedUrl)
    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      const targetUrl = new URL(allowedUrl)
      targetUrl.searchParams.set('lang', initialLanguage)
      void win.loadURL(targetUrl.toString())
    } else {
      void win.loadFile(path.join(this.rendererDir, 'diagnostics.html'), {
        query: { lang: initialLanguage },
      })
    }
    this.window = win
    if (this.bossKeyHidden) {
      this.wasVisibleBeforeBossKey = true
      this.wasMinimizedBeforeBossKey = false
      return
    }
    win.showInactive()
  }

  private startEventLoopMonitor(): void {
    if (!this.enabled || this.disposed || this.eventLoopTimer) return
    this.lastEventLoopTickAt = this.now()
    const timer = setInterval(() => {
      if (!this.enabled || this.disposed) {
        this.stopEventLoopMonitor()
        return
      }
      const current = this.now()
      const elapsed = current - this.lastEventLoopTickAt
      this.lastEventLoopTickAt = current
      const lagMs = Math.round(elapsed - this.eventLoopMonitorIntervalMs)
      if (lagMs >= this.eventLoopLagThresholdMs) {
        this.record({
          category: 'error',
          event: 'main-event-loop-lag',
          data: {
            lagMs,
            intervalMs: this.eventLoopMonitorIntervalMs,
            ...(lagMs >= SUSPECTED_SYSTEM_SUSPEND_MS ? { suspectedSystemSuspend: true } : {}),
          },
        })
      }
    }, this.eventLoopMonitorIntervalMs)
    timer.unref?.()
    this.eventLoopTimer = timer
  }

  private stopEventLoopMonitor(): void {
    if (!this.eventLoopTimer) return
    clearInterval(this.eventLoopTimer)
    this.eventLoopTimer = null
  }

  private queueEntryForWindow(entry: DiagnosticsEntry): void {
    if (!this.ready || !this.window || this.window.isDestroyed()) return
    this.pendingWindowEntries.push(entry)
    if (this.pendingWindowEntries.length > MAX_ENTRIES) {
      this.pendingWindowEntries = this.pendingWindowEntries.slice(-MAX_ENTRIES)
    }
    if (this.flushWindowTimer) return
    const timer = setTimeout(() => {
      this.flushWindowEntries()
    }, this.windowFlushIntervalMs)
    timer.unref?.()
    this.flushWindowTimer = timer
  }

  private flushWindowEntries(): void {
    if (this.flushWindowTimer) {
      clearTimeout(this.flushWindowTimer)
      this.flushWindowTimer = null
    }
    if (this.pendingWindowEntries.length === 0) return
    const batch = this.pendingWindowEntries
    this.pendingWindowEntries = []
    if (
      !this.ready ||
      !this.window ||
      this.window.isDestroyed() ||
      this.window.webContents.isDestroyed()
    ) {
      return
    }
    try {
      this.window.webContents.send(IPC_CHANNELS.DIAGNOSTICS_ENTRY, batch)
    } catch {
      // Ignore teardown races
    }
  }

  private clearPendingWindowFlush(): void {
    if (this.flushWindowTimer) {
      clearTimeout(this.flushWindowTimer)
      this.flushWindowTimer = null
    }
    this.pendingWindowEntries = []
  }
}
