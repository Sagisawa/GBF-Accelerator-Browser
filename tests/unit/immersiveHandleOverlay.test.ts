import { afterEach, describe, expect, it, vi } from 'vitest'
import { IPC_CHANNELS } from '@shared/ipcChannels'

const { createdWindows, cursorPoint, macHelperState, winHelperState, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: InstanceType<typeof MockWindow>[] = []
  const cursor = { x: 0, y: 0 }
  const macState = {
    primaryPressed: false,
    performDragResult: false,
    moveDeltaResult: false,
    enableMonitor: vi.fn(() => true),
    performDrag: vi.fn((_win?: unknown) => macState.performDragResult),
    moveByDelta: vi.fn((_win?: unknown, _dx?: number, _dy?: number) => macState.moveDeltaResult),
  }
  const winState = {
    performDragResult: false,
    moveDeltaResult: false,
    scaleForX: (_x: number) => 1.5,
    performDrag: vi.fn((_win?: unknown) => winState.performDragResult),
    moveByDelta: vi.fn((_win?: unknown, _dx?: number, _dy?: number) => winState.moveDeltaResult),
    registerCursor: vi.fn(() => null as (() => void) | null),
  }

  class MockWC extends EE {
    private destroyed = false
    send = vi.fn()
    sendInputEvent = vi.fn()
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
    private bounds = { x: 100, y: 100, width: 800, height: 600 }
    maximized = false
    fullScreen = false
    focused = true

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...rect }
    })
    setPosition = vi.fn((x: number, y: number) => {
      this.bounds = { ...this.bounds, x, y }
    })
    showInactive = vi.fn(() => {
      this.visible = true
    })
    moveTop = vi.fn()
    hide = vi.fn(() => {
      this.visible = false
    })
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => this.visible
    isMaximized = (): boolean => this.maximized
    isFullScreen = (): boolean => this.fullScreen
    isFocused = (): boolean => this.focused
    isAlwaysOnTop = vi.fn(() => false)
    getBounds = () => ({ ...this.bounds })

    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      this.visible = options.show !== false
      windows.push(this)
    }
  }

  return {
    createdWindows: windows,
    cursorPoint: cursor,
    macHelperState: macState,
    winHelperState: winState,
    MockBrowserWindow: MockWindow,
  }
})

vi.mock('@main/winSnapHelper', () => ({
  moveWinWindowByDelta: (win: unknown, dx: number, dy: number) =>
    winHelperState.moveByDelta(win, dx, dy),
  performWinWindowDrag: (win: unknown) => winHelperState.performDrag(win),
  registerWinCursorMoveListener: () => winHelperState.registerCursor(),
}))

vi.mock('electron', () => ({
  BaseWindow: MockBrowserWindow,
  BrowserWindow: MockBrowserWindow,
  screen: {
    getCursorScreenPoint: () => ({ ...cursorPoint }),
    getDisplayMatching: (rect: { x: number; y: number; width: number; height: number }) => ({
      scaleFactor: winHelperState.scaleForX(rect.x),
    }),
    dipToScreenRect: (_win: unknown, rect: { x: number; y: number; width: number; height: number }) => ({
      x: Math.round(rect.x * 1.5),
      y: Math.round(rect.y * 1.5),
      width: Math.round(rect.width * 1.5),
      height: Math.round(rect.height * 1.5),
    }),
  },
}))

vi.mock('@main/macClipHelper', () => ({
  enableMacWindowDragMonitor: () => macHelperState.enableMonitor(),
  isMacPrimaryMouseButtonPressed: () => macHelperState.primaryPressed,
  moveMacWindowByDelta: (win: unknown, dx: number, dy: number) =>
    macHelperState.moveByDelta(win, dx, dy),
  performMacWindowDrag: (win: unknown) => macHelperState.performDrag(win),
  registerMacMouseDragListener: () => () => {},
  registerMacMouseMoveListener: () => () => {},
  setMacWindowAcceptsMouseMoved: () => {},
  setMacWindowExcludedFromWindowsMenu: () => {},
}))

import {
  IMMERSIVE_HANDLE_EDGE_MARGIN,
  IMMERSIVE_HANDLE_HEIGHT,
  ImmersiveHandleOverlay,
  resolveImmersiveHandleBounds,
} from '@main/immersiveHandleOverlay'
import { CURSOR_POLL_INTERVAL_MS } from '@main/transparentOverlayWindow'

