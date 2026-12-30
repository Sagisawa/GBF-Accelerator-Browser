import type {
  BookmarkConfig,
  BookmarkImportResult,
  BookmarkItem,
  BookmarkState,
  MouseButtonInput,
  TopBookmarkMenuMode,
} from './bookmarks'
import type {
  CustomExtensionActionResult,
  CustomExtensionsHostStatus,
  CustomExtensionViewTarget,
  ImportCustomExtensionResult,
} from './customExtensions'
import type {
  ClearAllDataInput,
  ClearAllDataResult,
  ClearProfileSessionInput,
  ClearProfileSessionResult,
  DataFileActionResult,
  ExportConfigInput,
  ImportConfigInput,
  ResetBrowserSettingsResult,
} from './dataManagement'
import type {
  DiagnosticsEntry,
  DiagnosticsSaveResult,
  DiagnosticsSnapshot,
  DiagnosticsStallReport,
} from './diagnostics'
import type { ExtensionNotificationOverlaySnapshot } from './extensionNotification'
import type {
  FloatingBallConfigPatch,
  FloatingBallCreateInput,
  FloatingBallItemPatch,
  FloatingBallNavigateResult,
  FloatingBallOverlaySnapshot,
  FloatingBallPosition,
  FloatingBallSaveResult,
  FloatingBallSetIconImageOptions,
  FloatingBallSetIconImageResult,
  FloatingBallState,
} from './floatingBall'
import type { GestureConfig, GestureOverlayFrame, GesturePointerPhase } from './gestures'
import { IPC_CHANNELS } from './ipcChannels'
import type { IpcChannel, IpcSenderPolicy } from './ipcChannelPolicy'
import { IPC_CHANNEL_SENDER_POLICY } from './ipcChannelPolicy'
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
  CompanionTitlebarActionPayload,
  CompanionTitlebarMaxButtonState,
  CompanionTitlebarState,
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
  ImmersiveHandleDragSource,
  ImmersiveHandleOverlayState,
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
  TarouViewTarget,
  ToolPanelAttachmentMode,
  ToolbarMoreMenuOptions,
  TopChromeMotionPayload,
  TopChromeOrder,
  TopChromeTier,
  TopToastOverlayState,
  TrackpadSwipeBackDirection,
  UpdateDialogAction,
  UpdateDialogActionPayload,
  UpdateDialogSnapshot,
  UpdateStatusState,
  WindowDockSide,
} from './types'
import type { TopToolbarConfig } from './toolbar'
import type {
  ImportUserscriptResult,
  UserscriptActionResult,
  UserscriptHostStatus,
} from './userscripts'

export interface TabOverflowOpenPayload {
  items?: Array<{ id?: string; label?: string }>
  anchor?: { left?: number; top?: number; right?: number; bottom?: number }
  theme?: string
}

export interface BookmarkPopupMenuPayload {
  mode?: TopBookmarkMenuMode
  anchorX?: number
  bookmarkIndex?: number
  parentId?: number
  overflowBookmarkIndices?: number[]
}

/**
 * End-to-end typed contract for request/response (`ipcMain.handle` / `ipcRenderer.invoke`) channels.
 */
export interface IpcInvokeContract {
  // Engine & Control Plane
  [IPC_CHANNELS.ENGINE_GET_INFO]: { args: []; result: EngineInfo }
  [IPC_CHANNELS.ENGINE_RECONNECT_AND_REPIN]: { args: []; result: EngineReconnectResult }
  [IPC_CHANNELS.ENGINE_CONTROL_REQUEST]: {
    args: [req: EngineControlRequest]
    result: EngineControlResponse
  }
  [IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR]: {
    args: []
    result: { canceled: boolean; path: string | null }
  }
  [IPC_CHANNELS.ENGINE_CHECK_CACHE_DIR_ACCESS]: {
    args: [dirPath?: string]
    result: CacheDirAccessStatus
  }
  [IPC_CHANNELS.ENGINE_PREVIEW_CACHE_MIGRATION]: {
    args: [targetDir: string]
    result: CacheDirMigrationPreview
  }
  [IPC_CHANNELS.ENGINE_MIGRATE_CACHE_DIR]: {
    args: [input: CacheDirMigrationInput]
    result: CacheDirMigrationResult
  }
  [IPC_CHANNELS.ENGINE_CANCEL_CACHE_MIGRATION]: {
    args: []
    result: { ok: boolean }
  }
  [IPC_CHANNELS.ENGINE_OPEN_CONSOLE]: {
    args: []
    result: { ok: boolean; error?: string }
  }
  [IPC_CHANNELS.ENGINE_GET_MANAGED_PROXY_STATE]: { args: []; result: ManagedProxyState }
  [IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY]: {
    args: [enabled: boolean]
    result: ManagedProxyState
  }
  [IPC_CHANNELS.ENGINE_REFRESH_SYSTEM_PROXY]: { args: []; result: ManagedProxyState }

