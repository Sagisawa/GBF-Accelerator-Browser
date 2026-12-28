import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const {
  createdBaseWindows,
  createdBrowserWindows,
  MockBaseWindow,
  MockBrowserWindow,
  MockView,
  MockWebContentsView,
} = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')

  class MockWC extends EE {
    private static nextId = 100
    readonly id = MockWC.nextId++
    private destroyed = false
    private zoomFactor = 1
    private muted = false
    private url = 'https://game.granbluefantasy.jp/'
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
    setBackgroundThrottling = vi.fn()
    isDestroyed = () => this.destroyed
    setZoomFactor = (z: number) => {
      this.zoomFactor = z
    }
    getZoomFactor = () => this.zoomFactor
    isAudioMuted = () => this.muted
    setAudioMuted = (m: boolean) => {
      this.muted = m
    }
    setWindowOpenHandler = () => {}
    setUserAgent = () => {}
    insertCSS = async () => ''
    getURL = () => this.url
    getTitle = () => 'Granblue Fantasy'
    loadURL = async (next: string) => {
      this.url = next
    }
    reload = () => {}
    loadFile = async () => {}
    send = vi.fn()
    focus = vi.fn()
    close = () => {
      this.destroyed = true
    }
  }

  class MockViewClass {
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    visible = true
    children: MockViewClass[] = []
    addChildView(child: MockViewClass, index?: number): void {
      this.children = this.children.filter((c) => c !== child)
      if (typeof index === 'number' && index >= 0 && index <= this.children.length) {
        this.children.splice(index, 0, child)
      } else {
        this.children.push(child)
      }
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

  const baseWindows: MockBaseWindowClass[] = []
  const browserWindows: MockBrowserWindowClass[] = []

  class MockBaseWindowClass extends EE {
    readonly contentView = new MockViewClass()
    readonly options: Record<string, unknown>
    bounds = { x: 100, y: 100, width: 960, height: 760 }
    normalBounds = { x: 100, y: 100, width: 960, height: 760 }
    destroyed = false
    visible = false
    minimized = false
    maximized = false
    focused = false
    ignoreMouseEvents = false
    showInactiveCalls = 0
    hideCalls = 0
    destroyCalls = 0
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }> = []

    constructor(opts: Record<string, unknown> = {}) {
      super()
      this.options = { ...opts }
      this.bounds = {
        x: typeof opts.x === 'number' ? opts.x : 100,
        y: typeof opts.y === 'number' ? opts.y : 100,
        width: typeof opts.width === 'number' ? opts.width : 960,
        height: typeof opts.height === 'number' ? opts.height : 760,
      }
      this.normalBounds = { ...this.bounds }
      this.visible = opts.show !== false
      if (new.target === MockBaseWindowClass) {
        baseWindows.push(this)
      }
    }

    isDestroyed = () => this.destroyed
    isVisible = () => this.visible
    isMinimized = () => this.minimized
    isMaximized = () => this.maximized
    isFullScreen = () => false
    isFocused = () => this.focused
    isAlwaysOnTop = () => false
    getChildWindows = () => []
    setAlwaysOnTop = vi.fn()
    setMinimumSize = vi.fn()
    setBackgroundColor = vi.fn()
    setTitle = vi.fn()
    setWindowButtonVisibility = vi.fn()
    setOpacity = vi.fn()
    getOpacity = () => 1
    setIgnoreMouseEvents = vi.fn((ignore: boolean) => {
      this.ignoreMouseEvents = ignore
    })
    getNativeWindowHandle = () => Buffer.alloc(8, 1)
    getBounds = () => ({ ...this.bounds })
    getNormalBounds = () => ({ ...this.normalBounds })
    getContentBounds = () => ({ ...this.bounds })
    getSize = (): [number, number] => [this.bounds.width, this.bounds.height]
    getContentSize = (): [number, number] => [this.bounds.width, this.bounds.height]
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.setBoundsCalls.push({ ...next })
      this.bounds = { ...next }
      if (!this.minimized) {
        this.normalBounds = { ...next }
      }
    })
    show = () => {
      this.visible = true
      this.emit('show')
    }
    showInactive = () => {
      this.showInactiveCalls += 1
      this.visible = true
      this.emit('show')
    }
    hide = () => {
      this.hideCalls += 1
      this.visible = false
      this.emit('hide')
    }
    minimize = () => {
      this.minimized = true
      this.visible = false
      this.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      this.emit('minimize')
    }
    restore = () => {
      this.minimized = false
      this.visible = true
      this.bounds = { ...this.normalBounds }
      this.emit('restore')
    }
    close = () => {
      this.emit('close')
      this.destroyed = true
      this.emit('closed')
    }
    destroy = () => {
      if (this.destroyed) return
      this.destroyCalls += 1
      this.destroyed = true
      this.emit('closed')
    }
  }

  class MockBrowserWindowClass extends MockBaseWindowClass {
    readonly webContents = new MockWC()
    constructor(opts: Record<string, unknown> = {}) {
      super(opts)
      browserWindows.push(this)
    }
    loadFile = async () => {}
    loadURL = async () => {}
    setMenu = vi.fn()
    setMenuBarVisibility = vi.fn()
  }

  return {
    createdBaseWindows: baseWindows,
    createdBrowserWindows: browserWindows,
    MockBaseWindow: MockBaseWindowClass,
    MockBrowserWindow: MockBrowserWindowClass,
    MockView: MockViewClass,
    MockWebContentsView: MockWebContentsViewClass,
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    isPackaged: false,
  },
  BaseWindow: MockBaseWindow,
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
    getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 500 })),
  },
}))

