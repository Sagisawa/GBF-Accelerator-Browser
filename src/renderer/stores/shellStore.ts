import { watch } from 'vue'
import { defineStore } from 'pinia'
import {
  clampGameZoomFactor,
  normalizeGreeTouchEmulationMode,
  type ActiveRightTab,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppSettings,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type CreateProfileInput,
  type DockState,
  type ExperimentalSectionId,
  type GameEntryId,
  type GreeTouchEmulationMode,
  type HomePageConfig,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
  type LogEntry,
  type ManagedProxyState,
  type OpenCompanionInput,
  type ProfileActionResult,
  type ProfileInfo,
  type QuickSiteItem,
  type ToolPanelAttachmentMode,
  type TopChromeOrder,
  type TopChromeTier,
  type TrackpadSwipeBackDirection,
  type RenameProfileInput,
  type ReorderProfilesInput,
  type SetProfileDockModeInput,
  type SetProfileGameEntryInput,
  type UpdateStatusState,
  type WindowDockSide,
} from '@shared/types'
import type { GestureConfig } from '@shared/gestures'
import {
  buildBookmarkConfigPatch,
  type BookmarkConfig,
  type BookmarkImportResult,
  type BookmarkItem,
  type BookmarkState,
} from '@shared/bookmarks'
import {
  type FloatingBallConfigPatch,
  type FloatingBallCreateInput,
  type FloatingBallItemPatch,
  type FloatingBallNavigateResult,
  type FloatingBallSaveResult,
  type FloatingBallState,
} from '@shared/floatingBall'
import { resolveCacheDirErrorKey, translate } from '@shared/i18n'
import type {
  ClearAllDataInput,
  ClearAllDataResult,
  ClearProfileSessionInput,
  ClearProfileSessionResult,
  DataFileActionResult,
  ExportConfigInput,
  ImportConfigInput,
  ResetBrowserSettingsResult,
} from '@shared/dataManagement'
import type {
  ImportUserscriptResult,
  UserscriptActionResult,
} from '@shared/userscripts'
import type {
  CustomExtensionActionResult,
  CustomExtensionViewTarget,
  ImportCustomExtensionResult,
} from '@shared/customExtensions'
import { applyDomLanguage } from '../utils/language'
import { persistStoredPanelFontScale } from '../utils/panelFontScale'
import { applyDomTheme, applyDomThemeWithTransition, type ThemeTransitionOrigin } from '../utils/theme'
import { createPushEpochTracker, runOrderedShellStartup } from '../lib/shellSnapshotSync'
import { createShellLogBuffer, createShellStoreState } from './shell/state'

/**
 * A log line as rendered by the shell. `_seq` is a renderer-local monotonic id used as the
 * `v-for` key: without it, appending one line to a full 50-row window recycles every row.
 * It is defined as a non-enumerable property so it never leaks into IPC payloads,
 * `JSON.stringify` fallbacks or deep-equality assertions on the raw log shape.
 */
import {
  formatByteSize,
  type GoCacheTaskStatus,
  type GoConfig,
  type GoRuntimeStatus,
  type LatencyTestResult,
  type MigrateStandardMode,
  type MigrateStandardResult,
  type UpstreamCandidate,
  type UpstreamDetectResult,
} from './shell/types'
import { createTarouActions } from './shell/tarouActions'
export { formatByteSize } from './shell/types'
export type * from './shell/types'