  // Navigation & Toolbar Popups
  [IPC_CHANNELS.NAV_TOGGLE_MUTE]: { args: []; result: LayoutState }
  [IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS]: { args: []; result: LayoutState }
  [IPC_CHANNELS.NAV_COPY_CURRENT_URL]: { args: []; result: string }
  [IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU]: {
    args: [anchorX?: number, options?: ToolbarMoreMenuOptions]
    result: void
  }
  [IPC_CHANNELS.TOOLBAR_POPUP_RELOAD_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_POPUP_PROFILE_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_POPUP_USERSCRIPTS_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_POPUP_CUSTOM_EXTENSIONS_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU]: {
    args: [anchorX?: number, anchorY?: number]
    result: void
  }
  [IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU]: {
    args: [payload?: BookmarkPopupMenuPayload]
    result: void
  }
  [IPC_CHANNELS.TOOLBAR_POPUP_WINDOW_OPACITY_MENU]: { args: [anchorX?: number]; result: void }
  [IPC_CHANNELS.TOOLBAR_OPEN_TAB_OVERFLOW]: {
    args: [payload?: TabOverflowOpenPayload]
    result: void
  }

  // Layout
  [IPC_CHANNELS.LAYOUT_GET_STATE]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH]: {
    args: [width: number, options?: { dragging?: boolean }]
    result: LayoutState
  }
  [IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB]: { args: [tab: ActiveRightTab]; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE]: { args: [open: boolean]; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS]: { args: [enabled: boolean]; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION]: {
    args: [mode: GreeTouchEmulationMode | boolean]
    result: LayoutState
  }
  [IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION]: { args: [enabled: boolean]; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM]: { args: [zoomFactor: number]; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_TOGGLE_IMMERSIVE]: { args: []; result: LayoutState }
  [IPC_CHANNELS.LAYOUT_SET_IMMERSIVE_TOOLBAR_REVEALED]: {
    args: [revealed: boolean]
    result: LayoutState
  }
  [IPC_CHANNELS.TOOL_PANEL_CLOSE]: { args: []; result: LayoutState }

  // Companion Window
  [IPC_CHANNELS.COMPANION_OPEN_URL]: { args: [input?: OpenCompanionInput]; result: void }
  [IPC_CHANNELS.COMPANION_CLOSE_ALL]: { args: []; result: void }
  [IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE]: {
    args: []
    result: CompanionTitlebarState | null
  }

  // App Settings & Meta
  [IPC_CHANNELS.APP_GET_META]: { args: []; result: AppMeta }
  [IPC_CHANNELS.APP_GET_GPU_STATUS]: {
    args: [options?: GpuStatusQueryOptions]
    result: GpuStatusSnapshot
  }
  [IPC_CHANNELS.APP_OPEN_REPO]: { args: []; result: { ok: boolean; error?: string } }
  [IPC_CHANNELS.APP_GET_SETTINGS]: { args: []; result: AppSettings }
  [IPC_CHANNELS.APP_COMPLETE_ONBOARDING]: { args: [completed?: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_GAME_ENTRY]: { args: [entry: GameEntryId]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_THEME]: { args: [theme: AppTheme]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_LANGUAGE]: { args: [language: AppLanguage]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_PANEL_FONT_SCALE]: { args: [scale: number]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_UPDATE_BOSS_KEY]: {
    args: [patch: Partial<BossKeyConfig>]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES]: { args: [enabled: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_DEBUG_MODE]: { args: [enabled: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_HOME_PAGE]: { args: [homePage: HomePageConfig]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_COMPANION_START_PAGE]: {
    args: [config: CompanionStartPageConfig]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_USERSCRIPTS_TOOLBAR_BUTTON_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_CUSTOM_EXTENSIONS_TOOLBAR_BUTTON_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_WINDOW_AUTO_SNAP_ENABLED]: { args: [enabled: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_ENABLED]: { args: [enabled: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_TRACKPAD_SWIPE_BACK_DIRECTION]: {
    args: [direction: TrackpadSwipeBackDirection]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_GET_TRACKPAD_SWIPE_SYSTEM_STATUS]: {
    args: []
    result: { systemSwipeBetweenPages: boolean }
  }
  [IPC_CHANNELS.APP_SET_TOOL_PANEL_ATTACHMENT]: {
    args: [mode: ToolPanelAttachmentMode]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_TRIGGER]: {
    args: [mode: ImmersiveToolbarTriggerMode]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_DELAY_MS]: { args: [delayMs: number]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_AREA]: {
    args: [area: ImmersiveHoverArea]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_HOVER_CENTER_ANCHOR]: {
    args: [anchor: ImmersiveHoverCenterAnchor]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_TOOLBAR_HIDE_DELAY_MS]: {
    args: [delayMs: number]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_DRAG_AREA_HEIGHT_PX]: {
    args: [heightPx: number]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_IMMERSIVE_HANDLE_OPACITY]: { args: [opacity: number]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_WINDOW_OPACITY]: { args: [opacity: number]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_WINDOW_OPACITY_ONLY_WHEN_UNFOCUSED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_EXTENSION_IN_GAME_TOAST_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_EXTENSION_DESKTOP_NOTIFICATION_ENABLED]: {
    args: [enabled: boolean]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_ADDRESS_BAR_VISIBLE]: { args: [enabled: boolean]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_ADDRESS_BAR_SEARCH_ENGINE]: {
    args: [engine: AddressBarSearchEngine]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_ADDRESS_BAR_QUICK_SITES]: {
    args: [sites: QuickSiteItem[]]
    result: AppSettings
  }
  [IPC_CHANNELS.APP_SET_TOP_CHROME_TIER]: { args: [tier: TopChromeTier]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_TOP_CHROME_ORDER]: { args: [order: TopChromeOrder]; result: AppSettings }
  [IPC_CHANNELS.APP_SET_TOP_TOOLBAR]: { args: [config: TopToolbarConfig]; result: AppSettings }
  [IPC_CHANNELS.QUICK_SITE_FAVICONS_GET]: {
    args: [payload?: { retryUrls?: unknown }]
    result: QuickSiteFaviconMap
  }

  // Auto-Updater
  [IPC_CHANNELS.UPDATE_GET_STATE]: { args: []; result: UpdateStatusState }
  [IPC_CHANNELS.UPDATE_CHECK]: { args: []; result: UpdateStatusState }
  [IPC_CHANNELS.UPDATE_DOWNLOAD]: { args: []; result: UpdateStatusState }
  [IPC_CHANNELS.UPDATE_CANCEL_DOWNLOAD]: { args: []; result: UpdateStatusState }
  [IPC_CHANNELS.UPDATE_INSTALL]: { args: []; result: { ok: boolean; error?: string } }
  [IPC_CHANNELS.UPDATE_OPEN_DOWNLOADED]: { args: []; result: { ok: boolean; error?: string } }
  [IPC_CHANNELS.UPDATE_REVEAL_DOWNLOADED]: { args: []; result: { ok: boolean; error?: string } }
  [IPC_CHANNELS.UPDATE_COPY_DOWNLOAD_URL]: {
    args: [assetUrl?: string]
    result: { ok: boolean; url?: string; error?: string }
  }
  [IPC_CHANNELS.UPDATE_OPEN_ASSET_URL]: {
    args: [assetUrl?: string]
    result: { ok: boolean; error?: string }
  }
  [IPC_CHANNELS.UPDATE_DISMISS]: { args: []; result: UpdateStatusState }
  [IPC_CHANNELS.UPDATE_SKIP_VERSION]: {
    args: [version?: string | null]
    result: UpdateStatusState
  }
  [IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE]: {
    args: []
    result: { ok: boolean; error?: string }
  }
  [IPC_CHANNELS.UPDATE_OPEN_DIALOG]: { args: []; result: { ok: boolean } }
  [IPC_CHANNELS.UPDATE_DIALOG_GET_SNAPSHOT]: { args: []; result: UpdateDialogSnapshot | null }
  [IPC_CHANNELS.UPDATE_DIALOG_ACTION]: {
    args: [action: UpdateDialogAction, payload?: UpdateDialogActionPayload]
    result: { ok: boolean; url?: string; error?: string }
  }

  // Multi-Profile
  [IPC_CHANNELS.PROFILE_LIST]: { args: []; result: ProfileInfo[] }
  [IPC_CHANNELS.PROFILE_CREATE]: { args: [input: CreateProfileInput]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_RENAME]: { args: [input: RenameProfileInput]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_REORDER]: {
    args: [input: ReorderProfilesInput]
    result: ProfileActionResult
  }
  [IPC_CHANNELS.PROFILE_SET_GAME_ENTRY]: {
    args: [input: SetProfileGameEntryInput]
    result: ProfileActionResult
  }
  [IPC_CHANNELS.PROFILE_DELETE]: { args: [id: string]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_OPEN]: { args: [id: string]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_SWITCH]: { args: [id: string]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_HIBERNATE]: { args: [id: string]; result: ProfileActionResult }
  [IPC_CHANNELS.PROFILE_CLEAR_SESSION]: {
    args: [input: ClearProfileSessionInput]
    result: ClearProfileSessionResult
  }

  // Data Management
  [IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG]: {
    args: [input?: ExportConfigInput]
    result: DataFileActionResult
  }
  [IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG]: {
    args: [input?: ImportConfigInput]
    result: DataFileActionResult
  }
  [IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS]: {
    args: []
    result: ResetBrowserSettingsResult
  }
  [IPC_CHANNELS.DATA_CLEAR_ALL]: {
    args: [input?: ClearAllDataInput]
    result: ClearAllDataResult
  }

  // Docking
  [IPC_CHANNELS.DOCK_GET_STATE]: { args: []; result: DockState }
  [IPC_CHANNELS.DOCK_SET_TOOL_PANEL_MODE]: { args: [mode: WindowDockSide]; result: DockState }
  [IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE]: { args: [mode: WindowDockSide]; result: DockState }
  [IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE]: {
    args: [input: SetProfileDockModeInput]
    result: DockState
  }
  [IPC_CHANNELS.DOCK_SET_COMPANION_MODE]: { args: [mode: WindowDockSide]; result: DockState }

  // Tarou & Extensions
  [IPC_CHANNELS.TAROU_GET_STATUS]: { args: []; result: TarouHostStatus }
  [IPC_CHANNELS.TAROU_SELECT_DIR]: {
    args: []
    result: { canceled: boolean; status: TarouHostStatus }
  }
  [IPC_CHANNELS.TAROU_SET_ENABLED]: { args: [enabled: boolean]; result: TarouHostStatus }
  [IPC_CHANNELS.TAROU_SET_SOUND_ENABLED]: { args: [enabled: boolean]; result: TarouHostStatus }
  [IPC_CHANNELS.TAROU_SET_AUTO_SCALE_ENABLED]: { args: [enabled: boolean]; result: TarouHostStatus }
  [IPC_CHANNELS.TAROU_RELOAD]: { args: []; result: TarouHostStatus }
  [IPC_CHANNELS.TAROU_OPEN_VIEW]: { args: [target: TarouViewTarget]; result: void }
  [IPC_CHANNELS.TAROU_OPEN_ACTION_MENU]: { args: [payload?: TabOverflowOpenPayload]; result: void }
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_GET_SNAPSHOT]: {
    args: []
    result: ExtensionNotificationOverlaySnapshot | null
  }

  // Userscripts
  [IPC_CHANNELS.USERSCRIPTS_GET_STATUS]: { args: []; result: UserscriptHostStatus }
  [IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED]: {
    args: [enabled: boolean, riskAcknowledged?: boolean]
    result: UserscriptActionResult
  }
  [IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED]: {
    args: [enabled: boolean]
    result: UserscriptActionResult
  }
  [IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE]: { args: []; result: ImportUserscriptResult }
  [IPC_CHANNELS.USERSCRIPTS_IMPORT_URL]: { args: [rawUrl: string]; result: ImportUserscriptResult }
  [IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED]: {
    args: [scriptId: string, enabled: boolean]
    result: UserscriptActionResult
  }
  [IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT]: {
    args: [scriptId: string]
    result: UserscriptActionResult
  }
  [IPC_CHANNELS.USERSCRIPTS_RELOAD_ALL]: { args: []; result: UserscriptActionResult }
  [IPC_CHANNELS.USERSCRIPTS_CLEAR_STORAGE]: {
    args: [scriptId: string]
    result: UserscriptActionResult
  }
  [IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT]: {
    args: [scriptId: string]
    result: UserscriptActionResult
  }

  // Custom Extensions
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_GET_STATUS]: { args: []; result: CustomExtensionsHostStatus }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_MASTER_ENABLED]: {
    args: [enabled: boolean, riskAcknowledged?: boolean]
    result: CustomExtensionActionResult
  }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_IMPORT_DIR]: { args: []; result: ImportCustomExtensionResult }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_SET_ENABLED]: {
    args: [id: string, enabled: boolean]
    result: CustomExtensionActionResult
  }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD]: {
    args: [id: string]
    result: CustomExtensionActionResult
  }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_RELOAD_ALL]: { args: []; result: CustomExtensionActionResult }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_REMOVE]: {
    args: [id: string]
    result: CustomExtensionActionResult
  }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_TRIGGER_ACTION]: {
    args: [id: string]
    result: CustomExtensionActionResult
  }
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_OPEN_VIEW]: {
    args: [id: string, target: CustomExtensionViewTarget]
    result: CustomExtensionActionResult
  }

  // Gestures
  [IPC_CHANNELS.GESTURE_GET_CONFIG]: { args: []; result: GestureConfig }
  [IPC_CHANNELS.GESTURE_UPDATE_CONFIG]: {
    args: [patch: Partial<GestureConfig>]
    result: GestureConfig
  }
  [IPC_CHANNELS.GESTURE_RESET_CONFIG]: { args: []; result: GestureConfig }

  // Bookmarks
  [IPC_CHANNELS.BOOKMARK_GET_STATE]: { args: []; result: BookmarkState }
  [IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG]: {
    args: [patch: Partial<BookmarkConfig>]
    result: BookmarkState
  }
  [IPC_CHANNELS.BOOKMARK_SET_LIST]: { args: [list: BookmarkItem[]]; result: BookmarkState }
  [IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS]: { args: []; result: BookmarkState }
  [IPC_CHANNELS.BOOKMARK_IMPORT_JSON]: {
    args: []
    result: { canceled: boolean; result?: BookmarkImportResult; error?: string }
  }
  [IPC_CHANNELS.BOOKMARK_EXPORT_JSON]: {
    args: []
    result: { canceled: boolean; filePath?: string; error?: string }
  }
  [IPC_CHANNELS.BOOKMARK_ACTIVATE_FROM_SHELL]: { args: [index: number]; result: { ok: boolean } }
  [IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION_FROM_SHELL]: {
    args: [index: number]
    result: { ok: boolean }
  }
  [IPC_CHANNELS.BOOKMARK_REORDER_TOP_BAR]: {
    args: [fromIndex: number, toPosition: number]
    result: BookmarkState
  }
  [IPC_CHANNELS.BOOKMARK_OPEN_MANAGER]: { args: [target?: number | 'top-bar']; result: void }

  // Floating Ball
  [IPC_CHANNELS.FLOATING_BALL_GET_STATE]: { args: []; result: FloatingBallState }
  [IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT]: {
    args: []
    result: FloatingBallOverlaySnapshot | null
  }
  [IPC_CHANNELS.FLOATING_BALL_UPDATE_CONFIG]: {
    args: [patch: FloatingBallConfigPatch]
    result: FloatingBallState
  }
  [IPC_CHANNELS.FLOATING_BALL_ADD_BALL]: {
    args: [input?: FloatingBallCreateInput]
    result: FloatingBallState
  }
  [IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL]: {
    args: [ballId: string, patch: FloatingBallItemPatch]
    result: FloatingBallState
  }
  [IPC_CHANNELS.FLOATING_BALL_SET_ICON_IMAGE]: {
    args: [ballId: string, imageBytes: Uint8Array, options?: FloatingBallSetIconImageOptions]
    result: FloatingBallSetIconImageResult
  }
  [IPC_CHANNELS.FLOATING_BALL_REMOVE_BALL]: { args: [ballId: string]; result: FloatingBallState }
  [IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL]: {
    args: [ballId: string]
    result: FloatingBallSaveResult
  }
  [IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED]: {
    args: [ballId: string]
    result: FloatingBallNavigateResult
  }
  [IPC_CHANNELS.FLOATING_BALL_CLEAR_SAVED_URL]: {
    args: [ballId: string]
    result: FloatingBallState
  }
  [IPC_CHANNELS.FLOATING_BALL_RESET_POSITION]: {
    args: [ballId: string]
    result: FloatingBallState
  }
  [IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_CONTEXT_MENU]: {
    args: [ballId: string, anchorX?: number]
    result: void
  }
  [IPC_CHANNELS.FLOATING_BALL_POPUP_TOOLBAR_OVERFLOW_MENU]: {
    args: [ballIds: string[], anchorX?: number]
    result: void
  }

  // Diagnostics
  [IPC_CHANNELS.DIAGNOSTICS_GET_SNAPSHOT]: { args: []; result: DiagnosticsSnapshot | null }
  [IPC_CHANNELS.DIAGNOSTICS_SAVE_REPORT]: { args: []; result: DiagnosticsSaveResult }
  [IPC_CHANNELS.DIAGNOSTICS_COPY_REPORT]: { args: []; result: boolean }
  [IPC_CHANNELS.DIAGNOSTICS_OPEN_GAME_DEVTOOLS]: { args: []; result: boolean }

  // Downloads
  [IPC_CHANNELS.DOWNLOADS_GET_LIST]: { args: []; result: DownloadItemInfo[] }
  [IPC_CHANNELS.DOWNLOADS_CANCEL]: { args: [id: string]; result: boolean }
  [IPC_CHANNELS.DOWNLOADS_OPEN_FILE]: { args: [id: string]; result: boolean }
  [IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER]: { args: [id: string]; result: boolean }
  [IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED]: { args: []; result: DownloadItemInfo[] }
  [IPC_CHANNELS.DOWNLOADS_POPUP_MENU]: { args: [anchorX?: number]; result: void }
}

