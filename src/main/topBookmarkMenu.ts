import type { MenuItemConstructorOptions } from 'electron'
import {
  isBookmarkShownInTopBar,
  isTopBarOrderCustomized,
  resolveTopBarBookmarks,
  SPECIAL_BOOKMARK_URLS,
  type BookmarkItem,
  type TopBarMoveDirection,
} from '@shared/bookmarks'
import { sanitizeTopChromeOrder, sanitizeTopChromeTier, type TopChromeOrder, type TopChromeTier } from '@shared/types'

export interface TopChromeMenuSubmenuOptions {
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  t: (key: string, params?: Record<string, string | number>) => string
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
  topBarOrder?: readonly string[]
  bookmarkIndex?: number
  parentId?: number
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  canAddCurrentPage?: boolean
  t: (key: string, params?: Record<string, string | number>) => string
  onActivateBookmark: (index: number) => void
  onOpenInCompanion?: (index: number) => void
  onEditBookmark?: (index: number) => void
  onMoveTopBarBookmark?: (index: number, direction: TopBarMoveDirection) => void
  onSetTopBarVisible?: (index: number, visible: boolean) => void
  onAddCurrentPageToTopBar?: () => void
  onResetTopBarOrder?: () => void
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

function isNavigableUrl(url: string): boolean {
  return Boolean(url) && !SPECIAL_BOOKMARK_URLS.has(url)
}

function buildBookmarkMenuItem(
  entry: BookmarkItem,
  idx: number,
  indexed: ReadonlyArray<{ entry: BookmarkItem; idx: number }>,
  onActivateBookmark: (index: number) => void,
): MenuItemConstructorOptions {
  const children =
    entry.parent === 0 && entry.index > 0
      ? indexed
          .filter(({ entry: child }) => child.parent === entry.index)
          .sort((a, b) => a.entry.index - b.entry.index)
      : []
  if (children.length > 0) {
    const submenu: MenuItemConstructorOptions[] = []
    if (entry.url !== 'none') {
      submenu.push(
        {
          label: formatBookmarkMenuLabel(entry.name, entry.keymap),
          click: () => {
            onActivateBookmark(idx)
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
          onActivateBookmark(childIdx)
        },
      })
    }
    return {
      label: escapeMenuLabel(entry.name),
      submenu,
    }
  }
  return {
    label: formatBookmarkMenuLabel(entry.name, entry.keymap),
    enabled: entry.url !== 'none',
    click: () => {
      onActivateBookmark(idx)
    },
  }
}

function buildCustomizeTopBarSubmenu(
  options: TopBookmarkPopupMenuOptions,
  indexed: ReadonlyArray<{ entry: BookmarkItem; idx: number }>,
): MenuItemConstructorOptions[] {
  const submenu: MenuItemConstructorOptions[] = []
  const parentNameByIndex = new Map<number, string>()
  for (const { entry } of indexed) {
    if (entry.parent === 0 && entry.index > 0 && !parentNameByIndex.has(entry.index)) {
      parentNameByIndex.set(entry.index, entry.name || 'NoName')
    }
  }

  const sortedAll = [...indexed].sort((a, b) => {
    const aChild = a.entry.parent > 0 ? 1 : 0
    const bChild = b.entry.parent > 0 ? 1 : 0
    if (aChild !== bChild) return aChild - bChild
    return a.entry.parent * 100 + a.entry.index - (b.entry.parent * 100 + b.entry.index)
  })

  let addedChildSeparator = false
  for (const { entry, idx } of sortedAll) {
    if (entry.parent > 0 && !addedChildSeparator && submenu.length > 0) {
      submenu.push({ type: 'separator' })
      addedChildSeparator = true
    }
    const visible = isBookmarkShownInTopBar(entry)
    const parentPrefix =
      entry.parent > 0
        ? `${parentNameByIndex.get(entry.parent) ?? `#${entry.parent}`} / `
        : ''
    submenu.push({
      label: escapeMenuLabel(`${parentPrefix}${entry.name || 'NoName'}`),
      type: 'checkbox',
      checked: visible,
      click: () => {
        options.onSetTopBarVisible?.(idx, !visible)
      },
    })
  }

  if (options.onResetTopBarOrder && isTopBarOrderCustomized(options.list, options.topBarOrder)) {
    if (submenu.length > 0) {
      submenu.push({ type: 'separator' })
    }
    submenu.push({
      label: options.t('menus.toolbar.resetTopBarOrder'),
      click: () => {
        options.onResetTopBarOrder?.()
      },
    })
  }

  return submenu
}

/**
 * Builds the native popup menu template for top bookmark bar interactions (`all` / `folder` /
 * `context`) plus bookmark management, in-place curation, and top-chrome tier/order shortcuts.
 */
export function buildTopBookmarkPopupMenuTemplate(
  options: TopBookmarkPopupMenuOptions,
): MenuItemConstructorOptions[] {
  const { list, mode } = options
  const template: MenuItemConstructorOptions[] = []
  const indexed = list.map((entry, idx) => ({ entry, idx }))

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
      if (options.onOpenInCompanion && isNavigableUrl(item.url)) {
        template.push({
          label: options.t('menus.bookmarkMenu.openInCompanion'),
          click: () => {
            options.onOpenInCompanion?.(itemIndex)
          },
        })
      }
      if (item.parent === 0 && item.index > 0) {
        const children = indexed
          .filter(({ entry }) => entry.parent === item.index)
          .sort((a, b) => a.entry.index - b.entry.index)
        if (children.length > 0) {
          template.push({
            label: escapeMenuLabel(item.name),
            submenu: children.map(({ entry, idx }) => ({
              label: formatBookmarkMenuLabel(entry.name, entry.keymap),
              enabled: entry.url !== 'none',
              click: () => {
                options.onActivateBookmark(idx)
              },
            })),
          })
        }
      }

      const curationItems: MenuItemConstructorOptions[] = []
      if (options.onEditBookmark) {
        curationItems.push({
          label: options.t('menus.bookmarkMenu.editItem', { name: escapeMenuLabel(item.name) }),
          click: () => {
            options.onEditBookmark?.(itemIndex)
          },
        })
      }
      if (options.onMoveTopBarBookmark) {
        const visibleEntries = resolveTopBarBookmarks(list, options.topBarOrder)
        const pos = visibleEntries.findIndex((entry) => entry.originalIndex === itemIndex)
        if (pos !== -1 && visibleEntries.length > 1) {
          curationItems.push(
            {
              label: options.t('menus.toolbar.moveBookmarkLeft'),
              enabled: pos > 0,
              click: () => {
                options.onMoveTopBarBookmark?.(itemIndex, 'left')
              },
            },
            {
              label: options.t('menus.toolbar.moveBookmarkRight'),
              enabled: pos < visibleEntries.length - 1,
              click: () => {
                options.onMoveTopBarBookmark?.(itemIndex, 'right')
              },
            },
            {
              label: options.t('menus.toolbar.moveBookmarkToStart'),
              enabled: pos > 0,
              click: () => {
                options.onMoveTopBarBookmark?.(itemIndex, 'start')
              },
            },
          )
        }
      }
      if (options.onSetTopBarVisible) {
        curationItems.push({
          label: options.t('menus.toolbar.removeFromTopBar'),
          click: () => {
            options.onSetTopBarVisible?.(itemIndex, false)
          },
        })
      }
      if (curationItems.length > 0) {
        template.push({ type: 'separator' }, ...curationItems)
      }
      template.push({ type: 'separator' })
    }
  } else if (
    mode === 'folder' &&
    typeof options.parentId === 'number' &&
    Number.isInteger(options.parentId) &&
    options.parentId > 0
  ) {
    const parentEntry = indexed.find(
      ({ entry }) => entry.parent === 0 && entry.index === options.parentId,
    )
    const children = indexed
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
    const visibleTopBar = resolveTopBarBookmarks(list, options.topBarOrder)
    for (const entry of visibleTopBar) {
      template.push(
        buildBookmarkMenuItem(entry.item, entry.originalIndex, indexed, options.onActivateBookmark),
      )
    }

    const hiddenTopLevel = indexed
      .filter(({ entry }) => entry.parent === 0 && !isBookmarkShownInTopBar(entry))
      .sort((a, b) => a.entry.index - b.entry.index)
    if (hiddenTopLevel.length > 0) {
      if (template.length > 0) {
        template.push({ type: 'separator' })
      }
      template.push({
        label: options.t('menus.toolbar.hiddenBookmarksMenu', { count: hiddenTopLevel.length }),
        submenu: hiddenTopLevel.map(({ entry, idx }) =>
          buildBookmarkMenuItem(entry, idx, indexed, options.onActivateBookmark),
        ),
      })
    }

    if (template.length > 0) {
      template.push({ type: 'separator' })
    }

    if (options.onSetTopBarVisible && list.length > 0) {
      const customizeSubmenu = buildCustomizeTopBarSubmenu(options, indexed)
      if (customizeSubmenu.length > 0) {
        template.push({
          label: options.t('menus.toolbar.customizeTopBarItems'),
          submenu: customizeSubmenu,
        })
      }
    }
  }

  if (mode !== 'folder' && options.onAddCurrentPageToTopBar && options.canAddCurrentPage) {
    template.push({
      label: options.t('menus.toolbar.addCurrentPageToTopBar'),
      click: () => {
        options.onAddCurrentPageToTopBar?.()
      },
    })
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
