import { afterEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, MockOverlayBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: InstanceType<typeof MockWindow>[] = []

  class MockWC extends EE {
    private destroyed = false
    send = vi.fn()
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
    private bounds = { x: 0, y: 0, width: 0, height: 0 }

    setIgnoreMouseEvents = vi.fn()
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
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
    destroy = vi.fn(() => {
      this.destroyed = true
      this.webContents.destroyMock()
      this.emit('closed')
    })

    constructor(options: Record<string, unknown>) {
      super()
      this.options = options
      windows.push(this)
    }

    isDestroyed = (): boolean => this.destroyed
    isVisible = (): boolean => this.visible
    getBounds = () => ({ ...this.bounds })
  }

  return { createdWindows: windows, MockOverlayBrowserWindow: MockWindow }
})

vi.mock('electron', () => ({
  BrowserWindow: MockOverlayBrowserWindow,
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
  },
}))

import { BookmarkOverlay } from '../../src/main/bookmarkOverlay'
import { TransparentOverlayWindow } from '../../src/main/transparentOverlayWindow'
import { TarouNotificationOverlay } from '../../src/main/tarouNotificationOverlay'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST } from '../../src/shared/bookmarks'

afterEach(() => {
  createdWindows.length = 0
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
      preloadFile: 'bookmarkOverlayPreload.js',
      htmlFile: 'bookmarkOverlay.html',
      forwardMouseEvents: true,
      onReady,
      onClosed,
    })

    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    host.init(parent)
    expect(createdWindows).toHaveLength(2)
    const win = createdWindows[1]
    expect(win.loadURL).toHaveBeenCalledWith('http://localhost:5173/bookmarkOverlay.html')
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true, { forward: true })
    expect(win.setMenuBarVisibility).toHaveBeenCalledWith(false)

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
})

describe('TarouNotificationOverlay', () => {
  it('does not pushSnapshot unconditionally on clearAll() when empty or during dispose()', () => {
    const overlay = new TarouNotificationOverlay({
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
    const overlay = new TarouNotificationOverlay({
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
      'tarouNotification:snapshot',
      expect.objectContaining({ items: [] }),
    )

    overlay.dispose()
  })

  it('never requests full-screen floating, which would strip the Dock icon', () => {
    const overlay = new TarouNotificationOverlay({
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
})

describe('BookmarkOverlay', () => {
  it('widens overlay bounds and forwards effectiveScale when gameScale changes (e.g. GBF Size 3)', () => {
    const overlay = new BookmarkOverlay({
      preloadDir: 'C:/app/preload',
      rendererDir: 'C:/app/renderer',
    })
    const parent = new MockOverlayBrowserWindow({}) as unknown as Electron.BrowserWindow
    overlay.init(parent)
    const win = createdWindows[1]
    win.webContents.emit('did-finish-load')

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

    expect(win.setBounds).toHaveBeenLastCalledWith({
      x: 56,
      y: 68,
      width: 244,
      height: 866,
    })
    expect(win.webContents.send).toHaveBeenLastCalledWith(
      'bookmark:stateChanged',
      expect.objectContaining({ effectiveScale: 2 }),
    )

    // Right-docked overlay anchors flush to right edge of clipBounds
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
      expect.objectContaining({ effectiveScale: 1 }),
    )

    // Custom width is forwarded when computing overlay bounds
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

    overlay.dispose()
  })
})
