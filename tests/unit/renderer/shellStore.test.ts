// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  type AppSettings,
  type DockState,
  type LayoutState,
  type TarouHostStatus,
} from '@shared/types'
import { createDefaultFloatingBallState } from '@shared/floatingBall'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST } from '@shared/bookmarks'
import { DEFAULT_GESTURE_CONFIG } from '@shared/gestures'
import { useShellStore } from '@renderer/stores/shellStore'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function makeLayout(overrides: Partial<LayoutState> = {}): LayoutState {
  return {
    rightWidth: 400,
    activeTab: 'tarou',
    rightCollapsed: false,
    mobageBarVisible: false,
    gbfSubmenuVisible: false,
    isMuted: false,
    isDevToolsOpen: false,
    currentUrl: 'https://game.granbluefantasy.jp/',
    tarouManageOpen: false,
    skipRaidAnimCss: false,
    greeTouchEmulation: true,
    gameZoomFactor: 1,
    alwaysOnTop: false,
    gameEntry: DEFAULT_GAME_ENTRY,
    profileId: DEFAULT_PROFILE_ID,
    profileName: DEFAULT_PROFILE_NAME,
    profileColor: DEFAULT_PROFILE_COLOR,
    gameLoadError: null,
    ...overrides,
  }
}

function makeTarouStatus(overrides: Partial<TarouHostStatus> = {}): TarouHostStatus {
  return {
    enabled: true,
    soundEnabled: false,
    loaded: false,
    sourceDir: null,
    sourceSource: 'not-found',
    extensionId: null,
    name: null,
    version: null,
    sidePanelUrl: null,
    badgeText: '',
    error: null,
    capabilityGaps: [],
    ...overrides,
  }
}

