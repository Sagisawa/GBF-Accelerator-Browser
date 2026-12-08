import { computed, ref, shallowRef, watch } from 'vue'
import { defineStore } from 'pinia'
import {
  APP_FULL_NAME,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
  clampGameZoomFactor,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BOSS_KEY_CONFIG,
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  type ActiveRightTab,
  type AddressBarSearchEngine,
  type AppLanguage,
  type AppMeta,
  type AppSettings,
  type AppTheme,
  type BossKeyConfig,
  type CompanionStartPageConfig,
  type CreateProfileInput,
  type DockState,
  type DownloadItemInfo,
  type EngineInfo,
  type ExperimentalSectionId,
  type GameEntryId,
  type HomePageConfig,
  type ImmersiveHoverArea,
  type ImmersiveToolbarTriggerMode,
  type LayoutState,
  type LogEntry,
  type ManagedProxyState,
  type OpenCompanionInput,
  type ProfileActionResult,
  type ProfileInfo,
  type QuickSiteItem,
  type ToolPanelAttachmentMode,
  type TrackpadSwipeBackDirection,
  type RenameProfileInput,
  type SetProfileDockModeInput,
  type SetProfileGameEntryInput,
  type TarouHostStatus,
  type TarouViewTarget,
  type UpdateStatusState,
  type WindowDockSide,
} from '@shared/types'
import { DEFAULT_GESTURE_BINDINGS, DEFAULT_GESTURE_CONFIG, type GestureConfig } from '@shared/gestures'
import {
  buildBookmarkConfigPatch,
  DEFAULT_BOOKMARK_CONFIG,
  DEFAULT_BOOKMARK_LIST,
  type BookmarkConfig,
  type BookmarkImportResult,
  type BookmarkItem,
  type BookmarkState,
} from '@shared/bookmarks'
import {
  createDefaultFloatingBallState,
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
  UserscriptHostStatus,
} from '@shared/userscripts'
import type {
  CustomExtensionActionResult,
  CustomExtensionsHostStatus,
  CustomExtensionViewTarget,
  ImportCustomExtensionResult,
} from '@shared/customExtensions'
import { applyDomLanguage, getStoredLanguage } from '../utils/language'
import { resolveInitialPlatform } from '@shared/platform'
import {
  applyDomTheme,
  applyDomThemeWithTransition,
  getStoredTheme,
  type ThemeTransitionOrigin,
} from '../utils/theme'
import { createPushEpochTracker, runOrderedShellStartup } from '../lib/shellSnapshotSync'

/**
 * A log line as rendered by the shell. `_seq` is a renderer-local monotonic id used as the
 * `v-for` key: without it, appending one line to a full 50-row window recycles every row.
 * It is defined as a non-enumerable property so it never leaks into IPC payloads,
 * `JSON.stringify` fallbacks or deep-equality assertions on the raw log shape.
 */
export type ShellLogEntry = LogEntry & { readonly _seq: number }

export interface GoTelemetrySummary {
  enabled?: boolean
  total_requests?: number
  reused_connections?: number
  new_connections?: number
  reuse_rate_percent?: number
  retry_count?: number
  percentiles?: {
    p50_ms?: number
    p95_ms?: number
    p99_ms?: number
    avg_ms?: number
    samples?: number
  }
}

export interface GoAuditProgress {
  scanned?: number
  healthy?: number
  corrupted?: number
}

export interface GoSlimProgress {
  current_idx?: number
  total_dirs?: number
  deleted_files?: number
  freed_bytes?: number
}

export interface GoLastSlimResult {
  status?: string
  cancelled?: boolean
  deleted_dirs?: number
  freed_bytes?: number
}

export interface GoCacheTaskStatus {
  is_auditing?: boolean
  is_slimming?: boolean
  is_scanning?: boolean
  is_clearing_category?: boolean
  is_boosting?: boolean
  active_task_id?: string | number
  audit_progress?: GoAuditProgress | null
  last_audit_result?: GoAuditProgress | null
  slim_progress?: GoSlimProgress | null
  last_slim_result?: GoLastSlimResult | null
}

