import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, ipcHandlers, ipcOnListeners, mockAppMetrics, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  let nextPid = 9000
  class MockWebContents extends EE {
    destroyed = false
    osPid = nextPid++
    sentMessages: Array<{ channel: string; payload: unknown }> = []
    send = vi.fn((channel: string, payload?: unknown) => {
      this.sentMessages.push({ channel, payload })
    })
    getOSProcessId(): number {
      return this.osPid
    }
    isDestroyed(): boolean {
      return this.destroyed
    }
  }

  const windows: Array<MockWindow> = []
  const handlers = new Map<string, unknown>()
  const onListeners = new Map<string, Set<(...args: unknown[]) => void>>()
  const appMetrics: Array<Record<string, unknown>> = []

  class MockWindow extends EE {
    destroyed = false
    options: Record<string, unknown>
    webContents = new MockWebContents()
    setTitle = vi.fn((title: string) => {
      this.options.title = title
    })
    setMenuBarVisibility(): void {}
    loadFile = vi.fn(async (): Promise<void> => {})
    loadURL = vi.fn(async (): Promise<void> => {})
    showInactive(): void {}
    isDestroyed(): boolean {
      return this.destroyed
    }
    destroy(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.webContents.destroyed = true
      this.emit('closed')
    }
    constructor(options: Record<string, unknown> = {}) {
      super()
      this.options = { ...options }
      windows.push(this)
    }
  }

  return {
    createdWindows: windows,
    ipcHandlers: handlers,
    ipcOnListeners: onListeners,
    mockAppMetrics: appMetrics,
    MockBrowserWindow: MockWindow,
  }
})

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.0.0-test',
    isPackaged: false,
    getPath: () => '/tmp',
    getAppMetrics: () => mockAppMetrics,
  },
  BrowserWindow: MockBrowserWindow,
  clipboard: { writeText: vi.fn() },
  dialog: { showSaveDialog: vi.fn(async () => ({ canceled: true })) },
  ipcMain: {
    handle: (channel: string, handler: unknown) => {
      ipcHandlers.set(channel, handler)
    },
    on: (channel: string, listener: (...args: unknown[]) => void) => {
      let set = ipcOnListeners.get(channel)
      if (!set) {
        set = new Set()
        ipcOnListeners.set(channel, set)
      }
      set.add(listener)
    },
    removeListener: (channel: string, listener: (...args: unknown[]) => void) => {
      ipcOnListeners.get(channel)?.delete(listener)
    },
  },
}))

import { dialog } from 'electron'
import {
  DiagnosticsController,
  selectFreezeSnapshotProcesses,
  type DiagnosticsControllerOptions,
  type DiagnosticsSink,
} from '../../src/main/diagnostics'
import {
  collectDiagnosticsProcessRoles,
  collectDiagnosticsRuntimeFeatures,
  extractGpuFeatureStatus,
  parseBasicGpuDevices,
  type DiagnosticsRuntimeLike,
} from '../../src/main/diagnosticsSnapshotHelpers'
import { attachGameWebContentsDiagnostics } from '../../src/main/webContentsDiagnostics'
import { createCompositorStallProbe } from '../../src/renderer/lib/compositorStallProbe'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import type {
  DiagnosticsEntryInput,
  DiagnosticsEnvironment,
  DiagnosticsProcessMetric,
} from '../../src/shared/diagnostics'

const TEST_ENVIRONMENT: DiagnosticsEnvironment = {
  appVersion: '1.0.0-test',
  platform: 'darwin',
  arch: 'arm64',
  osRelease: '25.0.0',
  electronVersion: 'test',
  chromiumVersion: 'test',
  isPackaged: false,
  debugMarker: false,
  userDataPath: null,
  gameEntry: 'web',
  profileId: null,
  engineMode: 'spawned',
  engineError: null,
  engineBinary: 'GBF_Accelerator',
  proxyPort: 8124,
  controlPort: 8125,
  caFingerprint256: null,
  managedProxyMode: 'none',
  upstreamProxy: null,
  followSystemProxy: false,
  theme: 'dark',
  language: 'zh',
}

const createdControllers: DiagnosticsController[] = []

function makeController(
  overrides: Partial<DiagnosticsControllerOptions> = {},
): DiagnosticsController {
  const controller = new DiagnosticsController({
    preloadDir: '/tmp/preload',
    rendererDir: '/tmp/renderer',
    getEnvironment: () => TEST_ENVIRONMENT,
    openGameDevTools: () => true,
    ...overrides,
  })
  createdControllers.push(controller)
  return controller
}

beforeEach(() => {
  createdWindows.length = 0
  ipcHandlers.clear()
  ipcOnListeners.clear()
  mockAppMetrics.length = 0
})

afterEach(() => {
  while (createdControllers.length > 0) {
    createdControllers.pop()!.dispose()
  }
  vi.useRealTimers()
})

