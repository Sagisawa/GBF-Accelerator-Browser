import type { BookmarkExportPayload } from './bookmarks'
import type { FloatingBallState } from './floatingBall'
import type { GestureConfig } from './gestures'
import type {
  ActiveRightTab,
  AddressBarSearchEngine,
  AppLanguage,
  AppTheme,
  BossKeyConfig,
  CompanionStartPageConfig,
  GameEntryId,
  ImmersiveHoverArea,
  ImmersiveToolbarTriggerMode,
  QuickSiteItem,
  ToolPanelAttachmentMode,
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
  skipRaidAnimCss: boolean
  greeTouchEmulation?: boolean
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
  ram_limit_mb?: number
  enable_prefetch?: boolean
  warmup_on_start?: boolean
  shimakaze_compat?: boolean
  verify_upstream_tls?: boolean
}

export interface AccountProfileLayoutSnapshot {
  rightWidth?: number
  activeTab?: ActiveRightTab
  rightCollapsed?: boolean
  mobageBarVisible?: boolean
  gbfSubmenuVisible?: boolean
  skipRaidAnimCss?: boolean
  greeTouchEmulation?: boolean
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
    keepRunningInBackground?: boolean
    bossKey: BossKeyConfig
    autoCheckUpdates?: boolean
    tarouToolbarButtonEnabled?: boolean
    userscriptsToolbarButtonEnabled?: boolean
    customExtensionsToolbarButtonEnabled?: boolean
    overlayPersistentWhenUnfocused?: boolean
    raidIdAutoPasteEnabled?: boolean
    trackpadSwipeEnabled?: boolean
    trackpadSwipeBackDirection?: 'left' | 'right'
    toolPanelAttachment?: ToolPanelAttachmentMode
    immersiveToolbarTrigger?: ImmersiveToolbarTriggerMode
    immersiveHoverDelayMs?: number
    immersiveHoverArea?: ImmersiveHoverArea
    immersiveDragAreaHeightPx?: number
    immersiveHandleOpacity?: number
    extensionInGameToastEnabled?: boolean
    extensionDesktopNotificationEnabled?: boolean
    addressBarVisible?: boolean
    addressBarSearchEngine?: AddressBarSearchEngine
    addressBarQuickSites?: QuickSiteItem[]
    companionStartPage?: CompanionStartPageConfig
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
