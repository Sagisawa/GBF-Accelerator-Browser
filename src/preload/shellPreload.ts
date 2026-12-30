import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { BookmarkPopupMenuPayload } from '@shared/ipcContract'
import type {
  ActiveRightTab,
  AddressBarSearchEngine,
  AppLanguage,
  AppMeta,
  AppSettings,
  AppTheme,
  BossKeyConfig,
  CacheDirAccessStatus,
  CacheDirMigrationInput,
  CacheDirMigrationPreview,
  CacheDirMigrationProgress,
  CacheDirMigrationResult,
  CompanionStartPageConfig,
  CreateProfileInput,
  DockState,
  DownloadItemInfo,
  EngineControlRequest,
  EngineControlResponse,
  EngineInfo,
  EngineReconnectResult,
  ExperimentalSectionId,
  GameEntryId,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
  GreeTouchEmulationMode,
  HomePageConfig,
  ImmersiveHoverArea,
  ImmersiveHoverCenterAnchor,
  ImmersiveToolbarTriggerMode,
  LayoutState,
  LogEntry,
  ManagedProxyState,
  OpenCompanionInput,
  ProfileActionResult,
  ProfileInfo,
  QuickSiteFaviconMap,
  QuickSiteItem,
  RenameProfileInput,
  ReorderProfilesInput,
  SetProfileDockModeInput,
  SetProfileGameEntryInput,
  TarouHostStatus,
  TarouMenuActionId,
  TarouViewTarget,
  ToolPanelAttachmentMode,
  ToolbarMoreMenuOptions,
  TopChromeMotionPayload,
  TopChromeOrder,
  TopChromeTier,
  TrackpadSwipeBackDirection,
  UpdateStatusState,
  WindowDockSide,
} from '@shared/types'
import type { TopToolbarConfig } from '@shared/toolbar'
import type { GestureConfig } from '@shared/gestures'
import type {
  BookmarkConfig,
  BookmarkImportResult,
  BookmarkItem,
  BookmarkState,
} from '@shared/bookmarks'
import type {
  FloatingBallConfigPatch,
  FloatingBallCreateInput,
  FloatingBallItemPatch,
  FloatingBallNavigateResult,
  FloatingBallSaveResult,
  FloatingBallSetIconImageOptions,
  FloatingBallSetIconImageResult,
  FloatingBallState,
} from '@shared/floatingBall'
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

export interface GbfShellApi {
  readonly platform?: NodeJS.Platform
  getEngineInfo(): Promise<EngineInfo>
  reconnectEngineAndRepin(): Promise<EngineReconnectResult>
  onEngineInfoChanged(cb: (info: EngineInfo) => void): () => void
  controlRequest<T = unknown>(req: EngineControlRequest): Promise<EngineControlResponse<T>>
  selectCacheDir(): Promise<{ canceled: boolean; path: string | null }>
  checkCacheDirAccess(dirPath?: string): Promise<CacheDirAccessStatus>
  previewCacheMigration(targetDir: string): Promise<CacheDirMigrationPreview>
  migrateCacheDir(input: CacheDirMigrationInput): Promise<CacheDirMigrationResult>
  cancelCacheMigration(): Promise<{ ok: boolean }>
  onCacheMigrationProgress(cb: (progress: CacheDirMigrationProgress) => void): () => void
  openEngineConsole(): Promise<{ ok: boolean; error?: string }>
  getManagedProxyState(): Promise<ManagedProxyState>
  setFollowSystemProxy(enabled: boolean): Promise<ManagedProxyState>
  refreshSystemProxy(): Promise<ManagedProxyState>
  onManagedProxyStateChanged(cb: (state: ManagedProxyState) => void): () => void
  onSseStatus(cb: (payload: Record<string, unknown>) => void): () => void
  onSseLogs(cb: (entries: LogEntry[]) => void): () => void
  setEngineLogStreamActive(active: boolean): void

  getLayoutState(): Promise<LayoutState>
  setRightWidth(width: number, options?: { dragging?: boolean }): Promise<LayoutState>
  setActiveTab(tab: ActiveRightTab): Promise<LayoutState>
  toggleRightCollapse(): Promise<LayoutState>
  minimizeToolPanel(): void
  closeToolPanel(): Promise<LayoutState>
  toggleMobageBar(): Promise<LayoutState>
  toggleGbfSubmenu(): Promise<LayoutState>
  setTarouManageOpen(open: boolean): Promise<LayoutState>
  setSkipRaidAnimCss(enabled: boolean): Promise<LayoutState>
  setGreeTouchEmulation(mode: GreeTouchEmulationMode): Promise<LayoutState>
  setGreeFocusEmulation(enabled: boolean): Promise<LayoutState>
  setGameZoom(zoomFactor: number): Promise<LayoutState>
  toggleAlwaysOnTop(): Promise<LayoutState>
  toggleImmersiveMode(): Promise<LayoutState>
  setImmersiveToolbarRevealed(revealed: boolean): Promise<LayoutState>
  setTopChromeDragPreview(extraHeight: number | null, options?: { animateBack?: boolean }): void
  onTopChromeMotion(cb: (payload: TopChromeMotionPayload) => void): () => void
  minimizeWindow(): void
  toggleMaximizeWindow(): void
  closeWindow(): void
  onWindowMaxButtonState(cb: (state: { hovered: boolean; active: boolean }) => void): () => void
  startWindowDrag(): void
  moveWindowDrag(): void
  endWindowDrag(): void
  onGameStateChanged(cb: (state: LayoutState) => void): () => void

