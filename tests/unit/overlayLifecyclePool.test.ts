import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, MockBrowserWindow } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const windows: MockWin[] = []

  class MockWC extends EE {
    destroyed = false
    muted = false
    backgroundThrottling: boolean | null = null
    isDestroyed = () => this.destroyed
    isAudioMuted = () => this.muted
    setAudioMuted = vi.fn((flag: boolean) => {
      this.muted = flag
    })
    setBackgroundThrottling = vi.fn((flag: boolean) => {
      this.backgroundThrottling = flag
    })
    setWindowOpenHandler = vi.fn()
    send = vi.fn()
    sendInputEvent = vi.fn()
  }

  class MockWin extends EE {
    readonly webContents = new MockWC()
    visible = false
    minimized = false
    fullScreen = false
    destroyed = false
    alwaysOnTop = false
    opacity = 1
    bounds = { x: 0, y: 0, width: 640, height: 800 }
    childWindows: MockWin[] = []

    constructor(opts: { show?: boolean } = {}) {
      super()
      this.visible = opts.show !== false
      windows.push(this)
    }

    isDestroyed = () => this.destroyed
    isVisible = () => this.visible
    isMinimized = () => this.minimized
    isFullScreen = () => this.fullScreen
    isAlwaysOnTop = () => this.alwaysOnTop
    getOpacity = () => this.opacity
    setOpacity = vi.fn((v: number) => {
      this.opacity = v
    })
    getChildWindows = () => this.childWindows
    getBounds = () => ({ ...this.bounds })
    setBounds = vi.fn((b: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...b }
    })
    setMenuBarVisibility = vi.fn()
    setBackgroundColor = vi.fn()
    setIgnoreMouseEvents = vi.fn()
    setAlwaysOnTop = vi.fn((flag: boolean) => {
      this.alwaysOnTop = flag
    })
    show = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('show')
    })
    showInactive = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('show')
    })
    moveTop = vi.fn()
    hide = vi.fn(() => {
      this.visible = false
      this.emit('hide')
    })
    minimize = vi.fn(() => {
      this.minimized = true
      this.visible = false
      this.emit('minimize')
    })
    restore = vi.fn(() => {
      this.minimized = false
      this.visible = true
      this.emit('restore')
    })
    focus = vi.fn()
    close = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
    destroy = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
  }

  return { createdWindows: windows, MockBrowserWindow: MockWin }
})

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.8.0-test',
    isPackaged: false,
    getPath: () => '/tmp',
    hide: vi.fn(),
    show: vi.fn(),
  },
  BrowserWindow: MockBrowserWindow,
  clipboard: { writeText: vi.fn() },
  dialog: { showSaveDialog: vi.fn(async () => ({ canceled: true })) },
  ipcMain: { handle: vi.fn() },
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } })),
    getCursorScreenPoint: vi.fn(() => ({ x: 50, y: 50 })),
  },
}))

vi.mock('../../src/main/appIcon', () => ({
  applyWindowIconForTheme: vi.fn(),
  resolveAppIconPath: vi.fn(() => undefined),
}))

vi.mock('../../src/main/macClipHelper', () => ({
  isMacPrimaryMouseButtonPressed: vi.fn(() => false),
  registerMacMouseMoveListener: vi.fn(() => () => {}),
  registerMacMouseDragListener: vi.fn(() => () => {}),
  setMacWindowAcceptsMouseMoved: vi.fn(),
  setMacWindowExcludedFromWindowsMenu: vi.fn(),
}))

vi.mock('../../src/main/winSnapHelper', () => ({
  registerWinCursorMoveListener: vi.fn(() => null),
}))

import {
  OverlayLifecyclePool,
  toManagedOverlayEntry,
  type ManagedOverlayEntry,
} from '../../src/main/window/overlayLifecyclePool'
import { WindowOverlayCoordinator } from '../../src/main/window/windowOverlayCoordinator'
import { GestureManager } from '../../src/main/gestureManager'
import { GameSurfaceOverlay } from '../../src/main/gameSurfaceOverlay'
import { DiagnosticsController } from '../../src/main/diagnostics'
import { UpdateDialogWindow } from '../../src/main/updateDialogWindow'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST } from '../../src/shared/bookmarks'
import { createDefaultFloatingBallState } from '../../src/shared/floatingBall'

afterEach(() => {
  vi.useRealTimers()
  createdWindows.length = 0
  vi.clearAllMocks()
})

