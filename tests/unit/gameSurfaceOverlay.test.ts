import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  createdWindows,
  MockOverlayBrowserWindow,
  cursorState,
  macMouseListeners,
  macDragListeners,
  winCursorWatchState,
} = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: InstanceType<typeof MockWindow>[] = []

  class MockWC extends EE {
    private destroyed = false
    send = vi.fn()
    sendInputEvent = vi.fn()
    setBackgroundThrottling = vi.fn()
    isDestroyed = (): boolean => this.destroyed
    destroyMock(): void {
      this.destroyed = true
    }
  }

  class MockWindow extends EE {
    readonly options: Record<string, unknown>
    readonly webContents = new MockWC()
    private destroyed = false
    private visible = false
    minimized = false
    private alwaysOnTop = false
    private bounds = { x: 0, y: 0, width: 0, height: 0 }

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn((flag: boolean) => {
      this.alwaysOnTop = flag
    })
    isAlwaysOnTop = vi.fn(() => this.alwaysOnTop)
    moveTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...rect }
    })
    showInactive = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    isFocused = vi.fn(() => true)
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      this.visible = options.show !== false
      windows.push(this)
    }

    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => this.visible
    isMinimized = (): boolean => this.minimized
    getBounds = () => ({ ...this.bounds })
  }

  const cursor = { x: 0, y: 0 }
  const listeners = new Set<() => void>()
  const dragListeners = new Set<(isMouseUp: boolean) => void>()
  const winWatch = {
    enabled: false,
    listenersByWin: new Map<unknown, Set<() => void>>(),
    emit: (win: unknown) => {
      const set = winWatch.listenersByWin.get(win)
      if (!set) return
      for (const cb of Array.from(set)) cb()
    },
  }

  return {
    createdWindows: windows,
    MockOverlayBrowserWindow: MockWindow,
    cursorState: cursor,
    macMouseListeners: listeners,
    macDragListeners: dragListeners,
    winCursorWatchState: winWatch,
  }
})

vi.mock('../../src/main/winSnapHelper', () => ({
  registerWinCursorMoveListener: vi.fn((win: unknown, listener: () => void) => {
    if (!winCursorWatchState.enabled || !win) return null
    let set = winCursorWatchState.listenersByWin.get(win)
    if (!set) {
      set = new Set<() => void>()
      winCursorWatchState.listenersByWin.set(win, set)
    }
    set.add(listener)
    return () => {
      set!.delete(listener)
      if (set!.size === 0) winCursorWatchState.listenersByWin.delete(win)
    }
  }),
}))

vi.mock('../../src/main/macClipHelper', () => ({
  setMacWindowAcceptsMouseMoved: vi.fn(),
  setMacWindowExcludedFromWindowsMenu: vi.fn(),
  registerMacMouseMoveListener: vi.fn((listener: () => void) => {
    macMouseListeners.add(listener)
    return () => macMouseListeners.delete(listener)
  }),
  registerMacMouseDragListener: vi.fn((listener: (isMouseUp: boolean) => void) => {
    macDragListeners.add(listener)
    return () => macDragListeners.delete(listener)
  }),
  isMacPrimaryMouseButtonPressed: vi.fn(() => false),
}))

vi.mock('electron', () => ({
  BrowserWindow: MockOverlayBrowserWindow,
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getCursorScreenPoint: () => ({ x: cursorState.x, y: cursorState.y }),
  },
}))

import { GameSurfaceOverlay } from '../../src/main/gameSurfaceOverlay'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST } from '../../src/shared/bookmarks'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'

afterEach(() => {
  vi.useRealTimers()
  createdWindows.length = 0
  macMouseListeners.clear()
  macDragListeners.clear()
  winCursorWatchState.enabled = false
  winCursorWatchState.listenersByWin.clear()
  vi.clearAllMocks()
})

const CLIP_BOUNDS = { x: 100, y: 50, width: 400, height: 600 }
const GESTURE_FRAME = {
  visible: true,
  points: [
    { x: 10, y: 10 },
    { x: 100, y: 10 },
  ],
  pattern: 'R',
  arrowsText: '→',
  actionLabel: '前进',
  matched: true,
  trailColor: '#38bdf8',
  trailWidth: 3,
  showTrail: true,
  showHint: true,
}