describe('DiagnosticsController enable/disable', () => {
  it('collects nothing while the setting stays off', () => {
    const controller = makeController()
    const sink = controller.getSink()

    expect(controller.isEnabled()).toBe(false)
    expect(sink.isEnabled()).toBe(false)

    sink({ category: 'app', event: 'should-be-dropped' })

    expect(controller.getSnapshot().entries).toHaveLength(0)
    expect(createdWindows).toHaveLength(0)
  })

  it('starts collecting once the setting is enabled without opening a window', () => {
    const controller = makeController()
    const sink = controller.getSink()

    controller.setSettingEnabled(true)

    expect(controller.isEnabled()).toBe(true)
    expect(sink.isEnabled()).toBe(true)
    // Setting toggle does not spawn the diagnostics window on its own
    expect(createdWindows).toHaveLength(0)

    sink({ category: 'engine', event: 'probe-summary', data: { attempts: 3 } })

    const snapshot = controller.getSnapshot()
    const entries = snapshot.entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ category: 'engine', event: 'probe-summary' })
    // Timeline fields let a single exported log be ordered without guesswork
    expect(entries[0].uptimeMs).toBeGreaterThanOrEqual(0)
    expect(snapshot.uptimeMs).toBeGreaterThanOrEqual(entries[0].uptimeMs)
  })

  it('clears collected entries and closes the window when switched off', () => {
    const controller = makeController()
    controller.setEnabled(true)

    expect(createdWindows).toHaveLength(1)
    const win = createdWindows[0]

    controller.record({ category: 'app', event: 'before-disable' })
    expect(controller.getSnapshot().entries.length).toBeGreaterThan(0)

    controller.setSettingEnabled(false)

    expect(controller.isEnabled()).toBe(false)
    expect(controller.getSink().isEnabled()).toBe(false)
    expect(controller.getSnapshot().entries).toHaveLength(0)
    expect(win.destroyed).toBe(true)
  })

  it('redacts message text before storing entries', () => {
    const controller = makeController()
    controller.setSettingEnabled(true)

    controller.record({
      category: 'error',
      event: 'token-leak',
      message: 'failed with token=abc123secret',
    })

    const entry = controller.getSnapshot().entries[0]
    expect(entry.message).not.toContain('abc123secret')
    expect(entry.message).toContain('token=')
  })

  it('redacts secrets in structured data object keys as well as values', () => {
    const controller = makeController()
    controller.setSettingEnabled(true)

    controller.record({
      category: 'viewport',
      event: 'dock-state-loaded',
      data: {
        placements: {
          'extPopup:id:/popup.html?token=supersecretvalue': {
            kind: 'extensionPopup',
            dockSide: 'none',
            bounds: { x: 10, y: 20, width: 300, height: 400 },
          },
        },
        note: 'token=anothersecret',
      },
    })

    const serialized = JSON.stringify(controller.getSnapshot().entries[0])
    expect(serialized).not.toContain('supersecretvalue')
    expect(serialized).not.toContain('anothersecret')
    expect(serialized).toContain('token=<redacted>')
  })
})

describe('DiagnosticsController main-process event loop monitor & IPC batching', () => {
  it('monitors event loop lag only while enabled and stops cleanly on disable/dispose', () => {
    vi.useFakeTimers()
    let clockMs = 1000
    const controller = makeController({
      eventLoopMonitorIntervalMs: 100,
      eventLoopLagThresholdMs: 250,
      now: () => clockMs,
    })

    // Disabled state must not arm timers or record lag
    clockMs += 5000
    vi.advanceTimersByTime(1000)
    expect(controller.getSnapshot().entries).toHaveLength(0)

    // Enable -> normal ticks stay silent
    controller.setSettingEnabled(true)
    clockMs += 100
    vi.advanceTimersByTime(100)
    expect(
      controller.getSnapshot().entries.filter((e) => e.event === 'main-event-loop-lag'),
    ).toHaveLength(0)

    // Simulated 1.5s main-process stall triggers main-event-loop-lag
    clockMs += 1600
    vi.advanceTimersByTime(100)
    const lagEntries = controller
      .getSnapshot()
      .entries.filter((e) => e.event === 'main-event-loop-lag')
    expect(lagEntries).toHaveLength(1)
    expect(lagEntries[0]).toMatchObject({
      category: 'error',
      event: 'main-event-loop-lag',
      data: {
        lagMs: 1500,
        intervalMs: 100,
      },
    })
    expect(lagEntries[0].data).not.toHaveProperty('suspectedSystemSuspend')

    // Very large jump (>= 60s) flags suspectedSystemSuspend
    clockMs += 65_100
    vi.advanceTimersByTime(100)
    const suspendEntry = controller
      .getSnapshot()
      .entries.filter((e) => e.event === 'main-event-loop-lag')
      .at(-1)
    expect(suspendEntry?.data).toMatchObject({
      lagMs: 65_000,
      intervalMs: 100,
      suspectedSystemSuspend: true,
    })

    // Disabling stops the interval so later stalls emit nothing
    controller.setSettingEnabled(false)
    clockMs += 5000
    vi.advanceTimersByTime(500)
    expect(controller.getSnapshot().entries).toHaveLength(0)

    // Re-enabling and disposing also clears the interval cleanly and flips isEnabled() to false
    controller.setSettingEnabled(true)
    expect(controller.isEnabled()).toBe(true)
    expect(controller.getSink().isEnabled()).toBe(true)
    controller.dispose()
    expect(controller.isEnabled()).toBe(false)
    expect(controller.getSink().isEnabled()).toBe(false)
    clockMs += 5000
    vi.advanceTimersByTime(500)
    expect(controller.getSnapshot().entries).toHaveLength(0)
  })

  it('ignores stale did-finish-load events from a closed diagnostics window', () => {
    vi.useFakeTimers()
    const controller = makeController({ windowFlushIntervalMs: 40 })
    controller.setEnabled(true)
    const firstWin = createdWindows[0]!

    // Disable & re-enable quickly before firstWin finishes loading
    controller.setEnabled(false)
    controller.setEnabled(true)
    const secondWin = createdWindows[1]!
    expect(secondWin).not.toBe(firstWin)

    // Stale did-finish-load on firstWin must not emit diagnostics-window-ready or mark ready
    firstWin.webContents.emit('did-finish-load')
    expect(
      controller.getSnapshot().entries.filter((e) => e.event === 'diagnostics-window-ready'),
    ).toHaveLength(0)
    vi.advanceTimersByTime(100)
    expect(firstWin.webContents.send).not.toHaveBeenCalled()
    expect(secondWin.webContents.send).not.toHaveBeenCalled()
  })

  it('batches burst IPC pushes to the live diagnostics window and cancels pending flush on close/disable', () => {
    vi.useFakeTimers()
    const controller = makeController({ windowFlushIntervalMs: 40 })
    controller.setEnabled(true)

    const win = createdWindows[0]!
    win.webContents.emit('did-finish-load')

    controller.record({ category: 'nav', event: 'burst-1', data: { source: 'main' } })
    controller.record({ category: 'nav', event: 'burst-2', data: { source: 'companion:1' } })
    controller.record({ category: 'nav', event: 'burst-3', data: { source: 'companion:1' } })

    // Snapshot is immediately up to date synchronously while IPC push waits for coalescing window
    expect(controller.getSnapshot().entries.map((e) => e.event)).toEqual(
      expect.arrayContaining(['diagnostics-window-ready', 'burst-1', 'burst-2', 'burst-3']),
    )
    expect(win.webContents.send).not.toHaveBeenCalled()

    vi.advanceTimersByTime(40)
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    const [channel, payload] = win.webContents.send.mock.calls[0]!
    expect(channel).toBe(IPC_CHANNELS.DIAGNOSTICS_ENTRY)
    expect(Array.isArray(payload)).toBe(true)
    expect((payload as Array<{ event: string }>).map((e) => e.event)).toEqual([
      'diagnostics-window-ready',
      'burst-1',
      'burst-2',
      'burst-3',
    ])

    // Queue another entry then close window before flush -> no IPC sent
    win.webContents.send.mockClear()
    controller.record({ category: 'app', event: 'before-close' })
    win.destroy()
    vi.advanceTimersByTime(100)
    expect(win.webContents.send).not.toHaveBeenCalled()
  })
})

