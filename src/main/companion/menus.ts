import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import type { AppLanguage, CompanionWindowKind, QuickSiteItem } from '@shared/types'
import { DEFAULT_GAME_ZOOM_FACTOR, stepGameZoomFactor } from '@shared/types'
import type { MenuIconTone } from '../menuIconRasterizer'
import { buildQuickSitesMenuItems } from '../quickSitesMenu'
import {
  resolveQuickSitesActionIconSpec,
  type ToolbarMenuIconKind,
} from '../toolbarMenuIcons'
import { ZOOM_PRESETS, type CompanionWindowEntry } from './types'

/** Host services the companion menu templates need; keeps templates free of the window manager. */
export interface CompanionMenuContext {
  entry: CompanionWindowEntry
  t(key: string, params?: Record<string, string | number>): string
  setZoomFactor(rawZoom: number): void
  setDockSide(side: 'none' | 'left' | 'right'): void
  toggleMobageBar(): void
  toggleGbfSubmenu(): void
  toggleMute(): void
}

export function buildZoomMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.zoomIn'),
      click: () => ctx.setZoomFactor(stepGameZoomFactor(entry.zoomFactor, 1)),
    },
    {
      label: ctx.t('menus.companionWindow.zoomOut'),
      click: () => ctx.setZoomFactor(stepGameZoomFactor(entry.zoomFactor, -1)),
    },
    {
      label: ctx.t('menus.companionWindow.resetZoom'),
      click: () => ctx.setZoomFactor(DEFAULT_GAME_ZOOM_FACTOR),
    },
    { type: 'separator' },
    ...ZOOM_PRESETS.map((preset) => ({
      label: `${Math.round(preset * 100)}%`,
      type: 'radio' as const,
      checked: Math.abs(entry.zoomFactor - preset) < 0.005,
      click: () => ctx.setZoomFactor(preset),
    })),
  ]
}

export function buildDockMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.dockLeft'),
      type: 'radio',
      checked: entry.dockSide === 'left',
      click: () => ctx.setDockSide('left'),
    },
    {
      label: ctx.t('menus.companionWindow.dockRight'),
      type: 'radio',
      checked: entry.dockSide === 'right',
      click: () => ctx.setDockSide('right'),
    },
    {
      label: ctx.t('menus.companionWindow.dockFree'),
      type: 'radio',
      checked: entry.dockSide === 'none',
      click: () => ctx.setDockSide('none'),
    },
  ]
}

export function buildPageBarsMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.showMobageBar'),
      type: 'checkbox',
      checked: entry.mobageBarVisible,
      click: () => ctx.toggleMobageBar(),
    },
    {
      label: ctx.t('menus.companionWindow.showGbfSubmenu'),
      type: 'checkbox',
      checked: entry.gbfSubmenuVisible,
      click: () => ctx.toggleGbfSubmenu(),
    },
  ]
}

/** Everything the companion menu templates read, so the builders never touch window state. */
export interface CompanionMenuModel extends CompanionMenuContext {
  language: AppLanguage
  currentUrl: string
  getCurrentUrl(): string
  quickSites: QuickSiteItem[]
  canSaveQuickSite: boolean
  isCurrentUrlQuickSite: boolean
  isMobileEntry: boolean
  windowKind?: CompanionWindowKind
  canOpenNewTab?: boolean
  topChromeSubmenu?: MenuItemConstructorOptions[]
  canGoBack: boolean
  canGoForward: boolean
  alwaysOnTop: boolean
  shortcutAlwaysOnTop: string
  shortcutFocusAddressBar: string
  onNavigateMain?: (url: string) => void
  onOpenNewTab?: (url: string) => void
  onOpenNewExternalWindow?: () => void
  canOpenExternalLink(url: string): boolean
  onFocusAddressBar(): void
  onCopy(text: string): void
  onInspect(x: number, y: number): void
  onClose(): void
  onBack(): void
  onForward(): void
  onReload(): void
  onHardReload?: () => void
  onToggleAlwaysOnTop(): void
  onToggleQuickSite(): void
  onOpenQuickSite(url: string): void
  onApplyQuickSitePresets?(): void
  onOpenQuickSitesSettings?(): void
  /** Synchronous, memory-only icon lookup for the native quick-sites submenu. */
  getQuickSiteIcon?: (url: string) => NativeImage | undefined
  /** Synchronous, memory-only vector icon lookup for the native More toolbar menu. */
  getToolbarMenuIcon?: (kind: ToolbarMenuIconKind, tone?: MenuIconTone) => NativeImage | undefined
  /** Fire-and-forget background fill for missing icons. */
  ensureQuickSiteFavicons?: (sites: readonly QuickSiteItem[]) => void
}