vi.mock('../../src/main/winSnapHelper', () => ({
  performWinWindowDrag: vi.fn(() => true),
  registerWinCursorMoveListener: vi.fn(() => null),
  queryWinWindowArranged: () => null,
  moveWinWindowByDelta: vi.fn(() => false),
  WinSnapMaximizeController: class {
    attach(): boolean {
      return true
    }
    syncRect(): void {}
    syncTopDragBand(): void {}
    syncTopDragStrip(): void {}
    syncDirectResizeMinContentWidth(): void {}
    detach(): void {}
    isAttached(): boolean {
      return true
    }
  },
}))

vi.mock('../../src/main/macClipHelper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/macClipHelper')>()
  return {
    ...actual,
    enableMacWindowDragMonitor: vi.fn(),
    isMacMouseMoveMonitorActive: () => false,
    isMacPrimaryMouseButtonPressed: () => false,
    moveMacWindowByDelta: vi.fn(() => false),
    performMacWindowDrag: vi.fn(() => false),
    registerMacMouseDragListener: vi.fn(() => null),
    registerMacMouseMoveListener: vi.fn(() => null),
    queryMacWindowInLiveResize: () => false,
    MacViewClipper: class {
      captureBeforeMount(): void {}
      sync(): void {}
      reset(): void {}
    },
  }
})