describe('OverlayLifecyclePool', () => {
  it('broadcasts lifecycle events in registration order and handles unregister/replacement safely', () => {
    const pool = new OverlayLifecyclePool()
    const calls: string[] = []

    const makeEntry = (id: string): ManagedOverlayEntry => ({
      id,
      syncOpacity: (o) => calls.push(`${id}:opacity:${o}`),
      syncAlwaysOnTop: (top) => calls.push(`${id}:top:${top}`),
      syncTheme: (t) => calls.push(`${id}:theme:${t}`),
      syncLanguage: (l) => calls.push(`${id}:lang:${l}`),
      syncDisplayMetrics: () => calls.push(`${id}:display`),
      hideForBossKey: (mute) => calls.push(`${id}:hide:${mute}`),
      restoreFromBossKey: (top) => calls.push(`${id}:restore:${top}`),
      dispose: () => calls.push(`${id}:dispose`),
    })

    const unregA = pool.register(makeEntry('a'))
    pool.register(makeEntry('b'))
    expect(pool.size).toBe(2)

    pool.syncOpacity(0.6)
    pool.syncAlwaysOnTop(true)
    pool.syncTheme('dark')
    pool.syncLanguage('ja')
    pool.syncDisplayMetrics()
    pool.hideForBossKey(true)
    pool.restoreFromBossKey(true)

    expect(calls).toEqual([
      'a:opacity:0.6',
      'b:opacity:0.6',
      'a:top:true',
      'b:top:true',
      'a:theme:dark',
      'b:theme:dark',
      'a:lang:ja',
      'b:lang:ja',
      'a:display',
      'b:display',
      'a:hide:true',
      'b:hide:true',
      'a:restore:true',
      'b:restore:true',
    ])

    // Replacing entry 'a' invalidates the old unregister callback
    calls.length = 0
    pool.register(makeEntry('a'))
    unregA()
    expect(pool.has('a')).toBe(true)

    pool.disposeAll()
    expect(pool.size).toBe(0)
    expect(calls).toEqual(['a:dispose', 'b:dispose'])
  })

  it('isolates throwing entries so Boss Key, broadcasts, and disposeAll never abort sibling overlays', () => {
    const pool = new OverlayLifecyclePool()
    const siblingCalls: string[] = []

    pool.register({
      id: 'broken',
      syncOpacity: () => {
        throw new Error('opacity failed')
      },
      syncAlwaysOnTop: () => {
        throw new Error('top failed')
      },
      syncTheme: () => {
        throw new Error('theme failed')
      },
      syncLanguage: () => {
        throw new Error('lang failed')
      },
      syncDisplayMetrics: () => {
        throw new Error('display failed')
      },
      hideForBossKey: () => {
        throw new Error('hide failed')
      },
      restoreFromBossKey: () => {
        throw new Error('restore failed')
      },
      dispose: () => {
        throw new Error('dispose failed')
      },
    })
    pool.register({
      id: 'healthy',
      syncOpacity: () => siblingCalls.push('opacity'),
      syncAlwaysOnTop: () => siblingCalls.push('top'),
      syncTheme: () => siblingCalls.push('theme'),
      syncLanguage: () => siblingCalls.push('lang'),
      syncDisplayMetrics: () => siblingCalls.push('display'),
      hideForBossKey: () => siblingCalls.push('hide'),
      restoreFromBossKey: () => siblingCalls.push('restore'),
      dispose: () => siblingCalls.push('dispose'),
    })

    expect(() => {
      pool.syncOpacity(0.5)
      pool.syncAlwaysOnTop(true)
      pool.syncTheme('dark')
      pool.syncLanguage('en')
      pool.syncDisplayMetrics()
      pool.hideForBossKey(true)
      pool.restoreFromBossKey(true)
      pool.disposeAll()
    }).not.toThrow()

    expect(siblingCalls).toEqual([
      'opacity',
      'top',
      'theme',
      'lang',
      'display',
      'hide',
      'restore',
      'dispose',
    ])
    expect(pool.size).toBe(0)
  })

  it('adapts minimal stub overlays cleanly via toManagedOverlayEntry including syncLanguage/setLanguage', () => {
    const dispose = vi.fn()
    const hideImmediate = vi.fn()
    const syncLanguage = vi.fn()
    const entry = toManagedOverlayEntry('stub', {
      hideImmediate,
      syncLanguage,
      dispose,
    })

    expect(() => {
      entry.syncOpacity?.(0.5)
      entry.syncAlwaysOnTop?.(true)
      entry.syncTheme?.('dark')
      entry.syncLanguage?.('en')
      entry.syncDisplayMetrics?.()
      entry.hideForBossKey?.(true)
      entry.restoreFromBossKey?.(false)
      entry.dispose()
    }).not.toThrow()

    expect(syncLanguage).toHaveBeenCalledWith('en')
    expect(hideImmediate).toHaveBeenCalledTimes(1)
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})

describe('WindowOverlayCoordinator with pooled overlays and popups', () => {
  it('broadcasts opacity, alwaysOnTop, theme+background, language, display metrics, boss key, and dispose cohesively', () => {
    const coord = new WindowOverlayCoordinator()
    const mainWin = new MockBrowserWindow({ show: true })
    const popup = new MockBrowserWindow({ show: true })
    coord.trackPopupWindow(popup as unknown as Electron.BrowserWindow, {
      isClosingOrDisposed: false,
      alwaysOnTop: false,
      windowOpacity: 0.8,
    })
    expect(popup.setOpacity).toHaveBeenCalledWith(0.8)

    const overlay: ManagedOverlayEntry = {
      id: 'overlay-1',
      syncOpacity: vi.fn(),
      syncAlwaysOnTop: vi.fn(),
      syncTheme: vi.fn(),
      syncLanguage: vi.fn(),
      syncDisplayMetrics: vi.fn(),
      hideForBossKey: vi.fn(),
      restoreFromBossKey: vi.fn(),
      dispose: vi.fn(),
    }
    coord.registerOverlay(overlay)

    coord.syncOpacity(mainWin as unknown as Electron.BaseWindow, 0.5)
    expect(overlay.syncOpacity).toHaveBeenCalledWith(0.5)
    expect(popup.setOpacity).toHaveBeenLastCalledWith(0.5)

    coord.syncAlwaysOnTop(mainWin as unknown as Electron.BaseWindow, true)
    expect(overlay.syncAlwaysOnTop).toHaveBeenCalledWith(true)
    expect(popup.setAlwaysOnTop).toHaveBeenLastCalledWith(true, 'floating')

    coord.setTheme('dark', { backgroundColor: '#0a101c' })
    expect(overlay.syncTheme).toHaveBeenCalledWith('dark')
    expect(popup.setBackgroundColor).toHaveBeenCalledWith('#0a101c')

    coord.setLanguage('en')
    expect(overlay.syncLanguage).toHaveBeenCalledWith('en')

    coord.syncDisplayMetrics()
    expect(overlay.syncDisplayMetrics).toHaveBeenCalledTimes(1)

    coord.hideOverlaysForBossKey(true)
    expect(overlay.hideForBossKey).toHaveBeenCalledWith(true)

    coord.restoreOverlaysFromBossKey(true)
    expect(overlay.restoreFromBossKey).toHaveBeenCalledWith(true)

    coord.disposeManagedOverlays()
    expect(overlay.dispose).toHaveBeenCalledTimes(1)
    expect(coord.getOverlayPool().size).toBe(0)
    coord.closeAllPopups()
  })
})

describe('Overlay recycling (GameSurfaceOverlay keep-warm strategy)', () => {
  it('keeps active gesture layer warm by default for zero first-stroke delay and releases on explicit releaseIfHidden()', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({ show: true })
    const surface = new GameSurfaceOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    const overlay = surface.gesture

    try {
      surface.init(parent as unknown as Electron.BaseWindow)
      const frame = {
        visible: true,
        points: [
          { x: 10, y: 10 },
          { x: 80, y: 10 },
        ],
        pattern: 'R',
        arrowsText: '→',
        actionLabel: 'Forward',
        matched: true,
        trailColor: '#38bdf8',
        trailWidth: 3,
        showTrail: true,
        showHint: true,
      }
      overlay.showFrame({ x: 0, y: 34, width: 480, height: 700 }, frame)
      const firstWin = createdWindows[1]!
      expect(firstWin.destroyed).toBe(false)

      // Hide keeps the overlay warm even after extended idle while gestures stay enabled
      overlay.hideImmediate()
      vi.advanceTimersByTime(600_000)
      expect(firstWin.destroy).not.toHaveBeenCalled()

      // Explicit release reclaims immediately and next gesture recreates cleanly
      expect(overlay.releaseIfHidden()).toBe(true)
      expect(firstWin.destroy).toHaveBeenCalledTimes(1)

      overlay.showFrame({ x: 0, y: 34, width: 480, height: 700 }, frame)
      const secondWin = createdWindows[2]!
      expect(secondWin).not.toBe(firstWin)
    } finally {
      surface.dispose()
    }
  })

  it('releases hidden gesture overlay immediately when GestureManager disables gestures or trails', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-gesture-recycle-'))
    const parent = new MockBrowserWindow({ show: true })
    const surface = new GameSurfaceOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    const manager = new GestureManager({
      userDataDir: tmpDir,
      overlay: surface.gesture,
      handlers: {
        getOverlayBounds: () => ({ x: 0, y: 34, width: 480, height: 700 }),
        goBack: vi.fn(),
        goForward: vi.fn(),
        reload: vi.fn(),
        navigate: vi.fn(),
        toggleMute: vi.fn(),
        toggleRightCollapse: vi.fn(),
        toggleMobageBar: vi.fn(),
        toggleGbfSubmenu: vi.fn(),
        openTarouWindowPanel: vi.fn(),
      },
    })
    try {
      surface.init(parent as unknown as Electron.BaseWindow)
      surface.gesture.prewarm()
      const prewarmedWin = createdWindows[1]!
      expect(prewarmedWin.destroyed).toBe(false)

      manager.updateConfig({ enabled: false })
      expect(prewarmedWin.destroy).toHaveBeenCalledTimes(1)
    } finally {
      manager.dispose()
      surface.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('shares one warm window across bookmarks, floating balls, and gestures; recycles only when all 3 are off', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({ show: true })
    const surface = new GameSurfaceOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
    })
    const bookmark = surface.bookmarks
    const ball = surface.floatingBall
    const gesture = surface.gesture

    try {
      surface.init(parent as unknown as Electron.BaseWindow)

      const bookmarkState = {
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
        list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
        hoveredIndex: null,
      }
      const ballState = createDefaultFloatingBallState()
      ballState.enabled = true

      bookmark.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: bookmarkState,
      })
      ball.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      gesture.prewarm()

      // Single shared BrowserWindow for all 3 layers (parent + 1 overlay)
      expect(createdWindows).toHaveLength(2)
      const sharedWin1 = createdWindows[1]!

      // Temporary hide (e.g. unfocused/minimized while features stay enabled) keeps window warm
      bookmark.syncLayout({ visible: false, clipBounds: null, state: bookmarkState })
      ball.syncLayout({
        visible: false,
        clipBounds: null,
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      vi.advanceTimersByTime(600_000)
      expect(sharedWin1.destroy).not.toHaveBeenCalled()

      // Disabling bookmarks and floating balls while gesture is still kept warm does NOT destroy
      bookmark.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: { ...bookmarkState, config: { ...bookmarkState.config, enabled: false } },
      })
      ball.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: { ...ballState, enabled: false },
        theme: 'light',
        language: 'zh',
      })
      expect(sharedWin1.destroy).not.toHaveBeenCalled()

      // Turning off the last active layer (gesture) immediately destroys the shared window
      expect(gesture.releaseIfHidden()).toBe(true)
      expect(sharedWin1.destroy).toHaveBeenCalledTimes(1)

      // Re-enabling recreates cleanly
      bookmark.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: bookmarkState,
      })
      ball.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: ballState,
        theme: 'light',
        language: 'zh',
      })
      expect(createdWindows).toHaveLength(3)
      const sharedWin2 = createdWindows[2]!

      // Disabling bookmark while floating ball stays on does not destroy
      bookmark.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: { ...bookmarkState, config: { ...bookmarkState.config, enabled: false } },
      })
      expect(sharedWin2.destroy).not.toHaveBeenCalled()

      // Switching all floating balls out of overlay mode now drops the last layer -> destroys
      ball.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: {
          ...ballState,
          balls: ballState.balls.map((b) => ({ ...b, displayMode: 'toolbar' as const })),
        },
        theme: 'light',
        language: 'zh',
      })
      expect(sharedWin2.destroy).toHaveBeenCalledTimes(1)
    } finally {
      surface.dispose()
    }
  })

  it('does not reset an opt-in idleDestroyMs countdown on repeated hidden syncLayout/hide calls', () => {
    vi.useFakeTimers()
    const parent = new MockBrowserWindow({ show: true })
    const surface = new GameSurfaceOverlay({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      idleDestroyMs: 120_000,
    })
    const bookmark = surface.bookmarks

    try {
      surface.init(parent as unknown as Electron.BaseWindow)
      const enabledState = {
        config: { ...DEFAULT_BOOKMARK_CONFIG, enabled: true },
        list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
        hoveredIndex: null,
      }

      bookmark.syncLayout({
        visible: true,
        clipBounds: { x: 0, y: 34, width: 480, height: 700 },
        state: enabledState,
      })
      const firstWin = createdWindows[1]!

      // Hide while still enabled -> starts the opt-in 120s countdown
      bookmark.syncLayout({
        visible: false,
        clipBounds: null,
        state: enabledState,
      })

      // Repeated window move/focus syncs every 30s must NOT starve the 120s timer
      for (let i = 0; i < 3; i += 1) {
        vi.advanceTimersByTime(30_000)
        bookmark.syncLayout({
          visible: false,
          clipBounds: null,
          state: enabledState,
        })
      }
      expect(firstWin.destroy).not.toHaveBeenCalled()

      // Remaining 30s finishes the original 120s countdown cleanly
      vi.advanceTimersByTime(30_000)
      expect(firstWin.destroy).toHaveBeenCalledTimes(1)
    } finally {
      surface.dispose()
    }
  })
})

