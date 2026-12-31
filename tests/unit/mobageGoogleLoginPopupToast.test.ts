import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BaseWindow, Rectangle, WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { electronMocks } = vi.hoisted(() => ({
  electronMocks: {
    showMessageBox: vi.fn<(...args: unknown[]) => Promise<{ response: number; checkboxChecked: boolean }>>(
      async () => ({ response: 1, checkboxChecked: false }),
    ),
    openExternal: vi.fn(async () => {}),
    fromWebContents: vi.fn(() => null),
  },
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
    isPackaged: false,
    getVersion: () => '1.0.0-test',
  },
  BaseWindow: class {},
  BrowserWindow: class {
    static fromWebContents = electronMocks.fromWebContents
  },
  Menu: { buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })) },
  clipboard: { readText: vi.fn(() => ''), writeText: vi.fn(), read: vi.fn(() => []) },
  dialog: {
    showMessageBox: electronMocks.showMessageBox,
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeListener: vi.fn(), removeHandler: vi.fn() },
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
  },
  session: { fromPartition: () => ({}) },
  shell: {
    openExternal: electronMocks.openExternal,
    showItemInFolder: vi.fn(),
  },
}))

import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_GAME_ENTRY,
  DEFAULT_PROFILE_COLOR,
  type ProfileInfo,
} from '@shared/types'
import {
  MOBAGE_ACCOUNT_SETTING_URL,
  MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
  MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
  resolvePopupToastAnchorBounds,
} from '../../src/main/mobageGoogleLoginHint'
import {
  ProfileRuntime,
  type ProfileRuntimeFactories,
} from '../../src/main/profileRuntime'
import { GameViewController } from '../../src/main/window/gameViewController'
import { OverlayLifecyclePool, type ManagedOverlayEntry } from '../../src/main/window/overlayLifecyclePool'
import { PopupToastOverlayPool } from '../../src/main/window/popupToastOverlayPool'
import { CompanionWindowManager } from '../../src/main/companionWindow'
import { classifyWebContentsRole } from '../../src/main/diagnosticsSnapshotHelpers'
import type { CompanionWindowEntry } from '../../src/main/companion/types'
import { resolveTopToastOverlayForIpc } from '../../src/main/ipc/layoutNavIpc'
import type { TopToastOverlay } from '../../src/main/topToastOverlay'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-popup-toast-test-'))
  tempDirs.push(dir)
  return dir
}

interface MockToastOverlay {
  overlayWc: WebContents
  init: ReturnType<typeof vi.fn>
  show: ReturnType<typeof vi.fn>
  syncBounds: ReturnType<typeof vi.fn>
  syncOpacity: ReturnType<typeof vi.fn>
  syncAlwaysOnTop: ReturnType<typeof vi.fn>
  hideImmediate: ReturnType<typeof vi.fn>
  hideById: ReturnType<typeof vi.fn>
  setTheme: ReturnType<typeof vi.fn>
  setLanguage: ReturnType<typeof vi.fn>
  setInteractive: ReturnType<typeof vi.fn>
  setHover: ReturnType<typeof vi.fn>
  handleAction: ReturnType<typeof vi.fn>
  ownsWebContents: ReturnType<typeof vi.fn>
  dispose: ReturnType<typeof vi.fn>
}

function makeMockToastOverlay(id: number): MockToastOverlay {
  const overlayWc = { id: 9000 + id, isDestroyed: () => false } as unknown as WebContents
  return {
    overlayWc,
    init: vi.fn(),
    show: vi.fn(() => true),
    syncBounds: vi.fn(),
    syncOpacity: vi.fn(),
    syncAlwaysOnTop: vi.fn(),
    hideImmediate: vi.fn(),
    hideById: vi.fn(() => true),
    setTheme: vi.fn(),
    setLanguage: vi.fn(),
    setInteractive: vi.fn(),
    setHover: vi.fn(),
    handleAction: vi.fn(() => true),
    ownsWebContents: vi.fn((wc: WebContents) => wc === overlayWc),
    dispose: vi.fn(),
  }
}

interface MockWindowHandle extends EventEmitter {
  bounds: Rectangle
  minimized: boolean
  visible: boolean
  destroyed: boolean
  close: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  isMinimized: () => boolean
  isVisible: () => boolean
  getContentBounds: () => Rectangle
}

function makeMockWindow(contentBounds: Rectangle): MockWindowHandle {
  return Object.assign(new EventEmitter(), {
    bounds: { ...contentBounds },
    minimized: false,
    visible: true,
    destroyed: false,
    close: vi.fn(),
    isDestroyed() {
      return this.destroyed
    },
    isMinimized() {
      return this.minimized
    },
    isVisible() {
      return this.visible
    },
    getContentBounds() {
      return { ...this.bounds }
    },
  }) as MockWindowHandle
}

function bw(win: MockWindowHandle): BaseWindow {
  return win as unknown as BaseWindow
}

interface HarnessOverrides {
  getEffectiveWindowOpacity?: () => number
  companionWindowsExtras?: Record<string, unknown>
}