  openCompanionUrl(input?: OpenCompanionInput): Promise<void>
  closeAllCompanions(): Promise<void>

  getAppMeta(): Promise<AppMeta>
  getGpuStatus(options?: GpuStatusQueryOptions): Promise<GpuStatusSnapshot>
  openAppRepo(): Promise<{ ok: boolean; error?: string }>
  getAppSettings(): Promise<AppSettings>
  completeOnboarding(completed?: boolean): Promise<AppSettings>
  setGameEntry(entry: GameEntryId): Promise<AppSettings>
  setTheme(theme: AppTheme): Promise<AppSettings>
  setLanguage(language: AppLanguage): Promise<AppSettings>
  setPanelFontScale(scale: number): Promise<AppSettings>
  setKeepRunningInBackground(enabled: boolean): Promise<AppSettings>
  setOverlayPersistentWhenUnfocused(enabled: boolean): Promise<AppSettings>
  setWindowAutoSnapEnabled(enabled: boolean): Promise<AppSettings>
  setRaidIdAutoPasteEnabled(enabled: boolean): Promise<AppSettings>
  setTrackpadSwipeEnabled(enabled: boolean): Promise<AppSettings>
  setTrackpadSwipeBackDirection(direction: TrackpadSwipeBackDirection): Promise<AppSettings>
  getTrackpadSwipeSystemStatus(): Promise<{ systemSwipeBetweenPages: boolean }>
  setToolPanelAttachment(mode: ToolPanelAttachmentMode): Promise<AppSettings>
  setImmersiveToolbarTrigger(mode: ImmersiveToolbarTriggerMode): Promise<AppSettings>
  setImmersiveHoverDelayMs(delayMs: number): Promise<AppSettings>
  setImmersiveHoverArea(area: ImmersiveHoverArea): Promise<AppSettings>
  setImmersiveHoverCenterAnchor(anchor: ImmersiveHoverCenterAnchor): Promise<AppSettings>
  setImmersiveToolbarHideDelayMs(delayMs: number): Promise<AppSettings>
  setImmersiveDragAreaHeightPx(heightPx: number): Promise<AppSettings>
  setImmersiveHandleOpacity(opacity: number): Promise<AppSettings>
  setWindowOpacity(opacity: number): Promise<AppSettings>
  setWindowOpacityOnlyWhenUnfocused(enabled: boolean): Promise<AppSettings>
  setExtensionInGameToastEnabled(enabled: boolean): Promise<AppSettings>
  setExtensionDesktopNotificationEnabled(enabled: boolean): Promise<AppSettings>
  setAddressBarVisible(enabled: boolean): Promise<AppSettings>
  setAddressBarSearchEngine(engine: AddressBarSearchEngine): Promise<AppSettings>
  setAddressBarQuickSites(sites: QuickSiteItem[]): Promise<AppSettings>
  setTopChromeTier(tier: TopChromeTier): Promise<AppSettings>
  setTopChromeOrder(order: TopChromeOrder): Promise<AppSettings>
  setTopToolbar(config: TopToolbarConfig): Promise<AppSettings>
  updateBossKey(patch: Partial<BossKeyConfig>): Promise<AppSettings>
  setAutoCheckUpdates(enabled: boolean): Promise<AppSettings>
  setDebugMode(enabled: boolean): Promise<AppSettings>
  setHomePage(homePage: HomePageConfig): Promise<AppSettings>
  setCompanionStartPage(config: CompanionStartPageConfig): Promise<AppSettings>
  setTarouToolbarButtonEnabled(enabled: boolean): Promise<AppSettings>
  setUserscriptsToolbarButtonEnabled(enabled: boolean): Promise<AppSettings>
  setCustomExtensionsToolbarButtonEnabled(enabled: boolean): Promise<AppSettings>
  onAppSettingsChanged(cb: (settings: AppSettings) => void): () => void
  getQuickSiteFavicons(options?: { retryUrls?: string[] }): Promise<QuickSiteFaviconMap>
  onQuickSiteFaviconsChanged(cb: (favicons: QuickSiteFaviconMap) => void): () => void

  getUpdateState(): Promise<UpdateStatusState>
  checkForUpdates(): Promise<UpdateStatusState>
  downloadUpdate(): Promise<UpdateStatusState>
  cancelUpdateDownload(): Promise<UpdateStatusState>
  installUpdate(): Promise<{ ok: boolean; error?: string }>
  openDownloadedUpdate(): Promise<{ ok: boolean; error?: string }>
  revealDownloadedUpdate(): Promise<{ ok: boolean; error?: string }>
  copyUpdateDownloadUrl(assetUrl?: string): Promise<{ ok: boolean; url?: string; error?: string }>
  openUpdateAssetUrl(assetUrl?: string): Promise<{ ok: boolean; error?: string }>
  dismissUpdate(): Promise<UpdateStatusState>
  skipUpdateVersion(version?: string | null): Promise<UpdateStatusState>
  openUpdateDownloadPage(): Promise<{ ok: boolean; error?: string }>
  openUpdateDialog(): Promise<{ ok: boolean }>
  onUpdateStateChanged(cb: (state: UpdateStatusState) => void): () => void

