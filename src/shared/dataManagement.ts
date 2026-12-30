import type { BookmarkExportPayload } from './bookmarks'
import type { FloatingBallState } from './floatingBall'
import type { GestureConfig } from './gestures'
import type { TopToolbarConfig } from './toolbar'
import type {
  ActiveRightTab,
  AddressBarSearchEngine,
  AppLanguage,
  AppTheme,
  BossKeyConfig,
  CompanionStartPageConfig,
  GameEntryId,
  GreeTouchEmulationMode,
  HomePageConfig,
  ImmersiveHoverArea,
  ImmersiveHoverCenterAnchor,
  ImmersiveToolbarTriggerMode,
  QuickSiteItem,
  ToolPanelAttachmentMode,
  TopChromeOrder,
  TopChromeTier,
  WindowDockSide,
} from './types'

export const BROWSER_CONFIG_BUNDLE_FORMAT = 'gbf-accel-browser-config' as const
export const ACCOUNTS_CONFIG_BUNDLE_FORMAT = 'gbf-accel-accounts-config' as const
export const DATA_BUNDLE_VERSION = 1 as const

export interface BrowserLayoutSnapshot {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  isMuted?: boolean
  skipRaidAnimCss: boolean
  greeTouchEmulation?: GreeTouchEmulationMode
  greeFocusEmulation?: boolean
  gameZoomFactor: number
  alwaysOnTop: boolean
  immersiveMode?: boolean
}

export interface BrowserDockModesSnapshot {
  toolPanelMode?: WindowDockSide
  tarouPopupMode: WindowDockSide
  profileWindowMode: WindowDockSide
  companionMode: WindowDockSide
}

export interface EnginePolicySnapshot {
  upstream_proxy?: string
  direct_mode?: boolean
  enable_ram_cache?: boolean
  /** Real Go engine field. `ram_limit_mb` is the pre-rename name and only read for old backups. */
  ram_cache_max_mb?: number
  enable_prefetch?: boolean
  /** Real Go engine field; `warmup_on_start` is the legacy export key. */
  enable_ram_warmup?: boolean
  /** Real Go engine field; `shimakaze_compat` is the legacy export key. */
  shimakaze_mode?: boolean
  verify_upstream_tls?: boolean
  /** @deprecated Legacy export key, kept readable so old backups still import. */
  ram_limit_mb?: number
  /** @deprecated Legacy export key, kept readable so old backups still import. */
  warmup_on_start?: boolean
  /** @deprecated Legacy export key, kept readable so old backups still import. */
  shimakaze_compat?: boolean
}

export interface AccountProfileLayoutSnapshot {
  rightWidth?: number
  activeTab?: ActiveRightTab
  rightCollapsed?: boolean
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  isMuted?: boolean
  skipRaidAnimCss?: boolean
  greeTouchEmulation?: GreeTouchEmulationMode
  greeFocusEmulation?: boolean
  gameZoomFactor?: number
  alwaysOnTop?: boolean
  immersiveMode?: boolean
}

export interface AccountProfileConfigEntry {
  id: string
  isDefault: boolean
  name: string
  color: string
  gameEntry?: GameEntryId
  dockSide?: WindowDockSide
  tarouSoundEnabled?: boolean
  tarouAutoScaleEnabled?: boolean
  floatingBall?: FloatingBallState
  layout?: AccountProfileLayoutSnapshot
}

export interface BrowserConfigBundle {
  format: typeof BROWSER_CONFIG_BUNDLE_FORMAT
  version: typeof DATA_BUNDLE_VERSION
  exportedAt: string
  appSettings: {
    gameEntry: GameEntryId
    theme: AppTheme
    language: AppLanguage
    panelFontScale?: number
    keepRunningInBackground?: boolean
    bossKey: BossKeyConfig
    autoCheckUpdates?: boolean
    tarouToolbarButtonEnabled?: boolean
    userscriptsToolbarButtonEnabled?: boolean
    customExtensionsToolbarButtonEnabled?: boolean
    topToolbar?: TopToolbarConfig
    overlayPersistentWhenUnfocused?: boolean
    windowAutoSnapEnabled?: boolean
    raidIdAutoPasteEnabled?: boolean
    trackpadSwipeEnabled?: boolean
    trackpadSwipeBackDirection?: 'left' | 'right'
    toolPanelAttachment?: ToolPanelAttachmentMode
    immersiveToolbarTrigger?: ImmersiveToolbarTriggerMode
    immersiveHoverDelayMs?: number
    immersiveHoverArea?: ImmersiveHoverArea
    immersiveHoverCenterAnchor?: ImmersiveHoverCenterAnchor
    immersiveToolbarHideDelayMs?: number
    immersiveDragAreaHeightPx?: number
    immersiveHandleOpacity?: number
    windowOpacity?: number
    windowOpacityOnlyWhenUnfocused?: boolean
    extensionInGameToastEnabled?: boolean
    extensionDesktopNotificationEnabled?: boolean
    addressBarVisible?: boolean
    addressBarSearchEngine?: AddressBarSearchEngine
    addressBarQuickSites?: QuickSiteItem[]
    topChromeTier?: TopChromeTier
    topChromeOrder?: TopChromeOrder
    companionStartPage?: CompanionStartPageConfig
    homePage?: HomePageConfig
  }
  bookmarks: BookmarkExportPayload
  gestures: GestureConfig
  dockModes: BrowserDockModesSnapshot
  primaryLayout: BrowserLayoutSnapshot
  floatingBall: FloatingBallState
  managedProxy: {
    followSystemProxy: boolean
  }
  enginePolicy?: EnginePolicySnapshot
  accounts?: AccountProfileConfigEntry[]
}

export interface AccountsConfigBundle {
  format: typeof ACCOUNTS_CONFIG_BUNDLE_FORMAT
  version: typeof DATA_BUNDLE_VERSION
  exportedAt: string
  accounts: AccountProfileConfigEntry[]
}

export interface ExportConfigInput {
  includeAccounts?: boolean
}

export interface ImportConfigInput {
  includeAccounts?: boolean
}

export interface ClearProfileSessionInput {
  profileId: string
  includeExtensionData?: boolean
}

export interface ClearProfileSessionResult {
  ok: boolean
  profileId: string
  reloaded?: boolean
  error?: string
}

export interface DataFileActionResult {
  ok: boolean
  canceled?: boolean
  filePath?: string
  backupPath?: string
  accountsAdded?: number
  accountsUpdated?: number
  accountsSkipped?: number
  warnings?: string[]
  error?: string
}

export interface ResetBrowserSettingsResult {
  ok: boolean
  backupPath?: string
  warnings?: string[]
  error?: string
}

export interface ClearAllDataInput {
  clearEngineDiskCache?: boolean
  resetTarouHost?: boolean
}

export interface ClearAllDataResult {
  ok: boolean
  backupPath?: string
  warnings?: string[]
  engineCacheCleared?: boolean
  error?: string
}
