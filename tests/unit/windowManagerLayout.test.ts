import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  createdCompanionWindows,
  createdWebContentsViews,
  MockBrowserWindow,
  MockView,
  MockWebContentsView,
} = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events')
  const createdWindows: Array<{
    bounds: { x: number; y: number; width: number; height: number }
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    gameWc: MockWebContents
    win: MockBrowserWindow
  }> = []
  const createdViews: MockWebContentsView[] = []

  class MockWebContents extends EE {
    private static nextId = 100
    readonly id = MockWebContents.nextId++
    readonly navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
      goBack: () => {},
      goForward: () => {},
    }
    private destroyed = false
    private zoomFactor = 1
    private muted = false
    private devToolsOpened = false
    openDevToolsCalls: Array<Electron.OpenDevToolsOptions | undefined> = []
    inspectElementCalls: Array<{ x: number; y: number }> = []
    devToolsCallOrder: string[] = []
    windowOpenHandler: ((details: { url: string }) => { action: string }) | null = null
    loadUrlCalls: string[] = []
    reloadCalls = 0
    focusCalls = 0
    sentInputEvents: Array<Record<string, unknown>> = []
    /** Overrides the fixed GBF URL so navigation-dependent paths can be exercised. */
    urlOverride: string | null = null
    debuggerAttached = false
    debuggerCommands: Array<{ method: string; params?: Record<string, unknown> }> = []
    readonly debugger = {
      isAttached: () => this.debuggerAttached,
      attach: () => {
        this.debuggerAttached = true
      },
      detach: () => {
        this.debuggerAttached = false
      },
      sendCommand: async (method: string, params?: Record<string, unknown>) => {
        this.debuggerCommands.push({ method, params })
        return {}
      },
    }

    backgroundThrottlingCalls: boolean[] = []

    isDestroyed(): boolean {
      return this.destroyed
    }
    setBackgroundThrottling(allowed: boolean): void {
      this.backgroundThrottlingCalls.push(allowed)
    }
    setZoomFactor(z: number): void {
      this.zoomFactor = z
    }
    getZoomFactor(): number {
      return this.zoomFactor
    }
    isAudioMuted(): boolean {
      return this.muted
    }
    setAudioMuted(m: boolean): void {
      this.muted = m
    }
    setWindowOpenHandler(handler: (details: { url: string }) => { action: string }): void {
      this.windowOpenHandler = handler
    }
    setUserAgent(): void {}
    async insertCSS(): Promise<string> {
      return ''
    }
    getURL(): string {
      return this.urlOverride ?? 'https://game.granbluefantasy.jp/'
    }
    getTitle(): string {
      return 'Granblue Fantasy'
    }
    async loadURL(url: string): Promise<void> {
      this.loadUrlCalls.push(url)
    }
    reload(): void {
      this.reloadCalls += 1
    }
    async loadFile(): Promise<void> {}
    executeJavaScript = vi.fn(async () => undefined)
    sentMessages: Array<{ channel: string; payload: unknown }> = []
    send(channel: string, payload?: unknown): void {
      this.sentMessages.push({ channel, payload })
    }
    sendInputEvent(inputEvent: Record<string, unknown>): void {
      this.sentInputEvents.push(inputEvent)
      const type = inputEvent.type
      if (type === 'mouseMove' || type === 'mouseEnter' || type === 'mouseLeave') {
        this.emit('before-mouse-event', { preventDefault: () => {} }, inputEvent)
      }
    }
    focus(): void {
      this.focusCalls += 1
    }
    isDevToolsOpened(): boolean {
      return this.devToolsOpened
    }
    openDevTools(options?: Electron.OpenDevToolsOptions): void {
      this.devToolsCallOrder.push('openDevTools')
      this.openDevToolsCalls.push(options)
      this.devToolsOpened = true
      this.emit('devtools-opened')
    }
    closeDevTools(): void {
      this.devToolsCallOrder.push('closeDevTools')
      this.devToolsOpened = false
      this.emit('devtools-closed')
    }
    inspectElement(x: number, y: number): void {
      this.devToolsCallOrder.push('inspectElement')
      this.inspectElementCalls.push({ x, y })
    }
    close(): void {
      this.destroyed = true
    }
  }

  class MockView {
    bounds = { x: 0, y: 0, width: 0, height: 0 }
    visible = true
    backgroundColor = ''
    children: MockView[] = []
    addChildView(child: MockView): void {
      this.children.push(child)
    }
    removeChildView(child: MockView): void {
      this.children = this.children.filter((c) => c !== child)
    }
    setBackgroundColor(color: string): void {
      this.backgroundColor = color
    }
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

  class MockWebContentsView extends MockView {
    readonly webContents = new MockWebContents()
    readonly ctorOpts: Record<string, unknown>
    constructor(opts: Record<string, unknown> = {}) {
      super()
      this.ctorOpts = opts
      createdViews.push(this)
    }
  }

  class MockBrowserWindow extends EE {
    private static nextId = 1
    readonly id = MockBrowserWindow.nextId++
    readonly webContents = new MockWebContents()
    readonly contentView = new MockView()
    bounds: { x: number; y: number; width: number; height: number }
    backgroundColor = ''
    readonly ctorOpts: Record<string, unknown>
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }> = []
    setMinimumSizeCalls: Array<{ width: number; height: number }> = []
    setTitleBarOverlayCalls: unknown[] = []
    minimizeCalls = 0
    maximizeCalls = 0
    unmaximizeCalls = 0
    closeCalls = 0
    contentExtraW = 0
    contentExtraH = 0
    maximized = false
    windowMessageHooks = new Map<number, () => void>()
    onSetBounds:
      | ((next: { x: number; y: number; width: number; height: number }) => {
          x: number
          y: number
          width: number
          height: number
        } | void)
      | null = null
    private destroyed = false

    constructor(
      opts: { x?: number; y?: number; width?: number; height?: number; backgroundColor?: string } & Record<string, unknown> = {},
    ) {
      super()
      this.ctorOpts = { ...opts }
      this.title = typeof opts.title === 'string' ? opts.title : ''
      this.backgroundColor = opts.backgroundColor ?? ''
      this.bounds = {
        x: opts.x ?? 100,
        y: opts.y ?? 100,
        width: opts.width ?? 400,
        height: opts.height ?? 780,
      }
      createdWindows.push({
        bounds: this.bounds,
        setBoundsCalls: this.setBoundsCalls,
        gameWc: this.webContents,
        win: this,
      })
    }

    isDestroyed(): boolean {
      return this.destroyed
    }
    isMaximized(): boolean {
      return this.maximized
    }
    minimized = false
    isMinimized(): boolean {
      return this.minimized
    }
    isFullScreen(): boolean {
      return false
    }
    isVisible(): boolean {
      return this.visible
    }
    visible = true
    show(): void {
      this.visible = true
      this.emit('show')
    }
    showInactive(): void {
      this.visible = true
      this.emit('show')
    }
    hide(): void {
      this.visible = false
      this.emit('hide')
    }
    restore(): void {
      this.minimized = false
      this.emit('restore')
    }
    focused = true
    isFocused(): boolean {
      return this.focused
    }
    alwaysOnTop = false
    isAlwaysOnTop(): boolean {
      return this.alwaysOnTop
    }
    setAlwaysOnTop(flag: boolean): void {
      this.alwaysOnTop = Boolean(flag)
    }
    setMenuBarVisibility(): void {}
    setMenu(): void {}
    setBackgroundColor(color: string): void {
      this.backgroundColor = color
    }
    titleCalls: string[] = []
    title = ''
    setTitle(next: string): void {
      this.title = next
      this.titleCalls.push(next)
    }
    setMinimumSize(width: number, height: number): void {
      this.setMinimumSizeCalls.push({ width, height })
    }
    setTitleBarOverlay(opts: unknown): void {
      this.setTitleBarOverlayCalls.push(opts)
    }
    minimize(): void {
      this.minimizeCalls += 1
      this.minimized = true
      this.emit('minimize')
    }
    maximize(): void {
      this.maximizeCalls += 1
      this.maximized = true
      this.emit('maximize')
    }
    unmaximize(): void {
      this.unmaximizeCalls += 1
      this.maximized = false
      this.emit('unmaximize')
    }
    windowButtonVisibilityCalls: boolean[] = []
    setWindowButtonVisibility(visible: boolean): void {
      this.windowButtonVisibilityCalls.push(visible)
    }
    hookWindowMessage(message: number, callback: () => void): void {
      this.windowMessageHooks.set(message, callback)
    }
    triggerWindowMessage(message: number): void {
      this.windowMessageHooks.get(message)?.()
    }
    focus(): void {}
    async loadFile(): Promise<void> {}
    async loadURL(): Promise<void> {}
    getChildWindows(): MockBrowserWindow[] {
      return []
    }
    getBounds() {
      return { ...this.bounds }
    }
    getContentBounds() {
      if (this.contentExtraW === 0 && this.contentExtraH === 0) {
        return { ...this.bounds }
      }
      return {
        x: this.bounds.x + Math.floor(this.contentExtraW / 2),
        y: this.bounds.y,
        width: this.bounds.width - this.contentExtraW,
        height: this.bounds.height - this.contentExtraH,
      }
    }
    getSize(): [number, number] {
      return [this.bounds.width, this.bounds.height]
    }
    getContentSize(): [number, number] {
      return [this.bounds.width - this.contentExtraW, this.bounds.height - this.contentExtraH]
    }
    setBounds(next: { x: number; y: number; width: number; height: number }): void {
      this.setBoundsCalls.push({ ...next })
      const applied = this.onSetBounds?.(next)
      this.bounds = applied ? { ...applied } : { ...next }
    }
    close(): void {
      this.closeCalls += 1
      this.destroyed = true
      this.emit('closed')
    }
    destroy(): void {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed')
    }
  }

  return {
    createdCompanionWindows: createdWindows,
    createdWebContentsViews: createdViews,
    MockBrowserWindow,
    MockView,
    MockWebContentsView,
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
    getCursorScreenPoint: vi.fn(() => ({ x: 500, y: 500 })),
  },
  systemPreferences: {
    getAnimationSettings: vi.fn(() => ({ prefersReducedMotion: false })),
  },
}))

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

vi.mock('../../src/main/macClipHelper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/macClipHelper')>()
  return {
    ...actual,
    performMacWindowDrag: vi.fn((win: Parameters<typeof actual.performMacWindowDrag>[0]) =>
      actual.performMacWindowDrag(win),
    ),
    isMacPrimaryMouseButtonPressed: vi.fn(() => actual.isMacPrimaryMouseButtonPressed()),
    queryMacWindowInLiveResize: vi.fn((win: Parameters<typeof actual.queryMacWindowInLiveResize>[0]) =>
      actual.queryMacWindowInLiveResize(win),
    ),
  }
})

vi.mock('../../src/main/winSnapHelper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/main/winSnapHelper')>()
  return {
    ...actual,
    queryWinWindowArranged: vi.fn((win: Parameters<typeof actual.queryWinWindowArranged>[0]) =>
      actual.queryWinWindowArranged(win),
    ),
  }
})

import { Menu, clipboard, screen, type Rectangle } from 'electron'
import { translate } from '../../src/shared/i18n'
import {
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
} from '../../src/shared/platform'
import { CompanionWindowManager } from '../../src/main/companionWindow'
import { createTarouCompatProfile } from '../../src/main/extensionCompatProfile'
import {
  isWindows11Release,
  WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX,
} from '../../src/main/gameViewport'
import { resolveTarouGbfWindowOpenUrl } from '../../src/main/gbfDomains'
import {
  isMacPrimaryMouseButtonPressed,
  performMacWindowDrag,
  queryMacWindowInLiveResize,
} from '../../src/main/macClipHelper'
import { queryWinWindowArranged, WinSnapMaximizeController } from '../../src/main/winSnapHelper'
import { ToolPanelWindow } from '../../src/main/toolPanelWindow'
import { WindowDockManager } from '../../src/main/windowDockManager'
import { WindowManager } from '../../src/main/windowManager'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  type GameEntryId,
} from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'wm-layout-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  createdCompanionWindows.length = 0
  createdWebContentsViews.length = 0
  vi.clearAllMocks()
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('WindowManager layout persistence', () => {
  it('defaults mobageBarVisible and gbfSubmenuVisible to false and persists toggled states across restarts', () => {
    const dir = makeTempDir()
    const wm1 = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    expect(wm1.getLayoutState().mobageBarVisible).toBe(false)
    expect(wm1.getLayoutState().gbfSubmenuVisible).toBe(false)
    expect(wm1.getLayoutState().rightCollapsed).toBe(false)

    wm1.toggleMobageBar()
    wm1.toggleGbfSubmenu()
    wm1.toggleRightCollapse()

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as Record<string, unknown>
    expect(saved.mobageBarVisible).toBe(true)
    expect(saved.gbfSubmenuVisible).toBe(true)
    expect(saved.rightCollapsed).toBe(true)

    const wm2 = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    expect(wm2.getLayoutState().mobageBarVisible).toBe(true)
    expect(wm2.getLayoutState().gbfSubmenuVisible).toBe(true)
    expect(wm2.getLayoutState().rightCollapsed).toBe(true)

    // Toggling off also persists
    wm2.toggleMobageBar()
    const wm3 = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    expect(wm3.getLayoutState().mobageBarVisible).toBe(false)
    expect(wm3.getLayoutState().gbfSubmenuVisible).toBe(true)
    expect(wm3.getLayoutState().rightCollapsed).toBe(true)
  })

  it('handles legacy layout.json without bar visibility flags and resets them to false', async () => {
    const dir = makeTempDir()
    fs.writeFileSync(
      path.join(dir, 'layout.json'),
      JSON.stringify({
        rightWidth: 440,
        activeTab: 'settings',
        rightCollapsed: true,
      }),
      'utf8',
    )

    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    expect(wm.getLayoutState().rightWidth).toBe(440)
    expect(wm.getLayoutState().activeTab).toBe('settings')
    expect(wm.getLayoutState().rightCollapsed).toBe(true)
    expect(wm.getLayoutState().mobageBarVisible).toBe(false)
    expect(wm.getLayoutState().gbfSubmenuVisible).toBe(false)

    await wm.applyLayoutPreferences({
      mobageBarVisible: true,
      gbfSubmenuVisible: true,
    })
    expect(wm.getLayoutState().mobageBarVisible).toBe(true)
    expect(wm.getLayoutState().gbfSubmenuVisible).toBe(true)

    await wm.resetLayoutPreferences()
    expect(wm.getLayoutState().mobageBarVisible).toBe(false)
    expect(wm.getLayoutState().gbfSubmenuVisible).toBe(false)
    expect(wm.getLayoutState().rightCollapsed).toBe(false)
  })
})

describe('CompanionWindowManager sidebar inheritance', () => {
  it('inherits main window mobageBarVisible and gbfSubmenuVisible on open and fits width when submenu toggles', () => {
    const dir = makeTempDir('companion-inherit-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    let mainMobage = true
    let mainSubmenu = true

    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultMobageBarVisible: () => mainMobage,
      getDefaultGbfSubmenuVisible: () => mainSubmenu,
    })

    companionMgr.open()
    const winRecord = createdCompanionWindows[0]
    const gameView = createdWebContentsViews[0]
    expect(winRecord).toBeDefined()
    expect(gameView).toBeDefined()

    // Trigger context-menu on companion gameView to verify inherited bar checkbox states
    const menuMock = vi.mocked(Menu.buildFromTemplate)
    menuMock.mockClear()
    gameView.webContents.emit('context-menu', {}, { x: 10, y: 10, linkURL: '', selectionText: '', editFlags: { canCopy: false } })
    const firstTemplate = menuMock.mock.calls.at(-1)?.[0] as Array<{
      submenu?: Array<{ type?: string; checked?: boolean }>
    }>
    const pageBarsSubmenu =
      firstTemplate.find(
        (item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.type === 'checkbox'),
      )?.submenu ?? []
    expect(pageBarsSubmenu.map((item) => item.checked)).toEqual([true, true])

    // Report GBF game metrics: 64px Mobage + 480px game + 64px submenu = 608px
    companionMgr.handleGameMetrics(gameView.webContents as unknown as Electron.WebContents, {
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 64,
      gameWidthPx: 480,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 64,
      hasModalOverlay: false,
      zoom: 1,
    })
    expect(winRecord.setBoundsCalls.at(-1)?.width).toBe(608)

    // Opening GBF #submenu (384px) should widen companion window to 64 + 480 + 384 = 928px
    companionMgr.handleGameMetrics(gameView.webContents as unknown as Electron.WebContents, {
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 64,
      gameWidthPx: 480,
      hasSubmenu: true,
      submenuOpen: true,
      submenuWidthPx: 384,
      hasModalOverlay: false,
      zoom: 1,
    })
    expect(winRecord.setBoundsCalls.at(-1)?.width).toBe(928)
    companionMgr.closeAll()

    // Explicit options override inherited defaults
    mainMobage = false
    mainSubmenu = false
    menuMock.mockClear()
    const summary2 = companionMgr.open({ mobageBarVisible: true, gbfSubmenuVisible: false })
    expect(summary2).not.toBeNull()
    const gameView2 = createdWebContentsViews[1]
    expect(gameView2).toBeDefined()
    menuMock.mockClear()
    gameView2.webContents.emit('context-menu', {}, { x: 10, y: 10, linkURL: '', selectionText: '', editFlags: { canCopy: false } })
    const secondTemplate = menuMock.mock.calls.at(-1)?.[0] as Array<{
      submenu?: Array<{ type?: string; checked?: boolean }>
    }>
    const pageBarsSubmenu2 =
      secondTemplate.find(
        (item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.type === 'checkbox'),
      )?.submenu ?? []
    expect(pageBarsSubmenu2.map((item) => item.checked)).toEqual([true, false])
    companionMgr.closeAll()
  })

  it('toggles companion Mobage left bar and GBF right submenu independently via context menu', () => {
    const dir = makeTempDir('companion-bars-toggle-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultMobageBarVisible: () => false,
      getDefaultGbfSubmenuVisible: () => false,
    })

    companionMgr.open()
    const winRecord = createdCompanionWindows[0]
    const gameView = createdWebContentsViews[0]
    companionMgr.handleGameMetrics(gameView.webContents as unknown as Electron.WebContents, {
      hasGameColumn: true,
      hasMobageBar: true,
      leftOffsetPx: 64,
      gameWidthPx: 480,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 64,
      hasModalOverlay: false,
      zoom: 1,
    })
    expect(winRecord.win.bounds.width).toBe(480)

    const menuMock = vi.mocked(Menu.buildFromTemplate)
    const getPageBarsItems = () => {
      menuMock.mockClear()
      gameView.webContents.emit(
        'context-menu',
        {},
        { x: 10, y: 10, linkURL: '', selectionText: '', editFlags: { canCopy: false } },
      )
      const tpl = menuMock.mock.calls.at(-1)?.[0] as Array<{
        submenu?: Array<{ type?: string; checked?: boolean; click?: () => void }>
      }>
      return (
        tpl.find((item) => Array.isArray(item.submenu) && item.submenu.some((sub) => sub.type === 'checkbox'))
          ?.submenu ?? []
      )
    }

    let items = getPageBarsItems()
    expect(items.map((item) => item.checked)).toEqual([false, false])

    items[0]?.click?.()
    expect(winRecord.win.bounds.width).toBe(544)
    items = getPageBarsItems()
    expect(items.map((item) => item.checked)).toEqual([true, false])

    items[1]?.click?.()
    expect(winRecord.win.bounds.width).toBe(608)
    items = getPageBarsItems()
    expect(items.map((item) => item.checked)).toEqual([true, true])

    items[0]?.click?.()
    expect(winRecord.win.bounds.width).toBe(544)
    items = getPageBarsItems()
    expect(items.map((item) => item.checked)).toEqual([false, true])

    companionMgr.closeAll()
  })

  it('syncs companion window and gameView background colors with app theme', () => {
    const dir = makeTempDir('companion-theme-sync-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    let currentTheme: 'light' | 'dark' = 'light'
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getTheme: () => currentTheme,
    })

    companionMgr.open()
    const winRecord = createdCompanionWindows[0]
    const gameView = createdWebContentsViews[0]
    expect(winRecord.win.backgroundColor).toBe('#eef2f7')
    expect(gameView.backgroundColor).toBe('#eef2f7')

    currentTheme = 'dark'
    companionMgr.syncTheme('dark')
    expect(winRecord.win.backgroundColor).toBe('#0a101c')
    expect(gameView.backgroundColor).toBe('#0a101c')

    currentTheme = 'light'
    companionMgr.syncTheme('light')
    expect(winRecord.win.backgroundColor).toBe('#eef2f7')
    expect(gameView.backgroundColor).toBe('#eef2f7')

    companionMgr.closeAll()
  })
})

describe('CompanionWindowManager GREE touch emulation', () => {
  const profile = {
    id: DEFAULT_PROFILE_ID,
    name: DEFAULT_PROFILE_NAME,
    partition: DEFAULT_PROFILE_PARTITION,
    color: DEFAULT_PROFILE_COLOR,
    isDefault: true,
    isRunning: true,
    createdAt: 0,
  }

  function createManager(options: {
    entry: () => GameEntryId
    emulation: () => 'auto' | 'always' | 'off' | boolean
    focusEmulation?: () => boolean
  }): CompanionWindowManager {
    const dir = makeTempDir('companion-touch-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    return new CompanionWindowManager({
      profile,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultGameEntry: options.entry,
      getDefaultGreeTouchEmulation: options.emulation,
      getDefaultGreeFocusEmulation: options.focusEmulation,
    })
  }

  const flush = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0))

  it('does not reload a companion window when an entry switch already navigates it', async () => {
    let entry: GameEntryId = 'gree'
    const mgr = createManager({ entry: () => entry, emulation: () => true })
    const url = 'https://game.granbluefantasy.jp/#result/123'
    mgr.open({ url })
    const view = createdWebContentsViews.at(-1)
    expect(view).toBeDefined()
    const wc = view!.webContents
    wc.urlOverride = url
    wc.emit('dom-ready')
    await flush()

    expect(wc.debuggerAttached).toBe(true)
    expect(wc.debuggerCommands).toHaveLength(2)

    // gree -> steam: the UA sync already starts a cross-origin `loadURL` for the companion.
    entry = 'steam'
    mgr.syncUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/156.0.0.0 Safari/537.36')
    expect(wc.loadUrlCalls.at(-1)).toBe('https://steam.granbluefantasy.com/#result/123')
    const reloadsAfterUaSync = wc.reloadCalls

    await mgr.syncGreeTouchEmulation({ reloadOnDisable: false })

    // A reload here would abort the pending navigation and bounce the window back to GREE.
    expect(wc.reloadCalls).toBe(reloadsAfterUaSync)
    expect(wc.loadUrlCalls.at(-1)).toBe('https://steam.granbluefantasy.com/#result/123')
    expect(wc.debuggerCommands.at(-2)).toEqual({
      method: 'Emulation.setEmitTouchEventsForMouse',
      params: { enabled: false },
    })
    expect(wc.debuggerCommands.at(-1)).toEqual({
      method: 'Emulation.setTouchEmulationEnabled',
      params: { enabled: false },
    })

    mgr.closeAll()
  })

  it('still reloads when the switch is turned off from settings', async () => {
    let emulation = true
    const mgr = createManager({ entry: () => 'gree', emulation: () => emulation })
    const url = 'https://game.granbluefantasy.jp/#result/123'
    mgr.open({ url })
    const view = createdWebContentsViews.at(-1)
    expect(view).toBeDefined()
    const wc = view!.webContents
    wc.urlOverride = url
    wc.emit('dom-ready')
    await flush()
    expect(wc.debuggerCommands).toHaveLength(2)

    emulation = false
    await mgr.syncGreeTouchEmulation()

    expect(wc.reloadCalls).toBe(1)
    mgr.closeAll()
  })

  it('does not attach touch emulation when initial loadURL fails while wc.getURL() is empty', async () => {
    const mgr = createManager({ entry: () => 'gree', emulation: () => true })
    mgr.open({ url: 'https://game.granbluefantasy.jp/#result/123' })
    const view = createdWebContentsViews.at(-1)
    expect(view).toBeDefined()
    const wc = view!.webContents
    wc.urlOverride = ''

    wc.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://game.granbluefantasy.jp/#result/123', true)
    await flush()

    expect(wc.debuggerAttached).toBe(false)
    expect(wc.debuggerCommands).toEqual([])
    mgr.closeAll()
  })

  it('applies on regular game pages in always mode and reloads only when downgraded off-scene', async () => {
    let mode: 'auto' | 'always' | 'off' = 'always'
    const mgr = createManager({ entry: () => 'gree', emulation: () => mode })
    const mypageUrl = 'https://game.granbluefantasy.jp/#mypage'
    mgr.open({ url: mypageUrl })
    const view = createdWebContentsViews.at(-1)
    expect(view).toBeDefined()
    const wc = view!.webContents
    wc.urlOverride = mypageUrl
    wc.emit('dom-ready')
    await flush()

    expect(wc.debuggerAttached).toBe(true)
    expect(wc.debuggerCommands).toHaveLength(2)

    // Downgrading always -> auto on #mypage clears touch emulation and reloads the page.
    mode = 'auto'
    await mgr.syncGreeTouchEmulation()
    expect(wc.reloadCalls).toBe(1)
    expect(wc.debuggerCommands.at(-2)).toEqual({
      method: 'Emulation.setEmitTouchEventsForMouse',
      params: { enabled: false },
    })

    // Switching always -> auto while already on a canvas scene (#result) keeps emulation without reload.
    const resultUrl = 'https://game.granbluefantasy.jp/#result/123'
    wc.urlOverride = resultUrl
    mode = 'always'
    await mgr.syncGreeTouchEmulation()
    const reloadsBeforeSceneDowngrade = wc.reloadCalls
    mode = 'auto'
    await mgr.syncGreeTouchEmulation()
    expect(wc.reloadCalls).toBe(reloadsBeforeSceneDowngrade)

    mgr.closeAll()
  })

  it('skips external companion windows during syncGreeTouchEmulation even if navigated to a GBF URL', async () => {
    const mgr = createManager({ entry: () => 'gree', emulation: () => 'always' })
    mgr.open({ url: 'https://gbf.wiki/Main_Page' })
    const view = createdWebContentsViews.at(-1)
    expect(view).toBeDefined()
    const wc = view!.webContents
    wc.urlOverride = 'https://game.granbluefantasy.jp/#mypage'

    await mgr.syncGreeTouchEmulation()

    expect(wc.debuggerAttached).toBe(false)
    expect(wc.debuggerCommands).toEqual([])
    mgr.closeAll()
  })

  it('syncs greeFocusEmulation on game companion windows without reloading and skips external windows', async () => {
    let focusEmulation = false
    const mgr = createManager({
      entry: () => 'gree',
      emulation: () => 'off',
      focusEmulation: () => focusEmulation,
    })
    const mypageUrl = 'https://game.granbluefantasy.jp/#mypage'
    mgr.open({ url: mypageUrl })
    const gameView = createdWebContentsViews.at(-1)!
    const gameWc = gameView.webContents
    gameWc.urlOverride = mypageUrl
    gameWc.emit('dom-ready')
    await flush()

    // Default false: never attaches or sends focus emulation command.
    expect(gameWc.debuggerCommands).toEqual([])

    // Enable -> applies without reload.
    focusEmulation = true
    await mgr.syncGreeFocusEmulation()
    expect(gameWc.reloadCalls).toBe(0)
    expect(gameWc.debuggerAttached).toBe(true)
    expect(gameWc.debuggerCommands).toEqual([
      { method: 'Emulation.setFocusEmulationEnabled', params: { enabled: true } },
    ])

    // In-page navigation into #authentication immediately disables without reload.
    gameWc.emit('did-navigate-in-page', {}, 'https://game.granbluefantasy.jp/#authentication', true)
    await flush()
    expect(gameWc.reloadCalls).toBe(0)
    expect(gameWc.debuggerAttached).toBe(true)
    expect(gameWc.debuggerCommands.at(-1)).toEqual({
      method: 'Emulation.setFocusEmulationEnabled',
      params: { enabled: false },
    })

    // Return to #mypage -> re-enables.
    gameWc.emit('did-navigate-in-page', {}, mypageUrl, true)
    await flush()
    expect(gameWc.debuggerCommands.at(-1)).toEqual({
      method: 'Emulation.setFocusEmulationEnabled',
      params: { enabled: true },
    })

    // Disabling from settings clears without reload and never detaches.
    focusEmulation = false
    await mgr.syncGreeFocusEmulation()
    expect(gameWc.reloadCalls).toBe(0)
    expect(gameWc.debuggerAttached).toBe(true)
    expect(gameWc.debuggerCommands.at(-1)).toEqual({
      method: 'Emulation.setFocusEmulationEnabled',
      params: { enabled: false },
    })

    // Re-enable then verify external companion window is skipped, and closeAll releases without detach.
    focusEmulation = true
    await mgr.syncGreeFocusEmulation()
    const extCountBefore = createdWebContentsViews.length
    mgr.open({ url: 'https://gbf.wiki/Main_Page' })
    expect(createdWebContentsViews.length).toBeGreaterThan(extCountBefore)
    const extWc = createdWebContentsViews.at(-1)!.webContents
    extWc.urlOverride = 'https://game.granbluefantasy.jp/#mypage'
    await mgr.syncGreeFocusEmulation()
    expect(extWc.debuggerAttached).toBe(false)
    expect(extWc.debuggerCommands).toEqual([])

    mgr.closeAll()
    await flush()
    expect(gameWc.debuggerAttached).toBe(true)
    expect(gameWc.debuggerCommands.at(-1)).toEqual({
      method: 'Emulation.setFocusEmulationEnabled',
      params: { enabled: false },
    })
  })
})

describe('Tarou side panel window.open routing', () => {
  it('resolves GBF window.open URLs to active origin and ignores non-GBF URLs', () => {
    expect(
      resolveTarouGbfWindowOpenUrl(
        'https://game.granbluefantasy.jp/#profile/123456',
        'https://game.granbluefantasy.jp/#raid/1',
        'web',
      ),
    ).toBe('https://game.granbluefantasy.jp/#profile/123456')

    expect(
      resolveTarouGbfWindowOpenUrl(
        'https://game.granbluefantasy.jp/#profile/123456',
        'https://gbf.game.mbga.jp/#raid/1',
        'web',
      ),
    ).toBe('https://gbf.game.mbga.jp/#profile/123456')

    expect(
      resolveTarouGbfWindowOpenUrl(
        'https://game.granbluefantasy.jp/#profile/123456',
        'https://connect.mobage.jp/login',
        'steam',
      ),
    ).toBe('https://steam.granbluefantasy.com/#profile/123456')

    expect(
      resolveTarouGbfWindowOpenUrl(
        'https://waaatanuki.github.io/tarou-docs/begin/changelog',
        'https://game.granbluefantasy.jp/#raid/1',
        'web',
      ),
    ).toBeNull()
  })

  it('opens Tarou side panel GBF profile links in a companion window without navigating main gameView', () => {
    const dir = makeTempDir('tarou-sidepanel-open-')
    const onCompanionOpenRequested = vi.fn()
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      onCompanionOpenRequested,
    })
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const panel = new ToolPanelWindow({
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      initialVisible: true,
      getGameMuted: () => wm.getLayoutState().isMuted,
      getGameTabInfo: () => wm.getGameTabInfo(),
      navigateGame: (url) => wm.navigate(url),
      onCompanionOpenRequested,
      getExtensionCompatProfile: () => createTarouCompatProfile(),
      onUserHidden: () => wm.markUserHiddenToolPanel(),
      onPanelWidthCommitted: (width) => wm.setRightWidth(width, { fromPanelWindow: true }),
    })
    wm.setToolPanelDelegate(panel)

    const { mainWindow, gameView } = wm.createWindows()
    dockManager.setAnchorWindow(mainWindow)
    panel.show({ focus: false })
    const gameViewMock = gameView as unknown as {
      webContents: { loadUrlCalls: string[] }
    }
    const initialLoadCount = gameViewMock.webContents.loadUrlCalls.length

    wm.mountTarouSidePanel('chrome-extension://tarou-ext/src/views/sidePanel/main.html', {} as never)
    const sidePanelWc = wm.getTarouSidePanelWebContents() as unknown as {
      windowOpenHandler: ((details: { url: string }) => { action: string }) | null
    }
    expect(sidePanelWc?.windowOpenHandler).toBeTypeOf('function')

    const profileRes = sidePanelWc.windowOpenHandler!({
      url: 'https://game.granbluefantasy.jp/#profile/987654',
    })
    expect(profileRes).toEqual({ action: 'deny' })
    expect(onCompanionOpenRequested).toHaveBeenCalledTimes(1)
    expect(onCompanionOpenRequested).toHaveBeenCalledWith(
      'https://game.granbluefantasy.jp/#profile/987654',
    )
    expect(gameViewMock.webContents.loadUrlCalls.length).toBe(initialLoadCount)

    const docsRes = sidePanelWc.windowOpenHandler!({
      url: 'https://waaatanuki.github.io/tarou-docs/begin/changelog',
    })
    expect(docsRes.action).toBe('allow')

    const badRes = sidePanelWc.windowOpenHandler!({ url: 'javascript:alert(1)' })
    expect(badRes).toEqual({ action: 'deny' })

    panel.dispose()
    dockManager.dispose()
    wm.dispose()
  })

  it('defers the first game navigation until commit and queues navigate() calls', () => {
    const dir = makeTempDir('defer-nav-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    const { gameView } = wm.createWindows({ deferGameNavigation: true })
    const wc = (gameView as unknown as { webContents: { loadUrlCalls: string[] } }).webContents

    // Shell is up but the game must stay on a blank page until committed
    expect(wc.loadUrlCalls).toHaveLength(0)
    expect(wm.isGameNavigationCommitted()).toBe(false)
    expect(wm.getLayoutState().isStarting).toBe(true)

    // Early navigations (settings change, bookmark, etc.) are queued, not loaded
    wm.navigate('https://game.granbluefantasy.jp/#mypage')
    expect(wc.loadUrlCalls).toHaveLength(0)

    wm.commitGameNavigation()
    expect(wm.isGameNavigationCommitted()).toBe(true)
    expect(wm.getLayoutState().isStarting).toBe(false)
    expect(wc.loadUrlCalls).toEqual(['https://game.granbluefantasy.jp/#mypage'])

    // After commit, navigate() behaves normally again
    wm.navigate('https://game.granbluefantasy.jp/#quest/assist')
    expect(wc.loadUrlCalls).toEqual([
      'https://game.granbluefantasy.jp/#mypage',
      'https://game.granbluefantasy.jp/#quest/assist',
    ])

    wm.dispose()
  })

  it('navigates immediately when the caller does not defer', () => {
    const dir = makeTempDir('immediate-nav-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    const { gameView } = wm.createWindows()
    const wc = (gameView as unknown as { webContents: { loadUrlCalls: string[] } }).webContents

    expect(wm.isGameNavigationCommitted()).toBe(true)
    expect(wm.getLayoutState().isStarting).toBe(false)
    expect(wc.loadUrlCalls).toHaveLength(1)

    wm.dispose()
  })
})

