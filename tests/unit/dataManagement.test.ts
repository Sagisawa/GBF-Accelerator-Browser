import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
  },
  globalShortcut: {
    register: vi.fn(() => true),
    unregister: vi.fn(),
    unregisterAll: vi.fn(),
  },
  session: {
    fromPartition: vi.fn(() => ({
      clearStorageData: vi.fn(async () => {}),
      clearCache: vi.fn(async () => {}),
      clearAuthCache: vi.fn(async () => {}),
      cookies: { flushStore: vi.fn(async () => {}) },
    })),
  },
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  nativeImage: {
    createFromBuffer: vi.fn((buf: Buffer) => {
      const width =
        buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR' ? buf.readUInt32BE(16) : 64
      const height =
        buf.length >= 24 && buf.toString('ascii', 12, 16) === 'IHDR' ? buf.readUInt32BE(20) : 64
      const makeImg = (w: number, h: number) => ({
        isEmpty: () => buf.length === 0 || w <= 0 || h <= 0,
        getSize: () => ({ width: w, height: h }),
        crop: (rect: { width: number; height: number }) => makeImg(rect.width, rect.height),
        resize: (opts: { width?: number; height?: number }) =>
          makeImg(opts.width ?? w, opts.height ?? h),
        toBitmap: () => Buffer.alloc(w * h * 4, 255),
        toPNG: () => buf,
        toJPEG: () => buf,
      })
      return makeImg(width, height)
    }),
  },
  screen: {
    getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 })),
    getDisplayNearestPoint: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })),
  },
}))

import { AppSettingsManager } from '../../src/main/appSettingsManager'
import { BookmarkManager } from '../../src/main/bookmarkManager'
import {
  DataManagementService,
  type DataManagementRuntimeLike,
} from '../../src/main/dataManagementService'
import { GestureManager } from '../../src/main/gestureManager'
import { ProfileManager } from '../../src/main/profileManager'
import { stageTarouExtension } from '../../src/main/tarouExtensionHost'
import {
  ACCOUNTS_CONFIG_BUNDLE_FORMAT,
  BROWSER_CONFIG_BUNDLE_FORMAT,
  DATA_BUNDLE_VERSION,
} from '../../src/shared/dataManagement'
import {
  DEFAULT_DOCK_STATE,
  DEFAULT_PROFILE_ID,
  type ActiveRightTab,
  type DockState,
  type GreeTouchEmulationMode,
  type ProfileInfo,
} from '../../src/shared/types'

const tempDirs: string[] = []

function makeTempDir(prefix = 'data-mgmt-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createTestHarness(
  userDataDir: string,
  options?: { openProfile?: (id: string) => Promise<unknown> },
) {
  const clearedSessions: Array<{ partition: string; includeExtensionData?: boolean }> = []
  const runtimes = new Map<string, DataManagementRuntimeLike>()
  const navigatedHome: string[] = []
  const closedCompanions: string[] = []
  const tarouReloads: string[] = []
  const tarouResets: string[] = []
  const disposedRuntimes: string[] = []
  let followSystemProxy = true

  const appSettingsManager = new AppSettingsManager({
    userDataDir,
    shortcutAdapter: {
      register: () => true,
      unregister: () => {},
      unregisterAll: () => {},
    },
  })
  const bookmarkManager = new BookmarkManager({ userDataDir })
  const gestureManager = new GestureManager({ userDataDir })
  const profileManager = new ProfileManager({
    userDataDir,
    isRunningChecker: (id) => runtimes.has(id),
    clearPartitionStorage: async (partition, options) => {
      clearedSessions.push({ partition, includeExtensionData: options?.includeExtensionData })
    },
  })

  let dockState: DockState = {
    ...DEFAULT_DOCK_STATE,
    placements: {},
  }

  function makeMockRuntime(profile: ProfileInfo): DataManagementRuntimeLike {
    let layoutState = {
      rightWidth: 400,
      activeTab: 'tarou' as ActiveRightTab,
      rightCollapsed: false,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      skipRaidAnimCss: false,
      greeTouchEmulation: 'off' as GreeTouchEmulationMode,
      greeFocusEmulation: true,
      gameZoomFactor: 1,
      alwaysOnTop: false,
      immersiveMode: false,
    }
    let floatingBall = {
      enabled: true,
      reloadOnSameUrl: false,
      balls: [
        {
          id: 'ball-1',
          name: '#1',
          enabled: true,
          displayMode: 'overlay' as const,
          color: '#64748b',
          opacity: 0.78,
          keymap: '',
          savedUrl: null,
          savedAt: null,
          position: { xRatio: 0.96, yRatio: 0.72 },
        },
      ],
    }
    let soundEnabled = false
    let autoScaleEnabled = false

    const rt: DataManagementRuntimeLike = {
      profileId: profile.id,
      windowManager: {
        getLayoutState: () => ({ ...layoutState }),
        getGameTabInfo: () => ({ id: 1 }),
        applyLayoutPreferences: async (prefs) => {
          layoutState = { ...layoutState, ...prefs }
          return layoutState
        },
        resetLayoutPreferences: async () => {
          layoutState = {
            rightWidth: 400,
            activeTab: 'tarou',
            rightCollapsed: false,
            mobageBarVisible: false,
            gbfSubmenuVisible: false,
            skipRaidAnimCss: false,
            greeTouchEmulation: 'off',
            greeFocusEmulation: true,
            gameZoomFactor: 1,
            alwaysOnTop: false,
            immersiveMode: false,
          }
          return layoutState
        },
        mountTarouSidePanel: () => {},
        navigateToEntryHome: () => {
          navigatedHome.push(profile.id)
        },
        setOnboardingActive: () => {},
      },
      floatingBallManager: {
        getState: () => floatingBall,
        replaceState: (raw) => {
          floatingBall = raw as typeof floatingBall
          return floatingBall
        },
        resetDefaults: () => {
          floatingBall = {
            enabled: true,
            reloadOnSameUrl: false,
            balls: [
              {
                id: 'ball-1',
                name: '#1',
                enabled: true,
                displayMode: 'overlay' as const,
                color: '#64748b',
                opacity: 0.78,
                keymap: '',
                savedUrl: null,
                savedAt: null,
                position: { xRatio: 0.96, yRatio: 0.72 },
              },
            ],
          }
          return floatingBall
        },
      },
      windowDockManager: {
        getState: () => dockState,
        setModes: (modes) => {
          dockState = { ...dockState, ...modes }
          return dockState
        },
        resetDefaults: (options) => {
          dockState = {
            ...DEFAULT_DOCK_STATE,
            placements: options?.clearPlacements ? {} : dockState.placements,
          }
          return dockState
        },
      },
      tarouHost: {
        isSoundEnabled: () => soundEnabled,
        setSoundEnabled: (enabled) => {
          soundEnabled = enabled
          return { soundEnabled }
        },
        isAutoScaleEnabled: () => autoScaleEnabled,
        setAutoScaleEnabled: (enabled) => {
          autoScaleEnabled = enabled
          return { autoScaleEnabled }
        },
        reload: async () => {
          tarouReloads.push(profile.id)
          return {}
        },
        resetConfig: async () => {
          tarouResets.push(profile.id)
          soundEnabled = false
          autoScaleEnabled = false
          return {}
        },
      },
      sessionCtrl: {
        getSession: () => ({}),
      },
      companionWindows: {
        closeAll: () => {
          closedCompanions.push(profile.id)
        },
      },
      setTarouSoundEnabled: (enabled) => {
        soundEnabled = enabled
        return { soundEnabled }
      },
      setTarouAutoScaleEnabled: (enabled) => {
        autoScaleEnabled = enabled
        return { autoScaleEnabled }
      },
      updateProfileInfo: () => {},
      syncGameEntry: () => {},
      dispose: async () => {
        disposedRuntimes.push(profile.id)
        runtimes.delete(profile.id)
      },
    }
    return rt
  }

  const engineCacheClears: string[] = []
  const faviconCacheClears = vi.fn()
  const importFollowSystemProxy = vi.fn(async (enabled: boolean) => {
    followSystemProxy = enabled
    return { state: { followSystemProxy }, changed: true }
  })
  const resetFollowSystemProxy = vi.fn(async () => {
    followSystemProxy = true
    return { state: { followSystemProxy }, changed: true }
  })
  const service = new DataManagementService({
    userDataDir,
    quickSiteFaviconService: { clearCache: faviconCacheClears },
    appSettingsManager,
    bookmarkManager,
    gestureManager,
    profileManager,
    managedProxyManager: {
      getState: () => ({ followSystemProxy }),
      importFollowSystemProxy,
      resetFollowSystemProxy,
    },
    engineManager: {
      getInfo: () => ({
        mode: 'spawned',
        proxyPort: 8124,
        controlPort: 8125,
        binaryPath: null,
        baseDir: path.join(userDataDir, 'engine'),
        detectedCacheDir: '',
        cacheSource: '',
        caFingerprint256: null,
        error: null,
      }),
    },
    coordinator: {
      getPrimaryRuntime: () => runtimes.get(DEFAULT_PROFILE_ID) ?? runtimes.values().next().value ?? null,
      getRuntime: (id) => runtimes.get(id) ?? null,
      listRuntimes: () => Array.from(runtimes.values()),
      openProfile: async (id) => {
        if (options?.openProfile) return options.openProfile(id)
        const p = profileManager.getProfile(id)
        if (p && !runtimes.has(id)) {
          runtimes.set(id, makeMockRuntime(p))
        }
        return { ok: Boolean(p) }
      },
      setProfileDockMode: (input) => {
        if (input.profileId) {
          dockState.placements[`profile:${input.profileId}`] = {
            windowKey: `profile:${input.profileId}`,
            kind: 'profileWindow',
            dockSide: input.dockSide,
          }
        } else {
          dockState.profileWindowMode = input.dockSide
        }
        return dockState
      },
    },
    fetchFn: (async (url: string | URL, init?: RequestInit) => {
      const target = String(url)
      if (target.endsWith('/api/config') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            ok: true,
            config: {
              cache_dir: 'D:\\SecretLocalCache',
              ram_cache_max_mb: 1024,
              enable_ram_warmup: true,
              shimakaze_mode: true,
              enable_prefetch: true,
            },
          }),
          { status: 200 },
        )
      }
      if (target.endsWith('/api/config/apply') && init?.method === 'POST') {
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      if (target.includes('/api/cache/clear')) {
        engineCacheClears.push(target)
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      }
      return new Response('{}', { status: 404 })
    }) as typeof fetch,
  })

  return {
    appSettingsManager,
    bookmarkManager,
    gestureManager,
    profileManager,
    runtimes,
    makeMockRuntime,
    service,
    clearedSessions,
    navigatedHome,
    closedCompanions,
    tarouReloads,
    tarouResets,
    disposedRuntimes,
    engineCacheClears,
    faviconCacheClears,
    importFollowSystemProxy,
    resetFollowSystemProxy,
    getFollowSystemProxy: () => followSystemProxy,
  }
}

