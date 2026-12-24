import { ipcMain, type MenuItemConstructorOptions } from 'electron'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import { extractBookmarkUrlFromPageUrl, isBookmarkShownInTopBar } from '@shared/bookmarks'
import { formatDownloadBytes } from '@shared/downloads'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getImmersiveModeShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import {
  DEFAULT_GAME_ENTRY,
  DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  isMobileGameEntry,
  resolveCompanionStartPageUrl,
  sanitizeCompanionStartPage,
  sanitizeTopChromeOrder,
  WINDOW_OPACITY_PRESETS,
  type ActiveRightTab,
  type CompanionStartPageMode,
  type CompanionTitlebarActionPayload,
  type GreeTouchEmulationMode,
  type ImmersiveHandleDragSource,
  type OpenCompanionInput,
  type SetProfileDockModeInput,
  type WindowDockSide,
} from '@shared/types'
import { getSemanticBookmarkMenuIcon } from '../bookmarkMenuIcons'
import { buildQuickSitesMenuItems } from '../quickSitesMenu'
import {
  buildTopBookmarkPopupMenuTemplate,
  buildTopChromeTierAndOrderSubmenu,
} from '../topBookmarkMenu'
import type { ProfileRuntime } from '../profileRuntime'
import { applyUserWindowOpacityChange } from '../windowOpacityController'
import type { IpcContext } from './context'

const VALID_RIGHT_TABS = new Set<string>([
  'tarou',
  'accelerator',
  'bookmarks',
  'floatingBall',
  'accounts',
  'settings',
  'experimental',
])

function buildMainTopChromeSubmenu(ctx: IpcContext): MenuItemConstructorOptions[] {
  const settings = ctx.appSettingsManager?.getSettings?.()
  return buildTopChromeTierAndOrderSubmenu({
    currentTier: settings?.topChromeTier ?? 0,
    currentOrder: sanitizeTopChromeOrder(settings?.topChromeOrder),
    t: (key) => ctx.t(key),
    onSelectTier: (tier) => {
      ctx.appSettingsManager?.setTopChromeTier?.(tier)
    },
    onSelectOrder: (order) => {
      ctx.appSettingsManager?.setTopChromeOrder?.(order)
    },
  })
}

function buildMainQuickSitesMenuItems(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const settings = ctx.appSettingsManager?.getSettings?.()
  const sites =
    typeof ctx.bookmarkManager?.getExternalQuickSites === 'function'
      ? ctx.bookmarkManager.getExternalQuickSites()
      : (settings?.addressBarQuickSites ?? [])
  // Prewarm in the background: the menu below is built from whatever is already in memory, so
  // icons that are still missing only cost the next popup. The very first popup additionally
  // loads the on-disk cache once (see `QuickSiteFaviconService.ensureLoaded`).
  if (sites.length > 0) {
    void ctx.quickSiteFaviconService?.ensureMissingForSites(sites)
  }
  return buildQuickSitesMenuItems({
    sites,
    language: settings?.language ?? 'zh',
    getSiteIcon: (url) => ctx.quickSiteFaviconService?.getMenuIcon(url),
    onOpenSite: (url) => {
      if (isExternalBrowsingUrl(url)) {
        runtime.companionWindows?.open?.({ url })
      } else {
        runtime.windowManager.navigate(url)
        runtime.windowManager.focusGameView?.()
      }
    },
    onApplyPresets: () => {
      if (typeof ctx.bookmarkManager?.applyExternalQuickSitePresets === 'function') {
        ctx.bookmarkManager.applyExternalQuickSitePresets()
        void ctx.quickSiteFaviconService?.ensureMissingForSites(
          ctx.bookmarkManager.getExternalQuickSites(),
        )
        return
      }
      ctx.appSettingsManager?.applyAddressBarQuickSitePresets?.()
    },
    onManageQuickSites: () => runtime.windowManager.openQuickSitesSettings?.(),
  })
}