describe('GameSurfaceOverlay', () => {
  it('handles independent visibility, single-layer hide cleanup, and dynamic throttling/raise', () => {
    vi.useFakeTimers()
    const onBookmarkInteractiveReset = vi.fn()
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
      onBookmarkInteractiveReset,
    })

    try {
      surface.init(parent)
      const bookmarkState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      const ballState = createDefaultFloatingBallState()

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bookmarkState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(createdWindows).toHaveLength(2)
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')

      // While idle (gesture not visible), background throttling stays enabled.
      expect(win.webContents.setBackgroundThrottling).not.toHaveBeenCalledWith(false)

      // Bookmark hidden (e.g. GBF modal overlay) while floating ball remains visible:
      // shared window stays visible, bookmark resets hover/index and sends overlayVisible: false.
      surface.bookmarks.setInteractive(true)
      win.hide.mockClear()
      win.webContents.send.mockClear()
      surface.bookmarks.syncLayout({ visible: false, clipBounds: null, state: bookmarkState })
      expect(win.hide).not.toHaveBeenCalled()
      expect(win.isVisible()).toBe(true)
      expect(onBookmarkInteractiveReset).toHaveBeenCalledTimes(1)
      expect(win.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ overlayVisible: false, topSafeInsetPx: 34 }),
      )

      // Initial pull state helpers explicitly carry overlayVisible matching live layer visibility.
      expect(surface.bookmarks.getCurrentOverlayState()?.overlayVisible).toBe(false)
      expect(surface.floatingBall.getCurrentSnapshot()?.overlayVisible).toBe(true)

      // Showing gesture disables throttling & raises if parent focused; hiding restores throttling.
      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      expect(win.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)
      expect(win.moveTop).toHaveBeenCalledTimes(1)
      expect(win.isVisible()).toBe(true)

      surface.gesture.hideImmediate()
      expect(win.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)
      expect(win.isVisible()).toBe(true) // floating ball keeps host visible

      // Hiding the last visible layer hides the shared host window.
      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(win.hide).toHaveBeenCalledTimes(1)
    } finally {
      surface.dispose()
    }
  })

  it('arbitrates interactive state across layers and short-circuits during active gesture drawing', () => {
    const originalPlatform = process.platform
    try {
      for (const plat of ['win32', 'darwin'] as const) {
        Object.defineProperty(process, 'platform', { value: plat, configurable: true })
        const onBookmarkInteractiveReset = vi.fn()
        const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
        const surface = new GameSurfaceOverlay({
          preloadDir: plat === 'darwin' ? '/app/preload' : 'C:/app/preload',
          rendererDir: plat === 'darwin' ? '/app/renderer' : 'C:/app/renderer',
          onBookmarkInteractiveReset,
        })

        try {
          surface.init(parent)
          const bmState = {
            list: DEFAULT_BOOKMARK_LIST,
            config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
          }
          const ballState = createDefaultFloatingBallState()
          ballState.balls[0].position = { xRatio: 0.5, yRatio: 0.5 }

          surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
          surface.floatingBall.syncLayout({
            visible: true,
            clipBounds: CLIP_BOUNDS,
            state: ballState,
            theme: 'light',
            language: 'zh',
          })
          const win = createdWindows[createdWindows.length - 1]!
          win.webContents.emit('did-finish-load')

          // Bookmark interactive stays armed even if floating ball reports false.
          surface.bookmarks.setInteractive(true)
          surface.floatingBall.setInteractive(false)
          expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

          // Floating ball dragging suppresses bookmark interactive state.
          surface.floatingBall.setInteractionActive(true)
          expect(onBookmarkInteractiveReset).toHaveBeenCalledTimes(1)
          expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

          // Active gesture drawing forcibly drops interactive state so WM_RBUTTONUP never gets stolen.
          const expectedIgnoreArgs =
            plat === 'darwin' ? ([true, { forward: true }] as const) : ([true] as const)
          surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
          expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(...expectedIgnoreArgs)
          surface.bookmarks.setInteractive(true)
          surface.floatingBall.setInteractive(true)
          expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(...expectedIgnoreArgs)

          // Fading restores normal arbitration immediately.
          surface.gesture.fadeOut(GESTURE_FRAME)
          surface.bookmarks.setInteractive(true)
          expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
        } finally {
          surface.dispose()
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('implements win32 hybrid silent click-through without out-of-order mouseLeave or resync loops', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    const onBookmarkInteractiveReset = vi.fn()
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
      onBookmarkInteractiveReset,
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      const ballState = createDefaultFloatingBallState()
      // Place ball adjacent to the left bookmark strip so cursor can slide directly into it.
      ballState.balls[0].position = { xRatio: 0.4, yRatio: 0.5 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      // Must always use plain setIgnoreMouseEvents(true) without { forward: true } on win32.
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

      const ballPos = surface.floatingBall.getCurrentSnapshot()!.balls[0].pixelPos
      win.webContents.send.mockClear()
      win.webContents.sendInputEvent.mockClear()

      // 1. Central game area produces ZERO IPC and ZERO sendInputEvent.
      cursorState.x = CLIP_BOUNDS.x + 260
      cursorState.y = CLIP_BOUNDS.y + 100
      winCursorWatchState.emit(parent)
      expect(win.webContents.send).not.toHaveBeenCalled()
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()

      // 2. Top safe inset (y < 34) above bookmark strip produces ZERO IPC.
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 10
      winCursorWatchState.emit(parent)
      expect(win.webContents.send).not.toHaveBeenCalled()

      // 3. Entering left bookmark zone sends IPC move (zero sendInputEvent).
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 100
      winCursorWatchState.emit(parent)
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(win.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 10,
        y: 100,
      })

      // 4. Moving from bookmark zone straight onto floating ball sends IPC leave and arms interactive.
      win.webContents.send.mockClear()
      cursorState.x = CLIP_BOUNDS.x + ballPos.x + 20
      cursorState.y = CLIP_BOUNDS.y + ballPos.y + 20
      winCursorWatchState.emit(parent)
      expect(win.webContents.send).toHaveBeenCalledWith('bookmark:overlayCursor', { type: 'leave' })
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: ballPos.x + 20,
        y: ballPos.y + 20,
      })

      // 5. Sliding from ball directly into bookmark hot zone sends mouseMove (NOT mouseLeave)
      //    before disarming, then forwards IPC move so no out-of-order mouseLeave closes bookmarks.
      win.webContents.send.mockClear()
      win.webContents.sendInputEvent.mockClear()
      cursorState.x = CLIP_BOUNDS.x + 20
      cursorState.y = CLIP_BOUNDS.y + 120
      winCursorWatchState.emit(win)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: 20,
        y: 120,
      })
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(win.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 20,
        y: 120,
      })

      // 6. Bookmark interactive state is NOT auto-disarmed by main-hit-test leaving the ball.
      surface.bookmarks.setInteractive(true)
      win.setIgnoreMouseEvents.mockClear()
      cursorState.x = CLIP_BOUNDS.x + 260
      cursorState.y = CLIP_BOUNDS.y + 120
      winCursorWatchState.emit(win)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()

      // 7. Unfocused force-disarm outside bounds resets both layers + sends both leave signals.
      parent.isFocused.mockReturnValue(false)
      win.webContents.send.mockClear()
      win.webContents.sendInputEvent.mockClear()
      onBookmarkInteractiveReset.mockClear()
      cursorState.x = CLIP_BOUNDS.x - 40
      cursorState.y = CLIP_BOUNDS.y + 120
      winCursorWatchState.emit(parent)
      expect(onBookmarkInteractiveReset).toHaveBeenCalledTimes(1)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(win.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'leave',
      })
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // 8. Disarming from renderer does NOT trigger an automatic resync re-arm loop.
      win.setIgnoreMouseEvents.mockClear()
      cursorState.x = CLIP_BOUNDS.x + ballPos.x + 20
      cursorState.y = CLIP_BOUNDS.y + ballPos.y + 20
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      surface.floatingBall.setInteractive(false)
      await Promise.resolve()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('keeps bookmark interactive and skips macOS drag listener when hovering bookmarks on darwin', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })

    try {
      surface.init(parent)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      const ballState = createDefaultFloatingBallState()
      ballState.balls[0].position = { xRatio: 0.9, yRatio: 0.8 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')

      // Bookmark interactive stays armed on macOS mouseMove over non-ball area, and no drag listener mounts.
      surface.bookmarks.setInteractive(true)
      win.setIgnoreMouseEvents.mockClear()
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 100
      for (const listener of Array.from(macMouseListeners)) listener()
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
      expect(macDragListeners.size).toBe(0)

      // Leaving bounds while focused routes floatingBall hit=false without wiping bookmarkInteractive directly.
      cursorState.x = CLIP_BOUNDS.x - 20
      cursorState.y = CLIP_BOUNDS.y + 100
      for (const listener of Array.from(macMouseListeners)) listener()
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // Leaving bounds while unfocused force-disarms cleanly.
      parent.isFocused = vi.fn(() => false) as never
      surface.bookmarks.setInteractive(true)
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 100
      for (const listener of Array.from(macMouseListeners)) listener()
      cursorState.x = CLIP_BOUNDS.x - 20
      for (const listener of Array.from(macMouseListeners)) listener()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('pushes hidden floating-ball snapshot when hiding with clipBounds: null while bookmarks remain visible', () => {
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })

    try {
      surface.init(parent)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      const ballState = createDefaultFloatingBallState()

      // Case A: hiding floating ball BEFORE did-finish-load drops stale visible pendingSnapshot.
      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(surface.floatingBall.getCurrentSnapshot()?.overlayVisible).toBe(true)

      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: { ...ballState, enabled: false },
        theme: 'dark',
        language: 'zh',
      })
      expect(surface.floatingBall.getCurrentSnapshot()?.overlayVisible).toBe(false)
      expect(surface.floatingBall.getCurrentSnapshot()?.balls).toEqual([])

      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      expect(win.webContents.send).toHaveBeenCalledWith(
        'floatingBall:overlaySnapshot',
        expect.objectContaining({ overlayVisible: false, balls: [] }),
      )

      // Case B: hiding floating ball while ready & bookmarks still visible pushes overlayVisible: false.
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      win.webContents.send.mockClear()
      win.hide.mockClear()

      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: {
          ...ballState,
          balls: ballState.balls.map((b) => ({ ...b, displayMode: 'toolbar' as const })),
        },
        theme: 'dark',
        language: 'zh',
      })
      expect(win.hide).not.toHaveBeenCalled()
      expect(win.isVisible()).toBe(true)
      expect(win.webContents.send).toHaveBeenCalledWith(
        'floatingBall:overlaySnapshot',
        expect.objectContaining({ overlayVisible: false, balls: [] }),
      )
    } finally {
      surface.dispose()
    }
  })

  it('re-hides recreated host after gesture-only crash, recycles after fadeOut release, and keeps pushState cached', () => {
    vi.useFakeTimers()
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })

    try {
      surface.init(parent)
      // 1. Gesture-only render-process-gone crash must NOT leave an empty visible host window.
      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      const firstWin = createdWindows[1]!
      firstWin.webContents.emit('did-finish-load')
      expect(firstWin.isVisible()).toBe(true)

      firstWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      const recreatedWin = createdWindows[createdWindows.length - 1]!
      expect(recreatedWin).not.toBe(firstWin)
      recreatedWin.webContents.emit('did-finish-load')
      expect(recreatedWin.isVisible()).toBe(false)

      // 2. Calling gesture.releaseIfHidden() during 135ms fadeOut clears keep-warm so fade completion recycles.
      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      surface.gesture.fadeOut(GESTURE_FRAME)
      expect(surface.gesture.releaseIfHidden()).toBe(false)
      expect(recreatedWin.destroy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(150)
      expect(recreatedWin.destroy).toHaveBeenCalledTimes(1)

      // 3. bookmarks.pushState updates cached overlay state for getCurrentOverlayState and crash replay.
      const initialBmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: initialBmState })
      const thirdWin = createdWindows[createdWindows.length - 1]!
      thirdWin.webContents.emit('did-finish-load')

      const updatedBmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'right' as const },
      }
      surface.bookmarks.pushState(updatedBmState)
      expect(surface.bookmarks.getCurrentOverlayState()?.config.position).toBe('right')
    } finally {
      surface.dispose()
    }
  })

  it('never calls showInactive or sends redundant gesture frames when minimizing with a single visible layer', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const bmState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
    }
    const ballState = createDefaultFloatingBallState()

    try {
      for (const layer of ['bookmarks', 'floatingBall'] as const) {
        const parent = new MockOverlayBrowserWindow({})
        const surface = new GameSurfaceOverlay({
          preloadDir: '/app/preload',
          rendererDir: '/app/renderer',
        })
        try {
          surface.init(parent as unknown as Electron.BrowserWindow)
          const showLayer = (): void => {
            if (layer === 'bookmarks') {
              surface.bookmarks.syncLayout({
                visible: true,
                clipBounds: CLIP_BOUNDS,
                state: bmState,
              })
            } else {
              surface.floatingBall.syncLayout({
                visible: true,
                clipBounds: CLIP_BOUNDS,
                state: ballState,
                theme: 'dark',
                language: 'zh',
              })
            }
          }
          const hideLayer = (): void => {
            if (layer === 'bookmarks') {
              surface.bookmarks.syncLayout({
                visible: false,
                clipBounds: null,
                state: bmState,
              })
            } else {
              surface.floatingBall.syncLayout({
                visible: false,
                clipBounds: null,
                state: ballState,
                theme: 'dark',
                language: 'zh',
              })
            }
          }

          showLayer()
          const win = createdWindows[createdWindows.length - 1]!
          win.webContents.emit('did-finish-load')
          expect(win.isVisible()).toBe(true)

          // AppKit hides the child overlay before emitting `minimize` on the parent.
          parent.minimized = true
          ;(win as unknown as { visible: boolean }).visible = false
          win.showInactive.mockClear()
          win.hide.mockClear()
          win.webContents.send.mockClear()

          surface.gesture.hideImmediate()
          hideLayer()

          expect(win.showInactive).not.toHaveBeenCalled()
          expect(win.hide).toHaveBeenCalledTimes(1)
          expect(
            win.webContents.send.mock.calls.filter(([channel]) => channel === 'gesture:overlayFrame'),
          ).toHaveLength(0)
          expect(parent.minimized).toBe(true)

          // After parent restores, the layer shows again normally.
          parent.minimized = false
          win.showInactive.mockClear()
          showLayer()
          expect(win.showInactive).toHaveBeenCalledTimes(1)
          expect(win.isVisible()).toBe(true)
        } finally {
          surface.dispose()
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('never calls showInactive during minimize or hide with both layers visible and recovers on restore', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const bmState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
    }
    const ballState = createDefaultFloatingBallState()

    try {
      for (const mode of ['minimize', 'hide'] as const) {
        const parent = new MockOverlayBrowserWindow({})
        const surface = new GameSurfaceOverlay({
          preloadDir: '/app/preload',
          rendererDir: '/app/renderer',
        })
        try {
          surface.init(parent as unknown as Electron.BrowserWindow)
          surface.bookmarks.syncLayout({
            visible: true,
            clipBounds: CLIP_BOUNDS,
            state: bmState,
          })
          surface.floatingBall.syncLayout({
            visible: true,
            clipBounds: CLIP_BOUNDS,
            state: ballState,
            theme: 'dark',
            language: 'zh',
          })
          const win = createdWindows[createdWindows.length - 1]!
          win.webContents.emit('did-finish-load')
          expect(win.isVisible()).toBe(true)

          // AppKit hides the child overlay first when parent minimizes or hides.
          if (mode === 'minimize') {
            parent.minimized = true
          }
          parent.hide()
          ;(win as unknown as { visible: boolean }).visible = false
          win.showInactive.mockClear()
          win.hide.mockClear()
          win.webContents.send.mockClear()

          surface.gesture.hideImmediate()
          surface.bookmarks.syncLayout({
            visible: false,
            clipBounds: null,
            state: bmState,
          })
          surface.floatingBall.syncLayout({
            visible: false,
            clipBounds: null,
            state: ballState,
            theme: 'dark',
            language: 'zh',
          })

          expect(win.showInactive).not.toHaveBeenCalled()
          expect(win.hide).toHaveBeenCalledTimes(1)
          expect(
            win.webContents.send.mock.calls.filter(([channel]) => channel === 'gesture:overlayFrame'),
          ).toHaveLength(0)

          // Restore parent and verify layers re-show cleanly.
          parent.minimized = false
          parent.showInactive()
          surface.bookmarks.syncLayout({
            visible: true,
            clipBounds: CLIP_BOUNDS,
            state: bmState,
          })
          surface.floatingBall.syncLayout({
            visible: true,
            clipBounds: CLIP_BOUNDS,
            state: ballState,
            theme: 'dark',
            language: 'zh',
          })
          expect(win.showInactive).toHaveBeenCalledTimes(1)
          expect(win.isVisible()).toBe(true)
        } finally {
          surface.dispose()
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('never calls showInactive when hideImmediate() runs on an already hidden surface', () => {
    const parent = new MockOverlayBrowserWindow({})
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })
    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      surface.bookmarks.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: bmState,
      })
      const win = createdWindows[createdWindows.length - 1]!
      win.webContents.emit('did-finish-load')

      // Already hidden before Boss Key triggers hideImmediate().
      surface.hideImmediate()
      win.showInactive.mockClear()
      win.hide.mockClear()

      surface.hideImmediate()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.hide).not.toHaveBeenCalled()
    } finally {
      surface.dispose()
    }
  })

  it('never calls showInactive from hide*Layer() or hideImmediate() even while parent stays visible', () => {
    const parent = new MockOverlayBrowserWindow({})
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })
    const bmState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
    }
    const ballState = createDefaultFloatingBallState()

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const showBoth = (): void => {
        surface.bookmarks.syncLayout({
          visible: true,
          clipBounds: CLIP_BOUNDS,
          state: bmState,
        })
        surface.floatingBall.syncLayout({
          visible: true,
          clipBounds: CLIP_BOUNDS,
          state: ballState,
          theme: 'dark',
          language: 'zh',
        })
      }

      showBoth()
      const win = createdWindows[createdWindows.length - 1]!
      win.webContents.emit('did-finish-load')
      expect(parent.isVisible()).toBe(true)
      expect(parent.isMinimized()).toBe(false)
      expect(win.isVisible()).toBe(true)

      // Keep parent visible/unminimized so TransparentOverlayWindow's parent guard is inactive,
      // isolating GameSurfaceOverlay's `{ allowShow: false }` invariant across all hide paths.
      ;(win as unknown as { visible: boolean }).visible = false
      win.showInactive.mockClear()
      win.hide.mockClear()
      win.webContents.send.mockClear()

      // 1. hideGestureLayer() while bookmarks + floatingBall remain logically visible
      surface.gesture.hideImmediate()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.hide).not.toHaveBeenCalled()
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'gesture:overlayFrame'),
      ).toHaveLength(0)

      // 2. hideBookmarkLayer() while floatingBall remains logically visible
      surface.bookmarks.syncLayout({
        visible: false,
        clipBounds: null,
        state: bmState,
      })
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.hide).not.toHaveBeenCalled()

      // 3. hideFloatingBallLayer() while bookmarks remains logically visible
      showBoth()
      ;(win as unknown as { visible: boolean }).visible = false
      win.showInactive.mockClear()
      win.hide.mockClear()
      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.hide).not.toHaveBeenCalled()

      // 4. surface.hideImmediate() with both layers still logically visible while OS hid child
      showBoth()
      ;(win as unknown as { visible: boolean }).visible = false
      win.showInactive.mockClear()
      win.hide.mockClear()
      surface.hideImmediate()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.hide).toHaveBeenCalledTimes(1)
    } finally {
      surface.dispose()
    }
  })

  it('resyncs a stationary win32 cursor when bookmark layer toggles while floating ball keeps host visible', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      const ballState = createDefaultFloatingBallState()
      ballState.balls[0].position = { xRatio: 0.8, yRatio: 0.7 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      // Seed stationary cursor in the left bookmark strip while interactive === false (e.g. 2px gap).
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 100
      winCursorWatchState.emit(parent)
      expect(win.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 10,
        y: 100,
      })

      // Hide then restore bookmarks while floating ball keeps the shared host visible.
      win.showInactive.mockClear()
      win.webContents.send.mockClear()
      win.webContents.sendInputEvent.mockClear()
      surface.bookmarks.syncLayout({ visible: false, clipBounds: null, state: bmState })
      expect(win.isVisible()).toBe(true)

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      await Promise.resolve()

      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toEqual([['bookmark:overlayCursor', { type: 'move', x: 10, y: 100 }]])

      // Repeat with cursor stationary in the central blank game area: 0 IPC and 0 sendInputEvent.
      cursorState.x = CLIP_BOUNDS.x + 260
      cursorState.y = CLIP_BOUNDS.y + 100
      winCursorWatchState.emit(parent)

      win.showInactive.mockClear()
      win.setIgnoreMouseEvents.mockClear()
      win.webContents.send.mockClear()
      win.webContents.sendInputEvent.mockClear()

      surface.bookmarks.syncLayout({ visible: false, clipBounds: null, state: bmState })
      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      await Promise.resolve()

      expect(win.showInactive).not.toHaveBeenCalled()
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toHaveLength(0)
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalledWith(false)
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('resyncs a stationary win32 cursor when floating ball layer toggles while bookmarks keep host visible', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      const ballState = createDefaultFloatingBallState()
      ballState.balls[0].position = { xRatio: 0.7, yRatio: 0.5 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      const ballPos = surface.floatingBall.getCurrentSnapshot()!.balls[0].pixelPos
      cursorState.x = CLIP_BOUNDS.x + ballPos.x + 20
      cursorState.y = CLIP_BOUNDS.y + ballPos.y + 20

      // Hide then restore floating ball while bookmarks keep the shared host visible.
      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: { ...ballState, enabled: false },
        theme: 'light',
        language: 'zh',
      })
      expect(win.isVisible()).toBe(true)

      win.showInactive.mockClear()
      win.setIgnoreMouseEvents.mockClear()
      win.webContents.sendInputEvent.mockClear()

      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      await Promise.resolve()

      expect(win.showInactive).not.toHaveBeenCalled()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: ballPos.x + 20,
        y: ballPos.y + 20,
      })
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('hands off a stationary win32 cursor to the remaining visible layer when an overlapping layer hides', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      const ballState = createDefaultFloatingBallState()
      ballState.balls[0].position = { xRatio: 0, yRatio: 0.3 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      const ballPos = surface.floatingBall.getCurrentSnapshot()!.balls[0].pixelPos
      const localX = ballPos.x + 20
      const localY = ballPos.y + 20
      expect(localX).toBeLessThan(surface.bookmarks.getCurrentOverlayState()!.stripWidthPx!)
      expect(localY).toBeGreaterThanOrEqual(34)
      cursorState.x = CLIP_BOUNDS.x + localX
      cursorState.y = CLIP_BOUNDS.y + localY

      // Case 1: cursor sits on overlapping ball; hiding the ball hands control to bookmarks.
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      win.setIgnoreMouseEvents.mockClear()
      win.webContents.send.mockClear()
      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: { ...ballState, enabled: false },
        theme: 'light',
        language: 'zh',
      })
      await Promise.resolve()

      // Floating ball hid -> host shrunk to bookmark strip starting at CLIP_BOUNDS.y + 34,
      // so the stationary cursor maps to localY - 34 inside the narrowed strip window.
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toEqual([['bookmark:overlayCursor', { type: 'move', x: localX, y: localY - 34 }]])

      // Case 2: restore both with bookmark owning interactive state (ball interactive=false);
      // hiding bookmarks disarms temporarily and microtask resync hands control back to the ball.
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      await Promise.resolve()
      surface.bookmarks.setInteractive(true)
      surface.floatingBall.setInteractive(false)
      win.setIgnoreMouseEvents.mockClear()
      win.webContents.sendInputEvent.mockClear()

      surface.bookmarks.syncLayout({ visible: false, clipBounds: null, state: bmState })
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      await Promise.resolve()

      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: localX,
        y: localY,
      })
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('resyncs a stationary win32 cursor on gesture fadeOut and hideImmediate without duplicate samples', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    winCursorWatchState.enabled = true
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const },
      }
      const ballState = createDefaultFloatingBallState()
      ballState.balls[0].position = { xRatio: 0.7, yRatio: 0.5 }

      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      // 1. Bookmark fadeOut path (no native cursor move during drawing simulates the 16ms throttle window).
      cursorState.x = CLIP_BOUNDS.x + 10
      cursorState.y = CLIP_BOUNDS.y + 100
      winCursorWatchState.emit(parent)
      win.webContents.send.mockClear()

      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      surface.gesture.fadeOut(GESTURE_FRAME)
      await Promise.resolve()

      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toEqual([['bookmark:overlayCursor', { type: 'move', x: 10, y: 100 }]])

      // Fade timer finishing (hideGestureLayer with wasDrawing === false) must NOT send a duplicate sample.
      win.webContents.send.mockClear()
      vi.advanceTimersByTime(150)
      await Promise.resolve()
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toHaveLength(0)

      // 2. Direct hideImmediate over bookmarks.
      win.webContents.send.mockClear()
      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      surface.gesture.hideImmediate()
      await Promise.resolve()
      expect(
        win.webContents.send.mock.calls.filter(([channel]) => channel === 'bookmark:overlayCursor'),
      ).toEqual([['bookmark:overlayCursor', { type: 'move', x: 10, y: 100 }]])

      // 3. Direct hideImmediate over floating ball.
      const ballPos = surface.floatingBall.getCurrentSnapshot()!.balls[0].pixelPos
      cursorState.x = CLIP_BOUNDS.x + ballPos.x + 20
      cursorState.y = CLIP_BOUNDS.y + ballPos.y + 20
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      win.setIgnoreMouseEvents.mockClear()
      win.webContents.sendInputEvent.mockClear()
      surface.gesture.hideImmediate()
      await Promise.resolve()

      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: ballPos.x + 20,
        y: ballPos.y + 20,
      })
    } finally {
      surface.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('calls onBookmarkInteractiveReset on renderer crash when armed, but not on dispose()', () => {
    const onBookmarkInteractiveReset = vi.fn()
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      onBookmarkInteractiveReset,
    })

    try {
      surface.init(parent)
      const bmState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmState })
      const firstWin = createdWindows[1]!
      firstWin.webContents.emit('did-finish-load')

      surface.bookmarks.setInteractive(true)
      onBookmarkInteractiveReset.mockClear()

      firstWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(onBookmarkInteractiveReset).toHaveBeenCalledTimes(1)

      const recreatedWin = createdWindows[createdWindows.length - 1]!
      recreatedWin.webContents.emit('did-finish-load')
      surface.bookmarks.setInteractive(true)
      onBookmarkInteractiveReset.mockClear()

      surface.dispose()
      expect(onBookmarkInteractiveReset).not.toHaveBeenCalled()
    } finally {
      surface.dispose()
    }
  })

  it('uses per-ball custom size for snapshot pixel positioning and Windows cursor hit-testing', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const baseState = createDefaultFloatingBallState()
      const smallBall = {
        ...baseState.balls[0]!,
        id: 'ball-small',
        size: 24,
        position: { xRatio: 0, yRatio: 0 },
      }
      const largeBall = {
        ...baseState.balls[0]!,
        id: 'ball-large',
        size: 64,
        position: { xRatio: 1, yRatio: 1 },
      }
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: { ...baseState, balls: [smallBall, largeBall] },
        theme: 'dark',
        language: 'zh',
      })

      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()
      const snapshot = surface.floatingBall.getCurrentSnapshot()!
      const smallPos = snapshot.balls.find((b) => b.item.id === 'ball-small')!.pixelPos
      const largePos = snapshot.balls.find((b) => b.item.id === 'ball-large')!.pixelPos

      // 24px ball at top-left (horizontal flush 0px, vertical margin 10px) -> (0, 10)
      expect(smallPos).toEqual({ x: 0, y: 10 })
      // 64px ball at bottom-right of CLIP_BOUNDS (horizontal flush 0px, vertical margin 10px)
      expect(largePos).toEqual({
        x: CLIP_BOUNDS.width - 64,
        y: CLIP_BOUNDS.height - 64 - 10,
      })

      // Point at offset +16 hits inside the 24px ball
      cursorState.x = CLIP_BOUNDS.x + smallPos.x + 16
      cursorState.y = CLIP_BOUNDS.y + smallPos.y + 16
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      // Point at offset +30 from smallPos is outside the 24px ball (would have falsely stayed armed for 32px/46px balls)
      cursorState.x = CLIP_BOUNDS.x + smallPos.x + 30
      cursorState.y = CLIP_BOUNDS.y + smallPos.y + 30
      winCursorWatchState.emit(win)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

      // Point at offset +58 from largePos is inside the 64px ball (would have missed a 46px ball)
      cursorState.x = CLIP_BOUNDS.x + largePos.x + 58
      cursorState.y = CLIP_BOUNDS.y + largePos.y + 58
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      // Left-tucked 64px ball (xRatio = -1 -> x = -25, 39px exposed inside [0, 39)) remains hit-testable
      const tuckedBall = {
        ...largeBall,
        id: 'ball-tucked',
        position: { xRatio: -1, yRatio: 0.5 },
      }
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: { ...baseState, balls: [tuckedBall] },
        theme: 'dark',
        language: 'zh',
      })
      const tuckedPos = surface.floatingBall.getCurrentSnapshot()!.balls[0]!.pixelPos
      expect(tuckedPos.x).toBe(-25)
      cursorState.x = CLIP_BOUNDS.x + 12
      cursorState.y = CLIP_BOUNDS.y + tuckedPos.y + 20
      winCursorWatchState.emit(parent)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      cursorState.x = CLIP_BOUNDS.x + 48
      cursorState.y = CLIP_BOUNDS.y + tuckedPos.y + 20
      winCursorWatchState.emit(win)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('omits unused state, sends floating-ball iconImages incrementally with lockstep eviction, and re-sends on host rebuild', async () => {
    const parent = new MockOverlayBrowserWindow({})
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })

    const fakePngBase64 = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52,
      0, 0, 0, 32, 0, 0, 0, 32,
    ]).toString('base64')
    const iconImage = `data:image/png;base64,${fakePngBase64}`

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      const baseState = createDefaultFloatingBallState()
      const imageBall = {
        ...baseState.balls[0]!,
        id: 'ball-img',
        iconImage,
      }
      const toolbarImageBall = {
        ...baseState.balls[0]!,
        id: 'ball-toolbar',
        displayMode: 'toolbar' as const,
        iconImage: `data:image/png;base64,${Buffer.from('toolbar-only-placeholder-bytes-1234').toString('base64')}`,
      }
      const stateWithImage = {
        ...baseState,
        balls: [imageBall, toolbarImageBall],
      }

      // Sync twice BEFORE did-finish-load (e.g. initial + resize); pending snapshot must still deliver image on ready
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 420 },
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })

      // getCurrentSnapshot is self-contained even before host is ready
      const preReadySnap = surface.floatingBall.getCurrentSnapshot()!
      expect('state' in preReadySnap).toBe(false)
      expect(preReadySnap.balls).toHaveLength(1)
      expect(preReadySnap.balls[0]!.item.iconImage).toBeUndefined()
      const imgKey = preReadySnap.balls[0]!.iconImageKey!
      expect(imgKey).toMatch(/^[0-9a-f]{16}$/)
      expect(preReadySnap.iconImages).toEqual({ [imgKey]: iconImage })

      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      // First wire snapshot carries delta iconImages and omits raw item.iconImage & unused state
      const ballSends = () =>
        win.webContents.send.mock.calls
          .filter(([channel]) => channel === 'floatingBall:overlaySnapshot')
          .map(([, payload]) => payload)

      const firstPayload = ballSends()[0]!
      expect('state' in firstPayload).toBe(false)
      expect(firstPayload.balls[0].item.iconImage).toBeUndefined()
      expect(firstPayload.balls[0].iconImageKey).toBe(imgKey)
      expect(firstPayload.iconImages).toEqual({ [imgKey]: iconImage })

      // Subsequent resize or feedback toast does NOT resend base64 iconImages or recompute SHA-256
      win.webContents.send.mockClear()
      const hashSpy = vi.spyOn(crypto, 'createHash')
      try {
        surface.floatingBall.syncLayout({
          visible: true,
          clipBounds: { ...CLIP_BOUNDS, width: 460 },
          state: stateWithImage,
          theme: 'dark',
          language: 'zh',
        })
        surface.floatingBall.showFeedback({ id: 1, ballId: 'ball-img', kind: 'saved', text: 'OK' })
        expect(hashSpy).not.toHaveBeenCalled()
      } finally {
        hashSpy.mockRestore()
      }
      expect(ballSends()).toHaveLength(2)
      for (const deltaPayload of ballSends()) {
        expect(deltaPayload.iconImages).toBeUndefined()
        expect(deltaPayload.balls[0].iconImageKey).toBe(imgKey)
      }

      // Modal hide (overlayVisible: false) -> re-show keeps cache warm (zero base64 resend)
      win.webContents.send.mockClear()
      surface.floatingBall.syncLayout({
        visible: false,
        clipBounds: null,
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })
      expect(ballSends()[0]?.overlayVisible).toBe(false)
      expect(ballSends()[0]?.clearImageCache).toBeUndefined()
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })
      expect(ballSends().at(-1)?.iconImages).toBeUndefined()

      // Moving all overlay balls to toolbar while bookmarks keep the overlay alive emits
      // clearImageCache: true and evicts main's sentOverlayImageKeys so returning to overlay resends cleanly
      surface.bookmarks.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: {
          list: DEFAULT_BOOKMARK_LIST,
          config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
        },
      })
      win.webContents.send.mockClear()
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: {
          ...baseState,
          balls: [{ ...imageBall, displayMode: 'toolbar' as const }],
        },
        theme: 'dark',
        language: 'zh',
      })
      expect(ballSends()).toHaveLength(1)
      expect(ballSends()[0]).toMatchObject({
        overlayVisible: false,
        balls: [],
        clearImageCache: true,
      })
      win.webContents.send.mockClear()
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })
      expect(ballSends().at(-1)?.iconImages).toEqual({ [imgKey]: iconImage })

      // Lockstep eviction: switching imageBall to preset icon evicts imgKey on main too,
      // so restoring iconImage later cleanly re-sends iconImages!
      const withoutImageState = {
        ...baseState,
        balls: [{ ...imageBall, iconImage: undefined, icon: 'flame' as const }],
      }
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: withoutImageState,
        theme: 'dark',
        language: 'zh',
      })
      win.webContents.send.mockClear()
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: { ...CLIP_BOUNDS, width: 460 },
        state: stateWithImage,
        theme: 'dark',
        language: 'zh',
      })
      expect(ballSends().at(-1)?.iconImages).toEqual({ [imgKey]: iconImage })

      // Renderer crash/rebuild resets sentOverlayImageKeys so recreated host receives full iconImages
      win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      const rebuiltWin = createdWindows[createdWindows.length - 1]!
      rebuiltWin.webContents.emit('did-finish-load')
      await Promise.resolve()
      const rebuiltPayload = rebuiltWin.webContents.send.mock.calls.find(
        ([channel]) => channel === 'floatingBall:overlaySnapshot',
      )?.[1]
      expect(rebuiltPayload?.iconImages).toEqual({ [imgKey]: iconImage })
    } finally {
      surface.dispose()
    }
  })

  it('shrinks host bounds in bookmark-only mode and expands/restores cleanly across floating-ball, gesture, companion, and crash transitions', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true
    vi.useFakeTimers()

    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    const bmStateLeft = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left' as const, size: 1 as const, followGameZoom: false, scale: 1 },
    }
    const bmStateRight = {
      ...bmStateLeft,
      config: { ...bmStateLeft.config, position: 'right' as const, size: 4 as const, customWidth: 100, scale: 1.5 },
    }
    const ballState = createDefaultFloatingBallState()

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)

      // 1. Bookmark-only left strip: bounds shrink to stripWidth x (clipHeight - 34) with topSafeInsetPx: 0
      surface.bookmarks.syncLayout({ visible: true, clipBounds: CLIP_BOUNDS, state: bmStateLeft })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      const stripBoundsLeft = { x: CLIP_BOUNDS.x, y: CLIP_BOUNDS.y + 34, width: 150, height: CLIP_BOUNDS.height - 34 }
      expect(win.setBounds).toHaveBeenLastCalledWith(stripBoundsLeft)
      expect(surface.bookmarks.getCurrentOverlayState()?.topSafeInsetPx).toBe(0)

      // Hit-test accepts y=0 in strip-only mode because the HWND itself starts below the 34px top bar
      win.webContents.send.mockClear()
      cursorState.x = stripBoundsLeft.x + 12
      cursorState.y = stripBoundsLeft.y + 2
      winCursorWatchState.emit(parent)
      expect(win.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 12,
        y: 2,
      })

      // 2. pushBookmarkState switching side and width updates narrowed host bounds (never clamped by old width)
      surface.bookmarks.pushState(bmStateRight)
      const rightWidth = 222
      const stripBoundsRight = {
        x: CLIP_BOUNDS.x + CLIP_BOUNDS.width - rightWidth,
        y: CLIP_BOUNDS.y + 34,
        width: rightWidth,
        height: CLIP_BOUNDS.height - 34,
      }
      expect(win.setBounds).toHaveBeenLastCalledWith(stripBoundsRight)
      expect(surface.bookmarks.getCurrentOverlayState()?.topSafeInsetPx).toBe(0)

      // 3. Opening floating ball sends bookmark topSafeInsetPx: 34 BEFORE expanding to full clipBounds
      win.webContents.send.mockClear()
      win.setBounds.mockClear()
      const callOrder: string[] = []
      win.webContents.send.mockImplementation((channel: string, payload: { topSafeInsetPx?: number }) => {
        if (channel === 'bookmark:stateChanged') {
          callOrder.push(`bm:${payload.topSafeInsetPx}`)
        }
      })
      win.setBounds.mockImplementation((rect: { x: number; y: number; width: number; height: number }) => {
        callOrder.push(`bounds:${rect.width}x${rect.height}`)
      })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(callOrder.slice(0, 2)).toEqual(['bm:34', `bounds:${CLIP_BOUNDS.width}x${CLIP_BOUNDS.height}`])
      expect(surface.bookmarks.getCurrentOverlayState()?.topSafeInsetPx).toBe(34)

      // 4. Hiding floating ball shrinks back to the right bookmark strip with topSafeInsetPx: 0
      win.webContents.send.mockClear()
      win.setBounds.mockClear()
      surface.floatingBall.hideImmediate()
      expect(win.setBounds).toHaveBeenLastCalledWith(stripBoundsRight)
      expect(win.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ overlayVisible: true, topSafeInsetPx: 0, stripWidthPx: rightWidth }),
      )

      // 5. Gesture triggered in bookmark-only mode expands to full clipBounds (topSafeInsetPx: 34),
      //    then hiding gesture shrinks back to the bookmark strip (topSafeInsetPx: 0)
      callOrder.length = 0
      surface.gesture.showFrame(CLIP_BOUNDS, GESTURE_FRAME)
      expect(callOrder.slice(0, 2)).toEqual(['bm:34', `bounds:${CLIP_BOUNDS.width}x${CLIP_BOUNDS.height}`])
      win.webContents.send.mockClear()
      win.setBounds.mockClear()
      surface.gesture.hideImmediate()
      expect(win.setBounds).toHaveBeenLastCalledWith(stripBoundsRight)
      expect(win.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ overlayVisible: true, topSafeInsetPx: 0 }),
      )

      // 6. Renderer crash/rebuild in bookmark-only mode restores strip bounds and topSafeInsetPx: 0
      win.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      const rebuiltStripWin = createdWindows[createdWindows.length - 1]!
      rebuiltStripWin.webContents.emit('did-finish-load')
      await Promise.resolve()
      expect(rebuiltStripWin.setBounds).toHaveBeenLastCalledWith(stripBoundsRight)
      expect(rebuiltStripWin.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ overlayVisible: true, topSafeInsetPx: 0 }),
      )

      // 7. Renderer crash/rebuild with bookmark + floating ball restores full clipBounds & topSafeInsetPx: 34
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      rebuiltStripWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      const rebuiltFullWin = createdWindows[createdWindows.length - 1]!
      rebuiltFullWin.webContents.emit('did-finish-load')
      await Promise.resolve()
      expect(rebuiltFullWin.setBounds).toHaveBeenLastCalledWith(CLIP_BOUNDS)
      expect(rebuiltFullWin.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ overlayVisible: true, topSafeInsetPx: 34 }),
      )
    } finally {
      surface.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('keeps full height and y when shrinking companion window (topSafeInsetPx: 0) in bookmark-only mode', () => {
    const parent = new MockOverlayBrowserWindow({})
    const companionSurface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 0,
    })
    try {
      companionSurface.init(parent as unknown as Electron.BrowserWindow)
      companionSurface.bookmarks.syncLayout({
        visible: true,
        clipBounds: { x: 10, y: 20, width: 420, height: 600 },
        state: {
          list: DEFAULT_BOOKMARK_LIST,
          config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true, position: 'left', size: 1, followGameZoom: false, scale: 1 },
        },
      })
      const win = createdWindows[1]!
      expect(win.setBounds).toHaveBeenLastCalledWith({ x: 10, y: 20, width: 150, height: 600 })
      expect(companionSurface.bookmarks.getCurrentOverlayState()?.topSafeInsetPx).toBe(0)
    } finally {
      companionSurface.dispose()
    }
  })

  it('resyncs strip cursor on syncBookmarkLayout resize and updates cached strip width when expanding floating ball', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    winCursorWatchState.enabled = true

    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      topSafeInsetPx: 34,
    })

    const wideBookmarkState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: {
        ...DEFAULT_BOOKMARK_CONFIG,
        enabled: true,
        position: 'left' as const,
        size: 4 as const,
        customWidth: 100,
        followGameZoom: false,
        scale: 1.5,
      },
    }
    const ballState = createDefaultFloatingBallState()

    try {
      surface.init(parent as unknown as Electron.BrowserWindow)
      surface.bookmarks.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: wideBookmarkState,
      })
      const win = createdWindows[1]!
      win.webContents.emit('did-finish-load')
      await Promise.resolve()

      // Seed stationary cursor inside both the original and shifted bookmark strips (x + 40)
      cursorState.x = CLIP_BOUNDS.x + 40
      cursorState.y = CLIP_BOUNDS.y + 34 + 20
      winCursorWatchState.emit(parent)
      win.webContents.send.mockClear()

      // Shift clipBounds in strip-only mode -> resets cursor cache and re-emits stationary cursor
      const shiftedBounds = { ...CLIP_BOUNDS, x: CLIP_BOUNDS.x + 20 }
      surface.bookmarks.syncLayout({
        visible: true,
        clipBounds: shiftedBounds,
        state: wideBookmarkState,
      })
      await Promise.resolve()
      const cursorMoves = win.webContents.send.mock.calls.filter(
        ([channel]) => channel === 'bookmark:overlayCursor',
      )
      expect(cursorMoves).toEqual([['bookmark:overlayCursor', { type: 'move', x: 20, y: 20 }]])

      // Expand floating ball while narrowing clipBounds.width below strip width (222 -> 180)
      const narrowBounds = { ...shiftedBounds, width: 180 }
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: narrowBounds,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      expect(surface.bookmarks.getCurrentOverlayState()?.stripWidthPx).toBe(180)

      // Hiding floating ball immediately afterwards must shrink to the updated 180px width (not stale 222px)
      surface.floatingBall.hideImmediate()
      expect(win.setBounds).toHaveBeenLastCalledWith({
        x: narrowBounds.x,
        y: narrowBounds.y + 34,
        width: 180,
        height: narrowBounds.height - 34,
      })

      // Reverse case: reopen floating ball, widen clipBounds back to 640 while expanded,
      // then hide -> host window must expand back to full 222px strip width (not stale 180px).
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: narrowBounds,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      surface.floatingBall.syncLayout({
        visible: true,
        clipBounds: CLIP_BOUNDS,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      surface.floatingBall.hideImmediate()
      expect(surface.bookmarks.getCurrentOverlayState()?.stripWidthPx).toBe(222)
      expect(win.setBounds).toHaveBeenLastCalledWith({
        x: CLIP_BOUNDS.x,
        y: CLIP_BOUNDS.y + 34,
        width: 222,
        height: CLIP_BOUNDS.height - 34,
      })
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })
})