describe('DataManagementService', () => {
  it('exports browser config without local cache_dir, creates backup on import, and resets without touching accounts', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const defaultProfile = h.profileManager.getDefaultProfile()
    h.runtimes.set(defaultProfile.id, h.makeMockRuntime(defaultProfile))
    const alt = h.profileManager.createProfile({ name: '保留小号', color: '#34d399' }).profile!

    h.appSettingsManager.setTheme('dark')
    h.appSettingsManager.setLanguage('en')
    h.appSettingsManager.setPanelFontScale(1.3)
    h.appSettingsManager.setGameEntry('steam')
    h.appSettingsManager.setKeepRunningInBackground(false)
    h.appSettingsManager.setOverlayPersistentWhenUnfocused(false)
    h.appSettingsManager.setWindowAutoSnapEnabled(false)
    h.appSettingsManager.setRaidIdAutoPasteEnabled(false)
    h.appSettingsManager.setExtensionInGameToastEnabled(false)
    h.appSettingsManager.setExtensionDesktopNotificationEnabled(false)
    h.appSettingsManager.setAddressBarVisible(true)
    h.appSettingsManager.setAddressBarSearchEngine('bing')
    h.appSettingsManager.setAddressBarQuickSites([
      { id: 'site-1', title: 'GBF Wiki', url: 'https://gbf.wiki/' },
    ])
    h.appSettingsManager.setImmersiveToolbarTrigger('shortcut')
    h.appSettingsManager.setImmersiveHoverDelayMs(500)
    h.appSettingsManager.setImmersiveHoverArea('full')
    h.appSettingsManager.setImmersiveHoverCenterAnchor('window')
    h.appSettingsManager.setImmersiveToolbarHideDelayMs(1500)
    h.appSettingsManager.setImmersiveDragAreaHeightPx(28)
    h.appSettingsManager.setImmersiveHandleOpacity(0.8)
    h.gestureManager.updateConfig({ trailWidth: 6 })
    await h.runtimes.get(defaultProfile.id)!.windowManager.applyLayoutPreferences({
      rightCollapsed: true,
      mobageBarVisible: true,
      gbfSubmenuVisible: true,
      immersiveMode: true,
    })

    const exported = await h.service.exportBrowserConfig()
    expect(exported.format).toBe(BROWSER_CONFIG_BUNDLE_FORMAT)
    expect(exported.version).toBe(DATA_BUNDLE_VERSION)
    expect(exported.appSettings.theme).toBe('dark')
    expect(exported.appSettings.language).toBe('en')
    expect(exported.appSettings.panelFontScale).toBe(1.3)
    expect(exported.appSettings.gameEntry).toBe('steam')
    expect(exported.appSettings.keepRunningInBackground).toBe(false)
    expect(exported.appSettings.overlayPersistentWhenUnfocused).toBe(false)
    expect(exported.appSettings.windowAutoSnapEnabled).toBe(false)
    expect(exported.appSettings.raidIdAutoPasteEnabled).toBe(false)
    expect(exported.appSettings.extensionInGameToastEnabled).toBe(false)
    expect(exported.appSettings.extensionDesktopNotificationEnabled).toBe(false)
    expect(exported.appSettings.addressBarVisible).toBe(true)
    expect(exported.appSettings.addressBarSearchEngine).toBe('bing')
    expect(exported.appSettings.addressBarQuickSites).toEqual([
      { id: 'site-1', title: 'GBF Wiki', url: 'https://gbf.wiki/' },
    ])
    expect(exported.appSettings.immersiveToolbarTrigger).toBe('shortcut')
    expect(exported.appSettings.immersiveHoverDelayMs).toBe(500)
    expect(exported.appSettings.immersiveHoverArea).toBe('full')
    expect(exported.appSettings.immersiveHoverCenterAnchor).toBe('window')
    expect(exported.appSettings.immersiveToolbarHideDelayMs).toBe(1500)
    expect(exported.appSettings.immersiveDragAreaHeightPx).toBe(28)
    expect(exported.appSettings.immersiveHandleOpacity).toBe(0.8)
    expect(exported.gestures.trailWidth).toBe(6)
    expect(exported.primaryLayout.rightCollapsed).toBe(true)
    expect(exported.primaryLayout.mobageBarVisible).toBe(true)
    expect(exported.primaryLayout.gbfSubmenuVisible).toBe(true)
    expect(exported.primaryLayout.immersiveMode).toBe(true)
    expect(exported.enginePolicy?.ram_cache_max_mb).toBe(1024)
    expect(exported.enginePolicy?.enable_ram_warmup).toBe(true)
    expect(exported.enginePolicy?.shimakaze_mode).toBe(true)
    expect((exported.enginePolicy as Record<string, unknown>)?.cache_dir).toBeUndefined()

    // Reset browser settings -> keeps accounts intact!
    const resetRes = await h.service.resetBrowserSettings()
    expect(resetRes.ok).toBe(true)
    expect(resetRes.backupPath && fs.existsSync(resetRes.backupPath)).toBe(true)
    expect(h.appSettingsManager.getSettings().theme).toBe('light')
    expect(h.appSettingsManager.getSettings().language).toBe('zh')
    expect(h.appSettingsManager.getSettings().panelFontScale).toBe(1)
    expect(h.appSettingsManager.getSettings().keepRunningInBackground).toBe(true)
    expect(h.appSettingsManager.getSettings().overlayPersistentWhenUnfocused).toBe(true)
    expect(h.appSettingsManager.getSettings().windowAutoSnapEnabled).toBe(true)
    expect(h.appSettingsManager.getSettings().raidIdAutoPasteEnabled).toBe(true)
    expect(h.appSettingsManager.getSettings().extensionInGameToastEnabled).toBe(true)
    expect(h.appSettingsManager.getSettings().extensionDesktopNotificationEnabled).toBe(true)
    expect(h.appSettingsManager.getSettings().addressBarVisible).toBe(false)
    expect(h.appSettingsManager.getSettings().addressBarSearchEngine).toBe('google')
    expect(h.appSettingsManager.getSettings().addressBarQuickSites).toEqual([])
    expect(h.faviconCacheClears).toHaveBeenCalledTimes(1)
    expect(h.appSettingsManager.getSettings().immersiveToolbarTrigger).toBe('handle')
    expect(h.appSettingsManager.getSettings().immersiveHoverDelayMs).toBe(200)
    expect(h.appSettingsManager.getSettings().immersiveHoverArea).toBe('center')
    expect(h.appSettingsManager.getSettings().immersiveHoverCenterAnchor).toBe('main')
    expect(h.appSettingsManager.getSettings().immersiveToolbarHideDelayMs).toBe(200)
    expect(h.appSettingsManager.getSettings().immersiveDragAreaHeightPx).toBe(12)
    expect(h.appSettingsManager.getSettings().immersiveHandleOpacity).toBe(0.5)
    expect(h.gestureManager.getConfig().trailWidth).toBe(3)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().mobageBarVisible).toBe(false)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().gbfSubmenuVisible).toBe(false)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().immersiveMode).toBe(false)
    expect(h.profileManager.getProfile(alt.id)?.name).toBe('保留小号')

    // Import back
    const importRes = await h.service.importBrowserConfigFromJsonText(JSON.stringify(exported))
    expect(importRes.ok).toBe(true)
    expect(h.appSettingsManager.getSettings().theme).toBe('dark')
    expect(h.appSettingsManager.getSettings().language).toBe('en')
    expect(h.appSettingsManager.getSettings().panelFontScale).toBe(1.3)
    expect(h.appSettingsManager.getSettings().keepRunningInBackground).toBe(false)
    expect(h.appSettingsManager.getSettings().overlayPersistentWhenUnfocused).toBe(false)
    expect(h.appSettingsManager.getSettings().windowAutoSnapEnabled).toBe(false)
    expect(h.appSettingsManager.getSettings().raidIdAutoPasteEnabled).toBe(false)
    expect(h.appSettingsManager.getSettings().extensionInGameToastEnabled).toBe(false)
    expect(h.appSettingsManager.getSettings().extensionDesktopNotificationEnabled).toBe(false)
    expect(h.appSettingsManager.getSettings().addressBarVisible).toBe(true)
    expect(h.appSettingsManager.getSettings().addressBarSearchEngine).toBe('bing')
    // Legacy `appSettings.addressBarQuickSites` entries are migrated into unified bookmarks and
    // cleared from `app-settings.json` so deleted bookmarks cannot resurrect on the next launch.
    expect(h.appSettingsManager.getSettings().addressBarQuickSites).toEqual([])
    expect(
      h.bookmarkManager
        .getExternalQuickSites()
        .some((site) => site.url === 'https://gbf.wiki/'),
    ).toBe(true)
    expect(h.appSettingsManager.getSettings().immersiveToolbarTrigger).toBe('shortcut')
    expect(h.appSettingsManager.getSettings().immersiveHoverDelayMs).toBe(500)
    expect(h.appSettingsManager.getSettings().immersiveHoverArea).toBe('full')
    expect(h.appSettingsManager.getSettings().immersiveHoverCenterAnchor).toBe('window')
    expect(h.appSettingsManager.getSettings().immersiveToolbarHideDelayMs).toBe(1500)
    expect(h.appSettingsManager.getSettings().immersiveDragAreaHeightPx).toBe(28)
    expect(h.appSettingsManager.getSettings().immersiveHandleOpacity).toBe(0.8)
    expect(h.gestureManager.getConfig().trailWidth).toBe(6)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().rightCollapsed).toBe(true)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().mobageBarVisible).toBe(true)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().gbfSubmenuVisible).toBe(true)
    expect(h.runtimes.get(defaultProfile.id)!.windowManager.getLayoutState().immersiveMode).toBe(true)

    // Reject unknown bundle format
    const badRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({ format: 'unknown-format', version: 1 }),
    )
    expect(badRes.ok).toBe(false)

    // Exporting with includeAccounts: false omits accounts array
    const withoutAccounts = await h.service.exportBrowserConfig({ includeAccounts: false })
    expect(withoutAccounts.accounts).toBeUndefined()
  })

  it('exports unified config with accounts and imports them cleanly without duplicating default account', async () => {
    const dirA = makeTempDir('data-mgmt-a-')
    const hA = createTestHarness(dirA)
    const defA = hA.profileManager.getDefaultProfile()
    hA.runtimes.set(defA.id, hA.makeMockRuntime(defA))
    hA.profileManager.renameProfile({ id: defA.id, name: '大号', color: '#fbbf24' })
    const altA = hA.profileManager.createProfile({ name: '古战场小号', gameEntry: 'steam' }).profile!
    const greeA = hA.profileManager.createProfile({ name: 'GREE小号', gameEntry: 'gree' }).profile!
    hA.runtimes.set(altA.id, hA.makeMockRuntime(altA))
    hA.runtimes.set(greeA.id, hA.makeMockRuntime(greeA))
    hA.runtimes.get(altA.id)!.setTarouSoundEnabled(true)
    hA.runtimes.get(altA.id)!.setTarouAutoScaleEnabled?.(true)

    const bundle = await hA.service.exportBrowserConfig({ includeAccounts: true })
    expect(bundle.format).toBe(BROWSER_CONFIG_BUNDLE_FORMAT)
    expect(bundle.accounts).toHaveLength(3)
    expect(bundle.accounts?.find((a) => a.id === altA.id)?.tarouSoundEnabled).toBe(true)
    expect(bundle.accounts?.find((a) => a.id === altA.id)?.tarouAutoScaleEnabled).toBe(true)

    // Importing with includeAccounts: false ignores accounts in the bundle
    const dirC = makeTempDir('data-mgmt-c-')
    const hC = createTestHarness(dirC)
    const importOnlyBrowser = await hC.service.importBrowserConfigFromJsonText(
      JSON.stringify(bundle),
      { includeAccounts: false },
    )
    expect(importOnlyBrowser.ok).toBe(true)
    expect(importOnlyBrowser.accountsAdded).toBeUndefined()
    expect(hC.profileManager.listProfiles()).toHaveLength(1)

    // Importing with includeAccounts: true (default) restores both browser and accounts
    const dirB = makeTempDir('data-mgmt-b-')
    const hB = createTestHarness(dirB)
    const importRes = await hB.service.importBrowserConfigFromJsonText(JSON.stringify(bundle))
    expect(importRes.ok).toBe(true)
    expect(importRes.accountsUpdated).toBe(1)
    expect(importRes.accountsAdded).toBe(2)

    const profilesB = hB.profileManager.listProfiles()
    expect(profilesB).toHaveLength(3)
    expect(profilesB.filter((p) => p.isDefault)).toHaveLength(1)
    expect(hB.profileManager.getDefaultProfile().name).toBe('大号')
    expect(hB.profileManager.getProfile(altA.id)?.gameEntry).toBe('steam')
    expect(hB.profileManager.getProfile(greeA.id)?.gameEntry).toBe('gree')
    const tarouCfgB = JSON.parse(
      fs.readFileSync(path.join(hB.profileManager.resolveProfileDataDir(altA.id), 'tarou-host.json'), 'utf8'),
    ) as { soundEnabled?: boolean; autoScaleEnabled?: boolean }
    expect(tarouCfgB.soundEnabled).toBe(true)
    expect(tarouCfgB.autoScaleEnabled).toBe(true)

    // Backward-compatible legacy accounts-only bundle import still works when includeAccounts is enabled
    const dirD = makeTempDir('data-mgmt-d-')
    const hD = createTestHarness(dirD)
    const legacyAccountsRes = await hD.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: ACCOUNTS_CONFIG_BUNDLE_FORMAT,
        version: 1,
        exportedAt: new Date().toISOString(),
        accounts: bundle.accounts,
      }),
    )
    expect(legacyAccountsRes.ok).toBe(true)
    expect(legacyAccountsRes.accountsAdded).toBe(2)
    expect(legacyAccountsRes.accountsUpdated).toBe(1)
  })

  it('clears individual profile session safely and keeps Tarou unless includeExtensionData is true', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const def = h.profileManager.getDefaultProfile()
    h.runtimes.set(def.id, h.makeMockRuntime(def))

    const res1 = await h.service.clearProfileSession({ profileId: def.id })
    expect(res1.ok).toBe(true)
    expect(res1.reloaded).toBe(true)
    expect(h.clearedSessions).toEqual([{ partition: def.partition, includeExtensionData: false }])
    expect(h.closedCompanions).toEqual([def.id])
    expect(h.navigatedHome).toEqual([def.id])
    expect(h.tarouReloads).toEqual([])

    const res2 = await h.service.clearProfileSession({
      profileId: def.id,
      includeExtensionData: true,
    })
    expect(res2.ok).toBe(true)
    expect(h.tarouReloads).toEqual([def.id])
  })

  it('performs factory reset safely while preserving Tarou source assets and respecting cache flag', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const def = h.profileManager.getDefaultProfile()
    h.runtimes.set(def.id, h.makeMockRuntime(def))
    const alt = h.profileManager.createProfile({ name: 'AltToWipe' }).profile!
    h.runtimes.set(alt.id, h.makeMockRuntime(alt))

    // Stage Tarou with an assets Junction to verify source dir is never touched
    const srcTarou = path.join(dir, 'user-tarou-source')
    fs.mkdirSync(path.join(srcTarou, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(srcTarou, 'assets', 'icon.png'), 'SAFE_ASSET', 'utf8')
    fs.writeFileSync(path.join(srcTarou, 'background.js'), 'console.log(1);', 'utf8')
    fs.writeFileSync(
      path.join(srcTarou, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'Tarou', version: '1.0.0' }),
      'utf8',
    )
    stageTarouExtension({
      sourceDir: srcTarou,
      stagedDir: path.join(h.profileManager.resolveProfileDataDir(alt.id), 'tarou-staged'),
      bridgePort: 10001,
      bridgeToken: 'tok',
      initialGameTabId: 1,
    })

    const resetRes = await h.service.clearAllData({
      clearEngineDiskCache: true,
      resetTarouHost: true,
    })
    expect(resetRes.ok).toBe(true)
    expect(resetRes.engineCacheCleared).toBe(true)
    expect(h.engineCacheClears).toHaveLength(1)
    expect(h.faviconCacheClears).toHaveBeenCalled()
    expect(h.disposedRuntimes).toContain(alt.id)
    expect(h.tarouResets).toContain(def.id)
    expect(h.profileManager.listProfiles()).toHaveLength(1)
    expect(h.profileManager.getDefaultProfile().id).toBe(DEFAULT_PROFILE_ID)
    expect(fs.existsSync(h.profileManager.resolveProfileDataDir(alt.id))).toBe(false)
    expect(fs.readFileSync(path.join(srcTarou, 'assets', 'icon.png'), 'utf8')).toBe('SAFE_ASSET')
    expect(h.appSettingsManager.getSettings().onboardingCompleted).toBe(false)
  })

  it('falls back to updating engine/config.json when /api/config/apply returns non-2xx', async () => {
    const dir = makeTempDir('data-mgmt-fallback-')
    const engineDir = path.join(dir, 'engine')
    fs.mkdirSync(engineDir, { recursive: true })
    const configPath = path.join(engineDir, 'config.json')
    fs.writeFileSync(
      configPath,
      JSON.stringify({ listen_port: 8124, control_port: 8125, ram_limit_mb: 256 }),
      'utf8',
    )

    const base = createTestHarness(dir)
    const service = new DataManagementService({
      userDataDir: dir,
      appSettingsManager: base.appSettingsManager,
      bookmarkManager: base.bookmarkManager,
      gestureManager: base.gestureManager,
      profileManager: base.profileManager,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: true }),
        importFollowSystemProxy: async () => ({ state: { followSystemProxy: true }, changed: false }),
        resetFollowSystemProxy: async () => ({ state: { followSystemProxy: true }, changed: false }),
      },
      engineManager: {
        getInfo: () => ({
          mode: 'spawned',
          proxyPort: 8124,
          controlPort: 8125,
          binaryPath: null,
          baseDir: engineDir,
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: null,
        }),
      },
      coordinator: {
        getPrimaryRuntime: () => null,
        getRuntime: () => null,
        listRuntimes: () => [],
        openProfile: async () => ({ ok: false }),
        setProfileDockMode: () => ({ ...DEFAULT_DOCK_STATE, placements: {} }),
      },
      fetchFn: (async () => new Response('Method Not Allowed', { status: 405 })) as typeof fetch,
    })

    const res = await service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        enginePolicy: { ram_limit_mb: 2048, enable_prefetch: false },
      }),
    )
    expect(res.ok).toBe(true)

    const updated = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      ram_cache_max_mb?: number
      ram_limit_mb?: number
      enable_prefetch?: boolean
    }
    // Legacy export keys are upgraded to the real Go engine field names on the way in.
    expect(updated.ram_cache_max_mb).toBe(2048)
    expect(updated.enable_prefetch).toBe(false)
  })

  it('reads legacy engine-policy key names so old backups still import', async () => {
    const dir = makeTempDir('data-mgmt-legacy-engine-')
    const engineDir = path.join(dir, 'engine')
    fs.mkdirSync(engineDir, { recursive: true })
    const configPath = path.join(engineDir, 'config.json')
    fs.writeFileSync(
      configPath,
      JSON.stringify({ listen_port: 8124, control_port: 8125, ram_cache_max_mb: 512 }),
      'utf8',
    )

    const base = createTestHarness(dir)
    const service = new DataManagementService({
      userDataDir: dir,
      appSettingsManager: base.appSettingsManager,
      bookmarkManager: base.bookmarkManager,
      gestureManager: base.gestureManager,
      profileManager: base.profileManager,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: true }),
        importFollowSystemProxy: async () => ({ state: { followSystemProxy: true }, changed: false }),
        resetFollowSystemProxy: async () => ({ state: { followSystemProxy: true }, changed: false }),
      },
      engineManager: {
        getInfo: () => ({
          mode: 'spawned',
          proxyPort: 8124,
          controlPort: 8125,
          binaryPath: null,
          baseDir: engineDir,
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: null,
        }),
      },
      coordinator: {
        getPrimaryRuntime: () => null,
        getRuntime: () => null,
        listRuntimes: () => [],
        openProfile: async () => ({ ok: false }),
        setProfileDockMode: () => ({ ...DEFAULT_DOCK_STATE, placements: {} }),
      },
      fetchFn: (async () => new Response('Method Not Allowed', { status: 405 })) as typeof fetch,
    })

    const res = await service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        enginePolicy: {
          ram_limit_mb: 4096,
          warmup_on_start: true,
          shimakaze_compat: true,
        },
      }),
    )
    expect(res.ok).toBe(true)

    const updated = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      ram_cache_max_mb?: number
      enable_ram_warmup?: boolean
      shimakaze_mode?: boolean
    }
    expect(updated.ram_cache_max_mb).toBe(4096)
    expect(updated.enable_ram_warmup).toBe(true)
    expect(updated.shimakaze_mode).toBe(true)
  })

  it('exports and imports companionStartPage cleanly and sanitizes invalid imported values', async () => {
    const dir = makeTempDir('data-mgmt-companion-')
    const h = createTestHarness(dir)
    h.appSettingsManager.setCompanionStartPage({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })

    const exported = await h.service.exportBrowserConfig({ includeAccounts: false })
    expect(exported.appSettings.companionStartPage).toEqual({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })

    h.appSettingsManager.setCompanionStartPage({ mode: 'current', customUrl: '' })
    const importRes = await h.service.importBrowserConfigFromJsonText(JSON.stringify(exported))
    expect(importRes.ok).toBe(true)
    expect(h.appSettingsManager.getSettings().companionStartPage).toEqual({
      mode: 'custom',
      customUrl: 'https://gbf.wiki/Main_Page',
    })

    const sanitizedImport = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        appSettings: {
          companionStartPage: { mode: 'mypage', customUrl: 'javascript:alert(1)' },
        },
      }),
    )
    expect(sanitizedImport.ok).toBe(true)
    expect(h.appSettingsManager.getSettings().companionStartPage).toEqual({
      mode: 'mypage',
      customUrl: '',
    })
  })

  it('exports and imports the homePage setting instead of silently dropping it', async () => {
    const dir = makeTempDir('data-mgmt-home-page-')
    const h = createTestHarness(dir)
    const customHomePage = { mode: 'custom' as const, customUrl: 'https://game.granbluefantasy.jp/#mypage' }
    h.appSettingsManager.setHomePage(customHomePage)

    const exported = await h.service.exportBrowserConfig({ includeAccounts: false })
    expect(exported.appSettings.homePage).toEqual(customHomePage)

    h.appSettingsManager.setHomePage({ mode: 'top', customUrl: '' })
    const importRes = await h.service.importBrowserConfigFromJsonText(JSON.stringify(exported))
    expect(importRes.ok).toBe(true)
    expect(h.appSettingsManager.getSettings().homePage).toEqual(customHomePage)

    // Non-GBF or scriptable URLs are still sanitized away.
    const sanitizedImport = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        exportedAt: new Date().toISOString(),
        appSettings: {
          homePage: { mode: 'custom', customUrl: 'javascript:alert(1)' },
        },
      }),
    )
    expect(sanitizedImport.ok).toBe(true)
    expect(h.appSettingsManager.getSettings().homePage).toEqual({ mode: 'custom', customUrl: '' })
  })
})