describe('ImmersiveHandleOverlay', () => {
  afterEach(() => {
    createdWindows.length = 0
    cursorPoint.x = 0
    cursorPoint.y = 0
    macHelperState.primaryPressed = false
    macHelperState.performDragResult = false
    macHelperState.moveDeltaResult = false
    macHelperState.enableMonitor.mockClear()
    macHelperState.performDrag.mockClear()
    macHelperState.moveByDelta.mockClear()
    winHelperState.performDragResult = false
    winHelperState.moveDeltaResult = false
    winHelperState.performDrag.mockClear()
    winHelperState.moveByDelta.mockClear()
    winHelperState.registerCursor.mockReset()
    winHelperState.registerCursor.mockReturnValue(null)
  })

  it('computes top-edge drag/handle bounds with corner margins on wide windows and rejects empty anchors', () => {
    expect(resolveImmersiveHandleBounds(null)).toBeNull()
    expect(resolveImmersiveHandleBounds({ x: 10, y: 20, width: 0, height: 500 })).toBeNull()
    expect(resolveImmersiveHandleBounds({ x: 10, y: 20, width: 400, height: 0 })).toBeNull()
    // Narrow window (<160px) uses full width without corner margins
    expect(resolveImmersiveHandleBounds({ x: 100, y: 80, width: 100, height: 600 })).toEqual({
      x: 100,
      y: 80,
      width: 100,
      height: IMMERSIVE_HANDLE_HEIGHT,
    })
    // Standard window leaves 16px corner resize margins on both sides
    const expectedWidth = 820 - IMMERSIVE_HANDLE_EDGE_MARGIN * 2
    expect(resolveImmersiveHandleBounds({ x: 100, y: 80, width: 820, height: 600 })).toEqual({
      x: 100 + IMMERSIVE_HANDLE_EDGE_MARGIN,
      y: 80,
      width: expectedWidth,
      height: IMMERSIVE_HANDLE_HEIGHT,
    })
  })

  it('lazily creates a click-through overlay window, hit-tests strip and pill accurately, and hides cleanly', () => {
    const parent = new MockBrowserWindow({})
    parent.isAlwaysOnTop.mockReturnValue(true)
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })

    overlay.init(parent as unknown as Electron.BaseWindow)
    expect(createdWindows).toHaveLength(1)

    overlay.syncLayout({
      visible: false,
      showHandlePill: true,
      dragAreaHeight: 20,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'light',
      title: 'Click to reveal',
    })
    expect(createdWindows).toHaveLength(1)

    overlay.syncLayout({
      visible: true,
      showHandlePill: true,
      dragAreaHeight: 20,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'light',
      title: 'Click to reveal',
    })
    expect(createdWindows).toHaveLength(2)
    const win = createdWindows[1]
    const expectedWidth = 800 - IMMERSIVE_HANDLE_EDGE_MARGIN * 2
    expect(win.setBounds).toHaveBeenCalledWith({
      x: 100 + IMMERSIVE_HANDLE_EDGE_MARGIN,
      y: 64,
      width: expectedWidth,
      height: IMMERSIVE_HANDLE_HEIGHT,
    })
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(1)
    if (process.platform === 'win32') {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } else {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    }
    expect(win.setAlwaysOnTop).toHaveBeenCalledWith(true, 'floating')
    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(overlay.ownsWebContents(win.webContents as unknown as Electron.WebContents)).toBe(true)

    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.IMMERSIVE_HANDLE_STATE, {
      visible: true,
      showHandlePill: true,
      theme: 'light',
      title: 'Click to reveal',
      dragAreaHeight: 20,
      handleOpacity: 0.5,
    })

    // Top 20px drag band is hit-testable across the overlay width; centered pill extends to y=14; below is click-through
    const centerX = Math.floor(expectedWidth / 2)
    expect(overlay.isPointOverHandle(20, 4)).toBe(true)
    expect(overlay.isPointOverHandle(20, 18)).toBe(true)
    expect(overlay.isPointOverHandle(20, 24)).toBe(false)
    expect(overlay.isPointOverHandle(centerX, 14)).toBe(true)
    expect(overlay.isPointOverHandle(centerX, 24)).toBe(false)
    expect(overlay.isPointOverHandle(centerX, 32)).toBe(false)

    // Strip-only mode (showHandlePill: false) only hit-tests the top drag band
    overlay.syncLayout({
      visible: true,
      showHandlePill: false,
      dragAreaHeight: 20,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'dark',
      title: '',
    })
    expect(overlay.isPointOverHandle(centerX, 4)).toBe(true)
    expect(overlay.isPointOverHandle(centerX, 20)).toBe(true)
    expect(overlay.isPointOverHandle(centerX, 24)).toBe(false)

    // Drag band disabled (0px) with handle pill keeps only the pill hit-testable, and forwards custom opacity
    overlay.syncLayout({
      visible: true,
      showHandlePill: true,
      dragAreaHeight: 0,
      handleOpacity: 0.85,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'dark',
      title: 'Pill only',
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.IMMERSIVE_HANDLE_STATE, {
      visible: true,
      showHandlePill: true,
      theme: 'dark',
      title: 'Pill only',
      dragAreaHeight: 0,
      handleOpacity: 0.85,
    })
    expect(overlay.isPointOverHandle(20, 0)).toBe(false)
    expect(overlay.isPointOverHandle(20, 4)).toBe(false)
    expect(overlay.isPointOverHandle(centerX, 4)).toBe(true)
    expect(overlay.isPointOverHandle(centerX, 13)).toBe(true)
    expect(overlay.isPointOverHandle(centerX, 14)).toBe(false)

    // Out-of-range heights are clamped to the 0..40 range
    overlay.syncLayout({
      visible: true,
      showHandlePill: false,
      dragAreaHeight: 999,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'dark',
      title: '',
    })
    expect(overlay.isPointOverHandle(20, 40)).toBe(true)
    expect(overlay.isPointOverHandle(20, 42)).toBe(false)

    overlay.setInteractive(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    overlay.setInteractive(false)
    if (process.platform === 'win32') {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } else {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    }

    overlay.syncLayout({
      visible: false,
      showHandlePill: false,
      dragAreaHeight: 20,
      anchorBounds: null,
      theme: 'dark',
      title: '',
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(IPC_CHANNELS.IMMERSIVE_HANDLE_STATE, {
      visible: false,
      showHandlePill: false,
      theme: 'light',
      title: '',
      dragAreaHeight: 0,
      handleOpacity: 0.5,
    })
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(overlay.isPointOverHandle(centerX, 4)).toBe(false)

    overlay.dispose()
    expect(win.destroy).toHaveBeenCalledTimes(1)
  })

  it('distinguishes handle click (reveal) from top-edge drag (moves mainWindow) and skips move when maximized', () => {
    const parent = new MockBrowserWindow({})
    parent.setBounds({ x: 200, y: 150, width: 640, height: 800 })
    const dragStates: boolean[] = []
    const onRequestReveal = vi.fn()
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      onDragStateChanged: (dragging) => dragStates.push(dragging),
      onRequestReveal,
    })

    overlay.init(parent as unknown as Electron.BaseWindow)
    overlay.syncLayout({
      visible: true,
      showHandlePill: true,
      dragAreaHeight: 20,
      anchorBounds: { x: 200, y: 150, width: 640, height: 800 },
      theme: 'light',
      title: 'Handle',
    })

    // 1. Short click on handle (<4px movement) reveals toolbar without moving window
    parent.setBounds.mockClear()
    cursorPoint.x = 520
    cursorPoint.y = 156
    overlay.beginDrag('handle')
    expect(overlay.isDragging()).toBe(true)
    cursorPoint.x = 521
    cursorPoint.y = 157
    overlay.updateDrag()
    overlay.endDrag(false)
    expect(overlay.isDragging()).toBe(false)
    expect(onRequestReveal).toHaveBeenCalledTimes(1)
    expect(parent.setBounds).not.toHaveBeenCalled()
    expect(parent.setPosition).not.toHaveBeenCalled()

    // 2. Dragging top strip >=4px moves mainWindow via setBounds (preserving DIP width/height) without revealing toolbar
    cursorPoint.x = 300
    cursorPoint.y = 153
    overlay.beginDrag('strip')
    cursorPoint.x = 380
    cursorPoint.y = 210
    overlay.updateDrag()
    expect(parent.setBounds).toHaveBeenLastCalledWith({ x: 280, y: 207, width: 640, height: 800 })
    expect(parent.setPosition).not.toHaveBeenCalled()
    overlay.endDrag(false)
    expect(onRequestReveal).toHaveBeenCalledTimes(1)
    expect(dragStates).toEqual([true, false, true, false])

    // 3. Dragging handle >=4px also moves window via setBounds and does NOT reveal toolbar
    parent.setBounds({ x: 280, y: 207, width: 640, height: 800 })
    cursorPoint.x = 500
    cursorPoint.y = 212
    overlay.beginDrag('handle')
    cursorPoint.x = 450
    cursorPoint.y = 242
    overlay.updateDrag()
    expect(parent.setBounds).toHaveBeenLastCalledWith({ x: 230, y: 237, width: 640, height: 800 })
    overlay.endDrag(false)
    expect(onRequestReveal).toHaveBeenCalledTimes(1)

    // 4. Maximized window ignores move while dragging handle, and drag does not misfire click
    parent.maximized = true
    parent.setBounds.mockClear()
    parent.setPosition.mockClear()
    cursorPoint.x = 500
    cursorPoint.y = 5
    overlay.beginDrag('handle')
    cursorPoint.x = 560
    cursorPoint.y = 25
    overlay.updateDrag()
    overlay.endDrag(false)
    expect(parent.setBounds).not.toHaveBeenCalled()
    expect(parent.setPosition).not.toHaveBeenCalled()
    expect(onRequestReveal).toHaveBeenCalledTimes(1)

    overlay.dispose()
  })

  it('re-shows and re-sends handle state automatically after render-process-gone recreation', () => {
    const parent = new MockBrowserWindow({})
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })

    overlay.init(parent as unknown as Electron.BaseWindow)
    overlay.syncLayout({
      visible: true,
      showHandlePill: true,
      dragAreaHeight: 20,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'dark',
      title: 'Recovered handle',
    })
    const win1 = createdWindows[1]
    win1.webContents.emit('did-finish-load')
    expect(win1.webContents.send).toHaveBeenCalledTimes(1)

    win1.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    expect(createdWindows).toHaveLength(3)
    const win2 = createdWindows[2]

    win2.webContents.emit('did-finish-load')
    expect(win2.showInactive).toHaveBeenCalledTimes(1)
    expect(win2.webContents.send).toHaveBeenCalledWith(IPC_CHANNELS.IMMERSIVE_HANDLE_STATE, {
      visible: true,
      showHandlePill: true,
      theme: 'dark',
      title: 'Recovered handle',
      dragAreaHeight: 20,
      handleOpacity: 0.5,
    })

    overlay.dispose()
  })

  it('hides entirely when both the handle pill and the drag band are disabled', () => {
    const parent = new MockBrowserWindow({})
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    overlay.init(parent as unknown as Electron.BaseWindow)
    overlay.syncLayout({
      visible: true,
      showHandlePill: false,
      dragAreaHeight: 0,
      anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
      theme: 'light',
      title: '',
    })
    // No overlay window is created when there is nothing to show
    expect(createdWindows).toHaveLength(1)
    overlay.beginDrag('strip')
    expect(overlay.isDragging()).toBe(false)
    overlay.dispose()
  })

  it('arms the drag band synchronously from the win32 cursor poll before any renderer IPC', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({})
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    try {
      overlay.init(parent as unknown as Electron.BaseWindow)
      overlay.syncLayout({
        visible: true,
        showHandlePill: false,
        dragAreaHeight: 20,
        anchorBounds: { x: 100, y: 64, width: 800, height: 600 },
        theme: 'light',
        title: '',
      })
      const win = createdWindows[1]
      win.webContents.emit('did-finish-load')
      win.setIgnoreMouseEvents.mockClear()

      // Cursor below the band stays click-through without sending synthetic mouseMove events
      win.webContents.sendInputEvent.mockClear()
      cursorPoint.x = 400
      cursorPoint.y = 64 + 30
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()

      // Cursor ~15px from the top edge arms interactive immediately on the next poll tick
      cursorPoint.y = 64 + 15
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

      // Leaving the drag band while parent IS focused and no drag is active disarms immediately
      parent.focused = true
      win.setIgnoreMouseEvents.mockClear()
      win.webContents.sendInputEvent.mockClear()
      cursorPoint.y = 64 + 30
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledWith({ type: 'mouseLeave', x: -1, y: -1 })
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)

      // Re-arm and start a drag: moving cursor outside overlay bounds keeps interactive=true until endDrag
      cursorPoint.y = 64 + 10
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      overlay.beginDrag('strip')
      win.setIgnoreMouseEvents.mockClear()
      cursorPoint.y = 64 + 120
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()

      // Ending the drag outside the hit band disarms on the next poll tick
      overlay.endDrag(false)
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } finally {
      overlay.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('hands off immersive strip and handle drags to native macOS WindowServer drag and cleans up without pointerup', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({})
    parent.setBounds({ x: 200, y: 150, width: 640, height: 800 })
    const onRequestReveal = vi.fn()
    const dragStates: boolean[] = []
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      onDragStateChanged: (dragging) => dragStates.push(dragging),
      onRequestReveal,
    })

    try {
      overlay.init(parent as unknown as Electron.BaseWindow)
      expect(macHelperState.enableMonitor).toHaveBeenCalledTimes(1)

      overlay.syncLayout({
        visible: true,
        showHandlePill: true,
        dragAreaHeight: 20,
        anchorBounds: { x: 200, y: 150, width: 640, height: 800 },
        theme: 'light',
        title: 'Handle',
      })
      const overlayWin = createdWindows[1]
      overlayWin.webContents.emit('did-finish-load')
      overlayWin.webContents.send.mockClear()
      parent.setBounds.mockClear()

      // 1. Strip drag on darwin hands off immediately to performMacWindowDrag(parent)
      macHelperState.primaryPressed = true
      macHelperState.performDragResult = true
      cursorPoint.x = 300
      cursorPoint.y = 155
      overlay.beginDrag('strip')
      expect(macHelperState.performDrag).toHaveBeenCalledTimes(1)
      expect(macHelperState.performDrag).toHaveBeenCalledWith(parent)
      expect(overlay.isDragging()).toBe(true)

      cursorPoint.x = 380
      cursorPoint.y = 210
      overlay.updateDrag()
      expect(parent.setBounds).not.toHaveBeenCalled()

      // Even if WindowServer swallows pointerup, native watch ends drag once primary button is released
      macHelperState.primaryPressed = false
      vi.advanceTimersByTime(50)
      expect(overlay.isDragging()).toBe(false)
      expect(overlayWin.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_ENDED,
        undefined,
      )
      expect(onRequestReveal).not.toHaveBeenCalled()

      // 2. Short click (<4px) on handle pill does NOT trigger native drag and still reveals toolbar
      macHelperState.performDrag.mockClear()
      overlayWin.webContents.send.mockClear()
      macHelperState.primaryPressed = true
      cursorPoint.x = 520
      cursorPoint.y = 156
      overlay.beginDrag('handle')
      expect(macHelperState.performDrag).not.toHaveBeenCalled()
      cursorPoint.x = 521
      cursorPoint.y = 157
      overlay.updateDrag()
      expect(macHelperState.performDrag).not.toHaveBeenCalled()
      overlay.endDrag(false)
      expect(onRequestReveal).toHaveBeenCalledTimes(1)

      // 3. Handle drag >=4px hands off to native drag without setBounds or reveal
      macHelperState.performDrag.mockClear()
      parent.setBounds.mockClear()
      cursorPoint.x = 520
      cursorPoint.y = 156
      overlay.beginDrag('handle')
      expect(macHelperState.performDrag).not.toHaveBeenCalled()
      cursorPoint.x = 532
      cursorPoint.y = 170
      overlay.updateDrag()
      expect(macHelperState.performDrag).toHaveBeenCalledTimes(1)
      expect(macHelperState.performDrag).toHaveBeenCalledWith(parent)
      expect(parent.setBounds).not.toHaveBeenCalled()
      macHelperState.primaryPressed = false
      vi.advanceTimersByTime(50)
      expect(overlay.isDragging()).toBe(false)
      expect(onRequestReveal).toHaveBeenCalledTimes(1)

      // 4. Fallback to setBounds when performMacWindowDrag returns false
      macHelperState.performDrag.mockClear()
      macHelperState.performDragResult = false
      parent.setBounds.mockClear()
      cursorPoint.x = 300
      cursorPoint.y = 155
      overlay.beginDrag('strip')
      expect(macHelperState.performDrag).toHaveBeenCalledTimes(1)
      cursorPoint.x = 340
      cursorPoint.y = 195
      overlay.updateDrag()
      expect(parent.setBounds).toHaveBeenLastCalledWith({
        x: 240,
        y: 190,
        width: 640,
        height: 800,
      })
      overlay.endDrag(false)
      expect(dragStates).toEqual([true, false, true, false, true, false, true, false])
    } finally {
      overlay.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('hands off immersive strip and handle drags to native Win32 drag, ignores lostpointercapture endDrag, and finishes on finishNativeDrag', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const parent = new MockBrowserWindow({})
    parent.setBounds({ x: 200, y: 150, width: 640, height: 800 })
    const onRequestReveal = vi.fn()
    const dragStates: boolean[] = []
    const overlay = new ImmersiveHandleOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      onDragStateChanged: (dragging) => dragStates.push(dragging),
      onRequestReveal,
    })

    try {
      overlay.init(parent as unknown as Electron.BaseWindow)
      overlay.syncLayout({
        visible: true,
        showHandlePill: true,
        dragAreaHeight: 20,
        anchorBounds: { x: 200, y: 150, width: 640, height: 800 },
        theme: 'light',
        title: 'Handle',
      })
      const overlayWin = createdWindows[1]
      overlayWin.webContents.emit('did-finish-load')
      overlayWin.webContents.send.mockClear()
      parent.setBounds.mockClear()

      // 1. Strip drag hands off immediately to performWinWindowDrag(parent)
      winHelperState.performDragResult = true
      cursorPoint.x = 300
      cursorPoint.y = 155
      overlay.beginDrag('strip')
      expect(winHelperState.performDrag).toHaveBeenCalledTimes(1)
      expect(winHelperState.performDrag).toHaveBeenCalledWith(parent)
      expect(overlay.isDragging()).toBe(true)

      // Renderer-side lostpointercapture/blur endDrag(true) is ignored during native Win32 drag
      overlay.endDrag(true)
      expect(overlay.isDragging()).toBe(true)

      // Owned Win32 overlay still tracks mainWindow move updates during native drag
      overlayWin.setBounds.mockClear()
      overlay.syncLayout({
        visible: true,
        showHandlePill: true,
        dragAreaHeight: 20,
        anchorBounds: { x: 320, y: 210, width: 640, height: 800 },
        theme: 'light',
        title: 'Handle',
      })
      expect(overlayWin.setBounds).toHaveBeenCalledWith({
        x: 320 + IMMERSIVE_HANDLE_EDGE_MARGIN,
        y: 210,
        width: 640 - IMMERSIVE_HANDLE_EDGE_MARGIN * 2,
        height: IMMERSIVE_HANDLE_HEIGHT,
      })

      // Native drag completion finishes cleanly without revealing toolbar
      overlay.finishNativeDrag()
      expect(overlay.isDragging()).toBe(false)
      expect(parent.setBounds).not.toHaveBeenCalled()
      expect(overlayWin.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_ENDED,
        undefined,
      )
      expect(onRequestReveal).not.toHaveBeenCalled()

      // 2. Short click (<4px) on handle pill still reveals toolbar without native drag
      winHelperState.performDrag.mockClear()
      cursorPoint.x = 520
      cursorPoint.y = 216
      overlay.beginDrag('handle')
      expect(winHelperState.performDrag).not.toHaveBeenCalled()
      cursorPoint.x = 521
      cursorPoint.y = 217
      overlay.updateDrag()
      expect(winHelperState.performDrag).not.toHaveBeenCalled()
      overlay.endDrag(false)
      expect(onRequestReveal).toHaveBeenCalledTimes(1)

      // 3. Handle pill drag >=4px hands off to native Win32 drag and finishes on finishNativeDrag
      winHelperState.performDrag.mockClear()
      parent.setBounds.mockClear()
      cursorPoint.x = 520
      cursorPoint.y = 216
      overlay.beginDrag('handle')
      cursorPoint.x = 534
      cursorPoint.y = 230
      overlay.updateDrag()
      expect(winHelperState.performDrag).toHaveBeenCalledTimes(1)
      expect(winHelperState.performDrag).toHaveBeenCalledWith(parent)
      expect(parent.setBounds).not.toHaveBeenCalled()
      overlay.endDrag(true)
      expect(overlay.isDragging()).toBe(true)
      overlay.finishNativeDrag()
      expect(overlay.isDragging()).toBe(false)
      expect(onRequestReveal).toHaveBeenCalledTimes(1)

      // 4. Fallback to setBounds when performWinWindowDrag returns false
      winHelperState.performDrag.mockClear()
      winHelperState.performDragResult = false
      parent.setBounds.mockClear()
      cursorPoint.x = 300
      cursorPoint.y = 215
      overlay.beginDrag('strip')
      expect(winHelperState.performDrag).toHaveBeenCalledTimes(1)
      cursorPoint.x = 340
      cursorPoint.y = 255
      overlay.updateDrag()
      expect(parent.setBounds).toHaveBeenLastCalledWith({
        x: 240,
        y: 190,
        width: 640,
        height: 800,
      })
      overlay.endDrag(false)
      expect(dragStates).toEqual([true, false, true, false, true, false, true, false])
    } finally {
      overlay.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('prefers native delta move helpers before setBounds during fallback drag on win32 and darwin', () => {
    const originalPlatform = process.platform
    try {
      for (const plat of ['win32', 'darwin'] as const) {
        Object.defineProperty(process, 'platform', { value: plat, configurable: true })
        const parent = new MockBrowserWindow({})
        parent.setBounds({ x: 200, y: 150, width: 640, height: 800 })
        parent.showInactive()
        winHelperState.performDragResult = false
        winHelperState.moveDeltaResult = true
        winHelperState.moveByDelta.mockClear()
        macHelperState.performDragResult = false
        macHelperState.moveDeltaResult = true
        macHelperState.moveByDelta.mockClear()

        const overlay = new ImmersiveHandleOverlay({
          preloadDir: 'C:/preload',
          rendererDir: 'C:/renderer',
          onRequestReveal: vi.fn(),
        })
        overlay.init(parent as unknown as Electron.BrowserWindow)
        overlay.syncLayout({
          visible: true,
          showHandlePill: true,
          dragAreaHeight: 12,
          handleOpacity: 0.5,
          anchorBounds: { x: 200, y: 150, width: 640, height: 800 },
          theme: 'light',
          title: 'Handle',
        })

        cursorPoint.x = 300
        cursorPoint.y = 160
        overlay.beginDrag('strip')
        parent.setBounds.mockClear()
        cursorPoint.x = 320
        cursorPoint.y = 170
        overlay.updateDrag()

        if (plat === 'win32') {
          // 200->220 & 150->160 at mocked 1.5x scale -> physical delta (30, 15)
          expect(winHelperState.moveByDelta).toHaveBeenCalledWith(parent, 30, 15)
        } else {
          expect(macHelperState.moveByDelta).toHaveBeenCalledWith(parent, 20, 10)
        }
        expect(parent.setBounds).not.toHaveBeenCalled()
        overlay.endDrag(false)
        overlay.dispose()
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('locks drag-start width across win32 fractional-DPI setBounds ticks and skips native delta move across mixed-DPI displays', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const prevScaleForX = winHelperState.scaleForX
    try {
      const parent = new MockBrowserWindow({})
      parent.setBounds({ x: 200, y: 150, width: 640, height: 800 })
      parent.showInactive()
      // Simulate fractional DPI inflation (+2 DIP width on every setBounds -> getBounds round-trip)
      let currentBounds = { x: 200, y: 150, width: 640, height: 800 }
      parent.getBounds = () => ({ ...currentBounds })
      parent.setBounds = vi.fn((rect: { x: number; y: number; width: number; height: number }) => {
        currentBounds = { ...rect, width: rect.width + 2 }
      })

      winHelperState.performDragResult = false
      winHelperState.moveDeltaResult = true
      winHelperState.moveByDelta.mockClear()
      // Monitor boundary at x >= 230 with a different scale factor (1.25 -> 1.5)
      winHelperState.scaleForX = (x: number) => (x >= 230 ? 1.5 : 1.25)

      const overlay = new ImmersiveHandleOverlay({
        preloadDir: 'C:/preload',
        rendererDir: 'C:/renderer',
        onRequestReveal: vi.fn(),
      })
      overlay.init(parent as unknown as Electron.BrowserWindow)
      overlay.syncLayout({
        visible: true,
        showHandlePill: true,
        dragAreaHeight: 12,
        handleOpacity: 0.5,
        anchorBounds: { x: 200, y: 150, width: 640, height: 800 },
        theme: 'light',
        title: 'Handle',
      })

      cursorPoint.x = 300
      cursorPoint.y = 160
      overlay.beginDrag('strip')
      parent.setBounds.mockClear()

      // First tick crosses into x=240 (1.25 -> 1.5): must NOT call moveWinWindowByDelta, must lock width=640
      cursorPoint.x = 340
      cursorPoint.y = 180
      overlay.updateDrag()
      expect(winHelperState.moveByDelta).not.toHaveBeenCalled()
      expect(parent.setBounds).toHaveBeenLastCalledWith({
        x: 240,
        y: 170,
        width: 640,
        height: 800,
      })

      // Even though getBounds() now reports width=642, second tick (with moveDelta disabled) must still pass width=640
      winHelperState.moveDeltaResult = false
      cursorPoint.x = 360
      cursorPoint.y = 190
      overlay.updateDrag()
      expect(parent.setBounds).toHaveBeenLastCalledWith({
        x: 260,
        y: 180,
        width: 640,
        height: 800,
      })

      overlay.endDrag(false)
      overlay.dispose()
    } finally {
      winHelperState.scaleForX = prevScaleForX
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('defers re-showing hidden handle overlay on darwin when toolbar collapses while main window is unfocused, and restores on focus', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    try {
      const parent = new MockBrowserWindow({})
      parent.focused = true
      parent.setBounds({ x: 100, y: 80, width: 820, height: 600 })

      const overlay = new ImmersiveHandleOverlay({
        preloadDir: '/tmp/preload',
        rendererDir: '/tmp/renderer',
      })
      overlay.init(parent as unknown as Electron.BrowserWindow)

      const layoutParams = {
        visible: true,
        showHandlePill: true,
        dragAreaHeight: 12,
        handleOpacity: 0.5,
        anchorBounds: { x: 100, y: 80, width: 820, height: 600 },
        theme: 'dark' as const,
        title: 'Handle',
      }

      // Initial focused show materialises and raises the overlay
      overlay.syncLayout(layoutParams)
      const overlayWin = createdWindows[1]
      overlayWin.webContents.emit('did-finish-load')
      expect(overlayWin.showInactive).toHaveBeenCalledTimes(1)
      expect(overlayWin.moveTop).toHaveBeenCalledTimes(1)
      expect(overlayWin.isVisible()).toBe(true)

      // Revealing the immersive toolbar hides the handle overlay
      overlay.hideImmediate()
      expect(overlayWin.isVisible()).toBe(false)

      // External window opens (parent blurs) and 200ms later toolbar collapses -> must NOT re-show or moveTop
      parent.focused = false
      overlayWin.webContents.send.mockClear()
      overlay.syncLayout(layoutParams)
      expect(overlayWin.showInactive).toHaveBeenCalledTimes(1)
      expect(overlayWin.moveTop).toHaveBeenCalledTimes(1)
      expect(overlayWin.isVisible()).toBe(false)
      expect(overlayWin.webContents.send).toHaveBeenCalledWith(
        IPC_CHANNELS.IMMERSIVE_HANDLE_STATE,
        expect.objectContaining({ visible: true, showHandlePill: true }),
      )

      // Focusing the main window triggers syncLayout again and shows the handle overlay
      parent.focused = true
      overlay.syncLayout(layoutParams)
      expect(overlayWin.showInactive).toHaveBeenCalledTimes(2)
      expect(overlayWin.moveTop).toHaveBeenCalledTimes(2)
      expect(overlayWin.isVisible()).toBe(true)

      overlay.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })
})