describe('WindowManager storage recovery', () => {
  it('quarantines a corrupt layout.json and falls back to defaults', () => {
    const dir = makeTempDir()
    const layoutPath = path.join(dir, 'layout.json')
    const corrupt = '{"rightWidth": 440,'
    fs.writeFileSync(layoutPath, corrupt, 'utf8')

    const events: Array<{ event: string }> = []
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: Object.assign(
        (input: { event: string }) => {
          events.push(input)
        },
        { isEnabled: () => true },
      ),
    })

    expect(wm.getLayoutState().rightWidth).toBe(400)
    const quarantined = fs.readdirSync(dir).filter((name) => name.startsWith('layout.json.corrupt-'))
    expect(quarantined).toHaveLength(1)
    expect(fs.readFileSync(path.join(dir, quarantined[0]), 'utf8')).toBe(corrupt)
    expect(events.some((e) => e.event === 'layout-storage-corrupt')).toBe(true)
  })

  it('rewrites layout.json atomically without leaving temp files behind', () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.toggleRightCollapse()

    const names = fs.readdirSync(dir)
    expect(names).toContain('layout.json')
    expect(names.filter((name) => name.endsWith('.tmp'))).toEqual([])
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
      rightCollapsed: boolean
    }
    expect(saved.rightCollapsed).toBe(true)
  })
})

describe('WindowManager frozen storage', () => {
  const canChmod = process.platform !== 'win32' && (process.getuid?.() ?? 1) !== 0

  it.skipIf(!canChmod)('keeps an unquarantinable layout.json untouched', () => {
    const dir = makeTempDir()
    const layoutPath = path.join(dir, 'layout.json')
    const corrupt = '{"rightWidth": 440,'
    fs.writeFileSync(layoutPath, corrupt, 'utf8')
    fs.chmodSync(dir, 0o500)

    let wm: WindowManager
    try {
      wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    } finally {
      // The directory is writable again, so only the freeze can stop the overwrite.
      fs.chmodSync(dir, 0o700)
    }

    expect(wm.getLayoutState().rightWidth).toBe(400)
    wm.toggleRightCollapse()
    wm.setRightWidth(520)

    expect(fs.readFileSync(layoutPath, 'utf8')).toBe(corrupt)
    expect(fs.readdirSync(dir).filter((name) => name.includes('.corrupt-'))).toEqual([])
  })
})

describe('WindowManager width fit tolerance', () => {
  const GAME_METRICS = {
    hasGameColumn: true,
    hasMobageBar: false,
    leftOffsetPx: 0,
    gameWidthPx: 480,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.5,
  }

  it('skips setBounds when Windows lands within tolerance of the fitted width', () => {
    const dir = makeTempDir('fit-tolerance-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.createWindows()
    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    }

    // Collapse the right pane so the fitted width is the game column alone (480).
    wm.toggleRightCollapse()
    // Windows reported 484 for a requested 480 — the exact drift seen in the field logs.
    win.bounds = { x: 100, y: 100, width: 484, height: 900 }
    const callsBefore = win.setBoundsCalls.length

    wm.updateGameMetrics(GAME_METRICS)
    expect(win.setBoundsCalls.length).toBe(callsBefore)

    // A real deviation must still be corrected.
    win.bounds = { x: 100, y: 100, width: 520, height: 900 }
    const callsBeforeWide = win.setBoundsCalls.length
    wm.updateGameMetrics(GAME_METRICS)
    expect(win.setBoundsCalls.length).toBeGreaterThan(callsBeforeWide)
    expect(win.setBoundsCalls.at(-1)?.width).toBe(480)

    wm.dispose()
  })

  it('emits a window-fit diagnostic carrying the measured geometry', () => {
    const dir = makeTempDir('fit-diagnostics-')
    const events: Array<{ event: string; data?: Record<string, unknown> }> = []
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: Object.assign(
        (input: { event: string; data?: Record<string, unknown> }) => {
          events.push(input)
        },
        { isEnabled: () => true },
      ),
    })
    wm.createWindows()
    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
    }

    wm.toggleRightCollapse()
    win.bounds = { x: 100, y: 100, width: 520, height: 900 }
    wm.updateGameMetrics(GAME_METRICS)

    const fit = events.filter((e) => e.event === 'window-fit').at(-1)
    expect(fit).toBeDefined()
    expect(fit?.data).toMatchObject({
      allowShrink: true,
      currentContentWidth: 520,
      targetContentWidth: 480,
      currentOuterWidth: 520,
      targetOuterWidth: 480,
      frameExtraW: 0,
      scaleFactor: 1,
    })
    expect(fit?.data?.workArea).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(fit?.data?.outerBounds).toEqual({ x: 100, y: 100, width: 520, height: 900 })

    wm.dispose()
  })

  it('caps resize-driven layout syncs and reports the loop guard', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('fit-burst-')
    const events: Array<{ event: string }> = []
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: Object.assign(
        (input: { event: string }) => {
          events.push(input)
        },
        { isEnabled: () => true },
      ),
    })
    try {
      wm.createWindows()
      const win = wm.getMainWindow() as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
        emit: (event: string) => void
      }

      wm.toggleRightCollapse()
      // Sit exactly on the fitted width so each resize event only exercises the sync budget.
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      wm.updateGameMetrics(GAME_METRICS)
      // `setImmediate` does not run under the fake clock, so clear the programmatic-resize guard
      // that updateGameMetrics armed; otherwise every resize event would early-return.
      ;(wm as unknown as { boundsCtrl: { isProgrammaticResize: boolean } }).boundsCtrl.isProgrammaticResize = false
      const callsBefore = win.setBoundsCalls.length

      for (let i = 0; i < 8; i += 1) {
        // Every storm event has to carry a real size change: a resize with an unchanged size is
        // now ignored outright (move-only events), so it would never reach the sync budget.
        win.bounds = { x: 100, y: 100, width: i % 2 === 0 ? 481 : 480, height: 900 }
        win.emit('resize')
        vi.advanceTimersByTime(160)
      }

      expect(events.some((e) => e.event === 'window-fit-loop-guard')).toBe(true)
      expect(win.setBoundsCalls.length - callsBefore).toBeLessThanOrEqual(6)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })
})

describe('WindowManager auto-fit reposition guard', () => {
  const GAME_METRICS = {
    hasGameColumn: true,
    hasMobageBar: false,
    leftOffsetPx: 0,
    gameWidthPx: 480,
    hasSubmenu: true,
    submenuOpen: false,
    submenuWidthPx: 760,
    hasModalOverlay: false,
    zoom: 1.5,
  }
  // Work area is mocked at 1920x1080; game column 480 + submenu 760 => target content width 1240.

  interface TestWindow {
    bounds: { x: number; y: number; width: number; height: number }
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    emit: (event: string) => void
  }

  type RecordedEvent = { event: string; data?: Record<string, unknown> }

  function setup(events?: RecordedEvent[]): { wm: WindowManager; win: TestWindow } {
    const dir = makeTempDir('auto-fit-guard-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      ...(events
        ? {
            diagnosticsSink: Object.assign(
              (input: RecordedEvent) => {
                events.push(input)
              },
              { isEnabled: () => true },
            ),
          }
        : {}),
    })
    wm.createWindows()
    wm.updateGameMetrics(GAME_METRICS)
    wm.toggleGbfSubmenu()
    const win = wm.getMainWindow() as unknown as TestWindow
    // `setImmediate` never runs under the fake clock, so clear the guard the setup write armed.
    ;(wm as unknown as { boundsCtrl: { isProgrammaticResize: boolean } }).boundsCtrl.isProgrammaticResize = false
    win.setBoundsCalls.length = 0
    return { wm, win }
  }

  it('keeps a window parked past the right screen edge in place when the width must change', () => {
    vi.useFakeTimers()
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    try {
      // Right edge sits 260px outside the work area, as when the user parks the window off-screen.
      win.bounds = { x: 1700, y: 100, width: 480, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)

      expect(win.setBoundsCalls.at(-1)).toEqual({ x: 1700, y: 100, width: 1240, height: 900 })
      const fit = events.filter((e) => e.event === 'window-fit').at(-1)
      expect(fit?.data).toMatchObject({
        clampedX: false,
        overflowBefore: 260,
        boundsAfter: { x: 1700, y: 100, width: 1240, height: 900 },
      })
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('still pulls an on-screen window back so a grown panel stays visible', () => {
    vi.useFakeTimers()
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    try {
      // Right edge flush with the work area: the fit is allowed to clamp.
      win.bounds = { x: 1440, y: 100, width: 480, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)

      expect(win.setBoundsCalls.at(-1)).toEqual({ x: 680, y: 100, width: 1240, height: 900 })
      const fit = events.filter((e) => e.event === 'window-fit').at(-1)
      expect(fit?.data).toMatchObject({ clampedX: true, overflowBefore: 0 })
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('ignores resize events that only reflect a move', () => {
    vi.useFakeTimers()
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    try {
      // Sit exactly on the fitted width so any fit attempt would be a no-op anyway; what matters
      // is that the settle timer never runs, so the resize-sync budget is never consumed.
      win.bounds = { x: 100, y: 100, width: 1240, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)
      events.length = 0

      for (let i = 0; i < 8; i += 1) {
        win.emit('resize')
        vi.advanceTimersByTime(160)
      }

      expect(win.setBoundsCalls.length).toBe(0)
      expect(events.some((e) => e.event === 'window-resize-ignored')).toBe(true)
      expect(events.some((e) => e.event === 'window-fit-loop-guard')).toBe(false)
      expect(events.some((e) => e.event === 'window-fit')).toBe(false)

      // A genuine size change still fits the window. Kept below 480 + MIN_RIGHT_WIDTH so the
      // right-pane derivation cannot re-target the layout to whatever width the window has.
      win.bounds = { x: 100, y: 100, width: 700, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls.at(-1)?.width).toBe(1240)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('does not fit a window right after it is restored from maximize', () => {
    vi.useFakeTimers()
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    try {
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      win.emit('unmaximize')
      // The restore itself must not rewrite the geometry the user just chose.
      expect(win.setBoundsCalls.length).toBe(0)

      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls.length).toBe(0)
      expect(events.some((e) => e.event === 'window-auto-fit-suppressed')).toBe(true)

      // The suppression lifts once the restore storm has passed.
      vi.advanceTimersByTime(900)
      win.bounds = { x: 100, y: 100, width: 520, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls.at(-1)).toEqual({ x: 100, y: 100, width: 1240, height: 900 })
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('grows a restored window once the suppression lifts, without waiting for another resize', () => {
    vi.useFakeTimers()
    const { wm, win } = setup()
    try {
      // Restored well short of the layout target, as when the side panel was opened (or the zoom
      // changed) while the window was maximised. Nothing emits a resize after the restore storm,
      // so without the scheduled pass the window would stay 760px too narrow for good.
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      win.emit('unmaximize')
      expect(win.setBoundsCalls.length).toBe(0)

      vi.advanceTimersByTime(800)
      expect(win.setBoundsCalls.at(-1)).toEqual({ x: 100, y: 100, width: 1240, height: 900 })
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('waits for the window to stop moving before growing it', () => {
    vi.useFakeTimers()
    const { wm, win } = setup()
    try {
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      win.emit('unmaximize')

      // A restore from maximize can start a title-bar drag that outlasts the suppression window.
      // The fit must not write bounds underneath the cursor, so it keeps postponing while the
      // window is still moving.
      for (let i = 0; i < 5; i += 1) {
        win.emit('move')
        vi.advanceTimersByTime(200)
      }
      expect(win.setBoundsCalls.length).toBe(0)

      // Once the drag stops, one quiet interval later the grow-only pass runs.
      vi.advanceTimersByTime(600)
      expect(win.setBoundsCalls.at(-1)).toEqual({ x: 100, y: 100, width: 1240, height: 900 })
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('never shrinks a restored window that is already wider than the layout target', () => {
    vi.useFakeTimers()
    const { wm, win } = setup()
    try {
      // A Windows Snap width, wider than the 1240px target. The post-restore pass is grow-only so
      // the width the user just chose survives.
      win.bounds = { x: 0, y: 100, width: 1600, height: 900 }
      win.emit('unmaximize')
      vi.advanceTimersByTime(800)
      expect(win.setBoundsCalls.length).toBe(0)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('records a jump-sized move so an external relocation can be told apart from a fit', () => {
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    try {
      events.length = 0
      win.bounds = { x: 232, y: 385, width: 480, height: 640 }
      win.emit('move')
      win.bounds = { x: 427, y: 385, width: 480, height: 640 }
      win.emit('move')

      const move = events.filter((e) => e.event === 'window-move').at(-1)
      expect(move?.data).toMatchObject({ dx: 195, dy: 0, jump: true })
      expect(events.some((e) => e.event === 'window-fit')).toBe(false)
    } finally {
      wm.dispose()
    }
  })

  it('preserves contentHeight across repeated fits under Windows fractional DPI inflation', () => {
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    const extWin = win as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      contentExtraH: number
      onSetBounds:
        | ((next: { x: number; y: number; width: number; height: number }) => {
            x: number
            y: number
            width: number
            height: number
          })
        | null
      getContentSize: () => [number, number]
    }
    const originalPlatform = process.platform
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      // Simulate Win32 hidden-titlebar 1.75x DPI: outerHeight = contentHeight + 1, and each
      // setBounds adds +1 DIP unless compensated.
      extWin.contentExtraH = 1
      extWin.bounds = { x: 100, y: 100, width: 1240, height: 865 }
      extWin.onSetBounds = (req) => ({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height + 1,
      })

      events.length = 0
      for (let i = 0; i < 6; i += 1) {
        wm.toggleGbfSubmenu()
      }

      expect(extWin.getContentSize()[1]).toBe(864)
      const fit = events.filter((e) => e.event === 'window-fit').at(-1)
      expect(fit?.data).toMatchObject({
        heightDelta: 0,
        boundsAfter: { x: 100, y: 100, width: 1240, height: 865 },
        contentSizeAfter: { width: 1240, height: 864 },
      })
      expect(fit?.data?.requestedBounds).not.toEqual(fit?.data?.boundsAfter)
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      extWin.onSetBounds = null
      wm.dispose()
    }
  })

  it('compensates in one shot when setBounds unexpectedly inflates contentHeight by +1', () => {
    const events: RecordedEvent[] = []
    const { wm, win } = setup(events)
    const extWin = win as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      contentExtraH: number
      onSetBounds:
        | ((next: { x: number; y: number; width: number; height: number }) => {
            x: number
            y: number
            width: number
            height: number
          })
        | null
      getContentSize: () => [number, number]
    }
    try {
      extWin.contentExtraH = 0
      extWin.bounds = { x: 100, y: 100, width: 1240, height: 864 }
      extWin.onSetBounds = (req) => ({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height + 1,
      })

      wm.toggleGbfSubmenu()
      expect(extWin.getContentSize()[1]).toBe(864)
      const fit = events.filter((e) => e.event === 'window-fit').at(-1)
      expect(fit?.data).toMatchObject({
        heightDelta: 0,
        contentSizeAfter: { width: 480, height: 864 },
      })
    } finally {
      extWin.onSetBounds = null
      wm.dispose()
    }
  })

  it('suppresses async programmatic resize echoes cleanly', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('echo-guard-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    try {
      const win = wm.createWindows().mainWindow as unknown as TestWindow
      wm.updateGameMetrics({ ...GAME_METRICS, submenuWidthPx: 373 })
      win.setBoundsCalls.length = 0
      // Start at 800 so toggleGbfSubmenu() issues a programmatic setBounds to 853.
      win.bounds = { x: 100, y: 100, width: 800, height: 900 }
      wm.toggleGbfSubmenu()
      expect(
        (wm as unknown as { boundsCtrl: { isProgrammaticResize: boolean } }).boundsCtrl
          .isProgrammaticResize,
      ).toBe(false)
      expect(win.setBoundsCalls.length).toBe(1)

      // Simulated Windows fractional-DPI echo arriving 16ms later (854px instead of 853px).
      vi.advanceTimersByTime(16)
      win.bounds = { x: 100, y: 100, width: 854, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(200)

      expect(wm.getLayoutState().gbfSubmenuVisible).toBe(true)
      expect(win.setBoundsCalls.length).toBe(1)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('persists layout even when resize-sync budget trips and latches non-convergent fits', () => {
    vi.useFakeTimers()
    const events: RecordedEvent[] = []
    const dir = makeTempDir('non-convergent-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: Object.assign(
        (input: RecordedEvent) => {
          events.push(input)
        },
        { isEnabled: () => true },
      ),
    })
    const win = wm.createWindows().mainWindow as unknown as TestWindow & {
      onSetBounds:
        | ((next: { x: number; y: number; width: number; height: number }) => {
            x: number
            y: number
            width: number
            height: number
          })
        | null
    }
    try {
      wm.updateGameMetrics({ ...GAME_METRICS, submenuWidthPx: 500 })
      wm.toggleGbfSubmenu()
      win.setBoundsCalls.length = 0

      // Force OS to keep landing on 700 whenever 980 is requested (non-convergent).
      win.onSetBounds = (req) => ({ x: req.x, y: req.y, width: 700, height: req.height })
      win.bounds = { x: 100, y: 100, width: 700, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls.length).toBe(1)

      // A follow-up resize that still reads 702 (within tolerance of observed 700) must latch
      // immediately without issuing another setBounds.
      vi.advanceTimersByTime(100)
      win.bounds = { x: 100, y: 100, width: 702, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls.length).toBe(1)
      expect(
        events.some(
          (e) =>
            e.event === 'window-fit-loop-guard' &&
            e.data?.reason === 'non-convergent',
        ),
      ).toBe(true)

      // Even when the burst budget is exhausted, user rightWidth changes still persist to disk cleanly.
      win.onSetBounds = null
      wm.setRightWidth(420)
      for (let i = 0; i < 8; i += 1) {
        win.bounds = { x: 100, y: 100, width: 920 + (i % 2 === 0 ? 10 : 20), height: 900 }
        win.emit('resize')
        vi.advanceTimersByTime(160)
      }
      const saved = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
        rightWidth: number
      }
      expect(saved.rightWidth).toBe(420)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('defers settle and post-restore fits during native size/move and bounds post-restore wait', () => {
    vi.useFakeTimers()
    const { wm, win } = setup()
    const extWin = win as unknown as TestWindow & {
      maximized: boolean
      triggerWindowMessage: (msg: number) => void
    }
    try {
      // 1. Native size/move loop (WM_ENTERSIZEMOVE 0x0231 .. WM_EXITSIZEMOVE 0x0232) holds back settle.
      if (process.platform === 'win32') {
        extWin.triggerWindowMessage(0x0231)
        win.bounds = { x: 100, y: 100, width: 700, height: 900 }
        win.emit('resize')
        vi.advanceTimersByTime(300)
        expect(win.setBoundsCalls.length).toBe(0)

        extWin.triggerWindowMessage(0x0232)
        vi.advanceTimersByTime(160)
        expect(win.setBoundsCalls.at(-1)?.width).toBe(1240)
        win.setBoundsCalls.length = 0
      }

      // 2. Re-maximizing cancels a pending post-restore grow fit.
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      win.emit('unmaximize')
      extWin.maximized = true
      win.emit('maximize')
      vi.advanceTimersByTime(2000)
      expect(win.setBoundsCalls.length).toBe(0)
      extWin.maximized = false

      // 3. Continuous move events past POST_RESTORE_FIT_MAX_WAIT_MS (10s) terminate cleanly.
      win.bounds = { x: 100, y: 100, width: 480, height: 900 }
      win.emit('unmaximize')
      for (let i = 0; i < 60; i += 1) {
        win.emit('move')
        vi.advanceTimersByTime(200)
      }
      expect(win.setBoundsCalls.length).toBe(0)
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls.length).toBe(0)
    } finally {
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('applies height-drift compensation and right-edge overflow guard to companion windows', () => {
    const dir = makeTempDir('companion-fit-guard-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
    })

    try {
      companionMgr.open({ mobageBarVisible: true })
      const winRecord = createdCompanionWindows.at(-1)!
      const gameView = createdWebContentsViews.at(-1)!

      // Park companion window past the right edge (overflowBefore = 260 > 8) and inflate height by +1.
      winRecord.win.bounds = { x: 1700, y: 100, width: 480, height: 780 }
      winRecord.win.onSetBounds = (req) => ({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height + 1,
      })

      companionMgr.handleGameMetrics(gameView.webContents as unknown as Electron.WebContents, {
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      // Width updated to 544 (64 + 480), x kept at 1700 (not relocated), height kept at 780.
      expect(winRecord.win.bounds).toEqual({ x: 1700, y: 100, width: 544, height: 780 })
      expect(winRecord.setBoundsCalls.length).toBe(2)
    } finally {
      companionMgr.closeAll()
    }
  })
})

describe('WindowManager minimize/restore transition', () => {
  it('restores the pre-minimize geometry instead of adopting the inflated restore size', () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.createWindows()

    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      minimized: boolean
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      emit: (event: string) => void
    }
    win.bounds = { x: 120, y: 80, width: 1184, height: 992 }
    const rightWidthBefore = wm.getLayoutState().rightWidth

    win.minimized = true
    win.emit('minimize')

    // Chromium reports a transient, inflated size on the way back from the taskbar.
    win.minimized = false
    win.bounds = { x: 120, y: 80, width: 1916, height: 1200 }
    win.emit('resize')

    expect(win.setBoundsCalls).toContainEqual({ x: 120, y: 80, width: 1184, height: 992 })
    expect(win.bounds).toEqual({ x: 120, y: 80, width: 1184, height: 992 })
    expect(wm.getLayoutState().rightWidth).toBe(rightWidthBefore)
  })

  it('ignores resize events that arrive while the window is still minimized', () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.createWindows()

    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      minimized: boolean
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      emit: (event: string) => void
    }
    win.bounds = { x: 120, y: 80, width: 1184, height: 992 }

    win.minimized = true
    win.emit('minimize')
    const callsAfterMinimize = win.setBoundsCalls.length

    win.bounds = { x: 0, y: 0, width: 0, height: 0 }
    win.emit('resize')

    expect(win.setBoundsCalls.length).toBe(callsAfterMinimize)
  })

  it('skips layout setBounds when game metrics arrive while minimized or during restore transition', async () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
    })

    try {
      wm.createWindows()
      const win = wm.getMainWindow() as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        minimized: boolean
        maximized: boolean
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
        emit: (event: string) => void
      }

      await wm.applyLayoutPreferences({
        rightCollapsed: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
      })
      win.bounds = { x: 120, y: 80, width: 480, height: 900 }
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      // 1. Minimized main window: incoming metrics with a wider column must not call setBounds
      // against minimized OS coordinates (e.g. -32000 / 0x0).
      win.minimized = true
      win.emit('minimize')
      const callsWhileMinimized = win.setBoundsCalls.length
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 640,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.setBoundsCalls.length).toBe(callsWhileMinimized)

      // 2. Restore transition: metrics arriving right after restore (e.g. from visibilitychange)
      // must not overwrite pre-minimize geometry while the 800ms guard is active.
      win.minimized = false
      win.bounds = { x: 120, y: 80, width: 480, height: 900 }
      win.emit('restore')
      const callsAfterRestore = win.setBoundsCalls.length
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 640,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.setBoundsCalls.length).toBe(callsAfterRestore)
      expect(win.bounds.width).toBe(480)

      // 3. Once the restore transition expires, normal layout fitting resumes.
      vi.advanceTimersByTime(900)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 640,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.bounds.width).toBe(640)

      // 4. Minimized without pre-minimize normal bounds (e.g. minimized from maximized):
      // resize events arriving while minimized must not overwrite inline rightWidth or call setBounds.
      wm.setToolPanelAttachmentMode('inline')
      await wm.applyLayoutPreferences({ rightCollapsed: false, rightWidth: 400 })
      expect(wm.getLayoutState().rightWidth).toBe(400)
      win.maximized = true
      win.emit('minimize')
      win.maximized = false
      win.minimized = true
      const callsAfterMaxMinimize = win.setBoundsCalls.length
      win.bounds = { x: 0, y: 0, width: 1400, height: 900 }
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(wm.getLayoutState().rightWidth).toBe(400)
      expect(win.setBoundsCalls.length).toBe(callsAfterMaxMinimize)

      // 5. Companion window minimized: incoming game metrics must not call setBounds.
      companionMgr.open({ mobageBarVisible: true })
      const compRecord = createdCompanionWindows.at(-1)!
      const compGameView = createdWebContentsViews.at(-1)!
      compRecord.win.minimized = true
      compRecord.win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      const compCallsBefore = compRecord.setBoundsCalls.length
      companionMgr.handleGameMetrics(compGameView.webContents as unknown as Electron.WebContents, {
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(compRecord.setBoundsCalls.length).toBe(compCallsBefore)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('preserves Windows Snap Layout bounds across minimize/restore when getNormalBounds holds pre-snap floating bounds', async () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const arrangedMock = vi.mocked(queryWinWindowArranged)
    let isNativeArranged: boolean | null = false
    arrangedMock.mockImplementation(() => isNativeArranged)
    const dir = makeTempDir('snap-minimize-restore-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      wm.createWindows()
      const win = wm.getMainWindow() as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        minimized: boolean
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
        getNormalBounds?: () => { x: number; y: number; width: number; height: number }
        triggerWindowMessage: (message: number) => void
        emit: (event: string) => void
      }

      // 1. Start as a floating window auto-fitted to the 480px game column (no black bars).
      await wm.applyLayoutPreferences({
        rightCollapsed: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
      })
      const preSnapNormalBounds = { x: 200, y: 100, width: 480, height: 900 }
      let normalBounds = { ...preSnapNormalBounds }
      win.getNormalBounds = () => ({ ...normalBounds })
      win.bounds = { ...preSnapNormalBounds }
      win.emit('move')
      win.emit('resize')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      vi.advanceTimersByTime(300)

      // 2. Snap into a wider Windows 11 Snap Layout slot (leaving black bars on both sides).
      //    Win32 WINDOWPLACEMENT.rcNormalPosition (getNormalBounds) still holds preSnapNormalBounds.
      const snappedSlotBounds = { x: 547, y: 0, width: 839, height: 1032 }
      isNativeArranged = true
      win.bounds = { ...snappedSlotBounds }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(300)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedSlotBounds)

      // 3. Minimize: Win32 IsIconic=TRUE forces IsWindowArranged=FALSE and moves window rect to -32000.
      win.minimized = true
      isNativeArranged = false
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      win.emit('minimize')
      win.emit('resize')
      expect(win.setBoundsCalls).toHaveLength(0)

      // 4. Restore from taskbar: Windows restores the snapped slot and IsWindowArranged=TRUE.
      //    Must NOT write preSnapNormalBounds back via setBounds.
      win.minimized = false
      isNativeArranged = true
      win.bounds = { ...snappedSlotBounds }
      win.emit('restore')
      win.emit('resize')
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedSlotBounds)

      // Incoming game metrics during and after the restore transition must keep the snap slot.
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      vi.advanceTimersByTime(1000)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedSlotBounds)

      // 5. A second consecutive minimize -> restore where `resize` arrives before `restore`
      //    (no intermediate move/resize while visible) still preserves the snapped layout.
      win.minimized = true
      isNativeArranged = false
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      win.emit('minimize')
      win.minimized = false
      isNativeArranged = true
      win.bounds = { ...snappedSlotBounds }
      win.emit('resize')
      win.emit('restore')
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedSlotBounds)

      // 6. Once genuinely un-snapped into a floating window, minimize -> inflated restore still pins back.
      isNativeArranged = false
      const floatingBounds = { x: 200, y: 100, width: 480, height: 900 }
      normalBounds = { ...floatingBounds }
      win.bounds = { ...floatingBounds }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(300)
      win.setBoundsCalls.length = 0

      win.minimized = true
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      win.emit('minimize')

      win.minimized = false
      win.bounds = { x: 200, y: 100, width: 1916, height: 1200 }
      win.emit('restore')
      win.emit('resize')
      expect(win.setBoundsCalls).toContainEqual(floatingBounds)
      expect(win.bounds).toEqual(floatingBounds)

      // 7. Native Win32 drag frames skip per-frame IsWindowArranged queries and refresh once on WM_EXITSIZEMOVE.
      vi.advanceTimersByTime(1000)
      arrangedMock.mockClear()
      win.triggerWindowMessage(0x0231)
      for (let i = 1; i <= 5; i += 1) {
        win.bounds = { x: 200 + i * 10, y: 100, width: 480, height: 900 }
        win.emit('move')
      }
      expect(arrangedMock).not.toHaveBeenCalled()
      isNativeArranged = true
      win.bounds = { ...snappedSlotBounds }
      win.triggerWindowMessage(0x0232)
      expect(arrangedMock).toHaveBeenCalledTimes(1)
    } finally {
      arrangedMock.mockImplementation(() => null)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('preserves snapped bounds across minimize/restore on restore-time arranged check and geometric fallback', async () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const arrangedMock = vi.mocked(queryWinWindowArranged)
    const dir = makeTempDir('snap-restore-fallback-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      wm.createWindows()
      const win = wm.getMainWindow() as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        minimized: boolean
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
        getNormalBounds?: () => { x: number; y: number; width: number; height: number }
        triggerWindowMessage: (message: number) => void
        emit: (event: string) => void
      }

      await wm.applyLayoutPreferences({
        rightCollapsed: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
      })
      const preSnapNormalBounds = { x: 200, y: 100, width: 480, height: 900 }
      win.getNormalBounds = () => ({ ...preSnapNormalBounds })

      // 1. Restore-time native arranged guard: even if no pre-minimize move/resize observed
      //    arranged=true, restoring with IsWindowArranged=true must not call setBounds.
      let isNativeArranged: boolean | null = false
      arrangedMock.mockImplementation(() => isNativeArranged)
      win.bounds = { ...preSnapNormalBounds }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(300)
      win.setBoundsCalls.length = 0

      win.minimized = true
      win.emit('minimize')

      const snappedHalfBounds = { x: 0, y: 0, width: 960, height: 1080 }
      win.minimized = false
      isNativeArranged = true
      win.bounds = { ...snappedHalfBounds }
      win.emit('restore')
      win.emit('resize')
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedHalfBounds)

      // The restore-time arranged guard must have refreshed the snapshot so a subsequent
      // minimize -> restore (even if IsWindowArranged lags on the first restore frame) does not
      // fall back to stale pre-snap bounds.
      win.minimized = true
      isNativeArranged = false
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      win.emit('minimize')
      win.minimized = false
      win.bounds = { ...snappedHalfBounds }
      win.emit('restore')
      win.emit('resize')
      isNativeArranged = true
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedHalfBounds)

      // 2. Pre-1903 Win10 / missing native addon fallback (queryWinWindowArranged === null):
      //    pre-minimize snapped bounds differ from getNormalBounds(), so restore must keep them.
      isNativeArranged = null
      win.bounds = { ...snappedHalfBounds }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(300)
      win.setBoundsCalls.length = 0

      win.minimized = true
      win.bounds = { x: -32000, y: -32000, width: 160, height: 28 }
      win.emit('minimize')

      win.minimized = false
      win.bounds = { ...snappedHalfBounds }
      win.emit('restore')
      win.emit('resize')
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual(snappedHalfBounds)
    } finally {
      arrangedMock.mockImplementation(() => null)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('still shrinks back when expanding a floating panel clamps onto a snap column edge', async () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.createWindows()

    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
    }

    // Start with a 480px game column + closed submenu at full workArea height (1080 on mocked 1920x1080)
    await wm.applyLayoutPreferences({
      rightCollapsed: true,
      rightWidth: 480,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
    })
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 480,
      hasModalOverlay: false,
      zoom: 1,
    })

    // Park near the right edge so expanding submenu by +480px clamps x to 1920 - 960 = 960 (1/2 column)
    win.bounds = { x: 1000, y: 0, width: 480, height: 1080 }

    wm.toggleGbfSubmenu()
    expect(win.bounds.x).toBe(960)
    expect(win.bounds.width).toBe(960)

    // Collapsing submenu again must recognize the bounds came from our own fit, not OS Snap
    wm.toggleGbfSubmenu()
    expect(win.bounds.width).toBe(480)
  })
})

describe('WindowManager overlay focus policy', () => {
  function createFocusedWindow() {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    wm.createWindows()
    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      focused: boolean
    }
    win.bounds = { x: 0, y: 0, width: 1600, height: 1000 }
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 1200,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    })
    return { wm, win }
  }

  it('keeps overlays visible while the window is unfocused', () => {
    const { wm, win } = createFocusedWindow()
    win.focused = true
    expect(wm.shouldShowGameOverlay()).toBe(true)

    win.focused = false
    expect(wm.shouldShowGameOverlay()).toBe(true)
    expect(wm.shouldShowFloatingBallOverlay()).toBe(true)
  })

  it('hides overlays while unfocused once the option is turned off', () => {
    const { wm, win } = createFocusedWindow()
    win.focused = false
    wm.setOverlayPersistentWhenUnfocused(false)

    expect(wm.shouldShowGameOverlay()).toBe(false)
    expect(wm.shouldShowFloatingBallOverlay()).toBe(false)
  })
})

describe('WindowManager stable game width anti-reload guard', () => {
  it('never expands gameView.width to contentWidth across 1.818x zoom transitions and keeps mainWindow immune to panel toggles', async () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { gameView } = wm.createWindows()
    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    }
    const setBoundsSpy = vi.spyOn(
      gameView as unknown as { setBounds: (b: { width: number }) => void },
      'setBounds',
    )

    await wm.applyLayoutPreferences({
      rightCollapsed: false,
      rightWidth: 739,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
    })
    win.bounds = { x: 119, y: 56, width: 1280, height: 702 }
    win.setBoundsCalls.length = 0
    setBoundsSpy.mockClear()

    // 0. Toggling or resizing the detached tool panel must never resize mainWindow or gameView
    wm.toggleRightCollapse()
    wm.setRightWidth(520)
    wm.toggleRightCollapse()
    expect(win.setBoundsCalls).toHaveLength(0)

    // 1. Initial load before GBF zoom applies (320px game column only)
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 320,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    })
    expect(win.bounds.width).toBe(320)

    // 2. GBF zoom 1.81818x applies (582px)
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 582,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1.81818,
    })
    expect(win.bounds.width).toBe(582)

    // 3. Mobage bar + submenu attach at 1.81818x -> latches stable width to 910
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 582,
      leftOffsetPx: 64,
      hasMobageBar: true,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 116,
      hasModalOverlay: false,
      zoom: 1.81818,
    })

    // 4. Transient zoom=1 metrics on subsequent navigation must not shrink width back down
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 320,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    })

    const recordedWidths = setBoundsSpy.mock.calls.map(([b]) => b.width)
    expect(recordedWidths[0]).toBe(1280)
    expect(recordedWidths[recordedWidths.length - 1]).toBe(1344)
    for (let i = 1; i < recordedWidths.length; i += 1) {
      expect(recordedWidths[i]).toBeGreaterThanOrEqual(recordedWidths[i - 1])
    }
  })

  it('migrates legacy non-maximized layout.json once by subtracting rightWidth from mainWindow width', () => {
    const dir = makeTempDir('legacy-layout-migrate-')
    fs.writeFileSync(
      path.join(dir, 'layout.json'),
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: false,
        windowBounds: { x: 80, y: 60, width: 1000, height: 820, isMaximized: false },
      }),
    )
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow } = wm.createWindows()
    expect(mainWindow.getBounds().width).toBe(600)

    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
      detachedPanelMigrated?: boolean
      windowBounds?: { width: number }
      rightWidth: number
    }
    expect(saved.detachedPanelMigrated).toBe(true)
    expect(saved.rightWidth).toBe(400)
    expect(saved.windowBounds?.width).toBe(600)
    wm.dispose()
  })

  it('supports resizing rightWidth via setDragging + setRightWidth while maximized without reloading gameView', async () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { gameView } = wm.createWindows()
    const win = wm.getMainWindow() as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
      maximized: boolean
      setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    }
    const gv = gameView as unknown as {
      visible: boolean
      bounds: { width: number }
    }

    await wm.applyLayoutPreferences({
      rightCollapsed: false,
      rightWidth: 292,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
    })
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 64,
      hasMobageBar: true,
      hasSubmenu: true,
      submenuOpen: false,
      submenuWidthPx: 96,
      hasModalOverlay: false,
      zoom: 1.5,
    })

    win.maximized = true
    win.bounds = { x: 0, y: 0, width: 1707, height: 930 }
    win.setBoundsCalls.length = 0
    const initialGameWidth = gv.bounds.width

    wm.setRightWidth(292, { dragging: true })
    expect(wm.getLayoutState().isDragging).toBe(true)
    expect(gv.visible).toBe(false)

    wm.setRightWidth(520, { dragging: false })
    expect(wm.getLayoutState().rightWidth).toBe(520)
    expect(wm.getLayoutState().isDragging).toBe(false)
    expect(gv.visible).toBe(true)
    expect(win.setBoundsCalls).toHaveLength(0)
    expect(gv.bounds.width).toBe(initialGameWidth)
  })

  it('tracks scrollXAnomaly and immersive mode without changing horizontal gameView width', () => {
    const dir = makeTempDir('phase4-ux-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow, gameView } = wm.createWindows()
    const win = mainWindow as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
    }
    win.bounds = { x: 0, y: 0, width: 640, height: 820 }

    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
      scrollX: 48,
    })
    expect(wm.getLayoutState().scrollXAnomaly).toBe(true)

    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
      scrollX: 0,
    })
    expect(wm.getLayoutState().scrollXAnomaly).toBe(false)

    const gv = gameView as unknown as { bounds: { width: number } }
    const widthBefore = gv.bounds.width
    wm.toggleImmersiveMode()
    expect(wm.getLayoutState().immersiveMode).toBe(true)
    expect(wm.getGameClipScreenBounds()?.y).toBe(0)
    expect(gv.bounds.width).toBe(widthBefore)

    wm.setImmersiveToolbarRevealed(true)
    expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)
    expect(wm.getGameClipScreenBounds()?.y).toBe(34)
    expect(gv.bounds.width).toBe(widthBefore)

    wm.dispose()
  })

  it('supports switching between detached and inline toolPanelAttachment with sidePanel & zero gameWidth drift', () => {
    const dir = makeTempDir('inline-mode-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow, gameView } = wm.createWindows()
    const win = mainWindow as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
    }
    win.bounds = { x: 100, y: 80, width: 480, height: 820 }

    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    })

    const delegate = {
      getWindow: vi.fn(() => null),
      getWebContents: vi.fn(() => null),
      getTarouSidePanelWebContents: vi.fn(() => null),
      getSidePanelInfo: vi.fn(() => ({ mounted: false, url: null })),
      show: vi.fn(),
      hide: vi.fn(),
      setPanelWidth: vi.fn(),
      setActiveTabState: vi.fn(),
      mountTarouSidePanel: vi.fn(),
      unmountTarouSidePanel: vi.fn(),
      setTarouSoundEnabled: vi.fn(),
      syncGameMuted: vi.fn(),
      playAudioInSidePanel: vi.fn(),
      setKeepRunningInBackground: vi.fn(),
      syncAlwaysOnTop: vi.fn(),
      setTheme: vi.fn(),
      setLanguage: vi.fn(),
      setProfile: vi.fn(),
      setGameEntry: vi.fn(),
    }
    wm.setToolPanelDelegate(delegate)
    wm.mountTarouSidePanel('chrome-extension://tarou/sidepanel.html', {} as never)

    const gv = gameView as unknown as { bounds: { width: number } }
    const gameWidthBefore = gv.bounds.width
    const viewsBefore = createdWebContentsViews.length

    // Switch to inline mode -> hides detached delegate, widens mainWindow, mounts inline views
    wm.setToolPanelAttachmentMode('inline')
    expect(wm.isInlineToolPanel()).toBe(true)
    expect(delegate.hide).toHaveBeenCalled()
    expect(delegate.unmountTarouSidePanel).toHaveBeenCalled()
    expect(win.bounds.width).toBe(480 + 400)
    expect(gv.bounds.width).toBe(gameWidthBefore)
    const expectedAddedViews = process.platform === 'darwin' ? 1 : 2
    expect(createdWebContentsViews.length).toBe(viewsBefore + expectedAddedViews)
    expect(wm.getSidePanelInfo()).toEqual({
      mounted: true,
      url: 'chrome-extension://tarou/sidepanel.html',
    })
    if (process.platform === 'darwin') {
      expect(wm.getInlineToolPanelWebContents()).toBeNull()
    } else {
      const inlineToolView = createdWebContentsViews[createdWebContentsViews.length - 2]
      expect(wm.getInlineToolPanelWebContents()).toBe(inlineToolView.webContents)
      expect(inlineToolView.visible).toBe(true)
      expect(inlineToolView.bounds).toEqual({
        x: 480,
        y: 34,
        width: 400,
        height: 820 - 34,
      })
    }
    const inlineSideView = createdWebContentsViews[createdWebContentsViews.length - 1]
    expect(inlineSideView.visible).toBe(true)
    expect(inlineSideView.bounds).toEqual({
      x: 484,
      y: 78,
      width: 396,
      height: 820 - 78,
    })

    // Collapsing inline pane shrinks mainWindow back without changing gameView width
    wm.toggleRightCollapse()
    expect(wm.getLayoutState().rightCollapsed).toBe(true)
    expect(win.bounds.width).toBe(480)
    expect(gv.bounds.width).toBe(gameWidthBefore)
    expect(inlineSideView.visible).toBe(false)
    if (process.platform !== 'darwin') {
      const inlineToolView = createdWebContentsViews[createdWebContentsViews.length - 2]
      expect(inlineToolView.visible).toBe(false)
    }

    // Expanding inline pane restores width & Tarou side panel
    wm.toggleRightCollapse()
    expect(wm.getLayoutState().rightCollapsed).toBe(false)
    expect(win.bounds.width).toBe(480 + 400)
    expect(inlineSideView.visible).toBe(true)
    if (process.platform !== 'darwin') {
      const inlineToolView = createdWebContentsViews[createdWebContentsViews.length - 2]
      expect(inlineToolView.visible).toBe(true)
    }

    // Switching back to detached unmounts inline view(s), shrinks mainWindow, and shows detached delegate
    wm.setToolPanelAttachmentMode('detached')
    expect(wm.isInlineToolPanel()).toBe(false)
    expect(wm.getInlineToolPanelWebContents()).toBeNull()
    expect(win.bounds.width).toBe(480)
    expect(gv.bounds.width).toBe(gameWidthBefore)
    expect(delegate.mountTarouSidePanel).toHaveBeenCalledWith(
      'chrome-extension://tarou/sidepanel.html',
      expect.anything(),
    )
    expect(delegate.show).toHaveBeenCalledWith({ focus: true })

    wm.dispose()
  })

  it('hosts win32 inline tool panel in dedicated sibling WebContentsView during immersive collapse & drag preview while leaving darwin untouched', () => {
    const originalPlatform = process.platform
    try {
      // 1. Windows: immersive collapsed inline panel uses sibling WebContentsView above gameView
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      const winDir = makeTempDir('inline-win32-immersive-')
      const winWm = new WindowManager({
        profileDataDir: winDir,
        preloadDir: winDir,
        rendererDir: winDir,
      })
      const { mainWindow: winMain, gameView: winGame } = winWm.createWindows()
      const winBoundsObj = winMain as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
      }
      winBoundsObj.bounds = { x: 100, y: 80, width: 480, height: 820 }
      winWm.updateGameMetrics({
        hasGameColumn: true,
        gameWidthPx: 480,
        leftOffsetPx: 0,
        hasMobageBar: false,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      const viewsBeforeWin = createdWebContentsViews.length
      winWm.setToolPanelAttachmentMode('inline')
      winWm.mountTarouSidePanel('chrome-extension://tarou/sidepanel.html', {} as never)
      expect(createdWebContentsViews.length).toBe(viewsBeforeWin + 2)
      const inlineToolView = createdWebContentsViews[createdWebContentsViews.length - 2]
      const inlineSideView = createdWebContentsViews[createdWebContentsViews.length - 1]
      expect(winWm.getInlineToolPanelWebContents()).toBe(inlineToolView.webContents)
      expect(winWm.ownsWebContents(inlineToolView.webContents as unknown as Electron.WebContents)).toBe(true)

      // Enter immersive mode (topBarHeight becomes 0 while width <= 1280)
      winWm.toggleImmersiveMode()
      const gameWidthBefore = (winGame as unknown as { bounds: { width: number } }).bounds.width
      expect(inlineToolView.visible).toBe(true)
      expect(inlineToolView.bounds).toEqual({
        x: 480,
        y: 0,
        width: 400,
        height: 820,
      })
      expect(winWm.getInlineToolPanelBounds()).toEqual({
        x: 480,
        y: 0,
        width: 400,
        height: 820,
      })
      expect(inlineSideView.bounds).toEqual({
        x: 484,
        y: 44,
        width: 396,
        height: 820 - 44,
      })

      // Splitter drag preview supports BOTH widening (400 -> 460) and shrinking (460 -> 340) on exact-fit 880px window without altering gameView width
      const gameBoundsBeforeDrag = { ...(winGame as unknown as { bounds: Rectangle }).bounds }
      winWm.setRightWidth(460, { dragging: true })
      expect(winWm.getLayoutState().isDragging).toBe(true)
      expect(inlineToolView.visible).toBe(true)
      expect(inlineToolView.bounds).toEqual({
        x: 420,
        y: 0,
        width: 460,
        height: 820,
      })
      winWm.setRightWidth(340, { dragging: true })
      expect(inlineToolView.bounds).toEqual({
        x: 540,
        y: 0,
        width: 340,
        height: 820,
      })
      expect((winGame as unknown as { bounds: Rectangle }).bounds).toEqual(gameBoundsBeforeDrag)
      expect((winGame as unknown as { bounds: { width: number } }).bounds.width).toBe(gameWidthBefore)

      winWm.setRightWidth(460, { dragging: false })
      expect(winWm.getLayoutState().isDragging).toBe(false)
      expect(winWm.getLayoutState().rightWidth).toBe(460)
      expect(inlineToolView.bounds).toEqual({
        x: 480,
        y: 0,
        width: 460,
        height: 820,
      })
      expect((winGame as unknown as { bounds: { width: number } }).bounds.width).toBe(gameWidthBefore)

      // Hover state separation between TopToolbar (main shell) and inlineToolPanelView
      const winMainWc = (winMain as unknown as {
        webContents: {
          sentInputEvents: Array<Record<string, unknown>>
          emit: (e: string, ...args: unknown[]) => void
        }
      }).webContents
      const inlineToolWc = inlineToolView.webContents as unknown as {
        sentInputEvents: Array<Record<string, unknown>>
        focusCalls: number
        emit: (e: string, ...args: unknown[]) => void
      }
      const winGameWc = (winGame as unknown as {
        webContents: { emit: (e: string, ...args: unknown[]) => void }
      }).webContents

      winWm.setImmersiveToolbarRevealed(true)
      winMainWc.sentInputEvents.length = 0
      inlineToolWc.sentInputEvents.length = 0
      winMainWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 100, y: 12 })
      // Moving into inlineToolPanelView clears TopToolbar hover
      inlineToolWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 40, y: 20 })
      expect(winMainWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])
      expect(inlineToolWc.sentInputEvents).toEqual([])
      // Auto-hiding revealed toolbar must NOT clear active hover inside inlineToolPanelView
      winMainWc.sentInputEvents.length = 0
      winWm.setImmersiveToolbarRevealed(false)
      expect(inlineToolWc.sentInputEvents).toEqual([])
      // Moving into gameView or blurring mainWindow clears inlineToolPanelView hover
      winGameWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 120, y: 200 })
      expect(inlineToolWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])
      inlineToolWc.sentInputEvents.length = 0
      inlineToolWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 40, y: 20 })
      winMain.emit('blur')
      expect(inlineToolWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])

      // Opening settings focuses inlineToolPanelView.webContents
      const focusBefore = inlineToolWc.focusCalls
      winWm.openImmersiveSettings()
      expect(inlineToolWc.focusCalls).toBe(focusBefore + 1)

      // Onboarding hides inlineToolPanelView and clears bounds, then restores on completion
      winWm.setOnboardingActive(true)
      expect(inlineToolView.visible).toBe(false)
      expect(winWm.getInlineToolPanelBounds()).toBeNull()
      winWm.setOnboardingActive(false)
      expect(inlineToolView.visible).toBe(true)

      // Unmounting mid-drag (switching to detached while dragging) resets isDragging to false
      winWm.setRightWidth(360, { dragging: true })
      expect(winWm.getLayoutState().isDragging).toBe(true)
      winWm.setToolPanelAttachmentMode('detached')
      expect(winWm.getLayoutState().isDragging).toBe(false)
      expect(winWm.getInlineToolPanelWebContents()).toBeNull()
      expect(winWm.getInlineToolPanelBounds()).toBeNull()
      winWm.setToolPanelAttachmentMode('inline')
      expect(winWm.getInlineToolPanelWebContents()).not.toBeNull()
      winWm.dispose()
      expect(winWm.getInlineToolPanelWebContents()).toBeNull()

      // 2. macOS: inline mode never creates inlineToolPanelView (macOS keeps shellView overlay)
      Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
      const macDir = makeTempDir('inline-darwin-isolated-')
      const macWm = new WindowManager({
        profileDataDir: macDir,
        preloadDir: macDir,
        rendererDir: macDir,
      })
      macWm.createWindows()
      macWm.setToolPanelAttachmentMode('inline')
      expect(macWm.getInlineToolPanelWebContents()).toBeNull()
      expect(macWm.getInlineToolPanelBounds()).toBeNull()
      macWm.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('starts onboarding in a spacious 760px window, hides detached tool panel until onboarding completes, and restores game width afterward', async () => {
    const dir = makeTempDir('onboarding-detached-')
    const appSettingsStub = {
      getSettings: () => ({
        onboardingCompleted: false,
        gameEntry: 'web' as const,
        homePage: { mode: 'entry' as const, customUrl: '' },
        theme: 'light' as const,
        language: 'zh' as const,
        keepRunningInBackground: true,
        overlayPersistentWhenUnfocused: true,
        toolPanelAttachment: 'detached' as const,
      }),
    }
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      appSettingsManager: appSettingsStub as never,
    })
    expect(wm.isOnboardingActive()).toBe(true)

    const delegate = {
      getWindow: vi.fn(() => null),
      getWebContents: vi.fn(() => null),
      getTarouSidePanelWebContents: vi.fn(() => null),
      getSidePanelInfo: vi.fn(() => ({ mounted: false, url: null })),
      show: vi.fn(),
      hide: vi.fn(),
      setPanelWidth: vi.fn(),
      setActiveTabState: vi.fn(),
      mountTarouSidePanel: vi.fn(),
      unmountTarouSidePanel: vi.fn(),
      setTarouSoundEnabled: vi.fn(),
      syncGameMuted: vi.fn(),
      playAudioInSidePanel: vi.fn(),
      setKeepRunningInBackground: vi.fn(),
      syncAlwaysOnTop: vi.fn(),
      setTheme: vi.fn(),
      setLanguage: vi.fn(),
      setProfile: vi.fn(),
      setGameEntry: vi.fn(),
    }
    wm.setToolPanelDelegate(delegate)

    const { mainWindow } = wm.createWindows()
    const win = mainWindow as unknown as {
      bounds: { x: number; y: number; width: number; height: number }
    }
    expect(win.bounds.width).toBe(760)
    expect(delegate.show).not.toHaveBeenCalled()

    // Even if game metrics report 480px while onboarding is active, keep 760px until finished
    wm.updateGameMetrics({
      hasGameColumn: true,
      gameWidthPx: 480,
      leftOffsetPx: 0,
      hasMobageBar: false,
      hasSubmenu: false,
      submenuOpen: false,
      submenuWidthPx: 0,
      hasModalOverlay: false,
      zoom: 1,
    })
    expect(win.bounds.width).toBe(760)

    // Completing onboarding shrinks back to the 480px game column and reveals detached panel
    wm.setOnboardingActive(false)
    expect(win.bounds.width).toBe(480)
    expect(delegate.show).toHaveBeenCalledWith({ focus: false })

    // Re-opening onboarding hides detached panel and widens back to 760px
    delegate.hide.mockClear()
    wm.setOnboardingActive(true)
    expect(delegate.hide).toHaveBeenCalledTimes(1)
    expect(win.bounds.width).toBe(760)

    // Factory reset layout preferences while onboarding is active must not re-open detached panel
    delegate.show.mockClear()
    await wm.resetLayoutPreferences({ clearWindowBounds: true })
    expect(delegate.show).not.toHaveBeenCalled()
    expect(delegate.hide).toHaveBeenCalled()

    wm.dispose()
  })
})

