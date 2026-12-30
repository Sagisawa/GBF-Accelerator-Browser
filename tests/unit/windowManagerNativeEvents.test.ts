import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  MockBrowserWindow,
  MockView,
  MockWebContentsView,
  cursorState,
  winSnapMockState,
  macClipMockState,
} = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  class MockWC extends EE {
    private destroyed = false
    private zoomFactor = 1
    readonly navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
      goBack: () => {},
      goForward: () => {},
    }
    readonly debugger = {
      isAttached: () => false,
      attach: () => {},
      detach: () => {},
      sendCommand: async () => ({}),
    }
    isDestroyed = () => this.destroyed
    setBackgroundThrottling = () => {}
    setZoomFactor = (z: number) => {
      this.zoomFactor = z
    }
    getZoomFactor = () => this.zoomFactor
    isAudioMuted = () => false
    setAudioMuted = () => {}
    setWindowOpenHandler = () => {}
    setUserAgent = () => {}
    insertCSS = async () => ''
    getURL = () => 'https://game.granbluefantasy.jp/'
    getTitle = () => 'Granblue Fantasy'
    loadURL = async () => {}
    reload = () => {}
    loadFile = async () => {}
    send = vi.fn()
    sendInputEvent = vi.fn()
    focus = vi.fn()
    close = () => {
      this.destroyed = true
    }
  }

  class MockViewClass {
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    visible = true
    children: MockViewClass[] = []
    addChildView(child: MockViewClass): void {
      this.children.push(child)
    }
    removeChildView(child: MockViewClass): void {
      this.children = this.children.filter((c) => c !== child)
    }
    setBackgroundColor(): void {}
    setBounds(b: { x: number; y: number; width: number; height: number }): void {
      this.bounds = { ...b }
    }
    getBounds() {
      return { ...this.bounds }
    }
    setVisible(v: boolean): void {
      this.visible = v
    }
  }

  class MockWebContentsViewClass extends MockViewClass {
    readonly webContents = new MockWC()
  }

  class MockBrowserWindowClass extends EE {
    readonly webContents = new MockWC()
    readonly contentView = new MockViewClass()
    bounds = { x: 100, y: 100, width: 960, height: 760 }
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }> = []
    focused = true
    maximized = false
    minimized = false
    fullScreen = false
    visible = true
    destroyed = false
    windowMessageHooks = new Map<number, () => void>()

    constructor(opts?: { x?: number; y?: number; width?: number; height?: number }) {
      super()
      if (opts) {
        this.bounds = {
          x: opts.x ?? 100,
          y: opts.y ?? 100,
          width: opts.width ?? 960,
          height: opts.height ?? 760,
        }
      }
    }

    isDestroyed = () => this.destroyed
    isMaximized = () => this.maximized
    isMinimized = () => this.minimized
    isFullScreen = () => this.fullScreen
    isVisible = () => this.visible
    isFocused = () => this.focused
    isAlwaysOnTop = () => false
    setAlwaysOnTop = vi.fn()
    setMinimumSize = vi.fn()
    setBackgroundColor = vi.fn()
    setTitle = vi.fn()
    setWindowButtonVisibility = vi.fn()
    hookWindowMessage = (msg: number, cb: () => void) => {
      this.windowMessageHooks.set(msg, cb)
    }
    getNativeWindowHandle = () => Buffer.alloc(8, 1)
    getBounds = () => ({ ...this.bounds })
    getContentBounds = () => ({ ...this.bounds })
    getSize = (): [number, number] => [this.bounds.width, this.bounds.height]
    getContentSize = (): [number, number] => [this.bounds.width, this.bounds.height]
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.setBoundsCalls.push({ ...next })
      this.bounds = { ...next }
    })
    loadFile = async () => {}
    loadURL = async () => {}
    close = () => {
      this.destroyed = true
      this.emit('closed')
    }
    destroy = () => {
      this.destroyed = true
      this.emit('closed')
    }
  }

  const cursor = { x: 500, y: 500 }

  const winSnapState = {
    performDragResult: true,
    cursorWatchEnabled: true,
    onNativeDragEnded: null as (() => void) | null,
    cursorListeners: new Set<() => void>(),
    performWinWindowDrag: vi.fn((_win?: unknown) => winSnapState.performDragResult),
    registerWinCursorMoveListener: vi.fn((_win: unknown, listener: () => void) => {
      if (!winSnapState.cursorWatchEnabled) return null
      winSnapState.cursorListeners.add(listener)
      return () => {
        winSnapState.cursorListeners.delete(listener)
      }
    }),
    emitCursorMove: () => {
      for (const cb of Array.from(winSnapState.cursorListeners)) cb()
    },
  }

  const macClipState = {
    monitorActive: true,
    cursorListeners: new Set<() => void>(),
    registerMacMouseMoveListener: vi.fn((listener: () => void) => {
      macClipState.cursorListeners.add(listener)
      return () => {
        macClipState.cursorListeners.delete(listener)
      }
    }),
    emitCursorMove: () => {
      for (const cb of Array.from(macClipState.cursorListeners)) cb()
    },
  }

  return {
    MockBrowserWindow: MockBrowserWindowClass,
    MockView: MockViewClass,
    MockWebContentsView: MockWebContentsViewClass,
    cursorState: cursor,
    winSnapMockState: winSnapState,
    macClipMockState: macClipState,
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    isPackaged: false,
  },
  BaseWindow: MockBrowserWindow,
  BrowserWindow: MockBrowserWindow,
  View: MockView,
  WebContentsView: MockWebContentsView,
  clipboard: { writeText: vi.fn() },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  screen: {
    getDisplayMatching: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    })),
    getPrimaryDisplay: vi.fn(() => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    })),
    getCursorScreenPoint: vi.fn(() => ({ x: cursorState.x, y: cursorState.y })),
  },
}))

