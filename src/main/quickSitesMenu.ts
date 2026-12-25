import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, QuickSiteItem } from '@shared/types'

export function escapeMenuLabel(text: string): string {
  return text.replace(/&/g, '&&')
}

export type QuickSitesMenuActionIcon =
  | 'save-current'
  | 'remove-current'
  | 'fill-presets'
  | 'manage'

export interface BuildQuickSitesMenuItemsOptions {
  sites: ReadonlyArray<QuickSiteItem>
  language: AppLanguage
  onOpenSite: (url: string) => void
  onApplyPresets?: () => void
  onManageQuickSites?: () => void
  /**
   * Synchronous, memory-only icon lookup. Must never perform I/O: native menu popups
   * are built on the main thread and any disk/network work here would stall the menu.
   */
  getSiteIcon?: (url: string) => NativeImage | undefined
  /** Synchronous, memory-only vector icon lookup for menu action items (star / presets / manage). */
  getActionIcon?: (action: QuickSitesMenuActionIcon) => NativeImage | undefined
  currentPageToggle?: {
    canSave: boolean
    isSaved: boolean
    onToggle: () => void
  }
}

/**
 * Builds native Electron menu items for saved quick-access external sites.
 */
export function buildQuickSitesMenuItems(
  options: BuildQuickSitesMenuItemsOptions,
): MenuItemConstructorOptions[] {
  const {
    sites,
    language,
    onOpenSite,
    onApplyPresets,
    onManageQuickSites,
    getSiteIcon,
    getActionIcon,
    currentPageToggle,
  } = options
  const actionIcon = (action: QuickSitesMenuActionIcon): { icon?: NativeImage } => {
    const icon = getActionIcon?.(action)
    return icon ? { icon } : {}
  }
  const items: MenuItemConstructorOptions[] = []

  if (currentPageToggle?.canSave) {
    items.push({
      label: translate(
        language,
        currentPageToggle.isSaved ? 'menus.quickSites.removeCurrent' : 'menus.quickSites.saveCurrent',
      ),
      ...actionIcon(currentPageToggle.isSaved ? 'remove-current' : 'save-current'),
      click: () => currentPageToggle.onToggle(),
    })
    items.push({ type: 'separator' })
  }

  if (sites.length > 0) {
    for (const site of sites) {
      const icon = getSiteIcon?.(site.url)
      items.push({
        label: escapeMenuLabel(site.title),
        toolTip: site.url,
        // Uncached entries stay icon-less on purpose: a hand-drawn placeholder would clash
        // with native menu metrics and system theme contrast far more than blank space does.
        ...(icon ? { icon } : {}),
        click: () => onOpenSite(site.url),
      })
    }
  } else {
    items.push({
      label: translate(language, 'menus.quickSites.empty'),
      enabled: false,
    })
    if (onApplyPresets) {
      items.push({
        label: translate(language, 'menus.quickSites.fillPresets'),
        ...actionIcon('fill-presets'),
        click: () => onApplyPresets(),
      })
    }
  }

  if (onManageQuickSites) {
    items.push({ type: 'separator' })
    items.push({
      label: translate(language, 'menus.quickSites.manage'),
      ...actionIcon('manage'),
      click: () => onManageQuickSites(),
    })
  }

  return items
}