describe('WindowManager toast notifications for immersive mode and URL copy', () => {
  it('emits toast notifications on immersive mode toggle, copyCurrentUrl, and context-menu copyLinkUrl', () => {
    const dir = makeTempDir('toast-notify-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    const toasts: Array<{ title: string; message: string }> = []
    wm.setOnToastNotification((payload) => {
      toasts.push(payload)
    })

    const { gameView } = wm.createWindows()
    const gameWc = (gameView as unknown as { webContents: { emit: (e: string, ...args: unknown[]) => void } })
      .webContents

    // Immersive enter & exit (defaults to handle trigger)
    wm.toggleImmersiveMode()
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.immersiveModeToastTitle'),
      message: translate('zh', 'menus.toolbar.immersiveModeEnteredHandleToast', {
        shortcut: getImmersiveModeShortcutLabel(process.platform, { compact: true }),
      }),
    })

    wm.toggleImmersiveMode()
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.immersiveModeToastTitle'),
      message: translate('zh', 'menus.toolbar.immersiveModeExitedToast'),
    })

    // Hover & shortcut trigger toast variants
    wm.setImmersiveToolbarTrigger('hover')
    wm.toggleImmersiveMode()
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.immersiveModeToastTitle'),
      message: translate('zh', 'menus.toolbar.immersiveModeEnteredToast', {
        shortcut: getImmersiveModeShortcutLabel(process.platform, { compact: true }),
      }),
    })
    wm.toggleImmersiveMode()

    wm.setImmersiveToolbarTrigger('shortcut')
    wm.toggleImmersiveMode()
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.immersiveModeToastTitle'),
      message: translate('zh', 'menus.toolbar.immersiveModeEnteredShortcutToast', {
        shortcut: getImmersiveModeShortcutLabel(process.platform, { compact: true }),
      }),
    })
    wm.toggleImmersiveMode()

    // Copy current URL
    const copiedUrl = wm.copyCurrentUrl()
    expect(copiedUrl).toBe('https://game.granbluefantasy.jp/')
    expect(clipboard.writeText).toHaveBeenCalledWith('https://game.granbluefantasy.jp/')
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.copyToastTitle'),
      message: translate('zh', 'menus.toolbar.copiedCurrentUrlToast'),
    })

    // Right-click copyLinkUrl
    const menuMock = vi.mocked(Menu.buildFromTemplate)
    menuMock.mockClear()
    gameWc.emit('context-menu', {}, {
      x: 10,
      y: 10,
      linkURL: 'https://game.granbluefantasy.jp/#quest',
      pageURL: 'https://game.granbluefantasy.jp/#mypage',
      isEditable: false,
      editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
    })
    const template = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
    const copyLinkItem = template.find(
      (item) => item.label === translate('zh', 'menus.gameMenu.copyLinkUrl'),
    )
    expect(copyLinkItem).toBeDefined()
    copyLinkItem?.click?.({} as never, undefined, {} as never)
    expect(clipboard.writeText).toHaveBeenLastCalledWith('https://game.granbluefantasy.jp/#quest')
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.copyToastTitle'),
      message: translate('zh', 'menus.toolbar.copiedLinkUrlToast'),
    })

    wm.dispose()
  })
})

describe('WindowManager shell hover & tooltip clearing across immersive/gameView transitions', () => {
  it('clears shell hover state when immersive toolbar hides or mouse enters gameView on macOS', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    try {
      const dir = makeTempDir('shell-hover-')
      const diagEvents: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
      const wm = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        diagnosticsSink: Object.assign(
          (entry: { category: string; event: string; data?: Record<string, unknown> }) => {
            diagEvents.push(entry)
          },
          { isEnabled: () => true },
        ),
      })
      const { mainWindow, gameView } = wm.createWindows()
      const shellWc = wm.getShellWebContents() as unknown as {
        emit: (e: string, ...args: unknown[]) => void
        sentInputEvents: Array<Record<string, unknown>>
      }
      const gameWc = (
        gameView as unknown as {
          webContents: {
            emit: (e: string, ...args: unknown[]) => void
            sentInputEvents: Array<Record<string, unknown>>
          }
        }
      ).webContents

      expect(shellWc).not.toBeNull()
      expect(shellWc).not.toBe(gameWc)

      // Hovering TopToolbar button sets shell hover active, then moving into gameView clears shell hover once
      shellWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 380, y: 18 })
      gameWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 290, y: 95 })
      expect(shellWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])
      expect(gameWc.sentInputEvents).toEqual([])

      // Subsequent mouse moves in gameView must not re-trigger or send anything to shellWc or gameWc
      gameWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 295, y: 100 })
      expect(shellWc.sentInputEvents).toHaveLength(2)
      expect(gameWc.sentInputEvents).toEqual([])

      // Entering immersive mode and hiding revealed toolbar also clears shell hover/tooltip state
      shellWc.sentInputEvents.length = 0
      wm.toggleImmersiveMode()
      expect(shellWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])

      shellWc.sentInputEvents.length = 0
      wm.setImmersiveToolbarRevealed(true)
      expect(shellWc.sentInputEvents).toEqual([])
      shellWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 380, y: 16 })
      wm.setImmersiveToolbarRevealed(false)
      expect(shellWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])
      expect(
        diagEvents.filter(
          (e) =>
            e.category === 'viewport' &&
            (e.event === 'immersive-mode-toggle' || e.event === 'immersive-toolbar-reveal'),
        ),
      ).toEqual([
        { category: 'viewport', event: 'immersive-mode-toggle', data: { immersiveMode: true } },
        { category: 'viewport', event: 'immersive-toolbar-reveal', data: { revealed: true } },
        { category: 'viewport', event: 'immersive-toolbar-reveal', data: { revealed: false } },
      ])

      // Window blur while shell is hovered clears shell hover state
      shellWc.sentInputEvents.length = 0
      shellWc.emit('before-mouse-event', { preventDefault: () => {} }, { type: 'mouseMove', x: 20, y: 20 })
      mainWindow.emit('blur')
      expect(shellWc.sentInputEvents).toEqual([
        { type: 'mouseMove', x: -1, y: -1 },
        { type: 'mouseLeave', x: -1, y: -1 },
      ])

      // Traffic lights follow macOS immersive mode / reveal / fullscreen lifecycle
      const winWithButtons = mainWindow as unknown as {
        windowButtonVisibilityCalls: boolean[]
      }
      expect(winWithButtons.windowButtonVisibilityCalls).toEqual([true, false, true, false])

      mainWindow.emit('enter-full-screen')
      mainWindow.emit('leave-full-screen')
      wm.toggleImmersiveMode()
      expect(winWithButtons.windowButtonVisibilityCalls).toEqual([
        true,
        false,
        true,
        false,
        true,
        false,
        true,
      ])

      wm.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('never shrinks mainWindow or gameClipView to 320px during game reload even if transient zoom=1 metrics arrive around did-finish-load', async () => {
    vi.useFakeTimers()
    const dir = makeTempDir('reload-no-320-flash-')
    try {
      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      }
      const gameWc = gameView.webContents as unknown as {
        emit: (event: string, ...args: unknown[]) => boolean
      }
      const clipView = (
        wm as unknown as { gameViewCtrl: { getGameClipView: () => { getBounds: () => { width: number } } | null } }
      ).gameViewCtrl.getGameClipView()

      // Detached mode (default) with persisted rightWidth > 0, fitted to 627px zoomed GBF column
      await wm.applyLayoutPreferences({
        rightCollapsed: false,
        rightWidth: 458,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
      })
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      expect(win.bounds.width).toBe(627)
      expect(clipView?.getBounds().width).toBe(627)

      win.setBoundsCalls.length = 0

      // Simulate page reload (F5 / reload button)
      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/#mypage', false, true)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#mypage')

      // Transient unzoomed 320px metric right before and right after did-finish-load
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      gameWc.emit('did-finish-load')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      // Neither mainWindow nor gameClipView may collapse to 320px
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)
      expect(clipView?.getBounds().width).toBe(627)

      // 36ms later GBF applies zoom and emits 627px again
      vi.advanceTimersByTime(36)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)

      // Even if a subsequent reload genuinely switches down to 320px (Size 1), it settles after grace window
      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/#mypage', false, true)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#mypage')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      gameWc.emit('did-finish-load')
      expect(win.bounds.width).toBe(627)

      vi.advanceTimersByTime(1000)
      expect(win.bounds.width).toBe(320)

      wm.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('prevents 320px shrink flash after returning from login (cold metrics) and ignores stale pre-commit did-finish-load', async () => {
    vi.useFakeTimers()
    const dir = makeTempDir('reload-edge-cases-')
    try {
      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      }
      const gameWc = gameView.webContents as unknown as {
        emit: (event: string, ...args: unknown[]) => boolean
      }

      // Establish 627px fitted window first
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      expect(win.bounds.width).toBe(627)

      // Edge case 1: Navigate away to Mobage login (resets metrics) then return to GBF
      gameWc.emit('did-start-navigation', {}, 'https://connect.mobage.jp/login', false, true)
      gameWc.emit('did-navigate', {}, 'https://connect.mobage.jp/login')
      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/#mypage', false, true)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#mypage')
      win.setBoundsCalls.length = 0

      // did-finish-load arrives before GBF zoom applies; transient 320px arrives right after
      gameWc.emit('did-finish-load')
      vi.advanceTimersByTime(5)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)

      // 36ms later GBF applies zoom and restores 627px
      vi.advanceTimersByTime(36)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      vi.advanceTimersByTime(1000)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)

      // Edge case 2: Slow reload where outgoing document fires did-finish-load before did-navigate
      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/#mypage', false, true)
      gameWc.emit('did-finish-load')
      vi.advanceTimersByTime(1500)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#mypage')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)

      gameWc.emit('did-finish-load')
      vi.advanceTimersByTime(36)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(627)

      wm.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('auto-shrinks window width from wide desktop web mode down to 320px on hot switch to gree', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('hot-switch-gree-')
    try {
      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
      }
      const gameWc = gameView.webContents as unknown as {
        emit: (event: string, ...args: unknown[]) => boolean
        reloadCalls: number
      }

      // Establish wide desktop web layout (627px)
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 627,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1.96,
      })
      expect(win.bounds.width).toBe(627)

      // Hot switch from 'web' to 'gree' on same origin
      wm.setGameEntry('gree', { navigateIfChanged: true })
      expect(gameWc.reloadCalls).toBe(1)

      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/', false, true)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      gameWc.emit('did-finish-load')
      vi.advanceTimersByTime(1000)

      expect(win.bounds.width).toBe(320)
      wm.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('omits Windows titleBarOverlay on mainWindow and exposes window control actions with isMaximized state', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    try {
      const dir = makeTempDir('win-controls-')
      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow } = wm.createWindows()
      const win = mainWindow as unknown as {
        ctorOpts: Record<string, unknown>
        setTitleBarOverlayCalls: unknown[]
        minimizeCalls: number
        maximizeCalls: number
        unmaximizeCalls: number
        closeCalls: number
      }

      expect(win.ctorOpts.titleBarStyle).toBe('hidden')
      expect('titleBarOverlay' in win.ctorOpts).toBe(false)

      wm.setTheme('dark')
      expect(win.setTitleBarOverlayCalls).toHaveLength(0)

      expect(wm.getLayoutState().isMaximized).toBe(false)
      wm.toggleMaximizeMainWindow()
      expect(win.maximizeCalls).toBe(1)
      expect(wm.getLayoutState().isMaximized).toBe(true)

      wm.toggleMaximizeMainWindow()
      expect(win.unmaximizeCalls).toBe(1)
      expect(wm.getLayoutState().isMaximized).toBe(false)

      wm.minimizeMainWindow()
      expect(win.minimizeCalls).toBe(1)

      wm.closeMainWindow()
      expect(win.closeCalls).toBe(1)
      wm.dispose()
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it.each(['win32', 'darwin'] as const)(
    'persists immersiveMode across restarts on %s and restores hover watch, clipView top, onboarding guard, and reset',
    async (targetPlatform) => {
      vi.useFakeTimers()
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: targetPlatform, configurable: true })
      const cursorMock = vi.mocked(screen.getCursorScreenPoint)
      cursorMock.mockReturnValue({ x: 500, y: 500 })
      const dir = makeTempDir(`immersive-persist-${targetPlatform}-`)
      try {
        // First session: enable immersive mode and dispose
        const wm1 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        wm1.createWindows()
        const state1 = wm1.toggleImmersiveMode()
        expect(state1.immersiveMode).toBe(true)
        wm1.dispose()

        const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf-8')) as {
          immersiveMode?: boolean
        }
        expect(persisted.immersiveMode).toBe(true)

        // Second session: restarts into immersive mode directly
        const wm2 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        const { mainWindow } = wm2.createWindows()
        expect(wm2.getLayoutState().immersiveMode).toBe(true)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        const clipView = (
          wm2 as unknown as {
            gameViewCtrl: { getGameClipView: () => { getBounds: () => { y: number } } | null }
          }
        ).gameViewCtrl.getGameClipView()
        expect(clipView?.getBounds().y).toBe(0)

        if (targetPlatform === 'darwin') {
          const winWithButtons = mainWindow as unknown as {
            windowButtonVisibilityCalls: boolean[]
          }
          expect(winWithButtons.windowButtonVisibilityCalls).toEqual([false])
        }

        // Default trigger is 'handle': hover does NOT reveal toolbar, handle anchor is present while collapsed
        const bounds = mainWindow.getContentBounds()
        expect(wm2.getImmersiveToolbarTrigger()).toBe('handle')
        expect(wm2.getImmersiveHandleAnchorBounds()).toEqual(bounds)
        cursorMock.mockReturnValue({ x: bounds.x + Math.floor(bounds.width / 2), y: bounds.y + 4 })
        vi.advanceTimersByTime(500)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        expect(clipView?.getBounds().y).toBe(0)

        // Simulating a handle click reveals the toolbar, keeps it for a 0.2s grace period when cursor leaves, and cancels hide if re-entered
        wm2.setImmersiveToolbarRevealed(true)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        expect(wm2.getImmersiveHandleAnchorBounds()).toBeNull()
        expect(clipView?.getBounds().y).toBe(34)

        cursorMock.mockReturnValue({ x: bounds.x + 120, y: bounds.y + 120 })
        vi.advanceTimersByTime(150)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)

        // Returning inside the revealed toolbar before 0.2s elapses cancels collapse
        cursorMock.mockReturnValue({ x: bounds.x + 120, y: bounds.y + 16 })
        vi.advanceTimersByTime(100)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)

        // Staying outside >=0.2s collapses the toolbar and restores the handle anchor
        cursorMock.mockReturnValue({ x: bounds.x + 120, y: bounds.y + 120 })
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        expect(wm2.getImmersiveHandleAnchorBounds()).toEqual(bounds)
        expect(clipView?.getBounds().y).toBe(0)

        // Switching to 'hover': enforces native resize guard, handle-drag guard, centered hotzone, and ~200ms dwell delay (works even when unfocused)
        wm2.setImmersiveToolbarTrigger('hover')
        expect(wm2.getImmersiveHandleAnchorBounds()).toEqual(bounds)
        const centerX = bounds.x + Math.floor(bounds.width / 2)

        // While dragging via top strip, hover watch must not reveal toolbar
        wm2.setImmersiveHandleDragging(true)
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 2 })
        vi.advanceTimersByTime(500)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        wm2.setImmersiveHandleDragging(false)
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 120 })
        vi.advanceTimersByTime(100)

        // Unfocused window still reveals after sustained dwell in centered hotzone
        ;(mainWindow as unknown as { focused: boolean }).focused = false
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 2 })
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 120 })
        vi.advanceTimersByTime(650)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        ;(mainWindow as unknown as { focused: boolean }).focused = true

        // Active Win32 native border resize/move suppresses hover reveal until WM_EXITSIZEMOVE
        if (targetPlatform === 'win32') {
          const hooks = (mainWindow as unknown as { windowMessageHooks: Map<number, () => void> })
            .windowMessageHooks
          hooks.get(0x0231)?.()
          cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 2 })
          vi.advanceTimersByTime(500)
          expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
          hooks.get(0x0232)?.()
          cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 120 })
          vi.advanceTimersByTime(100)
        }

        // Edge outside centered hotzone ignores hover
        cursorMock.mockReturnValue({ x: bounds.x + 8, y: bounds.y + 2 })
        vi.advanceTimersByTime(500)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // Brief sweep (<200ms) in centered hotzone does not reveal
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 2 })
        vi.advanceTimersByTime(150)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // Sustained dwell (>=200ms) reveals toolbar
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        expect(clipView?.getBounds().y).toBe(34)

        // Leaving revealed toolbar band waits 0.2s before collapsing
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 120 })
        vi.advanceTimersByTime(150)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        expect(clipView?.getBounds().y).toBe(0)

        // Customizing hover area to 'full' and delay to 0ms reveals immediately on far-left edge
        wm2.setImmersiveHoverArea('full')
        wm2.setImmersiveHoverDelayMs(0)
        cursorMock.mockReturnValue({ x: bounds.x + 8, y: bounds.y + 2 })
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({ x: bounds.x + 8, y: bounds.y + 120 })
        vi.advanceTimersByTime(650)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // Customizing hover delay to 500ms requires >=500ms dwell before revealing
        wm2.setImmersiveHoverDelayMs(500)
        cursorMock.mockReturnValue({ x: bounds.x + 8, y: bounds.y + 2 })
        vi.advanceTimersByTime(400)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        vi.advanceTimersByTime(250)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({ x: bounds.x + 8, y: bounds.y + 120 })
        vi.advanceTimersByTime(650)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // Restore defaults before testing shortcut mode
        wm2.setImmersiveHoverArea('center')
        wm2.setImmersiveHoverDelayMs(200)

        // When inline tool panel is expanded, overlay anchor excludes the right panel header while hover hotzone covers the full window top edge
        wm2.setToolPanelAttachmentMode('inline')
        if (wm2.getLayoutState().rightCollapsed) {
          wm2.toggleRightCollapse()
        }
        const inlineFullBounds = mainWindow.getContentBounds()
        const inlineAnchor = wm2.getImmersiveHandleAnchorBounds()
        expect(inlineAnchor).not.toBeNull()
        expect(inlineAnchor!.x).toBe(inlineFullBounds.x)
        expect(inlineAnchor!.y).toBe(inlineFullBounds.y)
        expect(inlineAnchor!.width).toBeLessThan(inlineFullBounds.width)

        wm2.setImmersiveHoverArea('full')
        wm2.setImmersiveHoverDelayMs(0)
        // Hovering over the top edge of the inline panel triggers toolbar reveal
        cursorMock.mockReturnValue({
          x: inlineFullBounds.x + inlineAnchor!.width + 40,
          y: inlineFullBounds.y + 2,
        })
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({
          x: inlineFullBounds.x + inlineAnchor!.width + 40,
          y: inlineFullBounds.y + 120,
        })
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // Hovering lower inside the inline panel tab buttons does NOT trigger toolbar reveal
        cursorMock.mockReturnValue({
          x: inlineFullBounds.x + inlineAnchor!.width + 40,
          y: inlineFullBounds.y + 16,
        })
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        // With hoverArea='center', the default anchor ('main') centers the hotzone on the left main window area
        wm2.setImmersiveHoverArea('center')
        const mainCenterX = inlineAnchor!.x + Math.floor(inlineAnchor!.width / 2)
        const fullCenterX = inlineFullBounds.x + Math.floor(inlineFullBounds.width / 2)
        const mainHotWidth = Math.min(
          inlineAnchor!.width,
          Math.max(140, Math.min(320, Math.round(inlineAnchor!.width * 0.4))),
        )
        const mainHotRight =
          inlineAnchor!.x + Math.floor((inlineAnchor!.width - mainHotWidth) / 2) + mainHotWidth
        cursorMock.mockReturnValue({ x: inlineFullBounds.x + 8, y: inlineFullBounds.y + 2 })
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        cursorMock.mockReturnValue({
          x: inlineFullBounds.x + inlineFullBounds.width - 8,
          y: inlineFullBounds.y + 2,
        })
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        // Point inside full-window center hotzone but right of main-window hotzone must NOT trigger under 'main' anchor
        const fullCenterOutsideMainX = Math.max(fullCenterX, mainHotRight + 10)
        cursorMock.mockReturnValue({ x: fullCenterOutsideMainX, y: inlineFullBounds.y + 2 })
        vi.advanceTimersByTime(200)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        // Main-window center triggers reveal
        cursorMock.mockReturnValue({ x: mainCenterX, y: inlineFullBounds.y + 2 })
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        // Custom hide delay (600ms) keeps toolbar open until >=600ms after leaving
        wm2.setImmersiveToolbarHideDelayMs(600)
        cursorMock.mockReturnValue({ x: mainCenterX, y: inlineFullBounds.y + 120 })
        vi.advanceTimersByTime(450)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        wm2.setImmersiveToolbarHideDelayMs(200)

        // Switching center anchor to 'window' centers the hotzone on the full window (main + inline panel),
        // so the exact coordinate that did not trigger under 'main' now triggers reveal
        wm2.setImmersiveHoverCenterAnchor('window')
        cursorMock.mockReturnValue({ x: fullCenterOutsideMainX, y: inlineFullBounds.y + 2 })
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({ x: fullCenterOutsideMainX, y: inlineFullBounds.y + 120 })
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        wm2.setImmersiveHoverCenterAnchor('main')

        // With 0ms auto-hide delay, focusAddressBar() while cursor is over game keeps toolbar revealed
        // during focus handoff, stays open while focused, and collapses immediately on blur
        wm2.setImmersiveToolbarHideDelayMs(0)
        cursorMock.mockReturnValue({ x: mainCenterX, y: inlineFullBounds.y + 240 })
        wm2.focusAddressBar()
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        vi.advanceTimersByTime(150)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        wm2.setAddressBarFocused(true)
        vi.advanceTimersByTime(600)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        wm2.setAddressBarFocused(false)
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        // If renderer never confirms focus, the handoff grace expires and auto-hides the toolbar
        wm2.focusAddressBar()
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        vi.advanceTimersByTime(650)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        wm2.setImmersiveToolbarHideDelayMs(200)

        // Hovering over the left game slot top edge also continues to trigger toolbar reveal
        wm2.setImmersiveHoverArea('full')
        cursorMock.mockReturnValue({ x: inlineFullBounds.x + 40, y: inlineFullBounds.y + 2 })
        vi.advanceTimersByTime(110)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(true)
        cursorMock.mockReturnValue({ x: inlineFullBounds.x + 40, y: inlineFullBounds.y + 120 })
        vi.advanceTimersByTime(350)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)

        wm2.setToolPanelAttachmentMode('detached')
        wm2.setImmersiveHoverArea('center')
        wm2.setImmersiveHoverDelayMs(200)

        // Switching to 'shortcut': never reveals on hover, keeps top drag strip only when not maximized
        const boundsAfterInline = mainWindow.getContentBounds()
        wm2.setImmersiveToolbarTrigger('shortcut')
        expect(wm2.getImmersiveHandleAnchorBounds()).toEqual(boundsAfterInline)
        ;(mainWindow as unknown as { maximized: boolean }).maximized = true
        expect(wm2.getImmersiveHandleAnchorBounds()).toBeNull()
        ;(mainWindow as unknown as { maximized: boolean }).maximized = false
        cursorMock.mockReturnValue({ x: centerX, y: bounds.y + 2 })
        vi.advanceTimersByTime(500)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        wm2.setImmersiveToolbarTrigger('handle')

        // Onboarding while toolbar is revealed clears revealed state and emits layout update to shell
        wm2.setImmersiveToolbarRevealed(true)
        const shellWc = wm2.getShellWebContents() as unknown as {
          sentMessages: Array<{ channel: string; payload: { immersiveToolbarRevealed?: boolean } }>
        }
        shellWc.sentMessages.length = 0
        wm2.setOnboardingActive(true)
        expect(wm2.getLayoutState().immersiveToolbarRevealed).toBe(false)
        expect(shellWc.sentMessages.at(-1)?.payload.immersiveToolbarRevealed).toBe(false)
        expect(clipView?.getBounds().y).toBe(34)
        wm2.setOnboardingActive(false)
        expect(clipView?.getBounds().y).toBe(0)

        // Resetting layout preferences disables immersiveMode and persists false
        await wm2.resetLayoutPreferences()
        expect(wm2.getLayoutState().immersiveMode).toBe(false)
        const afterReset = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf-8')) as {
          immersiveMode?: boolean
        }
        expect(afterReset.immersiveMode).toBe(false)

        wm2.dispose()
      } finally {
        cursorMock.mockReturnValue({ x: 500, y: 500 })
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
        vi.useRealTimers()
      }
    },
  )
})