vi.mock('../../src/main/winSnapHelper', () => ({
  performWinWindowDrag: (win: unknown) => winSnapMockState.performWinWindowDrag(win),
  registerWinCursorMoveListener: (win: unknown, cb: () => void) =>
    winSnapMockState.registerWinCursorMoveListener(win, cb),
  queryWinWindowArranged: () => null,
  WinSnapMaximizeController: class {
    attach(_win: unknown, callbacks: { onNativeDragEnded?: () => void }): boolean {
      winSnapMockState.onNativeDragEnded = callbacks.onNativeDragEnded ?? null
      return true
    }
    syncRect(): void {}
    detach(): void {
      winSnapMockState.onNativeDragEnded = null
    }
    isAttached(): boolean {
      return true
    }
    supportsTopDragBand(): boolean {
      return true
    }
    syncTopDragBand(): boolean {
      return true
    }
    supportsDirectResizeMinContentWidth(): boolean {
      return true
    }
    syncDirectResizeMinContentWidth(): boolean {
      return true
    }
  },
}))

vi.mock('../../src/main/macClipHelper', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../../src/main/macClipHelper')>()
  return {
    ...orig,
    enableMacWindowDragMonitor: vi.fn(() => true),
    isMacMouseMoveMonitorActive: vi.fn(() => macClipMockState.monitorActive),
    isMacPrimaryMouseButtonPressed: vi.fn(() => false),
    performMacWindowDrag: vi.fn(() => false),
    registerMacMouseDragListener: vi.fn(() => () => {}),
    registerMacMouseMoveListener: (cb: () => void) =>
      macClipMockState.registerMacMouseMoveListener(cb),
  }
})

import { WindowManager } from '../../src/main/windowManager'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

