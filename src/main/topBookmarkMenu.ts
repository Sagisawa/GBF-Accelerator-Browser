import type { MenuItemConstructorOptions } from 'electron'
import type { BookmarkItem } from '@shared/bookmarks'
import { sanitizeTopChromeOrder, sanitizeTopChromeTier, type TopChromeOrder, type TopChromeTier } from '@shared/types'

export interface TopChromeMenuSubmenuOptions {
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  t: (key: string) => string
  onSelectTier: (tier: TopChromeTier) => void
  onSelectOrder: (order: TopChromeOrder) => void
}

/**
 * Builds the shared "Top Bar Layout" submenu (tier radios + order toggle) for both main and
 * companion window toolbar/bookmark menus.
 */
export function buildTopChromeTierAndOrderSubmenu(
  options: TopChromeMenuSubmenuOptions,
): MenuItemConstructorOptions[] {
  const currentTier = sanitizeTopChromeTier(options.currentTier)
  const currentOrder = sanitizeTopChromeOrder(options.currentOrder)
  const tierItems: Array<{ tier: TopChromeTier; labelKey: string }> = [
    { tier: 0, labelKey: 'settings.window.topChromeTierCompact' },
    {
      tier: 1,
      labelKey:
        currentOrder === 'bookmarks-first'
          ? 'settings.window.topChromeTierBookmarks'
          : 'settings.window.topChromeTierAddress',
    },
    {
      tier: 2,
      labelKey:
        currentOrder === 'bookmarks-first'
          ? 'settings.window.topChromeTierAddress'
          : 'settings.window.topChromeTierBookmarks',
    },
  ]
  return [
    ...tierItems.map(
      ({ tier, labelKey }): MenuItemConstructorOptions => ({
        label: options.t(labelKey),
        type: 'radio',
        checked: currentTier === tier,
        click: () => {
          options.onSelectTier(tier)
        },
      }),
    ),
    { type: 'separator' },
    {
      label: options.t('menus.toolbar.topChromeOrderBookmarksFirst'),
      type: 'checkbox',
      checked: currentOrder === 'bookmarks-first',
      click: () => {
        options.onSelectOrder(
          currentOrder === 'bookmarks-first' ? 'address-first' : 'bookmarks-first',
        )
      },
    },
  ]
}

export interface TopBookmarkPopupMenuOptions {
  mode: 'all' | 'folder' | 'context'
  list: readonly BookmarkItem[]
  bookmarkIndex?: number
  parentId?: number
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  t: (key: string) => string
  onActivateBookmark: (index: number) => void
  onOpenBookmarkManager: () => void
  onSelectTier: (tier: TopChromeTier) => void
  onSelectOrder: (order: TopChromeOrder) => void
}

function escapeMenuLabel(value: string): string {
  return (value || 'NoName').replace(/&/g, '&&')
}

function formatBookmarkMenuLabel(name: string, keymap?: string): string {
  const base = escapeMenuLabel(name)
  return keymap ? `${base}\t${keymap.replace(/&/g, '&&')}` : base
}

/**
 * Builds the native popup menu template for top bookmark bar interactions (`all` / `folder` /
 * `context`) plus bookmark management and top-chrome tier/order shortcuts.
 */
export function buildTopBookmarkPopupMenuTemplate(
  options: TopBookmarkPopupMenuOptions,
): MenuItemConstructorOptions[] {
  const { list, mode } = options
  const template: MenuItemConstructorOptions[] = []

  if (mode === 'context' && typeof options.bookmarkIndex === 'number') {
    const item = list[options.bookmarkIndex]
    if (item) {
      const itemIndex = options.bookmarkIndex
      template.push({
        label: options.t('menus.toolbar.openBookmark'),
        enabled: item.url !== 'none',
        click: () => {
          options.onActivateBookmark(itemIndex)
        },
      })
      if (item.parent === 0 && item.index > 0) {
        const children = list
          .map((entry, idx) => ({ entry, idx }))
          .filter(({ entry }) => entry.parent === item.index)
          .sort((a, b) => a.entry.index - b.entry.index)
        if (children.length > 0) {
          template.push({
            label: escapeMenuLabel(item.name),
            submenu: children.map(({ entry, idx }) => ({
              label: formatBookmarkMenuLabel(entry.name, entry.keymap),
              click: () => {
                options.onActivateBookmark(idx)
              },
            })),
          })
        }
      }
      template.push({ type: 'separator' })
    }
  } else if (
    mode === 'folder' &&
    typeof options.parentId === 'number' &&
    Number.isInteger(options.parentId) &&
    options.parentId > 0
  ) {
    const parentEntry = list
      .map((entry, idx) => ({ entry, idx }))
      .find(({ entry }) => entry.parent === 0 && entry.index === options.parentId)
    const children = list
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => entry.parent === options.parentId)
      .sort((a, b) => a.entry.index - b.entry.index)
    if (parentEntry && parentEntry.entry.url !== 'none') {
      template.push({
        label: formatBookmarkMenuLabel(parentEntry.entry.name, parentEntry.entry.keymap),
        click: () => {
          options.onActivateBookmark(parentEntry.idx)
        },
      })
      if (children.length > 0) {
        template.push({ type: 'separator' })
      }
    }
    for (const { entry, idx } of children) {
      template.push({
        label: formatBookmarkMenuLabel(entry.name, entry.keymap),
        enabled: entry.url !== 'none',
        click: () => {
          options.onActivateBookmark(idx)
        },
      })
    }
    if (template.length > 0) {
      template.push({ type: 'separator' })
    }
  } else {
    const indexed = list.map((entry, idx) => ({ entry, idx }))
    const topLevel = indexed
      .filter(({ entry }) => entry.parent === 0)
      .sort((a, b) => a.entry.index - b.entry.index)
    for (const { entry, idx } of topLevel) {
      const children = indexed
        .filter(({ entry: child }) => child.parent === entry.index && entry.index > 0)
        .sort((a, b) => a.entry.index - b.entry.index)
      if (children.length > 0) {
        const submenu: MenuItemConstructorOptions[] = []
        if (entry.url !== 'none') {
          submenu.push(
            {
              label: formatBookmarkMenuLabel(entry.name, entry.keymap),
              click: () => {
                options.onActivateBookmark(idx)
              },
            },
            { type: 'separator' },
          )
        }
        for (const { entry: child, idx: childIdx } of children) {
          submenu.push({
            label: formatBookmarkMenuLabel(child.name, child.keymap),
            enabled: child.url !== 'none',
            click: () => {
              options.onActivateBookmark(childIdx)
            },
          })
        }
        template.push({
          label: escapeMenuLabel(entry.name),
          submenu,
        })
      } else {
        template.push({
          label: formatBookmarkMenuLabel(entry.name, entry.keymap),
          enabled: entry.url !== 'none',
          click: () => {
            options.onActivateBookmark(idx)
          },
        })
      }
    }
    if (template.length > 0) {
      template.push({ type: 'separator' })
    }
  }

  template.push(
    {
      label: options.t('menus.toolbar.manageBookmarks'),
      click: options.onOpenBookmarkManager,
    },
    {
      label: options.t('menus.toolbar.topChromeTierMenu'),
      submenu: buildTopChromeTierAndOrderSubmenu({
        currentTier: options.currentTier,
        currentOrder: options.currentOrder,
        t: options.t,
        onSelectTier: options.onSelectTier,
        onSelectOrder: options.onSelectOrder,
      }),
    },
  )

  return template
}