describe('WindowManager persisted startup width restoration', () => {
  it('restores a persisted 320px window without clamping to 420px or flashing side gutters on cold load', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('restore-320-no-gutter-')
    try {
      fs.writeFileSync(
        path.join(dir, 'layout.json'),
        JSON.stringify({
          rightWidth: 400,
          activeTab: 'tarou',
          rightCollapsed: false,
          detachedPanelMigrated: true,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
          gameZoomFactor: 1,
          windowBounds: { x: 200, y: 120, width: 320, height: 843, isMaximized: false },
        }),
      )

      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        ctorOpts: { minWidth?: number }
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      }
      const gameWc = gameView.webContents as unknown as {
        emit: (event: string, ...args: unknown[]) => boolean
      }
      const clipView = (
        wm as unknown as {
          gameViewCtrl: {
            getGameClipView: () => { getBounds: () => { x: number; width: number } } | null
          }
        }
      ).gameViewCtrl.getGameClipView()

      expect(win.bounds.width).toBe(320)
      expect(win.ctorOpts.minWidth).toBe(320)

      gameWc.emit('did-start-navigation', {}, 'https://game.granbluefantasy.jp/', false, true)
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 320,
        hasSubmenu: true,
        submenuOpen: false,
        submenuWidthPx: 64,
        hasModalOverlay: false,
        zoom: 1,
      })

      expect(clipView?.getBounds()).toMatchObject({ x: 0, width: 320 })
      expect(win.bounds.width).toBe(320)
      expect(win.setBoundsCalls).toHaveLength(0)

      gameWc.emit('did-finish-load')
      vi.advanceTimersByTime(1100)
      expect(win.bounds.width).toBe(320)
      expect(win.setBoundsCalls).toHaveLength(0)

      wm.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores sub-320px persisted width when gameZoomFactor is below 1 without clamping up', () => {
    const dir = makeTempDir('restore-zoomed-out-')
    fs.writeFileSync(
      path.join(dir, 'layout.json'),
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: false,
        detachedPanelMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        gameZoomFactor: 0.8,
        windowBounds: { x: 200, y: 120, width: 256, height: 800, isMaximized: false },
      }),
    )

    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow } = wm.createWindows()
    const win = mainWindow as unknown as {
      bounds: { width: number }
      ctorOpts: { minWidth?: number }
    }
    expect(win.bounds.width).toBe(256)
    expect(win.ctorOpts.minWidth).toBe(256)
    wm.dispose()
  })

  it('openImmersiveSettings activates experimental tab and focuses immersive section in both inline and loading detached modes', () => {
    const dir = makeTempDir('immersive-settings-focus-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow } = wm.createWindows()
    const mainWc = (
      mainWindow as unknown as {
        webContents: {
          sentMessages: Array<{ channel: string; payload: unknown }>
        }
      }
    ).webContents

    // Detached mode with a panel WebContents that is still loading defers focus IPC until did-finish-load
    const { EventEmitter } = require('node:events') as typeof import('node:events')
    const panelWc = Object.assign(new EventEmitter(), {
      send: vi.fn(),
      isDestroyed: () => false,
      isLoading: () => true,
    })
    wm.setToolPanelDelegate({
      getWindow: () =>
        ({
          isDestroyed: () => false,
          isMinimized: () => false,
          focus: vi.fn(),
          restore: vi.fn(),
        }) as unknown as Electron.BrowserWindow,
      getWebContents: () => panelWc as unknown as Electron.WebContents,
      getTarouSidePanelWebContents: () => null,
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      show: vi.fn(),
      hide: vi.fn(),
      setPanelWidth: vi.fn(),
      setActiveTabState: vi.fn(),
      mountTarouSidePanel: vi.fn(),
      unmountTarouSidePanel: vi.fn(),
      setTarouSoundEnabled: vi.fn(),
      syncGameMuted: vi.fn(),
      playAudioInSidePanel: vi.fn(),
      setKeepRunningInBackground: vi.fn(),
      syncAlwaysOnTop: vi.fn(),
      setTheme: vi.fn(),
      setLanguage: vi.fn(),
      setProfile: vi.fn(),
      setGameEntry: vi.fn(),
    })

    wm.openImmersiveSettings()
    expect(wm.getLayoutState().activeTab).toBe('experimental')
    expect(panelWc.send).not.toHaveBeenCalledWith('experimental:focusSection', expect.anything())
    panelWc.emit('did-finish-load')
    expect(panelWc.send).toHaveBeenCalledWith('experimental:focusSection', 'immersive')

    // Inline mode dispatches immediately to the inline panel WebContents (win32, where the
    // inline panel exists) or to the shell WebContents (darwin, where inline mode has no
    // panel of its own). The shell is hosted in its own WebContentsView, so asserting on
    // mainWindow.webContents would read a WebContents that never receives these messages.
    wm.setToolPanelAttachmentMode('inline')
    const shellWc = wm.getShellWebContents() as unknown as {
      sentMessages: Array<{ channel: string; payload: unknown }>
    }
    mainWc.sentMessages.length = 0
    shellWc.sentMessages.length = 0
    wm.openImmersiveSettings()
    expect(wm.getLayoutState().activeTab).toBe('experimental')
    const inlineTargetWc = (wm.getInlineToolPanelWebContents() ?? wm.getShellWebContents()) as unknown as {
      sentMessages: Array<{ channel: string; payload: unknown }>
    }
    expect(inlineTargetWc.sentMessages).toContainEqual({
      channel: 'experimental:focusSection',
      payload: 'immersive',
    })

    wm.dispose()
  })

  it.each(['win32', 'darwin'] as const)(
    'supports main-window drag from inline header across all immersive triggers on %s with threshold and guard checks',
    (targetPlatform) => {
      vi.useFakeTimers()
      const originalPlatform = process.platform
      Object.defineProperty(process, 'platform', { value: targetPlatform, configurable: true })
      const cursorMock = vi.mocked(screen.getCursorScreenPoint)
      cursorMock.mockReturnValue({ x: 600, y: 120 })
      const dir = makeTempDir(`inline-main-drag-${targetPlatform}-`)
      try {
        const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        const { mainWindow } = wm.createWindows()
        const winMock = mainWindow as unknown as {
          bounds: { x: number; y: number; width: number; height: number }
          maximized: boolean
          setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
        }
        wm.setToolPanelAttachmentMode('inline')
        if (wm.getLayoutState().rightCollapsed) {
          wm.toggleRightCollapse()
        }
        wm.toggleImmersiveMode()
        expect(wm.getLayoutState().immersiveMode).toBe(true)

        for (const trigger of ['handle', 'hover', 'shortcut'] as const) {
          wm.setImmersiveToolbarTrigger(trigger)
          if (trigger === 'hover') {
            wm.setImmersiveHoverDelayMs(0)
            wm.setImmersiveHoverArea('full')
          }

          const startBounds = { ...winMock.bounds }
          winMock.setBoundsCalls.length = 0
          cursorMock.mockReturnValue({ x: startBounds.x + 500, y: startBounds.y + 20 })
          wm.beginMainWindowDrag()

          // Movement below 4px threshold does not move the window
          cursorMock.mockReturnValue({ x: startBounds.x + 502, y: startBounds.y + 21 })
          wm.updateMainWindowDrag()
          expect(winMock.setBoundsCalls).toHaveLength(0)

          // Movement >= 4px translates the window relative to startBounds
          cursorMock.mockReturnValue({ x: startBounds.x + 540, y: startBounds.y + 50 })
          wm.updateMainWindowDrag()
          expect(winMock.setBoundsCalls).toHaveLength(1)
          expect(winMock.setBoundsCalls[0]).toEqual({
            x: startBounds.x + 40,
            y: startBounds.y + 30,
            width: startBounds.width,
            height: startBounds.height,
          })

          // While dragging, hover watch must not reveal the toolbar even if cursor is on top edge
          if (trigger === 'hover') {
            cursorMock.mockReturnValue({ x: startBounds.x + 120, y: startBounds.y + 2 })
            vi.advanceTimersByTime(150)
            expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)
          }

          wm.endMainWindowDrag()
          winMock.setBoundsCalls.length = 0
          cursorMock.mockReturnValue({ x: startBounds.x + 600, y: startBounds.y + 120 })
          wm.updateMainWindowDrag()
          expect(winMock.setBoundsCalls).toHaveLength(0)
        }

        // Guard: no-op when maximized
        winMock.maximized = true
        winMock.setBoundsCalls.length = 0
        cursorMock.mockReturnValue({ x: 700, y: 120 })
        wm.beginMainWindowDrag()
        cursorMock.mockReturnValue({ x: 750, y: 160 })
        wm.updateMainWindowDrag()
        expect(winMock.setBoundsCalls).toHaveLength(0)
        winMock.maximized = false
        wm.endMainWindowDrag()

        // Guard: active drag cancels cleanly when toolbar is revealed
        cursorMock.mockReturnValue({ x: 700, y: 120 })
        wm.beginMainWindowDrag()
        wm.setImmersiveToolbarRevealed(true)
        winMock.setBoundsCalls.length = 0
        cursorMock.mockReturnValue({ x: 760, y: 180 })
        wm.updateMainWindowDrag()
        expect(winMock.setBoundsCalls).toHaveLength(0)
        wm.setImmersiveToolbarRevealed(false)

        // Guard: no-op when detached or right panel is collapsed
        wm.setToolPanelAttachmentMode('detached')
        wm.beginMainWindowDrag()
        cursorMock.mockReturnValue({ x: 800, y: 200 })
        wm.updateMainWindowDrag()
        expect(winMock.setBoundsCalls).toHaveLength(0)

        wm.setToolPanelAttachmentMode('inline')
        wm.toggleRightCollapse()
        expect(wm.getLayoutState().rightCollapsed).toBe(true)
        wm.beginMainWindowDrag()
        cursorMock.mockReturnValue({ x: 840, y: 240 })
        wm.updateMainWindowDrag()
        expect(winMock.setBoundsCalls).toHaveLength(0)

        wm.toggleRightCollapse()
        cursorMock.mockReturnValue({ x: 700, y: 120 })
        wm.beginMainWindowDrag()
        wm.toggleImmersiveMode()
        expect(wm.getLayoutState().immersiveMode).toBe(false)
        winMock.setBoundsCalls.length = 0
        cursorMock.mockReturnValue({ x: 760, y: 180 })
        wm.updateMainWindowDrag()
        expect(winMock.setBoundsCalls).toHaveLength(0)

        wm.dispose()
      } finally {
        cursorMock.mockReturnValue({ x: 500, y: 500 })
        Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
        vi.useRealTimers()
      }
    },
  )

  it('hands off inline-header drag on darwin to native macOS drag and cleans up when primary button releases', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const cursorMock = vi.mocked(screen.getCursorScreenPoint)
    const performDragMock = vi.mocked(performMacWindowDrag)
    const primaryPressedMock = vi.mocked(isMacPrimaryMouseButtonPressed)
    const origPerformImpl = performDragMock.getMockImplementation()
    const origPressedImpl = primaryPressedMock.getMockImplementation()
    let primaryPressed = true
    performDragMock.mockImplementation(() => true)
    primaryPressedMock.mockImplementation(() => primaryPressed)
    cursorMock.mockReturnValue({ x: 600, y: 120 })
    const dir = makeTempDir('inline-main-native-drag-darwin-')
    try {
      const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      const { mainWindow } = wm.createWindows()
      const winMock = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
      }
      wm.setToolPanelAttachmentMode('inline')
      if (wm.getLayoutState().rightCollapsed) {
        wm.toggleRightCollapse()
      }
      wm.toggleImmersiveMode()
      wm.setImmersiveToolbarTrigger('hover')
      wm.setImmersiveHoverDelayMs(0)
      wm.setImmersiveHoverArea('full')

      const startBounds = { ...winMock.bounds }
      winMock.setBoundsCalls.length = 0
      performDragMock.mockClear()

      cursorMock.mockReturnValue({ x: startBounds.x + 500, y: startBounds.y + 20 })
      wm.beginMainWindowDrag()
      expect(performDragMock).toHaveBeenCalledTimes(1)
      expect(performDragMock).toHaveBeenCalledWith(mainWindow)

      // Native WindowServer drag skips JS setBounds updates
      cursorMock.mockReturnValue({ x: startBounds.x + 580, y: startBounds.y + 60 })
      wm.updateMainWindowDrag()
      expect(winMock.setBoundsCalls).toHaveLength(0)

      // Hover reveal stays suppressed while the native drag is active
      cursorMock.mockReturnValue({ x: startBounds.x + 120, y: startBounds.y + 2 })
      vi.advanceTimersByTime(150)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(false)

      // Releasing primary button ends the native drag watch and re-enables hover reveal
      primaryPressed = false
      vi.advanceTimersByTime(50)
      vi.advanceTimersByTime(150)
      expect(wm.getLayoutState().immersiveToolbarRevealed).toBe(true)

      wm.dispose()
    } finally {
      if (origPerformImpl) performDragMock.mockImplementation(origPerformImpl)
      if (origPressedImpl) primaryPressedMock.mockImplementation(origPressedImpl)
      cursorMock.mockReturnValue({ x: 500, y: 500 })
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      vi.useRealTimers()
    }
  })
})

