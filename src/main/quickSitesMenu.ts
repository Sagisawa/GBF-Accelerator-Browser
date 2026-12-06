import type { MenuItemConstructorOptions } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, QuickSiteItem } from '@shared/types'

export function escapeMenuLabel(text: string): string {
  return text.replace(/&/g, '&&')
}

export interface BuildQuickSitesMenuItemsOptions {
  sites: ReadonlyArray<QuickSiteItem>
  language: AppLanguage
  onOpenSite: (url: string) => void
  onApplyPresets?: () => void
  onManageQuickSites?: () => void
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
  const { sites, language, onOpenSite, onApplyPresets, onManageQuickSites, currentPageToggle } =
    options
  const items: MenuItemConstructorOptions[] = []

  if (currentPageToggle?.canSave) {
    items.push({
      label: translate(
        language,
        currentPageToggle.isSaved ? 'menus.quickSites.removeCurrent' : 'menus.quickSites.saveCurrent',
      ),
      click: () => currentPageToggle.onToggle(),
    })
    items.push({ type: 'separator' })
  }

  if (sites.length > 0) {
    for (const site of sites) {
      items.push({
        label: escapeMenuLabel(site.title),
        toolTip: site.url,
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
        click: () => onApplyPresets(),
      })
    }
  }

  if (onManageQuickSites) {
    items.push({ type: 'separator' })
    items.push({
      label: translate(language, 'menus.quickSites.manage'),
      click: () => onManageQuickSites(),
    })
  }

  return items
}