describe('attachGameWebContentsDiagnostics', () => {
  function createMockGameWc(initialUrl = 'https://game.granbluefantasy.jp/#raid_multi/123?token=secret') {
    const emitter = new EventEmitter()
    let destroyed = false
    const getURL = vi.fn(() => initialUrl)
    return Object.assign(emitter, {
      isDestroyed: () => destroyed,
      setDestroyed: (value: boolean) => {
        destroyed = value
      },
      getURL,
    })
  }

  it('does zero work when sink is disabled', () => {
    const wc = createMockGameWc()
    const recorded: DiagnosticsEntryInput[] = []
    const sink: DiagnosticsSink = Object.assign(
      (entry: DiagnosticsEntryInput) => {
        recorded.push(entry)
      },
      { isEnabled: () => false },
    )

    attachGameWebContentsDiagnostics(wc as never, sink, { source: 'companion:1' })
    wc.emit('did-start-navigation', {
      url: 'https://game.granbluefantasy.jp/#mypage',
      isMainFrame: true,
      isSameDocument: false,
    })
    wc.emit('unresponsive')
    wc.emit('responsive')
    wc.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })

    expect(recorded).toHaveLength(0)
    expect(wc.getURL).not.toHaveBeenCalled()
  })

  it('records source-tagged unresponsive/responsive durations, navigation, and redacted payloads', () => {
    let nowMs = 10_000
    const wc = createMockGameWc('https://game.granbluefantasy.jp/#raid_multi/999?token=leak123')
    const recorded: DiagnosticsEntryInput[] = []
    let enabled = true
    const sink: DiagnosticsSink = Object.assign(
      (entry: DiagnosticsEntryInput) => {
        recorded.push(entry)
      },
      { isEnabled: () => enabled },
    )

    attachGameWebContentsDiagnostics(wc as never, sink, {
      source: 'companion:1',
      now: () => nowMs,
    })

    wc.emit('did-start-navigation', {
      url: 'https://game.granbluefantasy.jp/?token=abc#quest',
      isMainFrame: true,
      isSameDocument: false,
    })
    wc.emit('unresponsive')
    nowMs += 4250
    wc.emit('responsive')
    wc.emit('console-message', {
      level: 'error',
      message: 'failed token=topsecret',
      sourceId: 'https://game.granbluefantasy.jp/app.js?sid=xyz',
    })

    expect(recorded).toEqual([
      {
        category: 'nav',
        event: 'did-start-navigation',
        data: {
          source: 'companion:1',
          url: 'https://game.granbluefantasy.jp/#quest',
          isSameDocument: false,
        },
      },
      {
        category: 'error',
        event: 'webcontents-unresponsive',
        data: {
          source: 'companion:1',
          url: 'https://game.granbluefantasy.jp/#<redacted>',
        },
      },
      {
        category: 'app',
        event: 'webcontents-responsive',
        data: {
          source: 'companion:1',
          durationMs: 4250,
          url: 'https://game.granbluefantasy.jp/#<redacted>',
        },
      },
      {
        category: 'console',
        event: 'console-message',
        data: {
          source: 'companion:1',
          level: 'error',
          message: 'failed token=<redacted>',
          sourceId: 'https://game.granbluefantasy.jp/app.js',
        },
      },
    ])

    // Repeated unresponsive events keep the original start timestamp so durationMs is not shortened
    recorded.length = 0
    wc.emit('unresponsive')
    nowMs += 1500
    wc.emit('unresponsive')
    nowMs += 2000
    wc.emit('responsive')
    expect(recorded.map((e) => e.event)).toEqual([
      'webcontents-unresponsive',
      'webcontents-unresponsive',
      'webcontents-responsive',
    ])
    expect(recorded[2]!.data).toMatchObject({ durationMs: 3500 })

    // Crash resets pending unresponsive timer so a later responsive event does not emit stale duration
    recorded.length = 0
    wc.emit('unresponsive')
    nowMs += 2000
    wc.emit('render-process-gone', {}, { reason: 'oom', exitCode: 137 })
    nowMs += 500
    wc.emit('responsive')
    const responsiveAfterCrash = recorded.find((e) => e.event === 'webcontents-responsive')
    expect(responsiveAfterCrash?.data).not.toHaveProperty('durationMs')

    // Disabling before responsive also clears pending timestamp
    recorded.length = 0
    wc.emit('unresponsive')
    enabled = false
    nowMs += 3000
    wc.emit('responsive')
    enabled = true
    nowMs += 100
    wc.emit('responsive')
    expect(recorded.map((e) => e.event)).toEqual([
      'webcontents-unresponsive',
      'webcontents-responsive',
    ])
    expect(recorded[1]!.data).not.toHaveProperty('durationMs')
  })
})