describe('WindowManager GREE touch emulation sync wiring', () => {
  it('skips the companion reload on entry switches but allows it for the settings switch', async () => {
    const dir = makeTempDir('gree-sync-wiring-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const calls: Array<{ reloadOnDisable?: boolean } | undefined> = []
    wm.setCompanionTouchEmulationSync((options) => {
      calls.push(options)
    })

    // web -> gree: the UA sync already navigates the companion windows.
    wm.setGameEntry('gree', { navigateIfChanged: false })
    expect(calls.at(-1)).toEqual({ reloadOnDisable: false })

    // Turning the switch off from settings keeps the reload, so a document that already bound
    // its touch listeners is re-created with the stock input model.
    await wm.setGreeTouchEmulation(false)
    expect(calls.at(-1)).toBeUndefined()

    wm.dispose()
  })
})

describe('WindowManager Win11 Snap protection & inline panel auto-restore', () => {
  const GAME_METRICS_480 = {
    hasGameColumn: true,
    hasMobageBar: false,
    leftOffsetPx: 0,
    gameWidthPx: 480,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.5,
  }

  interface SnapTestWindow {
    bounds: { x: number; y: number; width: number; height: number }
    contentExtraW: number
    contentExtraH: number
    maximized: boolean
    setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
    setMinimumSizeCalls: Array<{ width: number; height: number }>
    onSetBounds:
      | ((next: { x: number; y: number; width: number; height: number }) => {
          x: number
          y: number
          width: number
          height: number
        })
      | null
    getContentSize: () => [number, number]
    emit: (event: string) => void
  }

  function setupInlineWindow(prefix: string) {
    const dir = makeTempDir(prefix)
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const { mainWindow, gameView } = wm.createWindows()
    const win = mainWindow as unknown as SnapTestWindow
    const gv = gameView as unknown as { bounds: { width: number } }
    wm.setToolPanelAttachmentMode('inline')
    wm.updateGameMetrics(GAME_METRICS_480)
    return { wm, win, gv, dir }
  }

  it('preserves zoomed core game width for OS minWidth within Win11 1/4 (>=1920) and 1/3 (<1920) Snap slot caps and uses minHeight=400', () => {
    const originalPlatform = process.platform
    const win11Overhead = isWindows11Release(originalPlatform, os.release())
      ? WIN11_SNAP_DIVIDER_MIN_WIDTH_OVERHEAD_PX
      : 0
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { wm, win } = setupInlineWindow('min-size-cap-')
    const displayMock = vi.mocked(screen.getDisplayMatching)
    try {
      expect((win as unknown as { ctorOpts: Record<string, unknown> }).ctorOpts.minHeight).toBe(400)
      win.contentExtraW = 14
      win.bounds = { x: 100, y: 100, width: 894, height: 820 }

      // 1920x1080 workArea: 1.5x of 480px (=720px) clamps to 1/4 Snap slot cap (floor(1920/4)-4 = 476px)
      wm.setGameZoomFactor(1.5)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 476, height: 400 })

      // 2560x1392 workArea: preserves 480px core game column (+ 14px frame - win11Overhead) and ignores #submenu
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 2560, height: 1392 },
      } as unknown as Electron.Display)
      wm.setGameZoomFactor(1)
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        hasSubmenu: true,
        submenuOpen: true,
        submenuWidthPx: 384,
      })
      wm.toggleGbfSubmenu()
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 494 - win11Overhead, height: 400 })

      // 2.0x on 2560x1392 clamps to 1/4 Snap slot cap (floor(2560/4)-4 = 636px)
      wm.setGameZoomFactor(2)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 636, height: 400 })

      // High-DPI 1920x1080@125% (1536) clamps to 1/3 Snap slot cap (floor(1536/3)-4 = 508px)
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1536, height: 816 },
      } as unknown as Electron.Display)
      wm.setGameZoomFactor(1.25)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 508, height: 400 })

      // Moving without resizing onto a narrower 1280px (1080p@150%) display refreshes minWidth on WM_EXITSIZEMOVE to 1/3 cap (422px) without setBounds
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1280, height: 720 },
      } as unknown as Electron.Display)
      win.setBoundsCalls.length = 0
      const hooks = (win as unknown as { windowMessageHooks: Map<number, () => void> })
        .windowMessageHooks
      hooks.get(0x0232)?.()
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 422, height: 400 })
      expect(win.setBoundsCalls).toHaveLength(0)

      // 0.75x zoom on 320px game column allows shrinking below 320px (240 + 14 - win11Overhead)
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      } as unknown as Electron.Display)
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })
      wm.setGameZoomFactor(0.75)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 254 - win11Overhead, height: 400 })
    } finally {
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
    }
  })

  it('syncs uncompensated Win11 WM_SIZING direct-resize min content width alongside compensated OS minWidth', () => {
    const originalPlatform = process.platform
    const isWin11Host = isWindows11Release(originalPlatform, os.release())
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { wm, win } = setupInlineWindow('win11-direct-resize-min-')
    const displayMock = vi.mocked(screen.getDisplayMatching)
    const winSnapCtrl = (
      wm as unknown as {
        winSnapCtrl: {
          syncDirectResizeMinContentWidth: (w: unknown, minDip: number) => boolean
        }
      }
    ).winSnapCtrl
    const boundsCtrl = (
      wm as unknown as {
        boundsCtrl: { resetForNewWindow: () => void }
      }
    ).boundsCtrl
    // Reset cached dedup state before spying so assertions do not rely on unattached setup calls
    boundsCtrl.resetForNewWindow()
    const syncSpy = vi.spyOn(winSnapCtrl, 'syncDirectResizeMinContentWidth').mockReturnValue(true)
    try {
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1536, height: 816 },
      } as unknown as Electron.Display)
      win.contentExtraW = 1
      win.bounds = { x: 769, y: 0, width: 768, height: 816 }

      // 1.0x 320px GBF column on 1080p@125% (1536px): OS minWidth subtracts 28px (293px) on Win11
      // while direct-resize WM_SIZING floor stays at full 320px content width
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })
      wm.setGameZoomFactor(1)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({
        width: isWin11Host ? 293 : 321,
        height: 400,
      })
      expect(syncSpy).toHaveBeenCalledWith(win, isWin11Host ? 320 : 0)
      const callsAfter1x = syncSpy.mock.calls.length

      // Repeated identical zoom does not re-sync native WM_SIZING floor
      wm.setGameZoomFactor(1)
      expect(syncSpy).toHaveBeenCalledTimes(callsAfter1x)

      // 1.5x zoom (480px <= 512px 1/3 column width) updates both on Win11 and stays deduplicated at 0 elsewhere
      wm.setGameZoomFactor(1.5)
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({
        width: isWin11Host ? 453 : 481,
        height: 400,
      })
      expect(syncSpy.mock.calls.at(-1)).toEqual([win, isWin11Host ? 480 : 0])
      expect(syncSpy).toHaveBeenCalledTimes(isWin11Host ? callsAfter1x + 1 : callsAfter1x)

      // Moving to a narrower 1280px (1080p@150%) display refreshes WM_SIZING floor on WM_EXITSIZEMOVE to 1/3 column width (426px)
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1280, height: 720 },
      } as unknown as Electron.Display)
      const hooks = (win as unknown as { windowMessageHooks: Map<number, () => void> })
        .windowMessageHooks
      hooks.get(0x0232)?.()
      expect(win.setMinimumSizeCalls.at(-1)).toEqual({ width: 422, height: 400 })
      expect(syncSpy.mock.calls.at(-1)).toEqual([win, isWin11Host ? 426 : 0])

      // Modal overlay resets direct-resize floor back to <= 320px
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
        hasModalOverlay: true,
      })
      expect(syncSpy.mock.calls.at(-1)).toEqual([win, isWin11Host ? 320 : 0])
    } finally {
      syncSpy.mockRestore()
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
    }
  })

  it('does not evict or widen a window snapped to a narrow 1/3 slot or 25%|50%|25% center slot on resize settle', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { wm, win, gv } = setupInlineWindow('snap-protect-')
    try {
      const gameWidthBefore = gv.bounds.width

      // 1. Snapped to right 1/3 column (x=1280, w=640, h=1080) while inline target is 880px
      win.bounds = { x: 1280, y: 0, width: 640, height: 1080 }
      win.setBoundsCalls.length = 0
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 1280, y: 0, width: 640, height: 1080 })
      expect(gv.bounds.width).toBe(gameWidthBefore)

      // 2. Snapped to Win11 25%|50%|25% center 50% column (x=480, w=960, h=1080) with collapsed panel
      wm.toggleRightCollapse()
      win.bounds = { x: 480, y: 0, width: 960, height: 1080 }
      win.setBoundsCalls.length = 0
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 480, y: 0, width: 960, height: 1080 })
      expect(gv.bounds.width).toBe(gameWidthBefore)

      // 3. Unmaximized directly into narrow right 1/3 snapped slot (x=1280, w=640) while inline open
      wm.toggleRightCollapse()
      win.bounds = { x: 1280, y: 0, width: 640, height: 1080 }
      win.setBoundsCalls.length = 0
      win.emit('unmaximize')
      vi.advanceTimersByTime(1500)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 1280, y: 0, width: 640, height: 1080 })
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('uses native Win32 IsWindowArranged for arbitrary 3-column divider drags, 1080p clamped middle slots, and immediate un-snap', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const displayMock = vi.mocked(screen.getDisplayMatching)
    const arrangedMock = vi.mocked(queryWinWindowArranged)
    let isNativeArranged: boolean | null = true
    arrangedMock.mockImplementation(() => isNativeArranged)
    displayMock.mockReturnValue({
      workArea: { x: 0, y: 0, width: 2560, height: 1392 },
    } as unknown as Electron.Display)
    const { wm, win } = setupInlineWindow('snap-native-arranged-')
    try {
      wm.toggleRightCollapse()

      // 1. 2560x1392 3-column middle pane across arbitrary Snap Group divider drags -> stays snapped
      win.bounds = { x: 840, y: 0, width: 1000, height: 1391 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 840, y: 0, width: 1000, height: 1391 })

      // 2. 1080p bottom-right wide-center layout (~28%|44%|28%, x=547, width=839) with 320px maintenance page
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1920, height: 1032 },
      } as unknown as Electron.Display)
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })
      win.bounds = { x: 547, y: 0, width: 839, height: 1032 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 547, y: 0, width: 839, height: 1032 })

      // Subsequent metrics update while IsWindowArranged=true must not shrink it either
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(839)

      // 3. Asymmetric Snap Assist middle slot (x=660, width=780) -> stays snapped while arranged
      vi.advanceTimersByTime(2500)
      win.bounds = { x: 660, y: 0, width: 780, height: 1032 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds).toEqual({ x: 660, y: 0, width: 780, height: 1032 })

      // 4. Native IsWindowArranged becomes false (e.g. dragged off edge at full height, or dragged floating)
      //    -> immediately exits snapped state and auto-shrinks to 320px even while still full height
      vi.advanceTimersByTime(2500)
      isNativeArranged = false
      win.bounds = { x: 220, y: 0, width: 740, height: 1032 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(320)

      // 5. Even when geometry still touches screen left edge, native IsWindowArranged=false wins
      vi.advanceTimersByTime(2500)
      win.bounds = { x: 0, y: 0, width: 740, height: 1032 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(320)
    } finally {
      arrangedMock.mockImplementation(() => null)
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('falls back cleanly to geometric snap detection when native IsWindowArranged is unavailable and un-snaps on edge drag', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const displayMock = vi.mocked(screen.getDisplayMatching)
    const arrangedMock = vi.mocked(queryWinWindowArranged)
    arrangedMock.mockReturnValue(null)
    displayMock.mockReturnValue({
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    } as unknown as Electron.Display)
    const { wm, win } = setupInlineWindow('snap-fallback-unlatch-')
    try {
      wm.toggleRightCollapse()

      // 1. Snap to left half -> geometrically snapped, does not auto-shrink
      win.bounds = { x: 0, y: 0, width: 960, height: 1080 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)

      // 2. Drag left border inward at full height -> no sticky latch, auto-shrinks to 480px
      win.bounds = { x: 220, y: 0, width: 740, height: 1080 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(480)

      // 3. Snap to right half, then drag right border inward at full height -> auto-shrinks to 480px
      vi.advanceTimersByTime(2500)
      win.bounds = { x: 960, y: 0, width: 960, height: 1080 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)

      win.bounds = { x: 960, y: 0, width: 740, height: 1080 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(480)
    } finally {
      arrangedMock.mockImplementation(() => null)
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('preserves macOS native edge-tiling and split divider live-resizes while keeping manual floating border drags auto-shrinking', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const displayMock = vi.mocked(screen.getDisplayMatching)
    const liveResizeMock = vi.mocked(queryMacWindowInLiveResize)
    const primaryMouseMock = vi.mocked(isMacPrimaryMouseButtonPressed)
    let macInLiveResize: boolean | null = false
    let primaryMousePressed = false
    liveResizeMock.mockImplementation(() => macInLiveResize)
    primaryMouseMock.mockImplementation(() => primaryMousePressed)
    displayMock.mockReturnValue({
      workArea: { x: 0, y: 30, width: 1440, height: 797 },
    } as unknown as Electron.Display)

    const dir = makeTempDir('mac-native-tiling-')
    const events: Array<{ event: string; data?: Record<string, unknown> }> = []
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: Object.assign(
        (input: { event: string; data?: Record<string, unknown> }) => {
          events.push(input)
        },
        { isEnabled: () => true },
      ),
    })
    const { mainWindow } = wm.createWindows()
    const win = mainWindow as unknown as SnapTestWindow & {
      onSetBounds:
        | ((next: { x: number; y: number; width: number; height: number }) => {
            x: number
            y: number
            width: number
            height: number
          })
        | null
    }
    try {
      wm.setToolPanelAttachmentMode('inline')
      wm.toggleRightCollapse()
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })

      // 1. Round 1 from debug log (seq 78 -> 79 -> 80): macOS native tiling animation sets
      //    inLiveResize=true AFTER mouse-up (primaryMousePressed=false), animates {1000,33,440,797}
      //    -> {999,30,441,797}, defers settle until animation ends, and keeps 441px with 0 setBounds.
      macInLiveResize = true
      primaryMousePressed = false
      win.bounds = { x: 1000, y: 33, width: 440, height: 797 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)

      win.bounds = { x: 999, y: 30, width: 441, height: 797 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls).toHaveLength(0)

      macInLiveResize = false
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(441)

      // 2. Round 2 from debug log (seq 84 -> 85): native tiling snaps to right half {720,30,720,797},
      //    then user holds primary mouse button to drag the split divider to {1096,30,344,797} -> stays 344px.
      vi.advanceTimersByTime(2500)
      macInLiveResize = true
      primaryMousePressed = false
      win.bounds = { x: 720, y: 30, width: 720, height: 797 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(160)
      macInLiveResize = false
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(720)

      macInLiveResize = true
      primaryMousePressed = true
      win.bounds = { x: 1096, y: 30, width: 344, height: 797 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(160)
      expect(win.setBoundsCalls).toHaveLength(0)
      macInLiveResize = false
      primaryMousePressed = false
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(344)

      // 3. Dragging the tiled window off the screen edge into a floating rect exits tiling and shrinks to 320px
      win.bounds = { x: 500, y: 120, width: 344, height: 712 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(320)

      // 4. Manual floating border drag on macOS MacBook (1440x805 workArea, y=30, h=804) with
      //    mouse held (inLiveResize=true, primaryMousePressed=true): defers while dragging,
      //    then auto-shrinks once released (inLiveResize=false, primaryMousePressed=false).
      vi.advanceTimersByTime(2500)
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 30, width: 1440, height: 805 },
      } as unknown as Electron.Display)
      win.bounds = { x: 393, y: 30, width: 480, height: 804 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(320)

      macInLiveResize = true
      primaryMousePressed = true
      win.bounds = { x: 393, y: 30, width: 1046, height: 804 }
      win.setBoundsCalls.length = 0
      win.emit('resize')
      vi.advanceTimersByTime(400)
      expect(win.setBoundsCalls).toHaveLength(0)
      macInLiveResize = false
      primaryMousePressed = false
      vi.advanceTimersByTime(200)
      expect(win.bounds.width).toBe(320)

      // 5. Async external-revert circuit breaker: when queryMacWindowInLiveResize returns null
      //    and window-fit shrinks 364 -> 320, an async revert back to 364 trips external-revert.
      vi.advanceTimersByTime(2500)
      displayMock.mockReturnValue({
        workArea: { x: 0, y: 30, width: 1440, height: 794 },
      } as unknown as Electron.Display)
      macInLiveResize = null
      primaryMousePressed = false
      win.bounds = { x: 1076, y: 30, width: 364, height: 794 }
      win.setBoundsCalls.length = 0
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.setBoundsCalls).toHaveLength(1)
      expect(win.bounds.width).toBe(320)

      // 24ms later OS animation pushes width back to 364 -> trips external-revert, no further setBounds
      vi.advanceTimersByTime(24)
      win.bounds = { x: 1076, y: 30, width: 364, height: 794 }
      win.emit('resize')
      vi.advanceTimersByTime(400)
      expect(win.setBoundsCalls).toHaveLength(1)
      expect(
        events.some(
          (e) =>
            e.event === 'window-fit-loop-guard' && e.data?.reason === 'external-revert',
        ),
      ).toBe(true)
    } finally {
      liveResizeMock.mockImplementation(() => null)
      primaryMouseMock.mockImplementation(() => false)
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('anchors the unchanged right edge when shrinking back from a left-border drag while preserving left-edge anchor on right-border drags', () => {
    vi.useFakeTimers()
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const displayMock = vi.mocked(screen.getDisplayMatching)
    const liveResizeMock = vi.mocked(queryMacWindowInLiveResize)
    const primaryMouseMock = vi.mocked(isMacPrimaryMouseButtonPressed)
    let macInLiveResize = false
    let primaryMousePressed = false
    liveResizeMock.mockImplementation(() => macInLiveResize)
    primaryMouseMock.mockImplementation(() => primaryMousePressed)
    displayMock.mockReturnValue({
      workArea: { x: 0, y: 30, width: 1440, height: 794 },
    } as unknown as Electron.Display)

    const { wm, win } = setupInlineWindow('left-border-anchor-')
    try {
      wm.toggleRightCollapse()
      wm.updateGameMetrics({
        ...GAME_METRICS_480,
        gameWidthPx: 320,
        zoom: 1,
      })

      // Establish floating resting bounds at { x: 628, y: 56, width: 320, height: 650 } (right edge 948)
      win.bounds = { x: 628, y: 56, width: 320, height: 650 }
      win.emit('move')
      win.emit('resize')
      vi.advanceTimersByTime(200)
      expect(win.bounds).toEqual({ x: 628, y: 56, width: 320, height: 650 })

      // 1. Left-border drag leftward (seq 98 from debug log): 1px initial move+resize, then full drag to x=263, w=685
      macInLiveResize = true
      primaryMousePressed = true
      win.bounds = { x: 627, y: 56, width: 321, height: 650 }
      win.emit('move')
      win.emit('resize')
      win.bounds = { x: 263, y: 56, width: 685, height: 650 }
      win.emit('move')
      win.emit('resize')
      macInLiveResize = false
      primaryMousePressed = false
      vi.advanceTimersByTime(200)
      expect(win.bounds).toEqual({ x: 628, y: 56, width: 320, height: 650 })

      // 2. Right-border drag rightward (seq 95 from debug log): x stays 628, width grows to 725 -> returns to 628
      vi.advanceTimersByTime(2500)
      macInLiveResize = true
      primaryMousePressed = true
      win.bounds = { x: 628, y: 56, width: 725, height: 650 }
      win.emit('resize')
      macInLiveResize = false
      primaryMousePressed = false
      vi.advanceTimersByTime(200)
      expect(win.bounds).toEqual({ x: 628, y: 56, width: 320, height: 650 })

      // 3. Pure titlebar move (628 -> 400, width unchanged) followed by right-border drag -> anchors x=400
      vi.advanceTimersByTime(2500)
      win.bounds = { x: 400, y: 56, width: 320, height: 650 }
      win.emit('move')
      macInLiveResize = true
      primaryMousePressed = true
      win.bounds = { x: 400, y: 56, width: 600, height: 650 }
      win.emit('resize')
      macInLiveResize = false
      primaryMousePressed = false
      vi.advanceTimersByTime(200)
      expect(win.bounds).toEqual({ x: 400, y: 56, width: 320, height: 650 })
    } finally {
      liveResizeMock.mockImplementation(() => null)
      primaryMouseMock.mockImplementation(() => false)
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
      vi.useRealTimers()
    }
  })

  it('restores pre-expand floating position and size after inline panel expand & collapse', () => {
    const { wm, win, gv } = setupInlineWindow('inline-restore-floating-')
    try {
      wm.toggleRightCollapse()
      const gameWidthBefore = gv.bounds.width
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }

      // Expand inline panel -> widens to 880 and shifts x left to 1040
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })
      expect(gv.bounds.width).toBe(gameWidthBefore)

      // Collapse inline panel -> restores exact pre-expand x and width
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1400, y: 80, width: 480, height: 820 })
      expect(gv.bounds.width).toBe(gameWidthBefore)
    } finally {
      wm.dispose()
    }
  })

  it('restores snapped narrow slot and negative DWM left inset after inline expand & collapse', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { wm, win } = setupInlineWindow('inline-restore-snapped-')
    try {
      // 1. Snapped narrow right 1/3 column (x=1280, w=640, h=1080)
      wm.toggleRightCollapse()
      win.bounds = { x: 1280, y: 0, width: 640, height: 1080 }

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 0, width: 880, height: 1080 })

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1280, y: 0, width: 640, height: 1080 })

      // 2. DWM negative left frame inset (x=-7, w=654, contentWidth=640, frameExtraW=14)
      win.contentExtraW = 14
      win.bounds = { x: -7, y: 0, width: 654, height: 1039 }
      wm.toggleRightCollapse()
      expect(win.bounds.width).toBe(880 + 14)

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: -7, y: 0, width: 654, height: 1039 })
    } finally {
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
    }
  })

  it('invalidates inline restore snapshot when moved manually or when zoom/mobage/mode changes', () => {
    const { wm, win } = setupInlineWindow('inline-restore-invalidate-')
    try {
      // 1. Manual move while expanded invalidates snapshot
      wm.toggleRightCollapse()
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })

      win.bounds = { x: 500, y: 120, width: 880, height: 820 }
      win.emit('move')
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 500, y: 120, width: 480, height: 820 })

      // 2. Zoom change while expanded invalidates snapshot
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })
      wm.setGameZoomFactor(1)
      wm.toggleRightCollapse()
      expect(win.bounds.x).toBe(1040)

      // 3. Mobage bar toggle while expanded invalidates snapshot
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })
      wm.toggleMobageBar()
      wm.toggleRightCollapse()
      expect(win.bounds.x).toBe(1040)

      // 4. Switching to detached invalidates snapshot
      wm.toggleMobageBar()
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })
      wm.setToolPanelAttachmentMode('detached')
      wm.setToolPanelAttachmentMode('inline')
      wm.toggleRightCollapse()
      expect(win.bounds.x).toBe(1040)
    } finally {
      wm.dispose()
    }
  })

  it('restores pre-expand bounds via setActiveTab/openSidePanel and closeSidePanelForWindowPanel', () => {
    const { wm, win } = setupInlineWindow('inline-restore-tab-apis-')
    try {
      wm.toggleRightCollapse()
      win.bounds = { x: 1400, y: 80, width: 480, height: 820 }

      wm.setActiveTab('settings')
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })

      wm.closeSidePanelForWindowPanel()
      expect(win.bounds).toEqual({ x: 1400, y: 80, width: 480, height: 820 })

      wm.openSidePanel()
      expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 820 })

      wm.closeSidePanelForWindowPanel()
      expect(win.bounds).toEqual({ x: 1400, y: 80, width: 480, height: 820 })
    } finally {
      wm.dispose()
    }
  })

  it('keeps contentHeight drift at 0 across repeated inline expand/collapse cycles under Win32 fractional DPI', () => {
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { wm, win, gv } = setupInlineWindow('inline-restore-dpi-')
    try {
      wm.toggleRightCollapse()
      win.contentExtraH = 1
      win.bounds = { x: 1400, y: 80, width: 480, height: 821 }
      win.onSetBounds = (req) => ({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height + 1,
      })

      const initialGameWidth = gv.bounds.width
      for (let i = 0; i < 4; i += 1) {
        wm.toggleRightCollapse()
        expect(win.bounds).toEqual({ x: 1040, y: 80, width: 880, height: 821 })
        expect(win.getContentSize()[1]).toBe(820)
        expect(gv.bounds.width).toBe(initialGameWidth)

        wm.toggleRightCollapse()
        expect(win.bounds).toEqual({ x: 1400, y: 80, width: 480, height: 821 })
        expect(win.getContentSize()[1]).toBe(820)
        expect(gv.bounds.width).toBe(initialGameWidth)
      }
    } finally {
      win.onSetBounds = null
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
      wm.dispose()
    }
  })

  it('preserves user-parked y coordinate extending past the bottom edge on inline collapse restore', () => {
    const { wm, win } = setupInlineWindow('inline-restore-bottom-edge-')
    try {
      wm.toggleRightCollapse()
      win.bounds = { x: 1400, y: 677, width: 480, height: 820 }

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1040, y: 677, width: 880, height: 820 })

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 1400, y: 677, width: 480, height: 820 })
    } finally {
      wm.dispose()
    }
  })

  it('clamps restored bounds safely back inside workArea when a secondary monitor disconnects', () => {
    const { wm, win } = setupInlineWindow('inline-restore-monitor-disconnect-')
    const displayMock = vi.mocked(screen.getDisplayMatching)
    try {
      wm.toggleRightCollapse()
      win.bounds = { x: 3200, y: 2000, width: 480, height: 600 }
      displayMock.mockReturnValue({
        workArea: { x: 1920, y: 0, width: 1920, height: 2160 },
      } as unknown as Electron.Display)

      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 2960, y: 2000, width: 880, height: 600 })

      displayMock.mockReturnValue({
        workArea: { x: 0, y: 0, width: 1280, height: 720 },
      } as unknown as Electron.Display)
      wm.toggleRightCollapse()
      expect(win.bounds).toEqual({ x: 800, y: 120, width: 480, height: 600 })
    } finally {
      displayMock.mockImplementation(() => ({
        workArea: { x: 0, y: 0, width: 1920, height: 1080 },
      }) as unknown as Electron.Display)
      wm.dispose()
    }
  })

  it('persists keyboard zoom immediately and coalesces a wheel burst into one commit', () => {
    vi.useFakeTimers()
    const { wm, dir } = setupInlineWindow('zoom-commit-')
    const layoutPath = path.join(dir, 'layout.json')
    const ctrl = (
      wm as unknown as {
        gameViewCtrl: {
          handleGameZoomKeyInput(input: unknown): boolean
          setGameZoomFactorDeferred(zoom: number): void
          getGameZoomFactor(): number
          cancelPendingZoomSync(): void
        }
      }
    ).gameViewCtrl

    // Count actual layout writes without replacing the real implementation.
    const persistSpy = vi.fn()
    const persisted = wm as unknown as { savePersistedLayout(): void }
    const realPersist = persisted.savePersistedLayout.bind(wm)
    persisted.savePersistedLayout = () => {
      persistSpy()
      realPersist()
    }

    // Count window re-fits (the "sync window width" half of a zoom commit).
    const fitSpy = vi.fn()
    const boundsCtrl = (
      wm as unknown as {
        boundsCtrl: { syncWindowToLayout(host: unknown, options?: unknown): void }
      }
    ).boundsCtrl
    const realFit = boundsCtrl.syncWindowToLayout.bind(boundsCtrl)
    boundsCtrl.syncWindowToLayout = (host: unknown, options?: unknown) => {
      fitSpy()
      realFit(host, options)
    }

    // Count in-window clip recomputes (the immediate half of a wheel tick).
    const viewSpy = vi.fn()
    const viewBounds = wm as unknown as { updateViewBounds(): void }
    const realUpdateView = viewBounds.updateViewBounds.bind(wm)
    viewBounds.updateViewBounds = () => {
      viewSpy()
      realUpdateView()
    }

    try {
      // --- keyboard: Ctrl+= applies, clips, persists and re-fits synchronously ---
      fs.rmSync(layoutPath, { force: true })
      fitSpy.mockClear()
      expect(ctrl.handleGameZoomKeyInput({ type: 'keyDown', control: true, key: '=' })).toBe(true)
      expect(ctrl.getGameZoomFactor()).toBeCloseTo(1.05, 5)
      expect(persistSpy).toHaveBeenCalled()
      expect(fitSpy).toHaveBeenCalled()
      expect(
        (JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as { gameZoomFactor: number }).gameZoomFactor,
      ).toBeCloseTo(1.05, 5)

      // --- wheel: viewport updates on every tick, persistence + fit happen once ---
      fs.rmSync(layoutPath, { force: true })
      persistSpy.mockClear()
      fitSpy.mockClear()
      viewSpy.mockClear()

      ctrl.setGameZoomFactorDeferred(1.2)
      expect(ctrl.getGameZoomFactor()).toBeCloseTo(1.2, 5)
      // Immediate: the in-window clip is recomputed on the tick itself (no 220ms mismatch)...
      expect(viewSpy).toHaveBeenCalled()
      // ...but the persist + window re-fit are still pending.
      expect(persistSpy).not.toHaveBeenCalled()
      expect(fitSpy).not.toHaveBeenCalled()

      ctrl.setGameZoomFactorDeferred(1.4)
      expect(ctrl.getGameZoomFactor()).toBeCloseTo(1.4, 5)
      expect(persistSpy).not.toHaveBeenCalled()
      expect(fs.existsSync(layoutPath)).toBe(false)

      vi.advanceTimersByTime(220)
      const commitsAfterSettle = persistSpy.mock.calls.length
      expect(commitsAfterSettle).toBeGreaterThan(0)
      expect(fitSpy).toHaveBeenCalled()
      expect(
        (JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as { gameZoomFactor: number }).gameZoomFactor,
      ).toBeCloseTo(1.4, 5)

      // The burst must not re-commit afterwards.
      vi.advanceTimersByTime(2000)
      expect(persistSpy.mock.calls.length).toBe(commitsAfterSettle)

      // --- restart: a fresh manager on the same profile dir restores the committed zoom ---
      const restarted = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
      expect(restarted.getLayoutState().gameZoomFactor).toBeCloseTo(1.4, 5)

      // --- a menu/IPC zoom cancels the pending wheel commit instead of replaying it ---
      persistSpy.mockClear()
      ctrl.setGameZoomFactorDeferred(1.6)
      wm.setGameZoomFactor(1)
      expect(ctrl.getGameZoomFactor()).toBeCloseTo(1, 5)
      const commitsAfterMenu = persistSpy.mock.calls.length
      vi.advanceTimersByTime(500)
      expect(persistSpy.mock.calls.length).toBe(commitsAfterMenu)
      expect(
        (JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as { gameZoomFactor: number }).gameZoomFactor,
      ).toBeCloseTo(1, 5)
    } finally {
      vi.useRealTimers()
      wm.dispose()
    }
  })
})

describe('CompanionWindowManager self-drawn titlebar chrome', () => {
  it('uses hidden titleBarStyle, offsets gameClipView by 34px, and dispatches titlebar actions cleanly', async () => {
    const dir = makeTempDir('companion-titlebar-chrome-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const { COMPANION_TITLE_BAR_HEIGHT } = await import('../../src/main/companionWindow')

    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: '#ec4899',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'dark',
    })

    try {
      companionMgr.open()
      const winRecord = createdCompanionWindows.at(-1)!
      const gameView = createdWebContentsViews.at(-1)!
      const clipView = winRecord.win.contentView.children[0]!

      expect(winRecord.win.ctorOpts.title).toBe('GBF 伴随窗 · 主账号')
      expect(winRecord.win.ctorOpts.titleBarStyle).toBe('hidden')
      expect('titleBarOverlay' in winRecord.win.ctorOpts).toBe(false)
      expect(clipView.bounds.y).toBe(COMPANION_TITLE_BAR_HEIGHT)

      const titlebarWc = winRecord.win.webContents as unknown as Electron.WebContents
      const gameWc = gameView.webContents as unknown as Electron.WebContents
      expect(companionMgr.ownsWebContents(titlebarWc)).toBe(true)
      expect(companionMgr.isAliveGameWebContents(titlebarWc)).toBe(false)
      expect(companionMgr.isAliveGameWebContents(gameWc)).toBe(true)

      const initialState = companionMgr.getTitlebarStateBySender(titlebarWc)
      expect(initialState).toMatchObject({
        theme: 'dark',
        language: 'zh',
        title: '伴随窗 · 主账号',
        profileColor: '#ec4899',
        isMuted: false,
        isMaximized: false,
      })

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'reload' })
      expect(gameView.webContents.reloadCalls).toBe(1)

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'toggleMute' })
      expect(companionMgr.getTitlebarStateBySender(titlebarWc)?.isMuted).toBe(true)

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'toggleMaximize' })
      expect(winRecord.win.maximizeCalls).toBe(1)
      expect(companionMgr.getTitlebarStateBySender(titlebarWc)?.isMaximized).toBe(true)

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'toggleMaximize' })
      expect(winRecord.win.unmaximizeCalls).toBe(1)
      expect(companionMgr.getTitlebarStateBySender(titlebarWc)?.isMaximized).toBe(false)

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'minimize' })
      expect(winRecord.win.minimizeCalls).toBe(1)

      companionMgr.handleTitlebarAction(titlebarWc, { action: 'close' })
      expect(winRecord.win.closeCalls).toBe(1)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })
})

