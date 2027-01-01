import { toRaw, type Ref } from 'vue'
import type {
  AppSettingsGroupName,
  AppSettingsGroupPatchMap,
  BossKeySettingsPatch,
  GeneralSettingsPatch,
  ImmersiveSettingsPatch,
  InputSettingsPatch,
  NavigationSettingsPatch,
  NotificationSettingsPatch,
  TopBarSettingsPatch,
  WindowSettingsPatch,
} from '@shared/appSettingsSchema'
import type {
  FeedbackContactKind,
  FeedbackCopyResult,
  FeedbackExportDiagnosticsResult,
  FeedbackOpenResult,
  FeedbackOpenTarget,
} from '@shared/feedback'
import type { GestureConfig } from '@shared/gestures'
import type {
  ClearAllDataInput,
  ClearAllDataResult,
  DataFileActionResult,
  ExportConfigInput,
  ImportConfigInput,
  ResetBrowserSettingsResult,
} from '@shared/dataManagement'
import type {
  ActiveRightTab,
  AppLanguage,
  AppSettings,
  AppTheme,
  DockState,
  ExperimentalSectionId,
  GreeTouchEmulationMode,
  LayoutState,
  OpenCompanionInput,
  QuickSiteFaviconMap,
  SetProfileDockModeInput,
  ToolbarMoreMenuOptions,
  UpdateStatusState,
  WindowDockSide,
} from '@shared/types'
import { clampGameZoomFactor, normalizeGreeTouchEmulationMode } from '@shared/types'
import { applyDomLanguage } from '../../utils/language'
import { persistStoredPanelFontScale } from '../../utils/panelFontScale'
import {
  applyDomTheme,
  applyDomThemeWithTransition,
  type ThemeTransitionOrigin,
} from '../../utils/theme'

export interface LayoutSettingsActionsContext {
  layout: Ref<LayoutState>
  appSettings: Ref<AppSettings>
  appSettingsLoaded: Ref<boolean>
  trackpadSwipeSystemEnabled: Ref<boolean | null>
  updateState: Ref<UpdateStatusState>
  dockState: Ref<DockState>
  gestureConfig: Ref<GestureConfig>
  quickSiteFavicons: Ref<QuickSiteFaviconMap>
  pendingExperimentalSection: Ref<ExperimentalSectionId | null>
  pendingSettingsSearchFocus: Ref<boolean>
  pendingHealthCheckRun: Ref<boolean>
  statusMessage: Ref<string | null>
  flushPendingSse: () => void
  refreshAllSnapshots: () => Promise<void>
  refreshEngineState: (options?: { includeLogs?: boolean }) => Promise<void>
}

/**
 * Window/layout controls, app settings, chrome popups, gestures, updates, and data backup actions.
 */