export const useShellStore = defineStore('shell', () => {
  const shellState = createShellStoreState()
  const engineInfo = shellState.engineInfo
  const runtimeStatus = shellState.runtimeStatus
  const cacheTaskStatus = shellState.cacheTaskStatus
  const goConfig = shellState.goConfig
  const managedProxyState = shellState.managedProxyState
  const logs = shellState.logs
  const layout = shellState.layout
  const tarouStatus = shellState.tarouStatus
  const appMeta = shellState.appMeta
  const appSettings = shellState.appSettings
  const appSettingsLoaded = shellState.appSettingsLoaded
  const trackpadSwipeSystemEnabled = shellState.trackpadSwipeSystemEnabled
  const updateState = shellState.updateState
  const profiles = shellState.profiles
  const dockState = shellState.dockState
  const gestureConfig = shellState.gestureConfig
  const bookmarkState = shellState.bookmarkState
  const bookmarkStateLoading = shellState.bookmarkStateLoading
  const quickSiteFavicons = shellState.quickSiteFavicons
  const pendingBookmarkEditIndex = shellState.pendingBookmarkEditIndex
  const pendingBookmarkTopBarFocus = shellState.pendingBookmarkTopBarFocus
  const pendingExperimentalSection = shellState.pendingExperimentalSection
  const floatingBallState = shellState.floatingBallState
  const userscriptStatus = shellState.userscriptStatus
  const customExtensionsStatus = shellState.customExtensionsStatus
  const isDraggingSplitter = shellState.isDraggingSplitter
  const statusMessage = shellState.statusMessage
  const dismissedCompatProxyUrl = shellState.dismissedCompatProxyUrl
  const cacheFeedback = shellState.cacheFeedback
  const downloads = shellState.downloads
  const tarouToast = shellState.tarouToast
  const hitRatePercent = shellState.hitRatePercent
  const shellRole = shellState.shellRole

  const {
    selectTarouDir,
    setTarouEnabled,
    setTarouSoundEnabled,
    toggleTarouSound,
    setTarouAutoScaleEnabled,
    reloadTarou,
    openTarouView,
    setTarouManageOpen,
    toggleTarouManage,
  } = createTarouActions({ tarouStatus, layout })

  let toastTimer: number | null = null
  let bookmarkStateLoaded = false
  let observedCacheTaskKind: 'audit' | 'slim' | null = null
  let lastStartedCacheTaskId: string | null = null

  const logBuffer = createShellLogBuffer(150)
  const MAX_LOGS = logBuffer.maxLogs
  const stampLogEntries = logBuffer.stampLogEntries
  let initialized = false
  let initGeneration = 0
  let pollTimer: number | null = null
  let lastSseStatusAt = 0
  let pendingSseStatus: GoRuntimeStatus | null = null
  let pendingSseLogs: LogEntry[] = []
  let panelFontScaleRequestSeq = 0
  let pendingPanelFontScale: number | null = null
  const unsubs: Array<() => void> = []
  const pushTracker = createPushEpochTracker([
    'engineInfo',
    'managedProxyState',
    'layout',
    'tarouStatus',
    'userscriptStatus',
    'customExtensionsStatus',
    'appSettings',
    'updateState',
    'profiles',
    'dockState',
    'gestureConfig',
    'bookmarkState',
    'floatingBallState',
    'downloads',
  ] as const)

  function isAcceleratorViewActive(): boolean {
    if (!appSettingsLoaded.value) {
      return false
    }
    if (shellRole.value === 'main') {
      if (!appSettings.value.onboardingCompleted) {
        return true
      }
      // macOS renders the inline tool panel inside the main shell, so the accelerator pane
      // (and its SSE log stream) lives here. Windows hosts it in a separate
      // `inlineToolPanelView` that subscribes on its own — never match that platform.
      return (
        appMeta.value.platform === 'darwin' &&
        appSettings.value.toolPanelAttachment === 'inline' &&
        !layout.value.rightCollapsed &&
        layout.value.activeTab === 'accelerator'
      )
    }
    return (
      !appSettings.value.onboardingCompleted ||
      (!layout.value.rightCollapsed && layout.value.activeTab === 'accelerator')
    )
  }

  // Main only forwards engine log frames while the accelerator pane can show them,
  // so pull the recent backlog from the control API whenever the pane reopens.
  watch(
    isAcceleratorViewActive,
    (active) => {
      window.gbfShell?.setEngineLogStreamActive(active)
      if (active && initialized) {
        void refreshEngineState()
      }
    },
    { immediate: true },
  )

  function flushPendingSseStatus(): void {
    if (pendingSseStatus && isAcceleratorViewActive()) {
      runtimeStatus.value = pendingSseStatus
      pendingSseStatus = null
    }
  }

  function flushPendingSseLogs(): void {
    if (pendingSseLogs.length === 0 || !isAcceleratorViewActive()) return
    const queued = pendingSseLogs
    pendingSseLogs = []
    if (queued.length >= MAX_LOGS) {
      logs.value = stampLogEntries(queued.slice(-MAX_LOGS))
      return
    }
    const merged = logs.value.concat(stampLogEntries(queued))
    logs.value = merged.length > MAX_LOGS ? merged.slice(-MAX_LOGS) : merged
  }

  function flushPendingSse(): void {
    flushPendingSseStatus()
    flushPendingSseLogs()
  }

  async function refreshAllSnapshots(): Promise<void> {
    const api = window.gbfShell
    const startEpochs = pushTracker.capture()
    const shouldMarkBookmarkLoading = !bookmarkStateLoaded
    if (shouldMarkBookmarkLoading) {
      bookmarkStateLoading.value = true
    }
    try {
      const [
        info,
        nextManagedProxy,
        layoutState,
        tarouState,
        nextGestureConfig,
        nextBookmarkState,
        nextAppSettings,
        nextProfiles,
        nextDockState,
        nextFloatingBallState,
        nextUpdateState,
        nextUserscriptStatus,
        nextCustomExtensionsStatus,
        nextDownloads,
      ] = await Promise.all([
        api.getEngineInfo(),
        api.getManagedProxyState(),
        api.getLayoutState(),
        api.getTarouStatus(),
        api.getGestureConfig(),
        api.getBookmarkState(),
        api.getAppSettings(),
        api.listProfiles(),
        api.getDockState(),
        api.getFloatingBallState(),
        api.getUpdateState(),
        api.getUserscriptStatus(),
        api.getCustomExtensionsStatus?.() ??
          Promise.resolve({ masterEnabled: false, extensions: [], error: null }),
        api.getDownloads(),
      ])
      pushTracker.applyIfUnchanged('engineInfo', startEpochs, info, (v) => {
        engineInfo.value = v
      })
      pushTracker.applyIfUnchanged('managedProxyState', startEpochs, nextManagedProxy, (v) => {
        managedProxyState.value = v
      })
      pushTracker.applyIfUnchanged('layout', startEpochs, layoutState, (v) => {
        layout.value = v
      })
      pushTracker.applyIfUnchanged('tarouStatus', startEpochs, tarouState, (v) => {
        tarouStatus.value = v
      })
      pushTracker.applyIfUnchanged('gestureConfig', startEpochs, nextGestureConfig, (v) => {
        gestureConfig.value = v
      })
      pushTracker.applyIfUnchanged('bookmarkState', startEpochs, nextBookmarkState, (v) => {
        bookmarkState.value = v
      })
      bookmarkStateLoaded = true
      pushTracker.applyIfUnchanged('appSettings', startEpochs, nextAppSettings, (v) => {
        const effective =
          pendingPanelFontScale !== null ? { ...v, panelFontScale: pendingPanelFontScale } : v
        appSettings.value = effective
        applyDomTheme(effective.theme)
        applyDomLanguage(effective.language)
        persistStoredPanelFontScale(effective.panelFontScale)
        appSettingsLoaded.value = true
      })
      pushTracker.applyIfUnchanged('profiles', startEpochs, nextProfiles, (v) => {
        profiles.value = v
      })
      pushTracker.applyIfUnchanged('dockState', startEpochs, nextDockState, (v) => {
        dockState.value = v
      })
      pushTracker.applyIfUnchanged('floatingBallState', startEpochs, nextFloatingBallState, (v) => {
        floatingBallState.value = v
      })
      pushTracker.applyIfUnchanged('updateState', startEpochs, nextUpdateState, (v) => {
        updateState.value = v
      })
      pushTracker.applyIfUnchanged('userscriptStatus', startEpochs, nextUserscriptStatus, (v) => {
        userscriptStatus.value = v
      })
      pushTracker.applyIfUnchanged(
        'customExtensionsStatus',
        startEpochs,
        nextCustomExtensionsStatus,
        (v) => {
          customExtensionsStatus.value = v
        },
      )
      pushTracker.applyIfUnchanged('downloads', startEpochs, nextDownloads, (v) => {
        downloads.value = v
      })
    } finally {
      if (shouldMarkBookmarkLoading) {
        bookmarkStateLoading.value = false
      }
    }
  }

  function registerSubscriptions(api: typeof window.gbfShell): void {
    // Subscribe before fetching initial snapshots so events emitted during
    // startup (such as tarouHost.init finishing) are never missed or overwritten.
    unsubs.push(
      api.onEngineInfoChanged((nextInfo) => {
        pushTracker.markPush('engineInfo')
        engineInfo.value = nextInfo
      }),
      api.onManagedProxyStateChanged((nextManaged) => {
        pushTracker.markPush('managedProxyState')
        managedProxyState.value = nextManaged
        void refreshEngineState({ includeLogs: isAcceleratorViewActive() })
      }),
      api.onSseStatus((payload) => {
        lastSseStatusAt = Date.now()
        const nextStatus = payload as GoRuntimeStatus
        if (isAcceleratorViewActive()) {
          pendingSseStatus = null
          runtimeStatus.value = nextStatus
        } else {
          pendingSseStatus = nextStatus
        }
      }),
      api.onSseLogs((entries) => {
        if (!Array.isArray(entries) || entries.length === 0) return
        if (isAcceleratorViewActive() && pendingSseLogs.length === 0) {
          const merged = logs.value.concat(stampLogEntries(entries))
          logs.value = merged.length > MAX_LOGS ? merged.slice(-MAX_LOGS) : merged
          return
        }
        pendingSseLogs.push(...entries)
        if (pendingSseLogs.length > MAX_LOGS) {
          pendingSseLogs.splice(0, pendingSseLogs.length - MAX_LOGS)
        }
        flushPendingSseLogs()
      }),
      api.onGameStateChanged((nextLayout) => {
        pushTracker.markPush('layout')
        layout.value = nextLayout
        flushPendingSse()
      }),
      api.onTarouStatusChanged((nextTarou) => {
        pushTracker.markPush('tarouStatus')
        tarouStatus.value = nextTarou
      }),
      api.onUserscriptStatusChanged((nextUserscripts) => {
        pushTracker.markPush('userscriptStatus')
        userscriptStatus.value = nextUserscripts
      }),
      api.onCustomExtensionsStatusChanged?.((nextCustom) => {
        pushTracker.markPush('customExtensionsStatus')
        customExtensionsStatus.value = nextCustom
      }) ?? (() => {}),
      api.onQuickSiteFaviconsChanged?.((nextFavicons) => {
        if (nextFavicons && typeof nextFavicons === 'object') {
          quickSiteFavicons.value = nextFavicons
        }
      }) ?? (() => {}),
      api.onAppSettingsChanged((nextSettings) => {
        pushTracker.markPush('appSettings')
        const effectiveSettings =
          pendingPanelFontScale !== null
            ? { ...nextSettings, panelFontScale: pendingPanelFontScale }
            : nextSettings
        appSettings.value = effectiveSettings
        applyDomThemeWithTransition(effectiveSettings.theme)
        applyDomLanguage(effectiveSettings.language)
        persistStoredPanelFontScale(effectiveSettings.panelFontScale)
        appSettingsLoaded.value = true
        flushPendingSse()
      }),
      api.onUpdateStateChanged((nextUpdate) => {
        pushTracker.markPush('updateState')
        updateState.value = nextUpdate
      }),
      api.onProfileListChanged((nextList) => {
        pushTracker.markPush('profiles')
        profiles.value = nextList
      }),
      api.onDockStateChanged((nextDock) => {
        pushTracker.markPush('dockState')
        dockState.value = nextDock
      }),
      api.onGestureConfigChanged((nextGesture) => {
        pushTracker.markPush('gestureConfig')
        gestureConfig.value = nextGesture
      }),
      api.onBookmarkStateChanged((nextBookmark) => {
        pushTracker.markPush('bookmarkState')
        bookmarkState.value = nextBookmark
        bookmarkStateLoaded = true
        bookmarkStateLoading.value = false
      }),
      api.onFloatingBallStateChanged((nextFloatingBall) => {
        pushTracker.markPush('floatingBallState')
        floatingBallState.value = nextFloatingBall
      }),
      api.onDownloadsChanged((nextDownloads) => {
        pushTracker.markPush('downloads')
        downloads.value = nextDownloads
      }),
      api.onOpenBookmarkManager((target) => {
        if (target === 'top-bar') {
          pendingBookmarkTopBarFocus.value = true
        } else if (typeof target === 'number' && Number.isInteger(target)) {
          pendingBookmarkEditIndex.value = target
        }
      }),
      api.onFocusExperimentalSection((section) => {
        if (
          section === 'userscripts' ||
          section === 'extensions' ||
          section === 'immersive' ||
          section === 'companion' ||
          section === 'quickSites' ||
          section === 'update'
        ) {
          pendingExperimentalSection.value = section
        }
      }),
      api.onTarouNotification((note) => {
        if (toastTimer !== null) {
          clearTimeout(toastTimer)
          toastTimer = null
        }
        tarouToast.value = note
        if (!note) return
        toastTimer = window.setTimeout(() => {
          tarouToast.value = null
          toastTimer = null
        }, 3500)
      }),
    )
  }

  async function init(options?: { role?: 'main' | 'panel' }): Promise<void> {
    if (options?.role) {
      shellRole.value = options.role
    }
    if (initialized) return
    initialized = true
    const myGen = ++initGeneration
    const isCurrentInit = (): boolean => initialized && initGeneration === myGen

    const api = window.gbfShell
    try {
      await runOrderedShellStartup({
        registerSubscriptions: () => registerSubscriptions(api),
        fetchInitialSnapshots: async () => {
          const [meta] = await Promise.all([api.getAppMeta(), refreshAllSnapshots()])
          if (isCurrentInit()) {
            appMeta.value = meta
          }
        },
        isStillInitialized: isCurrentInit,
        onSnapshotsReady: () => refreshEngineState({ includeLogs: isAcceleratorViewActive() }),
        onReady: () => {
          if (!isCurrentInit()) return
          if (pollTimer !== null) {
            clearInterval(pollTimer)
            pollTimer = null
          }
          pollTimer = window.setInterval(() => {
            if (engineInfo.value.mode === 'unavailable') return
            if (Date.now() - lastSseStatusAt < 5000) return
            if (!isAcceleratorViewActive()) return
            void refreshStatusOnly()
          }, 3000)
        },
      })
    } catch (err) {
      if (initGeneration === myGen) {
        dispose()
      }
      throw err
    }
  }

  function dispose(): void {
    initGeneration += 1
    window.gbfShell?.setEngineLogStreamActive(false)
    for (const u of unsubs) u()
    unsubs.length = 0
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    if (toastTimer !== null) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    lastSseStatusAt = 0
    pendingSseStatus = null
    pendingSseLogs = []
    panelFontScaleRequestSeq += 1
    pendingPanelFontScale = null
    bookmarkStateLoaded = false
    bookmarkStateLoading.value = false
    initialized = false
  }

  function finalizeObservedCacheTask(data: GoCacheTaskStatus): void {
    if (data.is_auditing) {
      observedCacheTaskKind = 'audit'
      return
    }
    if (data.is_slimming) {
      observedCacheTaskKind = 'slim'
      return
    }
    if (!observedCacheTaskKind) return

    const finishedKind = observedCacheTaskKind
    observedCacheTaskKind = null
    lastStartedCacheTaskId = null

    if (finishedKind === 'audit' && data.last_audit_result) {
      const res = data.last_audit_result
      cacheFeedback.value = {
        tone: 'emerald',
        text: tr('accelerator.auditCompleted', {
          scanned: res.scanned ?? 0,
          healthy: res.healthy ?? 0,
          corrupted: res.corrupted ?? 0,
        }),
      }
      void refreshEngineState()
      return
    }

    if (finishedKind === 'slim' && data.last_slim_result) {
      const res = data.last_slim_result
      const dirs = res.deleted_dirs ?? 0
      const size = formatByteSize(res.freed_bytes ?? 0)
      if (res.cancelled) {
        cacheFeedback.value = {
          tone: 'amber',
          text: tr('accelerator.slimCancelled', { dirs, size }),
        }
      } else if (res.status === 'failed') {
        cacheFeedback.value = {
          tone: 'rose',
          text: tr('accelerator.slimTaskFailed'),
        }
      } else if (res.status === 'partial_failed') {
        cacheFeedback.value = {
          tone: 'amber',
          text: tr('accelerator.slimPartialFailed', { dirs, size }),
        }
      } else {
        cacheFeedback.value = {
          tone: 'emerald',
          text: tr('accelerator.slimCompleted', { dirs, size }),
        }
      }
      void refreshEngineState()
    }
  }

  async function refreshCacheTaskStatus(): Promise<GoCacheTaskStatus | null> {
    const resp = await window.gbfShell.controlRequest<GoCacheTaskStatus>({
      method: 'GET',
      path: '/api/cache/task-status',
    })
    if (resp.ok && resp.data) {
      cacheTaskStatus.value = resp.data
      finalizeObservedCacheTask(resp.data)
      return resp.data
    }
    return null
  }

  async function refreshStatusOnly(): Promise<void> {
    const api = window.gbfShell
    const statusResp = await api.controlRequest<GoRuntimeStatus>({
      method: 'GET',
      path: '/api/status',
    })
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
  }

  async function refreshEngineState(options?: { includeLogs?: boolean }): Promise<void> {
    const api = window.gbfShell
    const includeLogs = options?.includeLogs !== false
    const startEpochs = pushTracker.capture()
    const [nextInfo, nextManaged] = await Promise.all([
      api.getEngineInfo(),
      api.getManagedProxyState(),
    ])
    pushTracker.applyIfUnchanged('engineInfo', startEpochs, nextInfo, (v) => {
      engineInfo.value = v
    })
    pushTracker.applyIfUnchanged('managedProxyState', startEpochs, nextManaged, (v) => {
      managedProxyState.value = v
    })
    if (engineInfo.value.mode === 'unavailable') return

    const [statusResp, cfgResp, taskResp, logsResp] = await Promise.all([
      api.controlRequest<GoRuntimeStatus>({ method: 'GET', path: '/api/status' }),
      api.controlRequest<{ ok?: boolean; config?: GoConfig }>({ method: 'GET', path: '/api/config' }),
      api.controlRequest<GoCacheTaskStatus>({ method: 'GET', path: '/api/cache/task-status' }),
      includeLogs
        ? api.controlRequest<{ ok?: boolean; logs?: LogEntry[] }>({ method: 'GET', path: '/api/logs' })
        : Promise.resolve(null),
    ])
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
    if (cfgResp.ok && cfgResp.data?.config) {
      goConfig.value = cfgResp.data.config
    }
    if (logsResp && logsResp.ok && Array.isArray(logsResp.data?.logs)) {
      pendingSseLogs = []
      logs.value = stampLogEntries(logsResp.data.logs.slice(-MAX_LOGS))
    }
    if (taskResp.ok && taskResp.data) {
      cacheTaskStatus.value = taskResp.data
      finalizeObservedCacheTask(taskResp.data)
    }
  }

  async function setFollowSystemProxy(enabled: boolean): Promise<ManagedProxyState> {
    const next = await window.gbfShell.setFollowSystemProxy(Boolean(enabled))
    managedProxyState.value = next
    await refreshEngineState()
    return next
  }

  async function refreshSystemProxy(): Promise<ManagedProxyState> {
    const next = await window.gbfShell.refreshSystemProxy()
    managedProxyState.value = next
    await refreshEngineState()
    return next
  }

  function tr(key: string, params?: Record<string, string | number>): string {
    return translate(appSettings.value.language, key, params)
  }

  async function applyConfigPatch(patch: Partial<GoConfig>): Promise<boolean> {
    statusMessage.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      code?: string
      validation_code?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/config/apply',
      body: patch,
    })
    if (!resp.ok) {
      const errorKey = resolveCacheDirErrorKey(resp.data ?? (resp.error ? { error: resp.error } : null))
      statusMessage.value =
        (errorKey ? tr(errorKey) : null) ??
        resp.data?.message ??
        resp.data?.error ??
        resp.error ??
        tr('accelerator.configApplyFailed')
      return false
    }
    await refreshEngineState()
    return true
  }

  async function applyCacheDirChange(cacheDir: string): Promise<void> {
    cacheFeedback.value = null
    const ok = await applyConfigPatch({ cache_dir: cacheDir })
    if (ok) {
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.cacheDirUpdated') }
      return
    }
    cacheFeedback.value = {
      tone: 'rose',
      text: statusMessage.value ?? tr('accelerator.configApplyFailed'),
    }
    statusMessage.value = null
  }

  async function pickAndApplyCacheDir(): Promise<void> {
    const sel = await window.gbfShell.selectCacheDir()
    if (sel.canceled || !sel.path) return
    await applyCacheDirChange(sel.path)
  }

  async function detectAndApplyAcgPowerCache(): Promise<void> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{ found?: boolean; path?: string }>({
      method: 'POST',
      path: '/api/cache/detect-acgpower',
    })
    if (resp.ok && resp.data?.found && resp.data.path) {
      await applyCacheDirChange(resp.data.path)
    } else {
      cacheFeedback.value = { tone: 'amber', text: tr('accelerator.acgpNotFound') }
    }
  }

  async function openCacheFolder(): Promise<void> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      code?: string
      validation_code?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/open-folder',
    })
    if (!resp.ok) {
      const errorKey = resolveCacheDirErrorKey(resp.data ?? (resp.error ? { error: resp.error } : null))
      cacheFeedback.value = {
        tone: 'rose',
        text:
          (errorKey ? tr(errorKey) : null) ??
          resp.data?.message ??
          resp.data?.error ??
          resp.error ??
          tr('accelerator.openFolderFailed'),
      }
    }
  }

  async function clearEngineCache(ramOnly: boolean): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      disk_files_deleted?: number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: `/api/cache/clear?ram_only=${ramOnly ? 'true' : 'false'}`,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.clearCacheFailed'),
      }
      return false
    }
    if (ramOnly) {
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.clearedRam') }
    } else if (typeof resp.data?.disk_files_deleted === 'number') {
      cacheFeedback.value = {
        tone: 'emerald',
        text: tr('accelerator.clearedAllWithCount', { count: resp.data.disk_files_deleted }),
      }
    } else {
      cacheFeedback.value = { tone: 'emerald', text: tr('accelerator.clearedAll') }
    }
    await refreshEngineState()
    return true
  }

  async function auditEngineCache(): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      task_id?: string | number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/audit',
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.auditFailed'),
      }
      return false
    }
    observedCacheTaskKind = 'audit'
    lastStartedCacheTaskId = resp.data?.task_id !== undefined ? String(resp.data.task_id) : null
    const [taskData] = await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    if (!taskData || (!taskData.is_auditing && !taskData.last_audit_result)) {
      observedCacheTaskKind = null
      cacheFeedback.value = { tone: 'sky', text: tr('accelerator.auditStarted') }
    }
    return true
  }

  async function slimEngineCache(keep = 8): Promise<boolean> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      task_id?: string | number
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: `/api/cache/slim?keep=${keep}`,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.slimFailed'),
      }
      return false
    }
    observedCacheTaskKind = 'slim'
    lastStartedCacheTaskId = resp.data?.task_id !== undefined ? String(resp.data.task_id) : null
    const [taskData] = await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    if (!taskData || (!taskData.is_slimming && !taskData.last_slim_result)) {
      observedCacheTaskKind = null
      cacheFeedback.value = { tone: 'sky', text: tr('accelerator.slimStarted', { keep }) }
    }
    return true
  }

  async function cancelEngineCacheTask(): Promise<boolean> {
    const taskId =
      cacheTaskStatus.value?.active_task_id ??
      runtimeStatus.value?.active_task_id ??
      lastStartedCacheTaskId
    const resp = await window.gbfShell.controlRequest<{ ok?: boolean; error?: string; message?: string }>({
      method: 'POST',
      path: '/api/cache/cancel-task',
      body: taskId !== null && taskId !== undefined ? { task_id: String(taskId) } : undefined,
    })
    if (!resp.ok) {
      cacheFeedback.value = {
        tone: 'rose',
        text: resp.data?.error ?? resp.data?.message ?? resp.error ?? tr('accelerator.cancelTaskFailed'),
      }
      return false
    }
    cacheFeedback.value = { tone: 'amber', text: tr('accelerator.cancelTaskSent') }
    await Promise.all([refreshCacheTaskStatus(), refreshStatusOnly()])
    return true
  }

  function clearCacheFeedback(): void {
    cacheFeedback.value = null
  }

  async function migrateCacheToStandardDir(
    mode: MigrateStandardMode = 'migrate',
  ): Promise<MigrateStandardResult> {
    cacheFeedback.value = null
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      new_dir?: string
      code?: string
      target_dir?: string
      backup_dir?: string
      error?: string
      message?: string
    }>({
      method: 'POST',
      path: '/api/cache/migrate-standard',
      body: { mode },
    })
    if (!resp.ok || resp.data?.ok === false) {
      const errMsg =
        resp.data?.message ?? resp.data?.error ?? resp.error ?? tr('common.unknownError')
      if (resp.data?.code === 'CACHE_MIGRATION_TARGET_NOT_EMPTY') {
        return {
          ok: false,
          conflict: true,
          targetDir: resp.data.target_dir,
          backupDir: resp.data.backup_dir,
          error: errMsg,
        }
      }
      cacheFeedback.value = {
        tone: 'rose',
        text: tr('accelerator.migrateFailed', { error: errMsg }),
      }
      return { ok: false, error: errMsg }
    }

    const newDir = resp.data?.new_dir
    await refreshEngineState()
    cacheFeedback.value = {
      tone: 'emerald',
      text: newDir ? tr('accelerator.migrateSuccess', { path: newDir }) : tr('accelerator.cacheDirUpdated'),
    }
    return { ok: true, newDir }
  }

  async function detectUpstreamProxies(): Promise<UpstreamDetectResult> {
    const resp = await window.gbfShell.controlRequest<{
      ok?: boolean
      found?: boolean
      primary?: string
      candidates?: Array<{ url?: string; name?: string; URL?: string; Name?: string }>
      error?: string
    }>({
      method: 'GET',
      path: '/api/upstream/detect',
    })
    if (!resp.ok || !resp.data) {
      return {
        ok: false,
        found: false,
        primary: '',
        candidates: [],
        error: resp.data?.error ?? resp.error ?? tr('accelerator.detectFailed'),
      }
    }
    const candidates: UpstreamCandidate[] = Array.isArray(resp.data.candidates)
      ? resp.data.candidates
          .map((item) => ({
            url: String(item.url ?? item.URL ?? '').trim(),
            name: String(item.name ?? item.Name ?? '').trim(),
          }))
          .filter((item) => item.url.length > 0)
      : []
    const primary = String(resp.data.primary ?? candidates[0]?.url ?? '').trim()
    return {
      ok: true,
      found: Boolean(resp.data.found) && candidates.length > 0,
      primary,
      candidates,
    }
  }

  async function testUpstreamLatency(proxy?: string): Promise<LatencyTestResult> {
    const params = new URLSearchParams()
    const trimmed = proxy?.trim()
    if (trimmed) {
      params.set('proxy', trimmed)
    }
    const query = params.toString()
    const resp = await window.gbfShell.controlRequest<LatencyTestResult>({
      method: 'GET',
      path: query ? `/api/latency-test?${query}` : '/api/latency-test',
    })
    if (!resp.ok || !resp.data) {
      return {
        ok: false,
        error: resp.data?.error ?? resp.error ?? tr('accelerator.latencyReqFailed'),
      }
    }
    return {
      ok: Boolean(resp.data.ok),
      target: resp.data.target,
      route_desc: resp.data.route_desc,
      cold_ms: resp.data.cold_ms,
      warm_min_ms: resp.data.warm_min_ms,
      warm_mid_ms: resp.data.warm_mid_ms,
      warm_max_ms: resp.data.warm_max_ms,
      warm_samples: Array.isArray(resp.data.warm_samples) ? resp.data.warm_samples : undefined,
      error: resp.data.error,
    }
  }

  function clearLogView(): void {
    pendingSseLogs = []
    logs.value = []
  }

  async function setRightWidthAsync(
    width: number,
    options?: { dragging?: boolean },
  ): Promise<void> {
    layout.value = await window.gbfShell.setRightWidth(width, options)
  }

  async function setActiveTab(tab: ActiveRightTab): Promise<void> {
    layout.value = await window.gbfShell.setActiveTab(tab)
    flushPendingSse()
  }

  async function toggleRightCollapse(): Promise<void> {
    layout.value = await window.gbfShell.toggleRightCollapse()
    flushPendingSse()
  }

  async function toggleMobageBar(): Promise<void> {
    layout.value = await window.gbfShell.toggleMobageBar()
  }

  async function toggleGbfSubmenu(): Promise<void> {
    layout.value = await window.gbfShell.toggleGbfSubmenu()
  }

  async function setSkipRaidAnimCss(enabled: boolean): Promise<void> {
    layout.value = await window.gbfShell.setSkipRaidAnimCss(Boolean(enabled))
  }

  async function setGreeTouchEmulation(mode: GreeTouchEmulationMode): Promise<void> {
    layout.value = await window.gbfShell.setGreeTouchEmulation(
      normalizeGreeTouchEmulationMode(mode),
    )
  }

  async function setGreeFocusEmulation(enabled: boolean): Promise<void> {
    layout.value = await window.gbfShell.setGreeFocusEmulation(Boolean(enabled))
  }

  async function setGameZoom(zoomFactor: number): Promise<void> {
    layout.value = await window.gbfShell.setGameZoom(clampGameZoomFactor(zoomFactor))
  }

  async function toggleAlwaysOnTop(): Promise<void> {
    layout.value = await window.gbfShell.toggleAlwaysOnTop()
  }

  async function toggleImmersiveMode(): Promise<void> {
    layout.value = await window.gbfShell.toggleImmersiveMode()
  }

  async function setImmersiveToolbarRevealed(revealed: boolean): Promise<void> {
    layout.value = await window.gbfShell.setImmersiveToolbarRevealed(Boolean(revealed))
  }

  async function openCompanionUrl(input?: OpenCompanionInput): Promise<void> {
    const plainInput: OpenCompanionInput | undefined = input
      ? {
          ...(input.url !== undefined ? { url: String(input.url) } : {}),
          ...(input.dockSide !== undefined ? { dockSide: input.dockSide } : {}),
          ...(input.forceNewWindow !== undefined
            ? { forceNewWindow: Boolean(input.forceNewWindow) }
            : {}),
        }
      : undefined
    await window.gbfShell.openCompanionUrl(plainInput)
  }

  async function closeAllCompanions(): Promise<void> {
    await window.gbfShell.closeAllCompanions()
  }

  function reloadGame(): void {
    window.gbfShell.reload()
  }

  function navigateGame(url: string): void {
    window.gbfShell.navigate(url)
  }

  async function toggleMute(): Promise<void> {
    layout.value = await window.gbfShell.toggleMute()
  }

  async function toggleDevTools(): Promise<void> {
    layout.value = await window.gbfShell.toggleDevTools()
  }

  async function completeOnboarding(completed = true): Promise<AppSettings> {
    const next = await window.gbfShell.completeOnboarding(Boolean(completed))
    appSettings.value = next
    applyDomTheme(next.theme)
    applyDomLanguage(next.language)
    persistStoredPanelFontScale(next.panelFontScale)
    appSettingsLoaded.value = true
    flushPendingSse()
    return next
  }

  async function setTheme(
    theme: AppTheme,
    origin?: ThemeTransitionOrigin | null,
  ): Promise<AppSettings> {
    const readyPromise = applyDomThemeWithTransition(theme, origin)
    appSettings.value = { ...appSettings.value, theme }
    await readyPromise
    const next = await window.gbfShell.setTheme(theme)
    appSettings.value = next
    applyDomTheme(next.theme)
    return next
  }

  async function toggleTheme(origin?: ThemeTransitionOrigin | null): Promise<AppSettings> {
    return setTheme(appSettings.value.theme === 'dark' ? 'light' : 'dark', origin)
  }

  async function setLanguage(language: AppLanguage): Promise<AppSettings> {
    applyDomLanguage(language)
    appSettings.value = { ...appSettings.value, language }
    const next = await window.gbfShell.setLanguage(language)
    appSettings.value = next
    applyDomLanguage(next.language)
    return next
  }

  async function setPanelFontScale(scale: number): Promise<AppSettings> {
    const seq = ++panelFontScaleRequestSeq
    const clamped = persistStoredPanelFontScale(scale)
    pendingPanelFontScale = clamped
    appSettings.value = { ...appSettings.value, panelFontScale: clamped }
    try {
      const next = await window.gbfShell.setPanelFontScale(clamped)
      if (seq === panelFontScaleRequestSeq) {
        pendingPanelFontScale = null
        appSettings.value = next
        persistStoredPanelFontScale(next.panelFontScale)
      } else if (pendingPanelFontScale !== null) {
        appSettings.value = { ...next, panelFontScale: pendingPanelFontScale }
      }
      return next
    } catch (err) {
      if (seq === panelFontScaleRequestSeq) {
        pendingPanelFontScale = null
      }
      throw err
    }
  }

  async function setGameEntry(entry: GameEntryId): Promise<AppSettings> {
    const next = await window.gbfShell.setGameEntry(entry)
    appSettings.value = next
    return next
  }

  async function setKeepRunningInBackground(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setKeepRunningInBackground(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setOverlayPersistentWhenUnfocused(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setOverlayPersistentWhenUnfocused(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setWindowAutoSnapEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setWindowAutoSnapEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setRaidIdAutoPasteEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setRaidIdAutoPasteEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setExtensionInGameToastEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setExtensionInGameToastEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setExtensionDesktopNotificationEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setExtensionDesktopNotificationEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setTrackpadSwipeEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setTrackpadSwipeEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setTrackpadSwipeBackDirection(
    direction: TrackpadSwipeBackDirection,
  ): Promise<AppSettings> {
    const next = await window.gbfShell.setTrackpadSwipeBackDirection(direction)
    appSettings.value = next
    return next
  }

  async function refreshTrackpadSwipeSystemStatus(): Promise<boolean | null> {
    const api = window.gbfShell
    if (!api?.getTrackpadSwipeSystemStatus) return null
    try {
      const res = await api.getTrackpadSwipeSystemStatus()
      const enabled = Boolean(res?.systemSwipeBetweenPages)
      trackpadSwipeSystemEnabled.value = enabled
      return enabled
    } catch {
      return null
    }
  }

  /**
   * Loads the cached quick-site favicons on demand (settings list expand / edit-save).
   *
   * Deliberately outside `refreshAllSnapshots()`: users who never open the list must not pay
   * an IPC round-trip at startup.
   */
  async function loadQuickSiteFavicons(retryUrls?: string[]): Promise<void> {
    const api = window.gbfShell
    if (!api?.getQuickSiteFavicons) return
    try {
      const next = await api.getQuickSiteFavicons(
        retryUrls && retryUrls.length > 0 ? { retryUrls } : undefined,
      )
      if (next && typeof next === 'object') {
        quickSiteFavicons.value = next
      }
    } catch {
      // A failed favicon lookup must never surface as a settings error.
    }
  }

  async function openEngineConsole(): Promise<{ ok: boolean; error?: string }> {
    const res = await window.gbfShell.openEngineConsole()
    if (!res.ok && res.error) {
      statusMessage.value = res.error
    }
    return res
  }

  async function openAppRepo(): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.openAppRepo()
  }

  async function updateBossKey(patch: Partial<BossKeyConfig>): Promise<AppSettings> {
    const plainPatch: Partial<BossKeyConfig> = {
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.accelerator !== undefined ? { accelerator: String(patch.accelerator) } : {}),
      ...(patch.muteOnHide !== undefined ? { muteOnHide: Boolean(patch.muteOnHide) } : {}),
    }
    const next = await window.gbfShell.updateBossKey(plainPatch)
    appSettings.value = next
    return next
  }

  async function setAutoCheckUpdates(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setAutoCheckUpdates(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setDebugMode(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setDebugMode(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setHomePage(homePage: HomePageConfig): Promise<AppSettings> {
    const next = await window.gbfShell.setHomePage(homePage)
    appSettings.value = next
    return next
  }

  async function setCompanionStartPage(config: CompanionStartPageConfig): Promise<AppSettings> {
    const next = await window.gbfShell.setCompanionStartPage({
      mode: config.mode,
      customUrl: config.customUrl,
    })
    appSettings.value = next
    return next
  }

  async function setTarouToolbarButtonEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setTarouToolbarButtonEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setUserscriptsToolbarButtonEnabled(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setUserscriptsToolbarButtonEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setCustomExtensionsToolbarButtonEnabled(
    enabled: boolean,
  ): Promise<AppSettings> {
    const next = await window.gbfShell.setCustomExtensionsToolbarButtonEnabled(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setAddressBarVisible(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setAddressBarVisible(Boolean(enabled))
    appSettings.value = next
    return next
  }

  async function setAddressBarSearchEngine(engine: AddressBarSearchEngine): Promise<AppSettings> {
    const next = await window.gbfShell.setAddressBarSearchEngine(engine)
    appSettings.value = next
    return next
  }

  async function setAddressBarQuickSites(sites: QuickSiteItem[]): Promise<AppSettings> {
    const plainSites = sites.map((item) => ({
      id: String(item.id),
      title: String(item.title),
      url: String(item.url),
    }))
    const next = await window.gbfShell.setAddressBarQuickSites(plainSites)
    appSettings.value = next
    return next
  }

  async function popupQuickSitesMenu(anchorX?: number): Promise<void> {
    await window.gbfShell.popupQuickSitesMenu?.(anchorX)
  }

  async function setTopChromeTier(tier: TopChromeTier): Promise<AppSettings> {
    const next = await window.gbfShell.setTopChromeTier(tier)
    appSettings.value = next
    return next
  }

  async function setTopChromeOrder(order: TopChromeOrder): Promise<AppSettings> {
    const next = await window.gbfShell.setTopChromeOrder(order)
    appSettings.value = next
    return next
  }

  async function activateBookmarkFromShell(index: number): Promise<void> {
    await window.gbfShell.activateBookmarkFromShell?.(index)
  }

  async function openBookmarkInCompanionFromShell(index: number): Promise<void> {
    await window.gbfShell.openBookmarkInCompanionFromShell?.(index)
  }

  async function reorderTopBarBookmark(fromIndex: number, toPosition: number): Promise<BookmarkState | null> {
    if (typeof window.gbfShell.reorderTopBarBookmark !== 'function') return null
    const next = await window.gbfShell.reorderTopBarBookmark(fromIndex, toPosition)
    bookmarkState.value = next
    return next
  }

  async function popupTopBookmarkMenu(payload?: {
    mode?: 'all' | 'folder' | 'context'
    anchorX?: number
    bookmarkIndex?: number
    parentId?: number
  }): Promise<void> {
    await window.gbfShell.popupTopBookmarkMenu?.(payload)
  }

  async function openBookmarkManager(target?: number | 'top-bar'): Promise<void> {
    if (typeof window.gbfShell?.openBookmarkManager === 'function') {
      await window.gbfShell.openBookmarkManager(target)
      return
    }
    if (target === 'top-bar') {
      pendingBookmarkTopBarFocus.value = true
    } else if (typeof target === 'number' && Number.isInteger(target)) {
      pendingBookmarkEditIndex.value = target
    }
    await setActiveTab('bookmarks')
  }

  async function setToolPanelAttachment(mode: ToolPanelAttachmentMode): Promise<AppSettings> {
    const next = await window.gbfShell.setToolPanelAttachment(mode)
    appSettings.value = next
    return next
  }

  async function setImmersiveToolbarTrigger(
    mode: ImmersiveToolbarTriggerMode,
  ): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveToolbarTrigger(mode)
    appSettings.value = next
    return next
  }

  async function setImmersiveHoverDelayMs(delayMs: number): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveHoverDelayMs(delayMs)
    appSettings.value = next
    return next
  }

  async function setImmersiveHoverArea(area: ImmersiveHoverArea): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveHoverArea(area)
    appSettings.value = next
    return next
  }

  async function setImmersiveDragAreaHeightPx(heightPx: number): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveDragAreaHeightPx(heightPx)
    appSettings.value = next
    return next
  }

  async function setImmersiveHandleOpacity(opacity: number): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveHandleOpacity(opacity)
    appSettings.value = next
    return next
  }

  async function setWindowOpacity(opacity: number): Promise<AppSettings> {
    const next = await window.gbfShell.setWindowOpacity(opacity)
    appSettings.value = next
    return next
  }

  async function setWindowOpacityOnlyWhenUnfocused(enabled: boolean): Promise<AppSettings> {
    const next = await window.gbfShell.setWindowOpacityOnlyWhenUnfocused(enabled)
    appSettings.value = next
    return next
  }

  async function checkForUpdates(): Promise<UpdateStatusState> {
    const next = await window.gbfShell.checkForUpdates()
    updateState.value = next
    return next
  }

  async function downloadUpdate(): Promise<UpdateStatusState> {
    const next = await window.gbfShell.downloadUpdate()
    updateState.value = next
    return next
  }

  async function cancelUpdateDownload(): Promise<UpdateStatusState> {
    const next = await window.gbfShell.cancelUpdateDownload()
    updateState.value = next
    return next
  }

  async function installUpdate(): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.installUpdate()
  }

  async function openDownloadedUpdate(): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.openDownloadedUpdate()
  }

  async function revealDownloadedUpdate(): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.revealDownloadedUpdate()
  }

  async function copyUpdateDownloadUrl(
    assetUrl?: string,
  ): Promise<{ ok: boolean; url?: string; error?: string }> {
    return window.gbfShell.copyUpdateDownloadUrl(assetUrl)
  }

  async function openUpdateAssetUrl(assetUrl?: string): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.openUpdateAssetUrl(assetUrl)
  }

  async function dismissUpdate(): Promise<UpdateStatusState> {
    const next = await window.gbfShell.dismissUpdate()
    updateState.value = next
    return next
  }

  async function skipUpdateVersion(version?: string | null): Promise<UpdateStatusState> {
    const next = await window.gbfShell.skipUpdateVersion(version)
    updateState.value = next
    return next
  }

  async function openUpdateDownloadPage(): Promise<{ ok: boolean; error?: string }> {
    return window.gbfShell.openUpdateDownloadPage()
  }

  async function openUpdateDialog(): Promise<void> {
    const res = await window.gbfShell.openUpdateDialog()
    if (!res.ok) {
      await openUpdateSettingsPanel()
    }
  }

  async function openUpdateSettingsPanel(): Promise<void> {
    pendingExperimentalSection.value = 'update'
    if (layout.value.rightCollapsed) {
      await toggleRightCollapse()
    }
    await setActiveTab('experimental')
  }

  async function refreshProfiles(): Promise<ProfileInfo[]> {
    const next = await window.gbfShell.listProfiles()
    profiles.value = next
    return next
  }

  async function createProfile(input: CreateProfileInput): Promise<ProfileActionResult> {
    const plainInput: CreateProfileInput = {
      name: String(input.name),
      ...(input.color !== undefined ? { color: String(input.color) } : {}),
      ...(input.gameEntry !== undefined ? { gameEntry: input.gameEntry } : {}),
    }
    const res = await window.gbfShell.createProfile(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function setProfileGameEntry(input: SetProfileGameEntryInput): Promise<ProfileActionResult> {
    const res = await window.gbfShell.setProfileGameEntry({
      id: String(input.id),
      gameEntry: input.gameEntry,
    })
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function renameProfile(input: RenameProfileInput): Promise<ProfileActionResult> {
    const plainInput: RenameProfileInput = {
      id: String(input.id),
      name: String(input.name),
      ...(input.color !== undefined ? { color: String(input.color) } : {}),
    }
    const res = await window.gbfShell.renameProfile(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function reorderProfiles(orderedIds: readonly string[]): Promise<ProfileActionResult> {
    const plainInput: ReorderProfilesInput = {
      orderedIds: orderedIds.map((id) => String(id)),
    }
    const res = await window.gbfShell.reorderProfiles(plainInput)
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function deleteProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.deleteProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function openProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.openProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function switchProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.switchProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function hibernateProfile(id: string): Promise<ProfileActionResult> {
    const res = await window.gbfShell.hibernateProfile(String(id))
    if (res.profiles) {
      profiles.value = res.profiles
    }
    return res
  }

  async function clearProfileSession(
    input: ClearProfileSessionInput,
  ): Promise<ClearProfileSessionResult> {
    const res = await window.gbfShell.clearProfileSession({
      profileId: String(input.profileId),
      ...(input.includeExtensionData !== undefined
        ? { includeExtensionData: Boolean(input.includeExtensionData) }
        : {}),
    })
    return res
  }

  async function exportBrowserConfig(input?: ExportConfigInput): Promise<DataFileActionResult> {
    return window.gbfShell.exportBrowserConfig(
      input?.includeAccounts !== undefined
        ? { includeAccounts: Boolean(input.includeAccounts) }
        : undefined,
    )
  }

  async function importBrowserConfig(input?: ImportConfigInput): Promise<DataFileActionResult> {
    const res = await window.gbfShell.importBrowserConfig(
      input?.includeAccounts !== undefined
        ? { includeAccounts: Boolean(input.includeAccounts) }
        : undefined,
    )
    if (res.ok) {
      await refreshAllSnapshots()
      await refreshEngineState()
    }
    return res
  }

  async function resetBrowserSettings(): Promise<ResetBrowserSettingsResult> {
    const res = await window.gbfShell.resetBrowserSettings()
    if (res.ok) {
      await refreshAllSnapshots()
      await refreshEngineState()
    }
    return res
  }

  async function clearAllData(input?: ClearAllDataInput): Promise<ClearAllDataResult> {
    const res = await window.gbfShell.clearAllData(
      input
        ? {
            clearEngineDiskCache: Boolean(input.clearEngineDiskCache),
            resetTarouHost: input.resetTarouHost !== false,
          }
        : undefined,
    )
    if (res.ok) {
      await refreshAllSnapshots()
      await refreshEngineState()
    }
    return res
  }

  async function closeToolPanel(): Promise<void> {
    layout.value = await window.gbfShell.closeToolPanel()
  }

  async function setToolPanelDockMode(mode: WindowDockSide): Promise<DockState> {
    const next = await window.gbfShell.setToolPanelDockMode(mode)
    dockState.value = next
    return next
  }

  async function setTarouPopupDockMode(mode: WindowDockSide): Promise<DockState> {
    const next = await window.gbfShell.setTarouPopupDockMode(mode)
    dockState.value = next
    return next
  }

  async function setProfileWindowDockMode(input: SetProfileDockModeInput): Promise<DockState> {
    const plainInput: SetProfileDockModeInput = {
      ...(input.profileId !== undefined ? { profileId: String(input.profileId) } : {}),
      dockSide: input.dockSide,
    }
    const next = await window.gbfShell.setProfileWindowDockMode(plainInput)
    dockState.value = next
    return next
  }

  async function setCompanionDockMode(mode: WindowDockSide): Promise<DockState> {
    const next = await window.gbfShell.setCompanionDockMode(mode)
    dockState.value = next
    return next
  }

  async function updateGestureConfig(patch: Partial<GestureConfig>): Promise<GestureConfig> {
    const plainPatch: Partial<GestureConfig> = {
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.showTrail !== undefined ? { showTrail: Boolean(patch.showTrail) } : {}),
      ...(patch.showHint !== undefined ? { showHint: Boolean(patch.showHint) } : {}),
      ...(patch.trailColor !== undefined ? { trailColor: String(patch.trailColor) } : {}),
      ...(patch.trailWidth !== undefined ? { trailWidth: Number(patch.trailWidth) } : {}),
      ...(patch.modifierTrigger !== undefined ? { modifierTrigger: patch.modifierTrigger } : {}),
      ...(patch.bindings !== undefined
        ? {
            bindings: patch.bindings.map((b) =>
              b.customUrl !== undefined
                ? { pattern: b.pattern, action: b.action, customUrl: b.customUrl }
                : { pattern: b.pattern, action: b.action },
            ),
          }
        : {}),
    }
    const next = await window.gbfShell.updateGestureConfig(plainPatch)
    gestureConfig.value = next
    return next
  }

  async function resetGestureConfig(): Promise<GestureConfig> {
    const next = await window.gbfShell.resetGestureConfig()
    gestureConfig.value = next
    return next
  }

  async function updateBookmarkConfig(patch: Partial<BookmarkConfig>): Promise<BookmarkState> {
    const plainPatch = buildBookmarkConfigPatch(patch)
    const next = await window.gbfShell.updateBookmarkConfig(plainPatch)
    bookmarkState.value = next
    return next
  }

  async function setBookmarkList(list: BookmarkItem[]): Promise<BookmarkState> {
    const plainList: BookmarkItem[] = list.map((item) => ({
      ...(item.id ? { id: item.id } : {}),
      name: item.name,
      url: item.url,
      background: item.background,
      ...(item.color ? { color: item.color } : {}),
      index: item.index,
      parent: item.parent,
      keymap: item.keymap,
      ...(item.showInOverlay === false ? { showInOverlay: false } : {}),
      ...(typeof item.showInTopBar === 'boolean' ? { showInTopBar: item.showInTopBar } : {}),
    }))
    const next = await window.gbfShell.setBookmarkList(plainList)
    bookmarkState.value = next
    return next
  }

  async function resetBookmarkDefaults(): Promise<BookmarkState> {
    const next = await window.gbfShell.resetBookmarkDefaults()
    bookmarkState.value = next
    return next
  }

  async function importBookmarkJson(): Promise<{ canceled: boolean; result?: BookmarkImportResult }> {
    const resp = await window.gbfShell.importBookmarkJson()
    if (!resp.canceled && resp.result?.ok) {
      bookmarkState.value = resp.result.state
    }
    return resp
  }

  async function exportBookmarkJson(): Promise<{
    canceled: boolean
    filePath?: string
    error?: string
  }> {
    return window.gbfShell.exportBookmarkJson()
  }

  function consumePendingBookmarkEditIndex(): number | null {
    const idx = pendingBookmarkEditIndex.value
    pendingBookmarkEditIndex.value = null
    return idx
  }

  function consumePendingBookmarkTopBarFocus(): boolean {
    const pending = pendingBookmarkTopBarFocus.value
    pendingBookmarkTopBarFocus.value = false
    return pending
  }

  function consumePendingExperimentalSection(): ExperimentalSectionId | null {
    const section = pendingExperimentalSection.value
    pendingExperimentalSection.value = null
    return section
  }

  async function updateFloatingBallConfig(patch: FloatingBallConfigPatch): Promise<FloatingBallState> {
    const plainPatch: FloatingBallConfigPatch = {
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.reloadOnSameUrl !== undefined
        ? { reloadOnSameUrl: Boolean(patch.reloadOnSameUrl) }
        : {}),
    }
    const next = await window.gbfShell.updateFloatingBallConfig(plainPatch)
    floatingBallState.value = next
    return next
  }

  async function setFloatingBallEnabled(enabled: boolean): Promise<FloatingBallState> {
    return updateFloatingBallConfig({ enabled: Boolean(enabled) })
  }

  async function setFloatingBallReloadOnSameUrl(enabled: boolean): Promise<FloatingBallState> {
    return updateFloatingBallConfig({ reloadOnSameUrl: Boolean(enabled) })
  }

  async function addFloatingBall(input?: FloatingBallCreateInput): Promise<FloatingBallState> {
    const plainInput: FloatingBallCreateInput | undefined = input
      ? {
          ...(input.name !== undefined ? { name: String(input.name) } : {}),
          ...(input.displayMode !== undefined ? { displayMode: input.displayMode } : {}),
          ...(input.color !== undefined ? { color: String(input.color) } : {}),
          ...(input.opacity !== undefined ? { opacity: Number(input.opacity) } : {}),
          ...(input.keymap !== undefined ? { keymap: String(input.keymap) } : {}),
          ...(input.position !== undefined ? { position: { ...input.position } } : {}),
        }
      : undefined
    const next = await window.gbfShell.addFloatingBall(plainInput)
    floatingBallState.value = next
    return next
  }

  async function updateFloatingBall(
    ballId: string,
    patch: FloatingBallItemPatch,
  ): Promise<FloatingBallState> {
    const plainPatch: FloatingBallItemPatch = {
      ...(patch.name !== undefined ? { name: String(patch.name) } : {}),
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.displayMode !== undefined ? { displayMode: patch.displayMode } : {}),
      ...(patch.color !== undefined ? { color: String(patch.color) } : {}),
      ...(patch.opacity !== undefined ? { opacity: Number(patch.opacity) } : {}),
      ...(patch.keymap !== undefined ? { keymap: String(patch.keymap) } : {}),
    }
    const next = await window.gbfShell.updateFloatingBall(String(ballId), plainPatch)
    floatingBallState.value = next
    return next
  }

  async function removeFloatingBall(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.removeFloatingBall(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function saveCurrentFloatingBallUrl(ballId: string): Promise<FloatingBallSaveResult> {
    const res = await window.gbfShell.saveCurrentFloatingBallUrl(String(ballId))
    floatingBallState.value = res.state
    return res
  }

  async function navigateFloatingBall(ballId: string): Promise<FloatingBallNavigateResult> {
    return window.gbfShell.navigateFloatingBall(String(ballId))
  }

  async function clearFloatingBallUrl(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.clearFloatingBallUrl(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function resetFloatingBallPosition(ballId: string): Promise<FloatingBallState> {
    const next = await window.gbfShell.resetFloatingBallPosition(String(ballId))
    floatingBallState.value = next
    return next
  }

  async function popupFloatingBallToolbarContextMenu(
    ballId: string,
    anchorX?: number,
  ): Promise<void> {
    await window.gbfShell?.popupFloatingBallToolbarContextMenu?.(String(ballId), anchorX)
  }

  async function popupFloatingBallToolbarOverflowMenu(
    ballIds: readonly string[],
    anchorX?: number,
  ): Promise<void> {
    await window.gbfShell?.popupFloatingBallToolbarOverflowMenu?.(
      ballIds.map((id) => String(id)),
      anchorX,
    )
  }

  async function setUserscriptsMasterEnabled(
    enabled: boolean,
    riskAcknowledged = false,
  ): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptsMasterEnabled(
      Boolean(enabled),
      riskAcknowledged,
    )
    userscriptStatus.value = res.status
    return res
  }

  async function setUserscriptsClipboardReadEnabled(enabled: boolean): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptsClipboardReadEnabled(Boolean(enabled))
    userscriptStatus.value = res.status
    return res
  }

  async function importUserscriptFile(): Promise<ImportUserscriptResult> {
    const res = await window.gbfShell.importUserscriptFile()
    userscriptStatus.value = res.status
    return res
  }

  async function importUserscriptUrl(url: string): Promise<ImportUserscriptResult> {
    const res = await window.gbfShell.importUserscriptUrl(String(url || ''))
    userscriptStatus.value = res.status
    return res
  }

  async function setUserscriptEnabled(
    scriptId: string,
    enabled: boolean,
  ): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptEnabled(scriptId, Boolean(enabled))
    userscriptStatus.value = res.status
    return res
  }

  async function reloadUserscript(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.reloadUserscript(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function reloadAllUserscripts(): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.reloadAllUserscripts()
    userscriptStatus.value = res.status
    return res
  }

  async function clearUserscriptStorage(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.clearUserscriptStorage(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function removeUserscript(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.removeUserscript(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function setCustomExtensionsMasterEnabled(
    enabled: boolean,
    riskAcknowledged = false,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.setCustomExtensionsMasterEnabled(
      Boolean(enabled),
      riskAcknowledged,
    )
    customExtensionsStatus.value = res.status
    return res
  }

  async function importCustomExtensionDir(): Promise<ImportCustomExtensionResult> {
    const res = await window.gbfShell.importCustomExtensionDir()
    customExtensionsStatus.value = res.status
    return res
  }

  async function setCustomExtensionEnabled(
    id: string,
    enabled: boolean,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.setCustomExtensionEnabled(id, Boolean(enabled))
    customExtensionsStatus.value = res.status
    return res
  }

  async function reloadCustomExtension(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.reloadCustomExtension(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function reloadAllCustomExtensions(): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.reloadAllCustomExtensions()
    customExtensionsStatus.value = res.status
    return res
  }

  async function removeCustomExtension(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.removeCustomExtension(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function triggerCustomExtensionAction(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.triggerCustomExtensionAction(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function openCustomExtensionView(
    id: string,
    target: CustomExtensionViewTarget,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.openCustomExtensionView(id, target)
    customExtensionsStatus.value = res.status
    return res
  }

  return {
    engineInfo,
    runtimeStatus,
    cacheTaskStatus,
    goConfig,
    managedProxyState,
    logs,
    layout,
    tarouStatus,
    appMeta,
    appSettings,
    appSettingsLoaded,
    trackpadSwipeSystemEnabled,
    updateState,
    profiles,
    dockState,
    gestureConfig,
    bookmarkState,
    bookmarkStateLoading,
    quickSiteFavicons,
    pendingBookmarkEditIndex,
    pendingBookmarkTopBarFocus,
    pendingExperimentalSection,
    floatingBallState,
    userscriptStatus,
    customExtensionsStatus,
    isDraggingSplitter,
    statusMessage,
    dismissedCompatProxyUrl,
    cacheFeedback,
    downloads,
    tarouToast,
    hitRatePercent,
    init,
    dispose,
    refreshEngineState,
    refreshCacheTaskStatus,
    setFollowSystemProxy,
    refreshSystemProxy,
    applyConfigPatch,
    pickAndApplyCacheDir,
    detectAndApplyAcgPowerCache,
    openCacheFolder,
    clearEngineCache,
    auditEngineCache,
    slimEngineCache,
    cancelEngineCacheTask,
    clearCacheFeedback,
    migrateCacheToStandardDir,
    detectUpstreamProxies,
    testUpstreamLatency,
    clearLogView,
    setRightWidthAsync,
    setActiveTab,
    toggleRightCollapse,
    closeToolPanel,
    toggleMobageBar,
    toggleGbfSubmenu,
    setTarouManageOpen,
    toggleTarouManage,
    setSkipRaidAnimCss,
    setGreeTouchEmulation,
    setGreeFocusEmulation,
    setGameZoom,
    toggleAlwaysOnTop,
    toggleImmersiveMode,
    setImmersiveToolbarRevealed,
    openCompanionUrl,
    closeAllCompanions,
    reloadGame,
    navigateGame,
    toggleMute,
    toggleDevTools,
    selectTarouDir,
    setTarouEnabled,
    setTarouSoundEnabled,
    toggleTarouSound,
    setTarouAutoScaleEnabled,
    reloadTarou,
    openTarouView,
    completeOnboarding,
    setGameEntry,
    setTheme,
    toggleTheme,
    setLanguage,
    setPanelFontScale,
    setKeepRunningInBackground,
    setOverlayPersistentWhenUnfocused,
    setWindowAutoSnapEnabled,
    setRaidIdAutoPasteEnabled,
    setExtensionInGameToastEnabled,
    setExtensionDesktopNotificationEnabled,
    setTrackpadSwipeEnabled,
    setTrackpadSwipeBackDirection,
    refreshTrackpadSwipeSystemStatus,
    loadQuickSiteFavicons,
    openEngineConsole,
    openAppRepo,
    updateBossKey,
    setAutoCheckUpdates,
    setDebugMode,
    setHomePage,
    setCompanionStartPage,
    setTarouToolbarButtonEnabled,
    setUserscriptsToolbarButtonEnabled,
    setCustomExtensionsToolbarButtonEnabled,
    setAddressBarVisible,
    setAddressBarSearchEngine,
    setAddressBarQuickSites,
    popupQuickSitesMenu,
    setTopChromeTier,
    setTopChromeOrder,
    activateBookmarkFromShell,
    openBookmarkInCompanionFromShell,
    reorderTopBarBookmark,
    popupTopBookmarkMenu,
    openBookmarkManager,
    setToolPanelAttachment,
    setImmersiveToolbarTrigger,
    setImmersiveHoverDelayMs,
    setImmersiveHoverArea,
    setImmersiveDragAreaHeightPx,
    setImmersiveHandleOpacity,
    setWindowOpacity,
    setWindowOpacityOnlyWhenUnfocused,
    checkForUpdates,
    downloadUpdate,
    cancelUpdateDownload,
    installUpdate,
    openDownloadedUpdate,
    revealDownloadedUpdate,
    copyUpdateDownloadUrl,
    openUpdateAssetUrl,
    dismissUpdate,
    skipUpdateVersion,
    openUpdateDownloadPage,
    openUpdateDialog,
    openUpdateSettingsPanel,
    refreshProfiles,
    createProfile,
    renameProfile,
    reorderProfiles,
    setProfileGameEntry,
    deleteProfile,
    openProfile,
    switchProfile,
    hibernateProfile,
    clearProfileSession,
    exportBrowserConfig,
    importBrowserConfig,
    resetBrowserSettings,
    clearAllData,
    setToolPanelDockMode,
    setTarouPopupDockMode,
    setProfileWindowDockMode,
    setCompanionDockMode,
    updateGestureConfig,
    resetGestureConfig,
    updateBookmarkConfig,
    setBookmarkList,
    resetBookmarkDefaults,
    importBookmarkJson,
    exportBookmarkJson,
    consumePendingBookmarkEditIndex,
    consumePendingBookmarkTopBarFocus,
    consumePendingExperimentalSection,
    setFloatingBallEnabled,
    setFloatingBallReloadOnSameUrl,
    addFloatingBall,
    updateFloatingBall,
    removeFloatingBall,
    saveCurrentFloatingBallUrl,
    navigateFloatingBall,
    clearFloatingBallUrl,
    resetFloatingBallPosition,
    popupFloatingBallToolbarContextMenu,
    popupFloatingBallToolbarOverflowMenu,
    setUserscriptsMasterEnabled,
    setUserscriptsClipboardReadEnabled,
    importUserscriptFile,
    importUserscriptUrl,
    setUserscriptEnabled,
    reloadUserscript,
    reloadAllUserscripts,
    clearUserscriptStorage,
    removeUserscript,
    setCustomExtensionsMasterEnabled,
    importCustomExtensionDir,
    setCustomExtensionEnabled,
    reloadCustomExtension,
    reloadAllCustomExtensions,
    removeCustomExtension,
    triggerCustomExtensionAction,
    openCustomExtensionView,
  }
})