describe('useShellStore (happy-dom)', () => {
  let listeners: Record<string, Array<(payload: unknown) => void>>
  let mockApi: Record<string, ReturnType<typeof vi.fn>>

  beforeEach(() => {
    setActivePinia(createPinia())
    listeners = {}
    const on = (event: string) =>
      vi.fn((cb: (payload: unknown) => void) => {
        ;(listeners[event] ??= []).push(cb)
        return () => {
          listeners[event] = (listeners[event] ?? []).filter((fn) => fn !== cb)
        }
      })

    mockApi = {
      platform: 'win32' as unknown as ReturnType<typeof vi.fn>,
      getAppMeta: vi.fn(async () => ({
        name: 'GBF Accelerator Browser',
        shortName: 'GBF Accel Browser',
        version: '1.1.1',
        repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
        repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
        platform: 'win32',
      })),
      getEngineInfo: vi.fn(async () => ({
        mode: 'attached',
        proxyPort: 8124,
        controlPort: 8125,
        binaryPath: null,
        baseDir: 'D:\\engine',
        detectedCacheDir: 'D:\\cache',
        cacheSource: 'config',
        caFingerprint256: 'abc',
        error: null,
      })),
      controlRequest: vi.fn(async () => ({ ok: false, status: 503, data: null })),
      getManagedProxyState: vi.fn(async () => ({
        supported: true,
        followSystemProxy: false,
        resolvedProxyUrl: null,
        appliedMode: 'auto',
        appliedUpstreamProxy: '',
        appliedDirectMode: false,
        lastCheckedAt: null,
        noteCode: null,
        noteDetail: null,
      })),
      setEngineLogStreamActive: vi.fn(),
      getLayoutState: vi.fn(async () => makeLayout()),
      setActiveTab: vi.fn(async (tab: LayoutState['activeTab']) => makeLayout({ activeTab: tab })),
      toggleRightCollapse: vi.fn(async () => makeLayout({ rightCollapsed: true })),
      closeToolPanel: vi.fn(async () => makeLayout({ rightCollapsed: true })),
      toggleImmersiveMode: vi.fn(async () => makeLayout({ immersiveMode: true })),
      setImmersiveToolbarRevealed: vi.fn(async (revealed: boolean) =>
        makeLayout({ immersiveMode: true, immersiveToolbarRevealed: revealed }),
      ),
      hibernateProfile: vi.fn(async (id: string) => ({ ok: true, profiles: [{ id, isRunning: false, isHibernated: true }] })),
      getTarouStatus: vi.fn(async () => makeTarouStatus()),
      getGestureConfig: vi.fn(async () => ({ ...DEFAULT_GESTURE_CONFIG })),
      updateGestureConfig: vi.fn(async (patch) => ({ ...DEFAULT_GESTURE_CONFIG, ...patch })),
      getBookmarkState: vi.fn(async () => ({
        config: { ...DEFAULT_BOOKMARK_CONFIG },
        list: [...DEFAULT_BOOKMARK_LIST],
      })),
      getAppSettings: vi.fn(async () => ({ ...DEFAULT_APP_SETTINGS, onboardingCompleted: true })),
      setTheme: vi.fn(async (theme: AppSettings['theme']) => ({
        ...DEFAULT_APP_SETTINGS,
        onboardingCompleted: true,
        theme,
      })),
      listProfiles: vi.fn(async () => []),
      getDockState: vi.fn(async (): Promise<DockState> => ({ ...DEFAULT_DOCK_STATE })),
      setToolPanelDockMode: vi.fn(async (mode) => ({
        ...DEFAULT_DOCK_STATE,
        toolPanelMode: mode,
      })),
      setTarouPopupDockMode: vi.fn(async (mode) => ({
        ...DEFAULT_DOCK_STATE,
        tarouPopupMode: mode,
      })),
      setCompanionDockMode: vi.fn(async (mode) => ({
        ...DEFAULT_DOCK_STATE,
        companionMode: mode,
      })),
      getFloatingBallState: vi.fn(async () => createDefaultFloatingBallState()),
      getUpdateState: vi.fn(async () => ({
        phase: 'idle',
        currentVersion: '1.1.1',
        availableVersion: null,
        releaseDate: null,
        releaseNotes: null,
        progress: null,
        canAutoInstall: false,
        installMode: 'none',
        selectedAsset: null,
        availableAssets: [],
        platform: 'win32',
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        isPackaged: false,
        dismissed: false,
        lastCheckedAt: null,
        error: null,
      })),
      getUserscriptStatus: vi.fn(async () => ({
        masterEnabled: false,
        clipboardReadEnabled: false,
        loaded: false,
        extensionId: null,
        scripts: [],
        error: null,
      })),
      getCustomExtensionsStatus: vi.fn(async () => ({
        masterEnabled: false,
        extensions: [],
        error: null,
      })),
      getDownloads: vi.fn(async () => []),
      onManagedProxyStateChanged: on('managedProxy'),
      onSseStatus: on('sseStatus'),
      onSseLogs: on('sseLogs'),
      onGameStateChanged: on('layout'),
      onTarouStatusChanged: on('tarouStatus'),
      onUserscriptStatusChanged: on('userscriptStatus'),
      onCustomExtensionsStatusChanged: on('customExtensionsStatus'),
      onAppSettingsChanged: on('appSettings'),
      onUpdateStateChanged: on('updateState'),
      onProfileListChanged: on('profiles'),
      onDockStateChanged: on('dockState'),
      onGestureConfigChanged: on('gestureConfig'),
      onBookmarkStateChanged: on('bookmarkState'),
      onFloatingBallStateChanged: on('floatingBallState'),
      onDownloadsChanged: on('downloads'),
      onOpenBookmarkManager: on('openBookmarkManager'),
      onFocusExperimentalSection: on('focusExperimentalSection'),
      onTarouNotification: on('tarouNotification'),
    }

    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: mockApi,
    })
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  function emit(event: string, payload: unknown): void {
    for (const cb of listeners[event] ?? []) {
      cb(payload)
    }
  }

  it('subscribes before snapshot resolution and ignores stale snapshots overwritten by push events', async () => {
    const tarouDeferred = createDeferred<TarouHostStatus>()
    mockApi.getTarouStatus.mockImplementationOnce(() => tarouDeferred.promise)

    const store = useShellStore()
    const initPromise = store.init()

    // Push arrives while getTarouStatus snapshot is still in flight
    emit('tarouStatus', makeTarouStatus({ loaded: true, name: 'Tarou Live' }))
    expect(store.tarouStatus.loaded).toBe(true)

    // Stale snapshot resolves later and must not overwrite the newer pushed state
    tarouDeferred.resolve(makeTarouStatus({ loaded: false, name: null }))
    await initPromise

    expect(store.tarouStatus.loaded).toBe(true)
    expect(store.tarouStatus.name).toBe('Tarou Live')
    expect(store.appSettingsLoaded).toBe(true)
    expect(store.appMeta.version).toBe('1.1.1')

    store.dispose()
  })

  it('buffers SSE status and logs while accelerator pane is inactive and flushes when activated', async () => {
    const store = useShellStore()
    await store.init()

    // Active tab is 'tarou' with onboardingCompleted: true -> log stream is inactive
    expect(mockApi.setEngineLogStreamActive).toHaveBeenCalledWith(false)

    emit('sseStatus', { proxy_running: true, uptime_seconds: 42 })
    emit('sseLogs', [{ level: 'info', msg: 'buffered-line' }])
    expect(store.runtimeStatus).toBeNull()
    expect(store.logs).toEqual([])

    // Switching to 'accelerator' activates log stream and flushes buffered SSE frames
    await store.setActiveTab('accelerator')
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(true)
    expect(store.runtimeStatus).toEqual({ proxy_running: true, uptime_seconds: 42 })
    expect(store.logs).toEqual([{ level: 'info', msg: 'buffered-line' }])

    // Direct push while active appends immediately
    emit('sseLogs', [{ level: 'info', msg: 'live-line' }])
    expect(store.logs).toHaveLength(2)

    store.dispose()
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)
  })

  it('updates dock modes, theme, and collapse state via bridge API', async () => {
    const store = useShellStore()
    await store.init()

    await store.setToolPanelDockMode('left')
    expect(store.dockState.toolPanelMode).toBe('left')

    await store.setTarouPopupDockMode('left')
    expect(store.dockState.tarouPopupMode).toBe('left')

    await store.setCompanionDockMode('none')
    expect(store.dockState.companionMode).toBe('none')

    await store.toggleRightCollapse()
    expect(store.layout.rightCollapsed).toBe(true)

    await store.setTheme('dark')
    expect(store.appSettings.theme).toBe('dark')

    store.dispose()
  })

  it('keeps main role SSE log stream disabled even when panel tab is accelerator', async () => {
    const store = useShellStore()
    await store.init({ role: 'main' })

    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)
    await store.setActiveTab('accelerator')
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)

    await store.toggleImmersiveMode()
    expect(store.layout.immersiveMode).toBe(true)

    const hibRes = await store.hibernateProfile('alt1')
    expect(hibRes.ok).toBe(true)

    emit('focusExperimentalSection', 'companion')
    expect(store.pendingExperimentalSection).toBe('companion')
    expect(store.consumePendingExperimentalSection()).toBe('companion')

    emit('focusExperimentalSection', 'quickSites')
    expect(store.pendingExperimentalSection).toBe('quickSites')
    expect(store.consumePendingExperimentalSection()).toBe('quickSites')

    store.dispose()
  })

  it('forwards modifierTrigger updates in updateGestureConfig', async () => {
    const store = useShellStore()
    await store.init()

    await store.updateGestureConfig({ modifierTrigger: 'off' })
    expect(mockApi.updateGestureConfig).toHaveBeenCalledWith({ modifierTrigger: 'off' })
    expect(store.gestureConfig.modifierTrigger).toBe('off')

    await store.updateGestureConfig({ modifierTrigger: 'control' })
    expect(mockApi.updateGestureConfig).toHaveBeenCalledWith({ modifierTrigger: 'control' })
    expect(store.gestureConfig.modifierTrigger).toBe('control')

    store.dispose()
  })
})