vi.mock('../../src/main/gameSurfaceOverlay', () => ({
  GameSurfaceOverlay: class {
    readonly bookmarks = {
      ownsWebContents: () => false,
      getCurrentOverlayState: () => null,
      setInteractive: () => {},
      syncLayout: () => {},
      pushState: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    readonly floatingBall = {
      ownsWebContents: () => false,
      setInteractive: () => {},
      setInteractionActive: () => {},
      showFeedback: () => {},
      getCurrentSnapshot: () => null,
      syncLayout: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    readonly gesture = {
      prewarm: () => {},
      isReady: () => false,
      isVisible: () => false,
      showFrame: () => {},
      fadeOut: () => {},
      hideImmediate: () => {},
      releaseIfHidden: () => false,
      syncAlwaysOnTop: () => {},
      syncOpacity: () => {},
      dispose: () => {},
    }
    init(): void {}
    syncAlwaysOnTop(): void {}
    syncOpacity(): void {}
    ownsWebContents(): boolean {
      return false
    }
    hideImmediate(): void {}
    releaseIfHidden(): boolean {
      return false
    }
    dispose(): void {}
  },
}))

vi.mock('../../src/main/topToastOverlay', () => ({
  TopToastOverlay: class {
    init(): void {}
    syncAlwaysOnTop(): void {}
    syncBounds(): void {}
    setAppearance(): void {}
    show(): void {}
    dismiss(): void {}
    ownsWebContents(): boolean {
      return false
    }
    hideImmediate(): void {}
    dispose(): void {}
  },
}))

import {
  KEEP_ALIVE_HIDE_DELAY_MS,
  MinimizeKeepAliveHost,
  resolveKeepAliveHostBounds,
  type KeepAliveClipViewLike,
  type KeepAliveHostWindowLike,
  type KeepAliveOwnerWindowLike,
} from '../../src/main/minimizeKeepAliveHost'
import { WindowManager } from '../../src/main/windowManager'
import { CompanionWindowManager } from '../../src/main/companionWindow'
import { WindowDockManager } from '../../src/main/windowDockManager'

describe('resolveKeepAliveHostBounds', () => {
  it('preserves normal owner bounds when larger than clip bounds', () => {
    expect(
      resolveKeepAliveHostBounds(
        { x: 120, y: 80, width: 900, height: 700 },
        { x: 44, y: 34, width: 480, height: 660 },
      ),
    ).toEqual({ x: 120, y: 80, width: 900, height: 700 })
  })

  it('clamps Win32 iconic sentinel coordinates and expands to enclose clip bounds', () => {
    expect(
      resolveKeepAliveHostBounds(
        { x: -32000, y: -32000, width: 160, height: 28 },
        { x: 44, y: 34, width: 480, height: 640 },
      ),
    ).toEqual({ x: 0, y: 0, width: 524, height: 674 })
  })

  it('enforces minimum host dimensions when inputs are tiny or missing', () => {
    expect(
      resolveKeepAliveHostBounds(null, { x: 0, y: 0, width: 20, height: 30 }),
    ).toEqual({ x: 0, y: 0, width: 100, height: 100 })
  })
})

describe('MinimizeKeepAliveHost', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function createFakeOwnerAndClip() {
    const owner = new MockBrowserWindow({ x: 150, y: 90, width: 820, height: 740 })
    const clip = new MockView()
    const clipBounds = { x: 44, y: 34, width: 480, height: 700 }
    clip.setBounds(clipBounds)
    owner.contentView.addChildView(clip, 0)
    return { owner, clip, clipBounds }
  }

  it('is a no-op on non-Windows platforms', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    const createHost = vi.fn()
    const host = new MinimizeKeepAliveHost({
      platform: 'darwin',
      createHostWindow: createHost,
    })

    expect(
      host.park({
        ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
        clipView: clip as unknown as KeepAliveClipViewLike,
        clipBounds,
      }),
    ).toBe(false)
    expect(createHost).not.toHaveBeenCalled()
    expect(owner.contentView.children).toEqual([clip])
    expect(host.isParked()).toBe(false)
  })

  it('parks clipView into a lazy invisible host, defers hide(), and restores on unpark()', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    const sibling = new MockView()
    owner.contentView.addChildView(sibling)

    const hosts: InstanceType<typeof MockBaseWindow>[] = []
    const events: Array<{ event: string }> = []
    const keepAlive = new MinimizeKeepAliveHost({
      label: 'main:test',
      platform: 'win32',
      createHostWindow: (bounds) => {
        const w = new MockBaseWindow({ ...bounds, show: false })
        hosts.push(w)
        return w as unknown as KeepAliveHostWindowLike
      },
      diagnosticsSink: Object.assign(
        (entry: { event: string }) => {
          events.push(entry)
        },
        { isEnabled: () => true },
      ),
    })

    owner.minimize()
    expect(
      keepAlive.park({
        ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
        clipView: clip as unknown as KeepAliveClipViewLike,
        clipBounds,
      }),
    ).toBe(true)

    expect(keepAlive.isParked()).toBe(true)
    expect(hosts).toHaveLength(1)
    const hostWin = hosts[0]
    // Uses normalBounds (150, 90, 820, 740), never the Win32 iconic -32000 bounds.
    expect(hostWin.getBounds()).toEqual({ x: 150, y: 90, width: 820, height: 740 })
    expect(hostWin.showInactiveCalls).toBe(1)
    expect(hostWin.hideCalls).toBe(0)
    expect(hostWin.contentView.children).toEqual([clip])
    expect(owner.contentView.children).toEqual([sibling])
    expect(clip.getBounds()).toEqual(clipBounds)

    // Duplicate park while already parked is idempotent.
    expect(
      keepAlive.park({
        ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
        clipView: clip as unknown as KeepAliveClipViewLike,
        clipBounds,
      }),
    ).toBe(true)
    expect(hostWin.showInactiveCalls).toBe(1)

    // Deferred hide runs after KEEP_ALIVE_HIDE_DELAY_MS so compositor commits >= 1 frame.
    vi.advanceTimersByTime(KEEP_ALIVE_HIDE_DELAY_MS - 1)
    expect(hostWin.hideCalls).toBe(0)
    vi.advanceTimersByTime(1)
    expect(hostWin.hideCalls).toBe(1)

    // Unpark restores clipView at index 0 ahead of sibling with exact clipBounds.
    expect(keepAlive.unpark()).toBe(true)
    expect(keepAlive.isParked()).toBe(false)
    expect(hostWin.contentView.children).toEqual([])
    expect(owner.contentView.children).toEqual([clip, sibling])
    expect(clip.getBounds()).toEqual(clipBounds)
    expect(events.map((e) => e.event)).toEqual([
      'minimize-keep-alive-parked',
      'minimize-keep-alive-unparked',
    ])
  })

  it('cancels pending hide timer and hides host immediately when unparked early', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    let hostWin!: InstanceType<typeof MockBaseWindow>
    const keepAlive = new MinimizeKeepAliveHost({
      platform: 'win32',
      createHostWindow: (bounds) => {
        hostWin = new MockBaseWindow({ ...bounds, show: false })
        return hostWin as unknown as KeepAliveHostWindowLike
      },
    })

    keepAlive.park({
      ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
      clipView: clip as unknown as KeepAliveClipViewLike,
      clipBounds,
    })
    expect(hostWin.visible).toBe(true)

    // Unpark before the 80ms timer fires
    vi.advanceTimersByTime(20)
    keepAlive.unpark()
    expect(hostWin.hideCalls).toBe(1)
    expect(hostWin.visible).toBe(false)

    // Advancing past original delay must NOT fire a stale hide()
    vi.advanceTimersByTime(KEEP_ALIVE_HIDE_DELAY_MS)
    expect(hostWin.hideCalls).toBe(1)
  })

  it('only updates reused host bounds when desired bounds actually change', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    let hostWin!: InstanceType<typeof MockBaseWindow>
    const keepAlive = new MinimizeKeepAliveHost({
      platform: 'win32',
      createHostWindow: (bounds) => {
        hostWin = new MockBaseWindow({ ...bounds, show: false })
        return hostWin as unknown as KeepAliveHostWindowLike
      },
    })

    keepAlive.park({
      ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
      clipView: clip as unknown as KeepAliveClipViewLike,
      clipBounds,
    })
    keepAlive.unpark()
    expect(hostWin.setBoundsCalls).toEqual([])

    // Re-park with identical bounds -> no redundant setBounds call
    keepAlive.park({
      ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
      clipView: clip as unknown as KeepAliveClipViewLike,
      clipBounds,
    })
    expect(hostWin.setBoundsCalls).toEqual([])
    keepAlive.unpark()

    // Resize owner window, then re-park -> updates host bounds once
    owner.setBounds({ x: 200, y: 120, width: 1024, height: 800 })
    keepAlive.park({
      ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
      clipView: clip as unknown as KeepAliveClipViewLike,
      clipBounds,
    })
    expect(hostWin.setBoundsCalls).toEqual([{ x: 200, y: 120, width: 1024, height: 800 }])
  })

  it('destroys host cleanly on dispose() even if owner window is already destroyed', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    let hostWin!: InstanceType<typeof MockBaseWindow>
    const keepAlive = new MinimizeKeepAliveHost({
      platform: 'win32',
      createHostWindow: (bounds) => {
        hostWin = new MockBaseWindow({ ...bounds, show: false })
        return hostWin as unknown as KeepAliveHostWindowLike
      },
    })

    keepAlive.park({
      ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
      clipView: clip as unknown as KeepAliveClipViewLike,
      clipBounds,
    })
    owner.destroy()

    keepAlive.dispose()
    expect(keepAlive.isParked()).toBe(false)
    expect(keepAlive.hasHostWindow()).toBe(false)
    expect(hostWin.destroyCalls).toBe(1)
    expect(hostWin.contentView.children).toEqual([])
  })

  it('rolls back clipView to ownerWindow if attaching to host throws', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    const failingHost = new MockBaseWindow({ x: 0, y: 0, width: 800, height: 600, show: false })
    failingHost.contentView.addChildView = () => {
      throw new Error('simulated attach failure')
    }

    const keepAlive = new MinimizeKeepAliveHost({
      platform: 'win32',
      createHostWindow: () => failingHost as unknown as KeepAliveHostWindowLike,
    })

    expect(
      keepAlive.park({
        ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
        clipView: clip as unknown as KeepAliveClipViewLike,
        clipBounds,
      }),
    ).toBe(false)
    expect(keepAlive.isParked()).toBe(false)
    expect(owner.contentView.children).toEqual([clip])
    expect(failingHost.hideCalls).toBe(1)
  })

  it('fails safely without detaching clipView when host window stub lacks required API', () => {
    const { owner, clip, clipBounds } = createFakeOwnerAndClip()
    const keepAlive = new MinimizeKeepAliveHost({
      platform: 'win32',
      createHostWindow: () => ({}) as unknown as KeepAliveHostWindowLike,
    })

    expect(
      keepAlive.park({
        ownerWindow: owner as unknown as KeepAliveOwnerWindowLike,
        clipView: clip as unknown as KeepAliveClipViewLike,
        clipBounds,
      }),
    ).toBe(false)
    expect(owner.contentView.children).toEqual([clip])
  })
})

