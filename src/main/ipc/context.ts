import type { BaseWindow, MenuItemConstructorOptions, WebContents } from 'electron'
import type { StartupDisableDirectCompositionResolution } from '../startupDisplaySwitches'
import type {
  FeedbackEnvironmentInput,
  FeedbackExportDiagnosticsResult,
} from '@shared/feedback'
import type { UserscriptMenuCommand } from '@shared/userscripts'
import type {
  CacheDirRiskInfo,
  DockState,
  EngineReconnectResult,
  GpuStatusQueryOptions,
  GpuStatusSnapshot,
  ProfileActionResult,
  SetProfileDockModeInput,
} from '@shared/types'
import type {
  CacheDirAccessProbeResult,
  CacheDirReadWriteValidationResult,
} from '../cacheDirSafety'
import type { AppSettingsManager } from '../appSettingsManager'
import type { BookmarkManager } from '../bookmarkManager'
import type { AuditHttpCacheSyncTracker } from '../browserHttpCache'
import type { CacheDirMigrationService } from '../cacheDirMigration'
import type { DataManagementService } from '../dataManagementService'
import type { DiagnosticsSink } from '../diagnostics'
import type { EngineManager } from '../engineManager'
import type { ExtensionNotificationOverlay } from '../extensionNotificationOverlay'
import type { GestureManager } from '../gestureManager'
import type { ManagedProxyManager } from '../managedProxyManager'
import type { ProfileManager } from '../profileManager'
import type { ProfileRuntime } from '../profileRuntime'
import type { QuickSiteFaviconService } from '../quickSiteFaviconService'
import type { RaidIdAutoPaster } from '../raidIdAutoPaste'
import type { BookmarkOverflowMenuWindow } from '../bookmarkOverflowMenuWindow'
import type { TabOverflowMenuWindow } from '../tabOverflowMenuWindow'
import type { UpdateDialogWindow } from '../updateDialogWindow'
import type { UpdaterManager } from '../updaterManager'

export interface RuntimeCoordinator {
  getPrimaryRuntime: () => ProfileRuntime | null
  getRuntime: (profileId: string) => ProfileRuntime | null
  listRuntimes: () => ProfileRuntime[]
  resolveRuntimeBySender: (sender: WebContents) => ProfileRuntime | null
  openProfile: (profileId: string) => Promise<ProfileActionResult>
  switchProfile: (
    profileId: string,
    senderRuntime: ProfileRuntime | null,
  ) => Promise<ProfileActionResult>
  setProfileDockMode: (
    input: SetProfileDockModeInput,
    senderRuntime: ProfileRuntime | null,
  ) => DockState
  getEffectiveDockState: (senderRuntime: ProfileRuntime | null) => DockState
  hibernateProfile?: (
    profileId: string,
    senderRuntime: ProfileRuntime | null,
  ) => Promise<ProfileActionResult>
}

export interface IpcBridgeDeps {
  engineManager: EngineManager
  managedProxyManager: ManagedProxyManager
  appSettingsManager: AppSettingsManager
  profileManager: ProfileManager
  bookmarkManager: BookmarkManager
  gestureManager: GestureManager
  quickSiteFaviconService?: QuickSiteFaviconService | null
  dataManagementService?: DataManagementService | null
  cacheDirMigrationService?: CacheDirMigrationService | null
  extensionNotificationOverlay?: ExtensionNotificationOverlay | null
  updateDialogWindow?: UpdateDialogWindow | null
  updaterManager?: UpdaterManager | null
  coordinator: RuntimeCoordinator
  diagnosticsSink?: DiagnosticsSink
  getFeedbackEnvironment?: (
    senderWindow: BaseWindow | null,
    senderRuntime: ProfileRuntime | null,
  ) => FeedbackEnvironmentInput
  exportDiagnosticsReport?: (
    senderWindow: BaseWindow | null,
  ) => Promise<FeedbackExportDiagnosticsResult>
  reconnectEngineAndRepin?: (reason?: string) => Promise<EngineReconnectResult>
  getGpuStatus?: (options?: GpuStatusQueryOptions) => Promise<GpuStatusSnapshot>
  getDirectCompositionStartupState?: () => Pick<
    StartupDisableDirectCompositionResolution,
    'effectiveDisabled' | 'overriddenByCli'
  >
  onRestartApp?: () => void | Promise<void>
  onSseStatusObserved?: (payload: unknown) => void
  assessCacheDirRisk?: (dirPath: string) => CacheDirRiskInfo | null
  validateCacheDirReadWrite?: (dirPath: string) => CacheDirReadWriteValidationResult
  probeCacheDirAccess?: (dirPath: string) => CacheDirAccessProbeResult
}

