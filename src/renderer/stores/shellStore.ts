import { watch } from 'vue'
import { defineStore } from 'pinia'
import { createPushEpochTracker, runOrderedShellStartup } from '../lib/shellSnapshotSync'
import { createBookmarksActions } from './shell/bookmarksActions'
import { createEngineActions } from './shell/engineActions'
import { createExtensionsActions } from './shell/extensionsActions'
import { createFloatingBallActions } from './shell/floatingBallActions'
import { createLayoutSettingsActions } from './shell/layoutSettingsActions'
import { createProfileActions } from './shell/profileActions'
import { createShellSnapshotSync } from './shell/snapshotSync'
import { createShellLogBuffer, createShellStoreState } from './shell/state'
import { createTarouActions } from './shell/tarouActions'

export { formatByteSize } from './shell/types'
export type * from './shell/types'

export const useShellStore = defineStore('shell', () => {
  const shellState = createShellStoreState()
  const logBuffer = createShellLogBuffer(150)
  let initialized = false
  let initGeneration = 0
  let pollTimer: number | null = null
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

  let clearPendingSseLogsImpl = (): void => {}
  let flushPendingSseImpl = (): void => {}
  let refreshAllSnapshotsImpl = async (): Promise<void> => {}

  const engineActions = createEngineActions({
    engineInfo: shellState.engineInfo,
    runtimeStatus: shellState.runtimeStatus,
    cacheTaskStatus: shellState.cacheTaskStatus,
    goConfig: shellState.goConfig,
    managedProxyState: shellState.managedProxyState,
    logs: shellState.logs,
    appSettings: shellState.appSettings,
    statusMessage: shellState.statusMessage,
    repinning: shellState.repinning,
    repinError: shellState.repinError,
    cacheFeedback: shellState.cacheFeedback,
    pendingCacheMigration: shellState.pendingCacheMigration,
    cacheMigrationProgress: shellState.cacheMigrationProgress,
    maxLogs: logBuffer.maxLogs,
    stampLogEntries: logBuffer.stampLogEntries,
    clearPendingSseLogs: () => clearPendingSseLogsImpl(),
    capturePushEpochs: pushTracker.capture,
    applyIfUnchanged: pushTracker.applyIfUnchanged,
  })

  const { getPendingPanelFontScale, resetPendingPanelFontScale, ...layoutSettingsActions } =
    createLayoutSettingsActions({
      layout: shellState.layout,
      appSettings: shellState.appSettings,
      appSettingsLoaded: shellState.appSettingsLoaded,
      trackpadSwipeSystemEnabled: shellState.trackpadSwipeSystemEnabled,
      updateState: shellState.updateState,
      dockState: shellState.dockState,
      gestureConfig: shellState.gestureConfig,
      quickSiteFavicons: shellState.quickSiteFavicons,
      pendingExperimentalSection: shellState.pendingExperimentalSection,
      pendingSettingsSearchFocus: shellState.pendingSettingsSearchFocus,
      pendingHealthCheckRun: shellState.pendingHealthCheckRun,
      statusMessage: shellState.statusMessage,
      flushPendingSse: () => flushPendingSseImpl(),
      refreshAllSnapshots: () => refreshAllSnapshotsImpl(),
      refreshEngineState: engineActions.refreshEngineState,
    })

  const snapshotSync = createShellSnapshotSync({
    state: shellState,
    maxLogs: logBuffer.maxLogs,
    stampLogEntries: logBuffer.stampLogEntries,
    pushTracker,
    getPendingPanelFontScale,
    refreshEngineState: engineActions.refreshEngineState,
  })

  clearPendingSseLogsImpl = snapshotSync.clearPendingSseLogs
  flushPendingSseImpl = snapshotSync.flushPendingSse
  refreshAllSnapshotsImpl = snapshotSync.refreshAllSnapshots

  const profileActions = createProfileActions({
    profiles: shellState.profiles,
    dockState: shellState.dockState,
  })
  const tarouActions = createTarouActions({
    tarouStatus: shellState.tarouStatus,
    layout: shellState.layout,
  })
  const floatingBallActions = createFloatingBallActions({
    floatingBallState: shellState.floatingBallState,
  })
  const extensionsActions = createExtensionsActions({
    userscriptStatus: shellState.userscriptStatus,
    customExtensionsStatus: shellState.customExtensionsStatus,
  })
  const bookmarksActions = createBookmarksActions({
    bookmarkState: shellState.bookmarkState,
    pendingBookmarkEditIndex: shellState.pendingBookmarkEditIndex,
    pendingBookmarkTopBarFocus: shellState.pendingBookmarkTopBarFocus,
    setActiveTab: layoutSettingsActions.setActiveTab,
  })

  // Main only forwards engine log frames while the accelerator pane can show them,
  // so pull the recent backlog from the control API whenever the pane reopens.
  watch(
    snapshotSync.isAcceleratorViewActive,
    (active) => {
      window.gbfShell?.setEngineLogStreamActive(active)
      if (active && initialized) {
        void engineActions.refreshEngineState()
      }
    },
    { immediate: true },
  )

  async function init(options?: { role?: 'main' | 'panel' }): Promise<void> {
    if (options?.role) {
      shellState.shellRole.value = options.role
    }
    if (initialized) return
    initialized = true
    const myGen = ++initGeneration
    const isCurrentInit = (): boolean => initialized && initGeneration === myGen

    const api = window.gbfShell
    try {
      await runOrderedShellStartup({
        registerSubscriptions: () => snapshotSync.registerSubscriptions(api, unsubs),
        fetchInitialSnapshots: async () => {
          const [meta] = await Promise.all([api.getAppMeta(), snapshotSync.refreshAllSnapshots()])
          if (isCurrentInit()) {
            shellState.appMeta.value = meta
          }
        },
        isStillInitialized: isCurrentInit,
        onSnapshotsReady: () =>
          engineActions.refreshEngineState({ includeLogs: snapshotSync.isAcceleratorViewActive() }),
        onReady: () => {
          if (!isCurrentInit()) return
          if (pollTimer !== null) {
            clearInterval(pollTimer)
            pollTimer = null
          }
          pollTimer = window.setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return
            if (shellState.engineInfo.value.mode === 'unavailable') return
            if (Date.now() - snapshotSync.getLastSseStatusAt() < 5000) return
            if (!snapshotSync.isAcceleratorViewActive()) return
            void engineActions.refreshStatusOnly()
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
    engineActions.resetTaskTracking()
    initGeneration += 1
    window.gbfShell?.setEngineLogStreamActive(false)
    for (const u of unsubs) u()
    unsubs.length = 0
    if (pollTimer !== null) {
      clearInterval(pollTimer)
      pollTimer = null
    }
    snapshotSync.resetSyncState()
    resetPendingPanelFontScale()
    initialized = false
  }

  const {
    resetTaskTracking: _resetTaskTracking,
    refreshStatusOnly: _refreshStatusOnly,
    ...exposedEngineActions
  } = engineActions
  const { shellRole: _shellRole, ...exposedState } = shellState

  return {
    ...exposedState,
    init,
    dispose,
    ...exposedEngineActions,
    ...profileActions,
    ...tarouActions,
    ...bookmarksActions,
    ...floatingBallActions,
    ...extensionsActions,
    ...layoutSettingsActions,
  }
})