export function registerLayoutNavIpc(ctx: IpcContext): void {
  /**
   * Layout, navigation, toolbar-menu and dock mutations belong to the shell surfaces only
   * (main shell view / inline tool panel / detached tool panel). Overlays and the game view
   * have their own channels and must never drive the shell.
   */
  const requireShellRuntime = (sender: Electron.WebContents): ProfileRuntime => {
    const runtime = ctx.resolveShellRuntime(sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    return runtime
  }

  ipcMain.handle(IPC_CHANNELS.LAYOUT_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.windowManager.getLayoutState()
  })
  ipcMain.handle(
    IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH,
    (event, width: number, options?: { dragging?: boolean }) => {
      const runtime = requireShellRuntime(event.sender)
      return runtime.windowManager.setRightWidth(width, options)
    },
  )
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, (event, tab: ActiveRightTab) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setActiveTab(tab)
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleRightCollapse()
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleMobageBar()
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleGbfSubmenu()
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, (event, open: boolean) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setTarouManageOpen(open)
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, (event, enabled: boolean) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setSkipRaidAnimCss(Boolean(enabled))
  })
  ipcMain.handle(
    IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION,
    (event, mode: GreeTouchEmulationMode | boolean) => {
      const runtime = requireShellRuntime(event.sender)
      return runtime.windowManager.setGreeTouchEmulation(mode)
    },
  )
  ipcMain.handle(
    IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION,
    (event, enabled: boolean) => {
      const runtime = requireShellRuntime(event.sender)
      return runtime.windowManager.setGreeFocusEmulation(Boolean(enabled))
    },
  )
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM, (event, zoomFactor: number) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setGameZoomFactor(zoomFactor)
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleAlwaysOnTop()
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_TOGGLE_IMMERSIVE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleImmersiveMode()
  })
  ipcMain.handle(IPC_CHANNELS.LAYOUT_SET_IMMERSIVE_TOOLBAR_REVEALED, (event, revealed: boolean) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setImmersiveToolbarRevealed(Boolean(revealed))
  })
  ipcMain.on(
    IPC_CHANNELS.LAYOUT_TOP_CHROME_DRAG_PREVIEW,
    (event, payload?: { extraHeight?: number | null; animateBack?: boolean }) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
      const raw = payload?.extraHeight
      const extraHeight = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
      runtime.windowManager.setTopChromeDragPreview?.(extraHeight, {
        animateBack: Boolean(payload?.animateBack),
      })
    },
  )
  ipcMain.on(IPC_CHANNELS.TOP_TOAST_SET_INTERACTIVE, (event, interactive: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.topToastOverlay?.ownsWebContents(event.sender)) return
    runtime.topToastOverlay.setInteractive(Boolean(interactive))
  })
  ipcMain.on(IPC_CHANNELS.TOP_TOAST_SET_HOVER, (event, hovered: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.topToastOverlay?.ownsWebContents(event.sender)) return
    runtime.topToastOverlay.setHover(Boolean(hovered))
  })
  ipcMain.on(IPC_CHANNELS.TOP_TOAST_ACTION, (event, actionId: string) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.topToastOverlay?.ownsWebContents(event.sender)) return
    if (typeof actionId === 'string' && actionId) {
      runtime.topToastOverlay.handleAction(actionId)
    }
  })
  ipcMain.on(IPC_CHANNELS.IMMERSIVE_HANDLE_CLICK, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.windowManager.setImmersiveToolbarRevealed(true)
  })
  ipcMain.on(IPC_CHANNELS.IMMERSIVE_HANDLE_SET_INTERACTIVE, (event, interactive: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.setInteractive(Boolean(interactive))
  })
  ipcMain.on(
    IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_START,
    (event, source: ImmersiveHandleDragSource) => {
      const runtime = ctx.resolveRuntime(event.sender)
      if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
      runtime.immersiveHandleOverlay.beginDrag(source === 'handle' ? 'handle' : 'strip')
    },
  )
  ipcMain.on(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_MOVE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.updateDrag()
  })
  ipcMain.on(IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_END, (event, canceled?: boolean) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.endDrag(Boolean(canceled))
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.minimizeMainWindow()
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.toggleMaximizeMainWindow()
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.closeMainWindow()
  })
  ipcMain.on(IPC_CHANNELS.TOOL_PANEL_MINIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.toolPanelWindow?.getWebContents?.()) return
    const win = runtime.toolPanelWindow.getWindow?.()
    if (win && !win.isDestroyed()) {
      win.minimize()
    }
  })
  ipcMain.handle(IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    return runtime?.companionWindows.getTitlebarStateBySender(event.sender) ?? null
  })
  ipcMain.on(
    IPC_CHANNELS.COMPANION_TITLEBAR_ACTION,
    (event, payload: CompanionTitlebarActionPayload) => {
      const runtime = ctx.resolveRuntime(event.sender)
      runtime?.companionWindows.handleTitlebarAction(event.sender, payload)
    },
  )

  const isMainWindowShellSender = (
    runtime: NonNullable<ReturnType<IpcContext['resolveShellRuntime']>>,
    sender: Electron.WebContents,
  ): boolean =>
    sender === runtime.windowManager.getShellWebContents() ||
    sender === runtime.windowManager.getInlineToolPanelWebContents()

  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_START, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    const dragAreaHeight =
      ctx.appSettingsManager?.getSettings?.().immersiveDragAreaHeightPx ??
      DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX
    if (dragAreaHeight <= 0) return
    runtime.windowManager.beginMainWindowDrag?.()
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_MOVE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    runtime.windowManager.updateMainWindowDrag?.()
  })
  ipcMain.on(IPC_CHANNELS.WINDOW_DRAG_END, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    runtime.windowManager.endMainWindowDrag?.()
  })

  ipcMain.on(IPC_CHANNELS.GAME_METRICS_CHANGED, (event, rawMetrics: unknown) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    if (event.sender === runtime.windowManager.getAliveGameWebContents()) {
      runtime.windowManager.updateGameMetrics(rawMetrics)
    } else {
      runtime.companionWindows.handleGameMetrics(event.sender, rawMetrics)
    }
  })

  ipcMain.on(IPC_CHANNELS.NAV_GO, (event, url: string) => {
    // Navigation events are fire-and-forget: ignore non-shell senders without throwing.
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    if (runtime.windowManager.getLayoutState().gameLoadError) {
      void ctx.managedProxyManager.syncIfNeeded({ force: true }).finally(() => {
        runtime.windowManager.navigate(url)
      })
      return
    }
    runtime.windowManager.navigate(url)
  })
  ipcMain.on(IPC_CHANNELS.NAV_BACK, (event) => {
    ctx.resolveShellRuntime(event.sender)?.windowManager.goBack()
  })
  ipcMain.on(IPC_CHANNELS.NAV_RELOAD, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    if (runtime.windowManager.getLayoutState().gameLoadError) {
      void ctx.managedProxyManager.syncIfNeeded({ force: true }).finally(() => {
        runtime.windowManager.reload()
      })
      return
    }
    runtime.windowManager.reload()
  })
  ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_MUTE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleMute()
  })
  ipcMain.handle(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleDevTools()
  })
  ipcMain.handle(IPC_CHANNELS.NAV_COPY_CURRENT_URL, (event) => {
    return requireShellRuntime(event.sender).windowManager.copyCurrentUrl()
  })
  ipcMain.on(IPC_CHANNELS.NAV_FOCUS_GAME_VIEW, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.focusGameView()
  })
  ipcMain.on(IPC_CHANNELS.NAV_SET_ADDRESS_BAR_FOCUSED, (event, focused: boolean) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.setAddressBarFocused(Boolean(focused))
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU, (event, anchorX?: number) => {
    const runtime = requireShellRuntime(event.sender)
    const layout = runtime.windowManager.getLayoutState()
    const contentWidth = runtime.getMainWindow()?.getContentSize()[0] ?? 0
    const template: MenuItemConstructorOptions[] = []
    const profileName =
      !layout.profileName ||
      (layout.profileId === 'default' && layout.profileName === DEFAULT_PROFILE_NAME)
        ? ctx.t('common.defaultAccount')
        : layout.profileName
    if (contentWidth > 0 && contentWidth < 520) {
      template.push(
        {
          label: ctx.t('menus.toolbar.currentAccount', { name: profileName }),
          submenu: ctx.buildProfileMenuTemplate(runtime),
        },
        { type: 'separator' },
      )
    }
    const downloads = runtime.downloadManager?.getDownloads?.() ?? []
    if (downloads.length > 0 && typeof ctx.buildDownloadsMenuTemplate === 'function') {
      const active = downloads.find((item) => item.state === 'progressing') ?? null
      let downloadsLabel = ctx.t('menus.toolbar.downloadsMenu')
      if (active) {
        const status =
          active.percent !== null
            ? `${active.percent}%`
            : formatDownloadBytes(active.receivedBytes)
        downloadsLabel = ctx.t('menus.toolbar.downloadsMenuStatus', { status })
      } else if (downloads[0]?.state === 'completed') {
        downloadsLabel = ctx.t('menus.toolbar.downloadsMenuStatus', {
          status: ctx.t('menus.downloads.completed'),
        })
      }
      template.push(
        {
          label: downloadsLabel,
          submenu: ctx.buildDownloadsMenuTemplate(runtime),
        },
        { type: 'separator' },
      )
    }
    template.push(
      {
        label: ctx.t('menus.toolbar.goToUrl', {
          shortcut: getAddressBarShortcutLabel(process.platform),
        }),
        click: () => {
          runtime.windowManager.focusAddressBar()
        },
      },
      {
        label: ctx.t('menus.quickSites.menuLabel'),
        submenu: buildMainQuickSitesMenuItems(ctx, runtime),
      },
      {
        label: ctx.t('menus.toolbar.copyUrl'),
        click: () => {
          runtime.windowManager.copyCurrentUrl()
        },
      },
      {
        label: ctx.t('menus.toolbar.mute'),
        type: 'checkbox',
        checked: layout.isMuted,
        click: () => {
          runtime.windowManager.toggleMute()
        },
      },
      {
        label: ctx.t('menus.toolbar.alwaysOnTop', {
          shortcut: getAlwaysOnTopShortcutLabel(process.platform),
        }),
        type: 'checkbox',
        checked: layout.alwaysOnTop,
        click: () => {
          runtime.windowManager.toggleAlwaysOnTop()
        },
      },
      (() => {
        const settings = ctx.appSettingsManager?.getSettings?.()
        const currentOpacity = settings?.windowOpacity ?? 1
        const onlyWhenUnfocused = Boolean(settings?.windowOpacityOnlyWhenUnfocused)
        const opacityPercent = Math.round(currentOpacity * 100)
        return {
          label:
            opacityPercent < 100
              ? ctx.t('menus.toolbar.windowOpacityMenuActive', { percent: opacityPercent })
              : ctx.t('menus.toolbar.windowOpacityMenu'),
          submenu: [
            ...[...WINDOW_OPACITY_PRESETS].reverse().map((preset) => {
              const pct = Math.round(preset * 100)
              return {
                label:
                  pct === 100
                    ? ctx.t('menus.toolbar.windowOpacityOpaque', {
                        shortcut: getResetWindowOpacityShortcutLabel(process.platform),
                      })
                    : `${pct}%`,
                type: 'radio' as const,
                checked: Math.abs(currentOpacity - preset) <= 0.001,
                click: () => {
                  applyUserWindowOpacityChange({
                    t: ctx.t,
                    runtime,
                    getSettings: () => ctx.appSettingsManager?.getSettings?.(),
                    mutate: () => ctx.appSettingsManager?.setWindowOpacity?.(preset),
                  })
                },
              }
            }),
            { type: 'separator' as const },
            {
              label: ctx.t('menus.toolbar.windowOpacityOnlyWhenUnfocused'),
              type: 'checkbox' as const,
              checked: onlyWhenUnfocused,
              click: () => {
                applyUserWindowOpacityChange({
                  t: ctx.t,
                  runtime,
                  getSettings: () => ctx.appSettingsManager?.getSettings?.(),
                  mutate: () =>
                    ctx.appSettingsManager?.setWindowOpacityOnlyWhenUnfocused?.(!onlyWhenUnfocused),
                })
              },
            },
          ],
        }
      })(),
      {
        label: ctx.t('menus.toolbar.immersiveMode', {
          shortcut: getImmersiveModeShortcutLabel(process.platform),
        }),
        type: 'checkbox',
        checked: Boolean(layout.immersiveMode),
        click: () => {
          runtime.windowManager.toggleImmersiveMode()
        },
      },
    )
    const buildTopChromeTierSubmenu = (): MenuItemConstructorOptions[] =>
      buildMainTopChromeSubmenu(ctx)

    if (layout.immersiveMode) {
      const currentTrigger =
        ctx.appSettingsManager?.getSettings?.().immersiveToolbarTrigger ?? 'handle'
      template.push({
        label: ctx.t('menus.toolbar.immersiveTriggerMenu'),
        submenu: [
          {
            label: ctx.t('settings.window.immersiveTriggerHandle'),
            type: 'radio',
            checked: currentTrigger === 'handle',
            click: () => {
              ctx.appSettingsManager?.setImmersiveToolbarTrigger?.('handle')
            },
          },
          {
            label: ctx.t('settings.window.immersiveTriggerHover'),
            type: 'radio',
            checked: currentTrigger === 'hover',
            click: () => {
              ctx.appSettingsManager?.setImmersiveToolbarTrigger?.('hover')
            },
          },
          {
            label: ctx.t('settings.window.immersiveTriggerShortcut'),
            type: 'radio',
            checked: currentTrigger === 'shortcut',
            click: () => {
              ctx.appSettingsManager?.setImmersiveToolbarTrigger?.('shortcut')
            },
          },
          { type: 'separator' },
          {
            label: ctx.t('menus.toolbar.openImmersiveSettings'),
            click: () => {
              runtime.windowManager.openImmersiveSettings()
            },
          },
        ],
      })
    }
    template.push(
      {
        label: ctx.t('menus.toolbar.topChromeTierMenu'),
        submenu: buildTopChromeTierSubmenu(),
      },
      { type: 'separator' },
      {
        label: layout.rightCollapsed
          ? ctx.t('menus.toolbar.expandPanel')
          : ctx.t('menus.toolbar.collapsePanel'),
        click: () => {
          runtime.windowManager.toggleRightCollapse()
        },
      },
    )
    if (!isMobileGameEntry(layout.gameEntry)) {
      template.push(
        {
          label: ctx.t('menus.toolbar.showMobageBar'),
          type: 'checkbox',
          checked: layout.mobageBarVisible,
          click: () => {
            runtime.windowManager.toggleMobageBar()
          },
        },
        {
          label: ctx.t('menus.toolbar.showGbfSubmenu'),
          type: 'checkbox',
          checked: layout.gbfSubmenuVisible,
          click: () => {
            runtime.windowManager.toggleGbfSubmenu()
          },
        },
      )
    }
    const userscriptCommands = runtime.userscriptHost.getMenuCommands?.() ?? []
    if (userscriptCommands.length > 0) {
      template.push(
        { type: 'separator' },
        {
          label: ctx.t('menus.toolbar.userscriptCommands'),
          submenu: ctx.buildUserscriptMenuTemplate(runtime, userscriptCommands),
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
      const runtime = requireShellRuntime(event.sender)
      const parentWin = ctx.resolveSenderWindow(event.sender, runtime)
      if (!parentWin) return
      const items: Array<{ id: string; label: string }> = []
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        if (!item || typeof item.id !== 'string' || typeof item.label !== 'string') continue
        if (!VALID_RIGHT_TABS.has(item.id)) continue
        items.push({ id: item.id, label: item.label })
      }
      if (items.length === 0) return
      const anchor = payload?.anchor ?? {}
      const offset = ctx.resolveSenderContentOffset?.(event.sender, runtime) ?? { x: 0, y: 0 }
      ctx.tabOverflowMenu.open({
        parent: parentWin,
        items,
        anchor: {
          left: (Number(anchor.left) || 0) + offset.x,
          top: (Number(anchor.top) || 0) + offset.y,
          right: (Number(anchor.right) || 0) + offset.x,
          bottom: (Number(anchor.bottom) || 0) + offset.y,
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

  ipcMain.on(IPC_CHANNELS.TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE, (event, available?: unknown) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const parentWin = ctx.resolveSenderWindow(event.sender, runtime)
    ctx.tabOverflowMenu.setOverflowAvailable?.(event.sender, available === true, parentWin)
  })

  ipcMain.on(IPC_CHANNELS.TAB_OVERFLOW_SELECT, (event, id?: unknown) => {
    if (typeof id !== 'string') return
    ctx.tabOverflowMenu.handleSelect(event.sender, id)
  })

  ipcMain.on(IPC_CHANNELS.TAB_OVERFLOW_CLOSE, (event) => {
    if (ctx.tabOverflowMenu.owns(event.sender)) {
      ctx.tabOverflowMenu.close()
    }
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_PROFILE_MENU, (event, anchorX?: number) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    runtime.windowManager.popupToolbarMenu(
      ctx.buildProfileMenuTemplate(runtime),
      anchorX,
      undefined,
      targetWin,
    )
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_USERSCRIPTS_MENU, (event, anchorX?: number) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    runtime.windowManager.popupToolbarMenu(
      ctx.buildToolbarUserscriptsMenuTemplate(runtime),
      anchorX,
      undefined,
      targetWin,
    )
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_CUSTOM_EXTENSIONS_MENU, (event, anchorX?: number) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    runtime.windowManager.popupToolbarMenu(
      ctx.buildToolbarCustomExtensionsMenuTemplate(runtime),
      anchorX,
      undefined,
      targetWin,
    )
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU, (event, anchorX?: number) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    const startPage = sanitizeCompanionStartPage(
      ctx.appSettingsManager?.getSettings?.().companionStartPage,
    )
    const entry =
      runtime.getEffectiveGameEntry?.() ??
      runtime.windowManager.getLayoutState().gameEntry ??
      DEFAULT_GAME_ENTRY
    const currentUrl = runtime.windowManager.getGameTabInfo?.().url ?? ''

    const formatCustomTarget = (raw: string): string => {
      let text = raw
      if (!raw.startsWith('#')) {
        try {
          const parsed = new URL(raw)
          text = `${parsed.hostname}${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.hash}`
        } catch {
          text = raw
        }
      }
      const truncated = text.length > 28 ? `${text.slice(0, 27)}…` : text
      return truncated.replace(/&/g, '&&')
    }

    const template: MenuItemConstructorOptions[] = [
      {
        label: ctx.t('menus.toolbar.companionOpenCurrent'),
        click: () => {
          runtime.companionWindows.open({ url: currentUrl })
        },
      },
      {
        label: ctx.t('menus.toolbar.companionOpenMypage'),
        click: () => {
          runtime.companionWindows.open({ url: getGameEntryUrl(entry, '#mypage') })
        },
      },
    ]

    if (startPage.customUrl) {
      template.push({
        label: ctx.t('menus.toolbar.companionOpenCustom', {
          target: formatCustomTarget(startPage.customUrl),
        }),
        click: () => {
          const customTarget = resolveCompanionStartPageUrl(
            { mode: 'custom', customUrl: startPage.customUrl },
            { currentUrl, entry },
          )
          runtime.companionWindows.open({ url: customTarget })
        },
      })
    }

    template.push({
      label: ctx.t('menus.quickSites.menuLabel'),
      submenu: buildMainQuickSitesMenuItems(ctx, runtime),
    })

    const modeItems: Array<{ mode: CompanionStartPageMode; labelKey: string }> = [
      { mode: 'current', labelKey: 'settings.window.companionStartCurrent' },
      { mode: 'mypage', labelKey: 'settings.window.companionStartMypage' },
      { mode: 'custom', labelKey: 'settings.window.companionStartCustom' },
    ]

    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.toolbar.companionDefaultModeMenu'),
        submenu: modeItems.map(({ mode, labelKey }) => ({
          label: ctx.t(labelKey),
          type: 'radio',
          checked: startPage.mode === mode,
          click: () => {
            ctx.appSettingsManager?.setCompanionStartPage?.({
              ...startPage,
              mode,
            })
            if (mode === 'custom' && !startPage.customUrl) {
              runtime.windowManager.openCompanionSettings()
            }
          },
        })),
      },
      {
        label: ctx.t('menus.toolbar.companionOpenSettings'),
        click: () => {
          runtime.windowManager.openCompanionSettings()
        },
      },
    )

    const openCount = runtime.companionWindows?.listOpenWindows?.().length ?? 0
    if (openCount > 0) {
      template.push(
        { type: 'separator' },
        {
          label: ctx.t('settings.window.closeAllCompanions'),
          click: () => {
            runtime.companionWindows.closeAll()
          },
        },
      )
    }

    runtime.windowManager.popupToolbarMenu(template, anchorX, undefined, targetWin)
  })

  ipcMain.handle(IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU, (event, anchorX?: number) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime) ?? runtime.getMainWindow()
    const template = buildMainQuickSitesMenuItems(ctx, runtime)
    const hasAnchorX = typeof anchorX === 'number' && Number.isFinite(anchorX)
    const anchorY = hasAnchorX ? runtime.windowManager.getTopAddressBarBottomY?.() : undefined
    runtime.windowManager.popupToolbarMenu(template, anchorX, anchorY, targetWin)
  })

  ipcMain.handle(
    IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU,
    (
      event,
      payload?: {
        mode?: 'all' | 'folder' | 'context'
        anchorX?: number
        bookmarkIndex?: number
        parentId?: number
      },
    ) => {
      const runtime = requireShellRuntime(event.sender)
      const targetWin = ctx.resolveSenderWindow(event.sender, runtime) ?? runtime.getMainWindow()
      const mode = payload?.mode === 'folder' || payload?.mode === 'context' ? payload.mode : 'all'
      const anchorX =
        typeof payload?.anchorX === 'number' && Number.isFinite(payload.anchorX)
          ? payload.anchorX
          : undefined
      const bmState = ctx.bookmarkManager.getState()
      const list = bmState?.list ?? []
      const currentGameUrl = runtime.windowManager.getGameTabInfo?.().url ?? ''
      const normalizedCurrent = extractBookmarkUrlFromPageUrl(currentGameUrl)
      const canAddCurrentPage = Boolean(
        normalizedCurrent &&
          normalizedCurrent !== 'none' &&
          !list.some((item) => item.url === normalizedCurrent && isBookmarkShownInTopBar(item)),
      )
      const settings = ctx.appSettingsManager?.getSettings?.()
      const externalSites =
        typeof ctx.bookmarkManager?.getExternalQuickSites === 'function'
          ? ctx.bookmarkManager.getExternalQuickSites()
          : []
      if (externalSites.length > 0) {
        void ctx.quickSiteFaviconService?.ensureMissingForSites(externalSites)
      }
      const template = buildTopBookmarkPopupMenuTemplate({
        mode,
        list,
        topBarOrder: bmState?.config?.topBarOrder,
        bookmarkIndex: payload?.bookmarkIndex,
        parentId: payload?.parentId,
        currentTier: settings?.topChromeTier ?? 0,
        currentOrder: sanitizeTopChromeOrder(settings?.topChromeOrder),
        language: settings?.language ?? 'zh',
        canAddCurrentPage,
        getSiteIcon: (url) => ctx.quickSiteFaviconService?.getMenuIcon(url),
        getSemanticIcon: (url, hasChildren) =>
          getSemanticBookmarkMenuIcon(url, hasChildren, settings?.theme ?? 'light'),
        t: (key, params) => ctx.t(key, params),
        onActivateBookmark: (index) => {
          ctx.bookmarkManager.activateBookmarkByIndex?.(index, runtime.profileId)
        },
        onOpenInCompanion: (index) => {
          ctx.bookmarkManager.openBookmarkInCompanion?.(index, runtime.profileId)
        },
        onEditBookmark: (index) => {
          if (typeof runtime.windowManager.openBookmarkManager === 'function') {
            runtime.windowManager.openBookmarkManager(index)
          } else {
            runtime.windowManager.setActiveTab('bookmarks')
          }
        },
        onMoveTopBarBookmark: (index, direction) => {
          ctx.bookmarkManager.moveTopBarBookmark?.(index, direction)
        },
        onSetTopBarVisible: (index, visible) => {
          ctx.bookmarkManager.setBookmarkTopBarVisible?.(index, visible)
        },
        onAddCurrentPageToTopBar: () => {
          ctx.bookmarkManager.addCurrentPageToTopBar?.(runtime.profileId)
        },
        onOpenBookmarkManager: () => {
          if (typeof runtime.windowManager.openBookmarkManager === 'function') {
            runtime.windowManager.openBookmarkManager('top-bar')
          } else if (typeof runtime.windowManager.openQuickSitesSettings === 'function') {
            runtime.windowManager.openQuickSitesSettings()
          } else {
            runtime.windowManager.setActiveTab('bookmarks')
          }
        },
        onSelectTier: (tier) => {
          ctx.appSettingsManager?.setTopChromeTier?.(tier)
        },
        onSelectOrder: (order) => {
          ctx.appSettingsManager?.setTopChromeOrder?.(order)
        },
      })

      const anchorY =
        anchorX !== undefined
          ? (runtime.windowManager.getTopBookmarkBarBottomY?.() ??
            runtime.windowManager.getEffectiveTopBarHeight())
          : undefined
      runtime.windowManager.popupToolbarMenu(template, anchorX, anchorY, targetWin)
    },
  )

  // Companion windows are spawned from the shell surfaces only (main shell / inline panel /
  // detached tool panel); `companionTitlebarPreload` uses its own channels instead.
  ipcMain.handle(IPC_CHANNELS.COMPANION_OPEN_URL, (event, input?: OpenCompanionInput) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const explicitUrl = typeof input?.url === 'string' && input.url.trim() ? input.url : undefined
    const targetUrl =
      explicitUrl ??
      resolveCompanionStartPageUrl(ctx.appSettingsManager?.getSettings?.().companionStartPage, {
        currentUrl: runtime.windowManager.getGameTabInfo().url,
        entry:
          runtime.getEffectiveGameEntry?.() ??
          runtime.windowManager.getLayoutState().gameEntry ??
          DEFAULT_GAME_ENTRY,
      })
    runtime.companionWindows.open({
      url: targetUrl,
      dockSide: input?.dockSide,
      ...(input?.forceNewWindow ? { forceNewWindow: true } : {}),
    })
  })
  ipcMain.handle(IPC_CHANNELS.COMPANION_CLOSE_ALL, (event) => {
    ctx.resolveShellRuntime(event.sender)?.companionWindows.closeAll()
  })

  ipcMain.handle(IPC_CHANNELS.DOCK_GET_STATE, (event) =>
    ctx.coordinator.getEffectiveDockState(ctx.resolveRuntime(event.sender)),
  )
  ipcMain.handle(IPC_CHANNELS.DOCK_SET_TOOL_PANEL_MODE, (event, mode: WindowDockSide) => {
    const runtime = requireShellRuntime(event.sender)
    runtime.windowDockManager.setToolPanelMode(mode)
    return ctx.coordinator.getEffectiveDockState(runtime)
  })
  ipcMain.handle(IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE, (event, mode: WindowDockSide) => {
    return requireShellRuntime(event.sender).windowDockManager.setExtensionPopupMode(mode)
  })
  ipcMain.handle(IPC_CHANNELS.DOCK_SET_COMPANION_MODE, (event, mode: WindowDockSide) => {
    return requireShellRuntime(event.sender).windowDockManager.setCompanionMode(mode)
  })
  ipcMain.handle(
    IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE,
    (event, input: SetProfileDockModeInput) =>
      ctx.coordinator.setProfileDockMode(input, requireShellRuntime(event.sender)),
  )
  ipcMain.handle(IPC_CHANNELS.TOOL_PANEL_CLOSE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    runtime.toolPanelWindow.hide()
    runtime.windowManager.markUserHiddenToolPanel()
    return runtime.windowManager.getLayoutState()
  })
}
