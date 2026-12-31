import { computed, ref, shallowRef } from 'vue'
import {
  APP_FEEDBACK_EMAIL,
  APP_FULL_NAME,
  APP_NGA_THREAD_URL,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
  DEFAULT_APP_SETTINGS,
  DEFAULT_BOSS_KEY_CONFIG,
  DEFAULT_DOCK_STATE,
  DEFAULT_GAME_ENTRY,
  DEFAULT_GAME_ZOOM_FACTOR,
  DEFAULT_GREE_FOCUS_EMULATION,
  DEFAULT_GREE_TOUCH_EMULATION_MODE,
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_TOP_CHROME_ORDER,
  getGameEntryUrl,
  type AppMeta,
  type AppSettings,
  type CacheDirMigrationPreview,
  type CacheDirMigrationProgress,
  type DockState,
  type DownloadItemInfo,
  type EngineInfo,
  type ExperimentalSectionId,
  type LayoutState,
  type LogEntry,
  type ManagedProxyState,
  type ProfileInfo,
  type QuickSiteFaviconMap,
  type TarouHostStatus,
  type UpdateStatusState,
} from '@shared/types'
import {
  DEFAULT_GESTURE_BINDINGS,
  DEFAULT_GESTURE_CONFIG,
  type GestureConfig,
} from '@shared/gestures'
import { DEFAULT_BOOKMARK_CONFIG, DEFAULT_BOOKMARK_LIST, type BookmarkState } from '@shared/bookmarks'
import { createDefaultFloatingBallState, type FloatingBallState } from '@shared/floatingBall'
import type { CustomExtensionsHostStatus } from '@shared/customExtensions'
import type { UserscriptHostStatus } from '@shared/userscripts'
import { resolveInitialPlatform } from '@shared/platform'
import { getStoredLanguage } from '../../utils/language'
import { getStoredPanelFontScale } from '../../utils/panelFontScale'
import { getStoredTheme } from '../../utils/theme'
import type {
  CacheFeedback,
  GoCacheTaskStatus,
  GoConfig,
  GoRuntimeStatus,
  ShellLogEntry,
} from './types'

