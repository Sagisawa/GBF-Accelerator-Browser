import type { Ref } from 'vue'
import type { GestureConfig } from '@shared/gestures'
import type { TopToolbarConfig } from '@shared/toolbar'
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
  AddressBarSearchEngine,
  AppLanguage,
  AppSettings,
  AppTheme,
  BossKeyConfig,
  CompanionStartPageConfig,
  DockState,
  ExperimentalSectionId,
  GameEntryId,
  GreeTouchEmulationMode,
  HomePageConfig,
  ImmersiveHoverArea,
  ImmersiveHoverCenterAnchor,
  ImmersiveToolbarTriggerMode,
  LayoutState,
  OpenCompanionInput,
  QuickSiteFaviconMap,
  QuickSiteItem,
  SetProfileDockModeInput,
  ToolPanelAttachmentMode,
  ToolbarMoreMenuOptions,
  TopChromeOrder,
  TopChromeTier,
  TrackpadSwipeBackDirection,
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

  async function popupQuickSitesMenu(anchorX?: number, anchorY?: number): Promise<void> {
    if (anchorY !== undefined) {
      await window.gbfShell.popupQuickSitesMenu?.(anchorX, anchorY)
      return
    }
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

  async function setTopToolbar(config: TopToolbarConfig): Promise<AppSettings> {
    const plainConfig: TopToolbarConfig = {
      version: 1,
      items: config.items.map((item) => ({
        id: item.id,
        zone: item.zone,
        visibility: item.visibility,
      })),
    }
    const next = await window.gbfShell.setTopToolbar(plainConfig)
    appSettings.value = next
    return next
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

  async function setImmersiveHoverCenterAnchor(
    anchor: ImmersiveHoverCenterAnchor,
  ): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveHoverCenterAnchor(anchor)
    appSettings.value = next
    return next
  }

  async function setImmersiveToolbarHideDelayMs(delayMs: number): Promise<AppSettings> {
    const next = await window.gbfShell.setImmersiveToolbarHideDelayMs(delayMs)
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
    setTopToolbar,
    setToolPanelAttachment,
    setImmersiveToolbarTrigger,
    setImmersiveHoverDelayMs,
    setImmersiveHoverArea,
    setImmersiveHoverCenterAnchor,
    setImmersiveToolbarHideDelayMs,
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