export interface ContextMenuParams {
  linkURL?: string
  selectionText?: string
  editFlags: { canCopy: boolean }
  x: number
  y: number
}

export function buildWindowMenuTemplate(
  model: CompanionMenuModel,
): MenuItemConstructorOptions[] {
  const { entry, t } = model
  return [
    {
      label: t('menus.companionWindow.nav'),
      submenu: [
        { label: t('menus.companionWindow.back'), click: () => model.onBack() },
        { label: t('menus.companionWindow.reload'), click: () => model.onReload() },
        ...(model.onHardReload
          ? [
              {
                label: t('menus.companionWindow.hardReload'),
                click: () => model.onHardReload?.(),
              } satisfies MenuItemConstructorOptions,
            ]
          : []),
        {
          label: entry.isMuted
            ? t('menus.companionWindow.unmute')
            : t('menus.companionWindow.mute'),
          click: () => model.toggleMute(),
        },
        { type: 'separator' },
        { label: t('menus.companionWindow.closeCompanion'), click: () => model.onClose() },
      ],
    },
    {
      label: t('menus.companionWindow.zoomLabel', {
        percent: Math.round(entry.zoomFactor * 100),
      }),
      submenu: [
        {
          label: t('menus.companionWindow.zoomInShort'),
          click: () => model.setZoomFactor(stepGameZoomFactor(entry.zoomFactor, 1)),
        },
        {
          label: t('menus.companionWindow.zoomOutShort'),
          click: () => model.setZoomFactor(stepGameZoomFactor(entry.zoomFactor, -1)),
        },
        { label: t('menus.companionWindow.resetZoomShort'), click: () => model.setZoomFactor(DEFAULT_GAME_ZOOM_FACTOR) },
      ],
    },
    {
      label: t('menus.companionWindow.dockShort'),
      submenu: [
        {
          label: t('menus.companionWindow.dockLeftShort'),
          type: 'radio',
          checked: entry.dockSide === 'left',
          click: () => model.setDockSide('left'),
        },
        {
          label: t('menus.companionWindow.dockRightShort'),
          type: 'radio',
          checked: entry.dockSide === 'right',
          click: () => model.setDockSide('right'),
        },
        {
          label: t('menus.companionWindow.dockFree'),
          type: 'radio',
          checked: entry.dockSide === 'none',
          click: () => model.setDockSide('none'),
        },
      ],
    },
    ...(!model.isMobileEntry
      ? [{ label: t('menus.companionWindow.pageBars'), submenu: buildPageBarsMenuItems(model) }]
      : []),
  ]
}

export function buildQuickSitesItems(model: CompanionMenuModel): MenuItemConstructorOptions[] {
  if (model.quickSites.length > 0) {
    // Background prewarm only; the popup below reads the already-cached icons synchronously.
    model.ensureQuickSiteFavicons?.(model.quickSites)
  }
  return buildQuickSitesMenuItems({
    sites: model.quickSites,
    language: model.language,
    getSiteIcon: model.getQuickSiteIcon,
    getActionIcon: (action) => {
      const spec = resolveQuickSitesActionIconSpec(action)
      return model.getToolbarMenuIcon?.(spec.kind, spec.tone)
    },
    currentPageToggle: model.canSaveQuickSite
      ? {
          canSave: true,
          isSaved: model.isCurrentUrlQuickSite,
          onToggle: () => model.onToggleQuickSite(),
        }
      : undefined,
    onOpenSite: (url) => model.onOpenQuickSite(url),
    onApplyPresets: model.onApplyQuickSitePresets,
    onManageQuickSites: model.onOpenQuickSitesSettings,
  })
}

