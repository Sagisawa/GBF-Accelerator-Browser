import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  isPackaged: false,
  systemSwipeEnabled: true,
  activeListener: null as ((gesture: import('../../src/main/macClipHelper').MacScrollSwipeGesture) => void) | null,
  monitorDisposedCount: 0,
  monitorStartCount: 0,
  overlayStates: new WeakMap<object, import('../../src/main/macClipHelper').MacSwipeOverlayState>(),
  removedOverlayCalls: [] as Array<{ win: object | null; fallbackWinNum?: number }>,
  windowNumbers: new WeakMap<object, number>(),
  createdWebContents: [] as Array<Record<string, unknown>>,
}))

vi.mock('electron', () => {
  class MockView {
    addChildView = vi.fn()
    removeChildView = vi.fn()
    setBounds = vi.fn()
    setVisible = vi.fn()
    getBounds = vi.fn(() => ({ x: 0, y: 38, width: 785, height: 700 }))
  }
  class MockWebContentsView {
    webContents: Record<string, unknown>
    constructor() {
      const handlers = new Map<string, Array<(...args: unknown[]) => void>>()
      const wc: Record<string, unknown> = {
        id: state.createdWebContents.length + 1,
        isDestroyed: vi.fn(() => Boolean(wc._destroyed)),
        isFocused: vi.fn(() => true),
        getURL: vi.fn(() => 'https://game.granbluefantasy.jp/#mypage'),
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        loadURL: vi.fn(() => Promise.resolve()),
        on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
          const list = handlers.get(event) ?? []
          list.push(cb)
          handlers.set(event, list)
        }),
        emit: (event: string, ...args: unknown[]) => {
          for (const cb of handlers.get(event) ?? []) {
            cb(...args)
          }
        },
        navigationHistory: {
          canGoToOffset: vi.fn(() => true),
          goToOffset: vi.fn(),
          getActiveIndex: vi.fn(() => 1),
          getEntryAtIndex: vi.fn(() => ({ url: 'https://game.granbluefantasy.jp/#quest' })),
          canGoBack: vi.fn(() => true),
          goBack: vi.fn(),
          canGoForward: vi.fn(() => true),
          goForward: vi.fn(),
        },
      }
      state.createdWebContents.push(wc)
      this.webContents = wc
    }
    setBackgroundColor = vi.fn()
    setBounds = vi.fn()
    setVisible = vi.fn()
  }
  return {
    app: {
      get isPackaged() {
        return state.isPackaged
      },
    },
    BaseWindow: class {},
    BrowserWindow: class {},
    Menu: { buildFromTemplate: vi.fn() },
    View: MockView,
    WebContentsView: MockWebContentsView,
    clipboard: { writeText: vi.fn() },
    screen: { getDisplayMatching: vi.fn() },
    systemPreferences: {
      isSwipeTrackingFromScrollEventsEnabled: vi.fn(() => state.systemSwipeEnabled),
    },
  }
})

vi.mock('../../src/main/macClipHelper', () => ({
  MacViewClipper: class {
    captureBeforeMount = vi.fn()
    sync = vi.fn()
    reset = vi.fn()
  },
  registerMacScrollSwipeListener: vi.fn((cb: (g: import('../../src/main/macClipHelper').MacScrollSwipeGesture) => void) => {
    state.monitorStartCount += 1
    state.activeListener = cb
    return () => {
      state.monitorDisposedCount += 1
      if (state.activeListener === cb) {
        state.activeListener = null
      }
    }
  }),
  getMacWindowNumber: vi.fn((win: object | null) =>
    win ? (state.windowNumbers.get(win) ?? null) : null,
  ),
  syncMacSwipeOverlayState: vi.fn(
    (win: object | null, overlayState: import('../../src/main/macClipHelper').MacSwipeOverlayState) => {
      if (win) {
        state.overlayStates.set(win, overlayState)
      }
    },
  ),
  removeMacSwipeOverlay: vi.fn((win: object | null, fallbackWinNum?: number) => {
    if (win) {
      state.overlayStates.delete(win)
    }
    state.removedOverlayCalls.push({ win, fallbackWinNum })
  }),
}))

import type { BaseWindow, WebContents } from 'electron'
import type { MacScrollSwipeGesture } from '../../src/main/macClipHelper'
import {
  handleTrackpadSwipeGesture,
  isSystemSwipeBetweenPagesEnabled,
  registerTrackpadSwipeTarget,
  resetTrackpadSwipeRouterForTests,
  syncTrackpadSwipeTargetOverlay,
} from '../../src/main/macTrackpadSwipeBack'
import { GameViewController } from '../../src/main/window/gameViewController'

