import { areTopToolbarConfigsEqual } from '@shared/toolbar'
import { isExperimentalSectionId, type AppSettings, type LogEntry } from '@shared/types'
import type { createPushEpochTracker } from '../../lib/shellSnapshotSync'
import { applyDomLanguage } from '../../utils/language'
import { persistStoredPanelFontScale } from '../../utils/panelFontScale'
import { applyDomTheme, applyDomThemeWithTransition } from '../../utils/theme'
import { patchReactiveRecord, type createShellStoreState } from './state'
import type { GoRuntimeStatus, ShellLogEntry } from './types'

const APP_SETTINGS_PATCH_COMPARATORS: Partial<{
  [K in keyof AppSettings]: (prev: AppSettings[K], next: AppSettings[K]) => boolean
}> = {
  topToolbar: areTopToolbarConfigsEqual,
}

type ShellPushKey =
  | 'engineInfo'
  | 'managedProxyState'
  | 'layout'
  | 'tarouStatus'
  | 'userscriptStatus'
  | 'customExtensionsStatus'
  | 'appSettings'
  | 'updateState'
  | 'profiles'
  | 'dockState'
  | 'gestureConfig'
  | 'bookmarkState'
  | 'floatingBallState'
  | 'downloads'

export interface ShellSnapshotSyncContext {
  state: ReturnType<typeof createShellStoreState>
  maxLogs: number
  stampLogEntries: (entries: LogEntry[]) => ShellLogEntry[]
  pushTracker: ReturnType<typeof createPushEpochTracker<ShellPushKey>>
  getPendingPanelFontScale: () => number | null
  refreshEngineState: (options?: { includeLogs?: boolean }) => Promise<void>
}

/**
 * Coordinates snapshot bootstrapping, push subscriptions, and accelerator SSE buffering.
 */