export interface CacheFeedback {
  tone: 'emerald' | 'sky' | 'amber' | 'rose'
  text: string
}

export type MigrateStandardMode = 'migrate' | 'switch_only' | 'overwrite'

export interface MigrateStandardResult {
  ok: boolean
  newDir?: string
  conflict?: boolean
  targetDir?: string
  backupDir?: string
  error?: string
}

export interface GoRuntimeStatus {
  version?: string
  platform?: string
  proxy_running?: boolean
  listen_port?: number
  control_port?: number
  upstream_proxy?: string
  direct_mode?: boolean
  uptime_seconds?: number
  is_auditing?: boolean
  is_slimming?: boolean
  is_auditing_cache?: boolean
  is_slimming_cache?: boolean
  is_boosting_cache?: boolean
  active_task_id?: string | number
  requests?: {
    total_apis?: number
    total_assets?: number
    total_hits?: number
    ram_hits?: number
    disk_hits?: number
    cache_misses?: number
    prefetch_requests?: number
    prefetch_reused?: number
    api_retries?: number
  }
  cache?: {
    ram_items?: number
    ram_mb?: number
    cache_dir?: string
    is_standard_dir?: boolean
  }
  telemetry?: GoTelemetrySummary
  last_error?: string
}

export interface GoConfig {
  upstream_proxy: string
  direct_mode: boolean
  cache_dir: string
  enable_ram_cache: boolean
  ram_cache_max_mb: number
  enable_prefetch: boolean
  enable_ram_warmup?: boolean
  ram_warmup_max_items?: number
  shimakaze_mode: boolean
  verify_upstream_tls: boolean
}

export interface UpstreamCandidate {
  url: string
  name: string
}

export interface UpstreamDetectResult {
  ok: boolean
  found: boolean
  primary: string
  candidates: UpstreamCandidate[]
  error?: string
}

export interface LatencyTestResult {
  ok: boolean
  target?: string
  route_desc?: string
  cold_ms?: number
  warm_min_ms?: number
  warm_mid_ms?: number
  warm_max_ms?: number
  warm_samples?: number[]
  error?: string
}

