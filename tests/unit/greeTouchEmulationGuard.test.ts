import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false },
  BaseWindow: class {},
  BrowserWindow: class {},
  Menu: { buildFromTemplate: vi.fn() },
  View: class {},
  WebContentsView: class {},
  clipboard: { writeText: vi.fn() },
  screen: { getDisplayMatching: vi.fn() },
  systemPreferences: { isSwipeTrackingFromScrollEventsEnabled: vi.fn(() => false) },
}))

import { GameViewController } from '../../src/main/window/gameViewController'

interface FakeCommand {
  method: string
  params?: Record<string, unknown>
}

interface FakeGameView {
  webContents: unknown
  commands: FakeCommand[]
  debuggerApi: { attach: ReturnType<typeof vi.fn>; detach: ReturnType<typeof vi.fn> }
  /** Holds the second CDP command of the next `apply()` open. */
  parkNextEnableCommand: () => void
  parkNextFocusEnableCommand: () => void
  waitUntilParked: () => Promise<void>
  releaseParked: () => void
}

/**
 * Minimal stand-in for the game `WebContents`: only the members the touch-emulation path
 * touches, plus a gate that keeps `apply()` between its two CDP commands.
 */
function createFakeGameView(options: { url: string }): FakeGameView {
  let attached = false
  let releaseParkedCommand: (() => void) | null = null
  let signalParked: (() => void) | null = null
  let parked = Promise.resolve()
  let parkNextEnable = false
  let parkNextFocusEnable = false
  const commands: FakeCommand[] = []

  const debuggerApi = {
    isAttached: (): boolean => attached,
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand: vi.fn((method: string, params?: Record<string, unknown>) => {
      commands.push({ method, params })
      if (parkNextEnable && method === 'Emulation.setEmitTouchEventsForMouse') {
        parkNextEnable = false
        signalParked?.()
        return new Promise<void>((resolve) => {
          releaseParkedCommand = resolve
        })
      }
      if (
        parkNextFocusEnable &&
        method === 'Emulation.setFocusEmulationEnabled' &&
        params?.enabled === true
      ) {
        parkNextFocusEnable = false
        signalParked?.()
        return new Promise<void>((resolve) => {
          releaseParkedCommand = resolve
        })
      }
      return Promise.resolve({})
    }),
  }

  const webContents = {
    isDestroyed: () => false,
    getURL: () => options.url,
    debugger: debuggerApi,
  }

  return {
    webContents,
    commands,
    debuggerApi,
    parkNextEnableCommand: () => {
      parkNextEnable = true
      parked = new Promise<void>((resolve) => {
        signalParked = resolve
      })
    },
    parkNextFocusEnableCommand: () => {
      parkNextFocusEnable = true
      parked = new Promise<void>((resolve) => {
        signalParked = resolve
      })
    },
    waitUntilParked: () => parked,
    releaseParked: () => {
      releaseParkedCommand?.()
      releaseParkedCommand = null
    },
  }
}

function createController(webContents: unknown): GameViewController {
  const controller = new GameViewController({
    partition: 'persist:test',
    preloadDir: 'C:/tmp/gbf-preload',
    initialUrl: 'https://game.granbluefantasy.jp/#result/123',
    callbacks: {
      getMainWindow: () => null,
      getDefaultEntryUrl: () => 'https://game.granbluefantasy.jp/',
      isClosingOrDisposed: () => false,
      getTheme: () => 'light',
      getLanguage: () => 'zh',
      getAlwaysOnTop: () => false,
      getKeepRunningInBackground: () => true,
      getTarouAudioMuted: () => false,
      getTarouSidePanelWebContents: () => null,
      setTarouSidePanelMuted: () => {},
      trackPopupWindow: () => {},
      onGameMetricsChanged: () => {},
      onStateChanged: () => {},
      onSyncVisibility: () => {},
      onUpdateViewBounds: () => {},
    },
  })
  ;(controller as unknown as { gameView: { webContents: unknown } }).gameView = { webContents }
  return controller
}

describe('GameViewController GREE touch emulation guard', () => {
  it('cancels an apply that is still in flight when the switch is turned off', async () => {
    const view = createFakeGameView({ url: 'https://game.granbluefantasy.jp/#result/123' })
    const controller = createController(view.webContents)

    // Start the apply and stop it between its two CDP commands: the controller is now
    // `enabled === true`, `applied === false` — the half-applied state the old guard ignored.
    view.parkNextEnableCommand()
    const enabling = controller.setMobileTouchEmulationEnabled(true)
    await view.waitUntilParked()
    expect(controller.isMobileTouchEmulationApplied()).toBe(false)

    // Turning the switch off (or switching the entry to web/steam) must not early-return just
    // because nothing has been applied yet.
    await controller.setMobileTouchEmulationEnabled(false)

    view.releaseParked()
    await enabling

    expect(controller.isMobileTouchEmulationApplied()).toBe(false)
    expect(view.debuggerApi.detach).not.toHaveBeenCalled()
    expect(view.commands.at(-2)).toEqual({
      method: 'Emulation.setEmitTouchEventsForMouse',
      params: { enabled: false },
    })
    expect(view.commands.at(-1)).toEqual({
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: false },
    })
  })

  it('does nothing on the first navigation of a web/steam session', async () => {
    const view = createFakeGameView({ url: 'https://game.granbluefantasy.jp/#mypage' })
    const controller = createController(view.webContents)

    await controller.setMobileTouchEmulationEnabled(false)

    expect(view.commands).toEqual([])
    expect(view.debuggerApi.attach).not.toHaveBeenCalled()
  })

  it('applies on regular game pages in always mode and clears when downgraded back to auto', async () => {
    const view = createFakeGameView({ url: 'https://game.granbluefantasy.jp/#mypage' })
    const controller = createController(view.webContents)

    await controller.setMobileTouchEmulationMode('auto')
    expect(controller.isMobileTouchEmulationApplied()).toBe(false)
    expect(view.commands).toEqual([])

    await controller.setMobileTouchEmulationMode('always')
    expect(controller.isMobileTouchEmulationApplied()).toBe(true)
    expect(view.commands).toHaveLength(2)

    await controller.setMobileTouchEmulationMode('auto')
    expect(controller.isMobileTouchEmulationApplied()).toBe(false)
    expect(view.debuggerApi.detach).not.toHaveBeenCalled()
    expect(view.commands.at(-2)).toEqual({
      method: 'Emulation.setEmitTouchEventsForMouse',
      params: { enabled: false },
    })
    expect(view.commands.at(-1)).toEqual({
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: false },
    })
  })

  it('cancels an in-flight focus emulation apply when disabled', async () => {
    const view = createFakeGameView({ url: 'https://game.granbluefantasy.jp/#mypage' })
    const controller = createController(view.webContents)

    view.parkNextFocusEnableCommand()
    const enabling = controller.setMobileFocusEmulationEnabled(true)
    await view.waitUntilParked()
    expect(controller.isMobileFocusEmulationApplied()).toBe(false)
    expect(controller.isMobileFocusEmulationActive()).toBe(true)

    await controller.setMobileFocusEmulationEnabled(false)
    expect(controller.isMobileFocusEmulationActive()).toBe(false)

    view.releaseParked()
    await enabling

    expect(controller.isMobileFocusEmulationApplied()).toBe(false)
    expect(view.debuggerApi.detach).not.toHaveBeenCalled()
    expect(view.commands).toEqual([
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } },
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: false } },
    ])
  })
})
