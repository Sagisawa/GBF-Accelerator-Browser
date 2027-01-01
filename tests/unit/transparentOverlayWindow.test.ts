import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  createdWindows,
  MockOverlayBrowserWindow,
  cursorState,
  mouseButtonState,
  macMouseListeners,
  macDragListeners,
  mockSetMacWindowAcceptsMouseMoved,
  mockSetMacWindowExcludedFromWindowsMenu,
  mockRegisterMacMouseMoveListener,
  mockRegisterMacMouseDragListener,
  mockIsMacPrimaryMouseButtonPressed,
  winCursorWatchState,
  mockRegisterWinCursorMoveListener,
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
    private opacity = 1
    private bounds = { x: 0, y: 0, width: 0, height: 0 }

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn((flag: boolean) => {
      this.alwaysOnTop = flag
    })
    isAlwaysOnTop = vi.fn(() => this.alwaysOnTop)
    getOpacity = vi.fn(() => this.opacity)
    setOpacity = vi.fn((next: number) => {
      this.opacity = next
    })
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
  const buttonState = { primaryDown: false }
  const listeners = new Set<() => void>()
  const dragListeners = new Set<(isMouseUp: boolean) => void>()
  const setAcceptsMouseMoved = vi.fn()
  const setExcludedFromWindowsMenu = vi.fn()
  const registerMouseMoveListener = vi.fn((listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  })
  const registerMouseDragListener = vi.fn((listener: (isMouseUp: boolean) => void) => {
    dragListeners.add(listener)
    return () => {
      dragListeners.delete(listener)
    }
  })
  const isPrimaryPressed = vi.fn(() => buttonState.primaryDown)
  const winWatch = {
    enabled: false,
    listenersByWin: new Map<unknown, Set<() => void>>(),
    emit: (win: unknown) => {
      const set = winWatch.listenersByWin.get(win)
      if (!set) return
      for (const cb of Array.from(set)) cb()
    },
  }
  const registerWinCursor = vi.fn((win: unknown, listener: () => void) => {
    if (!winWatch.enabled || !win) return null
    let set = winWatch.listenersByWin.get(win)
    if (!set) {
      set = new Set<() => void>()
      winWatch.listenersByWin.set(win, set)
    }
    set.add(listener)
    return () => {
      set!.delete(listener)
      if (set!.size === 0) {
        winWatch.listenersByWin.delete(win)
      }
    }
  })

  return {
    createdWindows: windows,
    MockOverlayBrowserWindow: MockWindow,
    cursorState: cursor,
    mouseButtonState: buttonState,
    macMouseListeners: listeners,
    macDragListeners: dragListeners,
    mockSetMacWindowAcceptsMouseMoved: setAcceptsMouseMoved,
    mockSetMacWindowExcludedFromWindowsMenu: setExcludedFromWindowsMenu,
    mockRegisterMacMouseMoveListener: registerMouseMoveListener,
    mockRegisterMacMouseDragListener: registerMouseDragListener,
    mockIsMacPrimaryMouseButtonPressed: isPrimaryPressed,
    winCursorWatchState: winWatch,
    mockRegisterWinCursorMoveListener: registerWinCursor,
  }
})

vi.mock('../../src/main/winSnapHelper', () => ({
  registerWinCursorMoveListener: mockRegisterWinCursorMoveListener,
}))

vi.mock('../../src/main/macClipHelper', () => ({
  setMacWindowAcceptsMouseMoved: mockSetMacWindowAcceptsMouseMoved,
  setMacWindowExcludedFromWindowsMenu: mockSetMacWindowExcludedFromWindowsMenu,
  registerMacMouseMoveListener: mockRegisterMacMouseMoveListener,
  registerMacMouseDragListener: mockRegisterMacMouseDragListener,
  isMacPrimaryMouseButtonPressed: mockIsMacPrimaryMouseButtonPressed,
}))

vi.mock('electron', () => ({
  BrowserWindow: MockOverlayBrowserWindow,
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getCursorScreenPoint: () => ({ x: cursorState.x, y: cursorState.y }),
  },
}))

import { screen } from 'electron'
import { GameSurfaceOverlay } from '../../src/main/gameSurfaceOverlay'
import {
  CURSOR_POLL_INTERVAL_MS,
  CursorPollRegistry,
  shouldForwardCursorWhileInteractive,
  shouldPollCursor,
  TransparentOverlayWindow,
} from '../../src/main/transparentOverlayWindow'
import { ExtensionNotificationOverlay } from '../../src/main/extensionNotificationOverlay'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST } from '../../src/shared/bookmarks'
import { resolveExtensionNotificationMaxItems } from '../../src/shared/extensionNotification'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'

afterEach(() => {
  createdWindows.length = 0
  macMouseListeners.clear()
  macDragListeners.clear()
  mouseButtonState.primaryDown = false
  mockSetMacWindowAcceptsMouseMoved.mockClear()
  mockSetMacWindowExcludedFromWindowsMenu.mockClear()
  mockRegisterMacMouseMoveListener.mockClear()
  mockRegisterMacMouseDragListener.mockClear()
  mockIsMacPrimaryMouseButtonPressed.mockClear()
  winCursorWatchState.enabled = false
  winCursorWatchState.listenersByWin.clear()
  mockRegisterWinCursorMoveListener.mockClear()
  delete process.env.ELECTRON_RENDERER_URL
})

describe('TransparentOverlayWindow', () => {
  it('handles init, dev/prod URL loading, readiness, interactive toggle, bounds diffing, and dispose', () => {
    process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173/'
    const onReady = vi.fn()
    const onClosed = vi.fn()

    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
      onReady,
      onClosed,
    })

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    host.init(parent)
    expect(createdWindows).toHaveLength(2)
    const win = createdWindows[1]
    expect(win.loadURL).toHaveBeenCalledWith('http://localhost:5173/gameSurfaceOverlay.html')
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true })
    expect(win.setMenuBarVisibility).toHaveBeenCalledWith(false)
    expect(mockSetMacWindowExcludedFromWindowsMenu).toHaveBeenCalledWith(win, true)

    // Not ready until did-finish-load
    expect(host.isReady()).toBe(false)
    expect(host.send('test:chan', { ok: 1 })).toBe(false)

    win.webContents.emit('did-finish-load')
    expect(onReady).toHaveBeenCalledTimes(1)
    expect(host.isReady()).toBe(true)
    expect(host.send('test:chan', { ok: 1 })).toBe(true)
    expect(win.webContents.send).toHaveBeenCalledWith('test:chan', { ok: 1 })

    // Bounds diffing skips identical setBounds
    expect(host.setBoundsIfChanged({ x: 10, y: 20, width: 150, height: 600 })).toBe(true)
    expect(host.setBoundsIfChanged({ x: 10, y: 20, width: 150, height: 600 })).toBe(false)
    expect(win.setBounds).toHaveBeenCalledTimes(1)

    // Interactive toggle deduplicates
    host.setInteractive(true)
    host.setInteractive(true)
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(false)
    host.setInteractive(false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledTimes(3)

    // Prod loadFile path when ELECTRON_RENDERER_URL is unset
    delete process.env.ELECTRON_RENDERER_URL
    host.dispose()
    expect(onClosed).toHaveBeenCalledTimes(1)
    expect(host.isAlive()).toBe(false)

    host.init(parent)
    const prodWin = createdWindows[2]
    expect(prodWin.loadFile).toHaveBeenCalledTimes(1)
    host.dispose()
  })

  it.each([
    { platform: 'win32', expected: true },
    { platform: 'darwin', expected: false },
  ] as const)(
    'sets minimizable: $expected on $platform to avoid Chromium DComp software fallback',
    ({ platform, expected }) => {
      const originalPlatform = process.platform
      let host: TransparentOverlayWindow | null = null
      try {
        Object.defineProperty(process, 'platform', { value: platform, configurable: true })
        host = new TransparentOverlayWindow({
          preloadDir: platform === 'win32' ? 'C:/app/preload' : '/app/preload',
          rendererDir: platform === 'win32' ? 'C:/app/renderer' : '/app/renderer',
          preloadFile: 'extensionNotificationPreload.js',
          htmlFile: 'extensionNotification.html',
          alwaysOnTop: true,
          alwaysOnTopLevel: 'pop-up-menu',
        })
        host.init()
        const overlayWin = createdWindows[createdWindows.length - 1]
        expect(overlayWin.options.minimizable).toBe(expected)
      } finally {
        host?.dispose()
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      }
    },
  )

  it('forces setOpacity(1) on win32 init even at full opacity and skips it on darwin', () => {
    const originalPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      const parentWin = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
      const winHost = new TransparentOverlayWindow({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        preloadFile: 'gameSurfaceOverlayPreload.js',
        htmlFile: 'gameSurfaceOverlay.html',
      })
      winHost.init(parentWin)
      const overlayWin = createdWindows[createdWindows.length - 1]
      expect(overlayWin.setOpacity).toHaveBeenCalledTimes(1)
      expect(overlayWin.setOpacity).toHaveBeenCalledWith(1)
      winHost.dispose()

      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      const parentMac = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
      const macHost = new TransparentOverlayWindow({
        preloadDir: '/app/preload',
        rendererDir: '/app/renderer',
        preloadFile: 'gameSurfaceOverlayPreload.js',
        htmlFile: 'gameSurfaceOverlay.html',
      })
      macHost.init(parentMac)
      const overlayMac = createdWindows[createdWindows.length - 1]
      expect(overlayMac.setOpacity).not.toHaveBeenCalled()
      macHost.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('blocks showInactive() when parent is minimized, hidden, or destroyed and allows unparented hosts', () => {
    const parent = new MockOverlayBrowserWindow({})

    // 1. Parent minimized
    const minimizedHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
    })
    try {
      minimizedHost.init(parent as unknown as Electron.BrowserWindow)
      const win = createdWindows[createdWindows.length - 1]
      expect(win.isVisible()).toBe(false)

      parent.minimized = true
      minimizedHost.showInactive()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(minimizedHost.isVisible()).toBe(false)

      // Once restored, showInactive() works again
      parent.minimized = false
      minimizedHost.showInactive()
      expect(win.showInactive).toHaveBeenCalledTimes(1)
      expect(minimizedHost.isVisible()).toBe(true)
    } finally {
      minimizedHost.dispose()
    }

    // 2. Parent hidden (!parent.isVisible())
    parent.minimized = false
    parent.hide()
    const hiddenHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
    })
    try {
      hiddenHost.init(parent as unknown as Electron.BrowserWindow)
      const win = createdWindows[createdWindows.length - 1]
      expect(parent.isVisible()).toBe(false)

      hiddenHost.showInactive()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(hiddenHost.isVisible()).toBe(false)

      parent.showInactive()
      hiddenHost.showInactive()
      expect(win.showInactive).toHaveBeenCalledTimes(1)
      expect(hiddenHost.isVisible()).toBe(true)
    } finally {
      hiddenHost.dispose()
    }

    // 3. Parent destroyed
    const destroyedHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
    })
    try {
      destroyedHost.init(parent as unknown as Electron.BrowserWindow)
      const win = createdWindows[createdWindows.length - 1]
      parent.destroy()
      expect(parent.isDestroyed()).toBe(true)

      destroyedHost.showInactive()
      expect(win.showInactive).not.toHaveBeenCalled()
      expect(destroyedHost.isVisible()).toBe(false)
    } finally {
      destroyedHost.dispose()
    }

    // 4. No parent window: ExtensionNotificationOverlay-style host shows normally
    const unparentedHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'extensionNotificationOverlayPreload.js',
      htmlFile: 'extensionNotificationOverlay.html',
    })
    try {
      unparentedHost.init()
      const win = createdWindows[createdWindows.length - 1]
      unparentedHost.showInactive()
      expect(win.showInactive).toHaveBeenCalledTimes(1)
      expect(unparentedHost.isVisible()).toBe(true)
    } finally {
      unparentedHost.dispose()
    }
  })
})