function makeRuntimeHarness(overrides?: HarnessOverrides) {
  const profileDataDir = makeTempDir()
  const allOverlays: MockToastOverlay[] = []
  let overlaySeq = 0
  const nextOverlay = (): MockToastOverlay => {
    overlaySeq += 1
    const mock = makeMockToastOverlay(overlaySeq)
    allOverlays.push(mock)
    return mock
  }

  const mainWindow = makeMockWindow({ x: 0, y: 0, width: 1280, height: 800 })
  const shellWc = { id: 1, isDestroyed: () => false, send: vi.fn() } as unknown as WebContents
  const overlayPool = new OverlayLifecyclePool()

  const windowManager = {
    getMainWindow: vi.fn(() => mainWindow),
    getShellWebContents: vi.fn(() => shellWc),
    getTopToastAnchorBounds: vi.fn(() => ({ x: 0, y: 34, width: 1200, height: 766 })),
    isOnboardingActive: vi.fn(() => false),
    ownsWebContents: vi.fn(() => false),
    getLayoutState: vi.fn(() => ({
      rightWidth: 400,
      activeTab: 'tarou',
      rightCollapsed: true,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      isMuted: false,
      tarouManageOpen: false,
      greeTouchEmulation: 'off',
      greeFocusEmulation: true,
      gameZoomFactor: 1,
      alwaysOnTop: false,
      gameEntry: DEFAULT_GAME_ENTRY,
    })),
    setToolPanelDelegate: vi.fn(),
    setCompanionTouchEmulationSync: vi.fn(),
    setCompanionFocusEmulationSync: vi.fn(),
    setPrimarySidePanelAudioEnabled: vi.fn(),
    registerOverlay: vi.fn((entry: ManagedOverlayEntry) => overlayPool.register(entry)),
    disposeManagedOverlays: vi.fn(() => overlayPool.disposeAll()),
    dispose: vi.fn(),
    setTheme: vi.fn((theme: 'light' | 'dark') => overlayPool.syncTheme(theme)),
    setLanguage: vi.fn((lang: 'zh' | 'en' | 'ja') => overlayPool.syncLanguage(lang)),
    setWindowOpacity: vi.fn((opacity: number) => overlayPool.syncOpacity(opacity)),
    syncWinNativeTopDragBand: vi.fn(() => false),
    hideOverlaysForBossKey: vi.fn((muteOnHide: boolean) => overlayPool.hideForBossKey(muteOnHide)),
    hideForBossKey: vi.fn(),
  }

  const companionWindowsBase = {
    ownsWebContents: vi.fn(() => false),
    dispose: vi.fn(),
    syncFloatingBalls: vi.fn(),
    syncWindowOpacity: vi.fn(),
    hideForBossKey: vi.fn(),
    ...overrides?.companionWindowsExtras,
  }

  const factories: Partial<ProfileRuntimeFactories> = {
    createSessionController: () =>
      ({
        getSession: vi.fn(() => ({})),
        preconnectGreeAuthOrigins: vi.fn(),
      }) as never,
    createDownloadManager: () =>
      ({ attachSession: vi.fn(), dispose: vi.fn() }) as never,
    createWindowDockManager: () =>
      ({ dispose: vi.fn(), setAnchorWindow: vi.fn() }) as never,
    createWindowManager: () => windowManager as never,
    createToolPanelWindow: () =>
      ({
        ownsWebContents: vi.fn(() => false),
        getWebContents: vi.fn(() => null),
        getWindow: vi.fn(() => null),
        hideForBossKey: vi.fn(),
        dispose: vi.fn(),
      }) as never,
    createFloatingBallManager: () =>
      ({
        registerRuntime: vi.fn(),
        unregisterRuntime: vi.fn(),
        dispose: vi.fn(),
      }) as never,
    createCompanionWindows: () => companionWindowsBase as never,
    createExtensionBridge: () =>
      ({
        setDockManager: vi.fn(),
        getCompatProfile: vi.fn(() => null),
        setPrimaryExtensionAudioEnabled: vi.fn(),
        syncPopupsOpacity: vi.fn(),
        hidePopupsForBossKey: vi.fn(),
        dispose: vi.fn(),
        stop: vi.fn(async () => {}),
      }) as never,
    createExtensionRegistry: () => ({ setSession: vi.fn(), unloadAll: vi.fn() }) as never,
    createTarouHost: () =>
      ({
        isSoundEnabled: vi.fn(() => false),
        setOnStatusChange: vi.fn(),
        getStatus: vi.fn(() => ({ loaded: false })),
        dispose: vi.fn(),
      }) as never,
    createCustomExtensionHost: () =>
      ({ setOnStatusChange: vi.fn(), dispose: vi.fn() }) as never,
    createUserscriptHost: () =>
      ({ setOnStatusChange: vi.fn(), dispose: vi.fn() }) as never,
    createGameSurfaceOverlay: () =>
      ({ ownsWebContents: vi.fn(() => false) }) as never,
    createTopToastOverlay: () => nextOverlay() as unknown as TopToastOverlay,
    createImmersiveHandleOverlay: () =>
      ({ ownsWebContents: vi.fn(() => false) }) as never,
  }

  const profile: ProfileInfo = {
    id: 'main',
    name: 'Main',
    partition: 'persist:gbf-game',
    color: DEFAULT_PROFILE_COLOR,
    createdAt: 1,
    isDefault: true,
    isPrimary: true,
    isRunning: true,
  }

  const settingsSnapshot = {
    ...DEFAULT_APP_SETTINGS,
    language: 'zh' as const,
    theme: 'light' as const,
  }
  const appSettingsManager = {
    getSettings: vi.fn(() => ({ ...settingsSnapshot })),
    getSetting: vi.fn(<K extends keyof typeof settingsSnapshot>(key: K) => settingsSnapshot[key]),
    getTrackpadSwipeConfig: vi.fn(() => ({ enabled: false, backDirection: 'right' as const })),
  }

  const runtime = new ProfileRuntime({
    profile,
    profileDataDir,
    appRootDir: profileDataDir,
    preloadDir: '/tmp/preload',
    rendererDir: '/tmp/renderer',
    engineManager: { getInfo: () => ({ mode: 'attached' }) } as never,
    appSettingsManager: appSettingsManager as never,
    bookmarkManager: { unregisterRuntime: vi.fn() } as never,
    gestureManager: { unregisterRuntime: vi.fn() } as never,
    ...(overrides?.getEffectiveWindowOpacity
      ? { getEffectiveWindowOpacity: overrides.getEffectiveWindowOpacity }
      : {}),
    factories,
  })

  const mainOverlay = allOverlays[0]!
  return {
    runtime,
    mainWindow,
    mainOverlay,
    allOverlays,
    windowManager,
    overlayPool,
    appSettingsManager,
  }
}

