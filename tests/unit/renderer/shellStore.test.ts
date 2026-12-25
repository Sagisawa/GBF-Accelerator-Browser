// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { computed } from 'vue'
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  EXPERIMENTAL_SECTION_IDS,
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
    greeTouchEmulation: 'off',
    greeFocusEmulation: true,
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
      setPanelFontScale: vi.fn(async (panelFontScale: number) => ({
        ...DEFAULT_APP_SETTINGS,
        onboardingCompleted: true,
        panelFontScale,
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
      addFloatingBall: vi.fn(async () => createDefaultFloatingBallState()),
      updateFloatingBall: vi.fn(async () => createDefaultFloatingBallState()),
      onEngineInfoChanged: on('engineInfo'),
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

  it('stamps unique increasing _seq keys and truncates the log window to MAX_LOGS', async () => {
    const store = useShellStore()
    await store.init()
    await store.setActiveTab('accelerator')

    emit(
      'sseLogs',
      Array.from({ length: 40 }, (_, i) => ({ level: 'info', msg: `line-${i}` })),
    )
    expect(store.logs).toHaveLength(40)

    const firstSeqs = store.logs.map((entry) => entry._seq)
    expect(new Set(firstSeqs).size).toBe(40)
    for (let i = 1; i < firstSeqs.length; i += 1) {
      expect(firstSeqs[i]).toBeGreaterThan(firstSeqs[i - 1])
    }

    // A burst larger than the cap keeps only the newest 150 lines.
    emit(
      'sseLogs',
      Array.from({ length: 200 }, (_, i) => ({ level: 'info', msg: `bulk-${i}` })),
    )
    expect(store.logs).toHaveLength(150)
    expect(store.logs[0].msg).toBe('bulk-50')
    expect(store.logs[149].msg).toBe('bulk-199')

    const windowSeqs = store.logs.map((entry) => entry._seq)
    expect(new Set(windowSeqs).size).toBe(150)
    for (let i = 1; i < windowSeqs.length; i += 1) {
      expect(windowSeqs[i]).toBeGreaterThan(windowSeqs[i - 1])
    }

    // The internal key must stay out of the log payload shape.
    expect(Object.keys(store.logs[0])).not.toContain('_seq')

    store.dispose()
  })

  it('survives non-object and frozen log payloads instead of dropping the batch', async () => {
    const store = useShellStore()
    await store.init()
    await store.setActiveTab('accelerator')

    const frozen = Object.freeze({ level: 'info', msg: 'frozen-line' })
    expect(() =>
      emit('sseLogs', [null, 'bare-string', 42, [1, 2], frozen, { level: 'info', msg: 'ok' }]),
    ).not.toThrow()

    expect(store.logs).toHaveLength(6)
    // Non-objects are wrapped into renderable entries.
    expect(store.logs[0].raw).toBe('null')
    expect(store.logs[1].raw).toBe('bare-string')
    expect(store.logs[2].raw).toBe('42')
    expect(store.logs[3].raw).toBe('[1,2]')
    // A frozen entry is copied rather than mutated in place.
    expect(store.logs[4].msg).toBe('frozen-line')
    expect(store.logs[5].msg).toBe('ok')
    expect(Object.isFrozen(store.logs[4])).toBe(false)

    const seqs = store.logs.map((entry) => entry._seq)
    expect(new Set(seqs).size).toBe(6)
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
    }

    store.dispose()
  })

  it('normalises non-object log entries coming back from /api/logs', async () => {
    mockApi.controlRequest.mockImplementation(async (req: { path: string }) => {
      if (req.path === '/api/logs') {
        return { ok: true, status: 200, data: { logs: [null, 'snapshot-line'] } }
      }
      return { ok: false, status: 503, data: null }
    })

    const store = useShellStore()
    await store.init()
    await store.refreshEngineState()

    expect(store.logs).toHaveLength(2)
    expect(store.logs[0].raw).toBe('null')
    expect(store.logs[1].raw).toBe('snapshot-line')
    expect(new Set(store.logs.map((entry) => entry._seq)).size).toBe(2)

    store.dispose()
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

  it('activates the main-role SSE log stream only for the macOS inline accelerator pane', async () => {
    mockApi.platform = 'darwin' as unknown as ReturnType<typeof vi.fn>
    mockApi.getAppMeta = vi.fn(async () => ({
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: '1.1.1',
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'darwin',
    }))
    mockApi.getAppSettings = vi.fn(async () => ({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      toolPanelAttachment: 'inline' as const,
    }))

    const store = useShellStore()
    await store.init({ role: 'main' })

    // Active tab is still 'tarou': the accelerator pane is not showing.
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)

    await store.setActiveTab('accelerator')
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(true)

    // Collapsing the right pane hides the pane again.
    await store.toggleRightCollapse()
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)

    store.dispose()
  })

  it('keeps the main-role log stream off for the Windows inline panel', async () => {
    // Windows renders the inline panel in its own `inlineToolPanelView`, which subscribes
    // independently; the main shell must not double-subscribe even with inline + accelerator.
    mockApi.getAppSettings = vi.fn(async () => ({
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      toolPanelAttachment: 'inline' as const,
    }))

    const store = useShellStore()
    await store.init({ role: 'main' })
    expect(store.appMeta.platform).toBe('win32')

    await store.setActiveTab('accelerator')
    expect(mockApi.setEngineLogStreamActive).toHaveBeenLastCalledWith(false)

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

  it('skips /api/logs before accelerator activation, avoids premature SSE stream enable, and recovers from init/dispose reentrancy or failure', async () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    try {
      const requestedPaths: string[] = []
      mockApi.controlRequest.mockImplementation(async (req: { path: string }) => {
        requestedPaths.push(req.path)
        return { ok: true, status: 200, data: {} }
      })

      const store = useShellStore()
      // Before appSettingsLoaded becomes true, stream must stay disabled
      expect(mockApi.setEngineLogStreamActive).toHaveBeenCalledWith(false)
      expect(mockApi.setEngineLogStreamActive).not.toHaveBeenCalledWith(true)

      await store.init()
      expect(requestedPaths).not.toContain('/api/logs')
      expect(setIntervalSpy).toHaveBeenCalledTimes(1)

      //dispose + re-init while first init was suspended in-flight must only create ONE live pollTimer
      store.dispose()
      const deferred = createDeferred<AppSettings>()
      mockApi.getAppSettings.mockImplementationOnce(() => deferred.promise)
      const firstInit = store.init()
      store.dispose()
      mockApi.getAppSettings.mockResolvedValue({ ...DEFAULT_APP_SETTINGS, onboardingCompleted: true })
      const secondInit = store.init()
      deferred.resolve({ ...DEFAULT_APP_SETTINGS, onboardingCompleted: true })
      await Promise.all([firstInit, secondInit])
      expect(setIntervalSpy).toHaveBeenCalledTimes(2)
      store.dispose()

      // Failed init rolls back initialized so subsequent init retries cleanly
      mockApi.getAppMeta.mockRejectedValueOnce(new Error('transient ipc failure'))
      await expect(store.init()).rejects.toThrow('transient ipc failure')
      mockApi.getAppMeta.mockResolvedValue({
        name: 'GBF Accelerator Browser',
        shortName: 'GBF Accel Browser',
        version: '1.1.1',
        repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
        repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
        platform: 'win32',
      })
      await store.init()
      expect(store.appMeta.version).toBe('1.1.1')
      store.dispose()
    } finally {
      setIntervalSpy.mockRestore()
      vi.useRealTimers()
    }
  })

  it('targets the maintenance update section when openUpdateSettingsPanel is invoked', async () => {
    const store = useShellStore()
    await store.init()

    await store.openUpdateSettingsPanel()

    expect(store.pendingExperimentalSection).toBe('update')
    expect(mockApi.setActiveTab).toHaveBeenCalledWith('experimental')
    store.dispose()
  })

  it('preserves keymap in plain IPC payloads for addFloatingBall and updateFloatingBall', async () => {
    const store = useShellStore()
    await store.init()

    const updatedState = createDefaultFloatingBallState()
    updatedState.balls[0].keymap = 'Alt+1'
    mockApi.updateFloatingBall.mockResolvedValueOnce(updatedState)

    await store.updateFloatingBall('ball-1', { keymap: 'Alt+1' })
    expect(mockApi.updateFloatingBall).toHaveBeenCalledWith('ball-1', { keymap: 'Alt+1' })
    expect(store.floatingBallState.balls[0].keymap).toBe('Alt+1')

    await store.addFloatingBall({ name: 'Raid', keymap: 'F2' })
    expect(mockApi.addFloatingBall).toHaveBeenCalledWith({ name: 'Raid', keymap: 'F2' })

    store.dispose()
  })

  it('prevents stale in-flight IPC responses or broadcasts from reverting rapid setPanelFontScale clicks', async () => {
    const store = useShellStore()
    await store.init()

    const firstDeferred = createDeferred<AppSettings>()
    const secondDeferred = createDeferred<AppSettings>()
    mockApi.setPanelFontScale
      .mockImplementationOnce(() => firstDeferred.promise)
      .mockImplementationOnce(() => secondDeferred.promise)

    const p1 = store.setPanelFontScale(1.1)
    expect(store.appSettings.panelFontScale).toBe(1.1)

    const p2 = store.setPanelFontScale(1.2)
    expect(store.appSettings.panelFontScale).toBe(1.2)

    // Broadcast and response from the first click arrive before the second finishes:
    // UI scale must stay at 1.2 without snapping back to 1.1.
    const firstSnapshot = {
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      panelFontScale: 1.1,
    }
    for (const fn of listeners.appSettings ?? []) {
      fn(firstSnapshot)
    }
    expect(store.appSettings.panelFontScale).toBe(1.2)

    firstDeferred.resolve(firstSnapshot)
    await p1
    expect(store.appSettings.panelFontScale).toBe(1.2)

    const secondSnapshot = {
      ...DEFAULT_APP_SETTINGS,
      onboardingCompleted: true,
      panelFontScale: 1.2,
    }
    secondDeferred.resolve(secondSnapshot)
    await p2
    expect(store.appSettings.panelFontScale).toBe(1.2)

    // After the latest request settles, external updates (e.g. reset) apply normally.
    for (const fn of listeners.appSettings ?? []) {
      fn({ ...DEFAULT_APP_SETTINGS, onboardingCompleted: true, panelFontScale: 1.0 })
    }
    expect(store.appSettings.panelFontScale).toBe(1.0)

    store.dispose()
  })

  it('clears tarouToast immediately when a null notification push arrives', async () => {
    vi.useFakeTimers()
    try {
      const store = useShellStore()
      await store.init()

      emit('tarouNotification', { title: '剪贴板', message: '已复制当前网址' })
      expect(store.tarouToast).toEqual({ title: '剪贴板', message: '已复制当前网址' })

      emit('tarouNotification', null)
      expect(store.tarouToast).toBeNull()

      // Subsequent toast still auto-hides normally after 3500ms without stale timers interfering
      emit('tarouNotification', { title: '窗口置顶', message: '已开启' })
      expect(store.tarouToast).toEqual({ title: '窗口置顶', message: '已开启' })
      vi.advanceTimersByTime(3500)
      expect(store.tarouToast).toBeNull()

      store.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it('applies pushed engineInfo updates and ignores stale getEngineInfo snapshots', async () => {
    const infoDeferred = createDeferred<Record<string, unknown>>()
    mockApi.getEngineInfo.mockImplementationOnce(() => infoDeferred.promise)

    const store = useShellStore()
    const initPromise = store.init()

    const pushedInitInfo = {
      mode: 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: 'Chrome.exe',
      baseDir: 'D:\\engine',
      detectedCacheDir: 'D:\\cache',
      cacheSource: 'default-userdata',
      caFingerprint256: 'deadbeef12345678',
      error: null,
    }
    mockApi.getEngineInfo.mockResolvedValue(pushedInitInfo)
    emit('engineInfo', pushedInitInfo)
    expect(store.engineInfo.mode).toBe('spawned')
    expect(store.engineInfo.caFingerprint256).toBe('deadbeef12345678')

    // Stale snapshot from before CA pinning must not revert the pushed fingerprint
    infoDeferred.resolve({
      mode: 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: 'Chrome.exe',
      baseDir: 'D:\\engine',
      detectedCacheDir: 'D:\\cache',
      cacheSource: 'default-userdata',
      caFingerprint256: null,
      error: null,
    })
    await initPromise
    expect(store.engineInfo.caFingerprint256).toBe('deadbeef12345678')

    // Same guard applies to refreshEngineState()
    const refreshDeferred = createDeferred<Record<string, unknown>>()
    mockApi.getEngineInfo.mockImplementationOnce(() => refreshDeferred.promise)
    const refreshPromise = store.refreshEngineState()
    emit('engineInfo', {
      mode: 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: 'Chrome.exe',
      baseDir: 'D:\\engine',
      detectedCacheDir: 'D:\\cache',
      cacheSource: 'default-userdata',
      caFingerprint256: 'cafebabe87654321',
      error: null,
    })
    refreshDeferred.resolve({
      mode: 'spawned',
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: 'Chrome.exe',
      baseDir: 'D:\\engine',
      detectedCacheDir: 'D:\\cache',
      cacheSource: 'default-userdata',
      caFingerprint256: null,
      error: null,
    })
    await refreshPromise
    expect(store.engineInfo.caFingerprint256).toBe('cafebabe87654321')

    store.dispose()
  })

  it('accepts every canonical ExperimentalSectionId (including topToolbar) and ignores unknown sections', async () => {
    const store = useShellStore()
    await store.init()

    for (const section of EXPERIMENTAL_SECTION_IDS) {
      emit('focusExperimentalSection', section)
      expect(store.pendingExperimentalSection).toBe(section)
      expect(store.consumePendingExperimentalSection()).toBe(section)
    }

    emit('focusExperimentalSection', 'unknown-section')
    expect(store.pendingExperimentalSection).toBeNull()

    store.dispose()
  })

  it('patches layout and appSettings in place so unrelated field pushes do not wake sibling computeds', async () => {
    const store = useShellStore()
    await store.init()

    let muteEvalCount = 0
    const muteComputed = computed(() => {
      muteEvalCount += 1
      return store.layout.isMuted
    })
    let toolbarEvalCount = 0
    const toolbarComputed = computed(() => {
      toolbarEvalCount += 1
      return store.appSettings.topToolbar
    })

    expect(muteComputed.value).toBe(false)
    expect(toolbarComputed.value).toBeDefined()
    expect(muteEvalCount).toBe(1)
    expect(toolbarEvalCount).toBe(1)

    // Navigating GBF changes only currentUrl: sibling layout computeds must stay untouched
    emit('layout', makeLayout({ currentUrl: 'https://game.granbluefantasy.jp/#raid/12345' }))
    expect(store.layout.currentUrl).toBe('https://game.granbluefantasy.jp/#raid/12345')
    expect(muteComputed.value).toBe(false)
    expect(muteEvalCount).toBe(1)

    // Actually flipping isMuted updates muteComputed once
    emit(
      'layout',
      makeLayout({ currentUrl: 'https://game.granbluefantasy.jp/#raid/12345', isMuted: true }),
    )
    expect(muteComputed.value).toBe(true)
    expect(muteEvalCount).toBe(2)

    // Changing only windowOpacity preserves topToolbar identity and skips redundant localStorage writes
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem')
    emit('appSettings', {
      ...DEFAULT_APP_SETTINGS,
      windowOpacity: 0.8,
      topToolbar: {
        ...DEFAULT_APP_SETTINGS.topToolbar,
        items: DEFAULT_APP_SETTINGS.topToolbar.items.map((item) => ({ ...item })),
      },
    })
    expect(store.appSettings.windowOpacity).toBe(0.8)
    expect(toolbarComputed.value).toBeDefined()
    expect(toolbarEvalCount).toBe(1)
    expect(setItemSpy).not.toHaveBeenCalled()
    setItemSpy.mockRestore()

    store.dispose()
  })
})