describe('ExtensionNotificationOverlay', () => {
  it('does not pushSnapshot unconditionally on clearAll() when empty or during dispose()', () => {
    const overlay = new ExtensionNotificationOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      getAnchorWindow: () => null,
    })

    // Clearing while empty never creates a window or pushes a snapshot
    overlay.clearAll()
    expect(createdWindows).toHaveLength(0)

    overlay.push({
      id: 'notif-1',
      sourceName: 'Tarou',
      title: 'Raid',
      message: 'Joined',
      createdAt: 1000,
    })
    expect(createdWindows).toHaveLength(1)
    const win = createdWindows[0]
    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledTimes(1)

    // Dispose sets disposed before clearAll so it destroys without pushing a redundant empty snapshot
    overlay.dispose()
    expect(win.webContents.send).toHaveBeenCalledTimes(1)
    expect(win.destroy).toHaveBeenCalledTimes(1)
  })

  it('pushes empty snapshot once when dismissing the last active item', () => {
    const overlay = new ExtensionNotificationOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      getAnchorWindow: () => null,
    })

    overlay.push({
      id: 'notif-1',
      sourceName: 'Tarou',
      title: 'Raid',
      message: 'Joined',
      createdAt: 1000,
    })
    const win = createdWindows[0]
    win.webContents.emit('did-finish-load')
    expect(win.webContents.send).toHaveBeenCalledTimes(1)

    overlay.dismiss('notif-1')
    expect(win.hide).toHaveBeenCalledTimes(1)
    expect(win.webContents.send).toHaveBeenCalledTimes(2)
    expect(win.webContents.send).toHaveBeenLastCalledWith(
      'extensionNotification:snapshot',
      expect.objectContaining({ items: [] }),
    )

    overlay.dispose()
  })

  it('never requests full-screen floating, which would strip the Dock icon', () => {
    const overlay = new ExtensionNotificationOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      getAnchorWindow: () => null,
    })

    overlay.push({
      id: 'notif-1',
      sourceName: 'Tarou',
      title: 'Raid',
      message: 'Joined',
      createdAt: 1000,
    })

    const win = createdWindows[0]
    if (process.platform !== 'darwin') {
      // Only macOS arms the all-Spaces collection behaviour
      expect(win.setVisibleOnAllWorkspaces).not.toHaveBeenCalled()
      overlay.dispose()
      return
    }

    // `visibleOnFullScreen` demotes the app to the accessory activation policy, which
    // makes macOS drop the Dock icon for the rest of the session. Plain all-Spaces
    // visibility is the only arming allowed, and only once per overlay window.
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(1)
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledWith(true)
    expect(win.setVisibleOnAllWorkspaces).not.toHaveBeenCalledWith(true, {
      visibleOnFullScreen: true,
    })

    // Pushing more notices reuses the same window, so nothing re-arms the policy.
    overlay.push({
      id: 'notif-2',
      sourceName: 'Tarou',
      title: 'Raid',
      message: 'Dropped',
      createdAt: 2000,
    })
    expect(createdWindows).toHaveLength(1)
    expect(win.setVisibleOnAllWorkspaces).toHaveBeenCalledTimes(1)

    overlay.dispose()
  })

  it('resolveExtensionNotificationMaxItems caps stack count on shorter workAreas and falls back to 4 for invalid heights', () => {
    expect(resolveExtensionNotificationMaxItems(577)).toBe(2)
    expect(resolveExtensionNotificationMaxItems(680)).toBe(2)
    expect(resolveExtensionNotificationMaxItems(699)).toBe(2)
    expect(resolveExtensionNotificationMaxItems(700)).toBe(3)
    expect(resolveExtensionNotificationMaxItems(728)).toBe(3)
    expect(resolveExtensionNotificationMaxItems(824)).toBe(3)
    expect(resolveExtensionNotificationMaxItems(859)).toBe(3)
    expect(resolveExtensionNotificationMaxItems(860)).toBe(4)
    expect(resolveExtensionNotificationMaxItems(1040)).toBe(4)
    expect(resolveExtensionNotificationMaxItems(1400)).toBe(4)
    expect(resolveExtensionNotificationMaxItems(0)).toBe(4)
    expect(resolveExtensionNotificationMaxItems(Number.NaN)).toBe(4)
  })

  it('caps simultaneous visible cards based on target display workArea height and evicts oldest entries', () => {
    const getPrimarySpy = vi.mocked(screen.getPrimaryDisplay)
    try {
      const pushFour = (overlay: ExtensionNotificationOverlay) => {
        for (let i = 1; i <= 4; i++) {
          overlay.push({
            id: `n-${i}`,
            sourceName: 'Ext',
            title: `Title ${i}`,
            message: `Message ${i}`,
            createdAt: i * 1000,
          })
        }
      }

      // 1080p @ 150% (680px workArea height) -> max 2
      getPrimarySpy.mockReturnValue({ workArea: { x: 0, y: 0, width: 1280, height: 680 } } as never)
      const shortOverlay = new ExtensionNotificationOverlay({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        getAnchorWindow: () => null,
      })
      pushFour(shortOverlay)
      expect(shortOverlay.getSnapshot().items.map((item) => item.id)).toEqual(['n-3', 'n-4'])
      shortOverlay.dispose()

      // 1080p @ 125% (824px workArea height) -> max 3
      getPrimarySpy.mockReturnValue({ workArea: { x: 0, y: 0, width: 1536, height: 824 } } as never)
      const midOverlay = new ExtensionNotificationOverlay({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        getAnchorWindow: () => null,
      })
      pushFour(midOverlay)
      expect(midOverlay.getSnapshot().items.map((item) => item.id)).toEqual(['n-2', 'n-3', 'n-4'])
      midOverlay.dispose()

      // 1080p @ 100% (1040px workArea height) -> max 4
      getPrimarySpy.mockReturnValue({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } } as never)
      const tallOverlay = new ExtensionNotificationOverlay({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        getAnchorWindow: () => null,
      })
      pushFour(tallOverlay)
      expect(tallOverlay.getSnapshot().items.map((item) => item.id)).toEqual([
        'n-1',
        'n-2',
        'n-3',
        'n-4',
      ])

      // Moving to a shorter display and updating n-1 trims to max 2 while preserving n-1
      getPrimarySpy.mockReturnValue({ workArea: { x: 0, y: 0, width: 1280, height: 680 } } as never)
      tallOverlay.push({
        id: 'n-1',
        sourceName: 'Ext',
        title: 'Title 1 (Updated)',
        message: 'Updated on smaller display',
        createdAt: 5000,
      })
      expect(tallOverlay.getSnapshot().items.map((item) => item.id)).toEqual(['n-1', 'n-4'])
      tallOverlay.dispose()
    } finally {
      getPrimarySpy.mockReturnValue({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } } as never)
    }
  })

  it('clears active entries and timers if the overlay window is closed externally', () => {
    vi.useFakeTimers()
    const overlay = new ExtensionNotificationOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      getAnchorWindow: () => null,
    })
    try {
      overlay.push({
        id: 'n-close',
        sourceName: 'Ext',
        title: 'Pending',
        message: 'Should be cleared on close',
        createdAt: 1000,
      })
      overlay.setHover('n-close')
      const win = createdWindows[createdWindows.length - 1]
      expect(overlay.getSnapshot().items).toHaveLength(1)

      win.emit('closed')
      expect(overlay.getSnapshot().items).toEqual([])
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      overlay.dispose()
      vi.useRealTimers()
    }
  })
})