describe('resolvePopupToastAnchorBounds', () => {
  it('returns content bounds in screen coordinates only when the window is alive and visible', () => {
    const win = makeMockWindow({ x: 140, y: 120, width: 508, height: 700 })
    expect(resolvePopupToastAnchorBounds(bw(win))).toEqual({ x: 140, y: 120, width: 508, height: 700 })

    win.minimized = true
    expect(resolvePopupToastAnchorBounds(bw(win))).toBeNull()
    win.minimized = false

    win.visible = false
    expect(resolvePopupToastAnchorBounds(bw(win))).toBeNull()
    win.visible = true

    win.destroyed = true
    expect(resolvePopupToastAnchorBounds(bw(win))).toBeNull()

    expect(resolvePopupToastAnchorBounds(null)).toBeNull()
    expect(resolvePopupToastAnchorBounds(undefined)).toBeNull()
    expect(
      resolvePopupToastAnchorBounds({ isDestroyed: () => false } as unknown as BaseWindow),
    ).toBeNull()
    expect(
      resolvePopupToastAnchorBounds(bw(makeMockWindow({ x: 0, y: 0, width: 0, height: 100 }))),
    ).toBeNull()
  })
})

describe('ProfileRuntime popup-anchored Mobage Google login toast', () => {
  beforeEach(() => {
    electronMocks.showMessageBox.mockReset()
    electronMocks.showMessageBox.mockResolvedValue({ response: 1, checkboxChecked: false })
    electronMocks.openExternal.mockClear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup
      }
    }
  })

  it('attaches a dedicated TopToastOverlay on the triggering login popup below its title bar, and not on the main window', async () => {
    const h = makeRuntimeHarness()
    const popupWin = makeMockWindow({ x: 140, y: 120, width: 508, height: 700 })

    const shown = h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))
    expect(shown).toBe(true)
    expect(h.allOverlays).toHaveLength(2)

    const popupOverlay = h.allOverlays[1]!
    expect(popupOverlay.init).toHaveBeenCalledWith(popupWin)
    expect(popupOverlay.show).toHaveBeenCalledTimes(1)
    expect(popupOverlay.show.mock.calls[0]?.[0]).toEqual({
      title: 'Google 登录可能受限',
      message: '内置浏览器直连常会拦截或弹安全密钥，建议改用 Mobage 邮箱密码',
    })
    expect(popupOverlay.show.mock.calls[0]?.[1]).toEqual({
      x: 140,
      y: 120,
      width: 508,
      height: 700,
    })
    expect(popupOverlay.show.mock.calls[0]?.[2]).toMatchObject({
      id: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
      durationMs: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
      action: {
        id: MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID,
        label: '查看解决办法',
      },
    })
    expect(h.mainOverlay.show).not.toHaveBeenCalled()
    expect(h.mainOverlay.hideById).toHaveBeenCalledWith(MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID)

    // Toast overlay owns only its own renderer WebContents so IPC ownership resolves back here.
    expect(h.runtime.resolveTopToastOverlayForSender(popupOverlay.overlayWc)).toBe(popupOverlay)
    expect(h.runtime.resolveTopToastOverlayForSender(popupOverlay.overlayWc)).not.toBe(
      h.mainOverlay,
    )
    expect(h.runtime.ownsWebContents(popupOverlay.overlayWc)).toBe(true)

    await h.runtime.dispose()
  })

  it('follows popup move/resize, hides on minimize, reuses session on cooldown expiry, and disposes on popup close', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    const h = makeRuntimeHarness()
    const popupWin = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(true)
    const popupOverlay = h.allOverlays[1]!

    // Cooldown deduplicates within 30s on the same popup.
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(false)
    expect(popupOverlay.show).toHaveBeenCalledTimes(1)

    // Move and resize sync strip bounds without recreating the overlay.
    popupWin.bounds = { x: 260, y: 80, width: 560, height: 720 }
    popupWin.emit('move')
    expect(popupOverlay.syncBounds).toHaveBeenLastCalledWith({
      x: 260,
      y: 80,
      width: 560,
      height: 720,
    })

    popupWin.emit('minimize')
    expect(popupOverlay.hideImmediate).toHaveBeenCalledTimes(1)

    // After cooldown a new detection refreshes the SAME overlay on this window.
    nowSpy.mockReturnValue(41_000)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(true)
    expect(h.allOverlays).toHaveLength(2)
    expect(popupOverlay.show).toHaveBeenCalledTimes(2)

    // Closing the popup disposes the overlay and unhooks window listeners.
    expect(popupWin.listenerCount('move')).toBeGreaterThan(0)
    popupWin.emit('closed')
    expect(popupOverlay.dispose).toHaveBeenCalledTimes(1)
    expect(h.runtime.resolveTopToastOverlayForSender(popupOverlay.overlayWc)).toBeNull()
    expect(h.runtime.ownsWebContents(popupOverlay.overlayWc)).toBe(false)
    expect(popupWin.listenerCount('move')).toBe(0)
    expect(popupWin.listenerCount('resize')).toBe(0)
    expect(popupWin.listenerCount('closed')).toBe(0)

    await h.runtime.dispose()
  })

  it('opens help dialog parented to the popup on action click and stops session toasts afterwards', async () => {
    const h = makeRuntimeHarness()
    const popupWin = makeMockWindow({ x: 50, y: 60, width: 508, height: 700 })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(true)
    const popupOverlay = h.allOverlays[1]!
    const showOpts = popupOverlay.show.mock.calls[0]?.[2] as {
      action: { onClick: () => void }
    }

    electronMocks.showMessageBox.mockResolvedValue({ response: 0, checkboxChecked: false })
    showOpts.action.onClick()

    await vi.waitFor(() => {
      expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1)
    })
    expect(electronMocks.showMessageBox.mock.calls[0]?.[0]).toBe(bw(popupWin))
    await vi.waitFor(() => {
      expect(electronMocks.openExternal).toHaveBeenCalledWith(MOBAGE_ACCOUNT_SETTING_URL)
    })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(false)
    await h.runtime.dispose()
  })

  it('falls back to the main window toast when source is main window, missing, minimized, or destroyed', async () => {
    const cases: Array<'undefined' | 'main' | 'minimized' | 'destroyed'> = [
      'undefined',
      'main',
      'minimized',
      'destroyed',
    ]

    for (const mode of cases) {
      const h = makeRuntimeHarness()
      const popupWin = makeMockWindow({ x: 50, y: 60, width: 508, height: 700 })
      if (mode === 'minimized') popupWin.minimized = true
      if (mode === 'destroyed') popupWin.destroyed = true

      const source =
        mode === 'undefined' ? undefined : mode === 'main' ? bw(h.mainWindow) : bw(popupWin)
      expect(h.runtime.notifyMobageGoogleLoginHint(source)).toBe(true)
      expect(h.allOverlays).toHaveLength(1)
      expect(h.mainOverlay.show).toHaveBeenCalledTimes(1)
      expect(h.mainOverlay.show.mock.calls[0]?.[1]).toEqual({
        x: 0,
        y: 34,
        width: 1200,
        height: 766,
      })
      expect(h.runtime.resolveTopToastOverlayForSender(h.mainOverlay.overlayWc)).toBe(
        h.mainOverlay,
      )
      await h.runtime.dispose()
    }
  })

  it('disposes all live popup toast overlays when the runtime is disposed', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    const h = makeRuntimeHarness()
    const popupA = makeMockWindow({ x: 100, y: 100, width: 500, height: 700 })
    const popupB = makeMockWindow({ x: 700, y: 100, width: 500, height: 700 })

    h.runtime.notifyMobageGoogleLoginHint(bw(popupA))
    nowSpy.mockReturnValue(50_000)
    h.runtime.notifyMobageGoogleLoginHint(bw(popupB))
    expect(h.allOverlays).toHaveLength(3)

    await h.runtime.dispose()
    expect(h.allOverlays[1]!.dispose).toHaveBeenCalled()
    expect(h.allOverlays[2]!.dispose).toHaveBeenCalled()
    expect(h.runtime.resolveTopToastOverlayForSender(h.allOverlays[1]!.overlayWc)).toBeNull()
  })

  it('forwards sourceWindow through GameViewController observer callback', () => {
    const wc = Object.assign(new EventEmitter(), {
      getURL: () => 'https://connect.mobage.jp/login',
      isDestroyed: () => false,
    }) as unknown as Electron.WebContents
    const onDetected = vi.fn()
    const childWin = makeMockWindow({ x: 10, y: 20, width: 508, height: 700 })

    const ctrl = Object.create(GameViewController.prototype) as {
      callbacks: Record<string, unknown>
      attachMobageGoogleLoginObserverForWc: (
        targetWc: Electron.WebContents,
        opts?: { openerUrl?: string; sourceWindow?: BaseWindow | null },
      ) => void
    }
    ctrl.callbacks = { isClosingOrDisposed: () => false, onMobageGoogleLoginDetected: onDetected }
    ctrl.attachMobageGoogleLoginObserverForWc(wc, { sourceWindow: bw(childWin) })

    wc.emit('did-start-navigation', {
      url: 'https://connect.mobage.jp/federate/google?client_id=x',
      isMainFrame: true,
      isSameDocument: false,
    })
    expect(onDetected).toHaveBeenCalledWith(bw(childWin))
  })

  it('review #1: performs zero overlay creation and main-toast dismissal when throttled or already dismissed for session', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    const h = makeRuntimeHarness()
    const popupA = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })
    const popupB = makeMockWindow({ x: 300, y: 100, width: 508, height: 700 })
    const popupC = makeMockWindow({ x: 500, y: 100, width: 508, height: 700 })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupA))).toBe(true)
    const popupAOverlay = h.allOverlays[1]!
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(1)

    // Another popup triggers during 30s cooldown: must NOT create an overlay or dismiss anything.
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupB))).toBe(false)
    expect(h.allOverlays).toHaveLength(2)
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(1)
    expect(popupAOverlay.show).toHaveBeenCalledTimes(1)

    // User opens help dialog (cancel/close, response=1) -> session-wide suppression.
    const showOpts = popupAOverlay.show.mock.calls[0]?.[2] as {
      action: { onClick: () => void }
    }
    showOpts.action.onClick()
    await vi.waitFor(() => expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1))

    nowSpy.mockReturnValue(500_000)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupC))).toBe(false)
    expect(h.allOverlays).toHaveLength(2)
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(1)

    // Delivery failure must not clear main toast and must not consume cooldown.
    const h2 = makeRuntimeHarness()
    const popupX = makeMockWindow({ x: 80, y: 80, width: 508, height: 700 })
    expect(h2.runtime.notifyMobageGoogleLoginHint(bw(popupX))).toBe(true)
    expect(h2.mainOverlay.hideById).toHaveBeenCalledTimes(1)

    nowSpy.mockReturnValue(600_000)
    const popupXOverlay = h2.allOverlays[1]!
    popupXOverlay.show.mockReturnValueOnce(false)
    expect(h2.runtime.notifyMobageGoogleLoginHint(bw(popupX))).toBe(false)
    expect(h2.mainOverlay.hideById).toHaveBeenCalledTimes(1)
    // Immediate retry succeeds because failed delivery did not consume cooldown.
    expect(h2.runtime.notifyMobageGoogleLoginHint(bw(popupX))).toBe(true)
    expect(h2.mainOverlay.hideById).toHaveBeenCalledTimes(2)

    await h.runtime.dispose()
    await h2.runtime.dispose()
  })

  it('review #2: reuses CompanionWindowManager entry TopToastOverlay for companion sources instead of popup sessions', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    const companionWin = makeMockWindow({ x: 20, y: 30, width: 360, height: 700 })
    const companionOverlay = makeMockToastOverlay(777)
    const showEntryTopToast = vi.fn<(...args: unknown[]) => boolean>(() => true)
    const hasGameEntryWindow = vi.fn((w: BaseWindow | null | undefined) => w === bw(companionWin))
    const resolveTopToastOverlayForSender = vi.fn((wc: WebContents) =>
      wc === companionOverlay.overlayWc ? companionOverlay : null,
    )

    const h = makeRuntimeHarness({
      companionWindowsExtras: {
        hasGameEntryWindow,
        showEntryTopToast,
        resolveTopToastOverlayForSender,
      },
    })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(companionWin))).toBe(true)
    expect(showEntryTopToast).toHaveBeenCalledTimes(1)
    expect(showEntryTopToast.mock.calls[0]?.[0]).toBe(bw(companionWin))
    expect(showEntryTopToast.mock.calls[0]?.[2]).toMatchObject({
      id: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID,
      durationMs: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS,
    })
    // No extra popup toast overlay created on top of the companion's own entry.topToastOverlay.
    expect(h.allOverlays).toHaveLength(1)
    expect(h.mainOverlay.show).not.toHaveBeenCalled()
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(1)

    expect(h.runtime.resolveTopToastOverlayForSender(companionOverlay.overlayWc)).toBe(
      companionOverlay,
    )
    expect(h.runtime.ownsWebContents(companionOverlay.overlayWc)).toBe(true)

    // Companion hidden/unable to show returns false -> no main dismissal, no cooldown consumed.
    nowSpy.mockReturnValue(60_000)
    showEntryTopToast.mockReturnValueOnce(false)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(companionWin))).toBe(false)
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(1)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(companionWin))).toBe(true)
    expect(h.mainOverlay.hideById).toHaveBeenCalledTimes(2)

    await h.runtime.dispose()
  })

  it('review #3: syncs initial opacity plus theme/language/opacity/boss-key updates to popup toast overlays', async () => {
    const h = makeRuntimeHarness({ getEffectiveWindowOpacity: () => 0.75 })
    const popupWin = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(true)
    const popupOverlay = h.allOverlays[1]!
    expect(popupOverlay.syncOpacity).toHaveBeenCalledWith(0.75)

    h.runtime.setTheme('dark')
    expect(h.windowManager.setTheme).toHaveBeenCalledWith('dark')
    expect(popupOverlay.setTheme).toHaveBeenCalledWith('dark')

    h.runtime.setLanguage('ja')
    expect(h.windowManager.setLanguage).toHaveBeenCalledWith('ja')
    expect(popupOverlay.setLanguage).toHaveBeenCalledWith('ja')

    h.runtime.syncWindowOpacity(0.4)
    expect(popupOverlay.syncOpacity).toHaveBeenLastCalledWith(0.4)

    const hideCallsBeforeBoss = popupOverlay.hideImmediate.mock.calls.length
    h.runtime.hideForBossKey(true)
    expect(popupOverlay.hideImmediate.mock.calls.length).toBeGreaterThan(hideCallsBeforeBoss)

    // Registered via ManagedOverlayEntry: alwaysOnTop & display-metrics broadcasts reach popup overlays too.
    h.overlayPool.syncAlwaysOnTop(true)
    expect(popupOverlay.syncAlwaysOnTop).toHaveBeenLastCalledWith(true)

    popupWin.bounds = { x: 180, y: 140, width: 520, height: 710 }
    h.overlayPool.syncDisplayMetrics()
    expect(popupOverlay.syncBounds).toHaveBeenLastCalledWith({
      x: 180,
      y: 140,
      width: 520,
      height: 710,
    })

    await h.runtime.dispose()
  })

  it('short-circuits throttled or dismissed notifications before settings clones or show-retry listeners', async () => {
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(10_000)
    const h = makeRuntimeHarness()
    const popupVisible = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })
    const popupHidden = makeMockWindow({ x: 200, y: 100, width: 508, height: 700 })
    popupHidden.visible = false

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupVisible))).toBe(true)
    h.appSettingsManager.getSettings.mockClear()
    h.appSettingsManager.getSetting.mockClear()

    // During 30s cooldown: zero getSettings() clones, zero getSetting() calls, zero show listeners.
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupHidden))).toBe(false)
    expect(h.appSettingsManager.getSettings).not.toHaveBeenCalled()
    expect(h.appSettingsManager.getSetting).not.toHaveBeenCalled()
    expect(popupHidden.listenerCount('show')).toBe(0)

    // After user opens help dialog, even past cooldown there is zero work or listener registration.
    const onClick = (
      h.allOverlays[1]!.show.mock.calls[0]?.[2] as { action: { onClick: () => void } }
    ).action.onClick
    onClick()
    await vi.waitFor(() => expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1))
    h.appSettingsManager.getSettings.mockClear()
    h.appSettingsManager.getSetting.mockClear()

    nowSpy.mockReturnValue(500_000)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupHidden))).toBe(false)
    expect(h.appSettingsManager.getSettings).not.toHaveBeenCalled()
    expect(h.appSettingsManager.getSetting).not.toHaveBeenCalled()
    expect(popupHidden.listenerCount('show')).toBe(0)

    await h.runtime.dispose()
  })

  it('review #4: falls back help dialog parent to main window when popup was destroyed, then unparented if main also gone', async () => {
    const h1 = makeRuntimeHarness()
    const popupA = makeMockWindow({ x: 50, y: 60, width: 508, height: 700 })
    expect(h1.runtime.notifyMobageGoogleLoginHint(bw(popupA))).toBe(true)
    const onClickA = (
      h1.allOverlays[1]!.show.mock.calls[0]?.[2] as { action: { onClick: () => void } }
    ).action.onClick

    popupA.destroyed = true
    electronMocks.showMessageBox.mockClear()
    onClickA()
    await vi.waitFor(() => expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1))
    expect(electronMocks.showMessageBox.mock.calls[0]).toHaveLength(2)
    expect(electronMocks.showMessageBox.mock.calls[0]?.[0]).toBe(bw(h1.mainWindow))
    await h1.runtime.dispose()

    electronMocks.showMessageBox.mockClear()
    const h2 = makeRuntimeHarness()
    const popupB = makeMockWindow({ x: 50, y: 60, width: 508, height: 700 })
    expect(h2.runtime.notifyMobageGoogleLoginHint(bw(popupB))).toBe(true)
    const onClickB = (
      h2.allOverlays[1]!.show.mock.calls[0]?.[2] as { action: { onClick: () => void } }
    ).action.onClick

    popupB.destroyed = true
    h2.mainWindow.destroyed = true
    onClickB()
    await vi.waitFor(() => expect(electronMocks.showMessageBox).toHaveBeenCalledTimes(1))
    expect(electronMocks.showMessageBox.mock.calls[0]).toHaveLength(1)
    await h2.runtime.dispose()
  })

  it('edge #1: defers not-yet-visible popup to show without cooldown consumption or main-window flash', async () => {
    const h = makeRuntimeHarness()
    const popupWin = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })
    popupWin.visible = false

    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(false)
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(false)
    // At most one pending show retry listener is registered.
    expect(popupWin.listenerCount('show')).toBe(1)
    expect(h.allOverlays).toHaveLength(1)
    expect(h.mainOverlay.show).not.toHaveBeenCalled()
    expect(h.mainOverlay.hideById).not.toHaveBeenCalled()

    popupWin.visible = true
    popupWin.emit('show')
    expect(popupWin.listenerCount('show')).toBe(0)
    expect(h.allOverlays).toHaveLength(2)
    const popupOverlay = h.allOverlays[1]!
    expect(popupOverlay.init).toHaveBeenCalledWith(popupWin)
    expect(popupOverlay.show).toHaveBeenCalledTimes(1)
    expect(h.mainOverlay.show).not.toHaveBeenCalled()
    // Cooldown now applies because toast was actually delivered on the popup.
    expect(h.runtime.notifyMobageGoogleLoginHint(bw(popupWin))).toBe(false)

    await h.runtime.dispose()
  })

  it('edge #1: closes or runtime dispose cancels pending show retry cleanly', async () => {
    const h1 = makeRuntimeHarness()
    const popupA = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })
    popupA.visible = false
    h1.runtime.notifyMobageGoogleLoginHint(bw(popupA))
    expect(popupA.listenerCount('show')).toBe(1)

    await h1.runtime.dispose()
    expect(popupA.listenerCount('show')).toBe(0)
    expect(popupA.listenerCount('closed')).toBe(0)
    popupA.visible = true
    popupA.emit('show')
    expect(h1.allOverlays).toHaveLength(1)

    const h2 = makeRuntimeHarness()
    const popupB = makeMockWindow({ x: 100, y: 100, width: 508, height: 700 })
    popupB.visible = false
    h2.runtime.notifyMobageGoogleLoginHint(bw(popupB))
    expect(popupB.listenerCount('show')).toBe(1)
    popupB.destroyed = true
    popupB.emit('closed')
    expect(popupB.listenerCount('show')).toBe(0)
    await h2.runtime.dispose()
  })
})