describe('External browsing companion window sizing and GBF restore', () => {
  function createCompanionMgr(
    dir: string,
    dockManager: WindowDockManager,
    anchorWindow?: InstanceType<typeof MockBrowserWindow>,
  ) {
    return new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      ...(anchorWindow ? { getAnchorWindow: () => anchorWindow as unknown as Electron.BaseWindow } : {}),
    })
  }

  it('opens external URL companion windows floating at 960px without polluting dock-state.json', () => {
    const dir = makeTempDir('ext-companion-no-dock-pollution-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 800, y: 100, width: 480, height: 780 })
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)
    const companionMgr = createCompanionMgr(dir, dockManager, anchor)

    try {
      // Establish a narrow docked placement for companion:1 first, then close it
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'right' })
      const firstWin = createdCompanionWindows.at(-1)!
      expect(firstWin.win.bounds.width).toBe(360)
      firstWin.win.close()

      const savedBeforeExternal = dockManager.getState().placements['companion:1']
      expect(savedBeforeExternal).toMatchObject({
        dockSide: 'right',
        bounds: expect.objectContaining({ width: 360 }),
      })

      // Opening an external URL opens floating at 960px and leaves saved GBF placement untouched
      const extSummary = companionMgr.open({ url: 'https://bbs.nga.cn/thread.php' })
      const extWin = createdCompanionWindows.at(-1)!
      expect(extSummary?.dockSide).toBe('none')
      expect(extWin.win.bounds.width).toBe(960)
      expect(dockManager.getState().placements['companion:1']).toEqual(savedBeforeExternal)

      extWin.win.close()

      // Subsequent GBF companion open still restores the saved 360px right-docked placement
      const gbfSummary = companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const nextGbfWin = createdCompanionWindows.at(-1)!
      expect(gbfSummary?.dockSide).toBe('right')
      expect(nextGbfWin.win.bounds.width).toBe(360)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('expands edge-aligned docked companion windows at full workArea height and restores GBF width', () => {
    const dir = makeTempDir('ext-companion-docked-edge-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 360, y: 0, width: 480, height: 1080 })
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)
    const companionMgr = createCompanionMgr(dir, dockManager, anchor)

    try {
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'left' })
      const winRecord = createdCompanionWindows.at(-1)!
      const gameView = createdWebContentsViews.at(-1)!
      // Newly opened docked companion aligns to full-height snapped anchor flush against left edge
      expect(winRecord.win.bounds).toEqual({ x: 0, y: 0, width: 360, height: 1080 })

      // Edge-aligned full-height docked companion must still auto-fit GBF width via syncWindowFitWidth
      companionMgr.handleGameMetrics(gameView.webContents as unknown as Electron.WebContents, {
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      expect(winRecord.win.bounds.width).toBe(480)
      expect(dockManager.getWindowDesiredSize('companion:1')?.width).toBe(480)

      // Reset to 360 before external-page expansion check so restore target stays 360
      winRecord.win.bounds = { x: 0, y: 0, width: 360, height: 1080 }
      dockManager.syncWindowSize('companion:1', { width: 360 })

      // Docked full-height window must still expand for external URL and restore GBF width
      gameView.webContents.emit('did-navigate', {}, 'https://bbs.nga.cn/thread.php')
      expect(winRecord.win.bounds.width).toBe(960)
      expect(dockManager.getWindowDesiredSize('companion:1')?.width).toBe(960)

      gameView.webContents.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest/assist')
      expect(winRecord.win.bounds.width).toBe(360)
      expect(dockManager.getWindowDesiredSize('companion:1')?.width).toBe(360)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('auto-matches snapped anchor height on open, resists DPI width-fit drift, locks for window lifetime on manual resize, re-snaps, and re-aligns on reopen', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('companion-auto-height-e2e-')
    fs.writeFileSync(
      path.join(dir, 'dock-state.json'),
      JSON.stringify({
        toolPanelMode: 'right',
        tarouPopupMode: 'none',
        profileWindowMode: 'none',
        companionMode: 'right',
        placements: {
          'companion:1': {
            windowKey: 'companion:1',
            kind: 'companion',
            dockSide: 'right',
            bounds: { x: 480, y: 100, width: 360, height: 780 },
            customHeight: true,
            updatedAt: 1,
          },
        },
      }),
      'utf8',
    )

    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 0, y: 0, width: 480, height: 1080 })
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)
    const companionMgr = createCompanionMgr(dir, dockManager, anchor)

    try {
      // Docked open always aligns to snapped anchor height (1080), ignoring legacy/stale customHeight
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const firstWin = createdCompanionWindows.at(-1)!
      const firstGameView = createdWebContentsViews.at(-1)!
      expect(firstWin.win.bounds).toEqual({ x: 480, y: 0, width: 360, height: 1080 })

      // Simulate Win32 fractional-DPI +1px height inflation during syncWindowFitWidth (360 -> 480)
      firstWin.win.onSetBounds = (req) => ({
        x: req.x,
        y: req.y,
        width: req.width,
        height: req.height + 1,
      })
      companionMgr.handleGameMetrics(firstGameView.webContents as unknown as Electron.WebContents, {
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 480,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })
      firstWin.win.onSetBounds = null
      vi.advanceTimersByTime(150)

      expect(dockManager.getWindowDesiredSize('companion:1')).toEqual({ width: 480, height: 1080 })

      // Main window height change still tracks cleanly
      anchor.bounds = { x: 0, y: 60, width: 480, height: 900 }
      anchor.emit('resize')
      expect(firstWin.win.bounds.height).toBe(900)

      // Manual user height drag locks height for the current window lifetime
      firstWin.win.bounds = { ...firstWin.win.bounds, height: 680 }
      firstWin.win.emit('resize')
      vi.advanceTimersByTime(150)
      anchor.bounds = { x: 0, y: 0, width: 480, height: 1080 }
      anchor.emit('resize')
      expect(firstWin.win.bounds.height).toBe(680)

      // User drags height back within <=8px of 1080 -> re-snaps to 1080 and resumes following anchor
      firstWin.win.bounds = { ...firstWin.win.bounds, height: 1074 }
      firstWin.win.emit('resize')
      vi.advanceTimersByTime(150)
      expect(firstWin.win.bounds.height).toBe(1080)

      anchor.bounds = { x: 0, y: 40, width: 480, height: 920 }
      anchor.emit('resize')
      expect(firstWin.win.bounds.height).toBe(920)

      // Manual resize again, close companion:1, snap anchor to 1080 -> reopened companion:1 aligns to 1080
      firstWin.win.bounds = { ...firstWin.win.bounds, height: 680 }
      firstWin.win.emit('resize')
      vi.advanceTimersByTime(150)
      firstWin.win.close()

      anchor.bounds = { x: 0, y: 0, width: 480, height: 1080 }
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const secondWin = createdCompanionWindows.at(-1)!
      expect(secondWin.win.bounds.height).toBe(1080)

      anchor.bounds = { x: 0, y: 40, width: 480, height: 920 }
      anchor.emit('resize')
      expect(secondWin.win.bounds.height).toBe(920)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
      vi.useRealTimers()
    }
  })

  it('preserves Windows DWM negative left inset when restoring floating companion windows', () => {
    const dir = makeTempDir('ext-companion-dwm-inset-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = createCompanionMgr(dir, dockManager)

    try {
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'none' })
      const winRecord = createdCompanionWindows.at(-1)!
      const gameView = createdWebContentsViews.at(-1)!
      winRecord.win.contentExtraW = 14
      winRecord.win.bounds = { x: -7, y: 100, width: 374, height: 780 }

      gameView.webContents.emit('did-navigate', {}, 'https://bbs.nga.cn/thread.php')
      expect(winRecord.win.bounds).toEqual({ x: -7, y: 100, width: 974, height: 780 })

      gameView.webContents.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest/assist')
      expect(winRecord.win.bounds).toEqual({ x: -7, y: 100, width: 374, height: 780 })
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('invalidates restore on manual resize and leaves auth, maximized, and floating snapped companions unchanged', () => {
    const dir = makeTempDir('ext-companion-guards-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = createCompanionMgr(dir, dockManager)

    try {
      // Narrow GBF companion -> auth URL does not expand, external expands, manual resize cancels restore
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'none' })
      const c1 = createdCompanionWindows.at(-1)!
      const c1GameView = createdWebContentsViews.at(-1)!
      const baseCalls = c1.setBoundsCalls.length
      c1GameView.webContents.emit('did-navigate', {}, 'https://connect.mobage.jp/login')
      c1GameView.webContents.emit('did-navigate', {}, 'https://id.gree.net/login')
      expect(c1.setBoundsCalls.length).toBe(baseCalls)
      expect(c1.win.bounds.width).toBe(360)

      c1GameView.webContents.emit('did-navigate', {}, 'https://gbf.wiki/Main_Page')
      expect(c1.win.bounds.width).toBe(960)
      c1.win.bounds = { ...c1.win.bounds, width: 1080 }
      c1.win.emit('resize')
      c1GameView.webContents.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#mypage')
      expect(c1.win.bounds.width).toBe(1080)

      // Maximized companion is skipped
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'none' })
      const c2 = createdCompanionWindows.at(-1)!
      const c2GameView = createdWebContentsViews.at(-1)!
      c2.win.maximized = true
      const c2Calls = c2.setBoundsCalls.length
      c2GameView.webContents.emit('did-navigate', {}, 'https://bbs.nga.cn/thread.php')
      expect(c2.setBoundsCalls.length).toBe(c2Calls)

      // Floating OS-snapped companion is skipped (half-screen snap on 1440x900 applies on both Windows and macOS)
      const displayMock = vi.mocked(screen.getDisplayMatching)
      displayMock.mockImplementation(
        () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) as unknown as Electron.Display,
      )
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'none' })
      const c3 = createdCompanionWindows.at(-1)!
      const c3GameView = createdWebContentsViews.at(-1)!
      c3.win.bounds = { x: 0, y: 0, width: 720, height: 900 }
      const c3Calls = c3.setBoundsCalls.length
      c3GameView.webContents.emit('did-navigate', {}, 'https://bbs.nga.cn/thread.php')
      expect(c3.setBoundsCalls.length).toBe(c3Calls)
    } finally {
      vi.mocked(screen.getDisplayMatching).mockImplementation(
        () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) as unknown as Electron.Display,
      )
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('uses 1.0 standard zoom for external URLs instead of inheriting high GBF zoom', () => {
    const dir = makeTempDir('ext-companion-zoom-isolation-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultZoomFactor: () => 1.75,
    })

    try {
      const extSummary = companionMgr.open({ url: 'https://bbs.nga.cn/thread.php' })
      const extView = createdWebContentsViews.at(-1)!
      expect(extSummary?.zoomFactor).toBe(1)
      expect(extView.webContents.getZoomFactor()).toBe(1)

      const gbfSummary = companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const gbfView = createdWebContentsViews.at(-1)!
      expect(gbfSummary?.zoomFactor).toBe(1.75)
      expect(gbfView.webContents.getZoomFactor()).toBe(1.75)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('centers external companion windows on the active anchor monitor and adapts height for small laptop and portrait screens', () => {
    const dir = makeTempDir('ext-companion-multimonitor-dpi-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const anchor = new MockBrowserWindow({ x: 400, y: 100, width: 480, height: 780 })
    dockManager.setAnchorWindow(anchor as unknown as Electron.BaseWindow)
    const companionMgr = createCompanionMgr(dir, dockManager, anchor)
    const displayMock = vi.mocked(screen.getDisplayMatching)

    try {
      // Save historical GBF companion:1 placement on Monitor 1 (0..1920)
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist', dockSide: 'none' })
      const m1GbfWin = createdCompanionWindows.at(-1)!
      m1GbfWin.win.bounds = { x: 120, y: 120, width: 360, height: 780 }
      m1GbfWin.win.emit('move')
      m1GbfWin.win.close()

      // Move anchor to Monitor 2 (1920..4480) -> external URL must center on Monitor 2 without touching Monitor 1 saved placement
      anchor.bounds = { x: 2000, y: 80, width: 480, height: 820 }
      displayMock.mockImplementation((b) =>
        b && b.x >= 1920
          ? ({ workArea: { x: 1920, y: 0, width: 2560, height: 1400 } } as unknown as Electron.Display)
          : ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } } as unknown as Electron.Display),
      )

      const savedBeforeM2 = { ...dockManager.getState().placements['companion:1'] }
      companionMgr.open({ url: 'https://bbs.nga.cn/thread.php' })
      const m2ExtWin = createdCompanionWindows.at(-1)!
      expect(m2ExtWin.win.bounds).toEqual({
        x: 1920 + (2560 - 960) / 2,
        y: (1400 - 780) / 2,
        width: 960,
        height: 780,
      })
      expect(dockManager.getState().placements['companion:1']).toEqual(savedBeforeM2)
      m2ExtWin.win.close()

      // Small laptop display (e.g. 1080p @ 150% = 1280x680 DIP) uses 85% height (578px) with vertical breathing room
      displayMock.mockImplementation(
        () => ({ workArea: { x: 0, y: 0, width: 1280, height: 680 } }) as unknown as Electron.Display,
      )
      companionMgr.open({ url: 'https://bbs.nga.cn/thread.php' })
      const laptopWin = createdCompanionWindows.at(-1)!
      expect(laptopWin.win.bounds).toEqual({
        x: (1280 - 960) / 2,
        y: (680 - 578) / 2,
        width: 960,
        height: 578,
      })
      laptopWin.win.close()

      // Portrait display (864x1504 DIP) clamps width to workArea.width and caps height at 780
      displayMock.mockImplementation(
        () => ({ workArea: { x: 0, y: 0, width: 864, height: 1504 } }) as unknown as Electron.Display,
      )
      companionMgr.open({ url: 'https://bbs.nga.cn/thread.php' })
      const portraitWin = createdCompanionWindows.at(-1)!
      expect(portraitWin.win.bounds).toEqual({
        x: 0,
        y: (1504 - 780) / 2,
        width: 864,
        height: 780,
      })
    } finally {
      displayMock.mockImplementation(
        () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) as unknown as Electron.Display,
      )
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('mutes, detaches, and destroys child gameView WebContents when closing companion window or calling closeAll', () => {
    const dir = makeTempDir('ext-companion-close-destroy-wc-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = createCompanionMgr(dir, dockManager)

    try {
      companionMgr.open({ url: 'https://www.bilibili.com/video/BV1XaCgzVEDy/' })
      const w1 = createdCompanionWindows.at(-1)!
      const v1 = createdWebContentsViews.at(-1)!
      const clipView1 = w1.win.contentView.children[0]!
      expect(clipView1.children).toContain(v1)
      expect(v1.webContents.isDestroyed()).toBe(false)
      expect(v1.webContents.isAudioMuted()).toBe(false)

      // Mutes as soon as close starts, then detaches & destroys WebContents on closed
      w1.win.emit('close')
      expect(v1.webContents.isAudioMuted()).toBe(true)

      w1.win.close()
      expect(v1.webContents.isDestroyed()).toBe(true)
      expect(clipView1.children).not.toContain(v1)

      // closeAll() also mutes and destroys all open companion WebContents
      companionMgr.open({ url: 'https://www.bilibili.com/video/BV1XaCgzVEDy/?p=2' })
      const w2 = createdCompanionWindows.at(-1)!
      const v2 = createdWebContentsViews.at(-1)!
      const clipView2 = w2.win.contentView.children[0]!
      expect(v2.webContents.isDestroyed()).toBe(false)

      companionMgr.closeAll()
      expect(v2.webContents.isAudioMuted()).toBe(true)
      expect(v2.webContents.isDestroyed()).toBe(true)
      expect(clipView2.children).not.toContain(v2)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('mutes, detaches, and destroys main gameView and macOS shellView WebContents when WindowManager disposes or closes', () => {
    // 1. win32 mainWindow.close() -> closed -> dispose() destroys gameView.webContents
    const dirWin = makeTempDir('ext-main-close-destroy-wc-')
    const wmWin = new WindowManager({ profileDataDir: dirWin, preloadDir: dirWin, rendererDir: dirWin })
    try {
      const { mainWindow, gameView } = wmWin.createWindows()
      const gvWc = gameView.webContents as unknown as {
        isDestroyed: () => boolean
        isAudioMuted: () => boolean
      }
      expect(gvWc.isDestroyed()).toBe(false)
      expect(gvWc.isAudioMuted()).toBe(false)

      mainWindow.close()
      expect(gvWc.isAudioMuted()).toBe(true)
      expect(gvWc.isDestroyed()).toBe(true)
      expect(wmWin.getGameView()).toBeNull()
    } finally {
      wmWin.dispose()
    }

    // 2. darwin wm.dispose() also detaches and destroys macOS shellView.webContents
    const originalPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const dirMac = makeTempDir('ext-mac-dispose-destroy-wc-')
    const wmMac = new WindowManager({ profileDataDir: dirMac, preloadDir: dirMac, rendererDir: dirMac })
    try {
      const { mainWindow, gameView } = wmMac.createWindows()
      const macWin = mainWindow as unknown as { contentView: { children: unknown[] } }
      const shellWc = wmMac.getShellWebContents() as unknown as {
        isDestroyed: () => boolean
      } | null
      const gvWc = gameView.webContents as unknown as {
        isDestroyed: () => boolean
        isAudioMuted: () => boolean
      }
      expect(shellWc).not.toBeNull()
      expect(shellWc!.isDestroyed()).toBe(false)
      expect(gvWc.isDestroyed()).toBe(false)

      wmMac.dispose()
      expect(gvWc.isAudioMuted()).toBe(true)
      expect(gvWc.isDestroyed()).toBe(true)
      expect(shellWc!.isDestroyed()).toBe(true)
      expect(macWin.contentView.children).toHaveLength(0)
    } finally {
      wmMac.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })

  it('toggles current external site in quick sites list and syncs companion titlebar star state', () => {
    const dir = makeTempDir('ext-companion-quick-site-toggle-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const quickSites: Array<{ id: string; title: string; url: string }> = []
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getAddressBarVisible: () => true,
      getAddressBarQuickSites: () => quickSites,
      toggleAddressBarQuickSite: ({ url, title }) => {
        const idx = quickSites.findIndex((s) => s.url === url)
        if (idx !== -1) {
          quickSites.splice(idx, 1)
          return { added: false }
        }
        quickSites.push({ id: `site-${quickSites.length + 1}`, title: title || url, url })
        return { added: true }
      },
    })

    try {
      companionMgr.open({ url: 'https://gbf.wiki/Main_Page' })
      const extWin = createdCompanionWindows.at(-1)!
      const extGameView = createdWebContentsViews.at(-1)!
      extGameView.webContents.urlOverride = 'https://gbf.wiki/Main_Page'
      extGameView.webContents.emit('did-navigate', {}, 'https://gbf.wiki/Main_Page')
      const winWc = extWin.win.webContents as unknown as {
        sentMessages: Array<{ channel: string; payload: unknown }>
      }
      const sender = extWin.win.webContents as unknown as Electron.WebContents

      expect(companionMgr.getTitlebarStateBySender(sender)).toMatchObject({
        currentUrl: 'https://gbf.wiki/Main_Page',
        isCurrentUrlQuickSite: false,
      })

      companionMgr.handleTitlebarAction(sender, { action: 'toggleQuickSite' })
      expect(quickSites).toHaveLength(1)
      expect(companionMgr.getTitlebarStateBySender(sender)).toMatchObject({
        isCurrentUrlQuickSite: true,
      })
      expect(
        winWc.sentMessages.some(
          (m) =>
            m.channel === 'companionTitlebar:state' &&
            (m.payload as { isCurrentUrlQuickSite?: boolean }).isCurrentUrlQuickSite === true,
        ),
      ).toBe(true)

      companionMgr.handleTitlebarAction(sender, { action: 'toggleQuickSite' })
      expect(quickSites).toHaveLength(0)
      expect(companionMgr.getTitlebarStateBySender(sender)?.isCurrentUrlQuickSite).toBe(false)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })

  it('toggles main window always-on-top via built-in shortcut with toast feedback and respects onboarding guard', () => {
    const dir = makeTempDir()
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const toasts: Array<{ title: string; message: string }> = []
    wm.setOnToastNotification((payload) => {
      toasts.push(payload)
    })

    const { gameView } = wm.createWindows()
    const gameWc = gameView.webContents as unknown as {
      emit: (e: string, ...args: unknown[]) => void
    }
    const shortcutInput =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 't', code: 'KeyT', meta: true, control: false, alt: false, shift: false }
        : { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: false }

    // Onboarding suppresses the always-on-top shortcut (both before-input-event and menu/panel dispatch)
    wm.setOnboardingActive(true)
    const preventDuringOnboarding = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventDuringOnboarding }, shortcutInput)
    expect(preventDuringOnboarding).not.toHaveBeenCalled()
    expect(wm.getLayoutState().alwaysOnTop).toBe(false)
    wm.toggleAlwaysOnTop({ fromShortcut: true })
    expect(wm.getLayoutState().alwaysOnTop).toBe(false)
    expect(toasts).toHaveLength(0)

    // After onboarding, shortcut toggles always-on-top on and shows enabled toast
    wm.setOnboardingActive(false)
    const preventOn = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventOn }, shortcutInput)
    expect(preventOn).toHaveBeenCalledTimes(1)
    expect(wm.getLayoutState().alwaysOnTop).toBe(true)
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.alwaysOnTopToastTitle'),
      message: translate('zh', 'menus.toolbar.alwaysOnTopEnabledToast', {
        shortcut: getAlwaysOnTopShortcutLabel(process.platform, { compact: true }),
      }),
    })

    // Pressing again toggles off and shows disabled toast
    const preventOff = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventOff }, shortcutInput)
    expect(preventOff).toHaveBeenCalledTimes(1)
    expect(wm.getLayoutState().alwaysOnTop).toBe(false)
    expect(toasts.at(-1)).toEqual({
      title: translate('zh', 'menus.toolbar.alwaysOnTopToastTitle'),
      message: translate('zh', 'menus.toolbar.alwaysOnTopDisabledToast'),
    })

    // Direct UI button toggle does not emit a redundant toast
    const toastCountBeforeClick = toasts.length
    wm.toggleAlwaysOnTop()
    expect(wm.getLayoutState().alwaysOnTop).toBe(true)
    expect(toasts).toHaveLength(toastCountBeforeClick)

    wm.dispose()
  })

  it('restores 100% window opacity via built-in shortcut across onboarding, unfocused-only config, and companion windows', () => {
    const dir = makeTempDir()
    let configuredOpacity = 0.05
    let onlyWhenUnfocused = false
    const setWindowOpacity = vi.fn((opacity: number) => {
      configuredOpacity = opacity
      return { windowOpacity: configuredOpacity, windowOpacityOnlyWhenUnfocused: onlyWhenUnfocused }
    })
    const fakeAppSettingsManager = {
      getSettings: () => ({
        windowOpacity: configuredOpacity,
        windowOpacityOnlyWhenUnfocused: onlyWhenUnfocused,
      }),
      setWindowOpacity,
    } as unknown as import('@main/appSettingsManager').AppSettingsManager

    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      appSettingsManager: fakeAppSettingsManager,
      initialWindowOpacity: configuredOpacity,
    })
    const toasts: Array<{ title: string; message: string }> = []
    wm.setOnToastNotification((payload) => {
      toasts.push(payload)
    })

    const { gameView } = wm.createWindows()
    const gameWc = gameView.webContents as unknown as {
      emit: (e: string, ...args: unknown[]) => void
    }
    const shortcutInput =
      process.platform === 'darwin'
        ? { type: 'keyDown', key: 'O', code: 'KeyO', meta: true, shift: true, control: false, alt: false }
        : { type: 'keyDown', key: 'O', code: 'KeyO', control: true, shift: true, meta: false, alt: false }

    // Must work even during onboarding so users at 5% opacity can always recover visibility
    wm.setOnboardingActive(true)
    const preventFirst = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventFirst }, shortcutInput)
    expect(preventFirst).toHaveBeenCalledTimes(1)
    expect(setWindowOpacity).toHaveBeenCalledWith(1)
    expect(configuredOpacity).toBe(1)
    expect(toasts).toEqual([
      {
        title: translate('zh', 'menus.toolbar.windowOpacityToastTitle'),
        message: translate('zh', 'menus.toolbar.windowOpacityRestoredToast'),
      },
    ])

    // Pressing again when already 100% stays silent without redundant writes or toasts
    const preventNoop = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventNoop }, shortcutInput)
    expect(preventNoop).toHaveBeenCalledTimes(1)
    expect(setWindowOpacity).toHaveBeenCalledTimes(1)
    expect(toasts).toHaveLength(1)

    // With "only when unfocused" enabled and configured opacity < 100%, shortcut resets configured value too
    configuredOpacity = 0.25
    onlyWhenUnfocused = true
    wm.setOnboardingActive(false)
    const preventUnfocusedMode = vi.fn()
    gameWc.emit('before-input-event', { preventDefault: preventUnfocusedMode }, shortcutInput)
    expect(preventUnfocusedMode).toHaveBeenCalledTimes(1)
    expect(setWindowOpacity).toHaveBeenCalledTimes(2)
    expect(configuredOpacity).toBe(1)
    expect(toasts).toHaveLength(2)

    // Companion window titlebar and game view forward the shortcut to onResetWindowOpacity
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const onCompanionResetOpacity = vi.fn()
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: 'default',
        name: '主账号',
        partition: 'persist:gbf-game',
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: 'persist:gbf-game',
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultGameEntry: () => 'web',
      getTheme: () => 'light',
      getLanguage: () => 'zh',
      onResetWindowOpacity: onCompanionResetOpacity,
    })

    try {
      companionMgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const compEntry = createdCompanionWindows.at(-1)!
      const compGameView = createdWebContentsViews.at(-1)!
      const preventTitlebar = vi.fn()
      ;(compEntry.win.webContents as unknown as { emit: (e: string, ...args: unknown[]) => void }).emit(
        'before-input-event',
        { preventDefault: preventTitlebar },
        shortcutInput,
      )
      expect(preventTitlebar).toHaveBeenCalledTimes(1)
      expect(onCompanionResetOpacity).toHaveBeenCalledTimes(1)

      const preventGame = vi.fn()
      ;(compGameView.webContents as unknown as { emit: (e: string, ...args: unknown[]) => void }).emit(
        'before-input-event',
        { preventDefault: preventGame },
        shortcutInput,
      )
      expect(preventGame).toHaveBeenCalledTimes(1)
      expect(onCompanionResetOpacity).toHaveBeenCalledTimes(2)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
      wm.dispose()
    }
  })

  it('toggles companion window always-on-top via shortcut, titlebar action, menu item, and focused command', () => {
    const dir = makeTempDir()
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: 'default',
        name: '主账号',
        partition: 'persist:gbf-game',
        color: '#38bdf8',
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: 'persist:gbf-game',
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultGameEntry: () => 'web',
      getDefaultAlwaysOnTop: () => false,
      getTheme: () => 'light',
      getLanguage: () => 'zh',
    })

    try {
      companionMgr.open({ url: 'https://gbf.wiki/Main_Page' })
      const compEntry = createdCompanionWindows.at(-1)!
      const compGameView = createdWebContentsViews.at(-1)!
      const sender = compEntry.win.webContents as unknown as Electron.WebContents
      const shortcutInput =
        process.platform === 'darwin'
          ? { type: 'keyDown', key: 't', code: 'KeyT', meta: true, control: false, alt: false, shift: false }
          : { type: 'keyDown', key: 't', code: 'KeyT', alt: true, control: false, meta: false, shift: false }

      expect(companionMgr.getTitlebarStateBySender(sender)?.alwaysOnTop).toBe(false)

      // Shortcut in companion gameView enables always-on-top
      const preventGame = vi.fn()
      compGameView.webContents.emit('before-input-event', { preventDefault: preventGame }, shortcutInput)
      expect(preventGame).toHaveBeenCalledTimes(1)
      expect(compEntry.win.isAlwaysOnTop()).toBe(true)
      expect(companionMgr.getTitlebarStateBySender(sender)?.alwaysOnTop).toBe(true)

      // Titlebar pin click disables always-on-top
      companionMgr.handleTitlebarAction(sender, { action: 'toggleAlwaysOnTop' })
      expect(compEntry.win.isAlwaysOnTop()).toBe(false)
      expect(companionMgr.getTitlebarStateBySender(sender)?.alwaysOnTop).toBe(false)

      // Focused window command (macOS Window menu Cmd+T) re-enables always-on-top
      expect(
        companionMgr.handleFocusedWindowCommand(
          compEntry.win as unknown as Electron.BrowserWindow,
          'toggleAlwaysOnTop',
        ),
      ).toBe(true)
      expect(compEntry.win.isAlwaysOnTop()).toBe(true)

      // Companion more menu includes active unpin always-on-top item with platform shortcut
      const menuMock = vi.mocked(Menu.buildFromTemplate)
      menuMock.mockClear()
      companionMgr.handleTitlebarAction(sender, { action: 'popupMenu', anchorX: 80 })
      const template = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
      const pinMenuItem = template.find(
        (item) =>
          item.label ===
          translate('zh', 'menus.toolbar.unpinAlwaysOnTop', {
            shortcut: getAlwaysOnTopShortcutLabel(process.platform),
          }),
      )
      expect(pinMenuItem).toBeDefined()
      expect(pinMenuItem?.type).toBeUndefined()
      pinMenuItem?.click?.({} as never, undefined, {} as never)
      expect(compEntry.win.isAlwaysOnTop()).toBe(false)
    } finally {
      companionMgr.closeAll()
      dockManager.dispose()
    }
  })
})