describe('WindowManager native drag & event-driven immersive hover', () => {
  const originalPlatform = process.platform

  afterEach(() => {
    vi.useRealTimers()
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    cursorState.x = 500
    cursorState.y = 500
    winSnapMockState.performDragResult = true
    winSnapMockState.cursorWatchEnabled = true
    winSnapMockState.onNativeDragEnded = null
    winSnapMockState.cursorListeners.clear()
    winSnapMockState.performWinWindowDrag.mockClear()
    winSnapMockState.registerWinCursorMoveListener.mockClear()
    macClipMockState.monitorActive = true
    macClipMockState.cursorListeners.clear()
    macClipMockState.registerMacMouseMoveListener.mockClear()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('hands off Windows inline header drag to performWinWindowDrag, ignores handoff endMainWindowDrag, and notifies onNativeDragEnded', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const dir = makeTempDir('wm-win-native-drag-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const onNativeDragEnded = vi.fn()
    wm.setOnNativeDragEnded(onNativeDragEnded)

    try {
      const { mainWindow } = wm.createWindows()
      const win = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
      wm.setToolPanelAttachmentMode('inline')
      if (wm.getLayoutState().rightCollapsed) {
        wm.toggleRightCollapse()
      }
      wm.toggleImmersiveMode()
      win.setBoundsCalls.length = 0

      cursorState.x = 800
      cursorState.y = 120
      wm.beginMainWindowDrag()
      expect(winSnapMockState.performWinWindowDrag).toHaveBeenCalledTimes(1)
      expect(winSnapMockState.performWinWindowDrag).toHaveBeenCalledWith(mainWindow)

      // Subsequent JS move updates do not call setBounds while OS native drag owns movement
      cursorState.x = 860
      cursorState.y = 180
      wm.updateMainWindowDrag()
      expect(win.setBoundsCalls).toHaveLength(0)

      // Renderer-side lostpointercapture/blur endMainWindowDrag() is ignored while Win32 native drag runs
      wm.endMainWindowDrag()
      expect(
        (wm as unknown as { activeMainWindowDrag: { nativeDrag: boolean } | null })
          .activeMainWindowDrag?.nativeDrag,
      ).toBe(true)

      // Native drag completion clears drag state and forwards to ProfileRuntime callback
      winSnapMockState.onNativeDragEnded?.()
      expect(
        (wm as unknown as { activeMainWindowDrag: unknown }).activeMainWindowDrag,
      ).toBeNull()
      expect(onNativeDragEnded).toHaveBeenCalledTimes(1)
    } finally {
      wm.dispose()
    }
  })

  it('drives Windows immersive hover reveal and hide via native cursor events with zero setInterval polling', () => {
    vi.useFakeTimers()
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const dir = makeTempDir('wm-win-event-hover-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      const { mainWindow } = wm.createWindows()
      const bounds = mainWindow.getContentBounds()
      const centerX = bounds.x + Math.floor(bounds.width / 2)

      wm.toggleImmersiveMode()
      wm.setImmersiveToolbarTrigger('hover')
      wm.setImmersiveHoverDelayMs(200)

      // Native cursor watch is registered and NO polling interval is running
      expect(winSnapMockState.cursorListeners.size).toBe(1)
      expect((wm as unknown as { immersiveHoverTimer: unknown }).immersiveHoverTimer).toBeNull()

      // Moving cursor into hotzone WITHOUT a native cursor event does nothing even as time passes
      cursorState.x = centerX
      cursorState.y = bounds.y + 2
      vi.advanceTimersByTime(1000)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)

      // Native cursor event arms a single one-shot dwell timer (200ms)
      winSnapMockState.emitCursorMove()
      vi.advanceTimersByTime(150)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)
      vi.advanceTimersByTime(60)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)

      // Works even when unfocused on Windows without enabling a poll interval
      ;(mainWindow as unknown as InstanceType<typeof MockBrowserWindow>).focused = false
      mainWindow.emit('blur')
      expect((wm as unknown as { immersiveHoverTimer: unknown }).immersiveHoverTimer).toBeNull()

      // Leaving revealed toolbar arms one-shot hide timer (200ms) and cancels if re-entered
      cursorState.y = bounds.y + 120
      winSnapMockState.emitCursorMove()
      vi.advanceTimersByTime(120)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
      cursorState.y = bounds.y + 10
      winSnapMockState.emitCursorMove()
      vi.advanceTimersByTime(300)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)

      // Leaving and staying outside collapses cleanly after 200ms
      cursorState.y = bounds.y + 120
      winSnapMockState.emitCursorMove()
      vi.advanceTimersByTime(210)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)

      // With 0ms hide delay in event-driven mode, focusAddressBar() while cursor is over game
      // must NOT synchronously collapse during syncWatch(), and collapses immediately upon blur
      wm.setImmersiveToolbarHideDelayMs(0)
      cursorState.y = bounds.y + 200
      wm.focusAddressBar()
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
      winSnapMockState.emitCursorMove()
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
      wm.setAddressBarFocused(true)
      vi.advanceTimersByTime(600)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
      wm.setAddressBarFocused(false)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)
      // Grace expires cleanly if focus never arrives
      wm.focusAddressBar()
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
      vi.advanceTimersByTime(500)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)
      wm.setImmersiveToolbarHideDelayMs(200)

      // Exiting immersive mode unsubscribes native cursor watch
      wm.toggleImmersiveMode()
      expect(winSnapMockState.cursorListeners.size).toBe(0)
    } finally {
      wm.dispose()
    }
  })

  it('uses macOS native mouse monitor with zero polling while focused and falls back to polling only while unfocused', () => {
    vi.useFakeTimers()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const dir = makeTempDir('wm-mac-event-hover-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      const { mainWindow } = wm.createWindows()
      const win = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
      const bounds = mainWindow.getContentBounds()
      const centerX = bounds.x + Math.floor(bounds.width / 2)

      wm.toggleImmersiveMode()
      wm.setImmersiveToolbarTrigger('hover')
      wm.setImmersiveHoverDelayMs(200)

      // Focused macOS window uses native NSEvent monitor with zero setInterval polling
      expect(macClipMockState.cursorListeners.size).toBe(1)
      expect((wm as unknown as { immersiveHoverTimer: unknown }).immersiveHoverTimer).toBeNull()

      cursorState.x = centerX
      cursorState.y = bounds.y + 2
      macClipMockState.emitCursorMove()
      vi.advanceTimersByTime(150)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)
      vi.advanceTimersByTime(60)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)

      // Collapse back via native move outside
      cursorState.y = bounds.y + 140
      macClipMockState.emitCursorMove()
      vi.advanceTimersByTime(210)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)

      // Losing focus falls back to poll timer so unfocused hover still works on macOS
      win.focused = false
      mainWindow.emit('blur')
      expect((wm as unknown as { immersiveHoverTimer: unknown }).immersiveHoverTimer).not.toBeNull()

      // Regaining focus stops the poll timer immediately and returns to zero-poll event mode
      win.focused = true
      mainWindow.emit('focus')
      expect((wm as unknown as { immersiveHoverTimer: unknown }).immersiveHoverTimer).toBeNull()
    } finally {
      wm.dispose()
    }
  })
})