export function buildToolbarMenuTemplate(
  model: CompanionMenuModel,
): MenuItemConstructorOptions[] {
  const { entry, t } = model
  const menuIcon = (
    kind: ToolbarMenuIconKind,
    tone: MenuIconTone = 'default',
  ): { icon?: NativeImage } => {
    const icon = model.getToolbarMenuIcon?.(kind, tone)
    return icon ? { icon } : {}
  }
  const hasCustomZoom = Math.abs(entry.zoomFactor - DEFAULT_GAME_ZOOM_FACTOR) > 0.005
  const hasPageBarVisible = entry.mobageBarVisible || entry.gbfSubmenuVisible
  return [
    {
      label: t('menus.companionWindow.back'),
      enabled: model.canGoBack,
      ...menuIcon('back'),
      click: () => model.onBack(),
    },
    {
      label: t('menus.companionWindow.forward'),
      enabled: model.canGoForward,
      ...menuIcon('forward'),
      click: () => model.onForward(),
    },
    {
      label: t('menus.companionWindow.reload'),
      ...menuIcon('reload'),
      click: () => model.onReload(),
    },
    ...(model.onHardReload
      ? [
          {
            label: t('menus.companionWindow.hardReload'),
            ...menuIcon('reload'),
            click: () => model.onHardReload?.(),
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: entry.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute'),
      ...menuIcon(
        entry.isMuted ? 'volume-on' : 'volume-off',
        entry.isMuted ? 'warning' : 'default',
      ),
      click: () => model.toggleMute(),
    },
    {
      label: model.alwaysOnTop
        ? t('menus.toolbar.unpinAlwaysOnTop', { shortcut: model.shortcutAlwaysOnTop })
        : t('menus.toolbar.alwaysOnTop', { shortcut: model.shortcutAlwaysOnTop }),
      ...menuIcon(
        model.alwaysOnTop ? 'pin-off' : 'pin',
        model.alwaysOnTop ? 'accent' : 'default',
      ),
      click: () => model.onToggleAlwaysOnTop(),
    },
    { type: 'separator' },
    {
      label: t('menus.companionWindow.zoomLabel', { percent: Math.round(entry.zoomFactor * 100) }),
      ...menuIcon('zoom', hasCustomZoom ? 'accent' : 'default'),
      submenu: buildZoomMenuItems(model),
    },
    {
      label: t('menus.companionWindow.dock'),
      ...menuIcon('dock', entry.dockSide !== 'none' ? 'accent' : 'default'),
      submenu: buildDockMenuItems(model),
    },
    ...(!model.isMobileEntry && model.windowKind !== 'external'
      ? [
          {
            label: t('menus.companionWindow.pageBars'),
            ...menuIcon('page-bars', hasPageBarVisible ? 'accent' : 'default'),
            submenu: buildPageBarsMenuItems(model),
          },
        ]
      : []),
    ...(model.windowKind !== 'external' && model.topChromeSubmenu?.length
      ? [
          {
            label: t('menus.toolbar.topChromeTierMenu'),
            ...menuIcon('top-chrome'),
            submenu: model.topChromeSubmenu,
          },
        ]
      : []),
    ...(model.windowKind === 'external' && model.onOpenNewExternalWindow
      ? [
          {
            label: t('menus.companionWindow.newExternalWindow'),
            ...menuIcon('external-window'),
            click: () => model.onOpenNewExternalWindow?.(),
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    { type: 'separator' },
    ...(model.onNavigateMain
      ? [
          {
            label: t('menus.companionWindow.openCurrentInMain'),
            ...menuIcon('open-in-main'),
            click: () => {
              const url = model.getCurrentUrl()
              if (url) model.onNavigateMain?.(url)
            },
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t('menus.toolbar.goToUrl', { shortcut: model.shortcutFocusAddressBar }),
      ...menuIcon('go-to-url'),
      click: () => model.onFocusAddressBar(),
    },
    {
      label: t('menus.quickSites.menuLabel'),
      ...menuIcon('quick-sites'),
      submenu: buildQuickSitesItems(model),
    },
    {
      label: t('menus.companionWindow.copyCurrentUrl'),
      ...menuIcon('copy-url'),
      click: () => model.onCopy(model.getCurrentUrl()),
    },
  ]
}

export function buildWebContentsContextMenuTemplate(
  model: CompanionMenuModel,
  params: ContextMenuParams,
): MenuItemConstructorOptions[] {
  const { entry, t } = model
  const template: MenuItemConstructorOptions[] = []

  if (params.linkURL) {
    const linkUrl = params.linkURL
    const linkItems: MenuItemConstructorOptions[] = []
    if (model.windowKind === 'external' && model.onOpenNewTab && model.canOpenExternalLink(linkUrl)) {
      linkItems.push({
        label: t('menus.companionWindow.openLinkInNewTab'),
        enabled: model.canOpenNewTab !== false,
        click: () => model.onOpenNewTab?.(linkUrl),
      })
    }
    linkItems.push(
      {
        label: t('menus.companionWindow.openLinkInMain'),
        enabled: Boolean(model.onNavigateMain) && model.canOpenExternalLink(linkUrl),
        click: () => model.onNavigateMain?.(linkUrl),
      },
      { label: t('menus.companionWindow.copyLinkUrl'), click: () => model.onCopy(linkUrl) },
      { type: 'separator' },
    )
    template.push(...linkItems)
  }

  template.push(
    { label: t('menus.companionWindow.back'), enabled: model.canGoBack, click: () => model.onBack() },
    { label: t('menus.companionWindow.forward'), enabled: model.canGoForward, click: () => model.onForward() },
    { label: t('menus.companionWindow.reload'), click: () => model.onReload() },
    ...(model.onHardReload
      ? [
          {
            label: t('menus.companionWindow.hardReload'),
            click: () => model.onHardReload?.(),
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: entry.isMuted ? t('menus.companionWindow.unmute') : t('menus.companionWindow.mute'),
      type: 'checkbox',
      checked: entry.isMuted,
      click: () => model.toggleMute(),
    },
    { type: 'separator' },
    {
      label: t('menus.companionWindow.zoomLabel', { percent: Math.round(entry.zoomFactor * 100) }),
      submenu: buildZoomMenuItems(model),
    },
    { label: t('menus.companionWindow.dock'), submenu: buildDockMenuItems(model) },
    ...(!model.isMobileEntry && model.windowKind !== 'external'
      ? [{ label: t('menus.companionWindow.pageBars'), submenu: buildPageBarsMenuItems(model) }]
      : []),
    ...(model.windowKind !== 'external' && model.topChromeSubmenu?.length
      ? [{ label: t('menus.toolbar.topChromeTierMenu'), submenu: model.topChromeSubmenu }]
      : []),
    { type: 'separator' },
  )

  if (model.onNavigateMain) {
    template.push({
      label: t('menus.companionWindow.openCurrentInMain'),
      click: () => {
        const url = model.getCurrentUrl()
        if (url) model.onNavigateMain?.(url)
      },
    })
  }

  if (params.selectionText) {
    template.push({
      role: 'copy',
      label: t('menus.companionWindow.copy'),
      enabled: params.editFlags.canCopy,
    })
  }

  template.push(
    {
      label: t('menus.companionWindow.copyCurrentUrl'),
      click: () => model.onCopy(model.getCurrentUrl()),
    },
    {
      label: t('menus.companionWindow.inspect'),
      click: () => model.onInspect(params.x, params.y),
    },
  )
  return template
}

export interface ExternalTabContextMenuOptions {
  t(key: string, params?: Record<string, string | number>): string
  canDuplicate: boolean
  hasOtherTabs: boolean
  hasTabsToRight: boolean
  canOpenInNewWindow: boolean
  onReloadTab: () => void
  onHardReloadTab?: () => void
  onDuplicateTab: () => void
  onCloseTab: () => void
  onCloseOtherTabs: () => void
  onCloseTabsToRight: () => void
  onOpenTabInNewWindow: () => void
}

export function buildExternalTabContextMenuTemplate(
  options: ExternalTabContextMenuOptions,
): MenuItemConstructorOptions[] {
  const { t } = options
  return [
    {
      label: t('menus.companionWindow.reload'),
      click: () => options.onReloadTab(),
    },
    ...(options.onHardReloadTab
      ? [
          {
            label: t('menus.companionWindow.hardReload'),
            click: () => options.onHardReloadTab?.(),
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: t('menus.companionWindow.duplicateTab'),
      enabled: options.canDuplicate,
      click: () => options.onDuplicateTab(),
    },
    { type: 'separator' },
    {
      label: t('menus.companionWindow.closeTab'),
      click: () => options.onCloseTab(),
    },
    {
      label: t('menus.companionWindow.closeOtherTabs'),
      enabled: options.hasOtherTabs,
      click: () => options.onCloseOtherTabs(),
    },
    {
      label: t('menus.companionWindow.closeTabsToRight'),
      enabled: options.hasTabsToRight,
      click: () => options.onCloseTabsToRight(),
    },
    { type: 'separator' },
    {
      label: t('menus.companionWindow.openTabInNewWindow'),
      enabled: options.canOpenInNewWindow,
      click: () => options.onOpenTabInNewWindow(),
    },
  ]
}