describe('DiagnosticsController and UpdateDialogWindow ManagedOverlayEntry support', () => {
  it('hides DiagnosticsController on Boss Key without flashing during hidden creation and ignores game opacity', () => {
    const pool = new OverlayLifecyclePool()
    const diagnostics = new DiagnosticsController({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      getEnvironment: () => ({
        appVersion: '1.8.0-test',
        platform: 'darwin',
        arch: 'arm64',
        osRelease: '25.0.0',
        electronVersion: 'test',
        chromiumVersion: 'test',
        isPackaged: false,
        debugMarker: true,
        userDataPath: null,
        gameEntry: 'web',
        profileId: null,
        engineMode: 'spawned',
        engineError: null,
        engineBinary: null,
        proxyPort: 8124,
        controlPort: 8125,
        caFingerprint256: null,
        managedProxyMode: 'none',
        upstreamProxy: null,
        followSystemProxy: false,
        theme: 'dark',
        language: 'zh',
      }),
      openGameDevTools: () => true,
    })

    pool.register(diagnostics.toManagedOverlayEntry())
    // Enabling diagnostics while Boss Key is active must construct with show: false (never pop up)
    pool.hideForBossKey(true)
    pool.syncOpacity(0.4)
    diagnostics.setEnabled(true)

    const diagWin = createdWindows[0]!
    expect(diagWin.isVisible()).toBe(false)
    expect(diagWin.showInactive).not.toHaveBeenCalled()
    expect(diagWin.setOpacity).not.toHaveBeenCalled()

    // Restoring from Boss Key surfaces the deferred window at full opacity
    pool.restoreFromBossKey(true)
    expect(diagWin.showInactive).toHaveBeenCalledTimes(1)
    expect(diagWin.isVisible()).toBe(true)
    expect(diagWin.setOpacity).not.toHaveBeenCalled()

    // Subsequent Boss Key hide/restore hides cleanly
    pool.hideForBossKey(true)
    expect(diagWin.hide).toHaveBeenCalledTimes(1)
    expect(diagWin.isVisible()).toBe(false)

    pool.disposeAll()
    expect(diagWin.destroy).toHaveBeenCalledTimes(1)
  })

  it('syncs UpdateDialogWindow theme and Boss Key via ManagedOverlayEntry without dimming with game opacity', () => {
    const pool = new OverlayLifecyclePool()
    const dialog = new UpdateDialogWindow({
      preloadDir: '/tmp/preload',
      rendererDir: '/tmp/renderer',
      getParentWindow: () => null,
      getSnapshot: () => ({
        state: {
          phase: 'available',
          currentVersion: '1.8.0',
          availableVersion: '1.8.1',
          releaseDate: null,
          releaseNotes: null,
          progress: null,
          canAutoInstall: false,
          installMode: 'none',
          selectedAsset: null,
          availableAssets: [],
          platform: 'darwin',
          downloadedFilePath: null,
          canOpenDownloadedFile: false,
          stageNote: null,
          isPackaged: true,
          dismissed: false,
          lastCheckedAt: null,
          error: null,
        },
        theme: 'light',
        language: 'zh',
      }),
      onAction: async () => ({ ok: true }),
    })

    pool.register(dialog.toManagedOverlayEntry())
    pool.syncOpacity(0.4)
    dialog.open()
    const win = createdWindows[0]!
    expect(win.setOpacity).not.toHaveBeenCalled()

    pool.syncTheme('dark')
    expect(win.setBackgroundColor).toHaveBeenCalledWith('#090e18')

    pool.disposeAll()
    expect(win.destroy).toHaveBeenCalledTimes(1)
  })
})