export function createShellStoreState() {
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
    greeTouchEmulation: DEFAULT_GREE_TOUCH_EMULATION_MODE,
    greeFocusEmulation: DEFAULT_GREE_FOCUS_EMULATION,
    gameZoomFactor: DEFAULT_GAME_ZOOM_FACTOR,
    alwaysOnTop: false,
    isFullScreen: false,
    isMaximized: false,
    topChromeTier: 0,
    topChromeOrder: DEFAULT_TOP_CHROME_ORDER,
    gameEntry: DEFAULT_GAME_ENTRY,
    profileId: DEFAULT_PROFILE_ID,
    profileName: DEFAULT_PROFILE_NAME,
    profileColor: DEFAULT_PROFILE_COLOR,
    gameLoadError: null,
  })

  const tarouStatus = ref<TarouHostStatus>({
    enabled: true,
    soundEnabled: false,
    autoScaleEnabled: false,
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
    version: '',
    repoSlug: APP_REPO_SLUG,
    repoUrl: APP_REPO_URL,
    feedbackEmail: APP_FEEDBACK_EMAIL,
    qqGroupNumber: APP_QQ_GROUP_NUMBER,
    ngaThreadUrl: APP_NGA_THREAD_URL,
    platform: initialPlatform,
  })

  const appSettings = ref<AppSettings>({
    ...DEFAULT_APP_SETTINGS,
    theme: getStoredTheme(),
    language: getStoredLanguage(),
    panelFontScale: getStoredPanelFontScale(),
    bossKey: { ...DEFAULT_BOSS_KEY_CONFIG },
    // Mirrors the main process platform default, so the macOS settings card does not
    // flash an "off" toggle in the window before the real settings arrive over IPC.
    trackpadSwipeEnabled: initialPlatform === 'darwin',
  })
  const appSettingsLoaded = ref(false)
  const trackpadSwipeSystemEnabled = ref<boolean | null>(null)

  const updateState = ref<UpdateStatusState>({
    phase: 'idle',
    currentVersion: '',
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
  const bookmarkStateLoading = ref(false)
  const pendingBookmarkEditIndex = ref<number | null>(null)
  const pendingBookmarkTopBarFocus = ref(false)
  const pendingExperimentalSection = ref<ExperimentalSectionId | null>(null)
  const pendingSettingsSearchFocus = ref(false)
  const pendingHealthCheckRun = ref(false)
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
  const repinning = ref(false)
  const repinError = ref<string | null>(null)
  const dismissedCompatProxyUrl = ref<string | null>(null)
  const cacheFeedback = ref<CacheFeedback | null>(null)
  const pendingCacheMigration = ref<CacheDirMigrationPreview | null>(null)
  const cacheMigrationProgress = ref<CacheDirMigrationProgress | null>(null)
  const downloads = ref<DownloadItemInfo[]>([])
  const quickSiteFavicons = ref<QuickSiteFaviconMap>({})
  const tarouToast = ref<{ title: string; message: string } | null>(null)

  const hitRatePercent = computed(() => {
    const req = runtimeStatus.value?.requests
    if (!req) return '0.0'
    const hits = req.total_hits ?? 0
    const misses = req.cache_misses ?? 0
    const total = hits + misses
    if (total <= 0) return '0.0'
    return ((hits / total) * 100).toFixed(1)
  })

  const shellRole = ref<'main' | 'panel'>('panel')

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
    pendingBookmarkEditIndex,
    pendingBookmarkTopBarFocus,
    pendingExperimentalSection,
    pendingSettingsSearchFocus,
    pendingHealthCheckRun,
    floatingBallState,
    userscriptStatus,
    customExtensionsStatus,
    isDraggingSplitter,
    statusMessage,
    repinning,
    repinError,
    dismissedCompatProxyUrl,
    cacheFeedback,
    pendingCacheMigration,
    cacheMigrationProgress,
    downloads,
    quickSiteFavicons,
    tarouToast,
    hitRatePercent,
    shellRole,
  }
}

export interface ShellLogBuffer {
  maxLogs: number
  normalizeLogEntry(entry: unknown): LogEntry
  stampLogEntries(entries: readonly unknown[]): ShellLogEntry[]
}

/** Log ids are scoped to one buffer so separate store instances never collide. */
export function createShellLogBuffer(maxLogs = 150): ShellLogBuffer {
  let nextLogSeq = 0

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

  return { maxLogs, normalizeLogEntry, stampLogEntries }
}

/**
 * Patches a reactive plain object in place, writing only keys whose values actually changed
 * and deleting keys absent from `next`.
 *
 * Preserving object identity prevents an IPC snapshot with a single mutated field (such as
 * `layout.currentUrl` on GBF page transitions) from waking components and computeds that only
 * read unrelated sibling properties.
 */
export function patchReactiveRecord<T extends object>(
  target: T,
  next: T,
  comparators?: Partial<{ [K in keyof T]: (prev: T[K], next: T[K]) => boolean }>,
): void {
  const targetRec = target as Record<string, unknown>
  const nextRec = next as Record<string, unknown>
  const compRec = comparators as
    | Record<string, ((prev: unknown, next: unknown) => boolean) | undefined>
    | undefined
  for (const key of Object.keys(nextRec)) {
    const prevVal = targetRec[key]
    const nextVal = nextRec[key]
    const eq = compRec?.[key]
    const unchanged = eq
      ? prevVal !== undefined && nextVal !== undefined && eq(prevVal, nextVal)
      : Object.is(prevVal, nextVal)
    if (!unchanged) {
      targetRec[key] = nextVal
    }
  }
  for (const key of Object.keys(targetRec)) {
    if (!(key in nextRec)) {
      delete targetRec[key]
    }
  }
}