describe('DiagnosticsController freeze evidence, PID roles, and stall IPC', () => {
  it('annotates processMetrics with PID roles and always retains Browser & GPU in freeze snapshots', () => {
    const metrics: DiagnosticsProcessMetric[] = [
      { type: 'Tab', name: null, pid: 101, cpuPercent: 80, memoryMB: 500, idleWakeupsPerSecond: 10 },
      { type: 'Tab', name: null, pid: 102, cpuPercent: 70, memoryMB: 480, idleWakeupsPerSecond: 8 },
      { type: 'Tab', name: null, pid: 103, cpuPercent: 60, memoryMB: 300, idleWakeupsPerSecond: 5 },
      { type: 'Tab', name: null, pid: 104, cpuPercent: 50, memoryMB: 250, idleWakeupsPerSecond: 4 },
      { type: 'Tab', name: null, pid: 105, cpuPercent: 40, memoryMB: 200, idleWakeupsPerSecond: 3 },
      { type: 'Tab', name: null, pid: 106, cpuPercent: 30, memoryMB: 180, idleWakeupsPerSecond: 2 },
      { type: 'Tab', name: null, pid: 107, cpuPercent: 20, memoryMB: 160, idleWakeupsPerSecond: 1 },
      { type: 'Browser', name: null, pid: 1, cpuPercent: 0, memoryMB: 210, idleWakeupsPerSecond: 15 },
      { type: 'GPU', name: null, pid: 2, cpuPercent: 0, memoryMB: 390, idleWakeupsPerSecond: 20 },
    ]
    const selected = selectFreezeSnapshotProcesses(metrics, 5)
    expect(selected).toHaveLength(5)
    expect(selected.map((m) => m.type)).toContain('Browser')
    expect(selected.map((m) => m.type)).toContain('GPU')

    let clockMs = 10_000
    const onEnabledChanged = vi.fn()
    const controller = makeController({
      now: () => clockMs,
      freezeSnapshotCooldownMs: 3000,
      onEnabledChanged,
      getProcessRoles: () =>
        new Map<number, string[]>([
          [2001, ['main:game']],
          [2002, ['companion:game']],
        ]),
    })
    controller.setEnabled(true)
    expect(onEnabledChanged).toHaveBeenLastCalledWith(true)
    const diagWin = createdWindows[0]!

    mockAppMetrics.push(
      { pid: 1000, type: 'Browser', cpu: { percentCPUUsage: 3.2, idleWakeupsPerSecond: 12 }, memory: { workingSetSize: 210 * 1024 } },
      { pid: 1001, type: 'GPU', cpu: { percentCPUUsage: 14.5, idleWakeupsPerSecond: 30 }, memory: { workingSetSize: 380 * 1024 } },
      { pid: 2001, type: 'Tab', cpu: { percentCPUUsage: 42.1, idleWakeupsPerSecond: 18 }, memory: { workingSetSize: 640 * 1024 } },
      { pid: 2002, type: 'Tab', cpu: { percentCPUUsage: 35.0, idleWakeupsPerSecond: 16 }, memory: { workingSetSize: 520 * 1024 } },
      { pid: diagWin.webContents.osPid, type: 'Tab', cpu: { percentCPUUsage: 0.4, idleWakeupsPerSecond: 2 }, memory: { workingSetSize: 90 * 1024 } },
    )

    const snap = controller.getSnapshot()
    expect(snap.processMetrics.find((m) => m.pid === 2001)?.roles).toEqual(['main:game'])
    expect(snap.processMetrics.find((m) => m.pid === 2002)?.roles).toEqual(['companion:game'])
    expect(snap.processMetrics.find((m) => m.pid === diagWin.webContents.osPid)?.roles).toEqual([
      'diagnostics',
    ])
    expect(snap.processMetrics.find((m) => m.pid === 1001)?.roles).toBeUndefined()

    // Sub-threshold lag (< 500ms) does not capture processSnapshot
    controller.record({
      category: 'error',
      event: 'main-event-loop-lag',
      data: { lagMs: 320, intervalMs: 250 },
    })
    expect(controller.getSnapshot().entries.at(-1)?.data).not.toHaveProperty('processSnapshot')

    // Severe lag (>= 500ms) captures processSnapshot with roles
    controller.record({
      category: 'error',
      event: 'main-event-loop-lag',
      data: { lagMs: 1800, intervalMs: 250 },
    })
    const lagEntry = controller.getSnapshot().entries.at(-1)!
    expect(Array.isArray(lagEntry.data?.processSnapshot)).toBe(true)
    const captured = lagEntry.data?.processSnapshot as DiagnosticsProcessMetric[]
    expect(captured.find((m) => m.pid === 2001)?.roles).toEqual(['main:game'])

    // Second event inside 3s cooldown skips duplicate snapshot; after cooldown captures again
    clockMs += 1000
    controller.record({
      category: 'error',
      event: 'child-process-gone',
      data: { type: 'GPU', reason: 'crashed', exitCode: 1 },
    })
    expect(controller.getSnapshot().entries.at(-1)?.data).not.toHaveProperty('processSnapshot')

    clockMs += 3000
    controller.record({
      category: 'error',
      event: 'child-process-gone',
      data: { type: 'GPU', reason: 'crashed', exitCode: 1 },
    })
    expect(Array.isArray(controller.getSnapshot().entries.at(-1)?.data?.processSnapshot)).toBe(true)

    // Suspected sleep/suspend lag never triggers a misleading process snapshot
    clockMs += 5000
    controller.record({
      category: 'error',
      event: 'main-event-loop-lag',
      data: { lagMs: 75_000, intervalMs: 250, suspectedSystemSuspend: true },
    })
    expect(controller.getSnapshot().entries.at(-1)?.data).not.toHaveProperty('processSnapshot')

    controller.setSettingEnabled(false)
    expect(onEnabledChanged).toHaveBeenLastCalledWith(false)
  })

  it('preserves critical freeze events in freezeEvents even after >2000 normal logs evict entries', () => {
    const controller = makeController()
    controller.setSettingEnabled(true)

    controller.record({
      category: 'error',
      event: 'main-event-loop-lag',
      data: { lagMs: 2400, intervalMs: 250 },
    })
    controller.record({
      category: 'error',
      event: 'child-process-gone',
      data: { type: 'GPU', reason: 'crashed', exitCode: -1 },
    })
    controller.record({
      category: 'app',
      event: 'gpu-info-update',
      data: { gpuFeatureStatus: { gpu_compositing: 'enabled' } },
    })

    for (let i = 0; i < 2050; i += 1) {
      controller.record({ category: 'nav', event: 'did-navigate', data: { i } })
    }

    const snap = controller.getSnapshot()
    expect(snap.entries).toHaveLength(2000)
    expect(snap.entries.some((e) => e.event === 'main-event-loop-lag')).toBe(false)
    expect(snap.freezeEvents?.map((e) => e.event)).toEqual([
      'main-event-loop-lag',
      'child-process-gone',
      'gpu-info-update',
    ])

    // Disabling clears freezeEvents cleanly
    controller.setSettingEnabled(false)
    expect(controller.getSnapshot().freezeEvents).toEqual([])
  })

  it('accepts DIAGNOSTICS_REPORT_STALL strictly from the diagnostics window with payload validation', () => {
    const controller = makeController()
    controller.setEnabled(true)
    const diagWin = createdWindows[0]!
    const listeners = Array.from(ipcOnListeners.get(IPC_CHANNELS.DIAGNOSTICS_REPORT_STALL) ?? [])
    expect(listeners).toHaveLength(1)
    const onStall = listeners[0]!

    // Spoofed sender is ignored
    onStall({ sender: { id: 999 } }, { stallMs: 2200, probeIntervalMs: 500 })
    expect(controller.getSnapshot().freezeEvents).toHaveLength(0)

    // Invalid payloads from the diagnostics window are ignored
    onStall({ sender: diagWin.webContents }, null)
    onStall({ sender: diagWin.webContents }, { stallMs: 50, probeIntervalMs: 500 })
    onStall({ sender: diagWin.webContents }, { stallMs: Number.NaN, probeIntervalMs: 500 })
    expect(controller.getSnapshot().freezeEvents).toHaveLength(0)

    // Valid stall report is recorded and preserved in freezeEvents
    onStall({ sender: diagWin.webContents }, { stallMs: 3120.4, probeIntervalMs: 500 })
    const stallEntries =
      controller.getSnapshot().freezeEvents?.filter((e) => e.event === 'compositor-frame-stall') ??
      []
    expect(stallEntries).toHaveLength(1)
    expect(stallEntries[0]).toMatchObject({
      category: 'error',
      event: 'compositor-frame-stall',
      data: { stallMs: 3120, probeIntervalMs: 500 },
    })

    // Dispose unregisters the stall IPC listener
    controller.dispose()
    expect(ipcOnListeners.get(IPC_CHANNELS.DIAGNOSTICS_REPORT_STALL)?.size ?? 0).toBe(0)
  })
})