  listProfiles(): Promise<ProfileInfo[]>
  createProfile(input: CreateProfileInput): Promise<ProfileActionResult>
  renameProfile(input: RenameProfileInput): Promise<ProfileActionResult>
  reorderProfiles(input: ReorderProfilesInput): Promise<ProfileActionResult>
  setProfileGameEntry(input: SetProfileGameEntryInput): Promise<ProfileActionResult>
  deleteProfile(id: string): Promise<ProfileActionResult>
  openProfile(id: string): Promise<ProfileActionResult>
  switchProfile(id: string): Promise<ProfileActionResult>
  hibernateProfile(id: string): Promise<ProfileActionResult>
  clearProfileSession(input: ClearProfileSessionInput): Promise<ClearProfileSessionResult>
  onProfileListChanged(cb: (profiles: ProfileInfo[]) => void): () => void

  exportBrowserConfig(input?: ExportConfigInput): Promise<DataFileActionResult>
  importBrowserConfig(input?: ImportConfigInput): Promise<DataFileActionResult>
  resetBrowserSettings(): Promise<ResetBrowserSettingsResult>
  clearAllData(input?: ClearAllDataInput): Promise<ClearAllDataResult>

  getDockState(): Promise<DockState>
  setToolPanelDockMode(mode: WindowDockSide): Promise<DockState>
  setTarouPopupDockMode(mode: WindowDockSide): Promise<DockState>
  setProfileWindowDockMode(input: SetProfileDockModeInput): Promise<DockState>
  setCompanionDockMode(mode: WindowDockSide): Promise<DockState>
  onDockStateChanged(cb: (state: DockState) => void): () => void

  navigate(url: string): void
  goBack(): void
  reload(): void
  hardReload(): void
  focusGameView(): void
  setAddressBarFocused(focused: boolean): void
  onFocusAddressBar(cb: () => void): () => void
  toggleMute(): Promise<LayoutState>
  toggleDevTools(): Promise<LayoutState>
  copyCurrentUrl(): Promise<string>
  popupToolbarMoreMenu(anchorX?: number, options?: ToolbarMoreMenuOptions): Promise<void>
  popupToolbarReloadMenu(anchorX?: number): Promise<void>
  popupToolbarProfileMenu(anchorX?: number): Promise<void>
  popupToolbarUserscriptsMenu(anchorX?: number): Promise<void>
  popupToolbarCustomExtensionsMenu(anchorX?: number): Promise<void>
  popupToolbarCompanionMenu(anchorX?: number): Promise<void>
  popupQuickSitesMenu(anchorX?: number, anchorY?: number): Promise<void>
  popupToolbarWindowOpacityMenu(anchorX?: number): Promise<void>
  popupTopBookmarkMenu(payload?: BookmarkPopupMenuPayload): Promise<void>
  prewarmBookmarkOverflow(): void
  syncBookmarkOverflow(overflowBookmarkIndices: number[]): void
  getDownloads(): Promise<DownloadItemInfo[]>
  onDownloadsChanged(cb: (items: DownloadItemInfo[]) => void): () => void
  popupDownloadsMenu(anchorX?: number): Promise<void>
  cancelDownload(id: string): Promise<boolean>
  openDownloadFile(id: string): Promise<boolean>
  showDownloadInFolder(id: string): Promise<boolean>
  clearFinishedDownloads(): Promise<DownloadItemInfo[]>
  openTabOverflowMenu(
    items: Array<{ id: ActiveRightTab; label: string }>,
    anchor: { left: number; top: number; right: number; bottom: number },
    theme: 'light' | 'dark',
  ): Promise<void>
  setTabOverflowAvailable(available: boolean): void

  getTarouStatus(): Promise<TarouHostStatus>
  selectTarouDir(): Promise<{ canceled: boolean; status: TarouHostStatus }>
  setTarouEnabled(enabled: boolean): Promise<TarouHostStatus>
  setTarouSoundEnabled(enabled: boolean): Promise<TarouHostStatus>
  setTarouAutoScaleEnabled(enabled: boolean): Promise<TarouHostStatus>
  reloadTarou(): Promise<TarouHostStatus>
  openTarouView(target: TarouViewTarget): Promise<void>
  openTarouActionMenu(
    items: Array<{ id: TarouMenuActionId; label: string }>,
    anchor: { left: number; top: number; right: number; bottom: number },
    theme: 'light' | 'dark',
  ): Promise<void>
  onTarouStatusChanged(cb: (status: TarouHostStatus) => void): () => void
  onTarouNotification(
    cb: (payload: { title: string; message: string } | null) => void,
  ): () => void