export function formatByteSize(bytes: number): string {
  const safe = typeof bytes === 'number' && Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  if (safe < 1024) return `${safe} B`
  const kb = safe / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1)} MB`
  return `${(mb / 1024).toFixed(2)} GB`
}

export const useShellStore = defineStore('shell', () => {
  const engineInfo = ref<EngineInfo>({
    mode: 'unavailable',
    proxyPort: 8124,
    controlPort: 8125,
    binaryPath: null,
    baseDir: '',
    detectedCacheDir: '',
    cacheSource: '',
    caFingerprint256: null,
    error: null,
  })
  const runtimeStatus = ref<GoRuntimeStatus | null>(null)
  const cacheTaskStatus = ref<GoCacheTaskStatus | null>(null)
  const goConfig = ref<GoConfig | null>(null)
  const managedProxyState = ref<ManagedProxyState>({
    supported: false,
    followSystemProxy: false,
    resolvedProxyUrl: null,
    appliedMode: 'none',
    appliedUpstreamProxy: '',
    appliedDirectMode: false,
    lastCheckedAt: null,
    noteCode: null,
    noteDetail: null,
  })
  // Log lines are append-only and never mutated in place, so a shallowRef keeps Vue from
  // proxying every entry (and every nested string) on each incoming SSE batch.
  const logs = shallowRef<ShellLogEntry[]>([])

  const layout = ref<LayoutState>({
    rightWidth: 400,
    activeTab: 'tarou',
    rightCollapsed: false,
    mobageBarVisible: false,
    gbfSubmenuVisible: false,
    isMuted: false,
    isDevToolsOpen: false,
    currentUrl: getGameEntryUrl(DEFAULT_GAME_ENTRY),
    tarouManageOpen: false,
    skipRaidAnimCss: false,
    greeTouchEmulation: true,
    gameZoomFactor: DEFAULT_GAME_ZOOM_FACTOR,
    alwaysOnTop: false,
    isFullScreen: false,
    isMaximized: false,
    gameEntry: DEFAULT_GAME_ENTRY,
    profileId: DEFAULT_PROFILE_ID,
    profileName: DEFAULT_PROFILE_NAME,
    profileColor: DEFAULT_PROFILE_COLOR,
    gameLoadError: null,
  })

  const tarouStatus = ref<TarouHostStatus>({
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
  })

  const initialPlatform = resolveInitialPlatform() ?? 'win32'

  const appMeta = ref<AppMeta>({
    name: APP_FULL_NAME,
    shortName: APP_SHORT_NAME,
    version: '1.0.2',
    repoSlug: APP_REPO_SLUG,
    repoUrl: APP_REPO_URL,
    platform: initialPlatform,
  })

  const appSettings = ref<AppSettings>({
    ...DEFAULT_APP_SETTINGS,
    theme: getStoredTheme(),
    language: getStoredLanguage(),
    bossKey: { ...DEFAULT_BOSS_KEY_CONFIG },
    // Mirrors the main process platform default, so the macOS settings card does not
    // flash an "off" toggle in the window before the real settings arrive over IPC.
    trackpadSwipeEnabled: initialPlatform === 'darwin',
  })
  const appSettingsLoaded = ref(false)
  const trackpadSwipeSystemEnabled = ref<boolean | null>(null)

  const updateState = ref<UpdateStatusState>({
    phase: 'idle',
    currentVersion: '1.0.2',
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'none',
    selectedAsset: null,
    availableAssets: [],
    platform: resolveInitialPlatform() ?? 'win32',
    downloadedFilePath: null,
    canOpenDownloadedFile: false,
    stageNote: null,
    isPackaged: false,
    dismissed: false,
    lastCheckedAt: null,
    error: null,
  })

  const profiles = ref<ProfileInfo[]>([])
  const dockState = ref<DockState>({
    ...DEFAULT_DOCK_STATE,
    placements: {},
  })

  const gestureConfig = ref<GestureConfig>({
    ...DEFAULT_GESTURE_CONFIG,
    bindings: DEFAULT_GESTURE_BINDINGS.map((b) => ({ ...b })),
  })

  const bookmarkState = ref<BookmarkState>({
    list: DEFAULT_BOOKMARK_LIST.map((item) => ({ ...item })),
    config: { ...DEFAULT_BOOKMARK_CONFIG },
  })
  const pendingBookmarkEditIndex = ref<number | null>(null)
  const pendingExperimentalSection = ref<ExperimentalSectionId | null>(null)
  const floatingBallState = ref<FloatingBallState>(createDefaultFloatingBallState())
  const userscriptStatus = ref<UserscriptHostStatus>({
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  })
  const customExtensionsStatus = ref<CustomExtensionsHostStatus>({
    masterEnabled: false,
    extensions: [],
    error: null,
  })

  const isDraggingSplitter = ref(false)
  const statusMessage = ref<string | null>(null)
  const cacheFeedback = ref<CacheFeedback | null>(null)
  const downloads = ref<DownloadItemInfo[]>([])
  const tarouToast = ref<{ title: string; message: string } | null>(null)
  let toastTimer: number | null = null
  let observedCacheTaskKind: 'audit' | 'slim' | null = null
  let lastStartedCacheTaskId: string | null = null

  const hitRatePercent = computed(() => {
    const req = runtimeStatus.value?.requests
    if (!req) return '0.0'
    const hits = req.total_hits ?? 0
    const misses = req.cache_misses ?? 0
    const total = hits + misses
    if (total <= 0) return '0.0'
    return ((hits / total) * 100).toFixed(1)
  })

  const MAX_LOGS = 150
  /** Renderer-local monotonic id; reset per store instance so keys never collide across roles. */
  let nextLogSeq = 0

  /**
   * A log frame may carry any valid JSON (`null`, a bare string, a number), so entries are
   * normalised before rendering instead of letting a non-object crash the whole batch.
   */
  function normalizeLogEntry(entry: unknown): LogEntry {
    if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
      return entry as LogEntry
    }
    if (typeof entry === 'string') return { raw: entry }
    try {
      return { raw: JSON.stringify(entry) ?? String(entry) }
    } catch {
      return { raw: String(entry) }
    }
  }

  function stampLogEntries(entries: readonly unknown[]): ShellLogEntry[] {
    const stamped: ShellLogEntry[] = []
    for (const entry of entries) {
      const normalized = normalizeLogEntry(entry)
      // Frozen payloads are copied instead of throwing on defineProperty.
      const item = (
        Object.isExtensible(normalized) ? normalized : { ...normalized }
      ) as ShellLogEntry
      Object.defineProperty(item, '_seq', {
        value: ++nextLogSeq,
        enumerable: false,
        configurable: true,
      })
      stamped.push(item)
    }
    return stamped
  }

  const shellRole = ref<'main' | 'panel'>('panel')
  let initialized = false
  let pollTimer: number | null = null
  let lastSseStatusAt = 0
  let pendingSseStatus: GoRuntimeStatus | null = null
  let pendingSseLogs: LogEntry[] = []
  const unsubs: Array<() => void> = []
  const pushTracker = createPushEpochTracker([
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
    engineInfo.value = info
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
    pushTracker.applyIfUnchanged('appSettings', startEpochs, nextAppSettings, (v) => {
      appSettings.value = v
      applyDomTheme(v.theme)
      applyDomLanguage(v.language)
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
  }

  function registerSubscriptions(api: typeof window.gbfShell): void {
    // Subscribe before fetching initial snapshots so events emitted during
    // startup (such as tarouHost.init finishing) are never missed or overwritten.
    unsubs.push(
      api.onManagedProxyStateChanged((nextManaged) => {
        pushTracker.markPush('managedProxyState')
        managedProxyState.value = nextManaged
        void refreshEngineState()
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
      api.onAppSettingsChanged((nextSettings) => {
        pushTracker.markPush('appSettings')
        appSettings.value = nextSettings
        applyDomThemeWithTransition(nextSettings.theme)
        applyDomLanguage(nextSettings.language)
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
      }),
      api.onFloatingBallStateChanged((nextFloatingBall) => {
        pushTracker.markPush('floatingBallState')
        floatingBallState.value = nextFloatingBall
      }),
      api.onDownloadsChanged((nextDownloads) => {
        pushTracker.markPush('downloads')
        downloads.value = nextDownloads
      }),
      api.onOpenBookmarkManager((editIndex) => {
        if (typeof editIndex === 'number' && Number.isInteger(editIndex)) {
          pendingBookmarkEditIndex.value = editIndex
        }
      }),
      api.onFocusExperimentalSection((section) => {
        if (
          section === 'userscripts' ||
          section === 'extensions' ||
          section === 'immersive' ||
          section === 'companion' ||
          section === 'quickSites'
        ) {
          pendingExperimentalSection.value = section
        }
      }),
      api.onTarouNotification((note) => {
        tarouToast.value = note
        if (toastTimer !== null) clearTimeout(toastTimer)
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

    const api = window.gbfShell
    await runOrderedShellStartup({
      registerSubscriptions: () => registerSubscriptions(api),
      fetchInitialSnapshots: async () => {
        const [meta] = await Promise.all([api.getAppMeta(), refreshAllSnapshots()])
        if (initialized) {
          appMeta.value = meta
        }
      },
      isStillInitialized: () => initialized,
      onSnapshotsReady: () => refreshEngineState(),
      onReady: () => {
        pollTimer = window.setInterval(() => {
          if (engineInfo.value.mode === 'unavailable') return
          if (Date.now() - lastSseStatusAt < 5000) return
          if (!isAcceleratorViewActive()) return
          void refreshStatusOnly()
        }, 3000)
      },
    })
  }

  function dispose(): void {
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

  async function refreshEngineState(): Promise<void> {
    const api = window.gbfShell
    const startEpochs = pushTracker.capture()
    const [nextInfo, nextManaged] = await Promise.all([
      api.getEngineInfo(),
      api.getManagedProxyState(),
    ])
    engineInfo.value = nextInfo
    pushTracker.applyIfUnchanged('managedProxyState', startEpochs, nextManaged, (v) => {
      managedProxyState.value = v
    })
    if (engineInfo.value.mode === 'unavailable') return

    const [statusResp, cfgResp, logsResp, taskResp] = await Promise.all([
      api.controlRequest<GoRuntimeStatus>({ method: 'GET', path: '/api/status' }),
      api.controlRequest<{ ok?: boolean; config?: GoConfig }>({ method: 'GET', path: '/api/config' }),
      api.controlRequest<{ ok?: boolean; logs?: LogEntry[] }>({ method: 'GET', path: '/api/logs' }),
      api.controlRequest<GoCacheTaskStatus>({ method: 'GET', path: '/api/cache/task-status' }),
    ])
    if (statusResp.ok && statusResp.data) {
      runtimeStatus.value = statusResp.data
    }
    if (cfgResp.ok && cfgResp.data?.config) {
      goConfig.value = cfgResp.data.config
    }
    if (logsResp.ok && Array.isArray(logsResp.data?.logs)) {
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

  async function setTarouManageOpen(open: boolean): Promise<void> {
    layout.value = await window.gbfShell.setTarouManageOpen(open)
  }

  async function toggleTarouManage(): Promise<void> {
    await setTarouManageOpen(!layout.value.tarouManageOpen)
  }

  async function setSkipRaidAnimCss(enabled: boolean): Promise<void> {
    layout.value = await window.gbfShell.setSkipRaidAnimCss(Boolean(enabled))
  }

  async function setGreeTouchEmulation(enabled: boolean): Promise<void> {
    layout.value = await window.gbfShell.setGreeTouchEmulation(Boolean(enabled))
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

  async function selectTarouDir(): Promise<void> {
    const res = await window.gbfShell.selectTarouDir()
    tarouStatus.value = res.status
  }

  async function setTarouEnabled(enabled: boolean): Promise<void> {
    tarouStatus.value = await window.gbfShell.setTarouEnabled(enabled)
  }

  async function setTarouSoundEnabled(enabled: boolean): Promise<void> {
    tarouStatus.value = await window.gbfShell.setTarouSoundEnabled(Boolean(enabled))
  }

  async function toggleTarouSound(): Promise<void> {
    await setTarouSoundEnabled(!tarouStatus.value.soundEnabled)
  }

  async function reloadTarou(): Promise<void> {
    tarouStatus.value = await window.gbfShell.reloadTarou()
  }

  async function openTarouView(target: TarouViewTarget): Promise<void> {
    await window.gbfShell.openTarouView(target)
  }

  async function completeOnboarding(completed = true): Promise<AppSettings> {
    const next = await window.gbfShell.completeOnboarding(Boolean(completed))
    appSettings.value = next
    applyDomTheme(next.theme)
    applyDomLanguage(next.language)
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
      name: item.name,
      url: item.url,
      background: item.background,
      ...(item.color ? { color: item.color } : {}),
      index: item.index,
      parent: item.parent,
      keymap: item.keymap,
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
          ...(input.color !== undefined ? { color: String(input.color) } : {}),
          ...(input.opacity !== undefined ? { opacity: Number(input.opacity) } : {}),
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
      ...(patch.color !== undefined ? { color: String(patch.color) } : {}),
      ...(patch.opacity !== undefined ? { opacity: Number(patch.opacity) } : {}),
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
    pendingBookmarkEditIndex,
    pendingExperimentalSection,
    floatingBallState,
    userscriptStatus,
    customExtensionsStatus,
    isDraggingSplitter,
    statusMessage,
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
    reloadTarou,
    openTarouView,
    completeOnboarding,
    setGameEntry,
    setTheme,
    toggleTheme,
    setLanguage,
    setKeepRunningInBackground,
    setOverlayPersistentWhenUnfocused,
    setRaidIdAutoPasteEnabled,
    setExtensionInGameToastEnabled,
    setExtensionDesktopNotificationEnabled,
    setTrackpadSwipeEnabled,
    setTrackpadSwipeBackDirection,
    refreshTrackpadSwipeSystemStatus,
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
    setToolPanelAttachment,
    setImmersiveToolbarTrigger,
    setImmersiveHoverDelayMs,
    setImmersiveHoverArea,
    setImmersiveDragAreaHeightPx,
    setImmersiveHandleOpacity,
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