describe('resolveTopToastOverlayForIpc', () => {
  it('resolves popup and main toast overlays through runtime.resolveTopToastOverlayForSender', () => {
    const mainOverlay = makeMockToastOverlay(1)
    const popupOverlay = makeMockToastOverlay(2)
    const runtime = {
      topToastOverlay: mainOverlay,
      resolveTopToastOverlayForSender: vi.fn((wc: WebContents) => {
        if (mainOverlay.ownsWebContents(wc)) return mainOverlay
        if (popupOverlay.ownsWebContents(wc)) return popupOverlay
        return null
      }),
    }

    expect(
      resolveTopToastOverlayForIpc(
        runtime as unknown as ProfileRuntime,
        popupOverlay.overlayWc,
      ),
    ).toBe(popupOverlay)
    expect(
      resolveTopToastOverlayForIpc(runtime as unknown as ProfileRuntime, mainOverlay.overlayWc),
    ).toBe(mainOverlay)
    expect(
      resolveTopToastOverlayForIpc(runtime as unknown as ProfileRuntime, { id: 999 } as WebContents),
    ).toBeNull()
  })

  it('falls back to runtime.topToastOverlay for minimal test doubles without resolveTopToastOverlayForSender', () => {
    const mainOverlay = makeMockToastOverlay(1)
    const runtime = { topToastOverlay: mainOverlay }

    expect(
      resolveTopToastOverlayForIpc(runtime as unknown as ProfileRuntime, mainOverlay.overlayWc),
    ).toBe(mainOverlay)
    expect(
      resolveTopToastOverlayForIpc(runtime as unknown as ProfileRuntime, { id: 999 } as WebContents),
    ).toBeNull()
  })
})