  getUserscriptStatus(): Promise<UserscriptHostStatus>
  setUserscriptsMasterEnabled(
    enabled: boolean,
    riskAcknowledged?: boolean,
  ): Promise<UserscriptActionResult>
  setUserscriptsClipboardReadEnabled(enabled: boolean): Promise<UserscriptActionResult>
  importUserscriptFile(): Promise<ImportUserscriptResult>
  importUserscriptUrl(url: string): Promise<ImportUserscriptResult>
  setUserscriptEnabled(scriptId: string, enabled: boolean): Promise<UserscriptActionResult>
  reloadUserscript(scriptId: string): Promise<UserscriptActionResult>
  reloadAllUserscripts(): Promise<UserscriptActionResult>
  clearUserscriptStorage(scriptId: string): Promise<UserscriptActionResult>
  removeUserscript(scriptId: string): Promise<UserscriptActionResult>
  onUserscriptStatusChanged(cb: (status: UserscriptHostStatus) => void): () => void

  getCustomExtensionsStatus(): Promise<CustomExtensionsHostStatus>
  setCustomExtensionsMasterEnabled(
    enabled: boolean,
    riskAcknowledged?: boolean,
  ): Promise<CustomExtensionActionResult>
  importCustomExtensionDir(): Promise<ImportCustomExtensionResult>
  setCustomExtensionEnabled(id: string, enabled: boolean): Promise<CustomExtensionActionResult>
  reloadCustomExtension(id: string): Promise<CustomExtensionActionResult>
  reloadAllCustomExtensions(): Promise<CustomExtensionActionResult>
  removeCustomExtension(id: string): Promise<CustomExtensionActionResult>
  triggerCustomExtensionAction(id: string): Promise<CustomExtensionActionResult>
  openCustomExtensionView(
    id: string,
    target: CustomExtensionViewTarget,
  ): Promise<CustomExtensionActionResult>
  onCustomExtensionsStatusChanged(cb: (status: CustomExtensionsHostStatus) => void): () => void

  getGestureConfig(): Promise<GestureConfig>
  updateGestureConfig(patch: Partial<GestureConfig>): Promise<GestureConfig>
  resetGestureConfig(): Promise<GestureConfig>
  onGestureConfigChanged(cb: (config: GestureConfig) => void): () => void

  getBookmarkState(): Promise<BookmarkState>
  activateBookmarkFromShell(index: number): Promise<{ ok: boolean }>
  openBookmarkInCompanionFromShell(index: number): Promise<{ ok: boolean }>
  reorderTopBarBookmark(fromIndex: number, toPosition: number): Promise<BookmarkState>
  openBookmarkManager(target?: number | 'top-bar'): Promise<void>
  updateBookmarkConfig(patch: Partial<BookmarkConfig>): Promise<BookmarkState>
  setBookmarkList(list: BookmarkItem[]): Promise<BookmarkState>
  resetBookmarkDefaults(): Promise<BookmarkState>
  importBookmarkJson(): Promise<{ canceled: boolean; result?: BookmarkImportResult }>
  exportBookmarkJson(): Promise<{ canceled: boolean; filePath?: string; error?: string }>
  onBookmarkStateChanged(cb: (state: BookmarkState) => void): () => void
  onOpenBookmarkManager(cb: (editIndex?: number | 'top-bar') => void): () => void
  onFocusExperimentalSection(cb: (section: ExperimentalSectionId) => void): () => void

