import fs from 'node:fs'
import path from 'node:path'
import { app, clipboard, dialog, ipcMain, shell, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { UserscriptMenuCommand } from '@shared/userscripts'
import {
  describeMouseButton,
  type BookmarkConfig,
  type BookmarkItem,
  type MouseButtonInput,
} from '@shared/bookmarks'
import type {
  FloatingBallConfigPatch,
  FloatingBallCreateInput,
  FloatingBallItemPatch,
  FloatingBallPosition,
} from '@shared/floatingBall'
import {
  APP_FULL_NAME,
  APP_REPO_SLUG,
  APP_REPO_URL,
  APP_SHORT_NAME,
  DEFAULT_DOCK_STATE,
  DEFAULT_PROFILE_NAME,
  type ActiveRightTab,
  type AppLanguage,
  type AppMeta,
  type AppTheme,
  type BossKeyConfig,
  type CreateProfileInput,
  type DockState,
  type EngineControlRequest,
  type EngineControlResponse,
  type GameEntryId,
  type HomePageConfig,
  type OpenCompanionInput,
  type ProfileActionResult,
  type RenameProfileInput,
  type SetProfileDockModeInput,
  type SetProfileGameEntryInput,
  type TarouViewTarget,
  type UpdateDialogAction,
  type UpdateDialogActionPayload,
  type WindowDockSide,
} from '@shared/types'
import type {
  ClearAllDataInput,
  ClearProfileSessionInput,
  ExportConfigInput,
  ImportConfigInput,
} from '@shared/dataManagement'
import { formatDownloadBytes } from '@shared/downloads'
import { translate } from '@shared/i18n'
import type { GestureConfig } from '@shared/gestures'
import type { AppSettingsManager } from './appSettingsManager'
import type { BookmarkManager } from './bookmarkManager'
import { normalizeCacheDir } from './cacheDiscovery'
import type { DataManagementService } from './dataManagementService'
import type { DiagnosticsSink } from './diagnostics'
import type { EngineManager } from './engineManager'
import type { GestureManager, GesturePointerPhase } from './gestureManager'
import type { ManagedProxyManager } from './managedProxyManager'
import type { ProfileManager } from './profileManager'
import type { ProfileRuntime } from './profileRuntime'
import { RaidIdAutoPaster } from './raidIdAutoPaste'
import type { ExtensionNotificationOverlay } from './extensionNotificationOverlay'
import { TabOverflowMenuWindow } from './tabOverflowMenuWindow'
import type { UpdateDialogWindow } from './updateDialogWindow'
import type { UpdaterManager } from './updaterManager'
import { redactDiagnosticsText } from '@shared/diagnostics'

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
}

const VALID_RIGHT_TABS = new Set<string>([
  'tarou',
  'accelerator',
  'bookmarks',
  'floatingBall',
  'accounts',
  'settings',
  'experimental',
])

const ALLOWED_ENGINE_CONTROL_METHODS = new Set([
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'PATCH',
  'HEAD',
  'OPTIONS',
])

/** Coalesce SSE log frames into one IPC message per window. */
const SSE_LOG_FLUSH_MS = 32
/** Hard cap so a stalled flush can never grow the queue without bound. */
const MAX_PENDING_SSE_LOGS = 150

export class IpcBridge {
  private readonly engineManager: EngineManager
  private readonly managedProxyManager: ManagedProxyManager
  private readonly appSettingsManager: AppSettingsManager
  private readonly profileManager: ProfileManager
  private readonly bookmarkManager: BookmarkManager
  private readonly gestureManager: GestureManager
  private readonly dataManagementService: DataManagementService | null
  private readonly extensionNotificationOverlay: ExtensionNotificationOverlay | null
  private readonly updateDialogWindow: UpdateDialogWindow | null
  private readonly updaterManager: UpdaterManager | null
  private readonly coordinator: RuntimeCoordinator
  private readonly diagnosticsSink?: DiagnosticsSink
  private readonly tabOverflowMenu: TabOverflowMenuWindow
  private readonly raidIdAutoPaster = new RaidIdAutoPaster()
  private sseAbort: AbortController | null = null
  private sseRetryTimer: NodeJS.Timeout | null = null
  private sseRetryResolve: (() => void) | null = null
  private sseStarted = false
  private readonly inactiveLogStreams = new Set<string>()
  private pendingSseLogs: unknown[] = []
  private logFlushTimer: NodeJS.Timeout | null = null
  private cachedAppVersion: string | null = null
  private disposed = false

  constructor(deps: {
    engineManager: EngineManager
    managedProxyManager: ManagedProxyManager
    appSettingsManager: AppSettingsManager
    profileManager: ProfileManager
    bookmarkManager: BookmarkManager
    gestureManager: GestureManager
    dataManagementService?: DataManagementService | null
    extensionNotificationOverlay?: ExtensionNotificationOverlay | null
    updateDialogWindow?: UpdateDialogWindow | null
    updaterManager?: UpdaterManager | null
    coordinator: RuntimeCoordinator
    diagnosticsSink?: DiagnosticsSink
  }) {
    this.engineManager = deps.engineManager
    this.managedProxyManager = deps.managedProxyManager
    this.appSettingsManager = deps.appSettingsManager
    this.profileManager = deps.profileManager
    this.bookmarkManager = deps.bookmarkManager
    this.gestureManager = deps.gestureManager
    this.dataManagementService = deps.dataManagementService ?? null
    this.extensionNotificationOverlay = deps.extensionNotificationOverlay ?? null
    this.updateDialogWindow = deps.updateDialogWindow ?? null
    this.updaterManager = deps.updaterManager ?? null
    this.coordinator = deps.coordinator
    this.diagnosticsSink = deps.diagnosticsSink
    this.tabOverflowMenu = new TabOverflowMenuWindow({
      preloadDir: path.join(__dirname, '../preload'),
      rendererDir: path.join(__dirname, '../renderer'),
    })
    this.profileManager.setGetLanguage?.(() => this.appSettingsManager.getSettings().language)
  }

  private resolveRuntime(sender: WebContents): ProfileRuntime | null {
    return this.coordinator.resolveRuntimeBySender(sender)
  }

  private resolveShellRuntime(sender: WebContents): ProfileRuntime | null {
    for (const runtime of this.coordinator.listRuntimes()) {
      if (runtime.windowManager?.getShellWebContents?.() === sender) {
        return runtime
      }
    }
    return null
  }

  private isShellSender(sender: WebContents): boolean {
    return this.resolveShellRuntime(sender) !== null
  }