function makeSwipeGesture(over: Partial<MacScrollSwipeGesture> = {}): MacScrollSwipeGesture {
  return {
    sumX: 164,
    sumY: -4,
    samples: 14,
    durationMs: 220,
    closedByMomentum: false,
    cancelled: false,
    ...over,
  }
}

function makeFakeWebContents(opts?: {
  focused?: boolean
  canBack?: boolean
  canForward?: boolean
  url?: string
}) {
  const canBack = opts?.canBack ?? true
  const canForward = opts?.canForward ?? true
  const url = opts?.url ?? 'https://game.granbluefantasy.jp/#mypage'
  const goToOffset = vi.fn()
  const goBack = vi.fn()
  const goForward = vi.fn()
  const wc = {
    isDestroyed: vi.fn(() => false),
    isFocused: vi.fn(() => opts?.focused ?? true),
    getURL: vi.fn(() => url),
    navigationHistory: {
      canGoToOffset: vi.fn((offset: number) => (offset === -1 ? canBack : canForward)),
      goToOffset,
      getActiveIndex: vi.fn(() => 1),
      getEntryAtIndex: vi.fn(() => ({ url: 'https://game.granbluefantasy.jp/#quest' })),
      canGoBack: vi.fn(() => canBack),
      goBack,
      canGoForward: vi.fn(() => canForward),
      goForward,
    },
  }
  return { wc: wc as unknown as WebContents, goToOffset, goBack, goForward }
}

const originalPlatform = process.platform