describe('GameSurfaceOverlay.bookmarks', () => {
  it('shrinks bookmark-only mode to left/right strip bounds with topSafeInsetPx: 0 while forwarding effectiveScale and stripWidthPx', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.bookmarks
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    surface.init(parent)
    // Lazy contract: init() only records the host window, no hidden Chromium is spawned.
    expect(createdWindows).toHaveLength(1)

    const state = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, size: 1 as const, followGameZoom: true, scale: 1 },
    }

    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 56, y: 34, width: 640, height: 900 },
      state,
      gameScale: 2,
    })

    // The first real show is what materialises the overlay window.
    const win = createdWindows[1]
    expect(win).toBeDefined()
    win.webContents.emit('did-finish-load')

    expect(win.setBounds).toHaveBeenLastCalledWith({
      x: 56,
      y: 68,
      width: 244,
      height: 866,
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(
      'bookmark:stateChanged',
      expect.objectContaining({
        effectiveScale: 2,
        overlayVisible: true,
        topSafeInsetPx: 0,
        stripWidthPx: 244,
      }),
    )

    // Right-docked bookmark-only overlay aligns to the right edge of clipBounds
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 56, y: 34, width: 640, height: 900 },
      state: {
        ...state,
        config: { ...state.config, position: 'right', followGameZoom: false, scale: 1 },
      },
      gameScale: 2,
    })

    expect(win.setBounds).toHaveBeenLastCalledWith({
      x: 56 + 640 - 150,
      y: 68,
      width: 150,
      height: 866,
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(
      'bookmark:stateChanged',
      expect.objectContaining({
        effectiveScale: 1,
        overlayVisible: true,
        topSafeInsetPx: 0,
        stripWidthPx: 150,
      }),
    )

    // Custom width is forwarded when computing stripWidthPx and host strip bounds
    overlay.syncLayout({
      visible: true,
      clipBounds: { x: 56, y: 34, width: 640, height: 900 },
      state: {
        ...state,
        config: {
          ...state.config,
          size: 4 as const,
          customWidth: 100,
          followGameZoom: false,
          scale: 2,
        },
      },
      gameScale: 2,
    })

    expect(win.setBounds).toHaveBeenLastCalledWith({
      x: 56,
      y: 68,
      width: 296,
      height: 866,
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(
      'bookmark:stateChanged',
      expect.objectContaining({
        effectiveScale: 2,
        topSafeInsetPx: 0,
        stripWidthPx: 296,
      }),
    )

    surface.dispose()
  })
})

describe('lazy overlay creation', () => {
  it('keeps the bookmark overlay dormant until a visible, enabled layout arrives', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.bookmarks
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      expect(createdWindows).toHaveLength(1)

      const enabledState = {
        list: DEFAULT_BOOKMARK_LIST,
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
      }
      const disabledState = {
        ...enabledState,
        config: { ...enabledState.config, enabled: false },
      }
      const clipBounds = { x: 0, y: 0, width: 640, height: 900 }

      // Hidden pane, disabled feature, and missing clip bounds must all stay window-free.
      overlay.syncLayout({ visible: false, clipBounds, state: enabledState })
      overlay.syncLayout({ visible: true, clipBounds, state: disabledState })
      overlay.syncLayout({ visible: true, clipBounds: null, state: enabledState })
      expect(createdWindows).toHaveLength(1)

      // First eligible layout materialises the window and inherits the parent's pin state.
      ;(parent as unknown as InstanceType<typeof MockOverlayBrowserWindow>).setAlwaysOnTop(true)
      overlay.syncLayout({ visible: true, clipBounds, state: enabledState })
      expect(createdWindows).toHaveLength(2)
      const win = createdWindows[1]
      expect(win.isAlwaysOnTop()).toBe(true)

      // Later layout syncs reuse the same window.
      overlay.syncLayout({ visible: true, clipBounds, state: enabledState })
      expect(createdWindows).toHaveLength(2)
    } finally {
      surface.dispose()
    }
  })

  it('keeps syncAlwaysOnTop a no-op while dormant and mirrors the parent pin state once live', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.bookmarks
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      // Syncing while dormant must never spawn a window.
      overlay.syncAlwaysOnTop(true)
      expect(createdWindows).toHaveLength(1)

      overlay.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 0, width: 640, height: 900 },
        state: { list: DEFAULT_BOOKMARK_LIST, config: { ...DEFAULT_BOOKMARK_CONFIG } },
      })
      const win = createdWindows[1]
      expect(win).toBeDefined()
      // Pin state follows the live host window (`parent.isAlwaysOnTop()`).
      expect(win.isAlwaysOnTop()).toBe(false)

      // Once materialised, explicit always-on-top syncs are forwarded immediately.
      overlay.syncAlwaysOnTop(true)
      expect(win.isAlwaysOnTop()).toBe(true)
      overlay.syncAlwaysOnTop(false)
      expect(win.isAlwaysOnTop()).toBe(false)
    } finally {
      surface.dispose()
    }
  })

  it('keeps the floating ball overlay dormant while disabled and materialises on first show', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.floatingBall
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      expect(createdWindows).toHaveLength(1)

      const clipBounds = { x: 0, y: 0, width: 600, height: 800 }
      const state = createDefaultFloatingBallState()

      overlay.syncLayout({
        visible: true,
        clipBounds,
        state: { ...state, enabled: false },
        theme: 'light',
        language: 'zh',
      })
      overlay.syncLayout({
        visible: false,
        clipBounds,
        state,
        theme: 'light',
        language: 'zh',
      })
      overlay.syncLayout({
        visible: true,
        clipBounds,
        state: { ...state, balls: state.balls.map((ball) => ({ ...ball, enabled: false })) },
        theme: 'light',
        language: 'zh',
      })
      expect(createdWindows).toHaveLength(1)
      // Snapshot stays available (fail-closed overlayVisible: false) even with no window materialised.
      expect(overlay.getCurrentSnapshot()).toMatchObject({ overlayVisible: false, balls: [] })

      // Syncing while dormant must not spawn a window; pinning the parent is inherited on first show.
      overlay.syncAlwaysOnTop(true)
      expect(createdWindows).toHaveLength(1)
      ;(parent as unknown as InstanceType<typeof MockOverlayBrowserWindow>).setAlwaysOnTop(true)

      overlay.syncLayout({ visible: true, clipBounds, state, theme: 'light', language: 'zh' })
      expect(createdWindows).toHaveLength(2)
      const win = createdWindows[1]
      expect(win.isAlwaysOnTop()).toBe(true)
      win.webContents.emit('did-finish-load')
      expect(win.webContents.send).toHaveBeenCalledWith(
        'floatingBall:overlaySnapshot',
        expect.objectContaining({ viewportWidth: 600, viewportHeight: 800, overlayVisible: true }),
      )
    } finally {
      surface.dispose()
    }
  })

  it('prewarm materialises the gesture overlay once, before any frame is drawn', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.gesture
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    surface.init(parent)
    expect(createdWindows).toHaveLength(1)

    overlay.prewarm()
    expect(createdWindows).toHaveLength(2)

    // Repeated prewarms reuse the same window.
    overlay.prewarm()
    expect(createdWindows).toHaveLength(2)

    surface.dispose()
    overlay.prewarm()
    expect(createdWindows).toHaveLength(2)
  })
})