describe('CompanionWindowManager entry TopToastOverlay helpers (review #2)', () => {
  interface ManagerHarnessType {
    windows: Map<string, CompanionWindowEntry>
    getTheme: () => 'dark' | 'light'
    getLanguage: () => 'zh' | 'en' | 'ja'
    hasGameEntryWindow: (win: BaseWindow | null | undefined) => boolean
    showEntryTopToast: (
      win: BaseWindow,
      payload: { title: string; message: string },
      options?: unknown,
    ) => boolean
    resolveTopToastOverlayForSender: (wc: WebContents) => TopToastOverlay | null
  }

  function makeManagerHarness() {
    const mgr = Object.create(CompanionWindowManager.prototype) as ManagerHarnessType
    mgr.windows = new Map()
    mgr.getTheme = () => 'dark'
    mgr.getLanguage = () => 'en'

    const gameWin = makeMockWindow({ x: 10, y: 50, width: 360, height: 700 })
    const gameOverlay = makeMockToastOverlay(61)
    const gameEntry = {
      windowKey: 'companion:1',
      windowKind: 'game',
      win: gameWin,
      topBarHeight: 34,
      gameClipView: { getBounds: () => null },
      lastClipBounds: null,
      topToastOverlay: gameOverlay,
    } as unknown as CompanionWindowEntry

    const extWin = makeMockWindow({ x: 400, y: 50, width: 800, height: 700 })
    const extEntry = {
      windowKey: 'companion:2',
      windowKind: 'external',
      win: extWin,
      topBarHeight: 66,
      gameClipView: { getBounds: () => null },
      lastClipBounds: null,
      topToastOverlay: makeMockToastOverlay(62),
    } as unknown as CompanionWindowEntry

    mgr.windows.set(gameEntry.windowKey, gameEntry)
    mgr.windows.set(extEntry.windowKey, extEntry)
    return { mgr, gameWin, gameOverlay, extWin, extOverlay: extEntry.topToastOverlay }
  }

  it('recognizes alive game companions via hasGameEntryWindow and rejects external or unknown windows', () => {
    const { mgr, gameWin, extWin } = makeManagerHarness()
    expect(mgr.hasGameEntryWindow(bw(gameWin))).toBe(true)
    expect(mgr.hasGameEntryWindow(bw(extWin))).toBe(false)
    expect(mgr.hasGameEntryWindow(bw(makeMockWindow({ x: 0, y: 0, width: 10, height: 10 })))).toBe(false)
    expect(mgr.hasGameEntryWindow(null)).toBe(false)
  })

  it('showEntryTopToast anchors below the companion custom topBarHeight and never touches external companions', () => {
    const { mgr, gameWin, gameOverlay, extWin, extOverlay } = makeManagerHarness()
    const payload = { title: 'T', message: 'M' }
    const options = { id: MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID }

    expect(mgr.showEntryTopToast(bw(gameWin), payload, options)).toBe(true)
    // content.y (50) + topBarHeight (34) = 84, height = 700 - 34 = 666 (custom title bar never covered).
    expect(gameOverlay.show).toHaveBeenCalledWith(
      payload,
      { x: 10, y: 84, width: 360, height: 666 },
      options,
    )
    expect(gameOverlay.setTheme).toHaveBeenCalledWith('dark')
    expect(gameOverlay.setLanguage).toHaveBeenCalledWith('en')

    expect(mgr.showEntryTopToast(bw(extWin), payload, options)).toBe(false)
    expect((extOverlay as unknown as MockToastOverlay).show).not.toHaveBeenCalled()
  })

  it('resolveTopToastOverlayForSender resolves companion entry toast renderers', () => {
    const { mgr, gameOverlay } = makeManagerHarness()
    expect(mgr.resolveTopToastOverlayForSender(gameOverlay.overlayWc)).toBe(gameOverlay)
    expect(mgr.resolveTopToastOverlayForSender({ id: 1 } as WebContents)).toBeNull()
  })
})