/**
 * End-to-end typed contract for fire-and-forget (`ipcMain.on` / `ipcRenderer.send`) channels.
 */
export interface IpcSendContract {
  [IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE]: [active: unknown]
  [IPC_CHANNELS.NAV_GO]: [url: string]
  [IPC_CHANNELS.NAV_BACK]: []
  [IPC_CHANNELS.NAV_RELOAD]: []
  [IPC_CHANNELS.NAV_HARD_RELOAD]: []
  [IPC_CHANNELS.NAV_FOCUS_GAME_VIEW]: []
  [IPC_CHANNELS.NAV_SET_ADDRESS_BAR_FOCUSED]: [focused: boolean]
  [IPC_CHANNELS.TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE]: [available?: unknown]
  [IPC_CHANNELS.TAB_OVERFLOW_SELECT]: [id?: unknown]
  [IPC_CHANNELS.TAB_OVERFLOW_CLOSE]: []
  [IPC_CHANNELS.TOOLBAR_PREWARM_BOOKMARK_OVERFLOW]: []
  [IPC_CHANNELS.TOOLBAR_SYNC_BOOKMARK_OVERFLOW]: [overflowBookmarkIndices?: unknown]
  [IPC_CHANNELS.BOOKMARK_OVERFLOW_ACTION]: [action?: unknown]
  [IPC_CHANNELS.BOOKMARK_OVERFLOW_RESIZE]: [height?: unknown]
  [IPC_CHANNELS.BOOKMARK_OVERFLOW_READY]: [seq?: unknown]
  [IPC_CHANNELS.BOOKMARK_OVERFLOW_CLOSE]: []
  [IPC_CHANNELS.LAYOUT_TOP_CHROME_DRAG_PREVIEW]: [
    payload?: { extraHeight?: number | null; animateBack?: boolean },
  ]
  [IPC_CHANNELS.WINDOW_MINIMIZE]: []
  [IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE]: []
  [IPC_CHANNELS.WINDOW_CLOSE]: []
  [IPC_CHANNELS.WINDOW_DRAG_START]: []
  [IPC_CHANNELS.WINDOW_DRAG_MOVE]: []
  [IPC_CHANNELS.WINDOW_DRAG_END]: []
  [IPC_CHANNELS.TOOL_PANEL_MINIMIZE]: []
  [IPC_CHANNELS.GAME_METRICS_CHANGED]: [rawMetrics: unknown]
  [IPC_CHANNELS.COMPANION_TITLEBAR_ACTION]: [payload: CompanionTitlebarActionPayload]
  [IPC_CHANNELS.TOP_TOAST_SET_INTERACTIVE]: [interactive: boolean]
  [IPC_CHANNELS.TOP_TOAST_SET_HOVER]: [hovered: boolean]
  [IPC_CHANNELS.TOP_TOAST_ACTION]: [actionId: string]
  [IPC_CHANNELS.IMMERSIVE_HANDLE_CLICK]: []
  [IPC_CHANNELS.IMMERSIVE_HANDLE_SET_INTERACTIVE]: [interactive: boolean]
  [IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_START]: [source: ImmersiveHandleDragSource]
  [IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_MOVE]: []
  [IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_END]: [canceled?: boolean]
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_DISMISS]: [id: string]
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_CLICK]: [id: string]
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_HOVER]: [id: string | null]
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_INTERACTIVE]: [interactive: boolean]
  [IPC_CHANNELS.GESTURE_POINTER_EVENT]: [phase: GesturePointerPhase]
  [IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX]: [index: number]
  [IPC_CHANNELS.BOOKMARK_OPEN_IN_COMPANION]: [index: number]
  [IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX]: [index: number | null]
  [IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE]: [interactive: boolean]
  [IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU]: [index: number | null]
  [IPC_CHANNELS.BOOKMARK_HOVER_BIND_MOUSE]: [payload: { index: number | null; keymap: string }]
  [IPC_CHANNELS.BOOKMARK_MOUSE_INPUT]: [payload: MouseButtonInput]
  [IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED]: [focused: boolean]
  [IPC_CHANNELS.GAME_RAID_ID_INPUT_CLICKED]: []
  [IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION]: [ballId: string, position: FloatingBallPosition]
  [IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE]: [interactive: boolean]
  [IPC_CHANNELS.FLOATING_BALL_SET_INTERACTION_ACTIVE]: [active: boolean]
  [IPC_CHANNELS.FLOATING_BALL_NATIVE_DRAG]: [payload: unknown]
  [IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU]: [ballId: string]
  [IPC_CHANNELS.DIAGNOSTICS_REPORT_STALL]: [payload: DiagnosticsStallReport]
}

