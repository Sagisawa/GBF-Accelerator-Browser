import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, ipcHandlers, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  class MockWebContents extends EE {
    destroyed = false
    sentMessages: Array<{ channel: string; payload: unknown }> = []
    send = vi.fn((channel: string, payload?: unknown) => {
      this.sentMessages.push({ channel, payload })
    })
    isDestroyed(): boolean {
      return this.destroyed
    }
  }

  const windows: Array<MockWindow> = []
  const handlers = new Map<string, unknown>()

  class MockWindow extends EE {
    destroyed = false
    webContents = new MockWebContents()
    setMenuBarVisibility(): void {}
    loadFile = async (): Promise<void> => {}
    loadURL = async (): Promise<void> => {}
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
    constructor() {
      super()
      windows.push(this)
    }
  }

  return { createdWindows: windows, ipcHandlers: handlers, MockBrowserWindow: MockWindow }
})

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.0.0-test',
    isPackaged: false,
    getPath: () => '/tmp',
  },
  BrowserWindow: MockBrowserWindow,
  clipboard: { writeText: vi.fn() },
  dialog: { showSaveDialog: vi.fn(async () => ({ canceled: true })) },
  ipcMain: {
    handle: (channel: string, handler: unknown) => {
      ipcHandlers.set(channel, handler)
    },
  },
}))

import {
  DiagnosticsController,
  type DiagnosticsControllerOptions,
  type DiagnosticsSink,
} from '../../src/main/diagnostics'
import { attachGameWebContentsDiagnostics } from '../../src/main/webContentsDiagnostics'
import { IPC_CHANNELS } from '../../src/shared/ipcChannels'
import type { DiagnosticsEntryInput, DiagnosticsEnvironment } from '../../src/shared/diagnostics'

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
