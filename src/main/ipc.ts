import path from 'node:path'
import { app, BrowserWindow, type BaseWindow, type WebContents } from 'electron'
import { translate } from '@shared/i18n'
import { readCachedAppVersion } from './appVersion'
import type { ProfileRuntime } from './profileRuntime'
import { BookmarkOverflowMenuWindow } from './bookmarkOverflowMenuWindow'
import {
  AuditHttpCacheSyncTracker,
  clearGamePartitionsHttpCache,
} from './browserHttpCache'
import { RaidIdAutoPaster } from './raidIdAutoPaste'
import { TabOverflowMenuWindow } from './tabOverflowMenuWindow'
import type { IpcBridgeDeps, IpcContext, RuntimeCoordinator } from './ipc/context'
import { registerEngineIpc, SseStreamController } from './ipc/engineIpc'
import {
  buildToolbarCustomExtensionsMenuTemplate,
  buildToolbarUserscriptsMenuTemplate,
  buildUserscriptMenuTemplate,
  registerExtensionIpc,
} from './ipc/extensionIpc'
import { registerFeedbackIpc } from './ipc/feedbackIpc'
import { registerLayoutNavIpc } from './ipc/layoutNavIpc'
import { buildProfileMenuTemplate, registerProfileIpc } from './ipc/profileIpc'
import { registerSystemIpc } from './ipc/systemIpc'
import { buildDownloadsMenuTemplate, registerToolsIpc } from './ipc/toolsIpc'

export type { IpcBridgeDeps, RuntimeCoordinator }

export class IpcBridge {
  private readonly tabOverflowMenu: TabOverflowMenuWindow
  private readonly bookmarkOverflowMenu: BookmarkOverflowMenuWindow
  private readonly raidIdAutoPaster = new RaidIdAutoPaster()
  private readonly auditHttpCacheTracker = new AuditHttpCacheSyncTracker()
  private readonly sseController: SseStreamController
  private readonly ctx: IpcContext
  private cachedAppVersion: string | null = null

  constructor(deps: IpcBridgeDeps) {
    this.tabOverflowMenu = new TabOverflowMenuWindow({
      preloadDir: path.join(__dirname, '../preload'),
      rendererDir: path.join(__dirname, '../renderer'),
    })
    this.bookmarkOverflowMenu = new BookmarkOverflowMenuWindow({
      preloadDir: path.join(__dirname, '../preload'),
      rendererDir: path.join(__dirname, '../renderer'),
    })
    this.sseController = new SseStreamController({
      engineManager: deps.engineManager,
      coordinator: deps.coordinator,
      diagnosticsSink: deps.diagnosticsSink,
      onStatusPayload: (payload) => {
        deps.onSseStatusObserved?.(payload)
        const decision = this.auditHttpCacheTracker.onSseStatus(payload)
        if (decision.shouldClear) {
          void this.clearAllGameHttpCaches(decision.reason)
        }
      },
    })
    deps.profileManager.setGetLanguage?.(() => deps.appSettingsManager.getSettings().language)

    this.ctx = {
      engineManager: deps.engineManager,
      managedProxyManager: deps.managedProxyManager,
      appSettingsManager: deps.appSettingsManager,
      profileManager: deps.profileManager,
      bookmarkManager: deps.bookmarkManager,
      gestureManager: deps.gestureManager,
      quickSiteFaviconService: deps.quickSiteFaviconService ?? null,
      dataManagementService: deps.dataManagementService ?? null,
      cacheDirMigrationService: deps.cacheDirMigrationService ?? null,
      extensionNotificationOverlay: deps.extensionNotificationOverlay ?? null,
      updateDialogWindow: deps.updateDialogWindow ?? null,
      updaterManager: deps.updaterManager ?? null,
      coordinator: deps.coordinator,
      diagnosticsSink: deps.diagnosticsSink,
      getFeedbackEnvironment: deps.getFeedbackEnvironment,
      exportDiagnosticsReport: deps.exportDiagnosticsReport,
      reconnectEngineAndRepin: deps.reconnectEngineAndRepin,
      getGpuStatus: deps.getGpuStatus,
      getDirectCompositionStartupState: deps.getDirectCompositionStartupState,
      onRestartApp: deps.onRestartApp,
      assessCacheDirRisk: deps.assessCacheDirRisk,
      validateCacheDirReadWrite: deps.validateCacheDirReadWrite,
      probeCacheDirAccess: deps.probeCacheDirAccess,
      tabOverflowMenu: this.tabOverflowMenu,
      bookmarkOverflowMenu: this.bookmarkOverflowMenu,
      raidIdAutoPaster: this.raidIdAutoPaster,
      auditHttpCacheTracker: this.auditHttpCacheTracker,
      clearGamePartitionsHttpCache: (reason) => this.clearAllGameHttpCaches(reason),
      resolveRuntime: (sender) => deps.coordinator.resolveRuntimeBySender(sender),
      resolveShellRuntime: (sender) => this.resolveShellRuntime(sender),
      resolveSenderWindow: (sender, runtime) => this.resolveSenderWindow(sender, runtime),
      resolveSenderContentOffset: (sender, runtime) =>
        this.resolveSenderContentOffset(sender, runtime),
      isShellSender: (sender) => this.resolveShellRuntime(sender) !== null,
      isRaidIdGameSender: (sender) => this.isRaidIdGameSender(sender),
      readAppVersion: () => this.readAppVersion(),
      t: (key, params) => translate(deps.appSettingsManager.getSettings().language, key, params),
      buildProfileMenuTemplate: (runtime) => buildProfileMenuTemplate(this.ctx, runtime),
      buildUserscriptMenuTemplate: (runtime, commands) =>
        buildUserscriptMenuTemplate(runtime, commands),
      buildToolbarUserscriptsMenuTemplate: (runtime) =>
        buildToolbarUserscriptsMenuTemplate(this.ctx, runtime),
      buildToolbarCustomExtensionsMenuTemplate: (runtime) =>
        buildToolbarCustomExtensionsMenuTemplate(this.ctx, runtime),
      buildDownloadsMenuTemplate: (runtime) => buildDownloadsMenuTemplate(this.ctx, runtime),
      setLogStreamActive: (sender, active) => this.sseController.setLogStreamActive(sender, active),
    }
  }