describe('CursorPollRegistry', () => {
  it('samples the cursor on an interval only while subscribed', () => {
    vi.useFakeTimers()
    try {
      const readPoint = vi.fn(() => ({ x: 5, y: 6 }))
      const registry = new CursorPollRegistry(readPoint, CURSOR_POLL_INTERVAL_MS)
      const listener = vi.fn()

      const unsubscribe = registry.subscribe(listener)
      expect(registry.subscriberCount).toBe(1)
      expect(readPoint).not.toHaveBeenCalled()

      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(readPoint).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalledWith({ x: 5, y: 6 })

      unsubscribe()
      expect(registry.subscriberCount).toBe(0)
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS * 4)
      expect(readPoint).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps notifying other subscribers when one listener throws', () => {
    vi.useFakeTimers()
    try {
      const registry = new CursorPollRegistry(() => ({ x: 1, y: 2 }), CURSOR_POLL_INTERVAL_MS)
      const healthy = vi.fn()
      registry.subscribe(() => {
        throw new Error('boom')
      })
      registry.subscribe(healthy)

      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(healthy).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('survives a throwing cursor read', () => {
    vi.useFakeTimers()
    try {
      const registry = new CursorPollRegistry(
        () => {
          throw new Error('screen unavailable')
        },
        CURSOR_POLL_INTERVAL_MS,
      )
      const listener = vi.fn()
      registry.subscribe(listener)

      expect(() => vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)).not.toThrow()
      expect(listener).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('only polls on win32 overlays that forward mouse events', () => {
    expect(shouldPollCursor('win32', true)).toBe(true)
    expect(shouldPollCursor('win32', false)).toBe(false)
    expect(shouldPollCursor('darwin', true)).toBe(false)
    expect(shouldPollCursor('linux', true)).toBe(false)
  })

  it('forwards cursor while interactive only on darwin', () => {
    expect(shouldForwardCursorWhileInteractive('darwin')).toBe(true)
    expect(shouldForwardCursorWhileInteractive('win32')).toBe(false)
    expect(shouldForwardCursorWhileInteractive('linux')).toBe(false)
  })
})

describe('win32 cursor forwarding', () => {
  const originalPlatform = process.platform

  function withWin32(): void {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  }

  afterEach(() => {
    Object.defineProperty(process, 'platform', {
      value: originalPlatform,
      configurable: true,
    })
    vi.useRealTimers()
  })

  it('re-delivers mouseMove for a stationary pointer after turning click-through', () => {
    withWin32()
    vi.useFakeTimers()
    cursorState.x = 0
    cursorState.y = 0

    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()

      cursorState.x = 150
      cursorState.y = 150
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledWith({
        type: 'mouseMove',
        x: 50,
        y: 50,
      })

      // A stationary pointer must not spam the renderer.
      const afterFirstSample = win.webContents.sendInputEvent.mock.calls.length
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS * 3)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(afterFirstSample)

      // Turning click-through invalidates the de-dupe cache so hit-testing can run again.
      host.setInteractive(true)
      host.setInteractive(false)
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.webContents.sendInputEvent.mock.calls.length).toBe(afterFirstSample + 1)
    } finally {
      host.dispose()
    }
  })

  it('skips synthetic cursor forwarding while interactive and resumes once click-through is restored', () => {
    withWin32()
    vi.useFakeTimers()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()

      host.setInteractive(true)
      cursorState.x = 140
      cursorState.y = 150
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      cursorState.x = 160
      cursorState.y = 170
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()

      host.setInteractive(false)
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: 60,
        y: 70,
      })
    } finally {
      host.dispose()
    }
  })

  it('pauses cursor polling while hidden and un-wedges unfocused interactive overlays when cursor leaves bounds', () => {
    withWin32()
    vi.useFakeTimers()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)

    try {
      host.init(parent as unknown as Electron.BrowserWindow)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })

      // Before showInactive(): cursor poller is not active yet
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS * 3)
      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()

      host.showInactive()
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)

      // hide() unsubscribes polling so idle CPU stays zero
      host.hide()
      cursorState.x = 130
      cursorState.y = 130
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS * 3)
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)

      // Resume polling on showInactive()
      host.showInactive()
      host.setInteractive(true)
      win.setIgnoreMouseEvents.mockClear()

      // Moving outside bounds while parent IS focused keeps interactive=true (drag-safe)
      cursorState.x = 10
      cursorState.y = 10
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()

      // Moving inside bounds while parent is unfocused keeps interactive=true (unfocused click-safe)
      parent.isFocused.mockReturnValue(false)
      cursorState.x = 150
      cursorState.y = 150
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()

      // Moving outside bounds while interactionActive is true keeps interactive=true even when unfocused
      host.setInteractionActive(true)
      cursorState.x = 10
      cursorState.y = 10
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).not.toHaveBeenCalled()
      host.setInteractionActive(false)

      // Moving outside bounds while parent is unfocused and idle resets interactive=false (anti-wedge)
      // and clears renderer hover/lastInteractive state via mouseMove/mouseLeave(-1, -1)
      win.webContents.sendInputEvent.mockClear()
      cursorState.x = 10
      cursorState.y = 10
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true })
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(1, {
        type: 'mouseMove',
        x: -1,
        y: -1,
      })
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(2, {
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })
    } finally {
      host.dispose()
    }
  })
})