describe('createCompositorStallProbe', () => {
  it('detects stalled rAF frames without false positives across visibility changes', () => {
    let clockMs = 0
    let visible = true
    let nextTimerId = 1
    let nextRafId = 1
    const timers = new Map<number, () => void>()
    const rafs = new Map<number, FrameRequestCallback>()
    let visibilityCb: (() => void) | null = null
    const emitVisibilityChange = (): void => {
      visibilityCb?.()
    }
    const stalls: Array<{ stallMs: number; probeIntervalMs: number }> = []

    const probe = createCompositorStallProbe({
      probeIntervalMs: 500,
      stallThresholdMs: 500,
      onStall: (stallMs, probeIntervalMs) => stalls.push({ stallMs, probeIntervalMs }),
      isVisible: () => visible,
      now: () => clockMs,
      scheduleTimeout: (cb) => {
        const id = nextTimerId++
        timers.set(id, cb)
        return id
      },
      cancelTimeout: (id) => {
        timers.delete(id)
      },
      requestFrame: (cb) => {
        const id = nextRafId++
        rafs.set(id, cb)
        return id
      },
      cancelFrame: (id) => {
        rafs.delete(id)
      },
      addVisibilityListener: (cb) => {
        visibilityCb = cb
        return () => {
          visibilityCb = null
        }
      },
    })

    const fireFirstTimer = () => {
      const entry = timers.entries().next().value
      expect(entry).toBeDefined()
      timers.delete(entry![0])
      entry![1]()
    }
    const fireFirstRaf = () => {
      const entry = rafs.entries().next().value
      expect(entry).toBeDefined()
      rafs.delete(entry![0])
      entry![1](clockMs)
    }

    probe.start()
    expect(timers.size).toBe(1)
    expect(rafs.size).toBe(0)

    // Normal 16ms frame stays silent and schedules next probe
    clockMs += 500
    fireFirstTimer()
    expect(rafs.size).toBe(1)
    clockMs += 16
    fireFirstRaf()
    expect(stalls).toHaveLength(0)
    expect(timers.size).toBe(1)

    // 2.6s GPU/compositor stall triggers onStall
    clockMs += 500
    fireFirstTimer()
    clockMs += 2600
    fireFirstRaf()
    expect(stalls).toEqual([{ stallMs: 2600, probeIntervalMs: 500 }])

    // Hiding mid-probe cancels in-flight rAF and suppresses stale callback
    clockMs += 500
    fireFirstTimer()
    expect(rafs.size).toBe(1)
    const staleRaf = rafs.values().next().value!
    visible = false
    emitVisibilityChange()
    expect(rafs.size).toBe(0)
    expect(timers.size).toBe(0)
    clockMs += 4000
    staleRaf(clockMs)
    expect(stalls).toHaveLength(1)

    // Returning to visible resumes cleanly
    visible = true
    emitVisibilityChange()
    expect(timers.size).toBe(1)

    probe.stop()
    expect(timers.size).toBe(0)
    expect(rafs.size).toBe(0)
    expect(visibilityCb).toBeNull()
  })
})

