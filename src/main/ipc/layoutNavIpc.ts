import type { MenuItemConstructorOptions, NativeImage, WebContents } from 'electron'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import {
  sanitizeOverflowBookmarkIndices,
  sanitizeTopBookmarkMenuMode,
} from '@shared/bookmarks'
import { formatDownloadBytes } from '@shared/downloads'
import { formatFloatingBallUrlLabel } from '@shared/floatingBall'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import {
  getAddressBarShortcutLabel,
  getAlwaysOnTopShortcutLabel,
  getHardReloadShortcutLabel,
  getImmersiveModeShortcutLabel,
  getResetWindowOpacityShortcutLabel,
} from '@shared/platform'
import { getToolbarItemVisibility, resolveToolbarItemId, type ToolbarItemId } from '@shared/toolbar'
import {
  DEFAULT_GAME_ENTRY,
  DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX,
  DEFAULT_PROFILE_NAME,
  getGameEntryUrl,
  isMobileGameEntry,
  resolveCompanionStartPageUrl,
  resolveTopChromeToggleTransition,
  sanitizeCompanionStartPage,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  WINDOW_OPACITY_PRESETS,
  type ActiveRightTab,
  type CompanionStartPageMode,
} from '@shared/types'
import { getSemanticBookmarkMenuIcon } from '../bookmarkMenuIcons'
import { buildQuickSitesMenuItems } from '../quickSitesMenu'
import { createToolbarMenuIconHelpers } from '../toolbarMenuIcons'
import {
  buildBookmarkOverflowMenuPayload,
  buildTopBookmarkPopupMenuTemplate,
  buildTopChromeTierAndOrderSubmenu,
  canAddCurrentPageToTopBar,
} from '../topBookmarkMenu'
import type { ProfileRuntime } from '../profileRuntime'
import type { TopToastOverlay } from '../topToastOverlay'
import { applyUserWindowOpacityChange } from '../windowOpacityController'
import type { IpcContext } from './context'
import { handleTypedIpc, onTypedIpc } from './typedRegister'

/**
 * Resolves the exact TopToastOverlay instance owning `sender` (the main-window toast
 * or a transient login-popup toast). Falls back to `runtime.topToastOverlay` only for
 * minimal test doubles that do not implement `resolveTopToastOverlayForSender`.
 */