/**
 * End-to-end typed contract for main -> renderer push (`webContents.send`) channels.
 */
export interface IpcPushContract {
  [IPC_CHANNELS.ENGINE_INFO_CHANGED]: [info: EngineInfo]
  [IPC_CHANNELS.ENGINE_MANAGED_PROXY_CHANGED]: [state: ManagedProxyState]
  [IPC_CHANNELS.ENGINE_SSE_STATUS]: [payload: Record<string, unknown>]
  [IPC_CHANNELS.ENGINE_SSE_LOGS]: [entries: LogEntry[]]
  [IPC_CHANNELS.ENGINE_CACHE_MIGRATION_PROGRESS]: [progress: CacheDirMigrationProgress]
  [IPC_CHANNELS.NAV_FOCUS_ADDRESS_BAR]: []
  [IPC_CHANNELS.TAB_OVERFLOW_RENDER]: [payload: unknown]
  [IPC_CHANNELS.BOOKMARK_OVERFLOW_RENDER]: [payload: unknown]
  [IPC_CHANNELS.GAME_STATE_CHANGED]: [state: LayoutState]
  [IPC_CHANNELS.LAYOUT_TOP_CHROME_MOTION]: [payload: TopChromeMotionPayload]
  [IPC_CHANNELS.WINDOW_MAX_BUTTON_STATE]: [state: { hovered: boolean; active: boolean }]
  [IPC_CHANNELS.COMPANION_TITLEBAR_STATE]: [state: CompanionTitlebarState]
  [IPC_CHANNELS.COMPANION_TITLEBAR_MAX_BUTTON_STATE]: [state: CompanionTitlebarMaxButtonState]
  [IPC_CHANNELS.COMPANION_TITLEBAR_FOCUS_ADDRESS_BAR]: []
  [IPC_CHANNELS.COMPANION_TITLEBAR_TOP_CHROME_MOTION]: [payload: TopChromeMotionPayload]
  [IPC_CHANNELS.APP_SETTINGS_CHANGED]: [settings: AppSettings]
  [IPC_CHANNELS.QUICK_SITE_FAVICONS_CHANGED]: [favicons: QuickSiteFaviconMap]
  [IPC_CHANNELS.UPDATE_STATE_CHANGED]: [state: UpdateStatusState]
  [IPC_CHANNELS.UPDATE_DIALOG_SNAPSHOT]: [snapshot: UpdateDialogSnapshot]
  [IPC_CHANNELS.PROFILE_LIST_CHANGED]: [profiles: ProfileInfo[]]
  [IPC_CHANNELS.DOCK_STATE_CHANGED]: [state: DockState]
  [IPC_CHANNELS.TAROU_STATUS_CHANGED]: [status: TarouHostStatus]
  [IPC_CHANNELS.TAROU_NOTIFICATION]: [payload: { title: string; message: string } | null]
  [IPC_CHANNELS.TOP_TOAST_STATE]: [state: TopToastOverlayState]
  [IPC_CHANNELS.IMMERSIVE_HANDLE_STATE]: [state: ImmersiveHandleOverlayState]
  [IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_ENDED]: []
  [IPC_CHANNELS.EXTENSION_NOTIFICATION_SNAPSHOT]: [
    snapshot: ExtensionNotificationOverlaySnapshot,
  ]
  [IPC_CHANNELS.USERSCRIPTS_STATUS_CHANGED]: [status: UserscriptHostStatus]
  [IPC_CHANNELS.EXPERIMENTAL_FOCUS_SECTION]: [section: ExperimentalSectionId]
  [IPC_CHANNELS.CUSTOM_EXTENSIONS_STATUS_CHANGED]: [status: CustomExtensionsHostStatus]
  [IPC_CHANNELS.GESTURE_CONFIG_CHANGED]: [config: GestureConfig]
  [IPC_CHANNELS.GESTURE_OVERLAY_FRAME]: [frame: GestureOverlayFrame]
  [IPC_CHANNELS.BOOKMARK_STATE_CHANGED]: [state: BookmarkState]
  [IPC_CHANNELS.BOOKMARK_OVERLAY_CURSOR]: [
    payload: { type: 'move'; x: number; y: number } | { type: 'leave' },
  ]
  [IPC_CHANNELS.BOOKMARK_OPEN_MANAGER]: [editIndex?: number | 'top-bar']
  [IPC_CHANNELS.FLOATING_BALL_STATE_CHANGED]: [state: FloatingBallState]
  [IPC_CHANNELS.FLOATING_BALL_OVERLAY_SNAPSHOT]: [snapshot: FloatingBallOverlaySnapshot]
  [IPC_CHANNELS.DIAGNOSTICS_ENTRY]: [payload: DiagnosticsEntry | DiagnosticsEntry[]]
  [IPC_CHANNELS.DOWNLOADS_CHANGED]: [items: DownloadItemInfo[]]
}