describe('DataManagementService Wave 2 safety', () => {
  it('applies primaryLayout/floatingBall imports to the default profile, never the active primary window', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const alt = h.profileManager.createProfile({ name: 'AltActive' }).profile!
    const altRuntime = h.makeMockRuntime(alt)
    h.runtimes.set(alt.id, altRuntime)
    // Only the secondary account is running; `getPrimaryRuntime()` returns it.
    expect(h.runtimes.has(DEFAULT_PROFILE_ID)).toBe(false)

    const bundle = {
      format: BROWSER_CONFIG_BUNDLE_FORMAT,
      version: DATA_BUNDLE_VERSION,
      primaryLayout: {
        rightWidth: 520,
        activeTab: 'settings',
        rightCollapsed: false,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        skipRaidAnimCss: false,
        greeTouchEmulation: false,
        gameZoomFactor: 1,
        alwaysOnTop: false,
      },
      floatingBall: {
        enabled: false,
        reloadOnSameUrl: false,
        balls: [],
      },
    }
    const res = await h.service.importBrowserConfigFromJsonText(JSON.stringify(bundle), {
      includeAccounts: false,
    })
    expect(res.ok).toBe(true)
    // The running secondary account keeps its own layout and floating-ball config.
    expect(altRuntime.windowManager.getLayoutState().rightWidth).toBe(400)
    expect(altRuntime.floatingBallManager.getState().enabled).toBe(true)
    // The default profile's on-disk layout still received the imported values
    // (including normalizing legacy boolean `false` -> `'off'` and marking the upgrade migration complete).
    const diskLayout = JSON.parse(
      fs.readFileSync(path.join(dir, 'layout.json'), 'utf8'),
    ) as {
      rightWidth: number
      greeTouchEmulation: GreeTouchEmulationMode
      greeTouchOffDefaultMigrated?: boolean
    }
    expect(diskLayout.rightWidth).toBe(520)
    expect(diskLayout.greeTouchEmulation).toBe('off')
    expect(diskLayout.greeTouchOffDefaultMigrated).toBe(true)
  })

  it('preserves three-mode greeTouchEmulation values across browser config import', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const defaultProfile = h.profileManager.listProfiles().find((p) => p.isDefault)!
    const defaultRuntime = h.makeMockRuntime(defaultProfile)
    h.runtimes.set(defaultProfile.id, defaultRuntime)

    const bundle = {
      format: BROWSER_CONFIG_BUNDLE_FORMAT,
      version: DATA_BUNDLE_VERSION,
      primaryLayout: {
        rightWidth: 400,
        activeTab: 'tarou',
        rightCollapsed: false,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        skipRaidAnimCss: false,
        greeTouchEmulation: 'auto',
        gameZoomFactor: 1,
        alwaysOnTop: false,
      },
    }
    const res = await h.service.importBrowserConfigFromJsonText(JSON.stringify(bundle), {
      includeAccounts: false,
    })
    expect(res.ok).toBe(true)
    expect(defaultRuntime.windowManager.getLayoutState().greeTouchEmulation).toBe('auto')
  })

  it('preserves greeFocusEmulation on export/import and keeps existing account setting when omitted', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const defaultProfile = h.profileManager.listProfiles().find((p) => p.isDefault)!
    const defaultRuntime = h.makeMockRuntime(defaultProfile)
    h.runtimes.set(defaultProfile.id, defaultRuntime)
    await defaultRuntime.windowManager.applyLayoutPreferences({ greeFocusEmulation: true })

    const exported = await h.service.exportBrowserConfig({ includeAccounts: true })
    expect(exported.primaryLayout.greeFocusEmulation).toBe(true)
    expect(exported.accounts?.[0]?.layout?.greeFocusEmulation).toBe(true)

    const altProfile = h.profileManager.createProfile({ name: 'Alt', color: '#38bdf8' }).profile!
    const altDir = h.profileManager.resolveProfileDataDir(altProfile.id)
    fs.mkdirSync(altDir, { recursive: true })
    fs.writeFileSync(
      path.join(altDir, 'layout.json'),
      JSON.stringify({ rightWidth: 400, greeFocusEmulation: true }),
      'utf8',
    )

    // Importing an account snapshot that omits greeFocusEmulation must not wipe true -> false.
    const importRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        accounts: [
          {
            id: altProfile.id,
            isDefault: false,
            name: altProfile.name,
            color: altProfile.color,
            layout: { rightWidth: 460 },
          },
        ],
      }),
      { includeAccounts: true },
    )
    expect(importRes.ok).toBe(true)
    const altDisk = JSON.parse(fs.readFileSync(path.join(altDir, 'layout.json'), 'utf8')) as {
      rightWidth: number
      greeFocusEmulation?: boolean
    }
    expect(altDisk.rightWidth).toBe(460)
    expect(altDisk.greeFocusEmulation).toBe(true)

    // Full browser config import applies explicit greeFocusEmulation: false to default runtime.
    const importDefaultRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        primaryLayout: {
          rightWidth: 400,
          activeTab: 'tarou',
          rightCollapsed: false,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
          skipRaidAnimCss: false,
          greeTouchEmulation: 'always',
          greeFocusEmulation: false,
          gameZoomFactor: 1,
          alwaysOnTop: false,
        },
      }),
      { includeAccounts: false },
    )
    expect(importDefaultRes.ok).toBe(true)
    expect(defaultRuntime.windowManager.getLayoutState().greeFocusEmulation).toBe(false)

    // Importing a legacy primaryLayout without greeFocusEmulation defaults it to true on disk
    // (even when the default profile runtime is not currently running).
    await defaultRuntime.windowManager.applyLayoutPreferences({ greeFocusEmulation: false })
    h.runtimes.delete(defaultProfile.id)
    fs.writeFileSync(
      path.join(dir, 'layout.json'),
      JSON.stringify({ rightWidth: 400, greeFocusEmulation: false }),
      'utf8',
    )
    const legacyPrimaryRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        primaryLayout: {
          rightWidth: 440,
          activeTab: 'tarou',
          rightCollapsed: false,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
          skipRaidAnimCss: false,
          greeTouchEmulation: 'always',
          gameZoomFactor: 1,
          alwaysOnTop: false,
        },
      }),
      { includeAccounts: false },
    )
    expect(legacyPrimaryRes.ok).toBe(true)
    const defaultDisk = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
      rightWidth: number
      greeFocusEmulation?: boolean
    }
    expect(defaultDisk.rightWidth).toBe(440)
    expect(defaultDisk.greeFocusEmulation).toBe(true)
  })

  it('caps imported accounts instead of creating an unbounded number of profiles', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const accounts = Array.from({ length: 60 }, (_, index) => ({
      id: `acc-${index}`,
      isDefault: false,
      name: `Account ${index}`,
      color: '#64748b',
    }))
    const res = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: ACCOUNTS_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        accounts,
      }),
    )
    expect(res.ok).toBe(true)
    expect(res.accountsAdded).toBe(50)
    expect(res.accountsSkipped).toBeGreaterThanOrEqual(10)
    expect(h.profileManager.listProfiles().length).toBe(51)
  })

  it('aborts clearAllData when the default profile cannot be opened instead of wiping a secondary survivor', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir, {
      openProfile: async () => {
        throw new Error('default profile unavailable')
      },
    })
    const alt = h.profileManager.createProfile({ name: 'AltSurvivor' }).profile!
    h.runtimes.set(alt.id, h.makeMockRuntime(alt))

    const res = await h.service.clearAllData({ clearEngineDiskCache: false })
    expect(res.ok).toBe(false)
    expect(res.error).toBeTruthy()
    // Nothing was torn down: the secondary profile still exists untouched.
    expect(h.disposedRuntimes).toEqual([])
    expect(h.profileManager.listProfiles().some((p) => p.id === alt.id)).toBe(true)
  })

  it('exports, imports, and sanitizes topChromeTier and topChromeOrder in browser bundles', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    h.appSettingsManager.setTopChromeTier(2)
    h.appSettingsManager.setTopChromeOrder('bookmarks-first')

    const exported = await h.service.exportBrowserConfig({ includeAccounts: false })
    expect(exported.appSettings.topChromeTier).toBe(2)
    expect(exported.appSettings.topChromeOrder).toBe('bookmarks-first')

    const importDir = makeTempDir()
    const h2 = createTestHarness(importDir)
    const res = await h2.service.importBrowserConfigFromJsonText(JSON.stringify(exported), {
      includeAccounts: false,
    })
    expect(res.ok).toBe(true)
    expect(h2.appSettingsManager.getSettings().topChromeTier).toBe(2)
    expect(h2.appSettingsManager.getSettings().topChromeOrder).toBe('bookmarks-first')

    // Invalid imported values sanitize back to safe defaults
    const badBundle = {
      ...exported,
      appSettings: {
        ...exported.appSettings,
        topChromeTier: 99,
        topChromeOrder: 'invalid-order',
      },
    }
    const resBad = await h2.service.importBrowserConfigFromJsonText(JSON.stringify(badBundle), {
      includeAccounts: false,
    })
    expect(resBad.ok).toBe(true)
    expect(h2.appSettingsManager.getSettings().topChromeTier).toBe(0)
    expect(h2.appSettingsManager.getSettings().topChromeOrder).toBe('address-first')
  })

  it('exports, imports, and preserves companionAudioMode against invalid backup values', async () => {
    const dir = makeTempDir('data-mgmt-companion-audio-mode-')
    const h = createTestHarness(dir)
    h.appSettingsManager.patchSettingsGroup('window', { companionAudioMode: 'muted' })

    const exported = await h.service.exportBrowserConfig({ includeAccounts: false })
    expect(exported.appSettings.companionAudioMode).toBe('muted')

    const importDir = makeTempDir('data-mgmt-companion-audio-mode-import-')
    const h2 = createTestHarness(importDir)
    const res = await h2.service.importBrowserConfigFromJsonText(JSON.stringify(exported), {
      includeAccounts: false,
    })
    expect(res.ok).toBe(true)
    expect(h2.appSettingsManager.getSettings().companionAudioMode).toBe('muted')

    // Invalid backup value is rejected by importAccepts and must not clobber existing 'muted'
    const badRes = await h2.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        ...exported,
        appSettings: {
          ...exported.appSettings,
          companionAudioMode: 'invalid-mode',
        },
      }),
      { includeAccounts: false },
    )
    expect(badRes.ok).toBe(true)
    expect(h2.appSettingsManager.getSettings().companionAudioMode).toBe('muted')
  })

  it('migrates legacy appSettings.addressBarQuickSites into bookmarks without leaving stale entries in app-settings', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const legacyBundle = {
      format: BROWSER_CONFIG_BUNDLE_FORMAT,
      version: DATA_BUNDLE_VERSION,
      appSettings: {
        addressBarQuickSites: [
          { id: 'site-1', title: 'Legacy Wiki', url: 'https://legacy.example.com/' },
        ],
      },
      bookmarks: {
        data: [
          { name: '首页', url: '#mypage', background: '#297fc8', index: 3, parent: 0, keymap: '' },
        ],
        config: {},
      },
    }

    const res = await h.service.importBrowserConfigFromJsonText(JSON.stringify(legacyBundle), {
      includeAccounts: false,
    })
    expect(res.ok).toBe(true)
    expect(
      h.bookmarkManager.getState().list.some((item) => item.url === 'https://legacy.example.com/'),
    ).toBe(true)
    // Cleared in app-settings so deleting the bookmark later cannot resurrect it on next startup
    expect(h.appSettingsManager.getSettings().addressBarQuickSites).toEqual([])
  })

  it('preserves isMuted on export/import, prefers persisted mute state over boss-key override, and keeps existing account mute when omitted', async () => {
    const dir = makeTempDir()
    const h = createTestHarness(dir)
    const defaultProfile = h.profileManager.listProfiles().find((p) => p.isDefault)!
    const defaultRuntime = h.makeMockRuntime(defaultProfile)
    let persistedMutedOverride: boolean | undefined
    defaultRuntime.windowManager.getPersistedMuteState = () =>
      persistedMutedOverride ?? Boolean(defaultRuntime.windowManager.getLayoutState().isMuted)
    h.runtimes.set(defaultProfile.id, defaultRuntime)

    await defaultRuntime.windowManager.applyLayoutPreferences({ isMuted: true })
    const exportedMuted = await h.service.exportBrowserConfig({ includeAccounts: true })
    expect(exportedMuted.primaryLayout.isMuted).toBe(true)
    expect(exportedMuted.accounts?.[0]?.layout?.isMuted).toBe(true)

    // Simulate active boss-key temporary mute: live state is true while persisted preference is false
    persistedMutedOverride = false
    const exportedBossKey = await h.service.exportBrowserConfig({ includeAccounts: true })
    expect(exportedBossKey.primaryLayout.isMuted).toBe(false)
    expect(exportedBossKey.accounts?.[0]?.layout?.isMuted).toBe(false)
    persistedMutedOverride = undefined

    const altProfile = h.profileManager.createProfile({ name: 'AltMuted', color: '#38bdf8' }).profile!
    const altDir = h.profileManager.resolveProfileDataDir(altProfile.id)
    fs.mkdirSync(altDir, { recursive: true })
    fs.writeFileSync(
      path.join(altDir, 'layout.json'),
      JSON.stringify({ rightWidth: 400, isMuted: true }),
      'utf8',
    )

    // Importing an account snapshot without isMuted preserves the existing account setting
    const importAltRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        accounts: [
          {
            id: altProfile.id,
            isDefault: false,
            name: altProfile.name,
            color: altProfile.color,
            layout: { rightWidth: 460 },
          },
        ],
      }),
      { includeAccounts: true },
    )
    expect(importAltRes.ok).toBe(true)
    const altDisk = JSON.parse(fs.readFileSync(path.join(altDir, 'layout.json'), 'utf8')) as {
      rightWidth: number
      isMuted?: boolean
    }
    expect(altDisk.rightWidth).toBe(460)
    expect(altDisk.isMuted).toBe(true)

    // Explicit primaryLayout import applies isMuted: false to default runtime
    const importUnmutedRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        primaryLayout: {
          rightWidth: 400,
          activeTab: 'tarou',
          rightCollapsed: false,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
          isMuted: false,
          skipRaidAnimCss: false,
          gameZoomFactor: 1,
          alwaysOnTop: false,
        },
      }),
      { includeAccounts: false },
    )
    expect(importUnmutedRes.ok).toBe(true)
    expect(defaultRuntime.windowManager.getLayoutState().isMuted).toBe(false)

    // Legacy primaryLayout without isMuted defaults to false on disk when stopped
    h.runtimes.delete(defaultProfile.id)
    fs.writeFileSync(
      path.join(dir, 'layout.json'),
      JSON.stringify({ rightWidth: 400, isMuted: true }),
      'utf8',
    )
    const legacyRes = await h.service.importBrowserConfigFromJsonText(
      JSON.stringify({
        format: BROWSER_CONFIG_BUNDLE_FORMAT,
        version: DATA_BUNDLE_VERSION,
        primaryLayout: {
          rightWidth: 420,
          activeTab: 'tarou',
          rightCollapsed: false,
          mobageBarVisible: false,
          gbfSubmenuVisible: false,
          skipRaidAnimCss: false,
          gameZoomFactor: 1,
          alwaysOnTop: false,
        },
      }),
      { includeAccounts: false },
    )
    expect(legacyRes.ok).toBe(true)
    const defaultDisk = JSON.parse(fs.readFileSync(path.join(dir, 'layout.json'), 'utf8')) as {
      rightWidth: number
      isMuted?: boolean
    }
    expect(defaultDisk.rightWidth).toBe(420)
    expect(defaultDisk.isMuted).toBe(false)
  })

  it('exports and imports dockSide for default profile when a secondary profile is the active primary window', async () => {
    const dirA = makeTempDir('data-mgmt-reordered-primary-a-')
    const hA = createTestHarness(dirA)
    const defA = hA.profileManager.getDefaultProfile()
    const altA = hA.profileManager.createProfile({ name: '副号主窗' }).profile!
    hA.profileManager.reorderProfiles({ orderedIds: [altA.id, defA.id] })

    const altRuntimeA = hA.makeMockRuntime(altA)
    const defRuntimeA = hA.makeMockRuntime(defA)
    const dockStateA = altRuntimeA.windowDockManager.getState()
    dockStateA.placements[`profile:${defA.id}`] = {
      windowKey: `profile:${defA.id}`,
      kind: 'profileWindow',
      dockSide: 'right',
    }
    dockStateA.placements[`profile:${altA.id}`] = {
      windowKey: `profile:${altA.id}`,
      kind: 'profileWindow',
      dockSide: 'left',
    }
    const runtimesA = new Map([
      [altA.id, altRuntimeA],
      [defA.id, defRuntimeA],
    ])
    const serviceA = new DataManagementService({
      userDataDir: dirA,
      appSettingsManager: hA.appSettingsManager,
      bookmarkManager: hA.bookmarkManager,
      gestureManager: hA.gestureManager,
      profileManager: hA.profileManager,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: true }),
        importFollowSystemProxy: async (enabled) => ({
          state: { followSystemProxy: enabled },
          changed: false,
        }),
        resetFollowSystemProxy: async () => ({
          state: { followSystemProxy: true },
          changed: false,
        }),
      },
      engineManager: {
        getInfo: () => ({
          mode: 'unavailable',
          proxyPort: 0,
          controlPort: 0,
          binaryPath: null,
          baseDir: path.join(dirA, 'engine'),
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: null,
        }),
      },
      coordinator: {
        getPrimaryRuntime: () => altRuntimeA,
        getRuntime: (id) => runtimesA.get(id) ?? null,
        listRuntimes: () => Array.from(runtimesA.values()),
        setProfileDockMode: () => dockStateA,
      },
    })

    const exported = await serviceA.exportBrowserConfig({ includeAccounts: true })
    expect(exported.accounts?.map((a) => a.id)).toEqual([altA.id, defA.id])
    expect(exported.accounts?.find((a) => a.id === defA.id)?.dockSide).toBe('right')
    expect(exported.accounts?.find((a) => a.id === altA.id)?.dockSide).toBeUndefined()

    // Import into a target environment where altA is also the active primary window
    const dirB = makeTempDir('data-mgmt-reordered-primary-b-')
    const hB = createTestHarness(dirB)
    const altB = hB.profileManager.upsertImportedProfile({
      id: altA.id,
      isDefault: false,
      name: altA.name,
      color: altA.color,
    }).profile!
    const altRuntimeB = hB.makeMockRuntime(altB)
    const dockStateB = altRuntimeB.windowDockManager.getState()
    const dockCalls: Array<{ profileId?: string; dockSide: string }> = []
    const serviceB = new DataManagementService({
      userDataDir: dirB,
      appSettingsManager: hB.appSettingsManager,
      bookmarkManager: hB.bookmarkManager,
      gestureManager: hB.gestureManager,
      profileManager: hB.profileManager,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: true }),
        importFollowSystemProxy: async (enabled) => ({
          state: { followSystemProxy: enabled },
          changed: false,
        }),
        resetFollowSystemProxy: async () => ({
          state: { followSystemProxy: true },
          changed: false,
        }),
      },
      engineManager: {
        getInfo: () => ({
          mode: 'unavailable',
          proxyPort: 0,
          controlPort: 0,
          binaryPath: null,
          baseDir: path.join(dirB, 'engine'),
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: null,
        }),
      },
      coordinator: {
        getPrimaryRuntime: () => altRuntimeB,
        getRuntime: (id) => (id === altB.id ? altRuntimeB : null),
        listRuntimes: () => [altRuntimeB],
        setProfileDockMode: (input) => {
          dockCalls.push(input)
          return dockStateB
        },
      },
    })

    const importRes = await serviceB.importBrowserConfigFromJsonText(JSON.stringify(exported), {
      includeAccounts: true,
    })
    expect(importRes.ok).toBe(true)
    expect(dockCalls).toContainEqual({ profileId: DEFAULT_PROFILE_ID, dockSide: 'right' })
  })

  it('normalizes and strips tampered floating-ball iconImage payloads on offline profile imports', async () => {
    const dir = makeTempDir('data-mgmt-ball-img-')
    const h = createTestHarness(dir)
    const service = new DataManagementService({
      userDataDir: dir,
      appSettingsManager: h.appSettingsManager,
      bookmarkManager: h.bookmarkManager,
      gestureManager: h.gestureManager,
      profileManager: h.profileManager,
      managedProxyManager: {
        getState: () => ({ followSystemProxy: true }),
        importFollowSystemProxy: async (enabled) => ({
          state: { followSystemProxy: enabled },
          changed: false,
        }),
        resetFollowSystemProxy: async () => ({
          state: { followSystemProxy: true },
          changed: false,
        }),
      },
      engineManager: {
        getInfo: () => ({
          mode: 'unavailable',
          proxyPort: 0,
          controlPort: 0,
          binaryPath: null,
          baseDir: path.join(dir, 'engine'),
          detectedCacheDir: '',
          cacheSource: '',
          caFingerprint256: null,
          error: null,
        }),
      },
      coordinator: {
        getPrimaryRuntime: () => null,
        getRuntime: () => null,
        listRuntimes: () => [],
        setProfileDockMode: () => ({
          toolPanelMode: 'none',
          tarouPopupMode: 'none',
          profileWindowMode: 'none',
          companionMode: 'none',
          placements: {},
        }),
      },
    })

    const validPng = Buffer.alloc(48, 0)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(validPng, 0)
    validPng.writeUInt32BE(13, 8)
    validPng.write('IHDR', 12, 'ascii')
    validPng.writeUInt32BE(64, 16)
    validPng.writeUInt32BE(64, 20)
    const validDataUrl = `data:image/png;base64,${validPng.toString('base64')}`
    const tamperedDataUrl = `data:image/png;base64,${Buffer.from('fake-png-payload-12345678').toString('base64')}`

    const bundle = {
      format: BROWSER_CONFIG_BUNDLE_FORMAT,
      version: DATA_BUNDLE_VERSION,
      exportedAt: new Date().toISOString(),
      floatingBall: {
        enabled: true,
        reloadOnSameUrl: false,
        balls: [
          { id: 'ball-ok', name: 'OK', iconImage: validDataUrl },
          { id: 'ball-bad', name: 'Bad', iconImage: tamperedDataUrl },
        ],
      },
      accounts: [
        {
          id: 'alt-offline',
          isDefault: false,
          name: 'Offline Alt',
          color: '#34d399',
          floatingBall: {
            enabled: true,
            reloadOnSameUrl: false,
            balls: [
              { id: 'alt-ok', name: 'OK', iconImage: validDataUrl },
              { id: 'alt-bad', name: 'Bad', iconImage: tamperedDataUrl },
            ],
          },
        },
      ],
    }

    const res = await service.importBrowserConfigFromJsonText(JSON.stringify(bundle), {
      includeAccounts: true,
    })
    expect(res.ok).toBe(true)

    const defaultDisk = JSON.parse(
      fs.readFileSync(path.join(dir, 'floating-ball.json'), 'utf8'),
    ) as { balls: Array<{ id: string; iconImage?: string }> }
    expect(defaultDisk.balls.find((b) => b.id === 'ball-ok')?.iconImage).toBe(validDataUrl)
    expect(defaultDisk.balls.find((b) => b.id === 'ball-bad')?.iconImage).toBeUndefined()

    const altDir = h.profileManager.resolveProfileDataDir('alt-offline')
    const altDisk = JSON.parse(
      fs.readFileSync(path.join(altDir, 'floating-ball.json'), 'utf8'),
    ) as { balls: Array<{ id: string; iconImage?: string }> }
    expect(altDisk.balls.find((b) => b.id === 'alt-ok')?.iconImage).toBe(validDataUrl)
    expect(altDisk.balls.find((b) => b.id === 'alt-bad')?.iconImage).toBeUndefined()

    // Exporting offline profiles also strips tampered on-disk PNG headers
    fs.writeFileSync(
      path.join(dir, 'floating-ball.json'),
      JSON.stringify({
        enabled: true,
        reloadOnSameUrl: false,
        balls: [
          { id: 'ball-ok', name: 'OK', iconImage: validDataUrl },
          { id: 'ball-tampered', name: 'Tampered', iconImage: tamperedDataUrl },
        ],
      }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(altDir, 'floating-ball.json'),
      JSON.stringify({
        enabled: true,
        reloadOnSameUrl: false,
        balls: [
          { id: 'alt-ok', name: 'OK', iconImage: validDataUrl },
          { id: 'alt-tampered', name: 'Tampered', iconImage: tamperedDataUrl },
        ],
      }),
      'utf8',
    )
    const exported = await service.exportBrowserConfig({ includeAccounts: true })
    expect(exported.floatingBall?.balls.find((b) => b.id === 'ball-ok')?.iconImage).toBe(
      validDataUrl,
    )
    expect(
      exported.floatingBall?.balls.find((b) => b.id === 'ball-tampered')?.iconImage,
    ).toBeUndefined()
    const exportedAlt = exported.accounts?.find((a) => a.id === 'alt-offline')
    expect(exportedAlt?.floatingBall?.balls.find((b) => b.id === 'alt-ok')?.iconImage).toBe(
      validDataUrl,
    )
    expect(
      exportedAlt?.floatingBall?.balls.find((b) => b.id === 'alt-tampered')?.iconImage,
    ).toBeUndefined()
  })

  it('delegates explicit import, browser reset, and factory reset to managedProxyManager recovery methods', async () => {
    const dir = makeTempDir('data-mgmt-proxy-recovery-')
    const h = createTestHarness(dir)

    const exported = await h.service.exportBrowserConfig({ includeAccounts: false })
    exported.managedProxy = { followSystemProxy: false }

    const importRes = await h.service.importBrowserConfigFromJsonText(JSON.stringify(exported), {
      includeAccounts: false,
    })
    expect(importRes.ok).toBe(true)
    expect(h.importFollowSystemProxy).toHaveBeenCalledTimes(1)
    expect(h.importFollowSystemProxy).toHaveBeenCalledWith(false)
    expect(h.resetFollowSystemProxy).not.toHaveBeenCalled()
    expect(h.getFollowSystemProxy()).toBe(false)

    h.importFollowSystemProxy.mockClear()
    h.resetFollowSystemProxy.mockClear()
    const resetRes = await h.service.resetBrowserSettings()
    expect(resetRes.ok).toBe(true)
    expect(h.resetFollowSystemProxy).toHaveBeenCalledTimes(1)
    expect(h.importFollowSystemProxy).not.toHaveBeenCalled()
    expect(h.getFollowSystemProxy()).toBe(true)

    h.importFollowSystemProxy.mockClear()
    h.resetFollowSystemProxy.mockClear()
    const clearRes = await h.service.clearAllData({ clearEngineDiskCache: false })
    expect(clearRes.ok).toBe(true)
    expect(h.resetFollowSystemProxy).toHaveBeenCalledTimes(1)
    expect(h.importFollowSystemProxy).not.toHaveBeenCalled()
    expect(h.getFollowSystemProxy()).toBe(true)
  })
})