export function resolveTopToastOverlayForIpc(
  runtime: ProfileRuntime,
  sender: WebContents,
): TopToastOverlay | null {
  if (typeof runtime.resolveTopToastOverlayForSender === 'function') {
    return runtime.resolveTopToastOverlayForSender(sender)
  }
  return runtime.topToastOverlay?.ownsWebContents(sender) ? runtime.topToastOverlay : null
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
  const { quickSitesActionIcon } = createToolbarMenuIconHelpers(settings?.theme)
  return buildQuickSitesMenuItems({
    sites,
    language: settings?.language ?? 'zh',
    getSiteIcon: (url) => ctx.quickSiteFaviconService?.getMenuIcon(url),
    getActionIcon: quickSitesActionIcon,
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

function buildWindowOpacityMenuItems(
  ctx: IpcContext,
  runtime: ProfileRuntime,
  icon?: NativeImage,
): { label: string; icon?: NativeImage; submenu: MenuItemConstructorOptions[] } {
  const settings = ctx.appSettingsManager?.getSettings?.()
  const currentOpacity = settings?.windowOpacity ?? 1
  const onlyWhenUnfocused = Boolean(settings?.windowOpacityOnlyWhenUnfocused)
  const opacityPercent = Math.round(currentOpacity * 100)
  return {
    label:
      opacityPercent < 100
        ? ctx.t('menus.toolbar.windowOpacityMenuActive', { percent: opacityPercent })
        : ctx.t('menus.toolbar.windowOpacityMenu'),
    ...(icon ? { icon } : {}),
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
}

function buildOverflowFloatingBallsSubmenu(
  ctx: IpcContext,
  runtime: ProfileRuntime,
): MenuItemConstructorOptions[] {
  const state = runtime.floatingBallManager?.getState?.()
  const balls = (state?.balls ?? []).filter(
    (ball) => ball.enabled && ball.displayMode === 'toolbar',
  )
  const items: MenuItemConstructorOptions[] = balls.map((ball) => {
    const targetLabel = ball.savedUrl ? formatFloatingBallUrlLabel(ball.savedUrl) : ''
    const displayName = (ball.name || ball.id).replace(/&/g, '&&')
    const label = targetLabel
      ? `${displayName} · ${targetLabel.replace(/&/g, '&&')}`
      : displayName
    return {
      label,
      click: () => {
        if (ball.savedUrl) {
          runtime.floatingBallManager.navigateSaved(ball.id)
        } else {
          runtime.floatingBallManager.saveCurrentUrl(ball.id)
        }
        runtime.windowManager.focusGameView?.()
      },
    }
  })
  if (items.length > 0) {
    items.push({ type: 'separator' })
  }
  items.push({
    label: ctx.t('menus.floatingBall.manageSettings'),
    click: () => {
      runtime.windowManager.openFloatingBallSettings?.()
    },
  })
  return items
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

  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) throw new Error('No active profile runtime')
    return runtime.windowManager.getLayoutState()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH, (event, width, options) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setRightWidth(width, options)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, (event, tab) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setActiveTab(tab)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleRightCollapse()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOGGLE_MOBAGE_BAR, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleMobageBar()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOGGLE_GBF_SUBMENU, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleGbfSubmenu()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_TAROU_MANAGE, (event, open) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setTarouManageOpen(open)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_SKIP_RAID_ANIM_CSS, (event, enabled) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setSkipRaidAnimCss(Boolean(enabled))
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_GREE_TOUCH_EMULATION, (event, mode) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setGreeTouchEmulation(mode)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_GREE_FOCUS_EMULATION, (event, enabled) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setGreeFocusEmulation(Boolean(enabled))
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_GAME_ZOOM, (event, zoomFactor) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setGameZoomFactor(zoomFactor)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOGGLE_ALWAYS_ON_TOP, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleAlwaysOnTop()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOGGLE_IMMERSIVE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleImmersiveMode()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.LAYOUT_SET_IMMERSIVE_TOOLBAR_REVEALED, (event, revealed) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.setImmersiveToolbarRevealed(Boolean(revealed))
  })
  onTypedIpc(ctx, IPC_CHANNELS.LAYOUT_TOP_CHROME_DRAG_PREVIEW, (event, payload) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    const raw = payload?.extraHeight
    const extraHeight = typeof raw === 'number' && Number.isFinite(raw) ? raw : null
    runtime.windowManager.setTopChromeDragPreview?.(extraHeight, {
      animateBack: Boolean(payload?.animateBack),
    })
  })
  onTypedIpc(ctx, IPC_CHANNELS.TOP_TOAST_SET_INTERACTIVE, (event, interactive) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const overlay = resolveTopToastOverlayForIpc(runtime, event.sender)
    overlay?.setInteractive(Boolean(interactive))
  })
  onTypedIpc(ctx, IPC_CHANNELS.TOP_TOAST_SET_HOVER, (event, hovered) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const overlay = resolveTopToastOverlayForIpc(runtime, event.sender)
    overlay?.setHover(Boolean(hovered))
  })
  onTypedIpc(ctx, IPC_CHANNELS.TOP_TOAST_ACTION, (event, actionId) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    const overlay = resolveTopToastOverlayForIpc(runtime, event.sender)
    if (overlay && typeof actionId === 'string' && actionId) {
      overlay.handleAction(actionId)
    }
  })
  onTypedIpc(ctx, IPC_CHANNELS.IMMERSIVE_HANDLE_CLICK, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.windowManager.setImmersiveToolbarRevealed(true)
  })
  onTypedIpc(ctx, IPC_CHANNELS.IMMERSIVE_HANDLE_SET_INTERACTIVE, (event, interactive) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.setInteractive(Boolean(interactive))
  })
  onTypedIpc(ctx, IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_START, (event, source) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.beginDrag(source === 'handle' ? 'handle' : 'strip')
  })
  onTypedIpc(ctx, IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_MOVE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.updateDrag()
  })
  onTypedIpc(ctx, IPC_CHANNELS.IMMERSIVE_HANDLE_DRAG_END, (event, canceled) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime || !runtime.immersiveHandleOverlay?.ownsWebContents(event.sender)) return
    runtime.immersiveHandleOverlay.endDrag(Boolean(canceled))
  })
  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_MINIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.minimizeMainWindow()
  })
  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_TOGGLE_MAXIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.toggleMaximizeMainWindow()
  })
  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_CLOSE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.closeMainWindow()
  })
  onTypedIpc(ctx, IPC_CHANNELS.TOOL_PANEL_MINIMIZE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.toolPanelWindow?.getWebContents?.()) return
    const win = runtime.toolPanelWindow.getWindow?.()
    if (win && !win.isDestroyed()) {
      win.minimize()
    }
  })
  handleTypedIpc(ctx, IPC_CHANNELS.COMPANION_TITLEBAR_GET_STATE, (event) => {
    const runtime = ctx.resolveRuntime(event.sender)
    return runtime?.companionWindows.getTitlebarStateBySender(event.sender) ?? null
  })
  onTypedIpc(ctx, IPC_CHANNELS.COMPANION_TITLEBAR_ACTION, (event, payload) => {
    const runtime = ctx.resolveRuntime(event.sender)
    runtime?.companionWindows.handleTitlebarAction(event.sender, payload)
  })

  const isMainWindowShellSender = (
    runtime: NonNullable<ReturnType<IpcContext['resolveShellRuntime']>>,
    sender: Electron.WebContents,
  ): boolean =>
    sender === runtime.windowManager.getShellWebContents() ||
    sender === runtime.windowManager.getInlineToolPanelWebContents()

  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_DRAG_START, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    const dragAreaHeight =
      ctx.appSettingsManager?.getSettings?.().immersiveDragAreaHeightPx ??
      DEFAULT_IMMERSIVE_DRAG_AREA_HEIGHT_PX
    if (dragAreaHeight <= 0) return
    runtime.windowManager.beginMainWindowDrag?.()
  })
  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_DRAG_MOVE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    runtime.windowManager.updateMainWindowDrag?.()
  })
  onTypedIpc(ctx, IPC_CHANNELS.WINDOW_DRAG_END, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || !isMainWindowShellSender(runtime, event.sender)) return
    runtime.windowManager.endMainWindowDrag?.()
  })

  onTypedIpc(ctx, IPC_CHANNELS.GAME_METRICS_CHANGED, (event, rawMetrics) => {
    const runtime = ctx.resolveRuntime(event.sender)
    if (!runtime) return
    if (event.sender === runtime.windowManager.getAliveGameWebContents()) {
      runtime.windowManager.updateGameMetrics(rawMetrics)
    } else {
      runtime.companionWindows.handleGameMetrics(event.sender, rawMetrics)
    }
  })

  onTypedIpc(ctx, IPC_CHANNELS.NAV_GO, (event, url) => {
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
  onTypedIpc(ctx, IPC_CHANNELS.NAV_BACK, (event) => {
    ctx.resolveShellRuntime(event.sender)?.windowManager.goBack()
  })
  onTypedIpc(ctx, IPC_CHANNELS.NAV_RELOAD, (event) => {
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
  onTypedIpc(ctx, IPC_CHANNELS.NAV_HARD_RELOAD, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    if (runtime.windowManager.getLayoutState().gameLoadError) {
      void ctx.managedProxyManager.syncIfNeeded({ force: true }).finally(() => {
        runtime.windowManager.reloadIgnoringCache()
      })
      return
    }
    runtime.windowManager.reloadIgnoringCache()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.NAV_TOGGLE_MUTE, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleMute()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS, (event) => {
    const runtime = requireShellRuntime(event.sender)
    return runtime.windowManager.toggleDevTools()
  })
  handleTypedIpc(ctx, IPC_CHANNELS.NAV_COPY_CURRENT_URL, (event) =>
    requireShellRuntime(event.sender).windowManager.copyCurrentUrl(),
  )
  onTypedIpc(ctx, IPC_CHANNELS.NAV_FOCUS_GAME_VIEW, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.focusGameView()
  })
  onTypedIpc(ctx, IPC_CHANNELS.NAV_SET_ADDRESS_BAR_FOCUSED, (event, focused) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime || event.sender !== runtime.windowManager.getShellWebContents()) return
    runtime.windowManager.setAddressBarFocused(Boolean(focused))
  })

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_WINDOW_OPACITY_MENU, (event, anchorX) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    const opacityMenu = buildWindowOpacityMenuItems(ctx, runtime)
    runtime.windowManager.popupToolbarMenu(opacityMenu.submenu, anchorX, undefined, targetWin)
  })

  const buildReloadMenuItems = (
    runtime: ProfileRuntime,
    menuIcon: ReturnType<typeof createToolbarMenuIconHelpers>['menuIcon'],
  ): MenuItemConstructorOptions[] => [
    {
      label: ctx.t('toolbar.reload'),
      ...menuIcon('reload'),
      click: () => runtime.windowManager.reload(),
    },
    {
      label: ctx.t('menus.toolbar.hardReload', {
        shortcut: getHardReloadShortcutLabel(process.platform),
      }),
      ...menuIcon('reload'),
      click: () => runtime.windowManager.reloadIgnoringCache(),
    },
  ]

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_RELOAD_MENU, (event, anchorX) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    const settings = ctx.appSettingsManager?.getSettings?.()
    const { menuIcon } = createToolbarMenuIconHelpers(settings?.theme)
    runtime.windowManager.popupToolbarMenu(
      buildReloadMenuItems(runtime, menuIcon),
      anchorX,
      undefined,
      targetWin,
    )
  })

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_MORE_MENU, (event, anchorX, options) => {
    const runtime = requireShellRuntime(event.sender)
    const layout = runtime.windowManager.getLayoutState()
    const settings = ctx.appSettingsManager?.getSettings?.()
    const { menuIcon, dotIcon } = createToolbarMenuIconHelpers(settings?.theme)
    const contentWidth = runtime.getMainWindow()?.getContentSize()[0] ?? 0
    const template: MenuItemConstructorOptions[] = []

    const rawOverflowIds = Array.isArray(options?.overflowIds) ? options.overflowIds : []
    const overflowSet = new Set<ToolbarItemId>()
    const overflowList: ToolbarItemId[] = []
    for (const rawId of rawOverflowIds) {
      const id = resolveToolbarItemId(rawId)
      if (!id || overflowSet.has(id)) continue
      overflowSet.add(id)
      overflowList.push(id)
    }

    // Surface narrow-window overflowed toolbar buttons at the top of the More menu so
    // nothing is ever unreachable when the toolbar shrinks to protect the drag spacer.
    // Items that already have dedicated entries below (mute, alwaysOnTop, profile, etc.)
    // are NOT duplicated here; they remain in their canonical slots below.
    const overflowTopItems: MenuItemConstructorOptions[] = []
    for (const id of overflowList) {
      if (id === 'back') {
        overflowTopItems.push({
          label: ctx.t('toolbar.back'),
          ...menuIcon('back'),
          click: () => runtime.windowManager.goBack(),
        })
      } else if (id === 'reload') {
        overflowTopItems.push(...buildReloadMenuItems(runtime, menuIcon))
      } else if (id === 'home') {
        overflowTopItems.push({
          label: ctx.t('toolbar.home'),
          ...menuIcon('home'),
          click: () =>
            runtime.windowManager.navigate(getGameEntryUrl(layout.gameEntry, '#mypage')),
        })
      } else if (id === 'companion') {
        overflowTopItems.push({
          label: ctx.t('toolbar.companion'),
          ...menuIcon('companion'),
          click: () => runtime.companionWindows?.open?.(),
        })
      } else if (id === 'primaryExtensionPanel') {
        if (runtime.tarouHost?.getStatus?.().loaded) {
          overflowTopItems.push({
            label: ctx.t('tabs.openWindowPanel'),
            ...menuIcon('extension-panel'),
            click: () => {
              const gameTabId = runtime.windowManager.getGameTabInfo().id
              const viewPath = runtime.extensionBridge?.resolveQuickViewPath?.(
                'WindowPanel',
                gameTabId,
              )
              if (viewPath) {
                runtime.extensionBridge?.openExtensionPopup?.(viewPath)
              }
            },
          })
        }
      } else if (id === 'userscripts') {
        if (typeof ctx.buildToolbarUserscriptsMenuTemplate === 'function') {
          overflowTopItems.push({
            label: ctx.t('toolbar.userscriptsMenuLabel'),
            ...menuIcon('userscripts'),
            submenu: ctx.buildToolbarUserscriptsMenuTemplate(runtime),
          })
        }
      } else if (id === 'customExtensions') {
        if (typeof ctx.buildToolbarCustomExtensionsMenuTemplate === 'function') {
          overflowTopItems.push({
            label: ctx.t('toolbar.customExtensionsMenuLabel'),
            ...menuIcon('extensions'),
            submenu: ctx.buildToolbarCustomExtensionsMenuTemplate(runtime),
          })
        }
      } else if (id === 'devtools') {
        const devToolsOpen = Boolean(layout.isDevToolsOpen)
        overflowTopItems.push({
          label: devToolsOpen
            ? ctx.t('menus.toolbar.closeDevtools')
            : ctx.t('menus.toolbar.openDevtools'),
          ...menuIcon('devtools', devToolsOpen ? 'accent' : 'default'),
          click: () => {
            runtime.windowManager.toggleDevTools()
          },
        })
      }
    }
    const topToolbarConfig = settings?.topToolbar
    // If the user explicitly hid Reload from the top toolbar, keep a 1-click Reload entry in `...`
    // (avoiding duplicates if it already overflowed due to narrow width).
    if (
      !overflowSet.has('reload') &&
      getToolbarItemVisibility(topToolbarConfig, 'reload') === 'hidden'
    ) {
      overflowTopItems.push(...buildReloadMenuItems(runtime, menuIcon))
    }
    if (options?.floatingBallsOverflowed) {
      overflowTopItems.push({
        label: ctx.t('tabs.floatingBall'),
        ...menuIcon('floating-ball'),
        submenu: buildOverflowFloatingBallsSubmenu(ctx, runtime),
      })
    }
    if (overflowTopItems.length > 0) {
      template.push(...overflowTopItems, { type: 'separator' })
    }

    const profileName =
      !layout.profileName ||
      (layout.profileId === 'default' && layout.profileName === DEFAULT_PROFILE_NAME)
        ? ctx.t('common.defaultAccount')
        : layout.profileName
    const profileToolbarVis = getToolbarItemVisibility(topToolbarConfig, 'profile')
    const isProfileHiddenFromToolbar =
      profileToolbarVis === 'hidden' ||
      (profileToolbarVis === 'multi-only' && (ctx.profileManager?.listProfiles?.().length ?? 1) <= 1)
    if (
      (contentWidth > 0 && contentWidth < 520) ||
      overflowSet.has('profile') ||
      isProfileHiddenFromToolbar
    ) {
      template.push(
        {
          label: ctx.t('menus.toolbar.currentAccount', { name: profileName }),
          ...dotIcon(layout.profileColor),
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
          ...menuIcon('download', active ? 'accent' : 'default'),
          submenu: ctx.buildDownloadsMenuTemplate(runtime),
        },
        { type: 'separator' },
      )
    }
    const opacityPercent = Math.round((settings?.windowOpacity ?? 1) * 100)
    const opacityIcon = menuIcon('window-opacity', opacityPercent < 100 ? 'accent' : 'default').icon
    const alwaysOnTopShortcut = getAlwaysOnTopShortcutLabel(process.platform)
    const immersiveShortcut = getImmersiveModeShortcutLabel(process.platform)
    const immersiveActive = Boolean(layout.immersiveMode)
    template.push(
      {
        label: ctx.t('menus.toolbar.goToUrl', {
          shortcut: getAddressBarShortcutLabel(process.platform),
        }),
        ...menuIcon('go-to-url'),
        click: () => {
          runtime.windowManager.focusAddressBar()
        },
      },
      {
        label: ctx.t('menus.quickSites.menuLabel'),
        ...menuIcon('quick-sites'),
        submenu: buildMainQuickSitesMenuItems(ctx, runtime),
      },
      {
        label: ctx.t('menus.toolbar.copyUrl'),
        ...menuIcon('copy-url'),
        click: () => {
          runtime.windowManager.copyCurrentUrl()
        },
      },
      {
        label: layout.isMuted ? ctx.t('menus.toolbar.unmute') : ctx.t('menus.toolbar.mute'),
        ...menuIcon(
          layout.isMuted ? 'volume-on' : 'volume-off',
          layout.isMuted ? 'warning' : 'default',
        ),
        click: () => {
          runtime.windowManager.toggleMute()
        },
      },
      {
        label: layout.alwaysOnTop
          ? ctx.t('menus.toolbar.unpinAlwaysOnTop', { shortcut: alwaysOnTopShortcut })
          : ctx.t('menus.toolbar.alwaysOnTop', { shortcut: alwaysOnTopShortcut }),
        ...menuIcon(
          layout.alwaysOnTop ? 'pin-off' : 'pin',
          layout.alwaysOnTop ? 'accent' : 'default',
        ),
        click: () => {
          runtime.windowManager.toggleAlwaysOnTop()
        },
      },
      buildWindowOpacityMenuItems(ctx, runtime, opacityIcon),
      {
        label: immersiveActive
          ? ctx.t('menus.toolbar.exitImmersiveMode', { shortcut: immersiveShortcut })
          : ctx.t('menus.toolbar.immersiveMode', { shortcut: immersiveShortcut }),
        ...menuIcon(
          immersiveActive ? 'immersive-exit' : 'immersive-enter',
          immersiveActive ? 'accent' : 'default',
        ),
        click: () => {
          runtime.windowManager.toggleImmersiveMode()
        },
      },
    )
    const buildTopChromeTierSubmenu = (): MenuItemConstructorOptions[] =>
      buildMainTopChromeSubmenu(ctx)

    if (immersiveActive) {
      const currentTrigger = settings?.immersiveToolbarTrigger ?? 'handle'
      template.push({
        label: ctx.t('menus.toolbar.immersiveTriggerMenu'),
        ...menuIcon('immersive-trigger'),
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
        ...menuIcon('top-chrome'),
        submenu: buildTopChromeTierSubmenu(),
      },
      { type: 'separator' },
      {
        label: layout.rightCollapsed
          ? ctx.t('menus.toolbar.expandPanel')
          : ctx.t('menus.toolbar.collapsePanel'),
        ...menuIcon('tool-panel'),
        click: () => {
          runtime.windowManager.toggleRightCollapse()
        },
      },
    )
    if (!isMobileGameEntry(layout.gameEntry)) {
      template.push(
        {
          label: layout.mobageBarVisible
            ? ctx.t('menus.toolbar.hideMobageBar')
            : ctx.t('menus.toolbar.showMobageBar'),
          ...menuIcon(
            layout.mobageBarVisible ? 'panel-left-close' : 'panel-left',
            layout.mobageBarVisible ? 'accent' : 'default',
          ),
          click: () => {
            runtime.windowManager.toggleMobageBar()
          },
        },
        {
          label: layout.gbfSubmenuVisible
            ? ctx.t('menus.toolbar.hideGbfSubmenu')
            : ctx.t('menus.toolbar.showGbfSubmenu'),
          ...menuIcon(
            layout.gbfSubmenuVisible ? 'panel-right-close' : 'panel-right',
            layout.gbfSubmenuVisible ? 'accent' : 'default',
          ),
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
          ...menuIcon('userscripts'),
          submenu: ctx.buildUserscriptMenuTemplate(runtime, userscriptCommands),
        },
      )
    }
    template.push(
      { type: 'separator' },
      {
        label: ctx.t('menus.toolbar.customizeTopToolbar'),
        ...menuIcon('customize-toolbar'),
        click: () => {
          runtime.windowManager.openTopToolbarSettings?.()
        },
      },
    )
    runtime.windowManager.popupToolbarMenu(template, anchorX)
  })

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_OPEN_TAB_OVERFLOW, (event, payload) => {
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
  })

  onTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_SET_TAB_OVERFLOW_AVAILABLE, (event, available) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const parentWin = ctx.resolveSenderWindow(event.sender, runtime)
    ctx.tabOverflowMenu.setOverflowAvailable?.(event.sender, available === true, parentWin)
  })

  onTypedIpc(ctx, IPC_CHANNELS.TAB_OVERFLOW_SELECT, (event, id) => {
    if (typeof id !== 'string') return
    ctx.tabOverflowMenu.handleSelect(event.sender, id)
  })

  onTypedIpc(ctx, IPC_CHANNELS.TAB_OVERFLOW_CLOSE, (event) => {
    if (ctx.tabOverflowMenu.owns(event.sender)) {
      ctx.tabOverflowMenu.close()
    }
  })

  onTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_PREWARM_BOOKMARK_OVERFLOW, (event) => {
    if (!ctx.resolveShellRuntime(event.sender)) return
    ctx.bookmarkOverflowMenu?.prewarm()
  })

  onTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_SYNC_BOOKMARK_OVERFLOW, (event, rawIndices) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) return
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime) ?? runtime.getMainWindow()
    ctx.bookmarkOverflowMenu?.syncOverflowIndices(
      targetWin,
      sanitizeOverflowBookmarkIndices(rawIndices),
    )
  })

  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERFLOW_ACTION, (event, action) => {
    ctx.bookmarkOverflowMenu?.handleAction(event.sender, action)
  })

  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERFLOW_RESIZE, (event, height) => {
    ctx.bookmarkOverflowMenu?.handleResize(event.sender, height)
  })

  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERFLOW_READY, (event, seq) => {
    ctx.bookmarkOverflowMenu?.handleReady(event.sender, seq)
  })

  onTypedIpc(ctx, IPC_CHANNELS.BOOKMARK_OVERFLOW_CLOSE, (event) => {
    if (ctx.bookmarkOverflowMenu?.owns(event.sender)) {
      ctx.bookmarkOverflowMenu.close()
    }
  })

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_PROFILE_MENU, (event, anchorX) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
    runtime.windowManager.popupToolbarMenu(
      ctx.buildProfileMenuTemplate(runtime),
      anchorX,
      undefined,
      targetWin,
    )
  })

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.TOOLBAR_POPUP_USERSCRIPTS_MENU,
    (event, anchorX) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) return
      const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
      runtime.windowManager.popupToolbarMenu(
        ctx.buildToolbarUserscriptsMenuTemplate(runtime),
        anchorX,
        undefined,
        targetWin,
      )
    },
    { unauthorizedReturn: () => undefined },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.TOOLBAR_POPUP_CUSTOM_EXTENSIONS_MENU,
    (event, anchorX) => {
      const runtime = ctx.resolveShellRuntime(event.sender)
      if (!runtime) return
      const targetWin = ctx.resolveSenderWindow(event.sender, runtime)
      runtime.windowManager.popupToolbarMenu(
        ctx.buildToolbarCustomExtensionsMenuTemplate(runtime),
        anchorX,
        undefined,
        targetWin,
      )
    },
    { unauthorizedReturn: () => undefined },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.TOOLBAR_POPUP_COMPANION_MENU,
    (event, anchorX) => {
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

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_QUICK_SITES_MENU, (event, anchorX, rawAnchorY) => {
    const runtime = requireShellRuntime(event.sender)
    const targetWin = ctx.resolveSenderWindow(event.sender, runtime) ?? runtime.getMainWindow()
    const template = buildMainQuickSitesMenuItems(ctx, runtime)
    const hasAnchorX = typeof anchorX === 'number' && Number.isFinite(anchorX)
    const explicitAnchorY =
      typeof rawAnchorY === 'number' && Number.isFinite(rawAnchorY) && rawAnchorY >= 0 && rawAnchorY <= 200
        ? Math.round(rawAnchorY)
        : undefined
    const anchorY = hasAnchorX
      ? (explicitAnchorY ?? runtime.windowManager.getTopAddressBarBottomY?.())
      : undefined
    runtime.windowManager.popupToolbarMenu(template, anchorX, anchorY, targetWin)
  })

  handleTypedIpc(ctx, IPC_CHANNELS.TOOLBAR_POPUP_BOOKMARK_MENU, (event, payload) => {
      const runtime = requireShellRuntime(event.sender)
      const targetWin = ctx.resolveSenderWindow(event.sender, runtime) ?? runtime.getMainWindow()
      const mode = sanitizeTopBookmarkMenuMode(payload?.mode)
      const overflowBookmarkIndices =
        mode === 'overflow'
          ? sanitizeOverflowBookmarkIndices(payload?.overflowBookmarkIndices)
          : undefined
      const anchorX =
        typeof payload?.anchorX === 'number' && Number.isFinite(payload.anchorX)
          ? payload.anchorX
          : undefined
      const externalSites =
        typeof ctx.bookmarkManager?.getExternalQuickSites === 'function'
          ? ctx.bookmarkManager.getExternalQuickSites()
          : []
      if (externalSites.length > 0) {
        void ctx.quickSiteFaviconService?.ensureMissingForSites(externalSites)
      }

      const anchorY =
        anchorX !== undefined
          ? (runtime.windowManager.getTopBookmarkBarBottomY?.() ??
            runtime.windowManager.getEffectiveTopBarHeight())
          : undefined

      const openBookmarkManager = (target?: number | 'top-bar'): void => {
        if (typeof runtime.windowManager.openBookmarkManager === 'function') {
          runtime.windowManager.openBookmarkManager(target)
        } else if (
          target === 'top-bar' &&
          typeof runtime.windowManager.openQuickSitesSettings === 'function'
        ) {
          runtime.windowManager.openQuickSitesSettings()
        } else {
          runtime.windowManager.setActiveTab('bookmarks')
        }
      }

      const buildNativeTemplate = (
        templateMode: typeof mode,
        overrideBookmarkIndex?: number,
      ): MenuItemConstructorOptions[] => {
        const latestState = ctx.bookmarkManager.getState()
        const latestList = latestState?.list ?? []
        const latestSettings = ctx.appSettingsManager?.getSettings?.()
        const { topBookmarkActionIcon } = createToolbarMenuIconHelpers(latestSettings?.theme)
        return buildTopBookmarkPopupMenuTemplate({
          mode: templateMode,
          list: latestList,
          topBarOrder: latestState?.config?.topBarOrder,
          bookmarkIndex: overrideBookmarkIndex ?? payload?.bookmarkIndex,
          parentId: payload?.parentId,
          overflowBookmarkIndices,
          currentTier: latestSettings?.topChromeTier ?? 0,
          currentOrder: sanitizeTopChromeOrder(latestSettings?.topChromeOrder),
          language: latestSettings?.language ?? 'zh',
          canAddCurrentPage: canAddCurrentPageToTopBar(
            latestList,
            runtime.windowManager.getGameTabInfo?.().url ?? '',
          ),
          getSiteIcon: (url) => ctx.quickSiteFaviconService?.getMenuIcon(url),
          getSemanticIcon: (url, hasChildren, customIcon) =>
            getSemanticBookmarkMenuIcon(url, hasChildren, latestSettings?.theme ?? 'light', {
              customIcon,
            }),
          getActionIcon: topBookmarkActionIcon,
          t: (key, params) => ctx.t(key, params),
          onActivateBookmark: (index) => {
            ctx.bookmarkManager.activateBookmarkByIndex?.(index, runtime.profileId)
          },
          onOpenInCompanion: (index) => {
            ctx.bookmarkManager.openBookmarkInCompanion?.(index, runtime.profileId)
          },
          onEditBookmark: (index) => openBookmarkManager(index),
          onMoveTopBarBookmark: (index, direction) => {
            ctx.bookmarkManager.moveTopBarBookmark?.(index, direction)
          },
          onSetTopBarVisible: (index, visible) => {
            ctx.bookmarkManager.setBookmarkTopBarVisible?.(index, visible)
          },
          onAddCurrentPageToTopBar: () => {
            ctx.bookmarkManager.addCurrentPageToTopBar?.(runtime.profileId)
          },
          onOpenBookmarkManager: () => openBookmarkManager('top-bar'),
          onSelectTier: (tier) => {
            ctx.appSettingsManager?.setTopChromeTier?.(tier)
          },
          onSelectOrder: (order) => {
            ctx.appSettingsManager?.setTopChromeOrder?.(order)
          },
        })
      }

      const useCustomOverflowPopup =
        Boolean(ctx.bookmarkOverflowMenu) &&
        (mode === 'overflow' || mode === 'all' || mode === 'folder') &&
        targetWin !== null &&
        !targetWin.isDestroyed()

      if (useCustomOverflowPopup && ctx.bookmarkOverflowMenu) {
        let currentOverflowIndices = overflowBookmarkIndices
        const buildOverflowPayload = () => {
          const latestState = ctx.bookmarkManager.getState()
          const latestList = latestState?.list ?? []
          const latestSettings = ctx.appSettingsManager?.getSettings?.()
          return buildBookmarkOverflowMenuPayload({
            mode,
            list: latestList,
            topBarOrder: latestState?.config?.topBarOrder,
            parentId: payload?.parentId,
            overflowBookmarkIndices: currentOverflowIndices,
            currentTier: sanitizeTopChromeTier(latestSettings?.topChromeTier ?? 0),
            currentOrder: sanitizeTopChromeOrder(latestSettings?.topChromeOrder),
            theme: latestSettings?.theme === 'dark' ? 'dark' : 'light',
            language: latestSettings?.language ?? 'zh',
            canAddCurrentPage: canAddCurrentPageToTopBar(
            latestList,
            runtime.windowManager.getGameTabInfo?.().url ?? '',
          ),
            getFaviconDataUrl: (url) =>
              ctx.quickSiteFaviconService?.getCachedFaviconDataUrl?.(url) ?? null,
            t: (key, params) => ctx.t(key, params),
          })
        }
        const overflowPayload = buildOverflowPayload()
        ctx.bookmarkOverflowMenu.open({
          parent: targetWin,
          payload: overflowPayload,
          anchorX,
          anchorY:
            anchorY ??
            runtime.windowManager.getTopBookmarkBarBottomY?.() ??
            runtime.windowManager.getEffectiveTopBarHeight(),
          alignRight: mode === 'overflow' || mode === 'all',
          callbacks: {
            onActivateBookmark: (index) => {
              ctx.bookmarkManager.activateBookmarkByIndex?.(index, runtime.profileId)
            },
            onOpenInCompanion: (index) => {
              ctx.bookmarkManager.openBookmarkInCompanion?.(index, runtime.profileId)
            },
            onContextMenu: (bookmarkIndex) => {
              ctx.bookmarkOverflowMenu.popupContextMenu(
                buildNativeTemplate('context', bookmarkIndex),
              )
            },
            onReorderTopBarBookmark:
              mode === 'overflow' || mode === 'all'
                ? (bookmarkIndex, targetPosition) => {
                    ctx.bookmarkManager.reorderTopBarBookmark?.(bookmarkIndex, targetPosition)
                    return buildOverflowPayload()
                  }
                : undefined,
            onSyncOverflowIndices:
              mode === 'overflow'
                ? (nextIndices) => {
                    currentOverflowIndices = [...nextIndices]
                    return buildOverflowPayload()
                  }
                : undefined,
            onAddCurrentPageToTopBar: () => {
              ctx.bookmarkManager.addCurrentPageToTopBar?.(runtime.profileId)
            },
            onOpenBookmarkManager: () => openBookmarkManager('top-bar'),
            onToggleLayoutRow: (row) => {
              const latest = ctx.appSettingsManager?.getSettings?.()
              const tierNow = sanitizeTopChromeTier(latest?.topChromeTier ?? 0)
              const orderNow = sanitizeTopChromeOrder(latest?.topChromeOrder)
              const { nextTier, nextOrder } = resolveTopChromeToggleTransition(
                tierNow,
                orderNow,
                row,
              )
              if (nextOrder !== orderNow || nextTier !== tierNow) {
                if (typeof ctx.appSettingsManager?.patchSettingsGroup === 'function') {
                  ctx.appSettingsManager.patchSettingsGroup('topBar', {
                    ...(nextOrder !== orderNow ? { topChromeOrder: nextOrder } : {}),
                    ...(nextTier !== tierNow ? { topChromeTier: nextTier } : {}),
                  })
                } else {
                  if (nextOrder !== orderNow) {
                    ctx.appSettingsManager?.setTopChromeOrder?.(nextOrder)
                  }
                  if (nextTier !== tierNow) {
                    ctx.appSettingsManager?.setTopChromeTier?.(nextTier)
                  }
                }
              }
            },
            onToggleLayoutOrder: () => {
              const latest = ctx.appSettingsManager?.getSettings?.()
              const orderNow = sanitizeTopChromeOrder(latest?.topChromeOrder)
              ctx.appSettingsManager?.setTopChromeOrder?.(
                orderNow === 'bookmarks-first' ? 'address-first' : 'bookmarks-first',
              )
            },
          },
        })
        return
      }

      runtime.windowManager.popupToolbarMenu(
        buildNativeTemplate(mode),
        anchorX,
        anchorY,
        targetWin,
      )
    },
  )

  // Companion windows are spawned from the shell surfaces only (main shell / inline panel /
  // detached tool panel); `companionTitlebarPreload` uses its own channels instead.
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.COMPANION_OPEN_URL,
    (event, input) => {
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
    },
    { unauthorizedReturn: () => undefined },
  )
  handleTypedIpc(
    ctx,
    IPC_CHANNELS.COMPANION_CLOSE_ALL,
    (event) => {
      ctx.resolveShellRuntime(event.sender)?.companionWindows.closeAll()
    },
    { unauthorizedReturn: () => undefined },
  )

  handleTypedIpc(ctx, IPC_CHANNELS.DOCK_GET_STATE, (event) =>
    ctx.coordinator.getEffectiveDockState(ctx.resolveRuntime(event.sender)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.DOCK_SET_TOOL_PANEL_MODE, (event, mode) => {
    const runtime = requireShellRuntime(event.sender)
    runtime.windowDockManager.setToolPanelMode(mode)
    return ctx.coordinator.getEffectiveDockState(runtime)
  })
  handleTypedIpc(ctx, IPC_CHANNELS.DOCK_SET_TAROU_POPUP_MODE, (event, mode) =>
    requireShellRuntime(event.sender).windowDockManager.setExtensionPopupMode(mode),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.DOCK_SET_COMPANION_MODE, (event, mode) =>
    requireShellRuntime(event.sender).windowDockManager.setCompanionMode(mode),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.DOCK_SET_PROFILE_WINDOW_MODE, (event, input) =>
    ctx.coordinator.setProfileDockMode(input, requireShellRuntime(event.sender)),
  )
  handleTypedIpc(ctx, IPC_CHANNELS.TOOL_PANEL_CLOSE, (event) => {
    const runtime = ctx.resolveShellRuntime(event.sender)
    if (!runtime) throw new Error('Unauthorized IPC sender')
    runtime.toolPanelWindow.hide()
    runtime.windowManager.markUserHiddenToolPanel()
    return runtime.windowManager.getLayoutState()
  })
}