describe('CompanionWindowManager external page title and favicon', () => {
  const DEFAULT_PROFILE = {
    id: DEFAULT_PROFILE_ID,
    name: DEFAULT_PROFILE_NAME,
    partition: DEFAULT_PROFILE_PARTITION,
    color: '#38bdf8',
    isDefault: true,
    isRunning: true,
    createdAt: 0,
  }

  function createManager(
    dir: string,
    dockManager: WindowDockManager,
    extra: {
      profile?: typeof DEFAULT_PROFILE
      getFaviconDataUrl?: (url: string) => string | null
      resolvePageFavicon?: (
        pageUrl: string,
        favicons: readonly string[],
        session?: Electron.Session | null,
      ) => Promise<string | null>
    } = {},
  ) {
    return new CompanionWindowManager({
      profile: extra.profile ?? DEFAULT_PROFILE,
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getLanguage: () => 'zh',
      getTheme: () => 'light',
      ...(extra.getFaviconDataUrl ? { getFaviconDataUrl: extra.getFaviconDataUrl } : {}),
      ...(extra.resolvePageFavicon ? { resolvePageFavicon: extra.resolvePageFavicon } : {}),
    })
  }

  /** Companion window + its game/titlebar webContents, with the URL the page reports. */
  function openExternal(
    mgr: CompanionWindowManager,
    url: string,
  ): {
    win: InstanceType<typeof MockBrowserWindow>
    gameWc: {
      urlOverride: string | null
      emit: (event: string, ...args: unknown[]) => boolean
    }
    titlebarWc: Electron.WebContents
  } {
    mgr.open({ url })
    const record = createdCompanionWindows.at(-1)!
    const view = createdWebContentsViews.at(-1)!
    const gameWc = view.webContents as unknown as {
      urlOverride: string | null
      emit: (event: string, ...args: unknown[]) => boolean
    }
    gameWc.urlOverride = url
    return {
      win: record.win,
      gameWc,
      titlebarWc: record.win.webContents as unknown as Electron.WebContents,
    }
  }

  it('opens an external companion window with the host label, and GBF windows unchanged', () => {
    const dir = makeTempDir('companion-ext-title-init-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      mgr.open({ url: 'https://gbf.wiki/Main_Page' })
      expect(createdCompanionWindows.at(-1)!.win.ctorOpts.title).toBe('gbf.wiki')

      mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      expect(createdCompanionWindows.at(-1)!.win.ctorOpts.title).toBe('GBF 伴随窗 · 主账号')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('prefills the titlebar icon from the memory cache when opening a saved site', () => {
    const dir = makeTempDir('companion-ext-title-prefill-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager, {
      getFaviconDataUrl: (url) =>
        url.includes('gbf.wiki') ? 'data:image/png;base64,cached' : null,
    })

    try {
      const { titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      expect(mgr.getTitlebarStateBySender(titlebarWc)?.pageFaviconDataUrl).toBe(
        'data:image/png;base64,cached',
      )

      mgr.open({ url: 'https://game.granbluefantasy.jp/#quest/assist' })
      const gbfTitlebar = createdCompanionWindows.at(-1)!.win.webContents as unknown as Electron.WebContents
      expect(mgr.getTitlebarStateBySender(gbfTitlebar)?.pageFaviconDataUrl).toBeNull()
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('mirrors page-title-updated into the OS title and the titlebar, falling back to the host label', () => {
    const dir = makeTempDir('companion-ext-title-sync-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      const { win, gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      vi.useFakeTimers()
      try {
        gameWc.emit('page-title-updated', {}, '  碧蓝幻想中文维基\u0000- 灰机wiki ', true)
        expect(win.title).toBe('碧蓝幻想中文维基 - 灰机wiki')
        expect(mgr.getTitlebarStateBySender(titlebarWc)).toMatchObject({
          title: '碧蓝幻想中文维基 - 灰机wiki',
          titleTooltip: '碧蓝幻想中文维基 - 灰机wiki',
        })
        vi.advanceTimersByTime(120)

        // `explicitSet === false` means the title was derived from the URL: show the host instead.
        gameWc.emit('page-title-updated', {}, 'https://gbf.wiki/Main_Page', false)
        expect(win.title).toBe('gbf.wiki')
        expect(mgr.getTitlebarStateBySender(titlebarWc)?.title).toBe('gbf.wiki')
      } finally {
        vi.useRealTimers()
      }

      // GBF-family documents never contribute a title.
      gameWc.urlOverride = 'https://game.granbluefantasy.jp/#quest/assist'
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest/assist')
      expect(win.title).toBe('GBF 伴随窗 · 主账号')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('throttles a burst of title updates with a leading + trailing edge', () => {
    const dir = makeTempDir('companion-ext-title-throttle-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      const { win, gameWc } = openExternal(mgr, 'https://timer.test/page')
      vi.useFakeTimers()
      try {
        gameWc.emit('page-title-updated', {}, 'tick 1', true)
        expect(win.title).toBe('tick 1')

        gameWc.emit('page-title-updated', {}, 'tick 2', true)
        gameWc.emit('page-title-updated', {}, 'tick 3', true)
        // Inside the 120ms window the burst is coalesced, not applied one by one.
        expect(win.title).toBe('tick 1')

        vi.advanceTimersByTime(120)
        expect(win.title).toBe('tick 3')
      } finally {
        vi.useRealTimers()
      }
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('drops a favicon that resolves after the window navigated to another origin', async () => {
    const dir = makeTempDir('companion-ext-favicon-race-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const resolvers: Array<(value: string | null) => void> = []
    const mgr = createManager(dir, dockManager, {
      resolvePageFavicon: () => new Promise<string | null>((resolve) => resolvers.push(resolve)),
    })

    try {
      const { gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      gameWc.emit('page-favicon-updated', {}, ['https://gbf.wiki/icon.png'])
      await Promise.resolve()

      // The page is replaced before the icon arrives: the late result must not be applied.
      gameWc.urlOverride = 'https://kamigame.jp/granblue/'
      gameWc.emit('did-navigate', {}, 'https://kamigame.jp/granblue/')
      resolvers[0]?.('data:image/png;base64,stale')
      await Promise.resolve()
      await Promise.resolve()

      expect(mgr.getTitlebarStateBySender(titlebarWc)?.pageFaviconDataUrl).toBeNull()
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('applies a resolved favicon for the page that is still on screen', async () => {
    const dir = makeTempDir('companion-ext-favicon-apply-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager, {
      resolvePageFavicon: async () => 'data:image/png;base64,fresh',
    })

    try {
      const { gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      gameWc.emit('page-favicon-updated', {}, ['https://gbf.wiki/icon.png'])
      await Promise.resolve()
      await Promise.resolve()

      expect(mgr.getTitlebarStateBySender(titlebarWc)?.pageFaviconDataUrl).toBe(
        'data:image/png;base64,fresh',
      )
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('keeps the icon across same-origin navigation and clears it when returning to GBF', () => {
    const dir = makeTempDir('companion-ext-favicon-nav-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager, {
      // Only the entry page has a cached icon, so a naive "always ask the cache" implementation
      // would drop the icon on the same-origin hop and fail the assertion below.
      getFaviconDataUrl: (url) =>
        url.includes('Main_Page') ? 'data:image/png;base64,kept' : null,
    })

    try {
      const { win, gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      expect(mgr.getTitlebarStateBySender(titlebarWc)?.pageFaviconDataUrl).toBe(
        'data:image/png;base64,kept',
      )

      // Same origin: the icon survives without a round trip (no flicker between wiki pages).
      gameWc.urlOverride = 'https://gbf.wiki/Other_Page'
      gameWc.emit('did-navigate', {}, 'https://gbf.wiki/Other_Page')
      expect(mgr.getTitlebarStateBySender(titlebarWc)?.pageFaviconDataUrl).toBe(
        'data:image/png;base64,kept',
      )

      // Back to the game: branded title, no page icon.
      gameWc.urlOverride = 'https://game.granbluefantasy.jp/#quest/assist'
      gameWc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest/assist')
      expect(win.title).toBe('GBF 伴随窗 · 主账号')
      expect(mgr.getTitlebarStateBySender(titlebarWc)).toMatchObject({
        title: '伴随窗 · 主账号',
        pageFaviconDataUrl: null,
      })
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('keeps the external title through language/profile syncs and labels non-default accounts', () => {
    const dir = makeTempDir('companion-ext-title-profile-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      const { win, gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.wiki/Main_Page')
      gameWc.emit('page-title-updated', {}, 'GBF Wiki', true)
      expect(win.title).toBe('GBF Wiki')

      // Switching the UI language must not reset a window that is sitting on an external page.
      mgr.syncLanguage()
      expect(win.title).toBe('GBF Wiki')

      mgr.setProfile({ ...DEFAULT_PROFILE, name: '小号', isDefault: false })
      expect(win.title).toBe('GBF Wiki · 小号')
      expect(mgr.getTitlebarStateBySender(titlebarWc)).toMatchObject({
        title: 'GBF Wiki',
        titleTooltip: 'GBF Wiki · 小号',
      })

      // The non-default suffix also applies to the loading placeholder.
      gameWc.emit('did-navigate', {}, 'https://gbf.wiki/Main_Page')
      expect(win.title).toBe('gbf.wiki · 小号')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })

  it('recovers the saved history title on BFCache did-navigate without waiting for page-title-updated', () => {
    const dir = makeTempDir('companion-ext-bfcache-title-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const mgr = createManager(dir, dockManager)

    try {
      const { win, gameWc, titlebarWc } = openExternal(mgr, 'https://gbf.huijiwiki.com/wiki/PageB')
      const wcWithHistory = gameWc as unknown as {
        navigationHistory?: {
          getActiveIndex: () => number
          getEntryAtIndex: (idx: number) => { url: string; title: string } | undefined
        }
      }
      wcWithHistory.navigationHistory = {
        getActiveIndex: () => 0,
        getEntryAtIndex: () => ({
          url: 'https://gbf.huijiwiki.com/wiki/PageA',
          title: 'Page A - 灰机wiki',
        }),
      }

      gameWc.urlOverride = 'https://gbf.huijiwiki.com/wiki/PageA'
      gameWc.emit('did-navigate', {}, 'https://gbf.huijiwiki.com/wiki/PageA')
      expect(win.title).toBe('Page A - 灰机wiki')
      expect(mgr.getTitlebarStateBySender(titlebarWc)?.title).toBe('Page A - 灰机wiki')

      // URL-shaped placeholder titles in history entries are ignored in favour of the host label.
      wcWithHistory.navigationHistory = {
        getActiveIndex: () => 0,
        getEntryAtIndex: () => ({
          url: 'https://gbf.wiki/No_Title_Page',
          title: 'gbf.wiki/No_Title_Page',
        }),
      }
      gameWc.urlOverride = 'https://gbf.wiki/No_Title_Page'
      gameWc.emit('did-navigate', {}, 'https://gbf.wiki/No_Title_Page')
      expect(win.title).toBe('gbf.wiki')
    } finally {
      mgr.closeAll()
      dockManager.dispose()
    }
  })
})

describe('WindowManager main window title for external pages', () => {
  it('shows the page title in the OS title and restores the branded title on GBF', () => {
    const dir = makeTempDir('wm-main-title-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
      const wc = (gameView as unknown as { webContents: { emit: (event: string, ...args: unknown[]) => boolean } })
        .webContents

      expect(win.title).toBe('GBF Accelerator Browser')

      wc.emit('did-navigate', {}, 'https://gbf.wiki/Main_Page')
      expect(win.title).toBe('gbf.wiki - GBF Accelerator Browser')

      wc.emit('page-title-updated', {}, '碧蓝幻想中文维基 - 灰机wiki', true)
      expect(win.title).toBe('碧蓝幻想中文维基 - 灰机wiki - GBF Accelerator Browser')

      wc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest/assist')
      expect(win.title).toBe('GBF Accelerator Browser')

      // A GBF document title never leaks into the branded window title.
      wc.emit('page-title-updated', {}, 'Granblue Fantasy', true)
      expect(win.title).toBe('GBF Accelerator Browser')
    } finally {
      wm.dispose()
    }
  })

  it('clears the title throttle timer on navigation and recovers BFCache history titles', () => {
    const dir = makeTempDir('wm-main-title-nav-reset-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })

    try {
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
      const wc = (
        gameView as unknown as {
          webContents: {
            emit: (event: string, ...args: unknown[]) => boolean
            navigationHistory?: {
              getActiveIndex: () => number
              getEntryAtIndex: (idx: number) => { url: string; title: string } | undefined
            }
          }
        }
      ).webContents

      vi.useFakeTimers()
      try {
        wc.emit('did-navigate', {}, 'https://site-a.test/page')
        wc.emit('page-title-updated', {}, 'Site A Tick 1', true)
        wc.emit('page-title-updated', {}, 'Site A Tick 2', true)
        expect(win.title).toBe('Site A Tick 1 - GBF Accelerator Browser')

        // Navigating to Site B mid-throttle cancels Site A's cooldown so Site B's first title
        // applies immediately (leading edge) instead of waiting for Site A's 120ms timer.
        wc.emit('did-navigate', {}, 'https://site-b.test/page')
        expect(win.title).toBe('site-b.test - GBF Accelerator Browser')

        // Omitting explicitSet (undefined) matches companionWindow (`explicitSet !== false`).
        wc.emit('page-title-updated', {}, 'Site B Immediate')
        expect(win.title).toBe('Site B Immediate - GBF Accelerator Browser')

        // BFCache restore via navigationHistory recovers the title immediately on did-navigate.
        wc.navigationHistory = {
          getActiveIndex: () => 0,
          getEntryAtIndex: () => ({
            url: 'https://site-a.test/page',
            title: 'Site A Restored',
          }),
        }
        wc.emit('did-navigate', {}, 'https://site-a.test/page')
        expect(win.title).toBe('Site A Restored - GBF Accelerator Browser')
      } finally {
        vi.useRealTimers()
      }
    } finally {
      wm.dispose()
    }
  })
})

describe('Non-game viewport metrics guard', () => {
  const MINIGAME_URL = 'https://minigame.granbluefantasy.com/event/revival016/minigame.html'
  const GBF_CLIPPED_METRICS = {
    hasGameColumn: true,
    hasMobageBar: true,
    leftOffsetPx: 64,
    gameWidthPx: 480,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.5,
  }
  const MINIGAME_CENTERED_METRICS = {
    hasGameColumn: true,
    hasMobageBar: true,
    leftOffsetPx: 416,
    gameWidthPx: 448,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.4,
  }

  it('resets clipping on navigation to minigame.granbluefantasy.com, ignores incoming metrics there, and restores clipping on return for both main and companion windows', () => {
    const dir = makeTempDir('wm-minigame-metrics-guard-')
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const dockManager = new WindowDockManager({ profileDataDir: dir })

    try {
      const { mainWindow, gameView } = wm.createWindows()
      const win = mainWindow as unknown as InstanceType<typeof MockBrowserWindow>
      const gameWc = gameView.webContents as unknown as {
        emit: (event: string, ...args: unknown[]) => boolean
      }
      const gameViewMock = gameView as unknown as InstanceType<typeof MockWebContentsView>

      // Main window: establish an active clipped GBF viewport first (x = -64, width = 480).
      wm.updateGameMetrics(GBF_CLIPPED_METRICS)
      expect(win.bounds.width).toBe(480)
      expect(gameViewMock.bounds.x).toBe(-64)

      // Navigating to minigame resets clipping back to unclipped full-view (x = 0).
      gameWc.emit('did-navigate', {}, MINIGAME_URL)
      expect(gameViewMock.bounds.x).toBe(0)
      const mainWidthOnMinigame = win.bounds.width
      win.setBoundsCalls.length = 0

      // Any late/unexpected game-column metrics on the minigame host must be ignored.
      wm.updateGameMetrics(MINIGAME_CENTERED_METRICS)
      expect(win.setBoundsCalls).toHaveLength(0)
      expect(win.bounds.width).toBe(mainWidthOnMinigame)
      expect(gameViewMock.bounds.x).toBe(0)

      // Returning to a real GBF host (e.g. steam.granbluefantasy.com) restores viewport fitting.
      gameWc.emit('did-navigate', {}, 'https://steam.granbluefantasy.com/#mypage')
      wm.updateGameMetrics({ ...GBF_CLIPPED_METRICS, hasMobageBar: false, leftOffsetPx: 0, gameWidthPx: 520 })
      expect(win.bounds.width).toBe(520)

      // Companion window: test both game -> minigame -> game transition and direct minigame open.
      const companionMgr = new CompanionWindowManager({
        profile: {
          id: DEFAULT_PROFILE_ID,
          name: DEFAULT_PROFILE_NAME,
          partition: DEFAULT_PROFILE_PARTITION,
          color: DEFAULT_PROFILE_COLOR,
          isDefault: true,
          isRunning: true,
          createdAt: 0,
        },
        partition: DEFAULT_PROFILE_PARTITION,
        preloadDir: dir,
        rendererDir: dir,
        dockManager,
      })
      try {
        companionMgr.open({ url: 'https://game.granbluefantasy.jp/#mypage' })
        const companionWin = createdCompanionWindows.at(-1)!
        const companionGameView = createdWebContentsViews.at(-1)!

        expect(
          companionMgr.handleGameMetrics(
            companionGameView.webContents as unknown as Electron.WebContents,
            GBF_CLIPPED_METRICS,
          ),
        ).toBe(true)
        expect(companionWin.setBoundsCalls.at(-1)?.width).toBe(480)
        expect(companionGameView.bounds.x).toBe(-64)

        companionGameView.webContents.emit('did-navigate', {}, MINIGAME_URL)
        expect(companionGameView.bounds.x).toBe(0)
        companionWin.setBoundsCalls.length = 0

        expect(
          companionMgr.handleGameMetrics(
            companionGameView.webContents as unknown as Electron.WebContents,
            MINIGAME_CENTERED_METRICS,
          ),
        ).toBe(true)
        expect(companionWin.setBoundsCalls).toHaveLength(0)
        expect(companionGameView.bounds.x).toBe(0)

        companionGameView.webContents.emit(
          'did-navigate',
          {},
          'https://steam.granbluefantasy.com/#mypage',
        )
        expect(
          companionMgr.handleGameMetrics(
            companionGameView.webContents as unknown as Electron.WebContents,
            { ...GBF_CLIPPED_METRICS, hasMobageBar: false, leftOffsetPx: 0, gameWidthPx: 520 },
          ),
        ).toBe(true)
        expect(companionWin.setBoundsCalls.at(-1)?.width).toBe(520)

        // Direct open on minigame URL also ignores metrics immediately.
        companionMgr.open({ url: MINIGAME_URL })
        const directMinigameWin = createdCompanionWindows.at(-1)!
        const directMinigameView = createdWebContentsViews.at(-1)!
        directMinigameWin.setBoundsCalls.length = 0
        expect(
          companionMgr.handleGameMetrics(
            directMinigameView.webContents as unknown as Electron.WebContents,
            MINIGAME_CENTERED_METRICS,
          ),
        ).toBe(true)
        expect(directMinigameWin.setBoundsCalls).toHaveLength(0)
        expect(directMinigameView.bounds.x).toBe(0)
      } finally {
        companionMgr.closeAll()
      }
    } finally {
      wm.dispose()
    }
  })

  it('refreshes bounds on display-metrics-changed, commits zoom when closing, and force-ends native drag on collapse', () => {
    const dir = makeTempDir('wm-display-metrics-')
    const screenMod = screen as unknown as {
      listeners?: Map<string, Set<() => void>>
      on?: (ev: string, cb: () => void) => void
      removeListener?: (ev: string, cb: () => void) => void
    }
    const listeners = new Map<string, Set<() => void>>()
    screenMod.on = vi.fn((ev: string, cb: () => void) => {
      let set = listeners.get(ev)
      if (!set) {
        set = new Set()
        listeners.set(ev, set)
      }
      set.add(cb)
    })
    screenMod.removeListener = vi.fn((ev: string, cb: () => void) => {
      listeners.get(ev)?.delete(cb)
    })

    const onDisplayMetricsChanged = vi.fn()
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      onDisplayMetricsChanged,
    })

    try {
      const { mainWindow } = wm.createWindows()
      const winMock = mainWindow as unknown as {
        setMinimumSizeCalls: Array<{ width: number; height: number }>
      }
      const prevCalls = winMock.setMinimumSizeCalls.length
      for (const cb of listeners.get('display-metrics-changed') ?? []) {
        cb()
      }
      expect(onDisplayMetricsChanged).toHaveBeenCalledTimes(1)
      expect(winMock.setMinimumSizeCalls.length).toBeGreaterThan(prevCalls)

      // Force-ends native Win32 drag on panel collapse instead of leaving activeMainWindowDrag wedged
      wm.setToolPanelAttachmentMode('inline')
      wm.toggleImmersiveMode()
      ;(wm as unknown as {
        activeMainWindowDrag: { startCursor: { x: number; y: number }; startBounds: Rectangle; canMove: boolean; moved: boolean; nativeDrag: boolean } | null
      }).activeMainWindowDrag = {
        startCursor: { x: 100, y: 100 },
        startBounds: { x: 100, y: 100, width: 600, height: 800 },
        canMove: true,
        moved: true,
        nativeDrag: true,
      }
      wm.toggleRightCollapse()
      expect((wm as unknown as { activeMainWindowDrag: unknown }).activeMainWindowDrag).toBeNull()

      // commitZoomLayout still persists new zoom when isClosing is true
      ;(wm as unknown as { isClosing: boolean }).isClosing = true
      wm.setGameZoomFactor(1.25)
      const persisted = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
        gameZoomFactor?: number
      }
      expect(persisted.gameZoomFactor).toBe(1.25)
    } finally {
      wm.dispose()
      expect(listeners.get('display-metrics-changed')?.size ?? 0).toBe(0)
      expect(listeners.get('display-removed')?.size ?? 0).toBe(0)
      delete screenMod.on
      delete screenMod.removeListener
    }
  })

  it('applies pull-down top chrome tiers (0/1/2) without altering Win11 maximize hit-rect or game width, and clamps on ultra-short windows', () => {
    const dir = makeTempDir()
    const syncRectSpy = vi.spyOn(WinSnapMaximizeController.prototype, 'syncRect')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    try {
      const { mainWindow } = wm.createWindows()
      const winMock = mainWindow as unknown as {
        bounds: Rectangle
        setSizeCalls: Array<{ width: number; height: number }>
      }
      winMock.bounds = { x: 100, y: 50, width: 960, height: 1000 }
      wm.setToolPanelAttachmentMode('inline')
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      const views = createdWebContentsViews
      const gameViewCtrl = (wm as unknown as {
        gameViewCtrl: {
          getLastClipBounds: () => Rectangle | null
          lastGameBounds: Rectangle | null
        }
      }).gameViewCtrl
      const baselineWidth = gameViewCtrl.lastGameBounds?.width
      expect(baselineWidth).toBeGreaterThan(0)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(34)

      const updateInlinePanelSpy = vi.spyOn(
        wm as unknown as {
          updateInlineToolPanelBounds: (
            w: number,
            h: number,
            topBarHeight: number,
            rightW: number,
          ) => void
        },
        'updateInlineToolPanelBounds',
      )

      // 1. Tier 1 (+ address bar): shifts clipBounds.y & inlineToolPanelView to 68 while Win11 syncRect keeps 34
      syncRectSpy.mockClear()
      updateInlinePanelSpy.mockClear()
      wm.setTopChromeTier(1)
      expect(wm.getLayoutState().topChromeTier).toBe(1)
      expect(wm.getEffectiveTopBarHeight()).toBe(68)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(68)
      expect(gameViewCtrl.lastGameBounds?.width).toBe(baselineWidth)
      expect(updateInlinePanelSpy.mock.calls.at(-1)?.[2]).toBe(68)
      if (process.platform !== 'darwin') {
        expect(wm.getInlineToolPanelBounds()?.y).toBe(68)
      }
      expect(syncRectSpy).toHaveBeenCalled()
      expect(syncRectSpy.mock.calls.at(-1)?.[1]?.topBarHeight).toBe(34)
      expect(views.length).toBeGreaterThan(0)

      // 2. Tier 2 (+ bookmark bar): shifts clipBounds.y & inlineToolPanelView to 100 while Win11 syncRect still keeps 34
      syncRectSpy.mockClear()
      updateInlinePanelSpy.mockClear()
      wm.setTopChromeTier(2)
      expect(wm.getLayoutState().topChromeTier).toBe(2)
      expect(wm.getEffectiveTopBarHeight()).toBe(100)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(100)
      expect(gameViewCtrl.lastGameBounds?.width).toBe(baselineWidth)
      expect(updateInlinePanelSpy.mock.calls.at(-1)?.[2]).toBe(100)
      if (process.platform !== 'darwin') {
        expect(wm.getInlineToolPanelBounds()?.y).toBe(100)
      }
      expect(syncRectSpy.mock.calls.at(-1)?.[1]?.topBarHeight).toBe(34)

      // 3. Ultra-short window (200px height) gracefully clamps Tier 2 -> Tier 1 (68px)
      winMock.bounds = { x: 100, y: 50, width: 960, height: 200 }
      wm.updateViewBounds()
      expect(wm.getLayoutState().topChromeTier).toBe(1)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(68)

      // 4. Tier 0 restores 34px compact chrome
      winMock.bounds = { x: 100, y: 50, width: 960, height: 1000 }
      wm.setTopChromeTier(0)
      expect(wm.getLayoutState().topChromeTier).toBe(0)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(34)

      // 5. Swapping order to bookmarks-first gives 66px at Tier 1 and accurate popup anchor Ys
      wm.setTopChromeOrder('bookmarks-first')
      wm.setTopChromeTier(1)
      expect(wm.getLayoutState().topChromeOrder).toBe('bookmarks-first')
      expect(wm.getEffectiveTopBarHeight()).toBe(66)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(66)
      expect(wm.getTopBookmarkBarBottomY()).toBe(66)
      expect(wm.getTopAddressBarBottomY()).toBe(34)

      wm.setTopChromeTier(2)
      expect(wm.getEffectiveTopBarHeight()).toBe(100)
      expect(wm.getTopBookmarkBarBottomY()).toBe(66)
      expect(wm.getTopAddressBarBottomY()).toBe(100)

      wm.setTopChromeOrder('address-first')
      expect(wm.getTopAddressBarBottomY()).toBe(68)
      expect(wm.getTopBookmarkBarBottomY()).toBe(100)
    } finally {
      syncRectSpy.mockRestore()
      wm.dispose()
    }
  })

  it('animates top chrome tier transitions cleanly without resizing gameBounds mid-flight, and supports live drag preview', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    try {
      const { mainWindow } = wm.createWindows()
      const winMock = mainWindow as unknown as {
        bounds: Rectangle
      }
      winMock.bounds = { x: 100, y: 50, width: 960, height: 1000 }
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 320,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
      })

      const gameViewCtrl = (wm as unknown as {
        gameViewCtrl: {
          getLastClipBounds: () => Rectangle | null
          getGameView: () => { setBounds: (rect: Rectangle) => void } | null
          lastGameBounds: Rectangle | null
        }
      }).gameViewCtrl
      const gameView = gameViewCtrl.getGameView()!
      const gameSetBoundsSpy = vi.spyOn(gameView, 'setBounds')
      const shellWc = wm.getShellWebContents() as unknown as {
        sentMessages: Array<{ channel: string; payload: unknown }>
      }
      const baselineGameHeight = gameViewCtrl.lastGameBounds?.height
      const baselineGameWidth = gameViewCtrl.lastGameBounds?.width

      // 1. Expand 0 -> 2 with animation: clipBounds.y smoothly moves 34 -> 100 while gameBounds stays pinned until settle
      shellWc.sentMessages = []
      gameSetBoundsSpy.mockClear()
      wm.setTopChromeTier(2, { animate: true })

      const motionEventsAfterStart = shellWc.sentMessages.filter(
        (m) => m.channel === 'layout:topChromeMotion',
      )
      expect(motionEventsAfterStart).toEqual([
        { channel: 'layout:topChromeMotion', payload: { extraHeight: 0, animating: true } },
      ])

      vi.advanceTimersByTime(64)
      const midClipY = gameViewCtrl.getLastClipBounds()?.y ?? 0
      expect(midClipY).toBeGreaterThan(34)
      expect(midClipY).toBeLessThan(100)
      expect(gameViewCtrl.lastGameBounds?.height).toBe(baselineGameHeight)
      expect(gameViewCtrl.lastGameBounds?.width).toBe(baselineGameWidth)
      expect(gameSetBoundsSpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(320)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(100)
      expect(gameViewCtrl.lastGameBounds?.height).toBe(900)
      expect(gameSetBoundsSpy).toHaveBeenCalledTimes(1)
      const settleMsg = shellWc.sentMessages
        .filter((m) => m.channel === 'layout:topChromeMotion')
        .at(-1)
      expect(settleMsg).toEqual({
        channel: 'layout:topChromeMotion',
        payload: { extraHeight: null, animating: false },
      })

      // 2. Collapse 2 -> 0 with animation: gameBounds shrinks once at frame 0, then 0 resizes during intermediate frames & settle
      shellWc.sentMessages = []
      gameSetBoundsSpy.mockClear()
      wm.setTopChromeTier(0, { animate: true })
      expect(gameSetBoundsSpy).toHaveBeenCalledTimes(1)
      expect(gameViewCtrl.lastGameBounds?.height).toBe(966)

      gameSetBoundsSpy.mockClear()
      vi.advanceTimersByTime(500)
      expect(gameSetBoundsSpy).not.toHaveBeenCalled()
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(34)

      // 3. Live drag preview moves clipBounds.y immediately without changing gameWidth, and animates back on cancel/release
      wm.setTopChromeDragPreview(24)
      expect(wm.getLayoutState().topChromeTier).toBe(0)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(58)
      expect(gameViewCtrl.lastGameBounds?.width).toBe(baselineGameWidth)

      wm.setTopChromeDragPreview(null, { animateBack: true })
      vi.advanceTimersByTime(320)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(34)

      // 4. Tier-1 order swap (34px <-> 32px) settles immediately without flashing a 2px animation
      wm.setTopChromeTier(1, { animate: false })
      shellWc.sentMessages = []
      wm.setTopChromeOrder('bookmarks-first', { animate: true })
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(66)
      expect(
        shellWc.sentMessages.filter(
          (m) => m.channel === 'layout:topChromeMotion' && (m.payload as { animating?: boolean })?.animating,
        ),
      ).toHaveLength(0)

      // 5. syncTopChromeLayout handles simultaneous order + tier updates atomically
      shellWc.sentMessages = []
      wm.syncTopChromeLayout('address-first', 2, { animate: true })
      vi.advanceTimersByTime(320)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(100)
      expect(wm.getLayoutState().topChromeOrder).toBe('address-first')
      expect(wm.getLayoutState().topChromeTier).toBe(2)

      // 6. Onboarding cancels any active top-chrome animation immediately
      wm.setTopChromeTier(0, { animate: false })
      wm.setTopChromeTier(2, { animate: true })
      wm.setOnboardingActive(true)
      const cancelMsg = shellWc.sentMessages
        .filter((m) => m.channel === 'layout:topChromeMotion')
        .at(-1)
      expect(cancelMsg).toEqual({
        channel: 'layout:topChromeMotion',
        payload: { extraHeight: null, animating: false },
      })
    } finally {
      vi.useRealTimers()
      wm.dispose()
    }
  })

  it('skips Windows 1px gameView.setBounds nudge during motionTick frames in both main and companion windows', () => {
    vi.useFakeTimers()
    const origPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const dir = makeTempDir('win32-top-chrome-motion-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultTopChromeTier: () => 0,
      getDefaultTopChromeOrder: () => 'address-first',
    })

    try {
      const { mainWindow } = wm.createWindows()
      const winMock = mainWindow as unknown as { bounds: Rectangle }
      winMock.bounds = { x: 100, y: 50, width: 960, height: 1000 }
      wm.updateViewBounds()

      const gameViewCtrl = (
        wm as unknown as {
          gameViewCtrl: {
            getLastClipBounds: () => Rectangle | null
            getGameView: () => { setBounds: (rect: Rectangle) => void } | null
          }
        }
      ).gameViewCtrl
      const mainSetBoundsSpy = vi.spyOn(gameViewCtrl.getGameView()!, 'setBounds')

      mainSetBoundsSpy.mockClear()
      wm.setTopChromeTier(2, { animate: true })
      vi.advanceTimersByTime(64)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBeGreaterThan(34)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBeLessThan(100)
      expect(mainSetBoundsSpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(320)
      expect(gameViewCtrl.getLastClipBounds()?.y).toBe(100)
      expect(mainSetBoundsSpy).toHaveBeenCalledTimes(1)

      // Companion window on win32 also performs 0 gameView.setBounds calls during motionTick
      const compStartIdx = createdCompanionWindows.length
      const viewStartIdx = createdWebContentsViews.length
      companionMgr.open()
      const winRecord = createdCompanionWindows[compStartIdx]!
      const compGameView = createdWebContentsViews[viewStartIdx]!
      const compClipView = winRecord.win.contentView.children[0]!
      const compSetBoundsSpy = vi.spyOn(compGameView, 'setBounds')
      compSetBoundsSpy.mockClear()

      companionMgr.handleTitlebarAction(winRecord.win.webContents as never, {
        action: 'setTopChromeTier',
        tier: 2,
      })
      vi.advanceTimersByTime(64)
      expect(compClipView.bounds.y).toBeGreaterThan(34)
      expect(compClipView.bounds.y).toBeLessThan(100)
      expect(compSetBoundsSpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(320)
      expect(compClipView.bounds.y).toBe(100)
      expect(compSetBoundsSpy).toHaveBeenCalledTimes(1)
    } finally {
      companionMgr.closeAll()
      wm.dispose()
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true })
      vi.useRealTimers()
    }
  })

  it('inherits main top chrome defaults in GBF companion windows, syncs main updates with animation, and supports per-window overrides', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('companion-top-chrome-')
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const syncRectSpy = vi.spyOn(WinSnapMaximizeController.prototype, 'syncRect')
    let defaultTier: 0 | 1 | 2 = 1
    let defaultOrder: 'address-first' | 'bookmarks-first' = 'bookmarks-first'

    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
      getDefaultTopChromeTier: () => defaultTier,
      getDefaultTopChromeOrder: () => defaultOrder,
    })

    try {
      companionMgr.open()
      const winRecord = createdCompanionWindows[0]!
      const gameView = createdWebContentsViews[0]!
      const clipView = winRecord.win.contentView.children[0]!
      // Inherits bookmarks-first + Tier 1 -> 34 + 32 = 66px
      expect(clipView.bounds.y).toBe(66)
      expect(syncRectSpy.mock.calls.at(-1)?.[1]?.topBarHeight).toBe(34)

      const initialTitlebarState = (
        companionMgr as unknown as {
          getTitlebarStateBySender: (wc: unknown) => {
            topChromeTier?: number
            topChromeOrder?: string
          } | null
        }
      ).getTitlebarStateBySender(winRecord.win.webContents as never)
      expect(initialTitlebarState?.topChromeTier).toBe(1)
      expect(initialTitlebarState?.topChromeOrder).toBe('bookmarks-first')

      // Updating main settings animates companion window smoothly while pinning gameView height
      defaultTier = 2
      defaultOrder = 'address-first'
      const setBoundsSpy = vi.spyOn(gameView, 'setBounds')
      setBoundsSpy.mockClear()
      companionMgr.syncTopChromeSettings({ animate: true })

      vi.advanceTimersByTime(64)
      expect(clipView.bounds.y).toBeGreaterThan(66)
      expect(clipView.bounds.y).toBeLessThan(100)
      expect(setBoundsSpy).not.toHaveBeenCalled()

      vi.advanceTimersByTime(320)
      expect(clipView.bounds.y).toBe(100)
      expect(setBoundsSpy).toHaveBeenCalledTimes(1)

      // Per-window override via companion titlebar action works independently without breaking external windows
      const winSent = (
        winRecord.win.webContents as unknown as {
          sentMessages?: Array<{ channel: string; payload: { bookmarks?: unknown[] } }>
        }
      ).sentMessages
      if (winSent) winSent.length = 0
      companionMgr.handleTitlebarAction(winRecord.win.webContents as never, {
        action: 'setTopChromeTier',
        tier: 0,
      })
      vi.advanceTimersByTime(320)
      expect(clipView.bounds.y).toBe(34)
      if (winSent) {
        const statePushes = winSent.filter((m) => m.channel === 'companionTitlebar:state')
        expect(statePushes.length).toBeGreaterThan(0)
        // Unchanged bookmarks must not be re-cloned on routine titlebar state pushes
        expect(statePushes.every((m) => m.payload.bookmarks === undefined)).toBe(true)

        winSent.length = 0
        companionMgr.syncBookmarks()
        const bookmarkPush = winSent.find((m) => m.channel === 'companionTitlebar:state')
        expect(Array.isArray(bookmarkPush?.payload.bookmarks)).toBe(true)
      }
    } finally {
      syncRectSpy.mockRestore()
      companionMgr.closeAll()
      vi.useRealTimers()
    }
  })

  it('does not squash gameClipView/gameView to 1x1 when updateViewBounds runs while minimized during Boss Key restore', () => {
    const dir = makeTempDir('bosskey-min-view-bounds-')
    const origPlatform = process.platform
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const wm = new WindowManager({
      userDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })

    try {
      const { mainWindow } = wm.createWindows()
      const mainWin = mainWindow as unknown as {
        isMinimized: () => boolean
        minimize: () => void
        restore: () => void
        getContentSize: () => [number, number]
        contentView: { children: Array<{ bounds: Rectangle }> }
      }
      const mainClipView = mainWin.contentView.children[0]!
      const mainGameView = wm.getGameView() as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
      }
      const initialMainClip = { ...mainClipView.bounds }
      const initialMainGame = { ...mainGameView.bounds }
      expect(initialMainClip.width).toBeGreaterThan(100)
      expect(initialMainClip.height).toBeGreaterThan(100)

      // Simulate Win32 minimized behavior: getContentSize() returns [0, 0] while minimized,
      // and taskbar restore() restores bounds without emitting a 'resize' event.
      const origMainGetContentSize = mainWin.getContentSize.bind(mainWin)
      mainWin.getContentSize = () => (mainWin.isMinimized() ? [0, 0] : origMainGetContentSize())

      mainWin.minimize()
      wm.hideForBossKey(true)
      wm.restoreFromBossKey()
      expect(mainWin.isMinimized()).toBe(true)
      expect(mainClipView.bounds).toEqual(initialMainClip)
      expect(mainGameView.bounds).toEqual(initialMainGame)

      // Taskbar restore without 'resize' keeps full game view bounds intact
      mainWin.restore()
      expect(mainWin.isMinimized()).toBe(false)
      expect(mainClipView.bounds).toEqual(initialMainClip)
      expect(mainGameView.bounds).toEqual(initialMainGame)
    } finally {
      wm.dispose()
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true })
    }
  })

  it('keeps inline getSidePanelInfo mounted while hidden during collapse or tab switch so extension contexts stay alive', () => {
    const dir = makeTempDir('inline-sidepanel-context-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    try {
      wm.createWindows()
      wm.setToolPanelAttachmentMode('inline')
      wm.mountPrimarySidePanel('chrome-extension://ext-id/src/views/sidePanel/main.html', {} as never)

      expect(wm.getSidePanelInfo()).toEqual({
        mounted: true,
        url: 'chrome-extension://ext-id/src/views/sidePanel/main.html',
      })

      // Switching away from the primary extension tab hides the inline view without destroying it.
      wm.setActiveTab('accelerator')
      expect(wm.getSidePanelInfo()).toEqual({
        mounted: true,
        url: 'chrome-extension://ext-id/src/views/sidePanel/main.html',
      })

      // Collapsing the inline panel likewise preserves the live view context.
      wm.toggleRightCollapse()
      expect(wm.getLayoutState().rightCollapsed).toBe(true)
      expect(wm.getSidePanelInfo()).toEqual({
        mounted: true,
        url: 'chrome-extension://ext-id/src/views/sidePanel/main.html',
      })

      // Explicitly unmounting destroys the view and reports unmounted.
      wm.unmountPrimarySidePanel(false)
      expect(wm.getSidePanelInfo()).toEqual({
        mounted: false,
        url: null,
      })
    } finally {
      wm.dispose()
    }
  })

  it('forwards right-button before-mouse-event and defers mouseDown context-menu while GREE touch emulation is applied', async () => {
    const dir = makeTempDir('gree-touch-gesture-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      gameEntry: 'gree',
    })
    const phases: string[] = []
    const deferCalls: Array<{ deferOnMouseDown?: boolean }> = []
    const onGestureCancel = vi.fn()
    let gesturesEnabled = true
    wm.setOnIsGestureEnabled(() => gesturesEnabled)
    wm.setOnGesturePointerEvent((phase) => phases.push(phase))
    wm.setOnGestureCancel(onGestureCancel)
    wm.setOnDeferContextMenu((_showMenu, options) => {
      deferCalls.push(options ?? {})
      return true
    })

    try {
      const { gameView } = wm.createWindows()
      const gameWc = gameView.webContents as unknown as {
        urlOverride?: string
        emit: (event: string, ...args: unknown[]) => boolean
        loadURL: (url: string) => Promise<void>
      }
      const mypageUrl = 'https://game.granbluefantasy.jp/#mypage'
      gameWc.urlOverride = mypageUrl
      await gameWc.loadURL(mypageUrl)
      gameWc.emit('dom-ready')
      await new Promise((resolve) => setTimeout(resolve, 0))

      // Default mode `'off'` on `#mypage`: CDP touch emulation is NOT applied, so
      // before-mouse-event stays inert until `'always'` is explicitly enabled.
      expect(wm.isMobileTouchEmulationApplied()).toBe(false)
      await wm.setGreeTouchEmulation('always')
      expect(wm.isMobileTouchEmulationApplied()).toBe(true)

      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseDown',
        button: 'right',
        x: 100,
        y: 100,
      })
      gameWc.emit('context-menu', {}, { x: 100, y: 100, editFlags: {} })
      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseUp',
        button: 'right',
        x: 100,
        y: 100,
      })
      await new Promise((resolve) => setImmediate(resolve))

      expect(phases).toEqual(['down', 'move', 'up'])
      expect(deferCalls).toEqual([{ deferOnMouseDown: true }])

      // Switching to `'auto'` on `#mypage` clears touch emulation so before-mouse-event stays inert.
      await wm.setGreeTouchEmulation('auto')
      expect(wm.isMobileTouchEmulationApplied()).toBe(false)
      phases.length = 0
      deferCalls.length = 0
      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseDown',
        button: 'right',
        x: 100,
        y: 100,
      })
      gameWc.emit('context-menu', {}, { x: 100, y: 100, editFlags: {} })
      expect(phases).toEqual([])
      expect(deferCalls).toEqual([{ deferOnMouseDown: false }])

      // Re-enable `'always'` to test disabled-gesture short-circuit and destroy cancellation.
      await wm.setGreeTouchEmulation('always')
      expect(wm.isMobileTouchEmulationApplied()).toBe(true)

      // When mouse gestures are disabled, before-mouse-event short-circuits completely.
      phases.length = 0
      gesturesEnabled = false
      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseDown',
        button: 'right',
        x: 100,
        y: 100,
      })
      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseUp',
        button: 'right',
        x: 100,
        y: 100,
      })
      await new Promise((resolve) => setImmediate(resolve))
      expect(phases).toEqual([])
      gesturesEnabled = true

      // Destroying the live game WebContents mid-drag cancels any active gesture cleanly.
      onGestureCancel.mockClear()
      gameWc.emit('before-mouse-event', { preventDefault: vi.fn() }, {
        type: 'mouseDown',
        button: 'right',
        x: 100,
        y: 100,
      })
      gameWc.emit('destroyed')
      expect(onGestureCancel).toHaveBeenCalledTimes(1)
    } finally {
      wm.dispose()
    }
  })

  it('migrates legacy persisted layouts to off once on upgrade and preserves later user changes', async () => {
    for (const legacyValue of [true, false, 'auto', 'always', undefined] as const) {
      const dir = makeTempDir(`gree-touch-migrate-${String(legacyValue)}-`)
      const layoutPath = path.join(dir, 'layout.json')
      fs.writeFileSync(
        layoutPath,
        JSON.stringify({
          rightWidth: 400,
          activeTab: 'tarou',
          rightCollapsed: false,
          detachedPanelMigrated: true,
          greeTouchAlwaysDefaultMigrated: true,
          ...(legacyValue !== undefined ? { greeTouchEmulation: legacyValue } : {}),
        }),
        'utf8',
      )

      // First boot after upgrade migrates once to `'off'` and writes the migration marker.
      const wm1 = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        gameEntry: 'gree',
      })
      try {
        expect(wm1.getLayoutState().greeTouchEmulation).toBe('off')
        const migratedDisk = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
          greeTouchEmulation?: string
          greeTouchOffDefaultMigrated?: boolean
        }
        expect(migratedDisk.greeTouchEmulation).toBe('off')
        expect(migratedDisk.greeTouchOffDefaultMigrated).toBe(true)

        // User explicitly switches to `'auto'`; subsequent restarts must preserve it.
        await wm1.setGreeTouchEmulation('auto')
      } finally {
        wm1.dispose()
      }

      const wm2 = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        gameEntry: 'gree',
      })
      try {
        expect(wm2.getLayoutState().greeTouchEmulation).toBe('auto')
        await wm2.setGreeTouchEmulation('always')
      } finally {
        wm2.dispose()
      }

      const wm3 = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        gameEntry: 'gree',
      })
      try {
        expect(wm3.getLayoutState().greeTouchEmulation).toBe('always')
      } finally {
        wm3.dispose()
      }
    }
  })

  it('passes maxTouchPoints=0 additionalArguments only when creating GREE game views', () => {
    for (const [entry, expectedArgs] of [
      ['gree', ['--blink-settings=maxTouchPoints=0']],
      ['web', undefined],
      ['steam', undefined],
    ] as const) {
      const dir = makeTempDir(`gree-zero-touch-args-${entry}-`)
      const wm = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        gameEntry: entry,
      })
      try {
        const { gameView } = wm.createWindows()
        const opts = (gameView as unknown as {
          ctorOpts: { webPreferences?: { additionalArguments?: string[] } }
        }).ctorOpts
        expect(opts.webPreferences?.additionalArguments).toEqual(expectedArgs)
      } finally {
        wm.dispose()
      }
    }
  })

  it('defaults greeFocusEmulation to true on GREE without layout.json, toggles without reload, stays inert on web/steam, persists, and resets', async () => {
    const dir = makeTempDir('gree-focus-emulation-')
    const layoutPath = path.join(dir, 'layout.json')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      gameEntry: 'gree',
    })
    const syncCalls: number[] = []
    wm.setCompanionFocusEmulationSync(() => {
      syncCalls.push(Date.now())
    })

    try {
      expect(wm.getLayoutState().greeFocusEmulation).toBe(true)
      expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(false)
      expect(wm.isMobileFocusEmulationApplied()).toBe(false)

      const { gameView } = wm.createWindows()
      const gameWc = gameView.webContents as unknown as {
        urlOverride?: string
        debuggerAttached: boolean
        debuggerCommands: Array<{ method: string; params?: Record<string, unknown> }>
        reloadCalls: number
        emit: (event: string, ...args: unknown[]) => boolean
        loadURL: (url: string) => Promise<void>
      }
      const mypageUrl = 'https://game.granbluefantasy.jp/#mypage'
      gameWc.urlOverride = mypageUrl
      await gameWc.loadURL(mypageUrl)
      gameWc.emit('dom-ready')
      await new Promise((resolve) => setTimeout(resolve, 0))

      const focusCommands = () =>
        gameWc.debuggerCommands.filter((c) => c.method === 'Emulation.setFocusEmulationEnabled')

      // Enabled by default on a brand-new GREE profile (even with no layout.json yet).
      expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(true)
      expect(wm.isMobileFocusEmulationApplied()).toBe(true)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: true },
      })
      const reloadsBefore = gameWc.reloadCalls

      // Toggle off -> clears without reload and persists false.
      await wm.setGreeFocusEmulation(false)
      expect(wm.getLayoutState().greeFocusEmulation).toBe(false)
      expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(false)
      expect(wm.isMobileFocusEmulationApplied()).toBe(false)
      expect(gameWc.reloadCalls).toBe(reloadsBefore)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: false },
      })
      const diskDisabled = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
        greeFocusEmulation?: boolean
      }
      expect(diskDisabled.greeFocusEmulation).toBe(false)

      // Toggle back on -> re-applies without reload and persists true.
      await wm.setGreeFocusEmulation(true)
      expect(wm.getLayoutState().greeFocusEmulation).toBe(true)
      expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(true)
      expect(wm.isMobileFocusEmulationApplied()).toBe(true)
      expect(gameWc.reloadCalls).toBe(reloadsBefore)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: true },
      })
      const diskEnabled = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
        greeFocusEmulation?: boolean
      }
      expect(diskEnabled.greeFocusEmulation).toBe(true)

      // Unchanged preference in applyLayoutPreferences must not re-sync companions.
      const syncsBeforeNoop = syncCalls.length
      await wm.applyLayoutPreferences({ greeFocusEmulation: true })
      expect(syncCalls.length).toBe(syncsBeforeNoop)

      // In-page navigation into #authentication disables focus emulation immediately.
      gameWc.emit('did-navigate-in-page', {}, 'https://game.granbluefantasy.jp/#authentication', true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(wm.isMobileFocusEmulationApplied()).toBe(false)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: false },
      })

      // Return to #mypage, start leaving for link.gree.net, then abort (-3): restores on #mypage.
      gameWc.emit('did-navigate-in-page', {}, mypageUrl, true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(wm.isMobileFocusEmulationApplied()).toBe(true)

      gameWc.emit('did-start-navigation', {}, 'https://link.gree.net/', false, true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(wm.isMobileFocusEmulationApplied()).toBe(false)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: false },
      })

      gameWc.emit('did-fail-load', {}, -3, 'ERR_ABORTED', 'https://link.gree.net/', true)
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(wm.isMobileFocusEmulationApplied()).toBe(true)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: true },
      })

      // Switch gree -> web: releases override without detaching.
      wm.setGameEntry('web', { navigateIfChanged: false })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(false)
      expect(wm.isMobileFocusEmulationApplied()).toBe(false)
      expect(gameWc.debuggerAttached).toBe(true)
      expect(focusCommands().at(-1)).toEqual({
        method: 'Emulation.setFocusEmulationEnabled',
        params: { enabled: false },
      })

      // On web/steam, toggling never sends Emulation.setFocusEmulationEnabled.
      const countBeforeWebToggle = focusCommands().length
      await wm.setGreeFocusEmulation(false)
      await wm.setGreeFocusEmulation(true)
      expect(focusCommands().length).toBe(countBeforeWebToggle)

      wm.setGameEntry('steam', { navigateIfChanged: false })
      await wm.setGreeFocusEmulation(false)
      await wm.setGreeFocusEmulation(true)
      expect(focusCommands().length).toBe(countBeforeWebToggle)

      // Reset restores persisted greeFocusEmulation back to default true.
      await wm.setGreeFocusEmulation(false)
      await wm.resetLayoutPreferences()
      expect(wm.getLayoutState().greeFocusEmulation).toBe(true)
      const diskReset = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
        greeFocusEmulation?: boolean
      }
      expect(diskReset.greeFocusEmulation).toBe(true)
    } finally {
      wm.dispose()
    }
  })

  it('keeps web and steam profiles completely inert even with default greeFocusEmulation true', async () => {
    for (const entry of ['web', 'steam'] as const) {
      const dir = makeTempDir(`focus-inert-${entry}-`)
      const wm = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
        gameEntry: entry,
      })
      try {
        const { gameView } = wm.createWindows()
        const gameWc = gameView.webContents as unknown as {
          urlOverride?: string
          debuggerAttached: boolean
          debuggerCommands: Array<{ method: string; params?: Record<string, unknown> }>
          emit: (event: string, ...args: unknown[]) => boolean
          loadURL: (url: string) => Promise<void>
        }
        const url =
          entry === 'steam'
            ? 'https://steam.granbluefantasy.com/#mypage'
            : 'https://game.granbluefantasy.jp/#mypage'
        gameWc.urlOverride = url
        await gameWc.loadURL(url)
        gameWc.emit('dom-ready')
        await new Promise((resolve) => setTimeout(resolve, 0))

        expect(wm.isMobileFocusEmulationHoldingCdp()).toBe(false)
        expect(wm.isMobileFocusEmulationApplied()).toBe(false)
        expect(gameWc.debuggerAttached).toBe(false)
        expect(
          gameWc.debuggerCommands.filter((c) => c.method === 'Emulation.setFocusEmulationEnabled'),
        ).toEqual([])
      } finally {
        wm.dispose()
      }
    }
  })

  it('records layout-loaded and window-bounds-restored diagnostics on startup', () => {
    const dir = makeTempDir('startup-bounds-diag-')
    const events: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
    const sink = Object.assign(
      (entry: { category: string; event: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )

    // Missing layout.json records status: 'missing'
    const wmMissing = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: sink,
    })
    wmMissing.dispose()
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'layout-loaded',
        data: expect.objectContaining({
          status: 'missing',
          savedBounds: null,
        }),
      }),
    )

    // Persisted layout with rejected windowBounds sets windowBoundsRejected: true
    events.length = 0
    const layoutPath = path.join(dir, 'layout.json')
    fs.writeFileSync(
      layoutPath,
      JSON.stringify({
        rightWidth: 420,
        activeTab: 'accelerator',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        windowBounds: { x: 10, y: 20, width: 50, height: 50 },
      }),
      'utf8',
    )
    const wmRejected = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: sink,
    })
    wmRejected.dispose()
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'layout-loaded',
        data: expect.objectContaining({
          status: 'ok',
          rightWidth: 420,
          activeTab: 'accelerator',
          rightCollapsed: true,
          savedBounds: null,
          windowBoundsRejected: true,
        }),
      }),
    )

    // Valid persisted bounds -> records both layout-loaded and window-bounds-restored
    events.length = 0
    fs.writeFileSync(
      layoutPath,
      JSON.stringify({
        rightWidth: 420,
        activeTab: 'tarou',
        rightCollapsed: false,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        windowBounds: { x: 1112, y: 195, width: 320, height: 1040, isMaximized: false },
      }),
      'utf8',
    )
    const wmValid = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: sink,
    })
    try {
      wmValid.createWindows()
      expect(events).toContainEqual(
        expect.objectContaining({
          category: 'viewport',
          event: 'layout-loaded',
          data: expect.objectContaining({
            status: 'ok',
            savedBounds: { x: 1112, y: 195, width: 320, height: 1040, isMaximized: false },
            windowBoundsRejected: false,
          }),
        }),
      )
      expect(events).toContainEqual(
        expect.objectContaining({
          category: 'viewport',
          event: 'window-bounds-restored',
          data: expect.objectContaining({
            savedBounds: { x: 1112, y: 195, width: 320, height: 1040, isMaximized: false },
            restoredBounds: { x: 1112, y: 195, width: 320, height: 1040 },
            boundsClamped: false,
            isMaximizedRequested: false,
          }),
        }),
      )
    } finally {
      wmValid.dispose()
    }

    // Corrupt layout.json records both layout-storage-corrupt and viewport/layout-loaded
    events.length = 0
    const corruptDir = makeTempDir('startup-bounds-corrupt-')
    fs.writeFileSync(path.join(corruptDir, 'layout.json'), '{not-json', 'utf8')
    const wmCorrupt = new WindowManager({
      profileDataDir: corruptDir,
      preloadDir: corruptDir,
      rendererDir: corruptDir,
      diagnosticsSink: sink,
    })
    wmCorrupt.dispose()
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'app',
        event: 'layout-storage-corrupt',
      }),
    )
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'layout-loaded',
        data: expect.objectContaining({
          status: 'corrupt',
          savedBounds: null,
        }),
      }),
    )

    // Disabled sink receives zero calls during loadPersistedLayout and createWindows
    const disabledEvents: unknown[] = []
    const disabledSink = Object.assign(
      (entry: unknown) => {
        disabledEvents.push(entry)
      },
      { isEnabled: () => false },
    )
    const wmQuiet = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      diagnosticsSink: disabledSink,
    })
    try {
      wmQuiet.createWindows()
      expect(disabledEvents).toHaveLength(0)
    } finally {
      wmQuiet.dispose()
    }
  })

  const snapTestGameMetrics = {
    hasGameColumn: true,
    hasMobageBar: false,
    leftOffsetPx: 0,
    gameWidthPx: 480,
    hasSubmenu: false,
    submenuOpen: false,
    submenuWidthPx: 0,
    hasModalOverlay: false,
    zoom: 1.5,
  }

  function withMockedNativeArranged(
    impl: (win: Parameters<typeof queryWinWindowArranged>[0]) => boolean | null,
    fn: () => void,
  ): void {
    const arrangedMock = vi.mocked(queryWinWindowArranged)
    const prevImpl = arrangedMock.getMockImplementation()
    arrangedMock.mockImplementation(impl)
    try {
      fn()
    } finally {
      if (prevImpl) {
        arrangedMock.mockImplementation(prevImpl)
      } else {
        arrangedMock.mockReset()
      }
    }
  }

  it('persists wasSnapped on close and preserves snapped width across consecutive restarts until moved or resized', () => {
    let isNativeArranged: boolean | null = true
    const dir = makeTempDir('was-snapped-persist-')
    const layoutPath = path.join(dir, 'layout.json')

    const readLayout = () =>
      JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
        windowBounds?: {
          x: number
          y: number
          width: number
          height: number
          isMaximized: boolean
          wasSnapped?: boolean
        }
      }

    withMockedNativeArranged(
      () => isNativeArranged,
      () => {
        // Session 1: close while Win11 Snap / IsWindowArranged === true
        const wm1 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        try {
          const { mainWindow } = wm1.createWindows()
          const win1 = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            emit: (event: string) => void
          }
          wm1.toggleRightCollapse()
          win1.bounds = { x: 400, y: 120, width: 820, height: 800 }
          win1.emit('close')
        } finally {
          wm1.dispose()
        }
        expect(readLayout().windowBounds).toEqual({
          x: 400,
          y: 120,
          width: 820,
          height: 800,
          isMaximized: false,
          wasSnapped: true,
        })

        // Session 2: restart when OS no longer reports IsWindowArranged === true
        isNativeArranged = false
        const events: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
        const sink = Object.assign(
          (input: { category: string; event: string; data?: Record<string, unknown> }) => {
            events.push(input)
          },
          { isEnabled: () => true },
        )
        const wm2 = new WindowManager({
          profileDataDir: dir,
          preloadDir: dir,
          rendererDir: dir,
          diagnosticsSink: sink,
        })
        try {
          const { mainWindow } = wm2.createWindows()
          const win2 = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            setBoundsCalls: Array<{ x: number; y: number; width: number; height: number }>
            emit: (event: string) => void
          }
          expect(events).toContainEqual(
            expect.objectContaining({
              category: 'viewport',
              event: 'window-bounds-restored',
              data: expect.objectContaining({
                restoredSnappedHold: true,
              }),
            }),
          )
          wm2.updateGameMetrics(snapTestGameMetrics)
          expect(win2.bounds.width).toBe(820)
          expect(win2.setBoundsCalls).toHaveLength(0)

          // Minimize + restore before moving still preserves the snapped bounds
          win2.emit('minimize')
          win2.emit('restore')
          expect(win2.bounds.width).toBe(820)

          // Closing without moving/resizing preserves wasSnapped: true for the next restart
          win2.emit('close')
        } finally {
          wm2.dispose()
        }
        expect(readLayout().windowBounds?.wasSnapped).toBe(true)

        // Session 3: user drags the window out -> hold clears -> closing clears wasSnapped
        const wm3 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        try {
          const { mainWindow } = wm3.createWindows()
          const win3 = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            emit: (event: string) => void
          }
          wm3.updateGameMetrics(snapTestGameMetrics)
          expect(win3.bounds.width).toBe(820)

          win3.bounds = { x: 250, y: 120, width: 820, height: 800 }
          win3.emit('move')
          wm3.updateGameMetrics(snapTestGameMetrics)
          expect(win3.bounds.width).toBe(480)
          win3.emit('close')
        } finally {
          wm3.dispose()
        }
        expect(readLayout().windowBounds?.wasSnapped).toBeUndefined()
      },
    )
  })

  it('does not set wasSnapped for non-snapped floating windows and still shrinks them on startup game-metrics', () => {
    const dir = makeTempDir('non-snapped-floating-')
    const layoutPath = path.join(dir, 'layout.json')

    withMockedNativeArranged(
      () => false,
      () => {
        const wm1 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        try {
          const { mainWindow } = wm1.createWindows()
          const win1 = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            emit: (event: string) => void
          }
          wm1.toggleRightCollapse()
          win1.bounds = { x: 300, y: 150, width: 760, height: 700 }
          win1.emit('close')
        } finally {
          wm1.dispose()
        }

        const saved = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
          windowBounds?: { wasSnapped?: boolean; width: number }
        }
        expect(saved.windowBounds?.wasSnapped).toBeUndefined()
        expect(saved.windowBounds?.width).toBe(760)

        const wm2 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        try {
          const { mainWindow } = wm2.createWindows()
          const win2 = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
          }
          wm2.updateGameMetrics(snapTestGameMetrics)
          expect(win2.bounds.width).toBe(480)
        } finally {
          wm2.dispose()
        }
      },
    )
  })

  it('re-arms restored snapped hold when collapsing an expanded inline tool panel', () => {
    const dir = makeTempDir('was-snapped-inline-toggle-')
    const layoutPath = path.join(dir, 'layout.json')

    fs.writeFileSync(
      layoutPath,
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        windowBounds: {
          x: 400,
          y: 120,
          width: 820,
          height: 800,
          isMaximized: false,
          wasSnapped: true,
        },
      }),
      'utf8',
    )

    withMockedNativeArranged(
      () => false,
      () => {
        const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
        try {
          wm.setToolPanelAttachmentMode('inline')
          const { mainWindow } = wm.createWindows()
          const win = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            emit: (event: string) => void
          }
          wm.updateGameMetrics(snapTestGameMetrics)
          expect(win.bounds.width).toBe(820)

          // Expand inline panel: 480 + 400 = 880 (> 820, clears restored hold during expand)
          wm.toggleRightCollapse()
          expect(win.bounds.width).toBe(880)

          // Collapse inline panel: restores 820 AND must re-arm hold so game-metrics keep 820
          wm.toggleRightCollapse()
          expect(win.bounds.width).toBe(820)
          wm.updateGameMetrics(snapTestGameMetrics)
          expect(win.bounds.width).toBe(820)

          win.emit('close')
        } finally {
          wm.dispose()
        }
        const saved = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
          windowBounds?: { width: number; wasSnapped?: boolean }
        }
        expect(saved.windowBounds?.width).toBe(820)
        expect(saved.windowBounds?.wasSnapped).toBe(true)
      },
    )
  })

  it('flushes pending snapped bounds and wasSnapped when minimized before the debounce fires', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('was-snapped-minimize-flush-')
    const layoutPath = path.join(dir, 'layout.json')

    try {
      withMockedNativeArranged(
        () => true,
        () => {
          const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
          try {
            const { mainWindow } = wm.createWindows()
            const win = mainWindow as unknown as {
              bounds: { x: number; y: number; width: number; height: number }
              minimized: boolean
              emit: (event: string) => void
            }
            win.bounds = { x: 100, y: 0, width: 960, height: 1040 }
            win.emit('resize')
            // Simulate Windows flipping isMinimized() = true immediately before emitting minimize
            win.minimized = true
            win.emit('minimize')
            win.emit('close')
          } finally {
            wm.dispose()
          }
          const saved = JSON.parse(fs.readFileSync(layoutPath, 'utf8')) as {
            windowBounds?: { x: number; y: number; width: number; height: number; wasSnapped?: boolean }
          }
          expect(saved.windowBounds).toEqual({
            x: 100,
            y: 0,
            width: 960,
            height: 1040,
            isMaximized: false,
            wasSnapped: true,
          })
        },
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears restoredSnappedHold when resetLayoutPreferences runs without clearWindowBounds', async () => {
    const dir = makeTempDir('was-snapped-reset-prefs-')
    const layoutPath = path.join(dir, 'layout.json')
    fs.writeFileSync(
      layoutPath,
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        windowBounds: {
          x: 400,
          y: 120,
          width: 820,
          height: 800,
          isMaximized: false,
          wasSnapped: true,
        },
      }),
      'utf8',
    )

    const arrangedMock = vi.mocked(queryWinWindowArranged)
    const prevImpl = arrangedMock.getMockImplementation()
    arrangedMock.mockImplementation(() => false)
    const wm = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    try {
      const { mainWindow } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
      }
      wm.updateGameMetrics(snapTestGameMetrics)
      expect(win.bounds.width).toBe(820)

      await wm.resetLayoutPreferences()
      expect(win.bounds.width).toBe(480)
    } finally {
      wm.dispose()
      if (prevImpl) {
        arrangedMock.mockImplementation(prevImpl)
      } else {
        arrangedMock.mockReset()
      }
    }
  })

  it('skips restoredSnappedHold when saved snapped bounds are significantly clamped, but keeps it for DWM border overhang', () => {
    const clampedDir = makeTempDir('was-snapped-clamped-big-')
    const clampedLayoutPath = path.join(clampedDir, 'layout.json')
    fs.writeFileSync(
      clampedLayoutPath,
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        windowBounds: {
          x: 1500,
          y: 120,
          width: 820,
          height: 800,
          isMaximized: false,
          wasSnapped: true,
        },
      }),
      'utf8',
    )

    const overhangDir = makeTempDir('was-snapped-clamped-dwm-')
    const overhangLayoutPath = path.join(overhangDir, 'layout.json')
    fs.writeFileSync(
      overhangLayoutPath,
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        windowBounds: {
          x: -7,
          y: 0,
          width: 820,
          height: 1087,
          isMaximized: false,
          wasSnapped: true,
        },
      }),
      'utf8',
    )

    withMockedNativeArranged(
      () => false,
      () => {
        const clampedEvents: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
        const clampedSink = Object.assign(
          (input: { category: string; event: string; data?: Record<string, unknown> }) => {
            clampedEvents.push(input)
          },
          { isEnabled: () => true },
        )
        const wmClamped = new WindowManager({
          profileDataDir: clampedDir,
          preloadDir: clampedDir,
          rendererDir: clampedDir,
          diagnosticsSink: clampedSink,
        })
        try {
          const { mainWindow } = wmClamped.createWindows()
          const win = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
            emit: (event: string) => void
          }
          expect(clampedEvents).toContainEqual(
            expect.objectContaining({
              category: 'viewport',
              event: 'window-bounds-restored',
              data: expect.objectContaining({
                boundsClamped: true,
                restoredSnappedHold: false,
              }),
            }),
          )
          wmClamped.updateGameMetrics(snapTestGameMetrics)
          expect(win.bounds.width).toBe(480)
          win.emit('close')
        } finally {
          wmClamped.dispose()
        }
        const savedClamped = JSON.parse(fs.readFileSync(clampedLayoutPath, 'utf8')) as {
          windowBounds?: { wasSnapped?: boolean }
        }
        expect(savedClamped.windowBounds?.wasSnapped).toBeUndefined()

        const overhangEvents: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
        const overhangSink = Object.assign(
          (input: { category: string; event: string; data?: Record<string, unknown> }) => {
            overhangEvents.push(input)
          },
          { isEnabled: () => true },
        )
        const wmOverhang = new WindowManager({
          profileDataDir: overhangDir,
          preloadDir: overhangDir,
          rendererDir: overhangDir,
          diagnosticsSink: overhangSink,
        })
        try {
          const { mainWindow } = wmOverhang.createWindows()
          const win = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
          }
          expect(overhangEvents).toContainEqual(
            expect.objectContaining({
              category: 'viewport',
              event: 'window-bounds-restored',
              data: expect.objectContaining({
                boundsClamped: true,
                restoredSnappedHold: true,
              }),
            }),
          )
          wmOverhang.updateGameMetrics(snapTestGameMetrics)
          expect(win.bounds.width).toBe(820)
        } finally {
          wmOverhang.dispose()
        }
      },
    )
  })

  it('persists mute state per profile across restarts without leaking boss-key or teardown mute', async () => {
    const dir = makeTempDir()
    const altDir = makeTempDir()
    const layoutPath = path.join(dir, 'layout.json')

    const wm1 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const wmAlt = new WindowManager({ profileDataDir: altDir, preloadDir: altDir, rendererDir: altDir })
    try {
      const { gameView } = wm1.createWindows()
      const { gameView: altGameView } = wmAlt.createWindows()
      const wc1 = gameView.webContents as unknown as { isAudioMuted: () => boolean }
      const altWc = altGameView.webContents as unknown as { isAudioMuted: () => boolean }
      expect(wm1.getLayoutState().isMuted).toBe(false)
      expect(wm1.getPersistedMuteState()).toBe(false)
      expect(wc1.isAudioMuted()).toBe(false)
      expect(wmAlt.getLayoutState().isMuted).toBe(false)

      wm1.toggleMute()
      expect(wm1.getLayoutState().isMuted).toBe(true)
      expect(wm1.getPersistedMuteState()).toBe(true)
      expect(wc1.isAudioMuted()).toBe(true)
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(true)

      // Separate profile directory remains unmuted
      expect(wmAlt.getLayoutState().isMuted).toBe(false)
      expect(altWc.isAudioMuted()).toBe(false)
    } finally {
      wm1.dispose()
      wmAlt.dispose()
    }

    const wm2 = new WindowManager({ profileDataDir: dir, preloadDir: dir, rendererDir: dir })
    const sideSetAudioMuted = vi.fn()
    const sideWc = {
      isDestroyed: () => false,
      setAudioMuted: sideSetAudioMuted,
    } as unknown as Electron.WebContents
    wm2.setToolPanelDelegate({
      getWindow: () => null,
      getWebContents: () => null,
      getPrimarySidePanelWebContents: () => sideWc,
      getSidePanelInfo: () => ({ mounted: true, url: 'chrome-extension://test/panel.html' }),
      show: vi.fn(),
      hide: vi.fn(),
      setPanelWidth: vi.fn(),
      setActiveTabState: vi.fn(),
      mountTarouSidePanel: vi.fn(),
      unmountTarouSidePanel: vi.fn(),
      setTarouSoundEnabled: vi.fn(),
      syncGameMuted: vi.fn(),
      playAudioInSidePanel: vi.fn(),
      setKeepRunningInBackground: vi.fn(),
      syncAlwaysOnTop: vi.fn(),
      setTheme: vi.fn(),
      setLanguage: vi.fn(),
      setProfile: vi.fn(),
      setGameEntry: vi.fn(),
    })
    wm2.setPrimarySidePanelAudioEnabled(true)

    let wc2!: { isAudioMuted: () => boolean }
    try {
      const { gameView } = wm2.createWindows()
      wc2 = gameView.webContents as unknown as { isAudioMuted: () => boolean }
      expect(wm2.getLayoutState().isMuted).toBe(true)
      expect(wm2.getPersistedMuteState()).toBe(true)
      expect(wc2.isAudioMuted()).toBe(true)

      // Unmuting persists false
      wm2.toggleMute()
      expect(wm2.getLayoutState().isMuted).toBe(false)
      expect(wc2.isAudioMuted()).toBe(false)
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(false)

      // Explicit preference updates sync the mounted side panel WebContents
      sideSetAudioMuted.mockClear()
      await wm2.applyLayoutPreferences({ isMuted: true })
      expect(sideSetAudioMuted).toHaveBeenLastCalledWith(true)
      await wm2.applyLayoutPreferences({ isMuted: false })
      expect(sideSetAudioMuted).toHaveBeenLastCalledWith(false)

      // Non-muting boss key (muteOnHide = false) leaves mute state and persistence untouched
      wm2.hideForBossKey(false)
      expect(wm2.getLayoutState().isMuted).toBe(false)
      expect(wc2.isAudioMuted()).toBe(false)
      expect(wm2.getPersistedMuteState()).toBe(false)
      wm2.restoreFromBossKey()
      expect(wm2.getLayoutState().isMuted).toBe(false)
      expect(wc2.isAudioMuted()).toBe(false)
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(false)

      // Boss-key temporary mute must not leak into persisted layout.json even on unrelated saves or double hide
      wm2.hideForBossKey(true)
      expect(wm2.getLayoutState().isMuted).toBe(true)
      expect(wc2.isAudioMuted()).toBe(true)
      expect(wm2.getPersistedMuteState()).toBe(false)
      wm2.hideForBossKey(true)
      await wm2.applyLayoutPreferences({ mobageBarVisible: true })
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(false)
      wm2.restoreFromBossKey()
      expect(wm2.getLayoutState().isMuted).toBe(false)
      expect(wc2.isAudioMuted()).toBe(false)

      // Explicit mute preference update while hidden by boss key updates the persisted state and restore target
      wm2.hideForBossKey(true)
      await wm2.applyLayoutPreferences({ isMuted: true })
      expect(wm2.getPersistedMuteState()).toBe(true)
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(true)
      wm2.restoreFromBossKey()
      expect(wm2.getLayoutState().isMuted).toBe(true)
      expect(wc2.isAudioMuted()).toBe(true)

      // Boss-key hide/restore while already muted preserves muted state
      wm2.hideForBossKey(true)
      wm2.restoreFromBossKey()
      expect(wm2.getLayoutState().isMuted).toBe(true)
      expect(wc2.isAudioMuted()).toBe(true)

      // Resetting layout preferences clears mute back to false and syncs side panel
      sideSetAudioMuted.mockClear()
      await wm2.resetLayoutPreferences()
      expect(wm2.getLayoutState().isMuted).toBe(false)
      expect(wc2.isAudioMuted()).toBe(false)
      expect(sideSetAudioMuted).toHaveBeenLastCalledWith(false)
      expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(false)
    } finally {
      wm2.dispose()
    }

    // Teardown mute must not overwrite persisted false
    expect(wc2.isAudioMuted()).toBe(true)
    expect(JSON.parse(fs.readFileSync(layoutPath, 'utf8')).isMuted).toBe(false)
  })

  it('preserves restoredSnappedHold for full-width two-sided DWM border overhang (14-16 DIP)', () => {
    const fullWidthSnapDir = makeTempDir('was-snapped-fullwidth-dwm-')
    const fullWidthLayoutPath = path.join(fullWidthSnapDir, 'layout.json')
    // Full-width top-half snap on a 1920x1080 workArea with 7 DIP DWM invisible border on both sides
    fs.writeFileSync(
      fullWidthLayoutPath,
      JSON.stringify({
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: true,
        detachedPanelMigrated: true,
        greeTouchOffDefaultMigrated: true,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        windowBounds: {
          x: -7,
          y: 0,
          width: 1934,
          height: 547,
          isMaximized: false,
          wasSnapped: true,
        },
      }),
      'utf8',
    )

    withMockedNativeArranged(
      () => false,
      () => {
        const events: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
        const sink = Object.assign(
          (input: { category: string; event: string; data?: Record<string, unknown> }) => {
            events.push(input)
          },
          { isEnabled: () => true },
        )
        const wm = new WindowManager({
          profileDataDir: fullWidthSnapDir,
          preloadDir: fullWidthSnapDir,
          rendererDir: fullWidthSnapDir,
          diagnosticsSink: sink,
        })
        try {
          const { mainWindow } = wm.createWindows()
          const win = mainWindow as unknown as {
            bounds: { x: number; y: number; width: number; height: number }
          }
          expect(events).toContainEqual(
            expect.objectContaining({
              category: 'viewport',
              event: 'window-bounds-restored',
              data: expect.objectContaining({
                boundsClamped: true,
                restoredSnappedHold: true,
              }),
            }),
          )
          wm.updateGameMetrics(snapTestGameMetrics)
          expect(win.bounds.width).toBe(1920)
        } finally {
          wm.dispose()
        }
      },
    )
  })

  it('exposes effective mainToolbarPreviewWidth in LayoutState (pre-expand width when inline panel temporarily expands, and live width on resized)', () => {
    const dir = makeTempDir('toolbar-preview-width-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    wm.setToolPanelAttachmentMode('inline')
    try {
      const { mainWindow } = wm.createWindows()
      const win = mainWindow as unknown as {
        bounds: { x: number; y: number; width: number; height: number }
        setBounds: (b: { x: number; y: number; width: number; height: number }) => void
        emit: (e: string, ...args: unknown[]) => void
      }

      // Start collapsed at a custom zoomed width (432px)
      wm.applyLayoutPreferences({ rightCollapsed: true, rightWidth: 420 })
      wm.updateGameMetrics({
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 432,
        hasSubmenu: false,
        submenuOpen: false,
        submenuWidthPx: 0,
        hasModalOverlay: false,
        zoom: 1,
        scrollX: 0,
      })
      win.setBounds({ x: 100, y: 100, width: 432, height: 800 })
      win.emit('resized')
      expect(wm.getLayoutState().mainToolbarPreviewWidth).toBe(432)

      // Expanding inline panel temporarily widens the main window, yet mainToolbarPreviewWidth
      // keeps reporting the pre-expand 432px width that will be restored on collapse
      wm.toggleRightCollapse()
      expect(wm.getLayoutState().rightCollapsed).toBe(false)
      expect(win.bounds.width).toBeGreaterThan(700)
      expect(wm.getLayoutState().mainToolbarPreviewWidth).toBe(432)

      // Switching to detached mode reports the live main window width directly (e.g. a 512px split slot)
      wm.setToolPanelAttachmentMode('detached')
      win.setBounds({ x: 0, y: 0, width: 512, height: 800 })
      win.emit('resized')
      expect(wm.getLayoutState().mainToolbarPreviewWidth).toBe(512)
    } finally {
      wm.dispose()
    }
  })

  it('plays fallback extension audio via gameSession data URL with userGesture=true when side panel is closed', async () => {
    const { ExtensionAudioCache } = await import('../../src/main/extensionAudioCache')
    const dir = makeTempDir('fallback-audio-')
    const mp3Bytes = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00])
    const expectedDataUrl = `data:audio/mpeg;base64,${mp3Bytes.toString('base64')}`
    const audioUrl =
      'https://prd-game-a-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3'

    const sessionFetch = vi.fn(async () =>
      new Response(mp3Bytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    )
    const fakeSession = {
      fetch: sessionFetch,
      resolveProxy: async () => 'PROXY 127.0.0.1:8080',
    } as unknown as Electron.Session

    const audioCache = new ExtensionAudioCache({
      lookup: async () => [{ address: '203.0.113.10', family: 4 as const }],
    })
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
      getGameSession: () => fakeSession,
      extensionAudioCache: audioCache,
    })

    try {
      wm.createWindows()
      wm.setPrimarySidePanelAudioEnabled(true)
      const shellWc = wm.getShellWebContents() as unknown as {
        executeJavaScript: ReturnType<typeof vi.fn>
      }
      expect(shellWc).toBeTruthy()

      // First fallback playback fetches via gameSession, converts to data URL, and runs with userGesture=true
      wm.playAudioFallback(audioUrl, 0.6)
      await vi.waitFor(() => {
        expect(shellWc.executeJavaScript).toHaveBeenCalledTimes(1)
      })
      expect(sessionFetch).toHaveBeenCalledTimes(1)
      expect(shellWc.executeJavaScript.mock.calls[0]?.[0]).toContain(JSON.stringify(expectedDataUrl))
      expect(shellWc.executeJavaScript.mock.calls[0]?.[0]).toContain('const VOL = 0.6;')
      expect(shellWc.executeJavaScript.mock.calls[0]?.[1]).toBe(true)

      // Second fallback playback hits the in-memory cache synchronously without re-fetching
      wm.playAudioFallback(audioUrl, 0.8)
      expect(shellWc.executeJavaScript).toHaveBeenCalledTimes(2)
      expect(sessionFetch).toHaveBeenCalledTimes(1)
      expect(shellWc.executeJavaScript.mock.calls[1]?.[0]).toContain(JSON.stringify(expectedDataUrl))
      expect(shellWc.executeJavaScript.mock.calls[1]?.[0]).toContain('const VOL = 0.8;')
      expect(shellWc.executeJavaScript.mock.calls[1]?.[1]).toBe(true)

      // If Tarou sound is disabled while an uncached fetch is in flight, playback is cancelled after resolve
      let releaseSlow!: () => void
      const slowGate = new Promise<void>((resolve) => {
        releaseSlow = resolve
      })
      sessionFetch.mockImplementationOnce(async () => {
        await slowGate
        return new Response(mp3Bytes, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
      })
      wm.playAudioFallback('https://cdn.example.com/slow.mp3', 0.9)
      wm.setPrimarySidePanelAudioEnabled(false)
      releaseSlow()
      await new Promise((r) => setTimeout(r, 15))
      expect(shellWc.executeJavaScript).toHaveBeenCalledTimes(2)
    } finally {
      wm.dispose()
    }
  })
})

