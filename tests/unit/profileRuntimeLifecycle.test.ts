import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  app: { getPath: () => os.tmpdir(), isPackaged: false, getVersion: () => '1.0.0-test' },
  ipcMain: { handle: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
  screen: { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }) },
  session: { fromPartition: () => ({}) },
}))

import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_GAME_ENTRY,
  DEFAULT_PROFILE_COLOR,
  type ProfileInfo,
} from '@shared/types'
import {
  ProfileRuntime,
  TAROU_RELOAD_NEEDED_TOAST_ID,
  type ProfileRuntimeFactories,
} from '../../src/main/profileRuntime'
import { DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS } from '../../src/main/extensionHostStartup'
import type { DiagnosticsSink } from '../../src/main/diagnostics'

function createDeferred<T = void>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-profile-runtime-test-'))
  tempDirs.push(dir)
  return dir
}

function makeHarness(overrides?: {
  engineReadyForSession?: Promise<void>
  bridgeStartImpl?: () => Promise<{ port: number; token: string }>
  tarouShouldGate?: boolean
  tarouInitImpl?: () => Promise<{
    loaded: boolean
    sidePanelUrl: string | null
    extensionId: string | null
    name: string | null
    version: string | null
    capabilityGaps: string[]
  }>
}) {
  const profileDataDir = makeTempDir()
  const events: string[] = []
  const recordedDiagnostics: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
  const diagnosticsSink = Object.assign(
    (input: { category: string; event: string; data?: Record<string, unknown> }) => {
      recordedDiagnostics.push(input)
    },
    { isEnabled: () => true },
  ) as DiagnosticsSink

  const mainWindow = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    close: vi.fn(),
    focus: vi.fn(),
    show: vi.fn(),
    isMinimized: () => false,
    restore: vi.fn(),
    setProgressBar: vi.fn(),
  })

  const gameWebContents = Object.assign(new EventEmitter(), {
    id: 101,
    isDestroyed: () => false,
    getURL: () => 'https://game.granbluefantasy.jp/#mypage',
  })

  const fakeSession = { id: 'sess-1' } as unknown as Electron.Session
  const shellWebContents = {
    isDestroyed: () => false,
    send: vi.fn(),
  }

  let onGameWebContentsCreatedCb: ((wc: Electron.WebContents) => void) | null = null
  let onTarouStatusChangeCb: ((status: Record<string, unknown>) => void) | null = null

  const sessionCtrl = {
    getSession: vi.fn(() => fakeSession),
    getEffectiveUserAgent: vi.fn(() => 'Mozilla/5.0 Chrome/156.0.0.0'),
    configureBaseline: vi.fn(async () => {
      events.push('configureBaseline')
    }),
    configure: vi.fn(async () => {
      events.push('configureSessionProxy')
      return 'sha256-pinned'
    }),
    resetToSystemProxy: vi.fn(async () => {
      events.push('resetToSystemProxy')
    }),
    refreshPinnedCa: vi.fn(async () => 'sha256-refreshed'),
    setGameEntry: vi.fn(),
    setMobileUaMode: vi.fn(() => 'Mozilla/5.0 Mobile Chrome/156.0.0.0'),
    preconnectGreeAuthOrigins: vi.fn(),
  }

  const downloadManager = {
    attachSession: vi.fn(),
    dispose: vi.fn(),
  }

  const windowDockManager = {
    setAnchorWindow: vi.fn(),
    setOnStateChanged: vi.fn(),
    syncAlwaysOnTop: vi.fn(),
    syncAllDockedWindows: vi.fn(),
    handleDisplayMetricsChanged: vi.fn(),
    dispose: vi.fn(),
  }

  const windowManager = {
    getLayoutState: vi.fn(() => ({
      rightWidth: 400,
      activeTab: 'tarou',
      rightCollapsed: true,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      isMuted: false,
      isDevToolsOpen: false,
      currentUrl: 'https://game.granbluefantasy.jp/',
      tarouManageOpen: false,
      skipRaidAnimCss: false,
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
    registerOverlay: vi.fn(),
    setOnContextMenuAction: vi.fn(),
    setOnToastNotification: vi.fn(),
    setOnShouldSuppressContextMenu: vi.fn(),
    setOnDeferContextMenu: vi.fn(),
    setOnIsGestureEnabled: vi.fn(),
    setOnGesturePointerEvent: vi.fn(),
    setOnGestureCancel: vi.fn(),
    setOnOverlayBoundsChanged: vi.fn(),
    setOnNativeDragEnded: vi.fn(),
    setOnBeforeInputEvent: vi.fn(),
    setIsBuiltInF5ReloadDisabled: vi.fn(),
    setOnBeforeMouseEvent: vi.fn(),
    setOnNativeRightButtonEvent: vi.fn(),
    setOnBookmarkAppCommand: vi.fn(),
    setOnGameInputFocusReset: vi.fn(),
    setOnGameWebContentsBlur: vi.fn(),
    setOnGameWebContentsCreated: vi.fn((cb: (wc: Electron.WebContents) => void) => {
      onGameWebContentsCreatedCb = cb
    }),
    createWindows: vi.fn(() => {
      events.push('createWindows')
      onGameWebContentsCreatedCb?.(gameWebContents as unknown as Electron.WebContents)
      return { mainWindow, gameView: { webContents: gameWebContents } }
    }),
    isOnboardingActive: vi.fn(() => false),
    isInlineToolPanel: vi.fn(() => false),
    syncOverlaysAlwaysOnTop: vi.fn(),
    getMainWindow: vi.fn(() => mainWindow),
    getShellWebContents: vi.fn(() => shellWebContents),
    getInlineToolPanelWebContents: vi.fn(() => null),
    getAliveGameWebContents: vi.fn(() => gameWebContents),
    getGameTabInfo: vi.fn(() => ({
      id: 101,
      windowId: 1,
      url: 'https://game.granbluefantasy.jp/#mypage',
      title: 'GBF',
    })),
    getGameClipScreenBounds: vi.fn(() => ({ x: 0, y: 34, width: 480, height: 766 })),
    getTopToastAnchorBounds: vi.fn(() => ({ x: 0, y: 34, width: 480, height: 766 })),
    shouldShowGameOverlay: vi.fn(() => true),
    shouldShowFloatingBallOverlay: vi.fn(() => true),
    getEffectiveGameScale: vi.fn(() => 1),
    getStartupMarks: vi.fn(() => ({ shownAtMs: 50, shellLoadedAtMs: 80 })),
    syncGameUserAgent: vi.fn(() => {
      events.push('syncGameUserAgent')
    }),
    commitGameNavigation: vi.fn(() => {
      events.push('commitGameNavigation')
    }),
    mountPrimarySidePanel: vi.fn(() => {
      events.push('mountPrimarySidePanel')
    }),
    setGameEntry: vi.fn(),
    isMobileTouchEmulationHoldingCdp: vi.fn(() => false),
    isMobileFocusEmulationHoldingCdp: vi.fn(() => false),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    hideOverlaysForBossKey: vi.fn(),
    restoreOverlaysFromBossKey: vi.fn(),
    disposeManagedOverlays: vi.fn(),
    dispose: vi.fn(),
    setImmersiveToolbarTrigger: vi.fn(),
    isImmersiveMode: vi.fn(() => false),
    getImmersiveToolbarTrigger: vi.fn(() => 'hover'),
    getImmersiveHandleAnchorBounds: vi.fn(() => null),
    syncWinNativeTopDragBand: vi.fn(),
    isImmersiveToolbarRevealed: vi.fn(() => false),
    setTheme: vi.fn(),
    setLanguage: vi.fn(),
    syncWindowOpacity: vi.fn(),
    ownsWebContents: vi.fn(() => false),
    focusGameView: vi.fn(),
  }

  const toolPanelWindow = {
    show: vi.fn(),
    getWindow: vi.fn(() => null),
    getWebContents: vi.fn(() => null),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    setTheme: vi.fn(),
    setLanguage: vi.fn(),
    syncWindowOpacity: vi.fn(),
    syncKeepRunningInBackground: vi.fn(),
    dispose: vi.fn(),
  }

  const floatingBallManager = {
    registerRuntime: vi.fn(),
    unregisterRuntime: vi.fn(),
    syncOverlay: vi.fn(),
    dispose: vi.fn(),
  }

  const companionWindows = {
    hasOpenGbfGameWindow: vi.fn(() => false),
    syncUserAgent: vi.fn(),
    syncGreeTouchEmulation: vi.fn(async () => {}),
    syncGreeFocusEmulation: vi.fn(async () => {}),
    syncBookmarks: vi.fn(),
    syncFloatingBalls: vi.fn(),
    syncKeepRunningInBackground: vi.fn(),
    syncTheme: vi.fn(),
    syncLanguage: vi.fn(),
    syncWindowOpacity: vi.fn(),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    ownsWebContents: vi.fn(() => false),
    dispose: vi.fn(),
  }

  const extensionBridge = {
    setDockManager: vi.fn(),
    setPrimaryExtensionAudioEnabled: vi.fn(),
    start: vi.fn(async () => {
      events.push('bridgeStart')
      if (overrides?.bridgeStartImpl) return overrides.bridgeStartImpl()
      return { port: 19999, token: 'tok' }
    }),
    stop: vi.fn(async () => {
      events.push('bridgeStop')
    }),
    attachToGameWebContents: vi.fn(() => {
      events.push('attachToGameWebContents')
    }),
    hidePopupsForBossKey: vi.fn(),
    restorePopupsFromBossKey: vi.fn(),
    syncPopupsOpacity: vi.fn(),
    setKeepRunningInBackground: vi.fn(),
    getCompatProfile: vi.fn(),
  }

  const extensionRegistry = {
    setSession: vi.fn(),
    unloadAll: vi.fn(),
  }

  const tarouHost = {
    isSoundEnabled: vi.fn(() => false),
    setOnStatusChange: vi.fn((cb: (status: Record<string, unknown>) => void) => {
      onTarouStatusChangeCb = cb
    }),
    shouldGateStartupNavigation: vi.fn(() => overrides?.tarouShouldGate ?? true),
    init: vi.fn(async () => {
      events.push('tarouInit')
      if (overrides?.tarouInitImpl) return overrides.tarouInitImpl()
      return {
        loaded: true,
        sidePanelUrl: 'chrome-extension://tarou/panel.html',
        extensionId: 'tarou',
        name: 'Tarou',
        version: '1.0.0',
        capabilityGaps: [],
      }
    }),
    getStatus: vi.fn(() => ({ loaded: true, extensionId: 'tarou', sourceDir: '/tarou' })),
    dispose: vi.fn(),
  }

  const customExtensionHost = {
    setOnStatusChange: vi.fn(),
    shouldGateStartupNavigation: vi.fn(() => false),
    init: vi.fn(async () => {
      events.push('customExtInit')
    }),
    ownsExtensionId: vi.fn(() => false),
    dispose: vi.fn(),
  }

  const userscriptHost = {
    setOnStatusChange: vi.fn(),
    shouldGateStartupNavigation: vi.fn(() => false),
    init: vi.fn(async () => {
      events.push('userscriptInit')
    }),
    canAllowClipboardAccess: vi.fn(() => false),
    dispose: vi.fn(),
  }

  const gameSurfaceOverlay = {
    init: vi.fn(),
    bookmarks: {},
    floatingBall: {},
    gesture: {},
    ownsWebContents: vi.fn(() => false),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    dispose: vi.fn(),
  }

  const topToastOverlay = {
    init: vi.fn(),
    show: vi.fn(),
    dismiss: vi.fn(() => true),
    isToastActive: vi.fn(() => false),
    syncBounds: vi.fn(),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    dispose: vi.fn(),
  }

  const immersiveHandleOverlay = {
    init: vi.fn(),
    sync: vi.fn(),
    hideImmediate: vi.fn(),
    finishNativeDrag: vi.fn(),
    hideForBossKey: vi.fn(),
    restoreFromBossKey: vi.fn(),
    dispose: vi.fn(),
  }

  const engineManager = {
    getInfo: vi.fn(() => ({
      mode: 'spawned' as const,
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: null,
      baseDir: null,
      detectedCacheDir: null,
      cacheSource: 'none' as const,
      caFingerprint256: null,
      error: null,
    })),
    ready: vi.fn(async () => ({})),
    getOrLoadPinnedCa: vi.fn(async () => ({ caPem: 'pem', sha256: 'sha256-pinned' })),
    setCaFingerprint: vi.fn(),
  }

  const appSettingsManager = {
    getSettings: vi.fn(() => ({ ...DEFAULT_APP_SETTINGS, language: 'en' as const })),
    getTrackpadSwipeConfig: vi.fn(() => ({ enabled: false, backDirection: 'right' as const })),
  }

  const bookmarkManager = {
    registerRuntime: vi.fn(),
    unregisterRuntime: vi.fn(),
    syncOverlay: vi.fn(),
    setHoveredIndex: vi.fn(),
    hasNonReloadBookmarkForKey: vi.fn(() => false),
    handleBeforeInputEvent: vi.fn(() => false),
    handleAppCommand: vi.fn(() => false),
    setGameInputFocused: vi.fn(),
    getExternalQuickSites: vi.fn(() => []),
  }

  const gestureManager = {
    registerRuntime: vi.fn(),
    unregisterRuntime: vi.fn(),
    shouldSuppressContextMenu: vi.fn(() => false),
    deferContextMenuIfTracking: vi.fn(),
    isEnabled: vi.fn(() => false),
    handlePointerEvent: vi.fn(),
    cancelActiveGesture: vi.fn(),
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

  let capturedCompanionOpts: { getDefaultMuted?: () => boolean } | null = null
  const factories: Partial<ProfileRuntimeFactories> = {
    createSessionController: () => sessionCtrl as never,
    createDownloadManager: () => downloadManager as never,
    createWindowDockManager: () => windowDockManager as never,
    createWindowManager: () => windowManager as never,
    createToolPanelWindow: () => toolPanelWindow as never,
    createFloatingBallManager: () => floatingBallManager as never,
    createCompanionWindows: (opts) => {
      capturedCompanionOpts = opts as { getDefaultMuted?: () => boolean }
      return companionWindows as never
    },
    createExtensionBridge: () => extensionBridge as never,
    createExtensionRegistry: () => extensionRegistry as never,
    createTarouHost: () => tarouHost as never,
    createCustomExtensionHost: () => customExtensionHost as never,
    createUserscriptHost: () => userscriptHost as never,
    createGameSurfaceOverlay: () => gameSurfaceOverlay as never,
    createTopToastOverlay: () => topToastOverlay as never,
    createImmersiveHandleOverlay: () => immersiveHandleOverlay as never,
  }

  const runtime = new ProfileRuntime({
    profile,
    profileDataDir,
    appRootDir: profileDataDir,
    preloadDir: '/tmp/preload',
    rendererDir: '/tmp/renderer',
    engineManager: engineManager as never,
    appSettingsManager: appSettingsManager as never,
    bookmarkManager: bookmarkManager as never,
    gestureManager: gestureManager as never,
    diagnosticsSink,
    engineReadyForSession: overrides?.engineReadyForSession ?? Promise.resolve(),
    factories,
  })

  return {
    runtime,
    events,
    recordedDiagnostics,
    mocks: {
      mainWindow,
      gameWebContents,
      shellWebContents,
      sessionCtrl,
      downloadManager,
      windowDockManager,
      windowManager,
      toolPanelWindow,
      floatingBallManager,
      companionWindows,
      extensionBridge,
      extensionRegistry,
      tarouHost,
      customExtensionHost,
      userscriptHost,
      gameSurfaceOverlay,
      topToastOverlay,
      immersiveHandleOverlay,
      engineManager,
      bookmarkManager,
      gestureManager,
      appSettingsManager,
      getCompanionOpts: () => capturedCompanionOpts,
      emitTarouStatus: (status: Record<string, unknown>) => onTarouStatusChangeCb?.(status),
    },
  }
}

describe('ProfileRuntime lifecycle orchestration (behavioural)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.useRealTimers()
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup
      }
    }
  })

  it('aborts startup cleanly without creating windows if disposed while extensionBridge.start() is pending', async () => {
    const bridgeDeferred = createDeferred<{ port: number; token: string }>()
    const h = makeHarness({
      bridgeStartImpl: () => bridgeDeferred.promise,
    })

    const startPromise = h.runtime.start()
    await h.runtime.dispose()
    bridgeDeferred.resolve({ port: 19999, token: 'tok' })
    await startPromise

    expect(h.mocks.windowManager.createWindows).not.toHaveBeenCalled()
    expect(h.mocks.gameSurfaceOverlay.init).not.toHaveBeenCalled()
    expect(h.mocks.sessionCtrl.configureBaseline).not.toHaveBeenCalled()
    expect(h.mocks.windowManager.commitGameNavigation).not.toHaveBeenCalled()
  })

  it('aborts startup before configuring session or navigating if disposed while awaiting engineReadyForSession', async () => {
    const engineDeferred = createDeferred<void>()
    const h = makeHarness({
      engineReadyForSession: engineDeferred.promise,
    })

    const startPromise = h.runtime.start()
    await vi.waitFor(() => {
      expect(h.mocks.windowManager.createWindows).toHaveBeenCalledTimes(1)
    })

    await h.runtime.dispose()
    engineDeferred.resolve()
    await startPromise

    expect(h.mocks.sessionCtrl.configureBaseline).not.toHaveBeenCalled()
    expect(h.mocks.windowManager.commitGameNavigation).not.toHaveBeenCalled()
  })

  it('enforces strict startup ordering: bridge -> windows -> session -> gated extension init -> navigation', async () => {
    const h = makeHarness()
    await h.runtime.start()

    const idxBridge = h.events.indexOf('bridgeStart')
    const idxWindows = h.events.indexOf('createWindows')
    const idxBaseline = h.events.indexOf('configureBaseline')
    const idxProxy = h.events.indexOf('configureSessionProxy')
    const idxTarou = h.events.indexOf('tarouInit')
    const idxMount = h.events.indexOf('mountPrimarySidePanel')
    const idxNav = h.events.indexOf('commitGameNavigation')

    expect(idxBridge).toBeGreaterThanOrEqual(0)
    expect(idxWindows).toBeGreaterThan(idxBridge)
    expect(idxBaseline).toBeGreaterThan(idxWindows)
    expect(idxProxy).toBeGreaterThan(idxBaseline)
    expect(idxTarou).toBeGreaterThan(idxProxy)
    expect(idxMount).toBeGreaterThan(idxTarou)
    expect(idxNav).toBeGreaterThan(idxMount)
    expect(h.mocks.engineManager.setCaFingerprint).toHaveBeenCalledWith('sha256-pinned')
    expect(h.mocks.topToastOverlay.show).not.toHaveBeenCalled()

    await h.runtime.dispose()
  })

  it('commits navigation when extension startup gate times out and shows Tarou reload toast on late load', async () => {
    vi.useFakeTimers()
    const tarouDeferred = createDeferred<{
      loaded: boolean
      sidePanelUrl: string | null
      extensionId: string | null
      name: string | null
      version: string | null
      capabilityGaps: string[]
    }>()
    const h = makeHarness({
      tarouShouldGate: true,
      tarouInitImpl: () => tarouDeferred.promise,
    })

    const startPromise = h.runtime.start()
    await vi.advanceTimersByTimeAsync(DEFAULT_EXTENSION_STARTUP_NAVIGATION_GATE_MS + 100)

    // Gate timed out -> navigation committed before Tarou finished
    expect(h.mocks.windowManager.commitGameNavigation).toHaveBeenCalledTimes(1)
    expect(
      h.recordedDiagnostics.some((d) => d.event === 'extension-startup-gate-timeout'),
    ).toBe(true)

    // Late Tarou resolution mounts side panel and raises the reload-needed toast
    tarouDeferred.resolve({
      loaded: true,
      sidePanelUrl: 'chrome-extension://tarou/panel.html',
      extensionId: 'tarou',
      name: 'Tarou',
      version: '1.0.0',
      capabilityGaps: [],
    })
    await startPromise

    expect(h.mocks.windowManager.mountPrimarySidePanel).toHaveBeenCalledTimes(1)
    expect(h.mocks.topToastOverlay.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: expect.any(String), message: expect.any(String) }),
      expect.objectContaining({ width: 480, height: 766 }),
      expect.objectContaining({ id: TAROU_RELOAD_NEEDED_TOAST_ID }),
    )

    await h.runtime.dispose()
  })

  it('handles engine recovery, engine loss, CA refresh, boss-key cycle, and idempotent dispose', async () => {
    const h = makeHarness()
    await h.runtime.start()

    expect(await h.runtime.handleEngineRecovered()).toBe(true)
    await h.runtime.handleEngineLost('engine-crashed')
    expect(h.mocks.sessionCtrl.resetToSystemProxy).toHaveBeenCalledWith('engine-crashed')

    await h.runtime.refreshPinnedCa(8124, 8125)
    expect(h.mocks.engineManager.setCaFingerprint).toHaveBeenCalledWith('sha256-refreshed')

    h.runtime.hideForBossKey(true)
    expect(h.mocks.windowManager.hideForBossKey).toHaveBeenCalledWith(true)
    expect(h.mocks.extensionBridge.hidePopupsForBossKey).toHaveBeenCalledWith(true)
    h.runtime.restoreFromBossKey()
    expect(h.mocks.windowManager.restoreFromBossKey).toHaveBeenCalledTimes(1)

    await h.runtime.dispose()
    await h.runtime.dispose() // Second dispose must be a strict no-op

    expect(h.mocks.bookmarkManager.unregisterRuntime).toHaveBeenCalledTimes(1)
    expect(h.mocks.floatingBallManager.unregisterRuntime).toHaveBeenCalledTimes(1)
    expect(h.mocks.gestureManager.unregisterRuntime).toHaveBeenCalledTimes(1)
    expect(h.mocks.extensionRegistry.unloadAll).toHaveBeenCalledTimes(1)
    expect(h.mocks.extensionBridge.stop).toHaveBeenCalledTimes(1)
    expect(h.mocks.mainWindow.close).toHaveBeenCalledTimes(1)
  })

  it('memoizes dispose() so concurrent callers await extensionBridge.stop() and window close', async () => {
    const h = makeHarness()
    await h.runtime.start()

    const stopDeferred = createDeferred<void>()
    h.mocks.extensionBridge.stop.mockImplementationOnce(() => stopDeferred.promise)

    let firstResolved = false
    let secondResolved = false
    const first = h.runtime.dispose().then(() => {
      firstResolved = true
    })
    const second = h.runtime.dispose().then(() => {
      secondResolved = true
    })

    await Promise.resolve()
    await Promise.resolve()
    expect(firstResolved).toBe(false)
    expect(secondResolved).toBe(false)
    expect(h.mocks.mainWindow.close).not.toHaveBeenCalled()

    stopDeferred.resolve()
    await Promise.all([first, second])

    expect(firstResolved).toBe(true)
    expect(secondResolved).toBe(true)
    expect(h.mocks.extensionBridge.stop).toHaveBeenCalledTimes(1)
    expect(h.mocks.mainWindow.close).toHaveBeenCalledTimes(1)
  })

  it('resolves companion getDefaultMuted according to companionAudioMode (follow-main / muted / unmuted)', async () => {
    const h = makeHarness()
    let companionAudioMode: 'follow-main' | 'muted' | 'unmuted' = 'follow-main'
    let mainPersistedMuted = false
    Object.assign(h.mocks.windowManager, {
      getPersistedMuteState: vi.fn(() => mainPersistedMuted),
    })
    h.mocks.appSettingsManager.getSettings.mockImplementation(() => ({
      ...DEFAULT_APP_SETTINGS,
      language: 'en' as const,
      companionAudioMode,
    }))

    await h.runtime.start()
    const getDefaultMuted = h.mocks.getCompanionOpts()?.getDefaultMuted
    expect(typeof getDefaultMuted).toBe('function')

    // follow-main tracks main persisted mute state
    companionAudioMode = 'follow-main'
    mainPersistedMuted = false
    expect(getDefaultMuted!()).toBe(false)
    mainPersistedMuted = true
    expect(getDefaultMuted!()).toBe(true)

    // muted always returns true regardless of main window state
    companionAudioMode = 'muted'
    mainPersistedMuted = false
    expect(getDefaultMuted!()).toBe(true)

    // unmuted always returns false regardless of main window state
    companionAudioMode = 'unmuted'
    mainPersistedMuted = true
    expect(getDefaultMuted!()).toBe(false)

    await h.runtime.dispose()
  })
})