export function createShellSnapshotSync(ctx: ShellSnapshotSyncContext) {
  const {
    state,
    maxLogs,
    stampLogEntries,
    pushTracker,
    getPendingPanelFontScale,
    refreshEngineState,
  } = ctx

  let bookmarkStateLoaded = false
  let toastTimer: number | null = null
  let lastSseStatusAt = 0
  let pendingSseStatus: GoRuntimeStatus | null = null
  let pendingSseLogs: LogEntry[] = []

  function isAcceleratorViewActive(): boolean {
    if (!state.appSettingsLoaded.value) {
      return false
    }
    if (state.shellRole.value === 'main') {
      if (!state.appSettings.value.onboardingCompleted) {
        return true
      }
      // macOS renders the inline tool panel inside the main shell; Windows hosts it in a
      // separate `inlineToolPanelView` that subscribes on its own.
      return (
        state.appMeta.value.platform === 'darwin' &&
        state.appSettings.value.toolPanelAttachment === 'inline' &&
        !state.layout.value.rightCollapsed &&
        state.layout.value.activeTab === 'accelerator'
      )
    }
    return (
      !state.appSettings.value.onboardingCompleted ||
      (!state.layout.value.rightCollapsed && state.layout.value.activeTab === 'accelerator')
    )
  }

  function flushPendingSseStatus(): void {
    if (pendingSseStatus && isAcceleratorViewActive()) {
      state.runtimeStatus.value = pendingSseStatus
      pendingSseStatus = null
    }
  }

  function flushPendingSseLogs(): void {
    if (pendingSseLogs.length === 0 || !isAcceleratorViewActive()) return
    const queued = pendingSseLogs
    pendingSseLogs = []
    if (queued.length >= maxLogs) {
      state.logs.value = stampLogEntries(queued.slice(-maxLogs))
      return
    }
    const merged = state.logs.value.concat(stampLogEntries(queued))
    state.logs.value = merged.length > maxLogs ? merged.slice(-maxLogs) : merged
  }

  function flushPendingSse(): void {
    flushPendingSseStatus()
    flushPendingSseLogs()
  }

  function clearPendingSseLogs(): void {
    pendingSseLogs = []
  }

  function getLastSseStatusAt(): number {
    return lastSseStatusAt
  }

  function resetSyncState(): void {
    if (toastTimer !== null) {
      clearTimeout(toastTimer)
      toastTimer = null
    }
    lastSseStatusAt = 0
    pendingSseStatus = null
    pendingSseLogs = []
    bookmarkStateLoaded = false
    state.bookmarkStateLoading.value = false
    state.pendingCacheMigration.value = null
    state.cacheMigrationProgress.value = null
  }

  async function refreshAllSnapshots(): Promise<void> {
    const api = window.gbfShell
    const startEpochs = pushTracker.capture()
    const shouldMarkBookmarkLoading = !bookmarkStateLoaded
    if (shouldMarkBookmarkLoading) {
      state.bookmarkStateLoading.value = true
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
        state.engineInfo.value = v
      })
      pushTracker.applyIfUnchanged('managedProxyState', startEpochs, nextManagedProxy, (v) => {
        state.managedProxyState.value = v
      })
      pushTracker.applyIfUnchanged('layout', startEpochs, layoutState, (v) => {
        patchReactiveRecord(state.layout.value, v)
      })
      pushTracker.applyIfUnchanged('tarouStatus', startEpochs, tarouState, (v) => {
        state.tarouStatus.value = v
      })
      pushTracker.applyIfUnchanged('gestureConfig', startEpochs, nextGestureConfig, (v) => {
        state.gestureConfig.value = v
      })
      pushTracker.applyIfUnchanged('bookmarkState', startEpochs, nextBookmarkState, (v) => {
        state.bookmarkState.value = v
      })
      bookmarkStateLoaded = true
      pushTracker.applyIfUnchanged('appSettings', startEpochs, nextAppSettings, (v) => {
        const pendingScale = getPendingPanelFontScale()
        const effective = pendingScale !== null ? { ...v, panelFontScale: pendingScale } : v
        patchReactiveRecord(state.appSettings.value, effective, APP_SETTINGS_PATCH_COMPARATORS)
        applyDomTheme(effective.theme)
        applyDomLanguage(effective.language)
        persistStoredPanelFontScale(effective.panelFontScale)
        state.appSettingsLoaded.value = true
      })
      pushTracker.applyIfUnchanged('profiles', startEpochs, nextProfiles, (v) => {
        state.profiles.value = v
      })
      pushTracker.applyIfUnchanged('dockState', startEpochs, nextDockState, (v) => {
        state.dockState.value = v
      })
      pushTracker.applyIfUnchanged('floatingBallState', startEpochs, nextFloatingBallState, (v) => {
        state.floatingBallState.value = v
      })
      pushTracker.applyIfUnchanged('updateState', startEpochs, nextUpdateState, (v) => {
        state.updateState.value = v
      })
      pushTracker.applyIfUnchanged('userscriptStatus', startEpochs, nextUserscriptStatus, (v) => {
        state.userscriptStatus.value = v
      })
      pushTracker.applyIfUnchanged(
        'customExtensionsStatus',
        startEpochs,
        nextCustomExtensionsStatus,
        (v) => {
          state.customExtensionsStatus.value = v
        },
      )
      pushTracker.applyIfUnchanged('downloads', startEpochs, nextDownloads, (v) => {
        state.downloads.value = v
      })
    } finally {
      if (shouldMarkBookmarkLoading) {
        state.bookmarkStateLoading.value = false
      }
    }
  }

  function registerSubscriptions(
    api: typeof window.gbfShell,
    unsubs: Array<() => void>,
  ): void {
    // Subscribe before fetching initial snapshots so startup events are never lost.
    unsubs.push(
      api.onEngineInfoChanged((nextInfo) => {
        pushTracker.markPush('engineInfo')
        state.engineInfo.value = nextInfo
        if (nextInfo.caFingerprint256 || nextInfo.mode === 'unavailable') {
          state.repinError.value = null
        }
      }),
      api.onManagedProxyStateChanged((nextManaged) => {
        pushTracker.markPush('managedProxyState')
        state.managedProxyState.value = nextManaged
        void refreshEngineState({ includeLogs: isAcceleratorViewActive() })
      }),
      api.onSseStatus((payload) => {
        lastSseStatusAt = Date.now()
        const nextStatus = payload as GoRuntimeStatus
        if (isAcceleratorViewActive()) {
          pendingSseStatus = null
          state.runtimeStatus.value = nextStatus
        } else {
          pendingSseStatus = nextStatus
        }
      }),
      api.onSseLogs((entries) => {
        if (!Array.isArray(entries) || entries.length === 0) return
        if (isAcceleratorViewActive() && pendingSseLogs.length === 0) {
          const merged = state.logs.value.concat(stampLogEntries(entries))
          state.logs.value = merged.length > maxLogs ? merged.slice(-maxLogs) : merged
          return
        }
        pendingSseLogs.push(...entries)
        if (pendingSseLogs.length > maxLogs) {
          pendingSseLogs.splice(0, pendingSseLogs.length - maxLogs)
        }
        flushPendingSseLogs()
      }),
      api.onCacheMigrationProgress?.((progress) => {
        state.cacheMigrationProgress.value = progress.active ? progress : null
      }) ?? (() => {}),
      api.onGameStateChanged((nextLayout) => {
        pushTracker.markPush('layout')
        patchReactiveRecord(state.layout.value, nextLayout)
        flushPendingSse()
      }),
      api.onTarouStatusChanged((nextTarou) => {
        pushTracker.markPush('tarouStatus')
        state.tarouStatus.value = nextTarou
      }),
      api.onUserscriptStatusChanged((nextUserscripts) => {
        pushTracker.markPush('userscriptStatus')
        state.userscriptStatus.value = nextUserscripts
      }),
      api.onCustomExtensionsStatusChanged?.((nextCustom) => {
        pushTracker.markPush('customExtensionsStatus')
        state.customExtensionsStatus.value = nextCustom
      }) ?? (() => {}),
      api.onQuickSiteFaviconsChanged?.((nextFavicons) => {
        if (nextFavicons && typeof nextFavicons === 'object') {
          state.quickSiteFavicons.value = nextFavicons
        }
      }) ?? (() => {}),
      api.onAppSettingsChanged((nextSettings) => {
        pushTracker.markPush('appSettings')
        const pendingScale = getPendingPanelFontScale()
        const effectiveSettings =
          pendingScale !== null ? { ...nextSettings, panelFontScale: pendingScale } : nextSettings
        const wasLoaded = state.appSettingsLoaded.value
        const prev = state.appSettings.value
        const themeChanged = !wasLoaded || prev.theme !== effectiveSettings.theme
        const languageChanged = !wasLoaded || prev.language !== effectiveSettings.language
        const fontScaleChanged = !wasLoaded || prev.panelFontScale !== effectiveSettings.panelFontScale
        patchReactiveRecord(
          state.appSettings.value,
          effectiveSettings,
          APP_SETTINGS_PATCH_COMPARATORS,
        )
        if (themeChanged) {
          applyDomThemeWithTransition(effectiveSettings.theme)
        }
        if (languageChanged) {
          applyDomLanguage(effectiveSettings.language)
        }
        if (fontScaleChanged) {
          persistStoredPanelFontScale(effectiveSettings.panelFontScale)
        }
        state.appSettingsLoaded.value = true
        flushPendingSse()
      }),
      api.onUpdateStateChanged((nextUpdate) => {
        pushTracker.markPush('updateState')
        state.updateState.value = nextUpdate
      }),
      api.onProfileListChanged((nextList) => {
        pushTracker.markPush('profiles')
        state.profiles.value = nextList
      }),
      api.onDockStateChanged((nextDock) => {
        pushTracker.markPush('dockState')
        state.dockState.value = nextDock
      }),
      api.onGestureConfigChanged((nextGesture) => {
        pushTracker.markPush('gestureConfig')
        state.gestureConfig.value = nextGesture
      }),
      api.onBookmarkStateChanged((nextBookmark) => {
        pushTracker.markPush('bookmarkState')
        state.bookmarkState.value = nextBookmark
        bookmarkStateLoaded = true
        state.bookmarkStateLoading.value = false
      }),
      api.onFloatingBallStateChanged((nextFloatingBall) => {
        pushTracker.markPush('floatingBallState')
        state.floatingBallState.value = nextFloatingBall
      }),
      api.onDownloadsChanged((nextDownloads) => {
        pushTracker.markPush('downloads')
        state.downloads.value = nextDownloads
      }),
      api.onOpenBookmarkManager((target) => {
        if (target === 'top-bar') {
          state.pendingBookmarkTopBarFocus.value = true
        } else if (typeof target === 'number' && Number.isInteger(target)) {
          state.pendingBookmarkEditIndex.value = target
        }
      }),
      api.onFocusExperimentalSection((section) => {
        if (isExperimentalSectionId(section)) {
          state.pendingExperimentalSection.value = section
        }
      }),
      api.onTarouNotification((note) => {
        if (toastTimer !== null) {
          clearTimeout(toastTimer)
          toastTimer = null
        }
        state.tarouToast.value = note
        if (!note) return
        toastTimer = window.setTimeout(() => {
          state.tarouToast.value = null
          toastTimer = null
        }, 3500)
      }),
    )
  }

  return {
    isAcceleratorViewActive,
    flushPendingSse,
    clearPendingSseLogs,
    getLastSseStatusAt,
    resetSyncState,
    refreshAllSnapshots,
    registerSubscriptions,
  }
}