  private isRaidIdGameSender(sender: WebContents): boolean {
    const runtime = this.resolveRuntime(sender)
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
    try {
      const pkgPath = path.join(app.getAppPath(), 'package.json')
      const raw = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: unknown }
      if (typeof raw.version === 'string' && raw.version.trim()) {
        this.cachedAppVersion = raw.version.trim()
        return this.cachedAppVersion
      }
    } catch {
      // Fallback to Electron app version
    }
    this.cachedAppVersion = app.getVersion()
    return this.cachedAppVersion
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.appSettingsManager.getSettings().language, key, params)
  }

  registerHandlers(): void {
    ipcMain.handle(IPC_CHANNELS.ENGINE_GET_INFO, () => this.engineManager.getInfo())

    ipcMain.handle(IPC_CHANNELS.ENGINE_GET_MANAGED_PROXY_STATE, () =>
      this.managedProxyManager.getState(),
    )
    ipcMain.handle(IPC_CHANNELS.ENGINE_SET_FOLLOW_SYSTEM_PROXY, async (event, enabled: boolean) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      const res = await this.managedProxyManager.setFollowSystemProxy(Boolean(enabled))
      return res.state
    })
    ipcMain.handle(IPC_CHANNELS.ENGINE_REFRESH_SYSTEM_PROXY, async (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      const res = await this.managedProxyManager.syncIfNeeded({ force: true })
      return res.state
    })

    ipcMain.on(IPC_CHANNELS.ENGINE_SET_LOG_STREAM_ACTIVE, (event, active: unknown) => {
      const runtime = this.coordinator.resolveRuntimeBySender(event.sender)
      if (!runtime) return
      if (active === false) {
        this.inactiveLogStreams.add(runtime.profileId)
        return
      }
      this.inactiveLogStreams.delete(runtime.profileId)
    })

    ipcMain.handle(
      IPC_CHANNELS.ENGINE_CONTROL_REQUEST,
      async (event, req: EngineControlRequest): Promise<EngineControlResponse> => {
        if (!this.isShellSender(event.sender)) {
          return { ok: false, status: 403, data: null, error: 'Unauthorized IPC sender' }
        }
        if (!req || typeof req !== 'object') {
          return { ok: false, status: 400, data: null, error: 'Invalid control request' }
        }
        const method = typeof req.method === 'string' ? req.method.trim().toUpperCase() : ''
        if (!ALLOWED_ENGINE_CONTROL_METHODS.has(method)) {
          return { ok: false, status: 400, data: null, error: 'Invalid HTTP method' }
        }
        if (typeof req.path !== 'string' || !req.path.trim()) {
          return { ok: false, status: 400, data: null, error: 'Invalid control path' }
        }
        const rawPath = req.path.trim()
        const safePath = rawPath.startsWith('/') ? rawPath : `/${rawPath}`
        if (
          safePath.startsWith('//') ||
          !safePath.startsWith('/api/') ||
          safePath.includes('\\') ||
          /[\r\n]/.test(safePath)
        ) {
          return { ok: false, status: 400, data: null, error: 'Invalid control path' }
        }

        const info = this.engineManager.getInfo()
        if (
          info.mode === 'unavailable' ||
          !Number.isInteger(info.controlPort) ||
          info.controlPort <= 0
        ) {
          return { ok: false, status: 503, data: null, error: info.error ?? 'Engine unavailable' }
        }

        const expectedOrigin = `http://127.0.0.1:${info.controlPort}`
        let targetUrl: URL
        try {
          targetUrl = new URL(safePath, expectedOrigin)
        } catch {
          return { ok: false, status: 400, data: null, error: 'Invalid control path' }
        }
        if (targetUrl.origin !== expectedOrigin || !targetUrl.pathname.startsWith('/api/')) {
          return { ok: false, status: 400, data: null, error: 'Invalid control path' }
        }

        try {
          const timeoutMs = targetUrl.pathname.startsWith('/api/cache/migrate-standard')
            ? 120000
            : targetUrl.pathname.startsWith('/api/latency-test') ||
                targetUrl.pathname.startsWith('/api/cache/clear')
              ? 15000
              : 8000
          const resp = await fetch(targetUrl.toString(), {
            method,
            headers: req.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
            body: req.body !== undefined ? JSON.stringify(req.body) : undefined,
            signal: AbortSignal.timeout(timeoutMs),
          })
          const text = await resp.text()
          let parsed: unknown = null
          try {
            parsed = text ? JSON.parse(text) : null
          } catch {
            parsed = text
          }
          if (targetUrl.pathname === '/api/health/repair' && resp.ok) {
            try {
              const bundle = await this.engineManager.getOrLoadPinnedCa({
                forceRefresh: true,
                proxyPort: info.proxyPort,
                controlPort: info.controlPort,
              })
              await Promise.all(
                this.coordinator
                  .listRuntimes()
                  .map((runtime) =>
                    runtime.refreshPinnedCa(info.proxyPort, info.controlPort, bundle).catch(() => {}),
                  ),
              )
            } catch {
              // Ignore CA refresh failure after repair
            }
          }
          return { ok: resp.ok, status: resp.status, data: parsed }
        } catch (err) {
          return {
            ok: false,
            status: 502,
            data: null,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    )

    ipcMain.handle(IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR, async (event) => {
      const shellRuntime = this.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return { canceled: true, path: null }
      }
      const win = shellRuntime.getMainWindow() ?? null
      const title = this.t('menus.selectCacheDirTitle')
      const result = win
        ? await dialog.showOpenDialog(win, {
            title,
            properties: ['openDirectory', 'createDirectory'],
          })
        : await dialog.showOpenDialog({
            title,
            properties: ['openDirectory', 'createDirectory'],
          })

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, path: null }
      }
      return { canceled: false, path: normalizeCacheDir(result.filePaths[0]) }
    })

    ipcMain.handle(IPC_CHANNELS.ENGINE_OPEN_CONSOLE, async (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      const info = this.engineManager.getInfo()
      if (info.mode === 'spawned') {
        return { ok: false, error: this.t('accelerator.consoleSpawnedOnly') }
      }
      if (info.mode !== 'attached' || !Number.isInteger(info.controlPort) || info.controlPort <= 0) {
        return { ok: false, error: this.t('accelerator.consoleNotConnected') }
      }
      try {
        await shell.openExternal(`http://127.0.0.1:${info.controlPort}/`)
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })

    // Navigation & Layout (per ProfileRuntime)
    ipcMain.handle(IPC_CHANNELS.LAYOUT_GET_STATE, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.getLayoutState()
    })
    ipcMain.handle(
      IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH,
      (event, width: number, options?: { dragging?: boolean }) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) throw new Error('No active profile runtime')
        return runtime.windowManager.setRightWidth(width, options)
      },
    )
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, (event, tab: ActiveRightTab) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.setActiveTab(tab)
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleRightCollapse()
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleMobageBar()
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleGbfSubmenu()
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, (event, open: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.setTarouManageOpen(open)
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, (event, enabled: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.setSkipRaidAnimCss(Boolean(enabled))
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM, (event, zoomFactor: number) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.setGameZoomFactor(zoomFactor)
    })
    ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleAlwaysOnTop()
    })

    ipcMain.on(IPC_CHANNELS.GAME_METRICS_CHANGED, (event, rawMetrics: unknown) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      if (event.sender === runtime.windowManager.getAliveGameWebContents()) {
        runtime.windowManager.updateGameMetrics(rawMetrics)
      } else {
        runtime.companionWindows.handleGameMetrics(event.sender, rawMetrics)
      }
    })

    ipcMain.on(IPC_CHANNELS.NAV_GO, (event, url: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      if (runtime.windowManager.getLayoutState().gameLoadError) {
        void this.managedProxyManager.syncIfNeeded({ force: true }).finally(() => {
          runtime.windowManager.navigate(url)
        })
        return
      }
      runtime.windowManager.navigate(url)
    })
    ipcMain.on(IPC_CHANNELS.NAV_BACK, (event) => {
      this.resolveRuntime(event.sender)?.windowManager.goBack()
    })
    ipcMain.on(IPC_CHANNELS.NAV_RELOAD, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      if (runtime.windowManager.getLayoutState().gameLoadError) {
        void this.managedProxyManager.syncIfNeeded({ force: true }).finally(() => {
          runtime.windowManager.reload()
        })
        return
      }
      runtime.windowManager.reload()
    })
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_MUTE, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleMute()
    })
    ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.windowManager.toggleDevTools()
    })
    ipcMain.handle(IPC_CHANNELS.NAV_COPY_CURRENT_URL, (event) => {
      return this.resolveRuntime(event.sender)?.windowManager.copyCurrentUrl() ?? ''
    })

    ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU, (event, anchorX?: number) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      const layout = runtime.windowManager.getLayoutState()
      const contentWidth = runtime.getMainWindow()?.getContentSize()[0] ?? 0
      const template: MenuItemConstructorOptions[] = []
      const profileName =
        !layout.profileName ||
        (layout.profileId === 'default' && layout.profileName === DEFAULT_PROFILE_NAME)
          ? this.t('common.defaultAccount')
          : layout.profileName
      // Matches the profile pill's breakpoint in TopToolbar.vue: below it the pill is hidden, so
      // the account switcher has to live in this menu or it becomes unreachable.
      if (contentWidth > 0 && contentWidth < 520) {
        template.push(
          {
            label: this.t('menus.toolbar.currentAccount', { name: profileName }),
            submenu: this.buildProfileMenuTemplate(runtime),
          },
          { type: 'separator' },
        )
      }
      template.push(
        {
          label: this.t('menus.toolbar.copyUrl'),
          click: () => {
            runtime.windowManager.copyCurrentUrl()
          },
        },
        {
          label: this.t('menus.toolbar.mute'),
          type: 'checkbox',
          checked: layout.isMuted,
          click: () => {
            runtime.windowManager.toggleMute()
          },
        },
        {
          label: this.t('menus.toolbar.alwaysOnTop'),
          type: 'checkbox',
          checked: layout.alwaysOnTop,
          click: () => {
            runtime.windowManager.toggleAlwaysOnTop()
          },
        },
        { type: 'separator' },
        {
          // The titlebar hides this toggle below 340px, so the menu has to carry it or the panel
          // becomes unreachable on the narrow windows the game column fit produces.
          label: layout.rightCollapsed
            ? this.t('menus.toolbar.expandPanel')
            : this.t('menus.toolbar.collapsePanel'),
          click: () => {
            runtime.windowManager.toggleRightCollapse()
          },
        },
        {
          label: this.t('menus.toolbar.showMobageBar'),
          type: 'checkbox',
          checked: layout.mobageBarVisible,
          click: () => {
            runtime.windowManager.toggleMobageBar()
          },
        },
        {
          label: this.t('menus.toolbar.showGbfSubmenu'),
          type: 'checkbox',
          checked: layout.gbfSubmenuVisible,
          click: () => {
            runtime.windowManager.toggleGbfSubmenu()
          },
        },
      )
      const userscriptCommands = runtime.userscriptHost.getMenuCommands?.() ?? []
      if (userscriptCommands.length > 0) {
        template.push(
          { type: 'separator' },
          {
            label: this.t('menus.toolbar.userscriptCommands'),
            submenu: this.buildUserscriptMenuTemplate(runtime, userscriptCommands),
          },
        )
      }
      runtime.windowManager.popupToolbarMenu(template, anchorX)
    })

    ipcMain.handle(
      IPC_CHANNELS.TOOLBAR_OPEN_TAB_OVERFLOW,
      (
        event,
        payload?: {
          items?: Array<{ id?: string; label?: string }>
          anchor?: { left?: number; top?: number; right?: number; bottom?: number }
          theme?: string
        },
      ) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) return
        const mainWindow = runtime.getMainWindow()
        if (!mainWindow) return
        const items: Array<{ id: string; label: string }> = []
        for (const item of Array.isArray(payload?.items) ? payload.items : []) {
          if (!item || typeof item.id !== 'string' || typeof item.label !== 'string') continue
          if (!VALID_RIGHT_TABS.has(item.id)) continue
          items.push({ id: item.id, label: item.label })
        }
        if (items.length === 0) return
        const anchor = payload?.anchor ?? {}
        this.tabOverflowMenu.open({
          parent: mainWindow,
          items,
          anchor: {
            left: Number(anchor.left) || 0,
            top: Number(anchor.top) || 0,
            right: Number(anchor.right) || 0,
            bottom: Number(anchor.bottom) || 0,
          },
          theme: payload?.theme === 'dark' ? 'dark' : 'light',
          onSelect: (id) => {
            if (VALID_RIGHT_TABS.has(id)) {
              runtime.windowManager.setActiveTab(id as ActiveRightTab)
            }
          },
        })
      },
    )

    ipcMain.on(IPC_CHANNELS.TAB_OVERFLOW_SELECT, (event, id?: unknown) => {
      if (typeof id !== 'string') return
      this.tabOverflowMenu.handleSelect(event.sender, id)
    })

    ipcMain.on(IPC_CHANNELS.TAB_OVERFLOW_CLOSE, (event) => {
      if (this.tabOverflowMenu.owns(event.sender)) {
        this.tabOverflowMenu.close()
      }
    })

    ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_PROFILE_MENU, (event, anchorX?: number) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      runtime.windowManager.popupToolbarMenu(this.buildProfileMenuTemplate(runtime), anchorX)
    })

    // Companion Window
    ipcMain.handle(IPC_CHANNELS.COMPANION_OPEN_URL, (event, input?: OpenCompanionInput) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      const targetUrl = input?.url ?? runtime.windowManager.getGameTabInfo().url
      runtime.companionWindows.open({
        url: targetUrl,
        dockSide: input?.dockSide,
      })
    })
    ipcMain.handle(IPC_CHANNELS.COMPANION_CLOSE_ALL, (event) => {
      this.resolveRuntime(event.sender)?.companionWindows.closeAll()
    })

    // App Settings, Onboarding & Global Boss Key
    ipcMain.handle(
      IPC_CHANNELS.APP_GET_META,
      (): AppMeta => ({
        name: APP_FULL_NAME,
        shortName: APP_SHORT_NAME,
        version: this.readAppVersion(),
        repoSlug: APP_REPO_SLUG,
        repoUrl: APP_REPO_URL,
        platform: process.platform,
      }),
    )
    ipcMain.handle(IPC_CHANNELS.APP_OPEN_REPO, async () => {
      try {
        await shell.openExternal(APP_REPO_URL)
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
    ipcMain.handle(IPC_CHANNELS.APP_GET_SETTINGS, () => this.appSettingsManager.getSettings())
    ipcMain.handle(IPC_CHANNELS.APP_COMPLETE_ONBOARDING, (_event, completed = true) => {
      const next = this.appSettingsManager.completeOnboarding(completed)
      for (const runtime of this.coordinator.listRuntimes()) {
        runtime.windowManager.setOnboardingActive(!next.onboardingCompleted)
      }
      return next
    })
    ipcMain.handle(IPC_CHANNELS.APP_SET_GAME_ENTRY, (_event, entry: GameEntryId) =>
      this.appSettingsManager.setGameEntry(entry),
    )
    ipcMain.handle(IPC_CHANNELS.APP_SET_THEME, (_event, theme: AppTheme) => {
      const next = this.appSettingsManager.setTheme(theme)
      for (const runtime of this.coordinator.listRuntimes()) {
        runtime.floatingBallManager.syncOverlay()
      }
      return next
    })
    ipcMain.handle(IPC_CHANNELS.APP_SET_LANGUAGE, (_event, language: AppLanguage) => {
      const next = this.appSettingsManager.setLanguage(language)
      for (const runtime of this.coordinator.listRuntimes()) {
        runtime.floatingBallManager.syncOverlay()
      }
      return next
    })
    ipcMain.handle(
      IPC_CHANNELS.APP_SET_KEEP_RUNNING_IN_BACKGROUND,
      (_event, enabled: boolean) => this.appSettingsManager.setKeepRunningInBackground(Boolean(enabled)),
    )
    ipcMain.handle(
      IPC_CHANNELS.APP_SET_OVERLAY_PERSISTENT_WHEN_UNFOCUSED,
      (_event, enabled: boolean) =>
        this.appSettingsManager.setOverlayPersistentWhenUnfocused(Boolean(enabled)),
    )
    ipcMain.handle(
      IPC_CHANNELS.APP_SET_RAID_ID_AUTO_PASTE_ENABLED,
      (_event, enabled: boolean) => this.appSettingsManager.setRaidIdAutoPasteEnabled(Boolean(enabled)),
    )
    ipcMain.handle(IPC_CHANNELS.APP_UPDATE_BOSS_KEY, (_event, patch: Partial<BossKeyConfig>) =>
      this.appSettingsManager.updateBossKey(patch),
    )
    ipcMain.handle(IPC_CHANNELS.APP_SET_AUTO_CHECK_UPDATES, (_event, enabled: boolean) =>
      this.appSettingsManager.setAutoCheckUpdates(Boolean(enabled)),
    )
    ipcMain.handle(IPC_CHANNELS.APP_SET_DEBUG_MODE, (_event, enabled: boolean) =>
      this.appSettingsManager.setDebugMode(Boolean(enabled)),
    )
    ipcMain.handle(IPC_CHANNELS.APP_SET_HOME_PAGE, (_event, homePage: HomePageConfig) =>
      this.appSettingsManager.setHomePage(homePage),
    )
    ipcMain.handle(
      IPC_CHANNELS.APP_SET_TAROU_TOOLBAR_BUTTON_ENABLED,
      (_event, enabled: boolean) =>
        this.appSettingsManager.setTarouToolbarButtonEnabled(Boolean(enabled)),
    )

    // App Auto-Updater
    const fallbackUpdateState = () => ({
      phase: 'idle' as const,
      currentVersion: this.readAppVersion(),
      availableVersion: null,
      releaseDate: null,
      releaseNotes: null,
      progress: null,
      canAutoInstall: false,
      installMode: 'none' as const,
      selectedAsset: null,
      availableAssets: [],
      platform: process.platform,
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      isPackaged: app.isPackaged,
      dismissed: false,
      lastCheckedAt: null,
      error: null,
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_GET_STATE, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.updaterManager ? this.updaterManager.getState() : fallbackUpdateState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_CHECK, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.updaterManager
        ? this.updaterManager.checkForUpdates({ manual: true })
        : fallbackUpdateState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_DOWNLOAD, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      if (!this.updaterManager) return fallbackUpdateState()
      void this.updaterManager.downloadUpdate().catch(() => {})
      return this.updaterManager.getState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_CANCEL_DOWNLOAD, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.updaterManager ? this.updaterManager.cancelDownload() : fallbackUpdateState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_INSTALL, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.installUpdate()
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DOWNLOADED, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.openDownloadedFile()
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_REVEAL_DOWNLOADED, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.revealDownloadedFile()
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_COPY_DOWNLOAD_URL, (event, assetUrl?: string) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.copyAssetDownloadUrl(assetUrl)
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_ASSET_URL, (event, assetUrl?: string) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.openAssetDownloadUrl(assetUrl)
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_DISMISS, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.updaterManager ? this.updaterManager.dismissUpdate() : fallbackUpdateState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_SKIP_VERSION, (event, version?: string | null) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.updaterManager ? this.updaterManager.skipVersion(version) : fallbackUpdateState()
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DOWNLOAD_PAGE, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.updaterManager
        ? this.updaterManager.openDownloadPage()
        : { ok: false, error: 'UpdaterManager unavailable' }
    })
    ipcMain.handle(IPC_CHANNELS.UPDATE_OPEN_DIALOG, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false }
      }
      if (!this.updateDialogWindow || !this.updaterManager) {
        return { ok: false }
      }
      const phase = this.updaterManager.getState().phase
      if (
        phase === 'available' ||
        phase === 'downloading' ||
        phase === 'downloaded' ||
        phase === 'error'
      ) {
        this.updateDialogWindow.open()
        return { ok: true }
      }
      return { ok: false }
    })
    ipcMain.handle(
      IPC_CHANNELS.UPDATE_DIALOG_GET_SNAPSHOT,
      (event) => this.updateDialogWindow?.handleGetSnapshot(event.sender) ?? null,
    )
    ipcMain.handle(
      IPC_CHANNELS.UPDATE_DIALOG_ACTION,
      (event, action: UpdateDialogAction, payload?: UpdateDialogActionPayload) =>
        this.updateDialogWindow
          ? this.updateDialogWindow.handleAction(event.sender, action, payload)
          : { ok: false, error: 'Update dialog unavailable' },
    )

    // Multi-Profile Management
    ipcMain.handle(IPC_CHANNELS.PROFILE_LIST, (event) => {
      if (!this.isShellSender(event.sender)) throw new Error('Unauthorized IPC sender')
      return this.profileManager.listProfiles()
    })
    ipcMain.handle(IPC_CHANNELS.PROFILE_CREATE, (event, input: CreateProfileInput) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.profileManager.createProfile(input)
    })
    ipcMain.handle(IPC_CHANNELS.PROFILE_RENAME, (event, input: RenameProfileInput) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      const res = this.profileManager.renameProfile(input)
      if (res.ok && res.profile) {
        this.coordinator.getRuntime(res.profile.id)?.updateProfileInfo(res.profile)
      }
      return res
    })
    ipcMain.handle(
      IPC_CHANNELS.PROFILE_SET_GAME_ENTRY,
      (event, input: SetProfileGameEntryInput) => {
        if (!this.isShellSender(event.sender)) {
          return { ok: false, error: 'Unauthorized IPC sender' }
        }
        const res = this.profileManager.setProfileGameEntry(input)
        if (res.ok && res.profile) {
          this.coordinator
            .getRuntime(res.profile.id)
            ?.updateProfileInfo(res.profile, { navigateIfEntryChanged: true })
        }
        return res
      },
    )
    ipcMain.handle(IPC_CHANNELS.PROFILE_DELETE, async (event, id: string) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      const res = await this.profileManager.deleteProfile(id)
      if (res.ok) {
        const primaryDock = this.coordinator.getPrimaryRuntime()?.windowDockManager as
          | { removePlacement?: (windowKey: string) => unknown }
          | undefined
        primaryDock?.removePlacement?.(`profile:${id}`)
      }
      return res
    })
    ipcMain.handle(IPC_CHANNELS.PROFILE_OPEN, (event, id: string) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.coordinator.openProfile(id)
    })
    ipcMain.handle(IPC_CHANNELS.PROFILE_SWITCH, (event, id: string) => {
      const shellRuntime = this.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      return this.coordinator.switchProfile(id, shellRuntime)
    })
    ipcMain.handle(
      IPC_CHANNELS.PROFILE_CLEAR_SESSION,
      (event, input: ClearProfileSessionInput) => {
        if (!this.isShellSender(event.sender)) {
          return {
            ok: false,
            profileId: input?.profileId ?? '',
            error: 'Unauthorized IPC sender',
          }
        }
        if (!this.dataManagementService) {
          return { ok: false, profileId: input.profileId, error: 'DataManagementService unavailable' }
        }
        return this.dataManagementService.clearProfileSession(input)
      },
    )

    // Data & Configuration Backup / Reset
    ipcMain.handle(
      IPC_CHANNELS.DATA_EXPORT_BROWSER_CONFIG,
      async (event, input?: ExportConfigInput) => {
        const shellRuntime = this.resolveShellRuntime(event.sender)
        if (!shellRuntime) {
          return { ok: false, error: 'Unauthorized IPC sender' }
        }
        if (!this.dataManagementService) {
          return { ok: false, error: 'DataManagementService unavailable' }
        }
        const win = shellRuntime.getMainWindow() ?? null
        const opts: Electron.SaveDialogOptions = {
          title: this.t('menus.exportBrowserConfigTitle'),
          defaultPath: 'GBF-Browser-Config.json',
          filters: [{ name: this.t('menus.jsonFilterName'), extensions: ['json'] }],
        }
        const result = win
          ? await dialog.showSaveDialog(win, opts)
          : await dialog.showSaveDialog(opts)
        if (result.canceled || !result.filePath) {
          return { ok: false, canceled: true }
        }
        try {
          const bundle = await this.dataManagementService.exportBrowserConfig(input)
          fs.writeFileSync(result.filePath, JSON.stringify(bundle, null, 2), 'utf8')
          return { ok: true, canceled: false, filePath: result.filePath }
        } catch (err) {
          return {
            ok: false,
            canceled: false,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    )
    ipcMain.handle(
      IPC_CHANNELS.DATA_IMPORT_BROWSER_CONFIG,
      async (event, input?: ImportConfigInput) => {
        const shellRuntime = this.resolveShellRuntime(event.sender)
        if (!shellRuntime) {
          return { ok: false, error: 'Unauthorized IPC sender' }
        }
        if (!this.dataManagementService) {
          return { ok: false, error: 'DataManagementService unavailable' }
        }
        const win = shellRuntime.getMainWindow() ?? null
        const opts: Electron.OpenDialogOptions = {
          title: this.t('menus.importBrowserConfigTitle'),
          properties: ['openFile'],
          filters: [{ name: this.t('menus.jsonFilterName'), extensions: ['json'] }],
        }
        const result = win
          ? await dialog.showOpenDialog(win, opts)
          : await dialog.showOpenDialog(opts)
        if (result.canceled || result.filePaths.length === 0) {
          return { ok: false, canceled: true }
        }
        try {
          const content = fs.readFileSync(result.filePaths[0], 'utf8')
          const imported = await this.dataManagementService.importBrowserConfigFromJsonText(
            content,
            input,
          )
          return { ...imported, canceled: false, filePath: result.filePaths[0] }
        } catch (err) {
          return {
            ok: false,
            canceled: false,
            error: err instanceof Error ? err.message : String(err),
          }
        }
      },
    )
    ipcMain.handle(IPC_CHANNELS.DATA_RESET_BROWSER_SETTINGS, (event) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      if (!this.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      return this.dataManagementService.resetBrowserSettings()
    })
    ipcMain.handle(IPC_CHANNELS.DATA_CLEAR_ALL, (event, input?: ClearAllDataInput) => {
      if (!this.isShellSender(event.sender)) {
        return { ok: false, error: 'Unauthorized IPC sender' }
      }
      if (!this.dataManagementService) {
        return { ok: false, error: 'DataManagementService unavailable' }
      }
      return this.dataManagementService.clearAllData(input)
    })

    // Unified Window Docking
    ipcMain.handle(IPC_CHANNELS.DOCK_GET_STATE, (event) =>
      this.coordinator.getEffectiveDockState(this.resolveRuntime(event.sender)),
    )
    ipcMain.handle(IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE, (event, mode: WindowDockSide) => {
      const runtime = this.resolveRuntime(event.sender)
      return runtime
        ? runtime.windowDockManager.setTarouPopupMode(mode)
        : { ...DEFAULT_DOCK_STATE, placements: {} }
    })
    ipcMain.handle(IPC_CHANNELS.DOCK_SET_COMPANION_MODE, (event, mode: WindowDockSide) => {
      const runtime = this.resolveRuntime(event.sender)
      return runtime
        ? runtime.windowDockManager.setCompanionMode(mode)
        : { ...DEFAULT_DOCK_STATE, placements: {} }
    })
    ipcMain.handle(
      IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE,
      (event, input: SetProfileDockModeInput) =>
        this.coordinator.setProfileDockMode(input, this.resolveRuntime(event.sender)),
    )

    // Tarou Extension Compatibility Host (per ProfileRuntime)
    ipcMain.handle(IPC_CHANNELS.TAROU_GET_STATUS, (event) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.tarouHost.getStatus()
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_SELECT_DIR, async (event) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const win = runtime.getMainWindow()
      const dialogOpts: Electron.OpenDialogOptions = {
        title: this.t('menus.selectTarouDirTitle'),
        properties: ['openDirectory'],
      }
      const result = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts)

      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true, status: runtime.tarouHost.getStatus() }
      }
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      const status = await runtime.tarouHost.setSourceDir(result.filePaths[0], gameTabId)
      runtime.windowManager.mountTarouSidePanel(
        status.sidePanelUrl,
        runtime.sessionCtrl.getSession(),
      )
      return { canceled: false, status }
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_SET_ENABLED, async (event, enabled: boolean) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      const status = await runtime.tarouHost.setEnabled(enabled, gameTabId)
      runtime.windowManager.mountTarouSidePanel(
        status.sidePanelUrl,
        runtime.sessionCtrl.getSession(),
      )
      return status
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_SET_SOUND_ENABLED, (event, enabled: boolean) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.setTarouSoundEnabled(Boolean(enabled))
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_RELOAD, async (event) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      const status = await runtime.tarouHost.reload(gameTabId)
      runtime.windowManager.mountTarouSidePanel(
        status.sidePanelUrl,
        runtime.sessionCtrl.getSession(),
      )
      return status
    })

    ipcMain.handle(IPC_CHANNELS.TAROU_OPEN_VIEW, (event, target: TarouViewTarget) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) return
      const status = runtime.tarouHost.getStatus()
      if (!status.loaded) return
      const gameTabId = runtime.windowManager.getGameTabInfo().id
      const pathMap: Record<TarouViewTarget, string> = {
        WindowPanel: `src/views/popup/main.html?WindowPanel${gameTabId}`,
        ArtifactBox: 'src/views/popup/main.html?ArtifactBox',
        BuildCompare: 'src/views/popup/main.html?BuildCompare',
        options: 'src/views/options/main.html',
        panel: 'src/views/panel/main.html',
      }
      runtime.extensionBridge.openExtensionPopup(pathMap[target] ?? pathMap.panel)
    })

    // Experimental Local Userscript Host (Opt-in, per ProfileRuntime)
    ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_GET_STATUS, (event) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.userscriptHost.getStatus()
    })

    ipcMain.handle(
      IPC_CHANNELS.USERSCRIPTS_SET_MASTER_ENABLED,
      async (event, enabled: boolean) => {
        const runtime = this.resolveShellRuntime(event.sender)
        if (!runtime) throw new Error('Unauthorized IPC sender')
        return runtime.userscriptHost.setMasterEnabled(Boolean(enabled))
      },
    )

    ipcMain.handle(
      IPC_CHANNELS.USERSCRIPTS_SET_CLIPBOARD_READ_ENABLED,
      async (event, enabled: boolean) => {
        const runtime = this.resolveShellRuntime(event.sender)
        if (!runtime) throw new Error('Unauthorized IPC sender')
        return runtime.userscriptHost.setClipboardReadEnabled(Boolean(enabled))
      },
    )

    ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_IMPORT_FILE, async (event) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      const win = runtime.getMainWindow()
      const dialogOpts: Electron.OpenDialogOptions = {
        title: this.t('menus.selectUserscriptTitle'),
        properties: ['openFile'],
        filters: [
          { name: this.t('menus.userscriptFilterName'), extensions: ['js'] },
          { name: this.t('menus.allFilesFilterName'), extensions: ['*'] },
        ],
      }
      const result = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts)
      if (result.canceled || result.filePaths.length === 0) {
        return { ok: false, canceled: true, status: runtime.userscriptHost.getStatus() }
      }
      const imported = await runtime.userscriptHost.importFile(result.filePaths[0])
      return { ...imported, canceled: false }
    })

    ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_IMPORT_URL, async (event, rawUrl: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.userscriptHost.importUrl(String(rawUrl || ''))
    })

    ipcMain.handle(
      IPC_CHANNELS.USERSCRIPTS_SET_SCRIPT_ENABLED,
      async (event, scriptId: string, enabled: boolean) => {
        const runtime = this.resolveShellRuntime(event.sender)
        if (!runtime) throw new Error('Unauthorized IPC sender')
        return runtime.userscriptHost.setScriptEnabled(String(scriptId || ''), Boolean(enabled))
      },
    )

    ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_RELOAD_SCRIPT, async (event, scriptId: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.userscriptHost.reloadScriptFromSource(String(scriptId || ''))
    })

    ipcMain.handle(IPC_CHANNELS.USERSCRIPTS_REMOVE_SCRIPT, async (event, scriptId: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) throw new Error('Unauthorized IPC sender')
      return runtime.userscriptHost.removeScript(String(scriptId || ''))
    })

    // Mouse Gestures (global config, per-runtime pointer execution)
    ipcMain.handle(IPC_CHANNELS.GESTURE_GET_CONFIG, () => this.gestureManager.getConfig())
    ipcMain.handle(IPC_CHANNELS.GESTURE_UPDATE_CONFIG, (_e, patch: Partial<GestureConfig>) =>
      this.gestureManager.updateConfig(patch),
    )
    ipcMain.handle(IPC_CHANNELS.GESTURE_RESET_CONFIG, () => this.gestureManager.resetConfig())
    ipcMain.on(IPC_CHANNELS.GESTURE_POINTER_EVENT, (event, phase: GesturePointerPhase) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
      const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
      if (!isMainGame && !isCompanionGame) return
      if (phase === 'down' || phase === 'move' || phase === 'up' || phase === 'cancel') {
        this.gestureManager.handlePointerEvent(
          phase,
          runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
        )
      }
    })

    // Floating Bookmarks (global config/list, per-runtime activation/overlay)
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_GET_STATE, () => this.bookmarkManager.getState())
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_UPDATE_CONFIG, (_e, patch: Partial<BookmarkConfig>) =>
      this.bookmarkManager.updateConfig(patch),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_SET_LIST, (_e, list: BookmarkItem[]) =>
      this.bookmarkManager.setList(list),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_RESET_DEFAULTS, () =>
      this.bookmarkManager.resetDefaults(),
    )
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_IMPORT_JSON, async (event) => {
      const win = this.resolveRuntime(event.sender)?.getMainWindow() ?? null
      const opts: Electron.OpenDialogOptions = {
        title: this.t('menus.importBookmarkTitle'),
        properties: ['openFile'],
        filters: [{ name: this.t('menus.jsonFilterName'), extensions: ['json'] }],
      }
      const result = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      if (result.canceled || result.filePaths.length === 0) {
        return { canceled: true }
      }
      try {
        const content = fs.readFileSync(result.filePaths[0], 'utf8')
        return { canceled: false, result: this.bookmarkManager.importFromJsonText(content) }
      } catch (err) {
        return {
          canceled: false,
          result: {
            ok: false,
            state: this.bookmarkManager.getState(),
            warnings: [],
            error: err instanceof Error ? err.message : String(err),
          },
        }
      }
    })
    ipcMain.handle(IPC_CHANNELS.BOOKMARK_EXPORT_JSON, async (event) => {
      const win = this.resolveRuntime(event.sender)?.getMainWindow() ?? null
      const opts: Electron.SaveDialogOptions = {
        title: this.t('menus.exportBookmarkTitle'),
        defaultPath: 'GBF-Bookmark-Config.json',
        filters: [{ name: this.t('menus.jsonFilterName'), extensions: ['json'] }],
      }
      const result = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
      if (result.canceled || !result.filePath) {
        return { canceled: true }
      }
      try {
        const payload = this.bookmarkManager.exportPayload()
        fs.writeFileSync(result.filePath, JSON.stringify(payload, null, 2), 'utf8')
        return { canceled: false, filePath: result.filePath }
      } catch (err) {
        return {
          canceled: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_ACTIVATE_INDEX, (event, index: number) => {
      const runtime = this.resolveRuntime(event.sender)
      this.bookmarkManager.activateBookmarkByIndex(
        index,
        runtime?.resolveInteractionRuntimeId(event.sender) ?? runtime?.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_SET_HOVERED_INDEX, (event, index: number | null) => {
      const runtime = this.resolveRuntime(event.sender)
      this.bookmarkManager.setHoveredIndex(
        index,
        runtime?.resolveInteractionRuntimeId(event.sender) ?? runtime?.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_SET_INTERACTIVE, (event, interactive: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      this.bookmarkManager.setOverlayInteractive(
        Boolean(interactive),
        runtime?.resolveInteractionRuntimeId(event.sender) ?? runtime?.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.BOOKMARK_OVERLAY_CONTEXT_MENU, (event, index: number | null) => {
      const runtime = this.resolveRuntime(event.sender)
      this.bookmarkManager.showOverlayContextMenu(
        index,
        runtime?.resolveInteractionRuntimeId(event.sender) ?? runtime?.profileId,
      )
    })
    ipcMain.on(
      IPC_CHANNELS.BOOKMARK_HOVER_BIND_MOUSE,
      (event, payload: { index: number | null; keymap: string }) => {
        if (!payload || typeof payload !== 'object' || typeof payload.keymap !== 'string') return
        const runtime = this.resolveRuntime(event.sender)
        this.bookmarkManager.bindHoveredKeymap(
          payload.keymap,
          payload.index,
          runtime?.resolveInteractionRuntimeId(event.sender) ?? runtime?.profileId,
        )
      },
    )
    ipcMain.on(IPC_CHANNELS.BOOKMARK_MOUSE_INPUT, (event, payload: MouseButtonInput) => {
      if (!payload || typeof payload !== 'object' || typeof payload.button !== 'number') return
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
      const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
      if (!isMainGame && !isCompanionGame) return
      const keyText = describeMouseButton(payload)
      if (!keyText) return
      this.bookmarkManager.handleMouseKeymap(
        keyText,
        'game',
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.GAME_RAID_ID_INPUT_CLICKED, (event) => {
      if (!this.appSettingsManager.getSettings().raidIdAutoPasteEnabled) return
      if (!this.isRaidIdGameSender(event.sender)) return
      // Native edit command only: same path as the context-menu "Paste" (works on Windows and macOS).
      void this.raidIdAutoPaster
        .tryPaste({
          target: event.sender,
          readClipboardText: () => clipboard.readText(),
          writeClipboardText: (text) => clipboard.writeText(text),
          canTrimClipboard: async () => {
            const items = await clipboard.read()
            return (
              items.length > 0 &&
              items.every((item) => item.types.every((fmt) => fmt.toLowerCase().startsWith('text/')))
            )
          },
        })
        .catch(() => {})
    })
    ipcMain.on(IPC_CHANNELS.GAME_INPUT_FOCUS_CHANGED, (event, focused: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      const isMainGame = event.sender === runtime.windowManager.getAliveGameWebContents()
      const isCompanionGame = runtime.companionWindows.isAliveGameWebContents(event.sender)
      if (!isMainGame && !isCompanionGame) return
      this.bookmarkManager.setGameInputFocused(
        Boolean(focused),
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })

    // Floating Ball (per-profile state, shared across main & companion windows of same profile)
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_GET_STATE, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.getState()
    })
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_GET_OVERLAY_SNAPSHOT, (event) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return null
      return runtime.floatingBallManager.getOverlaySnapshot(
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.handle(
      IPC_CHANNELS.FLOATING_BALL_UPDATE_CONFIG,
      (event, patch: FloatingBallConfigPatch) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) throw new Error('No active profile runtime')
        return runtime.floatingBallManager.updateConfig(patch)
      },
    )
    ipcMain.handle(
      IPC_CHANNELS.FLOATING_BALL_ADD_BALL,
      (event, input?: FloatingBallCreateInput) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) throw new Error('No active profile runtime')
        return runtime.floatingBallManager.addBall(input)
      },
    )
    ipcMain.handle(
      IPC_CHANNELS.FLOATING_BALL_UPDATE_BALL,
      (event, ballId: string, patch: FloatingBallItemPatch) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) throw new Error('No active profile runtime')
        return runtime.floatingBallManager.updateBall(ballId, patch)
      },
    )
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_REMOVE_BALL, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.removeBall(ballId)
    })
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_SAVE_CURRENT_URL, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.saveCurrentUrl(
        ballId,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_NAVIGATE_SAVED, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return { ok: false, navigated: false, reason: 'noRuntime' }
      return runtime.floatingBallManager.navigateSaved(
        ballId,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_CLEAR_SAVED_URL, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.clearSavedUrl(ballId)
    })
    ipcMain.handle(IPC_CHANNELS.FLOATING_BALL_RESET_POSITION, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) throw new Error('No active profile runtime')
      return runtime.floatingBallManager.resetPosition(ballId)
    })
    ipcMain.on(
      IPC_CHANNELS.FLOATING_BALL_COMMIT_POSITION,
      (event, ballId: string, position: FloatingBallPosition) => {
        const runtime = this.resolveRuntime(event.sender)
        if (!runtime) return
        runtime.floatingBallManager.commitPosition(
          ballId,
          position,
          runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
        )
      },
    )
    ipcMain.on(IPC_CHANNELS.FLOATING_BALL_SET_INTERACTIVE, (event, interactive: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      runtime.floatingBallManager.setOverlayInteractive(
        Boolean(interactive),
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.FLOATING_BALL_SET_INTERACTION_ACTIVE, (event, active: boolean) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      runtime.floatingBallManager.setOverlayInteractionActive(
        Boolean(active),
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })
    ipcMain.on(IPC_CHANNELS.FLOATING_BALL_CONTEXT_MENU, (event, ballId: string) => {
      const runtime = this.resolveRuntime(event.sender)
      if (!runtime) return
      runtime.floatingBallManager.showContextMenu(
        ballId,
        runtime.resolveInteractionRuntimeId(event.sender) ?? runtime.profileId,
      )
    })

    ipcMain.handle(IPC_CHANNELS.EXTENSION_NOTIFICATION_GET_SNAPSHOT, (event) => {
      if (!this.extensionNotificationOverlay?.ownsWebContents(event.sender)) return null
      return this.extensionNotificationOverlay.getSnapshot()
    })
    ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_DISMISS, (event, id: string) => {
      if (!this.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
      if (typeof id === 'string' && id) {
        this.extensionNotificationOverlay.dismiss(id)
      }
    })
    ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_CLICK, (event, id: string) => {
      if (!this.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
      if (typeof id === 'string' && id) {
        this.extensionNotificationOverlay.click(id)
      }
    })
    ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_HOVER, (event, id: string | null) => {
      if (!this.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
      this.extensionNotificationOverlay.setHover(typeof id === 'string' ? id : null)
    })
    ipcMain.on(IPC_CHANNELS.EXTENSION_NOTIFICATION_SET_INTERACTIVE, (event, interactive: boolean) => {
      if (!this.extensionNotificationOverlay?.ownsWebContents(event.sender)) return
      this.extensionNotificationOverlay.setInteractive(Boolean(interactive))
    })

    // Session Download Progress
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_GET_LIST, (event) => {
      return this.resolveShellRuntime(event.sender)?.downloadManager.getDownloads() ?? []
    })
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_CANCEL, (event, id: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.cancel(id)
    })
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_OPEN_FILE, async (event, id: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.openFile(id)
    })
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_SHOW_IN_FOLDER, (event, id: string) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime || typeof id !== 'string') return false
      return runtime.downloadManager.showInFolder(id)
    })
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_CLEAR_FINISHED, (event) => {
      return this.resolveShellRuntime(event.sender)?.downloadManager.clearFinished() ?? []
    })
    ipcMain.handle(IPC_CHANNELS.DOWNLOADS_POPUP_MENU, (event, anchorX?: number) => {
      const runtime = this.resolveShellRuntime(event.sender)
      if (!runtime) return
      const items = runtime.downloadManager.getDownloads().slice(0, 10)
      const template: MenuItemConstructorOptions[] = []
      if (items.length === 0) {
        template.push({ label: this.t('menus.downloads.empty'), enabled: false })
      } else {
        for (const item of items) {
          if (item.state === 'progressing') {
            const pctText =
              item.percent !== null
                ? `${item.percent}%`
                : formatDownloadBytes(item.receivedBytes)
            const speedText =
              item.speedBytesPerSec > 0
                ? ` · ${formatDownloadBytes(item.speedBytesPerSec)}/s`
                : ''
            template.push({
              label: `${item.filename} — ${pctText}${speedText}`,
              submenu: [
                {
                  label: this.t('menus.downloads.cancelDownload'),
                  click: () => {
                    runtime.downloadManager.cancel(item.id)
                  },
                },
              ],
            })
          } else if (item.state === 'completed') {
            const sizeText = formatDownloadBytes(item.totalBytes || item.receivedBytes)
            template.push({
              label: `${item.filename} — ${this.t('menus.downloads.completed')} (${sizeText})`,
              submenu: [
                {
                  label: this.t('menus.downloads.openFile'),
                  click: () => {
                    void runtime.downloadManager.openFile(item.id)
                  },
                },
                {
                  label: this.t('menus.downloads.showInFolder'),
                  click: () => {
                    runtime.downloadManager.showInFolder(item.id)
                  },
                },
              ],
            })
          } else {
            const stateLabel =
              item.state === 'cancelled'
                ? this.t('menus.downloads.cancelled')
                : this.t('menus.downloads.interrupted')
            template.push({
              label: `${item.filename} — ${stateLabel}`,
              enabled: false,
            })
          }
        }
        if (items.some((item) => item.state !== 'progressing')) {
          template.push(
            { type: 'separator' },
            {
              label: this.t('menus.downloads.clearFinished'),
              click: () => {
                runtime.downloadManager.clearFinished()
              },
            },
          )
        }
      }
      runtime.windowManager.popupToolbarMenu(template, anchorX)
    })
  }

  private waitSseRetry(ms: number): Promise<void> {
    if (this.disposed) return Promise.resolve()
    return new Promise((resolve) => {
      this.sseRetryResolve = () => {
        this.sseRetryTimer = null
        this.sseRetryResolve = null
        resolve()
      }
      this.sseRetryTimer = setTimeout(() => {
        this.sseRetryResolve?.()
      }, ms)
    })
  }

  /** Wakes the SSE reconnect backoff immediately once the engine finishes starting. */
  wakeSseBridge(): void {
    if (this.disposed) return
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer)
      this.sseRetryTimer = null
    }
    this.sseRetryResolve?.()
  }

  startSseBridge(): void {
    if (this.disposed || this.sseStarted) return
    this.sseStarted = true

    const connect = async () => {
      while (!this.disposed) {
        const info = this.engineManager.getInfo()
        if (
          info.mode === 'unavailable' ||
          !Number.isInteger(info.controlPort) ||
          info.controlPort <= 0
        ) {
          await this.waitSseRetry(2000)
          continue
        }

        const controller = new AbortController()
        this.sseAbort = controller
        try {
          const resp = await fetch(`http://127.0.0.1:${info.controlPort}/api/events`, {
            signal: controller.signal,
            headers: { Accept: 'text/event-stream' },
          })
          if (!resp.ok || !resp.body) {
            throw new Error(`SSE HTTP ${resp.status}`)
          }
          const reader = resp.body.getReader()
          const decoder = new TextDecoder()
          let buffer = ''

          while (!this.disposed) {
            const { done, value } = await reader.read()
            if (done) break
            buffer += decoder.decode(value, { stream: true })
            const frames = buffer.split(/\r?\n\r?\n/)
            buffer = frames.pop() ?? ''

            for (const frame of frames) {
              this.dispatchSseFrame(frame)
            }
          }
        } catch {
          // Reconnect after brief backoff unless disposed
        } finally {
          if (this.sseAbort === controller) {
            this.sseAbort = null
          }
        }
        if (!this.disposed) {
          await this.waitSseRetry(2000)
        }
      }
    }

    void connect()
  }

  private dispatchSseFrame(frame: string): void {
    const runtimes = this.coordinator.listRuntimes()
    if (runtimes.length === 0) return

    let eventType = 'message'
    const dataLines: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('event:')) {
        eventType = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return
    const rawData = dataLines.join('\n')
    try {
      const parsed = JSON.parse(rawData) as unknown
      if (eventType === 'status') {
        if (this.diagnosticsSink?.isEnabled()) {
          this.diagnosticsSink({
            category: 'engine',
            event: 'sse-status',
            message: redactDiagnosticsText(rawData, 600),
          })
        }
        for (const runtime of runtimes) {
          runtime.sendToMainWindow(IPC_CHANNELS.ENGINE_SSE_STATUS, parsed)
        }
      } else if (eventType === 'log') {
        if (this.diagnosticsSink?.isEnabled()) {
          this.diagnosticsSink({
            category: 'engine',
            event: 'sse-log',
            message: redactDiagnosticsText(rawData, 600),
          })
        }
        // Shells that are not showing the accelerator drop these anyway; skip the
        // serialization entirely instead of paying structured-clone per frame.
        if (!this.hasActiveLogStream(runtimes)) return
        this.queueSseLog(parsed)
      }
    } catch {
      // Ignore malformed SSE JSON payload
    }
  }

  private hasActiveLogStream(runtimes: ProfileRuntime[]): boolean {
    return runtimes.some((runtime) => !this.inactiveLogStreams.has(runtime.profileId))
  }

  private queueSseLog(payload: unknown): void {
    this.pendingSseLogs.push(payload)
    if (this.pendingSseLogs.length > MAX_PENDING_SSE_LOGS) {
      this.pendingSseLogs.splice(0, this.pendingSseLogs.length - MAX_PENDING_SSE_LOGS)
    }
    if (this.logFlushTimer) return
    this.logFlushTimer = setTimeout(() => {
      this.logFlushTimer = null
      this.flushSseLogs()
    }, SSE_LOG_FLUSH_MS)
    this.logFlushTimer.unref?.()
  }

  private flushSseLogs(): void {
    if (this.pendingSseLogs.length === 0) return
    const batch = this.pendingSseLogs.splice(0, this.pendingSseLogs.length)
    for (const runtime of this.coordinator.listRuntimes()) {
      if (this.inactiveLogStreams.has(runtime.profileId)) continue
      runtime.sendToMainWindow(IPC_CHANNELS.ENGINE_SSE_LOGS, batch)
    }
  }

  private buildUserscriptMenuTemplate(
    runtime: ProfileRuntime,
    commands: UserscriptMenuCommand[],
  ): MenuItemConstructorOptions[] {
    const escapeMenuLabel = (text: string): string => text.replace(/&/g, '&&')
    const grouped = new Map<string, { scriptName: string; items: UserscriptMenuCommand[] }>()
    for (const cmd of commands) {
      let group = grouped.get(cmd.scriptId)
      if (!group) {
        group = { scriptName: cmd.scriptName || cmd.scriptId, items: [] }
        grouped.set(cmd.scriptId, group)
      }
      group.items.push(cmd)
    }

    const toMenuItem = (cmd: UserscriptMenuCommand): MenuItemConstructorOptions => ({
      label: escapeMenuLabel(cmd.caption),
      ...(cmd.title ? { toolTip: cmd.title } : {}),
      click: () => {
        runtime.userscriptHost.invokeMenuCommand?.(cmd.pageId, cmd.scriptId, cmd.menuId)
      },
    })

    const groups = Array.from(grouped.values())
    if (groups.length === 1) {
      const only = groups[0]
      return [
        { label: escapeMenuLabel(only.scriptName), enabled: false },
        { type: 'separator' },
        ...only.items.map(toMenuItem),
      ]
    }

    return groups.map((group) => ({
      label: escapeMenuLabel(group.scriptName),
      submenu: group.items.map(toMenuItem),
    }))
  }

  private buildProfileMenuTemplate(runtime: ProfileRuntime): MenuItemConstructorOptions[] {
    const layout = runtime.windowManager.getLayoutState()
    const profiles = this.profileManager.listProfiles()
    const dockState = this.coordinator.getEffectiveDockState(runtime)
    const displayName = (p: { isDefault: boolean; name: string }) =>
      p.isDefault && p.name === DEFAULT_PROFILE_NAME ? this.t('common.defaultAccount') : p.name

    const template: MenuItemConstructorOptions[] = profiles.map((p) => {
      const name = displayName(p)
      if (p.id === layout.profileId) {
        return {
          label: this.t('menus.profileMenu.currentSuffix', { name }),
          type: 'radio',
          checked: true,
          enabled: false,
        }
      }
      return {
        label: p.isRunning
          ? this.t('menus.profileMenu.focusSuffix', { name })
          : this.t('menus.profileMenu.switchPrefix', { name }),
        click: () => {
          if (p.isRunning) {
            void this.coordinator.openProfile(p.id)
          } else {
            void this.coordinator.switchProfile(p.id, runtime)
          }
        },
      }
    })

    const inactiveOthers = profiles.filter((p) => p.id !== layout.profileId && !p.isRunning)
    if (inactiveOthers.length > 0) {
      template.push(
        { type: 'separator' },
        {
          label: this.t('menus.profileMenu.openInNewWindow'),
          submenu: inactiveOthers.map((p) => ({
            label: displayName(p),
            click: () => {
              void this.coordinator.openProfile(p.id)
            },
          })),
        },
      )
    }

    if (layout.profileId !== 'default') {
      const pid = layout.profileId
      const currentSide: WindowDockSide =
        dockState.placements[`profile:${pid}`]?.dockSide ??
        dockState.placements[`profileWindow:${pid}`]?.dockSide ??
        dockState.placements[pid]?.dockSide ??
        dockState.profileWindowMode ??
        'none'
      const dockOptions: Array<{ value: WindowDockSide; label: string }> = [
        { value: 'none', label: this.t('menus.profileMenu.dockFree') },
        { value: 'left', label: this.t('menus.profileMenu.dockLeft') },
        { value: 'right', label: this.t('menus.profileMenu.dockRight') },
      ]
      template.push(
        { type: 'separator' },
        {
          label: this.t('menus.profileMenu.dockDirection'),
          submenu: dockOptions.map((opt) => ({
            label: opt.label,
            type: 'radio',
            checked: currentSide === opt.value,
            click: () => {
              this.coordinator.setProfileDockMode(
                { profileId: pid, dockSide: opt.value },
                runtime,
              )
            },
          })),
        },
      )
    }

    template.push(
      { type: 'separator' },
      {
        label: this.t('menus.profileMenu.manageProfiles'),
        click: () => {
          runtime.windowManager.setActiveTab('accounts')
        },
      },
    )

    return template
  }

  dispose(): void {
    this.disposed = true
    this.sseAbort?.abort()
    this.sseAbort = null
    if (this.sseRetryTimer) {
      clearTimeout(this.sseRetryTimer)
      this.sseRetryTimer = null
    }
    if (this.logFlushTimer) {
      clearTimeout(this.logFlushTimer)
      this.logFlushTimer = null
    }
    this.pendingSseLogs = []
    this.inactiveLogStreams.clear()
    this.sseRetryResolve?.()
    this.tabOverflowMenu.dispose()
  }
}