  private clearAllGameHttpCaches(reason: string): Promise<unknown> {
    return clearGamePartitionsHttpCache({
      runtimes: this.ctx.coordinator.listRuntimes(),
      profiles: this.ctx.profileManager?.listProfiles?.() ?? [],
      diagnosticsSink: this.ctx.diagnosticsSink,
      reason,
    })
  }

  private resolveShellRuntime(sender: WebContents): ProfileRuntime | null {
    for (const runtime of this.ctx.coordinator.listRuntimes()) {
      if (
        runtime.windowManager?.getShellWebContents?.() === sender ||
        runtime.windowManager?.getInlineToolPanelWebContents?.() === sender ||
        runtime.toolPanelWindow?.getWebContents?.() === sender
      ) {
        return runtime
      }
    }
    return null
  }

  private resolveSenderContentOffset(
    sender: WebContents,
    runtime: ProfileRuntime,
  ): { x: number; y: number } {
    const inlinePanelWc = runtime.windowManager?.getInlineToolPanelWebContents?.()
    if (inlinePanelWc && inlinePanelWc === sender) {
      const bounds = runtime.windowManager?.getInlineToolPanelBounds?.()
      if (bounds) {
        return { x: bounds.x, y: bounds.y }
      }
    }
    return { x: 0, y: 0 }
  }

  private resolveSenderWindow(sender: WebContents, runtime: ProfileRuntime): BaseWindow | null {
    const bySender =
      typeof BrowserWindow.fromWebContents === 'function'
        ? BrowserWindow.fromWebContents(sender)
        : null
    if (bySender && !bySender.isDestroyed()) {
      return bySender
    }
    if (sender === runtime.toolPanelWindow?.getWebContents?.()) {
      return runtime.toolPanelWindow.getWindow()
    }
    return runtime.getMainWindow()
  }

  private isRaidIdGameSender(sender: WebContents): boolean {
    const runtime = this.ctx.resolveRuntime(sender)
    if (!runtime) return false
    return (
      sender === runtime.windowManager.getAliveGameWebContents() ||
      runtime.companionWindows.isAliveGameWebContents(sender)
    )
  }

  private readAppVersion(): string {
    if (this.cachedAppVersion !== null) {
      return this.cachedAppVersion
    }
    this.cachedAppVersion = readCachedAppVersion(app.getAppPath(), app.getVersion())
    return this.cachedAppVersion
  }

  registerHandlers(): void {
    registerEngineIpc(this.ctx)
    registerLayoutNavIpc(this.ctx)
    registerSystemIpc(this.ctx)
    registerFeedbackIpc(this.ctx)
    registerProfileIpc(this.ctx)
    registerExtensionIpc(this.ctx)
    registerToolsIpc(this.ctx)
  }

  wakeSseBridge(): void {
    this.sseController.wakeSseBridge()
  }

  startSseBridge(): void {
    this.sseController.startSseBridge()
  }

  /** Exposed for unit tests via `(bridge as any).dispatchSseFrame(...)`. */
  dispatchSseFrame(frame: string): void {
    this.sseController.dispatchSseFrame(frame)
  }

  /** Exposed for unit tests via `(bridge as any).waitSseRetry(...)`. */
  waitSseRetry(ms: number): Promise<void> {
    return this.sseController.waitSseRetry(ms)
  }

  prewarmTabOverflowMenuForWindow(win: BrowserWindow | null): void {
    if (!win || win.isDestroyed()) return
    this.tabOverflowMenu.prewarmForSenderIfOverflowAvailable(win.webContents, win)
  }

  closeTabOverflowMenu(): void {
    this.tabOverflowMenu.close({ focusParent: false })
  }

  closeTabOverflowMenuForParent(parent: BaseWindow | null): void {
    this.tabOverflowMenu.closeIfParent(parent)
  }

  getBookmarkOverflowMenu(): BookmarkOverflowMenuWindow {
    return this.bookmarkOverflowMenu
  }

  closeBookmarkOverflowMenu(): void {
    this.bookmarkOverflowMenu.close({ focusParent: false })
  }

  dispose(): void {
    this.sseController.dispose()
    this.tabOverflowMenu.dispose()
    this.bookmarkOverflowMenu.dispose()
  }
}