describe('context-menu inspectElement opens DevTools detached', () => {
  it('opens DevTools in detach mode before inspecting on main and companion windows and skips reopening when already open', () => {
    const dir = makeTempDir('ctx-inspect-detached-')
    const wm = new WindowManager({
      profileDataDir: dir,
      preloadDir: dir,
      rendererDir: dir,
    })
    const dockManager = new WindowDockManager({ profileDataDir: dir })
    const companionMgr = new CompanionWindowManager({
      profile: {
        id: DEFAULT_PROFILE_ID,
        name: DEFAULT_PROFILE_NAME,
        partition: DEFAULT_PROFILE_PARTITION,
        color: DEFAULT_PROFILE_COLOR,
        isDefault: true,
        isRunning: true,
        createdAt: 0,
      },
      partition: DEFAULT_PROFILE_PARTITION,
      preloadDir: dir,
      rendererDir: dir,
      dockManager,
    })
    const menuMock = vi.mocked(Menu.buildFromTemplate)

    try {
      const { gameView: mainGameView } = wm.createWindows()
      const mainWc = mainGameView.webContents as unknown as {
        emit: (e: string, ...args: unknown[]) => void
        openDevToolsCalls: Array<Electron.OpenDevToolsOptions | undefined>
        inspectElementCalls: Array<{ x: number; y: number }>
        devToolsCallOrder: string[]
      }

      // Main window: first click opens detached before inspecting
      menuMock.mockClear()
      mainWc.emit('context-menu', {}, {
        x: 32,
        y: 64,
        linkURL: '',
        selectionText: '',
        isEditable: false,
        editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
      })
      const mainTemplate = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
      const mainInspect = mainTemplate.find(
        (item) => item.label === translate('zh', 'menus.gameMenu.inspect'),
      )
      expect(mainInspect).toBeDefined()
      mainInspect?.click?.({} as never, undefined, {} as never)

      expect(mainWc.openDevToolsCalls).toEqual([{ mode: 'detach' }])
      expect(mainWc.inspectElementCalls).toEqual([{ x: 32, y: 64 }])
      expect(mainWc.devToolsCallOrder).toEqual(['openDevTools', 'inspectElement'])
      expect(wm.getLayoutState().isDevToolsOpen).toBe(true)

      // Main window: second click while already open skips openDevTools
      menuMock.mockClear()
      mainWc.emit('context-menu', {}, {
        x: 48,
        y: 96,
        linkURL: '',
        selectionText: '',
        isEditable: false,
        editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
      })
      const mainTemplate2 = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
      const mainInspect2 = mainTemplate2.find(
        (item) => item.label === translate('zh', 'menus.gameMenu.inspect'),
      )
      expect(mainInspect2).toBeDefined()
      mainInspect2?.click?.({} as never, undefined, {} as never)

      expect(mainWc.openDevToolsCalls).toHaveLength(1)
      expect(mainWc.inspectElementCalls).toEqual([
        { x: 32, y: 64 },
        { x: 48, y: 96 },
      ])
      expect(mainWc.devToolsCallOrder).toEqual([
        'openDevTools',
        'inspectElement',
        'inspectElement',
      ])

      // Companion window: first click opens detached before inspecting
      const viewsBefore = createdWebContentsViews.length
      companionMgr.open()
      expect(createdWebContentsViews.length).toBeGreaterThan(viewsBefore)
      const compView = createdWebContentsViews.at(-1)!
      const compWc = compView.webContents as unknown as {
        emit: (e: string, ...args: unknown[]) => void
        openDevToolsCalls: Array<Electron.OpenDevToolsOptions | undefined>
        inspectElementCalls: Array<{ x: number; y: number }>
        devToolsCallOrder: string[]
      }

      menuMock.mockClear()
      compWc.emit('context-menu', {}, {
        x: 15,
        y: 25,
        linkURL: '',
        selectionText: '',
        isEditable: false,
        editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
      })
      const compTemplate = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
      const compInspect = compTemplate.find(
        (item) => item.label === translate('zh', 'menus.companionWindow.inspect'),
      )
      expect(compInspect).toBeDefined()
      compInspect?.click?.({} as never, undefined, {} as never)

      expect(compWc.openDevToolsCalls).toEqual([{ mode: 'detach' }])
      expect(compWc.inspectElementCalls).toEqual([{ x: 15, y: 25 }])
      expect(compWc.devToolsCallOrder).toEqual(['openDevTools', 'inspectElement'])

      // Companion window: second click while already open skips openDevTools
      menuMock.mockClear()
      compWc.emit('context-menu', {}, {
        x: 55,
        y: 75,
        linkURL: '',
        selectionText: '',
        isEditable: false,
        editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
      })
      const compTemplate2 = menuMock.mock.calls.at(-1)?.[0] as Electron.MenuItemConstructorOptions[]
      const compInspect2 = compTemplate2.find(
        (item) => item.label === translate('zh', 'menus.companionWindow.inspect'),
      )
      expect(compInspect2).toBeDefined()
      compInspect2?.click?.({} as never, undefined, {} as never)

      expect(compWc.openDevToolsCalls).toHaveLength(1)
      expect(compWc.inspectElementCalls).toEqual([
        { x: 15, y: 25 },
        { x: 55, y: 75 },
      ])
      expect(compWc.devToolsCallOrder).toEqual([
        'openDevTools',
        'inspectElement',
        'inspectElement',
      ])
    } finally {
      companionMgr.closeAll()
      wm.dispose()
    }
  })
})

describe('WindowManager background throttling isolation', () => {
  it('keeps inlineToolPanelView throttled while toggling gameView and inlinePrimarySidePanelView', () => {
    const originalPlatform = process.platform
    const dir = makeTempDir('inline-panel-bg-throttling-')
    let wm: WindowManager | null = null
    try {
      Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
      wm = new WindowManager({
        profileDataDir: dir,
        preloadDir: dir,
        rendererDir: dir,
      })
      const { gameView } = wm.createWindows()
      const mockGameView = gameView as unknown as InstanceType<typeof MockWebContentsView>

      const viewsBefore = createdWebContentsViews.length
      wm.setToolPanelAttachmentMode('inline')
      wm.mountPrimarySidePanel('chrome-extension://tarou/sidepanel.html', {} as never)
      expect(createdWebContentsViews.length).toBe(viewsBefore + 2)

      const inlineToolView = createdWebContentsViews[createdWebContentsViews.length - 2]!
      const inlineSideView = createdWebContentsViews[createdWebContentsViews.length - 1]!
      expect(wm.getInlineToolPanelWebContents()).toBe(inlineToolView.webContents)

      expect(
        (inlineToolView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(true)
      expect(inlineToolView.webContents.backgroundThrottlingCalls).toEqual([])

      expect(
        (mockGameView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(false)
      expect(mockGameView.webContents.backgroundThrottlingCalls).toEqual([false])

      expect(
        (inlineSideView.ctorOpts.webPreferences as { backgroundThrottling?: boolean })
          ?.backgroundThrottling,
      ).toBe(false)
      expect(inlineSideView.webContents.backgroundThrottlingCalls).toEqual([false])

      wm.setKeepRunningInBackground(false)
      wm.setKeepRunningInBackground(true)

      expect(inlineToolView.webContents.backgroundThrottlingCalls).toEqual([])
      expect(mockGameView.webContents.backgroundThrottlingCalls).toEqual([false, true, false])
      expect(inlineSideView.webContents.backgroundThrottlingCalls).toEqual([false, true, false])
    } finally {
      wm?.dispose()
      Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
    }
  })
})