describe('diagnosticsSnapshotHelpers & nested environment sanitization', () => {
  it('parses GPU feature status and basic GPU device scalars safely', () => {
    expect(
      extractGpuFeatureStatus({
        gpu_compositing: 'enabled',
        webgl: 'enabled_readback',
        ignored: 123,
      }),
    ).toEqual({
      gpu_compositing: 'enabled',
      webgl: 'enabled_readback',
    })
    expect(extractGpuFeatureStatus({})).toBeNull()

    expect(
      parseBasicGpuDevices({
        gpuDevice: [
          { vendorId: 4318, deviceId: 9999, active: true, driverVersion: ' 566.14 ', extra: 'drop' },
          { vendorId: Number.NaN, driverVersion: '   ' },
          null,
        ],
      }),
    ).toEqual([{ vendorId: 4318, deviceId: 9999, active: true, driverVersion: '566.14' }])
    expect(parseBasicGpuDevices({ gpuDevice: [] })).toBeNull()
  })

  it('collects runtime feature counts and companion-specific PID role labels', () => {
    const makeWc = (pid: number, url = 'https://game.granbluefantasy.jp/', type = 'window') =>
      ({
        isDestroyed: () => false,
        getOSProcessId: () => pid,
        getURL: () => url,
        getType: () => type,
      }) as unknown as Electron.WebContents

    const mainGameWc = makeWc(1001)
    const mainShellWc = makeWc(1002)
    const mainOverlayWc = makeWc(1003)
    const comp1GameWc = makeWc(2001)
    const comp1OverlayWc = makeWc(2002)
    const comp2GameWc = makeWc(2003)
    const diagWc = makeWc(3001)
    const extPageWc = makeWc(4001, 'chrome-extension://abcdef/panel.html')

    const runtime: DiagnosticsRuntimeLike = {
      profileId: 'default',
      windowManager: {
        getAliveGameWebContents: () => mainGameWc,
        getShellWebContents: () => mainShellWc,
        getInlineToolPanelWebContents: () => null,
        getPrimarySidePanelWebContents: () => null,
        getLayoutState: () => ({ skipRaidAnimCss: true }),
      },
      toolPanelWindow: {
        getWebContents: () => null,
        getPrimarySidePanelWebContents: () => null,
      },
      gameSurfaceOverlay: { ownsWebContents: (wc) => wc === mainOverlayWc },
      topToastOverlay: { ownsWebContents: () => false },
      immersiveHandleOverlay: { ownsWebContents: () => false },
      companionWindows: {
        listOpenWindows: () => [{ id: 1 }, { id: 2 }],
        isAliveGameWebContents: (wc) => wc === comp1GameWc || wc === comp2GameWc,
        ownsGameSurfaceOverlayWebContents: (wc) => wc === comp1OverlayWc,
        ownsWebContents: () => false,
        getInteractionKeyBySender: (wc) => {
          if (wc === comp1GameWc || wc === comp1OverlayWc) return 'default::companion:1'
          if (wc === comp2GameWc) return 'default::companion:2'
          return null
        },
      },
      extensionBridge: { getPopupWindows: () => [] },
      tarouHost: { getStatus: () => ({ enabled: true, loaded: true, soundEnabled: false }) },
      customExtensionHost: {
        getStatus: () => ({ masterEnabled: true, extensions: [{ loaded: true }, { loaded: false }] }),
      },
      userscriptHost: {
        getStatus: () => ({ masterEnabled: false, scripts: [{ enabled: true }] }),
      },
      floatingBallManager: {
        getState: () => ({
          enabled: true,
          balls: [
            { enabled: true, displayMode: 'overlay' },
            { enabled: true, displayMode: 'toolbar' },
          ],
        }),
      },
    }

    const features = collectDiagnosticsRuntimeFeatures({
      runtimes: [runtime],
      runtimeCount: 1,
      primary: runtime,
      settings: {
        keepRunningInBackground: true,
        windowOpacity: 0.9,
        overlayPersistentWhenUnfocused: true,
      },
      bookmarkOverlayEnabled: true,
      gestureEnabled: true,
    })
    expect(features).toEqual({
      profileCount: 1,
      companionWindowCount: 2,
      tarouEnabled: true,
      tarouLoaded: true,
      tarouSoundEnabled: false,
      customExtensionsMasterEnabled: true,
      customExtensionsLoadedCount: 1,
      userscriptsMasterEnabled: false,
      userscriptsEnabledCount: 1,
      keepRunningInBackground: true,
      skipRaidAnimCss: true,
      windowOpacity: 0.9,
      overlayPersistentWhenUnfocused: true,
      floatingBallOverlayCount: 1,
      bookmarkOverlayEnabled: true,
      gestureEnabled: true,
    })

    const roles = collectDiagnosticsProcessRoles(
      [mainGameWc, mainShellWc, mainOverlayWc, comp1GameWc, comp1OverlayWc, comp2GameWc, diagWc, extPageWc],
      {
        runtimes: [runtime],
        ownsDiagnosticsWebContents: (wc) => wc === diagWc,
      },
    )
    expect(roles.get(1001)).toEqual(['main:game'])
    expect(roles.get(1002)).toEqual(['main:shell'])
    expect(roles.get(1003)).toEqual(['main:game-surface-overlay'])
    expect(roles.get(2001)).toEqual(['companion:1:game'])
    expect(roles.get(2002)).toEqual(['companion:1:game-surface-overlay'])
    expect(roles.get(2003)).toEqual(['companion:2:game'])
    expect(roles.get(3001)).toEqual(['diagnostics'])
    expect(roles.get(4001)).toEqual(['extension:page'])
  })

  it('recursively redacts sensitive tokens inside nested environment fields', () => {
    const controller = makeController({
      getEnvironment: () => ({
        ...TEST_ENVIRONMENT,
        gpuDevices: [{ vendorId: 4318, driverVersion: '566.14 token=secretval' }],
      }),
    })
    const env = controller.getSnapshot().environment
    expect(env.gpuDevices?.[0]?.driverVersion).toContain('token=<redacted>')
    expect(env.gpuDevices?.[0]?.driverVersion).not.toContain('secretval')
  })

  it('exposes crashReporterEnabled and crashDumpCount while redacting os.homedir() in crashDumpsPath and crashReporterError', () => {
    const rawCrashDir = path.join(os.homedir(), 'AppData', 'Roaming', 'GBF', 'CrashDumps')
    const controller = makeController({
      getEnvironment: () => ({
        ...TEST_ENVIRONMENT,
        crashReporterEnabled: true,
        crashDumpsPath: rawCrashDir,
        crashDumpCount: 3,
        crashReporterError: null,
      }),
    })
    const env = controller.getSnapshot().environment
    expect(env.crashReporterEnabled).toBe(true)
    expect(env.crashDumpCount).toBe(3)
    expect(env.crashReporterError).toBeNull()
    expect(env.crashDumpsPath).toContain('<home>')
    expect(env.crashDumpsPath).toContain('CrashDumps')
    expect(env.crashDumpsPath).not.toContain(os.homedir())

    const failedController = makeController({
      getEnvironment: () => ({
        ...TEST_ENVIRONMENT,
        crashReporterEnabled: false,
        crashDumpsPath: null,
        crashDumpCount: null,
        crashReporterError: `EACCES: mkdir '${rawCrashDir}' failed`,
      }),
    })
    const failedEnv = failedController.getSnapshot().environment
    expect(failedEnv.crashReporterEnabled).toBe(false)
    expect(failedEnv.crashReporterError).toContain('<home>')
    expect(failedEnv.crashReporterError).not.toContain(os.homedir())
  })

  it('captures rare crash events into recentCrashEvents even while debug mode is off without polling or touching entries', () => {
    const getProcessRoles = vi.fn(() => new Map<number, readonly string[]>())
    const controller = makeController({ getProcessRoles })
    expect(controller.isEnabled()).toBe(false)

    // Regular traffic is still dropped with zero overhead
    controller.record({ category: 'nav', event: 'did-navigate', message: 'https://example.com' })
    expect(controller.getSnapshot().entries).toHaveLength(0)
    expect(controller.getSnapshot().recentCrashEvents).toHaveLength(0)
    getProcessRoles.mockClear()

    // Catastrophic crash event is captured and redacted without invoking role/metrics sampling
    controller.record({
      category: 'error',
      event: 'render-process-gone',
      message: 'crashed with token=secret999',
      data: { reason: 'oom' },
    })
    expect(getProcessRoles).not.toHaveBeenCalled()

    // Ring buffer caps at 25 entries
    for (let i = 0; i < 30; i++) {
      controller.record({
        category: 'error',
        event: 'webcontents-unresponsive',
        data: { idx: i },
      })
    }

    // Enabling debug mode afterward still exposes the preserved crash ring buffer
    controller.setSettingEnabled(true)
    const snap = controller.getSnapshot()
    expect(snap.entries).toHaveLength(0)
    expect(snap.recentCrashEvents).toHaveLength(25)
    expect(snap.recentCrashEvents?.at(-1)).toMatchObject({
      event: 'webcontents-unresponsive',
      data: { idx: 29 },
    })

    // Disabling debug mode clears entries/freezeEvents while keeping passive crash evidence until dispose
    controller.setSettingEnabled(false)
    expect(controller.getSnapshot().entries).toHaveLength(0)
    expect(controller.getSnapshot().freezeEvents).toEqual([])
    expect(controller.getSnapshot().recentCrashEvents).toHaveLength(25)

    // Redaction check for real engine/main fatal events on a fresh controller
    const c2 = makeController()
    c2.record({
      category: 'error',
      event: 'engine-crashed',
      message: 'exit code=1 token=mysecret123',
    })
    c2.record({
      category: 'error',
      event: 'main-uncaught-exception',
      message: 'boom Authorization: Bearer secret456',
    })
    const c2Events = c2.getSnapshot().recentCrashEvents ?? []
    expect(c2Events).toHaveLength(2)
    expect(c2Events[0]?.event).toBe('engine-crashed')
    expect(c2Events[0]?.message).not.toContain('mysecret123')
    expect(c2Events[0]?.message).toContain('token=<redacted>')
    expect(c2Events[1]?.event).toBe('main-uncaught-exception')
    expect(c2Events[1]?.message).toContain('Authorization: Bearer <redacted>')
    expect(c2Events[1]?.message).not.toContain('secret456')

    // Real controller.getSink() wired to attachGameWebContentsDiagnostics captures
    // render-process-gone and webcontents-unresponsive passively without touching wc.getURL()
    const wc = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getURL: vi.fn(() => 'https://game.granbluefantasy.jp/#raid'),
    })
    attachGameWebContentsDiagnostics(wc as never, c2.getSink(), { source: 'main:game' })
    wc.emit('did-finish-load')
    wc.emit('unresponsive')
    wc.emit('render-process-gone', {}, { reason: 'oom', exitCode: 137 })
    expect(wc.getURL).not.toHaveBeenCalled()
    expect(c2.getSnapshot().entries).toHaveLength(0)
    expect(c2.getSnapshot().recentCrashEvents?.map((e) => e.event)).toEqual([
      'engine-crashed',
      'main-uncaught-exception',
      'webcontents-unresponsive',
      'render-process-gone',
    ])

    c2.dispose()
    expect(c2.getSnapshot().recentCrashEvents).toEqual([])
  })

  it('allows saveReportToDialog while debug mode is off and guards DIAGNOSTICS_OPEN_BUG_REPORT sender', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-diag-export-'))
    const targetFile = path.join(tmpDir, 'report.json')
    const showSaveDialogMock = vi.mocked(dialog.showSaveDialog)
    showSaveDialogMock.mockResolvedValueOnce({ canceled: false, filePath: targetFile })

    const openBugReport = vi.fn(async () => ({ ok: true }))
    const controller = makeController({ openBugReport })

    try {
      // Debug mode stays OFF, yet a passive crash event is recorded and exported via saveReportToDialog
      expect(controller.isEnabled()).toBe(false)
      expect(controller.getPassiveCrashCount()).toBe(0)
      controller.record({
        category: 'error',
        event: 'render-process-gone',
        message: 'oom token=topsecret999',
      })
      expect(controller.getPassiveCrashCount()).toBe(1)

      const saveRes = await controller.saveReportToDialog(null)
      expect(saveRes).toEqual({ ok: true, path: targetFile })
      const written = JSON.parse(fs.readFileSync(targetFile, 'utf8')) as {
        enabled: boolean
        recentCrashEvents: Array<{ event: string; message?: string }>
      }
      expect(written.enabled).toBe(false)
      expect(written.recentCrashEvents).toHaveLength(1)
      expect(written.recentCrashEvents[0]?.event).toBe('render-process-gone')
      expect(written.recentCrashEvents[0]?.message).not.toContain('topsecret999')

      // Enable debug mode so the diagnostics window IPC handlers register
      controller.setEnabled(true)
      const diagWin = createdWindows[0]
      expect(diagWin).toBeDefined()
      const openBugHandler = ipcHandlers.get(IPC_CHANNELS.DIAGNOSTICS_OPEN_BUG_REPORT) as (
        event: { sender: unknown },
      ) => Promise<{ ok: boolean; error?: string }>
      expect(openBugHandler).toBeTypeOf('function')

      // Rejects unauthorized senders
      await expect(openBugHandler({ sender: {} })).resolves.toMatchObject({
        ok: false,
        error: 'Unauthorized sender',
      })
      expect(openBugReport).not.toHaveBeenCalled()

      // Accepts the diagnostics window's own webContents
      await expect(openBugHandler({ sender: diagWin.webContents })).resolves.toEqual({ ok: true })
      expect(openBugReport).toHaveBeenCalledTimes(1)

      // Disposing while Save dialog is open aborts writing cleanly
      const abortedTarget = path.join(tmpDir, 'aborted-report.json')
      let resolveDialog!: (value: { canceled: boolean; filePath: string }) => void
      showSaveDialogMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveDialog = resolve
          }),
      )
      const pendingSave = controller.saveReportToDialog(null)
      controller.dispose()
      resolveDialog({ canceled: false, filePath: abortedTarget })
      await expect(pendingSave).resolves.toEqual({
        ok: false,
        error: 'Diagnostics unavailable',
      })
      expect(fs.existsSync(abortedTarget)).toBe(false)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})