describe('WindowManager & CompanionWindowManager minimize keep-alive integration (win32)', () => {
  const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  let tmpDirs: string[] = []

  function mkTmpDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-keepalive-test-'))
    tmpDirs.push(dir)
    return dir
  }

  beforeEach(() => {
    vi.useFakeTimers()
    createdBaseWindows.length = 0
    createdBrowserWindows.length = 0
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  })

  afterEach(() => {
    vi.useRealTimers()
    if (originalPlatformDescriptor) {
      Object.defineProperty(process, 'platform', originalPlatformDescriptor)
    }
    for (const dir of tmpDirs) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    tmpDirs = []
  })

  it('parks WindowManager gameClipView on minimize, unparks on restore, and respects keepRunningInBackground', () => {
    const profileDir = mkTmpDir()
    const wm = new WindowManager({
      profileDataDir: profileDir,
      preloadDir: profileDir,
      rendererDir: profileDir,
    })
    const { mainWindow } = wm.createWindows({ deferGameNavigation: false })
    const mockMain = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
    const clipView = mockMain.contentView.children[0]
    expect(clipView).toBeDefined()

    // Minimize -> parks clipView into a dedicated BaseWindow keep-alive host
    mockMain.minimize()
    expect(createdBaseWindows).toHaveLength(1)
    const hostWin = createdBaseWindows[0]
    expect(hostWin.options).toMatchObject({
      show: false,
      frame: false,
      skipTaskbar: true,
      focusable: false,
      opacity: 0,
      hasShadow: false,
    })
    expect(hostWin.ignoreMouseEvents).toBe(true)
    expect(hostWin.contentView.children).toContain(clipView)
    expect(mockMain.contentView.children).not.toContain(clipView)

    vi.advanceTimersByTime(KEEP_ALIVE_HIDE_DELAY_MS)
    expect(hostWin.hideCalls).toBe(1)

    // Turning off keepRunningInBackground while minimized unparks & destroys host
    wm.setKeepRunningInBackground(false)
    expect(mockMain.contentView.children[0]).toBe(clipView)
    expect(hostWin.destroyed).toBe(true)

    // Re-enabling keepRunningInBackground while still minimized immediately re-parks
    wm.setKeepRunningInBackground(true)
    expect(createdBaseWindows).toHaveLength(2)
    const hostWin2 = createdBaseWindows[1]
    expect(hostWin2.contentView.children).toContain(clipView)

    // Restoring mainWindow returns clipView back to index 0
    mockMain.restore()
    expect(mockMain.contentView.children[0]).toBe(clipView)
    expect(hostWin2.contentView.children).not.toContain(clipView)

    // Closing while minimized cleans up host cleanly
    mockMain.minimize()
    expect(hostWin2.contentView.children).toContain(clipView)
    mockMain.close()
    expect(hostWin2.destroyed).toBe(true)

    wm.dispose()
  })

  it('does not park WindowManager gameClipView while onboarding or startupPending is active', () => {
    const profileDir = mkTmpDir()
    const wm = new WindowManager({
      profileDataDir: profileDir,
      preloadDir: profileDir,
      rendererDir: profileDir,
    })
    const { mainWindow } = wm.createWindows({ deferGameNavigation: true })
    const mockMain = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>

    // startupPending is true because deferGameNavigation: true
    mockMain.minimize()
    expect(createdBaseWindows).toHaveLength(0)

    mockMain.restore()
    wm.commitGameNavigation('https://game.granbluefantasy.jp/')
    wm.setOnboardingActive(true)
    mockMain.minimize()
    expect(createdBaseWindows).toHaveLength(0)

    wm.dispose()
  })

  it('parks game companion windows on minimize but never parks external browsing companion windows', () => {
    const profileDir = mkTmpDir()
    const dockManager = new WindowDockManager({ profileDataDir: profileDir })
    let keepRunning = true
    const mgr = new CompanionWindowManager({
      profile: {
        id: 'default',
        name: 'Default',
        partition: 'persist:gbf-game',
        color: '#3b82f6',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: 'persist:gbf-game',
      preloadDir: profileDir,
      rendererDir: profileDir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'dark',
      getDefaultGameEntry: () => 'web',
      getKeepRunningInBackground: () => keepRunning,
    })

    // 1. Open a GBF game companion window
    mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/supporter/1' })
    const gameCompWin = createdBrowserWindows[0]
    const gameClip = gameCompWin.contentView.children[0]
    expect(gameClip).toBeDefined()

    gameCompWin.minimize()
    expect(createdBaseWindows).toHaveLength(1)
    const compHost = createdBaseWindows[0]
    expect(compHost.contentView.children).toContain(gameClip)
    expect(gameCompWin.contentView.children).not.toContain(gameClip)

    // Disable background keep-alive -> unparks & destroys host
    keepRunning = false
    mgr.setKeepRunningInBackground(false)
    expect(gameCompWin.contentView.children[0]).toBe(gameClip)
    expect(compHost.destroyed).toBe(true)

    // Re-enable -> re-parks immediately while minimized, then restore returns clip
    keepRunning = true
    mgr.setKeepRunningInBackground(true)
    expect(createdBaseWindows).toHaveLength(2)
    const compHost2 = createdBaseWindows[1]
    expect(compHost2.contentView.children).toContain(gameClip)

    gameCompWin.restore()
    expect(gameCompWin.contentView.children[0]).toBe(gameClip)

    // 2. Open an external browsing companion window -> must NEVER create a keep-alive host
    mgr.open({ url: 'https://gbf.wiki/Main_Page' })
    const extCompWin = createdBrowserWindows[1]
    const extClip = extCompWin.contentView.children[0]
    extCompWin.minimize()
    expect(createdBaseWindows).toHaveLength(2)
    expect(extCompWin.contentView.children).toContain(extClip)

    // Cleanup via closeAll while game companion is minimized
    gameCompWin.minimize()
    expect(compHost2.contentView.children).toContain(gameClip)
    mgr.closeAll()
    expect(compHost2.destroyed).toBe(true)
  })

  it('unparks WindowManager on unfocused maximize restore and resize-before-restore without reverting bounds', () => {
    const profileDir = mkTmpDir()
    const wm = new WindowManager({
      profileDataDir: profileDir,
      preloadDir: profileDir,
      rendererDir: profileDir,
    })
    const { mainWindow } = wm.createWindows({ deferGameNavigation: false })
    const mockMain = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
    const clipView = mockMain.contentView.children[0]

    // Case 1: Maximized window minimized via Win+D, then restored unfocused via maximize event
    mockMain.minimize()
    expect(createdBaseWindows).toHaveLength(1)
    const hostWin = createdBaseWindows[0]
    expect(hostWin.contentView.children).toContain(clipView)

    mockMain.minimized = false
    mockMain.maximized = true
    mockMain.visible = true
    mockMain.bounds = { x: 0, y: 0, width: 1600, height: 960 }
    mockMain.emit('maximize')

    expect(mockMain.contentView.children[0]).toBe(clipView)
    expect(hostWin.contentView.children).not.toContain(clipView)
    const maximizedClipWidth = clipView.getBounds().width
    expect(maximizedClipWidth).toBeGreaterThan(1000)

    // Case 2: Re-minimize, then resize arrives BEFORE restore/focus at a new smaller size
    mockMain.minimize()
    expect(hostWin.contentView.children).toContain(clipView)

    mockMain.minimized = false
    mockMain.maximized = false
    mockMain.visible = true
    mockMain.bounds = { x: 80, y: 80, width: 720, height: 680 }
    mockMain.emit('resize')
    wm.updateViewBounds()

    expect(mockMain.contentView.children[0]).toBe(clipView)
    const resizedClipBounds = clipView.getBounds()
    expect(resizedClipBounds.width).toBeLessThan(maximizedClipWidth)

    // Subsequent restore/focus must not overwrite the updated clipBounds with stale pre-minimize bounds
    mockMain.emit('restore')
    mockMain.emit('focus')
    expect(clipView.getBounds()).toEqual(resizedClipBounds)

    wm.dispose()
  })

  it('unparks game companion window on unfocused maximize/resize restore without losing updated bounds', () => {
    const profileDir = mkTmpDir()
    const dockManager = new WindowDockManager({ profileDataDir: profileDir })
    const mgr = new CompanionWindowManager({
      profile: {
        id: 'default',
        name: 'Default',
        partition: 'persist:gbf-game',
        color: '#3b82f6',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: 'persist:gbf-game',
      preloadDir: profileDir,
      rendererDir: profileDir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'dark',
      getDefaultGameEntry: () => 'web',
      getKeepRunningInBackground: () => true,
    })

    mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/supporter/1' })
    const gameCompWin = createdBrowserWindows[0]
    const gameClip = gameCompWin.contentView.children[0]

    gameCompWin.minimize()
    expect(createdBaseWindows).toHaveLength(1)
    const compHost = createdBaseWindows[0]
    expect(compHost.contentView.children).toContain(gameClip)

    // Simulate Win+D restoring maximized companion window without focus or restore event
    gameCompWin.minimized = false
    gameCompWin.maximized = true
    gameCompWin.visible = true
    gameCompWin.bounds = { x: 0, y: 0, width: 1280, height: 900 }
    gameCompWin.emit('maximize')

    expect(gameCompWin.contentView.children[0]).toBe(gameClip)
    expect(compHost.contentView.children).not.toContain(gameClip)
    const maxClipBounds = gameClip.getBounds()
    expect(maxClipBounds.height).toBeGreaterThan(800)

    // Subsequent focus does not revert bounds
    gameCompWin.emit('focus')
    expect(gameClip.getBounds()).toEqual(maxClipBounds)

    mgr.closeAll()
  })

  it('unparks before enabling throttling when disabling keepRunningInBackground while minimized', () => {
    const profileDir = mkTmpDir()
    const wm = new WindowManager({
      profileDataDir: profileDir,
      preloadDir: profileDir,
      rendererDir: profileDir,
    })
    const { mainWindow, gameView } = wm.createWindows({ deferGameNavigation: false })
    const mockMain = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
    const mockGameWc = gameView.webContents as unknown as {
      setBackgroundThrottling: ReturnType<typeof vi.fn>
    }

    mockMain.minimize()
    const hostWin = createdBaseWindows[0]
    const sequence: string[] = []
    const origDestroy = hostWin.destroy
    hostWin.destroy = () => {
      sequence.push('host:destroy')
      origDestroy()
    }
    mockGameWc.setBackgroundThrottling.mockImplementation((allowed: boolean) => {
      sequence.push(`throttle:${allowed}`)
    })

    // Disabling while minimized: unpark + destroy host FIRST, then enable throttling
    wm.setKeepRunningInBackground(false)
    expect(sequence).toEqual(['host:destroy', 'throttle:true'])

    // Re-enabling while minimized: disable throttling FIRST, then park into a new host
    sequence.length = 0
    const prevBaseCount = createdBaseWindows.length
    wm.setKeepRunningInBackground(true)
    expect(sequence).toEqual(['throttle:false'])
    expect(createdBaseWindows.length).toBe(prevBaseCount + 1)

    wm.dispose()
  })
})