describe('diagnostics process role classification for popup toast overlays (edge #3)', () => {
  it('labels main toast overlay and auxiliary toast overlays distinctly without breaking other roles', () => {
    const mainToastWc = { id: 1, getType: () => 'window', getURL: () => '' } as unknown as WebContents
    const popupToastWc = { id: 2, getType: () => 'window', getURL: () => '' } as unknown as WebContents
    const unknownWc = { id: 3, getType: () => 'window', getURL: () => '' } as unknown as WebContents

    const runtimeLike = {
      profileId: 'main',
      windowManager: {
        getAliveGameWebContents: () => null,
        getShellWebContents: () => null,
        getInlineToolPanelWebContents: () => null,
        getPrimarySidePanelWebContents: () => null,
        getLayoutState: () => ({}),
      },
      toolPanelWindow: {
        getWebContents: () => null,
        getPrimarySidePanelWebContents: () => null,
      },
      gameSurfaceOverlay: { ownsWebContents: () => false },
      topToastOverlay: { ownsWebContents: (wc: WebContents) => wc === mainToastWc },
      resolveTopToastOverlayForSender: (wc: WebContents) =>
        wc === popupToastWc ? { id: 'popup-toast' } : null,
      immersiveHandleOverlay: { ownsWebContents: () => false },
      companionWindows: {
        listOpenWindows: () => [],
        isAliveGameWebContents: () => false,
        ownsGameSurfaceOverlayWebContents: () => false,
        ownsWebContents: () => false,
        getInteractionKeyBySender: () => null,
      },
      extensionBridge: { getPopupWindows: () => [] },
      tarouHost: { getStatus: () => ({ enabled: false, loaded: false, soundEnabled: false }) },
      customExtensionHost: { getStatus: () => ({ masterEnabled: false, extensions: [] }) },
      userscriptHost: { getStatus: () => ({ masterEnabled: false, scripts: [] }) },
      floatingBallManager: { getState: () => ({ enabled: false, balls: [] }) },
    }

    const deps = {
      runtimes: [runtimeLike as never],
      ownsDiagnosticsWebContents: () => false,
    }
    expect(classifyWebContentsRole(mainToastWc, deps)).toBe('main:top-toast-overlay')
    expect(classifyWebContentsRole(popupToastWc, deps)).toBe('top-toast-overlay')
    expect(classifyWebContentsRole(unknownWc, deps)).toBe('wc:window')
  })
})