export function createLayoutSettingsActions(ctx: LayoutSettingsActionsContext) {
  const {
    layout,
    appSettings,
    appSettingsLoaded,
    trackpadSwipeSystemEnabled,
    updateState,
    dockState,
    gestureConfig,
    quickSiteFavicons,
    pendingExperimentalSection,
    pendingSettingsSearchFocus,
    pendingHealthCheckRun,
    statusMessage,
    flushPendingSse,
    refreshAllSnapshots,
    refreshEngineState,
  } = ctx

  let panelFontScaleRequestSeq = 0
  let pendingPanelFontScale: number | null = null

  function getPendingPanelFontScale(): number | null {
    return pendingPanelFontScale
  }

  function resetPendingPanelFontScale(): void {
    panelFontScaleRequestSeq += 1
    pendingPanelFontScale = null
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

  async function closeToolPanel(): Promise<void> {
    layout.value = await window.gbfShell.closeToolPanel()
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

  function goBackGame(): void {
    window.gbfShell?.goBack?.()
  }

  function reloadGame(): void {
    window.gbfShell?.reload?.()
  }

  function hardReloadGame(): void {
    window.gbfShell?.hardReload?.()
  }

  async function popupToolbarReloadMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarReloadMenu?.(anchorX)
  }

  function navigateGame(url: string): void {
    window.gbfShell?.navigate?.(url)
  }

  function focusGameView(): void {
    window.gbfShell?.focusGameView?.()
  }

  function setAddressBarFocused(focused: boolean): void {
    window.gbfShell?.setAddressBarFocused?.(Boolean(focused))
  }

  function minimizeMainWindow(): void {
    window.gbfShell?.minimizeWindow?.()
  }

  function toggleMaximizeMainWindow(): void {
    window.gbfShell?.toggleMaximizeWindow?.()
  }

  function closeMainWindow(): void {
    window.gbfShell?.closeWindow?.()
  }

  function startWindowDrag(): void {
    window.gbfShell?.startWindowDrag?.()
  }

  function moveWindowDrag(): void {
    window.gbfShell?.moveWindowDrag?.()
  }

  function endWindowDrag(): void {
    window.gbfShell?.endWindowDrag?.()
  }

  function setTabOverflowAvailable(available: boolean): void {
    window.gbfShell?.setTabOverflowAvailable?.(Boolean(available))
  }

  async function openTabOverflowMenu(
    items: Array<{ id: ActiveRightTab; label: string }>,
    anchor: { left: number; top: number; right: number; bottom: number },
    theme: 'light' | 'dark',
  ): Promise<void> {
    await window.gbfShell?.openTabOverflowMenu?.(items, anchor, theme)
  }

  async function popupToolbarCompanionMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarCompanionMenu?.(anchorX)
  }

  async function popupToolbarProfileMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarProfileMenu?.(anchorX)
  }

  async function popupToolbarMoreMenu(
    anchorX?: number,
    options?: ToolbarMoreMenuOptions,
  ): Promise<void> {
    if (options && (options.overflowIds?.length || options.floatingBallsOverflowed)) {
      await window.gbfShell?.popupToolbarMoreMenu?.(anchorX, {
        ...(options.overflowIds?.length ? { overflowIds: [...options.overflowIds] } : {}),
        ...(options.floatingBallsOverflowed ? { floatingBallsOverflowed: true } : {}),
      })
      return
    }
    await window.gbfShell?.popupToolbarMoreMenu?.(anchorX)
  }

  async function popupToolbarWindowOpacityMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarWindowOpacityMenu?.(anchorX)
  }

  async function copyCurrentUrl(): Promise<string> {
    return (await window.gbfShell?.copyCurrentUrl?.()) ?? ''
  }

  async function popupToolbarUserscriptsMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarUserscriptsMenu?.(anchorX)
  }

  async function popupToolbarCustomExtensionsMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupToolbarCustomExtensionsMenu?.(anchorX)
  }

  async function popupDownloadsMenu(anchorX?: number): Promise<void> {
    await window.gbfShell?.popupDownloadsMenu?.(anchorX)
  }

  function subscribeWindowMaxButtonState(
    cb: (state: { hovered: boolean; active: boolean }) => void,
  ): (() => void) | null {
    return window.gbfShell?.onWindowMaxButtonState?.(cb) ?? null
  }

  function subscribeFocusAddressBar(cb: () => void): (() => void) | null {
    return window.gbfShell?.onFocusAddressBar?.(cb) ?? null
  }

  async function toggleMute(): Promise<void> {
    layout.value = await window.gbfShell.toggleMute()
  }

  async function toggleDevTools(): Promise<void> {
    layout.value = await window.gbfShell.toggleDevTools()
  }

  /**
   * Recursively unwraps Vue reactive proxies into structured-clone-safe plain values
   * before sending settings patches over Electron IPC.
   */
  function toPlainValue<T>(value: T): T {
    const raw = toRaw(value)
    if (raw === null || typeof raw !== 'object') {
      return raw
    }
    if (Array.isArray(raw)) {
      return raw.map((item) => toPlainValue(item)) as unknown as T
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = toPlainValue(v)
      }
    }
    return out as T
  }

  async function patchAppSettings<G extends AppSettingsGroupName>(
    group: G,
    patch: AppSettingsGroupPatchMap[G],
  ): Promise<AppSettings> {
    const next = await window.gbfShell.patchAppSettings(group, toPlainValue(patch))
    appSettings.value = next
    return next
  }

  function patchGeneralSettings(patch: GeneralSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('general', patch)
  }

  function patchNavigationSettings(patch: NavigationSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('navigation', patch)
  }

  function patchWindowSettings(patch: WindowSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('window', patch)
  }

  function patchInputSettings(patch: InputSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('input', patch)
  }

  function patchImmersiveSettings(patch: ImmersiveSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('immersive', patch)
  }

  function patchTopBarSettings(patch: TopBarSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('topBar', patch)
  }

  function patchNotificationSettings(patch: NotificationSettingsPatch): Promise<AppSettings> {
    return patchAppSettings('notifications', patch)
  }

  async function updateBossKey(patch: BossKeySettingsPatch): Promise<AppSettings> {
    const next = await window.gbfShell.updateBossKey(toPlainValue(patch))
    appSettings.value = next
    return next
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
    const next = await patchGeneralSettings({ theme })
    applyDomTheme(next.theme)
    return next
  }

  async function toggleTheme(origin?: ThemeTransitionOrigin | null): Promise<AppSettings> {
    return setTheme(appSettings.value.theme === 'dark' ? 'light' : 'dark', origin)
  }

  async function setLanguage(language: AppLanguage): Promise<AppSettings> {
    applyDomLanguage(language)
    appSettings.value = { ...appSettings.value, language }
    const next = await patchGeneralSettings({ language })
    applyDomLanguage(next.language)
    return next
  }

  async function setPanelFontScale(scale: number): Promise<AppSettings> {
    const seq = ++panelFontScaleRequestSeq
    const clamped = persistStoredPanelFontScale(scale)
    pendingPanelFontScale = clamped
    appSettings.value = { ...appSettings.value, panelFontScale: clamped }
    try {
      const next = await window.gbfShell.patchAppSettings('general', { panelFontScale: clamped })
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
   * Loads cached quick-site favicons on demand rather than during startup.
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

  async function restartApp(): Promise<void> {
    await window.gbfShell?.restartApp?.()
  }

  async function openFeedbackTarget(target: FeedbackOpenTarget): Promise<FeedbackOpenResult> {
    return window.gbfShell.openFeedbackTarget(target)
  }

  async function copyFeedbackEnvSummary(): Promise<FeedbackCopyResult> {
    return window.gbfShell.copyFeedbackEnvSummary()
  }

  async function copyFeedbackContact(kind: FeedbackContactKind): Promise<FeedbackCopyResult> {
    return window.gbfShell.copyFeedbackContact(kind)
  }

  async function exportFeedbackDiagnostics(): Promise<FeedbackExportDiagnosticsResult> {
    return window.gbfShell.exportFeedbackDiagnostics()
  }

  async function revealFeedbackDiagnosticsFile(): Promise<FeedbackOpenResult> {
    return window.gbfShell.revealFeedbackDiagnosticsFile()
  }

  async function popupQuickSitesMenu(anchorX?: number, anchorY?: number): Promise<void> {
    if (anchorY !== undefined) {
      await window.gbfShell.popupQuickSitesMenu?.(anchorX, anchorY)
      return
    }
    await window.gbfShell.popupQuickSitesMenu?.(anchorX)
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

  function consumePendingExperimentalSection(): ExperimentalSectionId | null {
    const section = pendingExperimentalSection.value
    pendingExperimentalSection.value = null
    return section
  }

  function requestSettingsSearch(): void {
    pendingSettingsSearchFocus.value = true
    if (layout.value.activeTab !== 'experimental') {
      if (typeof window !== 'undefined' && typeof window.gbfShell?.setActiveTab === 'function') {
        void setActiveTab('experimental')
      } else {
        layout.value.activeTab = 'experimental'
      }
    }
  }

  function consumePendingSettingsSearch(): boolean {
    const pending = pendingSettingsSearchFocus.value
    pendingSettingsSearchFocus.value = false
    return pending
  }

  function requestNetworkHealthCheck(): void {
    pendingHealthCheckRun.value = true
    if (layout.value.activeTab !== 'accelerator') {
      if (typeof window !== 'undefined' && typeof window.gbfShell?.setActiveTab === 'function') {
        void setActiveTab('accelerator')
      } else {
        layout.value.activeTab = 'accelerator'
      }
    }
  }

  function consumePendingHealthCheckRun(): boolean {
    const pending = pendingHealthCheckRun.value
    pendingHealthCheckRun.value = false
    return pending
  }

  return {
    getPendingPanelFontScale,
    resetPendingPanelFontScale,
    setRightWidthAsync,
    setActiveTab,
    toggleRightCollapse,
    closeToolPanel,
    toggleMobageBar,
    toggleGbfSubmenu,
    setSkipRaidAnimCss,
    setGreeTouchEmulation,
    setGreeFocusEmulation,
    setGameZoom,
    toggleAlwaysOnTop,
    toggleImmersiveMode,
    setImmersiveToolbarRevealed,
    openCompanionUrl,
    closeAllCompanions,
    goBackGame,
    reloadGame,
    hardReloadGame,
    popupToolbarReloadMenu,
    navigateGame,
    focusGameView,
    setAddressBarFocused,
    minimizeMainWindow,
    toggleMaximizeMainWindow,
    closeMainWindow,
    startWindowDrag,
    moveWindowDrag,
    endWindowDrag,
    setTabOverflowAvailable,
    openTabOverflowMenu,
    popupToolbarCompanionMenu,
    popupToolbarProfileMenu,
    popupToolbarMoreMenu,
    popupToolbarWindowOpacityMenu,
    copyCurrentUrl,
    popupToolbarUserscriptsMenu,
    popupToolbarCustomExtensionsMenu,
    popupDownloadsMenu,
    subscribeWindowMaxButtonState,
    subscribeFocusAddressBar,
    toggleMute,
    toggleDevTools,
    patchAppSettings,
    patchGeneralSettings,
    patchNavigationSettings,
    patchWindowSettings,
    patchInputSettings,
    patchImmersiveSettings,
    patchTopBarSettings,
    patchNotificationSettings,
    completeOnboarding,
    setTheme,
    toggleTheme,
    setLanguage,
    setPanelFontScale,
    refreshTrackpadSwipeSystemStatus,
    loadQuickSiteFavicons,
    openEngineConsole,
    openAppRepo,
    restartApp,
    openFeedbackTarget,
    copyFeedbackEnvSummary,
    copyFeedbackContact,
    exportFeedbackDiagnostics,
    revealFeedbackDiagnosticsFile,
    updateBossKey,
    popupQuickSitesMenu,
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
    consumePendingExperimentalSection,
    requestSettingsSearch,
    consumePendingSettingsSearch,
    requestNetworkHealthCheck,
    consumePendingHealthCheckRun,
  }
}