describe('darwin cursor forwarding', () => {
  const originalPlatform = process.platform

  function withDarwin(): void {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  }

  function emitMacMouseMove(): void {
    for (const listener of Array.from(macMouseListeners)) {
      listener()
    }
  }

  function emitMacMouseDrag(isMouseUp: boolean): void {
    for (const listener of Array.from(macDragListeners)) {
      listener(isMouseUp)
    }
  }

  afterEach(() => {
    Object.defineProperty(process, 'platform', {
      value: originalPlatform,
      configurable: true,
    })
  })

  it('keeps forwarding deduplicated inside moves while interactive on darwin', () => {
    withDarwin()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()

      expect(mockRegisterMacMouseMoveListener).toHaveBeenCalledTimes(1)
      expect(macMouseListeners.size).toBe(1)

      host.setInteractive(true)
      cursorState.x = 170
      cursorState.y = 150
      emitMacMouseMove()
      emitMacMouseMove()

      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)
      expect(win.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: 70,
        y: 50,
      })
    } finally {
      host.dispose()
    }
  })

  it('dispatches mouseMove(-1, -1) and mouseLeave(-1, -1) once when leaving bounds while interactive', () => {
    withDarwin()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()

      // Simulate native hover entering and flipping interactive=true without any prior forwarded move.
      host.setInteractive(true)

      cursorState.x = 360
      cursorState.y = 150
      emitMacMouseMove()

      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(2)
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(1, {
        type: 'mouseMove',
        x: -1,
        y: -1,
      })
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(2, {
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // Subsequent moves outside must not spam leave events.
      cursorState.x = 400
      cursorState.y = 200
      emitMacMouseMove()
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(2)
    } finally {
      host.dispose()
    }
  })

  it('skips synthetic cursor forwarding while primary button is pressed on darwin', () => {
    withDarwin()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()
      host.setInteractive(true)

      mouseButtonState.primaryDown = true
      cursorState.x = 360
      cursorState.y = 150
      emitMacMouseMove()

      expect(win.webContents.sendInputEvent).not.toHaveBeenCalled()
    } finally {
      host.dispose()
    }
  })

  it('pre-arms interactive on darwin hover over floating ball and forwards native drag events', () => {
    withDarwin()
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })
    const overlay = surface.floatingBall
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      expect(createdWindows).toHaveLength(1)

      const state = createDefaultFloatingBallState()
      state.balls[0].position = { xRatio: 0.5, yRatio: 0.5 }
      overlay.syncLayout({
        visible: true,
        clipBounds: { x: 100, y: 50, width: 400, height: 600 },
        state,
        theme: 'dark',
        language: 'zh',
      })

      const win = createdWindows[1]
      win.webContents.emit('did-finish-load')

      const snapshot = overlay.getCurrentSnapshot()!
      const ballPos = snapshot.balls[0].pixelPos

      // Moving directly onto the ball enables interactive synchronously without renderer IPC.
      cursorState.x = 100 + ballPos.x + 20
      cursorState.y = 50 + ballPos.y + 20
      emitMacMouseMove()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(macDragListeners.size).toBe(1)

      // Native drag moves work even when pointer flies outside overlay bounds.
      overlay.setInteractionActive(true)
      mouseButtonState.primaryDown = true
      cursorState.x = 40
      cursorState.y = 20
      emitMacMouseDrag(false)
      expect(win.webContents.send).toHaveBeenLastCalledWith('floatingBall:overlayNativeDrag', {
        type: 'move',
        clientX: -60,
        clientY: -30,
      })

      // Native mouse up completes the drag cleanly.
      mouseButtonState.primaryDown = false
      cursorState.x = 220
      cursorState.y = 180
      emitMacMouseDrag(true)
      expect(win.webContents.send).toHaveBeenLastCalledWith('floatingBall:overlayNativeDrag', {
        type: 'up',
        clientX: 120,
        clientY: 130,
      })

      // Moving off the ball restores click-through synchronously.
      cursorState.x = 110
      cursorState.y = 60
      emitMacMouseMove()
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    } finally {
      surface.dispose()
    }
  })

  it('finishes stale interaction when darwin mouseMove resumes with primary button released', () => {
    withDarwin()
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })
    const overlay = surface.floatingBall
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      expect(createdWindows).toHaveLength(1)

      const state = createDefaultFloatingBallState()
      overlay.syncLayout({
        visible: true,
        clipBounds: { x: 100, y: 50, width: 400, height: 600 },
        state,
        theme: 'dark',
        language: 'zh',
      })

      const win = createdWindows[1]
      win.webContents.emit('did-finish-load')

      overlay.setInteractive(true)
      overlay.setInteractionActive(true)

      mouseButtonState.primaryDown = false
      cursorState.x = 150
      cursorState.y = 100
      emitMacMouseMove()

      expect(win.webContents.send).toHaveBeenCalledWith('floatingBall:overlayNativeDrag', {
        type: 'up',
        clientX: 50,
        clientY: 50,
      })
    } finally {
      surface.dispose()
    }
  })

  it('resetIpcCursorForwardCache clears inside dedupe while preserving cursorWasInside leave tracking on darwin', () => {
    withDarwin()
    cursorState.x = 120
    cursorState.y = 120

    const host = new TransparentOverlayWindow({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      host.init(parent)
      const win = createdWindows[createdWindows.length - 1]
      win.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      host.showInactive()

      // Non-interactive: cache clear re-delivers same point, and leaving still emits mouseLeave.
      emitMacMouseMove()
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(1)

      host.resetIpcCursorForwardCache()
      emitMacMouseMove()
      expect(win.webContents.sendInputEvent).toHaveBeenCalledTimes(2)

      win.webContents.sendInputEvent.mockClear()
      host.resetIpcCursorForwardCache()
      cursorState.x = 360
      cursorState.y = 120
      emitMacMouseMove()
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(1, {
        type: 'mouseMove',
        x: -1,
        y: -1,
      })
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(2, {
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // Interactive: resetting IPC cache preserves cursorWasInside so leaving emits mouseLeave.
      cursorState.x = 120
      cursorState.y = 120
      host.setInteractive(true)
      win.webContents.sendInputEvent.mockClear()
      host.resetIpcCursorForwardCache()
      cursorState.x = 360
      cursorState.y = 120
      emitMacMouseMove()
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(1, {
        type: 'mouseMove',
        x: -1,
        y: -1,
      })
      expect(win.webContents.sendInputEvent).toHaveBeenNthCalledWith(2, {
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })
    } finally {
      host.dispose()
    }
  })
})

describe('GameSurfaceOverlay.gesture & TransparentOverlayWindow recovery', () => {
  it('recreates overlay on render-process-gone, preserves bounds, and delivers pending frames', () => {
    const events: Array<{ category: string; event: string }> = []
    const sink = Object.assign(
      (entry: { category: string; event: string }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      diagnosticsSink: sink,
    })
    const overlay = surface.gesture
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    try {
      surface.init(parent)
      // Lazy contract: init() must not create the gesture overlay window.
      expect(createdWindows).toHaveLength(1)

      const bounds = { x: 10, y: 40, width: 420, height: 600 }
      const frame = {
        visible: true,
        points: [
          { x: 20, y: 20 },
          { x: 120, y: 20 },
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

      // First show materialises the overlay, raises it without stealing focus, and records
      // exactly one show event.
      overlay.showFrame(bounds, frame)
      const firstWin = createdWindows[1]
      expect(firstWin.webContents.setBackgroundThrottling).toHaveBeenCalledWith(false)
      expect(firstWin.moveTop).toHaveBeenCalledTimes(1)
      expect(events.some((e) => e.event === 'gesture-overlay-show')).toBe(true)
      firstWin.webContents.emit('did-finish-load')

      // Renderer crash triggers automatic recreation with preserved bounds
      firstWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(createdWindows).toHaveLength(3)
      const recoveredWin = createdWindows[2]
      expect(recoveredWin.setBounds).toHaveBeenCalledWith(bounds)
      expect(events.some((e) => e.event === 'overlay-render-process-gone')).toBe(true)

      // Frame sent before recovered window finishes loading is queued and delivered on did-finish-load
      overlay.showFrame(bounds, frame)
      expect(recoveredWin.webContents.send).not.toHaveBeenCalled()
      recoveredWin.webContents.emit('did-finish-load')
      expect(recoveredWin.webContents.send).toHaveBeenCalledWith('gesture:overlayFrame', frame)

      // Recreate attempts are bounded by MAX_RECREATE_ATTEMPTS (2)
      recoveredWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(createdWindows).toHaveLength(4)
      const thirdWin = createdWindows[3]
      thirdWin.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
      expect(createdWindows).toHaveLength(4)
    } finally {
      surface.dispose()
    }
  })

  it('retries did-fail-load and syncs parent alwaysOnTop on showInactive', () => {
    vi.useFakeTimers()
    const sink = Object.assign(vi.fn(), { isEnabled: () => true })
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: false,
      raiseOnShow: true,
      diagnosticsSink: sink,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    ;(parent as unknown as InstanceType<typeof MockOverlayBrowserWindow>).setAlwaysOnTop(true)

    try {
      host.init(parent)
      const win = createdWindows[1]
      expect(win.isAlwaysOnTop()).toBe(true)

      // Transient load failure schedules reload retry
      win.webContents.emit('did-fail-load', {}, -2, 'ERR_FAILED', 'file:///gameSurfaceOverlay.html', true)
      expect(host.isReady()).toBe(false)
      vi.advanceTimersByTime(250)
      expect(win.loadFile).toHaveBeenCalledTimes(2)

      win.webContents.emit('did-finish-load')
      expect(host.isReady()).toBe(true)

      // Parent alwaysOnTop change propagates when showing
      ;(parent as unknown as InstanceType<typeof MockOverlayBrowserWindow>).setAlwaysOnTop(false)
      host.showInactive()
      expect(win.isAlwaysOnTop()).toBe(false)
      expect(win.moveTop).toHaveBeenCalledTimes(1)
    } finally {
      host.dispose()
      vi.useRealTimers()
    }
  })

  it('clears interaction state and notifies derived overlays when rebuilding after a renderer crash', () => {
    const onClosed = vi.fn()
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: false,
      onClosed,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const before = createdWindows.length

    try {
      host.init(parent)
      const first = createdWindows[before]
      host.setInteractive(true)
      host.showInactive()
      expect(host.isInteractive()).toBe(true)
      expect(host.isVisible()).toBe(true)

      first!.webContents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })

      // The old window is detached before destroy(), so its own `closed` handler never runs:
      // the recreate path must reset interaction and tell derived overlays to drop caches.
      expect(onClosed).toHaveBeenCalledTimes(1)
      expect(host.isInteractive()).toBe(false)
      expect(createdWindows.length).toBe(before + 2)
      // Visible-before crash is restored on the rebuilt window.
      expect(host.isVisible()).toBe(true)
    } finally {
      host.dispose()
    }
  })

  it('uses native Win32 cursor watch on parented overlays with zero polling timers and falls back for unparented overlays', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    winCursorWatchState.enabled = true
    cursorState.x = 0
    cursorState.y = 0

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'immersiveHandleOverlayPreload.js',
      htmlFile: 'immersiveHandleOverlay.html',
      forwardMouseEvents: true,
      preArmInteractiveFromCursorPoll: true,
      shouldBeInteractiveAt: (pt) => pt.y <= 15,
    })

    const unparented = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'extensionNotificationPreload.js',
      htmlFile: 'extensionNotification.html',
      forwardMouseEvents: true,
    })

    try {
      host.init(parent)
      const overlayWin = createdWindows[createdWindows.length - 1]
      overlayWin.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 400, height: 40 })
      host.showInactive()
      await Promise.resolve()

      // Native watch is attached to both parent and overlay windows
      expect(winCursorWatchState.listenersByWin.has(parent)).toBe(true)
      expect(winCursorWatchState.listenersByWin.has(overlayWin)).toBe(true)

      // Advancing timers without native events performs ZERO polling
      cursorState.x = 200
      cursorState.y = 110
      overlayWin.setIgnoreMouseEvents.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS * 10)
      expect(overlayWin.setIgnoreMouseEvents).not.toHaveBeenCalled()
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()

      // Native move on parent arms interactive immediately (0ms delay)
      winCursorWatchState.emit(parent)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenCalledWith({
        type: 'mouseMove',
        x: 100,
        y: 10,
      })

      // Native move on interactive overlay outside the hit band disarms immediately
      overlayWin.setIgnoreMouseEvents.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()
      cursorState.y = 128
      winCursorWatchState.emit(overlayWin)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenCalledWith({
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // Ending a drag outside the hit band resyncs on the next microtask without waiting for mouse move
      cursorState.y = 108
      winCursorWatchState.emit(parent)
      expect(host.isInteractive()).toBe(true)
      host.setInteractionActive(true)
      cursorState.y = 220
      winCursorWatchState.emit(overlayWin)
      expect(host.isInteractive()).toBe(true)
      host.setInteractionActive(false)
      await Promise.resolve()
      expect(host.isInteractive()).toBe(false)

      // hide() detaches native listeners cleanly
      host.hide()
      expect(winCursorWatchState.listenersByWin.has(parent)).toBe(false)
      expect(winCursorWatchState.listenersByWin.has(overlayWin)).toBe(false)

      // Unparented transient overlay (e.g. desktop notification) falls back to sharedCursorPoller
      unparented.init()
      const notifWin = createdWindows[createdWindows.length - 1]
      notifWin.webContents.emit('did-finish-load')
      unparented.setBoundsIfChanged({ x: 1500, y: 900, width: 320, height: 100 })
      unparented.showInactive()
      cursorState.x = 1550
      cursorState.y = 920
      vi.advanceTimersByTime(CURSOR_POLL_INTERVAL_MS)
      expect(notifWin.webContents.sendInputEvent).toHaveBeenCalledWith({
        type: 'mouseMove',
        x: 50,
        y: 20,
      })
    } finally {
      unparented.dispose()
      host.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('skips redundant setBounds on darwin when AppKit already translated child overlay in lockstep, and re-aligns immediately if child drifted', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
    })

    try {
      const parent = new MockOverlayBrowserWindow({})
      parent.setBounds({ x: 300, y: 100, width: 800, height: 700 })
      parent.showInactive()
      host.init(parent as unknown as Electron.BrowserWindow)
      const overlayWin = createdWindows[createdWindows.length - 1]
      overlayWin.webContents.emit('did-finish-load')

      // Initial positioning before show calls setBounds
      expect(host.setBoundsIfChanged({ x: 310, y: 140, width: 780, height: 650 })).toBe(true)
      host.showInactive()
      expect(overlayWin.setBounds).toHaveBeenCalledTimes(1)

      // Simulate AppKit translating the child window in lockstep with parent (+60, +70)
      const prevSetBounds = parent.setBounds
      parent.setBounds = vi.fn((next) => {
        const cur = parent.getBounds()
        const dx = next.x - cur.x
        const dy = next.y - cur.y
        prevSetBounds(next)
        const ob = overlayWin.getBounds()
        ;(overlayWin as unknown as { bounds: { x: number; y: number; width: number; height: number } }).bounds = {
          ...ob,
          x: ob.x + dx,
          y: ob.y + dy,
        }
      })

      parent.setBounds({ x: 360, y: 170, width: 800, height: 700 })
      expect(host.setBoundsIfChanged({ x: 370, y: 210, width: 780, height: 650 })).toBe(false)
      expect(overlayWin.setBounds).toHaveBeenCalledTimes(1)
      expect(host.getBounds()).toEqual({ x: 370, y: 210, width: 780, height: 650 })

      // If child window drifted (e.g. missed a drag frame or stayed behind after hide/show),
      // setBoundsIfChanged must NOT trust stale lastBounds and MUST re-align immediately
      ;(overlayWin as unknown as { bounds: { x: number; y: number; width: number; height: number } }).bounds = {
        x: 50,
        y: 210,
        width: 780,
        height: 650,
      }
      expect(host.setBoundsIfChanged({ x: 370, y: 210, width: 780, height: 650 })).toBe(true)
      expect(overlayWin.setBounds).toHaveBeenCalledTimes(2)
      expect(host.getBounds()).toEqual({ x: 370, y: 210, width: 780, height: 650 })

      // Different relative offset (e.g. sidebar toggled) or size change still issues setBounds
      expect(host.setBoundsIfChanged({ x: 390, y: 210, width: 760, height: 650 })).toBe(true)
      expect(overlayWin.setBounds).toHaveBeenCalledTimes(3)
    } finally {
      host.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('GameSurfaceOverlay.bookmarks recovers content via lastLayoutParams after render-process-gone and CursorPollRegistry unrefs its timer', () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const unrefSpy = vi.fn()
    setIntervalSpy.mockImplementation(((fn: (...args: unknown[]) => void, ms?: number) => {
      const handle = { unref: unrefSpy, [Symbol.toPrimitive]: () => 1 } as unknown as NodeJS.Timeout
      void fn
      void ms
      return handle
    }) as typeof setInterval)
    const registry = new CursorPollRegistry(() => ({ x: 0, y: 0 }), 50)
    const unsub = registry.subscribe(() => {})
    expect(unrefSpy).toHaveBeenCalledTimes(1)
    unsub()
    setIntervalSpy.mockRestore()
    vi.useRealTimers()

    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const overlay = surface.bookmarks
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    try {
      surface.init(parent)
      overlay.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 0, width: 640, height: 900 },
        state: { list: DEFAULT_BOOKMARK_LIST, config: { ...DEFAULT_BOOKMARK_CONFIG } },
      })
      const firstWin = createdWindows[1]
      firstWin.webContents.emit('did-finish-load')
      expect(firstWin.webContents.send).toHaveBeenCalledTimes(1)

      vi.useFakeTimers()
      firstWin.webContents.emit('render-process-gone', {}, { reason: 'crashed' })
      vi.advanceTimersByTime(100)
      const recreatedWin = createdWindows[createdWindows.length - 1]
      expect(recreatedWin).not.toBe(firstWin)
      recreatedWin.webContents.emit('did-finish-load')
      expect(recreatedWin.webContents.send).toHaveBeenCalledWith(
        'bookmark:stateChanged',
        expect.objectContaining({ list: expect.any(Array), overlayVisible: true }),
      )
    } finally {
      surface.dispose()
      vi.useRealTimers()
    }
  })

  it('suppresses moveTop when raiseOnShow is enabled and parent window is unfocused', () => {
    const originalPlatform = process.platform
    try {
      for (const plat of ['win32', 'darwin'] as const) {
        Object.defineProperty(process, 'platform', { value: plat, configurable: true })
        const parent = new MockOverlayBrowserWindow({})
        parent.isFocused.mockReturnValue(false)

        const host = new TransparentOverlayWindow({
          preloadDir: 'C:/app/preload',
          rendererDir: 'C:/app/renderer',
          preloadFile: 'gameSurfaceOverlayPreload.js',
          htmlFile: 'gameSurfaceOverlay.html',
          forwardMouseEvents: false,
          raiseOnShow: true,
        })

        try {
          host.init(parent as unknown as Electron.BrowserWindow)
          const win = createdWindows[createdWindows.length - 1]

          // Unfocused parent: shows inactive without calling moveTop
          host.showInactive()
          expect(win.showInactive).toHaveBeenCalledTimes(1)
          expect(win.moveTop).not.toHaveBeenCalled()

          // Focused parent: next hidden->visible transition calls moveTop
          host.hide()
          parent.isFocused.mockReturnValue(true)
          host.showInactive()
          expect(win.showInactive).toHaveBeenCalledTimes(2)
          expect(win.moveTop).toHaveBeenCalledTimes(1)
        } finally {
          host.dispose()
        }
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('defers showing a hidden overlay while parent is unfocused on darwin when deferShowWhenParentUnfocusedOnMac is set', () => {
    const originalPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      const parent = new MockOverlayBrowserWindow({})
      parent.isFocused.mockReturnValue(false)

      const host = new TransparentOverlayWindow({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        preloadFile: 'immersiveHandleOverlayPreload.js',
        htmlFile: 'immersiveHandleOverlay.html',
        forwardMouseEvents: true,
        raiseOnShow: true,
        deferShowWhenParentUnfocusedOnMac: true,
      })

      try {
        host.init(parent as unknown as Electron.BrowserWindow)
        const win = createdWindows[createdWindows.length - 1]
        const beforeListeners = macMouseListeners.size

        // Hidden + unfocused on darwin: defer showInactive, moveTop, and cursor tracking
        host.showInactive()
        expect(win.showInactive).not.toHaveBeenCalled()
        expect(win.moveTop).not.toHaveBeenCalled()
        expect(host.isVisible()).toBe(false)
        expect(macMouseListeners.size).toBe(beforeListeners)

        // Once parent regains focus, showInactive materialises, raises, and tracks cursor
        parent.isFocused.mockReturnValue(true)
        host.showInactive()
        expect(win.showInactive).toHaveBeenCalledTimes(1)
        expect(win.moveTop).toHaveBeenCalledTimes(1)
        expect(host.isVisible()).toBe(true)
        expect(macMouseListeners.size).toBe(beforeListeners + 1)

        // Already visible before parent blurs: stays visible without re-showing or hiding
        parent.isFocused.mockReturnValue(false)
        host.showInactive()
        expect(win.showInactive).toHaveBeenCalledTimes(1)
        expect(win.moveTop).toHaveBeenCalledTimes(1)
        expect(win.hide).not.toHaveBeenCalled()
        expect(host.isVisible()).toBe(true)
      } finally {
        host.dispose()
      }

      // On win32, deferShowWhenParentUnfocusedOnMac still shows while unfocused (without moveTop)
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      const winParent = new MockOverlayBrowserWindow({})
      winParent.isFocused.mockReturnValue(false)
      const winHost = new TransparentOverlayWindow({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        preloadFile: 'immersiveHandleOverlayPreload.js',
        htmlFile: 'immersiveHandleOverlay.html',
        forwardMouseEvents: false,
        raiseOnShow: true,
        deferShowWhenParentUnfocusedOnMac: true,
      })
      try {
        winHost.init(winParent as unknown as Electron.BrowserWindow)
        const winOverlay = createdWindows[createdWindows.length - 1]
        winHost.showInactive()
        expect(winOverlay.showInactive).toHaveBeenCalledTimes(1)
        expect(winOverlay.moveTop).not.toHaveBeenCalled()
        expect(winHost.isVisible()).toBe(true)
      } finally {
        winHost.dispose()
      }
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('uses silent click-through without { forward: true } or non-interactive mouseMove when winClickThroughCursorMode is main-hit-test on win32', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    winCursorWatchState.enabled = true
    cursorState.x = 0
    cursorState.y = 0

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
      preArmInteractiveFromCursorPoll: true,
      winClickThroughCursorMode: { kind: 'main-hit-test' },
      shouldBeInteractiveAt: (pt) => pt.x >= 200 && pt.x < 248 && pt.y >= 300 && pt.y < 348,
    })

    try {
      host.init(parent)
      const overlayWin = createdWindows[createdWindows.length - 1]
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      overlayWin.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 320, height: 500 })
      host.showInactive()
      await Promise.resolve()

      overlayWin.setIgnoreMouseEvents.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()

      // Moving over non-ball game pixels sends ZERO synthetic mouseMove events
      cursorState.x = 180
      cursorState.y = 220
      winCursorWatchState.emit(parent)
      cursorState.x = 240
      cursorState.y = 260
      winCursorWatchState.emit(parent)
      expect(overlayWin.setIgnoreMouseEvents).not.toHaveBeenCalled()
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()

      // Moving outside bounds from non-interactive state sends ZERO mouseMove/mouseLeave
      cursorState.x = 20
      cursorState.y = 20
      winCursorWatchState.emit(parent)
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()

      // Entering the ball arms interactive and dispatches a single mouseMove for immediate :hover
      cursorState.x = 320
      cursorState.y = 420
      winCursorWatchState.emit(parent)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenCalledTimes(1)
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseMove',
        x: 220,
        y: 320,
      })

      // Leaving the ball disarms back to plain setIgnoreMouseEvents(true) and sends mouseLeave only
      overlayWin.setIgnoreMouseEvents.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()
      cursorState.x = 180
      cursorState.y = 220
      winCursorWatchState.emit(overlayWin)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenCalledTimes(1)
      expect(overlayWin.webContents.sendInputEvent).toHaveBeenLastCalledWith({
        type: 'mouseLeave',
        x: -1,
        y: -1,
      })

      // Also verify standalone `main-hit-test` (without `preArmInteractiveFromCursorPoll`)
      // both arms on enter and disarms on leave without relying on the separate flag.
      const standaloneHost = new TransparentOverlayWindow({
        preloadDir: 'C:/app/preload',
        rendererDir: 'C:/app/renderer',
        preloadFile: 'gameSurfaceOverlayPreload.js',
        htmlFile: 'gameSurfaceOverlay.html',
        forwardMouseEvents: true,
        winClickThroughCursorMode: { kind: 'main-hit-test' },
        shouldBeInteractiveAt: (pt) => pt.x >= 200 && pt.x < 248 && pt.y >= 300 && pt.y < 348,
      })
      try {
        standaloneHost.init(parent)
        const standaloneWin = createdWindows[createdWindows.length - 1]
        standaloneWin.webContents.emit('did-finish-load')
        standaloneHost.setBoundsIfChanged({ x: 100, y: 100, width: 320, height: 500 })
        standaloneHost.showInactive()
        await Promise.resolve()

        standaloneWin.setIgnoreMouseEvents.mockClear()
        standaloneWin.webContents.sendInputEvent.mockClear()
        cursorState.x = 320
        cursorState.y = 420
        winCursorWatchState.emit(parent)
        expect(standaloneWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

        standaloneWin.setIgnoreMouseEvents.mockClear()
        standaloneWin.webContents.sendInputEvent.mockClear()
        cursorState.x = 180
        cursorState.y = 220
        winCursorWatchState.emit(standaloneWin)
        expect(standaloneWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
        expect(standaloneWin.webContents.sendInputEvent).toHaveBeenLastCalledWith({
          type: 'mouseLeave',
          x: -1,
          y: -1,
        })
      } finally {
        standaloneHost.dispose()
      }
    } finally {
      host.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('pushes non-interactive cursor samples via winClickThroughCursorMode ipc on win32 without { forward: true } or sendInputEvent', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    winCursorWatchState.enabled = true
    cursorState.x = 0
    cursorState.y = 0

    const parent = new MockOverlayBrowserWindow({})
    parent.isFocused.mockReturnValue(true)
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
      winClickThroughCursorMode: { kind: 'ipc', channel: 'bookmark:overlayCursor' },
    })

    try {
      host.init(parent as unknown as Electron.BrowserWindow)
      const overlayWin = createdWindows[createdWindows.length - 1]
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      overlayWin.webContents.emit('did-finish-load')
      host.setBoundsIfChanged({ x: 100, y: 100, width: 150, height: 400 })
      host.showInactive()
      await Promise.resolve()

      overlayWin.webContents.send.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()

      // Moving inside overlay bounds delivers IPC move samples with zero sendInputEvent
      cursorState.x = 120
      cursorState.y = 180
      winCursorWatchState.emit(parent as unknown as Electron.BrowserWindow)
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(overlayWin.webContents.send).toHaveBeenCalledTimes(1)
      expect(overlayWin.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 20,
        y: 80,
      })

      // Leaving bounds delivers IPC leave with zero sendInputEvent
      cursorState.x = 300
      cursorState.y = 180
      winCursorWatchState.emit(parent as unknown as Electron.BrowserWindow)
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(overlayWin.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'leave',
      })

      // Unfocused anti-wedge disarm resets plain setIgnoreMouseEvents(true) and sends IPC leave
      host.setInteractive(true)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
      parent.isFocused.mockReturnValue(false)
      overlayWin.setIgnoreMouseEvents.mockClear()
      overlayWin.webContents.send.mockClear()
      overlayWin.webContents.sendInputEvent.mockClear()
      winCursorWatchState.emit(parent as unknown as Electron.BrowserWindow)
      expect(overlayWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
      expect(overlayWin.webContents.sendInputEvent).not.toHaveBeenCalled()
      expect(overlayWin.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'leave',
      })
    } finally {
      host.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('re-arms darwin cursor tracking for GameSurfaceOverlay after OS minimize/restore hides and resurfaces child window', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    cursorState.x = 0
    cursorState.y = 0

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: '/app/preload',
      rendererDir: '/app/renderer',
    })
    const bookmarkOverlay = surface.bookmarks
    const floatingBallOverlay = surface.floatingBall

    const clipBounds = { x: 100, y: 50, width: 400, height: 600 }
    const bookmarkState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
    }
    const ballState = createDefaultFloatingBallState()
    ballState.balls[0].position = { xRatio: 0.5, yRatio: 0.5 }

    const emitMacMouseMove = (): void => {
      for (const listener of Array.from(macMouseListeners)) {
        listener()
      }
    }

    try {
      surface.init(parent)

      bookmarkOverlay.syncLayout({ visible: true, clipBounds, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: true,
        clipBounds,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })
      const sharedWin = createdWindows[createdWindows.length - 1]
      sharedWin.webContents.emit('did-finish-load')

      // Single shared macOS mouse-move monitor per host window.
      expect(macMouseListeners.size).toBe(1)

      // Simulate AppKit miniaturizing parent: OS flips child window's isVisible() to false
      // BEFORE Electron emits mainWindow's `minimize` event.
      const parentState = parent as unknown as { minimized: boolean; visible: boolean }
      parentState.minimized = true
      parentState.visible = false
      ;(sharedWin as unknown as { visible: boolean }).visible = false
      sharedWin.hide.mockClear()
      sharedWin.showInactive.mockClear()

      surface.gesture.hideImmediate()
      bookmarkOverlay.syncLayout({ visible: false, clipBounds: null, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: false,
        clipBounds: null,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })

      expect(sharedWin.showInactive).not.toHaveBeenCalled()
      expect(macMouseListeners.size).toBe(0)
      expect(sharedWin.hide).toHaveBeenCalledTimes(1)

      // Repeated hide while already hidden must remain a no-op.
      surface.hideImmediate()
      expect(sharedWin.showInactive).not.toHaveBeenCalled()
      expect(sharedWin.hide).toHaveBeenCalledTimes(1)

      // Restore parent state before Electron emits `restore`.
      parentState.minimized = false
      parentState.visible = true

      // Even if the OS auto-resurfaces the child window before `restore` fires
      // (isVisible() already true), syncLayout must still re-arm cursor tracking.
      ;(sharedWin as unknown as { visible: boolean }).visible = true

      bookmarkOverlay.syncLayout({ visible: true, clipBounds, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: true,
        clipBounds,
        state: ballState,
        theme: 'dark',
        language: 'zh',
      })

      expect(macMouseListeners.size).toBe(1)

      // Verify both layers respond to cursor moves again after restore.
      sharedWin.webContents.sendInputEvent.mockClear()
      cursorState.x = 120
      cursorState.y = 140
      emitMacMouseMove()
      expect(sharedWin.webContents.sendInputEvent).toHaveBeenCalledWith({
        type: 'mouseMove',
        x: 20,
        y: 90,
      })

      const ballPos = floatingBallOverlay.getCurrentSnapshot()!.balls[0].pixelPos
      sharedWin.setIgnoreMouseEvents.mockClear()
      cursorState.x = clipBounds.x + ballPos.x + 20
      cursorState.y = clipBounds.y + ballPos.y + 20
      emitMacMouseMove()
      expect(sharedWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    } finally {
      surface.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('re-arms win32 native cursor watch for GameSurfaceOverlay after minimize/restore and hides unexpectedly resurfaced overlay', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    winCursorWatchState.enabled = true
    cursorState.x = 0
    cursorState.y = 0

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const bookmarkOverlay = surface.bookmarks
    const floatingBallOverlay = surface.floatingBall

    const clipBounds = { x: 100, y: 50, width: 400, height: 600 }
    const bookmarkState = {
      list: DEFAULT_BOOKMARK_LIST,
      config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
    }
    const ballState = createDefaultFloatingBallState()
    ballState.balls[0].position = { xRatio: 0.5, yRatio: 0.5 }

    try {
      surface.init(parent)

      bookmarkOverlay.syncLayout({ visible: true, clipBounds, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: true,
        clipBounds,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      const sharedWin = createdWindows[createdWindows.length - 1]
      sharedWin.webContents.emit('did-finish-load')
      await Promise.resolve()

      // Single native Win32 cursor watch on parent per host window.
      expect(winCursorWatchState.listenersByWin.get(parent)?.size).toBe(1)

      // Simulate Win32 ShowOwnedPopups(FALSE) clearing visibility before `minimize` runs.
      const parentState = parent as unknown as { minimized: boolean; visible: boolean }
      parentState.minimized = true
      parentState.visible = false
      ;(sharedWin as unknown as { visible: boolean }).visible = false
      sharedWin.hide.mockClear()
      sharedWin.showInactive.mockClear()

      surface.gesture.hideImmediate()
      bookmarkOverlay.syncLayout({ visible: false, clipBounds: null, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: false,
        clipBounds: null,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })

      expect(sharedWin.showInactive).not.toHaveBeenCalled()
      expect(winCursorWatchState.listenersByWin.has(parent)).toBe(false)
      expect(sharedWin.hide).toHaveBeenCalledTimes(1)

      // Repeated hideImmediate while minimized must never re-show the shared host.
      surface.hideImmediate()
      expect(sharedWin.showInactive).not.toHaveBeenCalled()
      expect(sharedWin.hide).toHaveBeenCalledTimes(1)

      // If the OS resurfaces a still-hidden overlay, the `show` guard hides it immediately.
      ;(sharedWin as unknown as { visible: boolean }).visible = true
      sharedWin.emit('show')
      expect(sharedWin.hide).toHaveBeenCalledTimes(2)
      expect(sharedWin.isVisible()).toBe(false)

      // Restore parent state before `restore` runs.
      parentState.minimized = false
      parentState.visible = true

      // Even if the OS resurfaces before `restore` runs, syncLayout re-arms the watch.
      ;(sharedWin as unknown as { visible: boolean }).visible = true

      bookmarkOverlay.syncLayout({ visible: true, clipBounds, state: bookmarkState })
      floatingBallOverlay.syncLayout({
        visible: true,
        clipBounds,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      await Promise.resolve()

      expect(winCursorWatchState.listenersByWin.get(parent)?.size).toBe(1)

      sharedWin.webContents.send.mockClear()
      cursorState.x = 120
      cursorState.y = 140
      winCursorWatchState.emit(parent)
      expect(sharedWin.webContents.send).toHaveBeenLastCalledWith('bookmark:overlayCursor', {
        type: 'move',
        x: 20,
        y: 90,
      })

      const ballPos = floatingBallOverlay.getCurrentSnapshot()!.balls[0].pixelPos
      sharedWin.setIgnoreMouseEvents.mockClear()
      cursorState.x = clipBounds.x + ballPos.x + 20
      cursorState.y = clipBounds.y + ballPos.y + 20
      winCursorWatchState.emit(parent)
      expect(sharedWin.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)
    } finally {
      surface.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('destroys idle overlays after idleDestroyMs, recreates cleanly on next init, and toggles hidden throttling', () => {
    vi.useFakeTimers()
    const onClosed = vi.fn()
    const host = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'topToastOverlayPreload.js',
      htmlFile: 'topToastOverlay.html',
      backgroundThrottling: false,
      idleDestroyMs: 60_000,
      onClosed,
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    try {
      host.init(parent)
      const firstWin = createdWindows[1]
      expect(firstWin.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false)

      host.showInactive()
      vi.advanceTimersByTime(120_000)
      expect(firstWin.destroy).not.toHaveBeenCalled()

      // Hiding enables background throttling and starts idle destroy countdown.
      host.hide()
      expect(firstWin.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true)

      // Active interaction blocks idle destruction.
      host.setInteractionActive(true)
      vi.advanceTimersByTime(60_000)
      expect(firstWin.destroy).not.toHaveBeenCalled()

      // Releasing interaction restarts the countdown.
      host.setInteractionActive(false)
      vi.advanceTimersByTime(59_999)
      expect(firstWin.destroy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(1)
      expect(firstWin.destroy).toHaveBeenCalledTimes(1)
      expect(onClosed).toHaveBeenCalledTimes(1)
      expect(host.isAlive()).toBe(false)

      // Recreates seamlessly after idle destruction.
      host.init(parent)
      expect(host.isAlive()).toBe(true)
      const secondWin = createdWindows[2]
      expect(secondWin).not.toBe(firstWin)
    } finally {
      host.dispose()
      vi.useRealTimers()
    }
  })

  it('reuses cached bookmark state snapshot across bounds-only syncLayout calls', () => {
    const surface = new GameSurfaceOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const bookmarkOverlay = surface.bookmarks
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    const mapSpy = vi.spyOn(Array.prototype, 'map')
    try {
      surface.init(parent)
      const state = {
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
        list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
        hoveredIndex: null,
      }
      mapSpy.mockClear()
      bookmarkOverlay.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 420, height: 700 },
        state,
      })
      const firstMapCalls = mapSpy.mock.calls.length
      expect(firstMapCalls).toBeGreaterThan(0)

      // Same state reference with moved clipBounds skips re-cloning the bookmark list.
      bookmarkOverlay.syncLayout({
        visible: true,
        clipBounds: { x: 40, y: 34, width: 420, height: 700 },
        state,
      })
      expect(mapSpy).toHaveBeenCalledTimes(firstMapCalls)
    } finally {
      mapSpy.mockRestore()
      surface.dispose()
    }
  })

  it('resyncNativeCursor is a no-op on sharedCursorPoller fallback, while hidden, or before did-finish-load', async () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    vi.useFakeTimers()
    cursorState.x = 120
    cursorState.y = 120

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow

    // 1. sharedCursorPoller fallback (native watch unavailable)
    winCursorWatchState.enabled = false
    const fallbackHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
      winClickThroughCursorMode: { kind: 'ipc', channel: 'bookmark:overlayCursor' },
    })

    // 2. Native cursor watch active, hidden or not yet ready
    const nativeHost = new TransparentOverlayWindow({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
      preloadFile: 'gameSurfaceOverlayPreload.js',
      htmlFile: 'gameSurfaceOverlay.html',
      forwardMouseEvents: true,
      winClickThroughCursorMode: { kind: 'ipc', channel: 'bookmark:overlayCursor' },
    })

    try {
      fallbackHost.init(parent)
      const fallbackWin = createdWindows[createdWindows.length - 1]
      fallbackWin.webContents.emit('did-finish-load')
      fallbackHost.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })
      fallbackHost.showInactive()
      fallbackHost.resyncNativeCursor()
      await Promise.resolve()
      expect(fallbackWin.webContents.send).not.toHaveBeenCalled()
      expect(fallbackWin.webContents.sendInputEvent).not.toHaveBeenCalled()

      winCursorWatchState.enabled = true
      nativeHost.init(parent)
      const nativeWin = createdWindows[createdWindows.length - 1]
      nativeHost.setBoundsIfChanged({ x: 100, y: 100, width: 200, height: 200 })

      // Before showInactive() (hidden)
      nativeHost.resyncNativeCursor()
      await Promise.resolve()
      expect(nativeWin.webContents.send).not.toHaveBeenCalled()

      // Visible, before did-finish-load (not ready)
      nativeHost.showInactive()
      nativeHost.resyncNativeCursor()
      await Promise.resolve()
      expect(nativeWin.webContents.send).not.toHaveBeenCalled()

      // Hidden again after becoming ready
      nativeWin.webContents.emit('did-finish-load')
      await Promise.resolve()
      nativeWin.webContents.send.mockClear()
      nativeHost.hide()
      nativeHost.resyncNativeCursor()
      await Promise.resolve()
      expect(nativeWin.webContents.send).not.toHaveBeenCalled()
    } finally {
      fallbackHost.dispose()
      nativeHost.dispose()
      vi.useRealTimers()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })
})