  getFloatingBallState(): Promise<FloatingBallState>
  updateFloatingBallConfig(patch: FloatingBallConfigPatch): Promise<FloatingBallState>
  addFloatingBall(input?: FloatingBallCreateInput): Promise<FloatingBallState>
  updateFloatingBall(ballId: string, patch: FloatingBallItemPatch): Promise<FloatingBallState>
  setFloatingBallIconImage(
    ballId: string,
    imageBytes: Uint8Array,
    options?: FloatingBallSetIconImageOptions,
  ): Promise<FloatingBallSetIconImageResult>
  removeFloatingBall(ballId: string): Promise<FloatingBallState>
  saveCurrentFloatingBallUrl(ballId: string): Promise<FloatingBallSaveResult>
  navigateFloatingBall(ballId: string): Promise<FloatingBallNavigateResult>
  clearFloatingBallUrl(ballId: string): Promise<FloatingBallState>
  resetFloatingBallPosition(ballId: string): Promise<FloatingBallState>
  popupFloatingBallToolbarContextMenu(ballId: string, anchorX?: number): Promise<void>
  popupFloatingBallToolbarOverflowMenu(ballIds: string[], anchorX?: number): Promise<void>
  onFloatingBallStateChanged(cb: (state: FloatingBallState) => void): () => void
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: GbfShellApi = {
  platform: process.platform,
  getEngineInfo: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_GET_INFO),
  reconnectEngineAndRepin: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_RECONNECT_AND_REPIN),
  onEngineInfoChanged: (cb) => subscribe(IPC_CHANNELS.ENGINE_INFO_CHANGED, cb),
  controlRequest: (req) => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CONTROL_REQUEST, req),
  selectCacheDir: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR),
  checkCacheDirAccess: (dirPath) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CHECK_CACHE_DIR_ACCESS, dirPath),
  previewCacheMigration: (targetDir) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_PREVIEW_CACHE_MIGRATION, targetDir),
  migrateCacheDir: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_MIGRATE_CACHE_DIR, input),
  cancelCacheMigration: () =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CANCEL_CACHE_MIGRATION),
  onCacheMigrationProgress: (cb) =>
    subscribe(IPC_CHANNELS.ENGINE_CACHE_MIGRATION_PROGRESS, cb),
  openEngineConsole: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_OPEN_CONSOLE),
  getManagedProxyState: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_GET_MANAGED_PROXY_STATE),
  setFollowSystemProxy: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY, enabled),
  refreshSystemProxy: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_REFRESH_SYSTEM_PROXY),
  onManagedProxyStateChanged: (cb) => subscribe(IPC_CHANNELS.ENGINE_MANAGED_PROXY_CHANGED, cb),
  onSseStatus: (cb) => subscribe(IPC_CHANNELS.ENGINE_SSE_STATUS, cb),
  onSseLogs: (cb) => subscribe(IPC_CHANNELS.ENGINE_SSE_LOGS, cb),
  setEngineLogStreamActive: (active) => {
    ipcRenderer.send(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE, active)
  },

  getLayoutState: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_GET_STATE),
  setRightWidth: (width, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH, width, options),
  setActiveTab: (tab) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, tab),
  toggleRightCollapse: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE),
  minimizeToolPanel: () => ipcRenderer.send(IPC_CHANNELS.TOOL_PANEL_MINIMIZE),
  closeToolPanel: () => ipcRenderer.invoke(IPC_CHANNELS.TOOL_PANEL_CLOSE),
  toggleMobageBar: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR),
  toggleGbfSubmenu: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU),
  setTarouManageOpen: (open) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, open),
  setSkipRaidAnimCss: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, enabled),
  setGreeTouchEmulation: (mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION, mode),
  setGreeFocusEmulation: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION, Boolean(enabled)),
  setGameZoom: (zoomFactor) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM, zoomFactor),
  toggleAlwaysOnTop: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP),
  toggleImmersiveMode: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_IMMERSIVE),
  setImmersiveToolbarRevealed: (revealed) =>
    ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_IMMERSIVE_TOOLBAR_REVEALED, Boolean(revealed)),
  setTopChromeDragPreview: (extraHeight, options) =>
    ipcRenderer.send(IPC_CHANNELS.LAYOUT_TOP_CHROME_DRAG_PREVIEW, {
      extraHeight,
      animateBack: Boolean(options?.animateBack),
    }),
  onTopChromeMotion: (cb) => subscribe(IPC_CHANNELS.LAYOUT_TOP_CHROME_MOTION, cb),
  minimizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_MINIMIZE),
  toggleMaximizeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE),
  closeWindow: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_CLOSE),
  onWindowMaxButtonState: (cb) => subscribe(IPC_CHANNELS.WINDOW_MAX_BUTTON_STATE, cb),
  startWindowDrag: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_START),
  moveWindowDrag: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_MOVE),
  endWindowDrag: () => ipcRenderer.send(IPC_CHANNELS.WINDOW_DRAG_END),
  onGameStateChanged: (cb) => subscribe(IPC_CHANNELS.GAME_STATE_CHANGED, cb),

  openCompanionUrl: (input) => ipcRenderer.invoke(IPC_CHANNELS.COMPANION_OPEN_URL, input),
  closeAllCompanions: () => ipcRenderer.invoke(IPC_CHANNELS.COMPANION_CLOSE_ALL),

  getAppMeta: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_META),
  getGpuStatus: (options) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.APP_GET_GPU_STATUS,
      options
        ? {
            ...(options.force !== undefined ? { force: Boolean(options.force) } : {}),
            ...(typeof options.maxAgeMs === 'number' ? { maxAgeMs: options.maxAgeMs } : {}),
            ...(typeof options.acknowledgeCrashCount === 'number'
              ? { acknowledgeCrashCount: options.acknowledgeCrashCount }
              : {}),
          }
        : undefined,
    ),
  openAppRepo: () => ipcRenderer.invoke(IPC_CHANNELS.APP_OPEN_REPO),
  getAppSettings: () => ipcRenderer.invoke(IPC_CHANNELS.APP_GET_SETTINGS),
  completeOnboarding: (completed = true) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_COMPLETE_ONBOARDING, completed),
  setGameEntry: (entry) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_GAME_ENTRY, entry),
  setTheme: (theme) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_THEME, theme),
  setLanguage: (language) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_LANGUAGE, language),
  setPanelFontScale: (scale) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_PANEL_FONT_SCALE, scale),
  setKeepRunningInBackground: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND, Boolean(enabled)),
  setOverlayPersistentWhenUnfocused: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED, Boolean(enabled)),
  setWindowAutoSnapEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_WINDOW_AUTO_SNAP_ENABLED, Boolean(enabled)),
  setRaidIdAutoPasteEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED, Boolean(enabled)),
  setTrackpadSwipeEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_ENABLED, Boolean(enabled)),
  setTrackpadSwipeBackDirection: (direction) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_BACK_DIRECTION, direction),
  getTrackpadSwipeSystemStatus: () =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS),
  setToolPanelAttachment: (mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TOOL_PANEL_ATTACHMENT, mode),
  setImmersiveToolbarTrigger: (mode) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_TRIGGER, mode),
  setImmersiveHoverDelayMs: (delayMs) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_DELAY_MS, delayMs),
  setImmersiveHoverArea: (area) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_AREA, area),
  setImmersiveHoverCenterAnchor: (anchor) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_CENTER_ANCHOR, anchor),
  setImmersiveToolbarHideDelayMs: (delayMs) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS, delayMs),
  setImmersiveDragAreaHeightPx: (heightPx) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_DRAG_AREA_HEIGHT_PX, heightPx),
  setImmersiveHandleOpacity: (opacity) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_IMMERSIVE_HANDLE_OPACITY, opacity),
  setWindowOpacity: (opacity) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_WINDOW_OPACITY, opacity),
  setWindowOpacityOnlyWhenUnfocused: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_WINDOW_OPACITY_ONLY_WHEN_UNFOCUSED, Boolean(enabled)),
  setExtensionInGameToastEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_EXTENSION_IN_GAME_TOAST_ENABLED, Boolean(enabled)),
  setExtensionDesktopNotificationEnabled: (enabled) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.APP_SET_EXTENSION_DESKTOP_NOTIFICATION_ENABLED,
      Boolean(enabled),
    ),
  setAddressBarVisible: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_ADDRESS_BAR_VISIBLE, Boolean(enabled)),
  setAddressBarSearchEngine: (engine) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_ADDRESS_BAR_SEARCH_ENGINE, engine),
  setAddressBarQuickSites: (sites) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_ADDRESS_BAR_QUICK_SITES, sites),
  setTopChromeTier: (tier) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TOP_CHROME_TIER, tier),
  setTopChromeOrder: (order) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TOP_CHROME_ORDER, order),
  setTopToolbar: (config) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TOP_TOOLBAR, config),
  updateBossKey: (patch) => ipcRenderer.invoke(IPC_CHANNELS.APP_UPDATE_BOSS_KEY, patch),
  setAutoCheckUpdates: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES, Boolean(enabled)),
  setDebugMode: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_DEBUG_MODE, Boolean(enabled)),
  setHomePage: (homePage) => ipcRenderer.invoke(IPC_CHANNELS.APP_SET_HOME_PAGE, homePage),
  setCompanionStartPage: (config) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_COMPANION_START_PAGE, config),
  setTarouToolbarButtonEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED, Boolean(enabled)),
  setUserscriptsToolbarButtonEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.APP_SET_USERSCRIPTS_TOOLBAR_BUTTON_ENABLED, Boolean(enabled)),
  setCustomExtensionsToolbarButtonEnabled: (enabled) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.APP_SET_CUSTOM_EXTENSIONS_TOOLBAR_BUTTON_ENABLED,
      Boolean(enabled),
    ),
  onAppSettingsChanged: (cb) => subscribe(IPC_CHANNELS.APP_SETTINGS_CHANGED, cb),

  getQuickSiteFavicons: (options) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.QUICK_SITE_FAVICONS_GET,
      options?.retryUrls?.length ? { retryUrls: options.retryUrls } : undefined,
    ),
  onQuickSiteFaviconsChanged: (cb) => subscribe(IPC_CHANNELS.QUICK_SITE_FAVICONS_CHANGED, cb),

  getUpdateState: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_GET_STATE),
  checkForUpdates: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CHECK),
  downloadUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_DOWNLOAD),
  cancelUpdateDownload: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_CANCEL_DOWNLOAD),
  installUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_INSTALL),
  openDownloadedUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_DOWNLOADED),
  revealDownloadedUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_REVEAL_DOWNLOADED),
  copyUpdateDownloadUrl: (assetUrl) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_COPY_DOWNLOAD_URL, assetUrl),
  openUpdateAssetUrl: (assetUrl) =>
    ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_ASSET_URL, assetUrl),
  dismissUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_DISMISS),
  skipUpdateVersion: (version) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_SKIP_VERSION, version),
  openUpdateDownloadPage: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE),
  openUpdateDialog: () => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_OPEN_DIALOG),
  onUpdateStateChanged: (cb) => subscribe(IPC_CHANNELS.UPDATE_STATE_CHANGED, cb),

  listProfiles: () => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_LIST),
  createProfile: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_CREATE, input),
  renameProfile: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_RENAME, input),
  reorderProfiles: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_REORDER, input),
  setProfileGameEntry: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_SET_GAME_ENTRY, input),
  deleteProfile: (id) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_DELETE, id),
  openProfile: (id) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_OPEN, id),
  switchProfile: (id) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_SWITCH, id),
  hibernateProfile: (id) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_HIBERNATE, id),
  clearProfileSession: (input) => ipcRenderer.invoke(IPC_CHANNELS.PROFILE_CLEAR_SESSION, input),
  onProfileListChanged: (cb) => subscribe(IPC_CHANNELS.PROFILE_LIST_CHANGED, cb),

  exportBrowserConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG, input),
  importBrowserConfig: (input) => ipcRenderer.invoke(IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG, input),
  resetBrowserSettings: () => ipcRenderer.invoke(IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS),
  clearAllData: (input) => ipcRenderer.invoke(IPC_CHANNELS.DATA_CLEAR_ALL, input),

  getDockState: () => ipcRenderer.invoke(IPC_CHANNELS.DOCK_GET_STATE),
  setToolPanelDockMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.DOCK_SET_TOOL_PANEL_MODE, mode),
  setTarouPopupDockMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE, mode),
  setProfileWindowDockMode: (input) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE, input),
  setCompanionDockMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.DOCK_SET_COMPANION_MODE, mode),
  onDockStateChanged: (cb) => subscribe(IPC_CHANNELS.DOCK_STATE_CHANGED, cb),

  navigate: (url) => ipcRenderer.send(IPC_CHANNELS.NAV_GO, url),
  goBack: () => ipcRenderer.send(IPC_CHANNELS.NAV_BACK),
  reload: () => ipcRenderer.send(IPC_CHANNELS.NAV_RELOAD),
  hardReload: () => ipcRenderer.send(IPC_CHANNELS.NAV_HARD_RELOAD),
  focusGameView: () => ipcRenderer.send(IPC_CHANNELS.NAV_FOCUS_GAME_VIEW),
  setAddressBarFocused: (focused) =>
    ipcRenderer.send(IPC_CHANNELS.NAV_SET_ADDRESS_BAR_FOCUSED, Boolean(focused)),
  onFocusAddressBar: (cb) => subscribe(IPC_CHANNELS.NAV_FOCUS_ADDRESS_BAR, cb),
  toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_MUTE),
  toggleDevTools: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS),
  copyCurrentUrl: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_COPY_CURRENT_URL),
  popupToolbarMoreMenu: (anchorX, options) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU, anchorX, options),
  popupToolbarReloadMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_RELOAD_MENU, anchorX),
  popupToolbarProfileMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_PROFILE_MENU, anchorX),
  popupToolbarUserscriptsMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_USERSCRIPTS_MENU, anchorX),
  popupToolbarCustomExtensionsMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_CUSTOM_EXTENSIONS_MENU, anchorX),
  popupToolbarCompanionMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU, anchorX),
  popupQuickSitesMenu: (anchorX, anchorY) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU, anchorX, anchorY),
  popupToolbarWindowOpacityMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_WINDOW_OPACITY_MENU, anchorX),
  popupTopBookmarkMenu: (payload) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU, payload),
  prewarmBookmarkOverflow: () =>
    ipcRenderer.send(IPC_CHANNELS.TOOLBAR_PREWARM_BOOKMARK_OVERFLOW),
  syncBookmarkOverflow: (overflowBookmarkIndices) =>
    ipcRenderer.send(IPC_CHANNELS.TOOLBAR_SYNC_BOOKMARK_OVERFLOW, overflowBookmarkIndices),
  getDownloads: () => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_GET_LIST),
  onDownloadsChanged: (cb) => subscribe(IPC_CHANNELS.DOWNLOADS_CHANGED, cb),
  popupDownloadsMenu: (anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_POPUP_MENU, anchorX),
  cancelDownload: (id) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_CANCEL, id),
  openDownloadFile: (id) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_OPEN_FILE, id),
  showDownloadInFolder: (id) => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER, id),
  clearFinishedDownloads: () => ipcRenderer.invoke(IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED),
  openTabOverflowMenu: (items, anchor, theme) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOOLBAR_OPEN_TAB_OVERFLOW, { items, anchor, theme }),
  setTabOverflowAvailable: (available) =>
    ipcRenderer.send(IPC_CHANNELS.TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE, Boolean(available)),

  getTarouStatus: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_GET_STATUS),
  selectTarouDir: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_SELECT_DIR),
  setTarouEnabled: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.TAROU_SET_ENABLED, enabled),
  setTarouSoundEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAROU_SET_SOUND_ENABLED, enabled),
  setTarouAutoScaleEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAROU_SET_AUTO_SCALE_ENABLED, enabled),
  reloadTarou: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_RELOAD),
  openTarouView: (target) => ipcRenderer.invoke(IPC_CHANNELS.TAROU_OPEN_VIEW, target),
  openTarouActionMenu: (items, anchor, theme) =>
    ipcRenderer.invoke(IPC_CHANNELS.TAROU_OPEN_ACTION_MENU, { items, anchor, theme }),
  onTarouStatusChanged: (cb) => subscribe(IPC_CHANNELS.TAROU_STATUS_CHANGED, cb),
  onTarouNotification: (cb) => subscribe(IPC_CHANNELS.TAROU_NOTIFICATION, cb),

  getUserscriptStatus: () => ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_GET_STATUS),
  setUserscriptsMasterEnabled: (enabled, riskAcknowledged) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED,
      Boolean(enabled),
      riskAcknowledged === true,
    ),
  setUserscriptsClipboardReadEnabled: (enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED, Boolean(enabled)),
  importUserscriptFile: () => ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE),
  importUserscriptUrl: (url) => ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_IMPORT_URL, url),
  setUserscriptEnabled: (scriptId, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED, scriptId, Boolean(enabled)),
  reloadUserscript: (scriptId) =>
    ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT, scriptId),
  reloadAllUserscripts: () => ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_RELOAD_ALL),
  clearUserscriptStorage: (scriptId) =>
    ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_CLEAR_STORAGE, scriptId),
  removeUserscript: (scriptId) =>
    ipcRenderer.invoke(IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT, scriptId),
  onUserscriptStatusChanged: (cb) => subscribe(IPC_CHANNELS.USERSCRIPTS_STATUS_CHANGED, cb),

  getCustomExtensionsStatus: () => ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_GET_STATUS),
  setCustomExtensionsMasterEnabled: (enabled, riskAcknowledged) =>
    ipcRenderer.invoke(
      IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED,
      Boolean(enabled),
      riskAcknowledged === true,
    ),
  importCustomExtensionDir: () => ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_IMPORT_DIR),
  setCustomExtensionEnabled: (id, enabled) =>
    ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_ENABLED, id, Boolean(enabled)),
  reloadCustomExtension: (id) => ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD, id),
  reloadAllCustomExtensions: () => ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL),
  removeCustomExtension: (id) => ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_REMOVE, id),
  triggerCustomExtensionAction: (id) =>
    ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_TRIGGER_ACTION, id),
  openCustomExtensionView: (id, target) =>
    ipcRenderer.invoke(IPC_CHANNELS.CUSTOM_EXTENSIONS_OPEN_VIEW, id, target),
  onCustomExtensionsStatusChanged: (cb) =>
    subscribe(IPC_CHANNELS.CUSTOM_EXTENSIONS_STATUS_CHANGED, cb),

  getGestureConfig: () => ipcRenderer.invoke(IPC_CHANNELS.GESTURE_GET_CONFIG),
  updateGestureConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.GESTURE_UPDATE_CONFIG, patch),
  resetGestureConfig: () => ipcRenderer.invoke(IPC_CHANNELS.GESTURE_RESET_CONFIG),
  onGestureConfigChanged: (cb) => subscribe(IPC_CHANNELS.GESTURE_CONFIG_CHANGED, cb),

  getBookmarkState: () => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_GET_STATE),
  activateBookmarkFromShell: (index) =>
    ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_ACTIVATE_FROM_SHELL, index),
  openBookmarkInCompanionFromShell: (index) =>
    ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL, index),
  reorderTopBarBookmark: (fromIndex, toPosition) =>
    ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_REORDER_TOP_BAR, fromIndex, toPosition),
  openBookmarkManager: (target) => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER, target),
  updateBookmarkConfig: (patch) => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, patch),
  setBookmarkList: (list) => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_SET_LIST, list),
  resetBookmarkDefaults: () => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS),
  importBookmarkJson: () => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_IMPORT_JSON),
  exportBookmarkJson: () => ipcRenderer.invoke(IPC_CHANNELS.BOOKMARK_EXPORT_JSON),
  onBookmarkStateChanged: (cb) => subscribe(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, cb),
  onOpenBookmarkManager: (cb) => subscribe(IPC_CHANNELS.BOOKMARK_OPEN_MANAGER, cb),
  onFocusExperimentalSection: (cb) => subscribe(IPC_CHANNELS.EXPERIMENTAL_FOCUS_SECTION, cb),

  getFloatingBallState: () => ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_GET_STATE),
  updateFloatingBallConfig: (patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_UPDATE_CONFIG, patch),
  addFloatingBall: (input) => ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_ADD_BALL, input),
  updateFloatingBall: (ballId, patch) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL, ballId, patch),
  setFloatingBallIconImage: (ballId, imageBytes, options) =>
    options?.preserveAspect === true
      ? ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_SET_ICON_IMAGE, ballId, imageBytes, {
          preserveAspect: true,
        })
      : ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_SET_ICON_IMAGE, ballId, imageBytes),
  removeFloatingBall: (ballId) => ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_REMOVE_BALL, ballId),
  saveCurrentFloatingBallUrl: (ballId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL, ballId),
  navigateFloatingBall: (ballId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED, ballId),
  clearFloatingBallUrl: (ballId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_CLEAR_SAVED_URL, ballId),
  resetFloatingBallPosition: (ballId) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_RESET_POSITION, ballId),
  popupFloatingBallToolbarContextMenu: (ballId, anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_CONTEXT_MENU, ballId, anchorX),
  popupFloatingBallToolbarOverflowMenu: (ballIds, anchorX) =>
    ipcRenderer.invoke(IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_OVERFLOW_MENU, ballIds, anchorX),
  onFloatingBallStateChanged: (cb) => subscribe(IPC_CHANNELS.FLOATING_BALL_STATE_CHANGED, cb),
}

contextBridge.exposeInMainWorld('gbfShell', api)