describe('PopupToastOverlayPool', () => {
  it('enforces maxSessions LRU eviction and syncs alwaysOnTop / display metrics via ManagedOverlayEntry', () => {
    const created: MockToastOverlay[] = []
    let seq = 0
    const pool = new PopupToastOverlayPool({
      createOverlay: () => {
        seq += 1
        const ov = makeMockToastOverlay(seq)
        created.push(ov)
        return ov as unknown as TopToastOverlay
      },
      getTheme: () => 'light',
      getLanguage: () => 'zh',
      getOpacity: () => 0.9,
      getAlwaysOnTop: () => true,
      maxSessions: 2,
    })

    const winA = makeMockWindow({ x: 0, y: 0, width: 400, height: 600 })
    const winB = makeMockWindow({ x: 100, y: 0, width: 400, height: 600 })
    const winC = makeMockWindow({ x: 200, y: 0, width: 400, height: 600 })

    expect(pool.showOnPopup(bw(winA), { title: 'A', message: 'a' })).toBe(true)
    expect(created[0]!.syncAlwaysOnTop).toHaveBeenCalledWith(true)
    expect(pool.showOnPopup(bw(winB), { title: 'B', message: 'b' })).toBe(true)
    expect(pool.showOnPopup(bw(winC), { title: 'C', message: 'c' })).toBe(true)

    // Oldest session (winA) was evicted and cleanly unhooked.
    expect(created[0]!.dispose).toHaveBeenCalledTimes(1)
    expect(winA.listenerCount('move')).toBe(0)
    expect(pool.ownsWebContents(created[0]!.overlayWc)).toBe(false)
    expect(pool.ownsWebContents(created[1]!.overlayWc)).toBe(true)
    expect(pool.ownsWebContents(created[2]!.overlayWc)).toBe(true)

    const lifecycle = new OverlayLifecyclePool()
    lifecycle.register(pool.toManagedOverlayEntry())
    lifecycle.syncAlwaysOnTop(false)
    expect(created[1]!.syncAlwaysOnTop).toHaveBeenLastCalledWith(false)
    expect(created[2]!.syncAlwaysOnTop).toHaveBeenLastCalledWith(false)

    lifecycle.disposeAll()
    expect(created[1]!.dispose).toHaveBeenCalledTimes(1)
    expect(created[2]!.dispose).toHaveBeenCalledTimes(1)
    expect(pool.showOnPopup(bw(winA), { title: 'After', message: 'disposed' })).toBe(false)
  })
})