describe('macTrackpadSwipeBack wiring & target router', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    state.isPackaged = false
    state.systemSwipeEnabled = true
    state.activeListener = null
    state.monitorDisposedCount = 0
    state.monitorStartCount = 0
    state.removedOverlayCalls.length = 0
    state.createdWebContents.length = 0
    resetTrackpadSwipeRouterForTests()
  })

  afterEach(() => {
    resetTrackpadSwipeRouterForTests()
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    vi.restoreAllMocks()
  })

  it('navigates back and forward, isolates per-target cooldowns, and records diagnostics', () => {
    const targetA = makeFakeWebContents()
    const targetB = makeFakeWebContents()
    const events: Array<{ event: string; message?: string; data?: Record<string, unknown> }> = []
    const sink = Object.assign(
      (entry: { event: string; message?: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )

    handleTrackpadSwipeGesture(makeSwipeGesture({ sumX: 160 }), {
      targetId: 'target-a',
      getWebContents: () => targetA.wc,
      getConfig: () => ({ enabled: true, backDirection: 'left' }),
      getDiagnostics: () => sink,
    })
    expect(targetA.goToOffset).toHaveBeenCalledWith(-1)

    // Second gesture on target-a inside cooldown is blocked, while target-b can still navigate.
    handleTrackpadSwipeGesture(makeSwipeGesture({ sumX: -160 }), {
      targetId: 'target-a',
      getWebContents: () => targetA.wc,
      getConfig: () => ({ enabled: true, backDirection: 'left' }),
      getDiagnostics: () => sink,
    })
    expect(targetA.goToOffset).toHaveBeenCalledTimes(1)

    handleTrackpadSwipeGesture(makeSwipeGesture({ sumX: -160 }), {
      targetId: 'target-b',
      getWebContents: () => targetB.wc,
      getConfig: () => ({ enabled: true, backDirection: 'left' }),
      getDiagnostics: () => sink,
    })
    expect(targetB.goToOffset).toHaveBeenCalledWith(1)

    expect(events.map((e) => e.data?.reason)).toEqual([null, 'cooldown', null])
  })

  it('records history blockers (cannot-go-back) to diagnostics instead of navigating', () => {
    const target = makeFakeWebContents({ canBack: false })
    const events: Array<{ message?: string; data?: Record<string, unknown> }> = []
    const sink = Object.assign(
      (entry: { message?: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )

    handleTrackpadSwipeGesture(makeSwipeGesture({ sumX: 160 }), {
      targetId: 'target-empty',
      getWebContents: () => target.wc,
      getConfig: () => ({ enabled: true, backDirection: 'left' }),
      getDiagnostics: () => sink,
    })

    expect(target.goToOffset).not.toHaveBeenCalled()
    expect(events).toHaveLength(1)
    expect(events[0]?.message).toBe('ignore: cannot-go-back')
    expect(events[0]?.data?.reason).toBe('cannot-go-back')
  })

  it('routes gestures strictly to the matching windowNumber and enforces game bounds', () => {
    const winMain = { isDestroyed: () => false } as unknown as BaseWindow
    const winCompanion = { isDestroyed: () => false } as unknown as BaseWindow
    state.windowNumbers.set(winMain, 101)
    state.windowNumbers.set(winCompanion, 202)

    const mainWc = makeFakeWebContents({ focused: true })
    const companionWc = makeFakeWebContents({ focused: true })
    const mainDiagEvents: unknown[] = []
    const mainSink = Object.assign((e: unknown) => mainDiagEvents.push(e), { isEnabled: () => true })
    const companionDiagEvents: Array<{ data?: Record<string, unknown> }> = []
    const companionSink = Object.assign(
      (e: { data?: Record<string, unknown> }) => companionDiagEvents.push(e),
      { isEnabled: () => true },
    )

    let mainConfigEnabled = true
    const disposeMain = registerTrackpadSwipeTarget({
      id: 'main:1',
      getWindow: () => winMain,
      getWebContents: () => mainWc.wc,
      getGameBounds: () => ({ x: 0, y: 38, width: 785, height: 700 }),
      isGameVisible: () => true,
      getConfig: () => ({ enabled: mainConfigEnabled, backDirection: 'left' }),
      getDiagnostics: () => mainSink,
    })
    const disposeCompanion = registerTrackpadSwipeTarget({
      id: 'companion:1',
      getWindow: () => winCompanion,
      getWebContents: () => companionWc.wc,
      getGameBounds: () => ({ x: 0, y: 34, width: 360, height: 740 }),
      isGameVisible: () => true,
      getConfig: () => ({ enabled: true, backDirection: 'left' }),
      getDiagnostics: () => companionSink,
    })

    expect(state.monitorStartCount).toBe(1)
    expect(state.activeListener).not.toBeNull()

    // Gesture over an unrelated window (e.g. detached tool panel) is dropped silently.
    state.activeListener!(makeSwipeGesture({ windowNumber: 999, locationX: 100, locationY: 100 }))
    expect(mainWc.goToOffset).not.toHaveBeenCalled()
    expect(companionWc.goToOffset).not.toHaveBeenCalled()
    expect(mainDiagEvents).toHaveLength(0)

    // Gesture over the inline right sidebar (x >= 785) in main window is outside-game-view.
    state.activeListener!(makeSwipeGesture({ windowNumber: 101, locationX: 820, locationY: 200 }))
    expect(mainWc.goToOffset).not.toHaveBeenCalled()
    expect(mainDiagEvents).toHaveLength(1)

    // Gesture inside companion window game bounds navigates companion ONLY, never touching main.
    state.activeListener!(makeSwipeGesture({ windowNumber: 202, locationX: 180, locationY: 200 }))
    expect(companionWc.goToOffset).toHaveBeenCalledWith(-1)
    expect(mainWc.goToOffset).not.toHaveBeenCalled()

    // Gesture inside main window game bounds navigates main.
    state.activeListener!(makeSwipeGesture({ windowNumber: 101, locationX: 300, locationY: 200 }))
    expect(mainWc.goToOffset).toHaveBeenCalledWith(-1)

    // Disposing companion while main is still enabled keeps the native monitor active;
    // disabling/disposing the last active target detaches it completely.
    disposeCompanion()
    expect(state.monitorDisposedCount).toBe(0)
    expect(state.activeListener).not.toBeNull()
    mainConfigEnabled = false
    disposeMain()
    expect(state.monitorDisposedCount).toBe(1)
    expect(state.activeListener).toBeNull()
  })

  it('fresh=true bypasses the system-preference cache for Settings UI checks', () => {
    state.systemSwipeEnabled = true
    expect(isSystemSwipeBetweenPagesEnabled(false)).toBe(true)
    state.systemSwipeEnabled = false
    expect(isSystemSwipeBetweenPagesEnabled(false)).toBe(true)
    expect(isSystemSwipeBetweenPagesEnabled(true)).toBe(false)
  })

  it('re-attaches trackpad swipe after GameViewController recreates a destroyed WebContents and detaches on release', async () => {
    const winMain = {
      isDestroyed: () => false,
      contentView: { addChildView: vi.fn() },
    } as unknown as BaseWindow
    state.windowNumbers.set(winMain, 303)

    let closing = false
    const ctrl = new GameViewController({
      partition: 'persist:gbf-test',
      preloadDir: '/tmp',
      initialUrl: 'https://game.granbluefantasy.jp/',
      callbacks: {
        getMainWindow: () => winMain,
        getDefaultEntryUrl: () => 'https://game.granbluefantasy.jp/',
        isClosingOrDisposed: () => closing,
        getTheme: () => 'light',
        getLanguage: () => 'zh',
        getTrackpadSwipeConfig: () => ({ enabled: true, backDirection: 'left' }),
        getAlwaysOnTop: () => false,
        getKeepRunningInBackground: () => true,
        getTarouAudioMuted: () => false,
        getTarouSidePanelWebContents: () => null,
        setTarouSidePanelMuted: vi.fn(),
        trackPopupWindow: vi.fn(),
        onGameMetricsChanged: vi.fn(),
        onUpdateViewBounds: vi.fn(),
        onSyncVisibility: vi.fn(),
        onStateChanged: vi.fn(),
      },
    })

    expect(state.activeListener).not.toBeNull()

    ctrl.mountGameView('https://game.granbluefantasy.jp/')
    const firstWc = state.createdWebContents[0] as {
      _destroyed?: boolean
      emit: (ev: string) => void
    }
    firstWc._destroyed = true
    firstWc.emit('destroyed')

    // After destroyed, the target was released; setImmediate recreates the view and re-attaches.
    expect(state.activeListener).toBeNull()
    await new Promise((resolve) => setImmediate(resolve))
    expect(state.createdWebContents).toHaveLength(2)
    expect(state.activeListener).not.toBeNull()

    // Explicit release (e.g. WindowManager.dispose) detaches even before wc is destroyed.
    closing = true
    ctrl.releaseTrackpadSwipe()
    expect(state.activeListener).toBeNull()
  })

  it('syncs native CALayer overlay bounds, focus, history capability, direction, theme, and cleanup', () => {
    let winAlive = true
    const win = { isDestroyed: () => !winAlive } as unknown as BaseWindow
    state.windowNumbers.set(win, 404)

    let canBack = true
    let canForward = false
    let focused = true
    const fake = makeFakeWebContents({ canBack, canForward })
    // Make dynamic getters reflect updated flags
    ;(fake.wc.navigationHistory as unknown as Record<string, unknown>).canGoToOffset = (
      offset: number,
    ) => (offset === -1 ? canBack : canForward)
    ;(fake.wc.navigationHistory as unknown as Record<string, unknown>).canGoBack = () => canBack
    ;(fake.wc.navigationHistory as unknown as Record<string, unknown>).canGoForward = () =>
      canForward
    ;(fake.wc as unknown as Record<string, unknown>).isFocused = () => focused

    let visible = true
    let bounds = { x: 10, y: 38, width: 785, height: 700 }
    let direction: 'left' | 'right' = 'left'
    let theme: 'light' | 'dark' = 'light'

    const dispose = registerTrackpadSwipeTarget({
      id: 'overlay-test',
      getWindow: () => (winAlive ? win : null),
      getWebContents: () => fake.wc,
      getGameBounds: () => bounds,
      isGameVisible: () => visible,
      getConfig: () => ({ enabled: true, backDirection: direction }),
      getTheme: () => theme,
    })

    expect(state.overlayStates.get(win)).toEqual({
      enabled: true,
      x: 10,
      y: 38,
      width: 785,
      height: 700,
      canGoBack: true,
      canGoForward: false,
      backDirectionSign: 1,
      isDark: false,
    })

    canBack = false
    canForward = true
    direction = 'right'
    theme = 'dark'
    bounds = { x: 0, y: 38, width: 900, height: 740 }
    syncTrackpadSwipeTargetOverlay('overlay-test')

    expect(state.overlayStates.get(win)).toEqual({
      enabled: true,
      x: 0,
      y: 38,
      width: 900,
      height: 740,
      canGoBack: false,
      canGoForward: true,
      backDirectionSign: -1,
      isDark: true,
    })

    // Blurring gameView disables the indicator immediately so it never fires without navigation.
    focused = false
    syncTrackpadSwipeTargetOverlay('overlay-test')
    expect(state.overlayStates.get(win)?.enabled).toBe(false)

    focused = true
    visible = false
    syncTrackpadSwipeTargetOverlay('overlay-test')
    expect(state.overlayStates.get(win)?.enabled).toBe(false)

    // Disposing after window destruction still forwards the cached windowNumber for native cleanup.
    winAlive = false
    dispose()
    expect(state.removedOverlayCalls).toContainEqual({ win: null, fallbackWinNum: 404 })
  })
})