describe('DiagnosticsController localization', () => {
  it('localizes diagnostics window title, load query, save dialog, and live language sync', async () => {
    const showSaveDialogMock = vi.mocked(dialog.showSaveDialog)
    showSaveDialogMock.mockResolvedValue({ canceled: true, filePath: '' })

    const controller = makeController({
      getEnvironment: () => ({ ...TEST_ENVIRONMENT, language: 'ja' }),
    })
    const entry = controller.toManagedOverlayEntry()
    expect(entry.syncLanguage).toBeTypeOf('function')

    controller.setEnabled(true)
    const diagWin = createdWindows[0]
    expect(diagWin.options.title).toBe('GBF ACC · 診断ログ')
    expect(diagWin.loadFile).toHaveBeenCalledWith(
      expect.stringContaining('diagnostics.html'),
      { query: { lang: 'ja' } },
    )

    // Mid-load language switch updates the native title immediately and replays after did-finish-load.
    entry.syncLanguage?.('en')
    expect(diagWin.setTitle).toHaveBeenLastCalledWith('GBF ACC · DEBUG DIAGNOSTICS')
    expect(diagWin.webContents.sentMessages).toEqual([])

    diagWin.webContents.emit('did-finish-load')
    expect(diagWin.webContents.sentMessages).toContainEqual({
      channel: IPC_CHANNELS.DIAGNOSTICS_LANGUAGE_CHANGED,
      payload: 'en',
    })

    await controller.saveReportToDialog(null)
    expect(showSaveDialogMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: 'Save diagnostics report' }),
    )

    // Live switch to zh pushes the new language and updates the save dialog title.
    entry.syncLanguage?.('zh')
    expect(diagWin.setTitle).toHaveBeenLastCalledWith('GBF ACC · 诊断日志')
    expect(diagWin.webContents.sentMessages).toContainEqual({
      channel: IPC_CHANNELS.DIAGNOSTICS_LANGUAGE_CHANGED,
      payload: 'zh',
    })

    await controller.saveReportToDialog(null)
    expect(showSaveDialogMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ title: '保存诊断报告' }),
    )

    // Duplicate language switch is a no-op.
    const sendCountBefore = diagWin.webContents.send.mock.calls.length
    entry.syncLanguage?.('zh')
    expect(diagWin.webContents.send).toHaveBeenCalledTimes(sendCountBefore)
  })
})