export interface IpcContext {
  readonly engineManager: EngineManager
  readonly managedProxyManager: ManagedProxyManager
  readonly appSettingsManager: AppSettingsManager
  readonly profileManager: ProfileManager
  readonly bookmarkManager: BookmarkManager
  readonly gestureManager: GestureManager
  readonly quickSiteFaviconService: QuickSiteFaviconService | null
  readonly dataManagementService: DataManagementService | null
  readonly cacheDirMigrationService: CacheDirMigrationService | null
  readonly extensionNotificationOverlay: ExtensionNotificationOverlay | null
  readonly updateDialogWindow: UpdateDialogWindow | null
  readonly updaterManager: UpdaterManager | null
  readonly coordinator: RuntimeCoordinator
  readonly diagnosticsSink?: DiagnosticsSink
  readonly getFeedbackEnvironment?: (
    senderWindow: BaseWindow | null,
    senderRuntime: ProfileRuntime | null,
  ) => FeedbackEnvironmentInput
  readonly exportDiagnosticsReport?: (
    senderWindow: BaseWindow | null,
  ) => Promise<FeedbackExportDiagnosticsResult>
  readonly reconnectEngineAndRepin?: (reason?: string) => Promise<EngineReconnectResult>
  readonly getGpuStatus?: (options?: GpuStatusQueryOptions) => Promise<GpuStatusSnapshot>
  readonly getDirectCompositionStartupState?: () => Pick<
    StartupDisableDirectCompositionResolution,
    'effectiveDisabled' | 'overriddenByCli'
  >
  readonly onRestartApp?: () => void | Promise<void>
  readonly assessCacheDirRisk?: (dirPath: string) => CacheDirRiskInfo | null
  readonly validateCacheDirReadWrite?: (dirPath: string) => CacheDirReadWriteValidationResult
  readonly probeCacheDirAccess?: (dirPath: string) => CacheDirAccessProbeResult
  readonly tabOverflowMenu: TabOverflowMenuWindow
  readonly bookmarkOverflowMenu: BookmarkOverflowMenuWindow
  readonly raidIdAutoPaster: RaidIdAutoPaster
  readonly auditHttpCacheTracker?: AuditHttpCacheSyncTracker
  clearGamePartitionsHttpCache?(reason: string): Promise<unknown>
  resolveRuntime(sender: WebContents): ProfileRuntime | null
  resolveShellRuntime(sender: WebContents): ProfileRuntime | null
  resolveSenderWindow(sender: WebContents, runtime: ProfileRuntime): BaseWindow | null
  resolveSenderContentOffset?(sender: WebContents, runtime: ProfileRuntime): { x: number; y: number }
  isShellSender(sender: WebContents): boolean
  isRaidIdGameSender(sender: WebContents): boolean
  readAppVersion(): string
  t(key: string, params?: Record<string, string | number>): string
  buildProfileMenuTemplate(runtime: ProfileRuntime): MenuItemConstructorOptions[]
  buildUserscriptMenuTemplate(
    runtime: ProfileRuntime,
    commands: UserscriptMenuCommand[],
  ): MenuItemConstructorOptions[]
  buildToolbarUserscriptsMenuTemplate(runtime: ProfileRuntime): MenuItemConstructorOptions[]
  buildToolbarCustomExtensionsMenuTemplate(runtime: ProfileRuntime): MenuItemConstructorOptions[]
  buildDownloadsMenuTemplate(runtime: ProfileRuntime): MenuItemConstructorOptions[]
  setLogStreamActive(sender: WebContents, active: boolean): void
}