export type IpcInvokeChannel = keyof IpcInvokeContract
export type IpcSendChannel = keyof IpcSendContract
export type IpcPushChannel = keyof IpcPushContract

type PushPolicyChannels = {
  [C in IpcChannel]: (typeof IPC_CHANNEL_SENDER_POLICY)[C] extends 'push' ? C : never
}[IpcChannel]

// Compile-time invariants: every channel in `IPC_CHANNELS` belongs to exactly one contract,
// and push-policy channels stay strictly inside `IpcPushContract`.
type _AssertAllChannelsCovered =
  Exclude<IpcChannel, IpcInvokeChannel | IpcSendChannel | IpcPushChannel> extends never ? true : never
type _AssertDisjointInvokeSend =
  Extract<IpcInvokeChannel, IpcSendChannel> extends never ? true : never
type _AssertDisjointInvokePush = Exclude<
  Extract<IpcInvokeChannel, IpcPushChannel>,
  typeof IPC_CHANNELS.BOOKMARK_OPEN_MANAGER
> extends never
  ? true
  : never
type _AssertDisjointSendPush =
  Extract<IpcSendChannel, IpcPushChannel> extends never ? true : never
type _AssertPushPolicyExact =
  Exclude<PushPolicyChannels, IpcPushChannel> | Exclude<IpcPushChannel, PushPolicyChannels> extends never
    ? true
    : never

const _ipcContractCheck: [
  _AssertAllChannelsCovered,
  _AssertDisjointInvokeSend,
  _AssertDisjointInvokePush,
  _AssertDisjointSendPush,
  _AssertPushPolicyExact,
  IpcSenderPolicy,
] = [true, true, true, true, true, 'shell']
void _ipcContractCheck
