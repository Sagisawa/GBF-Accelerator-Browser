import { beforeEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, ipcHandlers, MockBrowserWindow } = vi.hoisted(() => {
  const windows: Array<{
    destroyed: boolean
    webContents: { once: () => void; send: () => void; isDestroyed: () => boolean }
    setMenuBarVisibility: () => void
    loadFile: () => Promise<void>
    loadURL: () => Promise<void>
    showInactive: () => void
    once: () => void
    isDestroyed: () => boolean
    destroy: () => void
  }> = []
  const handlers = new Map<string, unknown>()

  class MockWindow {
    destroyed = false
    webContents = {
      once: () => {},
      send: () => {},
      isDestroyed: () => false,
    }
    setMenuBarVisibility(): void {}
    loadFile = async (): Promise<void> => {}
    loadURL = async (): Promise<void> => {}
    showInactive(): void {}
    once(): void {}
    isDestroyed(): boolean {
      return this.destroyed
    }
    destroy(): void {
      this.destroyed = true
    }
    constructor() {
      windows.push(this as never)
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

import { DiagnosticsController } from '../../src/main/diagnostics'
import type { DiagnosticsEnvironment } from '../../src/shared/diagnostics'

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

function makeController(): DiagnosticsController {
  return new DiagnosticsController({
    preloadDir: '/tmp/preload',
    rendererDir: '/tmp/renderer',
    getEnvironment: () => TEST_ENVIRONMENT,
    openGameDevTools: () => true,
  })
}

beforeEach(() => {
  createdWindows.length = 0
  ipcHandlers.clear()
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
