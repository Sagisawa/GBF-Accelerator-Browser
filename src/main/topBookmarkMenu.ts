import type { MenuItemConstructorOptions, NativeImage } from 'electron'
import { isExternalBrowsingUrl } from '@shared/addressBar'
import {
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import type {
  BookmarkOverflowMenuEntry,
  BookmarkOverflowRenderPayload,
} from '@shared/bookmarkOverflowMenu'
import {
  extractBookmarkUrlFromPageUrl,
  formatBookmarkKeymapLabel,
  isBookmarkShownInTopBar,
  resolveTopBarBookmarks,
  sanitizeOverflowBookmarkIndices,
  SPECIAL_BOOKMARK_URLS,
  type BookmarkItem,
  type TopBarMoveDirection,
  type TopBookmarkMenuMode,
} from '@shared/bookmarks'
import {
  isTopChromeAddressRowVisible,
  isTopChromeBookmarkRowVisible,
  resolveTopChromeToggleTransition,
  sanitizeTopChromeOrder,
  sanitizeTopChromeTier,
  type AppLanguage,
  type TopChromeOrder,
  type TopChromeRowKind,
  type TopChromeTier,
} from '@shared/types'

/**
 * Returns true when `currentPageUrl` resolves to a bookmarkable URL that is not yet shown on the
 * top bookmark bar.
 */
export function canAddCurrentPageToTopBar(
  list: readonly BookmarkItem[],
  currentPageUrl: string,
): boolean {
  const normalized = extractBookmarkUrlFromPageUrl(currentPageUrl)
  return Boolean(
    normalized &&
      normalized !== 'none' &&
      !list.some((item) => item.url === normalized && isBookmarkShownInTopBar(item)),
  )
}

export interface TopChromeMenuSubmenuOptions {
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  t: (key: string, params?: Record<string, string | number>) => string
  onSelectTier: (tier: TopChromeTier) => void
  onSelectOrder: (order: TopChromeOrder) => void
}

/**
 * Builds the shared "Top Bar Layout" submenu (independent row checkboxes + order toggle) for both
 * main and companion window toolbar/bookmark menus.
 */
export function buildTopChromeTierAndOrderSubmenu(
  options: TopChromeMenuSubmenuOptions,
): MenuItemConstructorOptions[] {
  const currentTier = sanitizeTopChromeTier(options.currentTier)
  const currentOrder = sanitizeTopChromeOrder(options.currentOrder)
  const hasAddress = isTopChromeAddressRowVisible(currentTier, currentOrder)
  const hasBookmarks = isTopChromeBookmarkRowVisible(currentTier, currentOrder)

  const toggleRow = (row: TopChromeRowKind): void => {
    const { nextTier, nextOrder } = resolveTopChromeToggleTransition(
      currentTier,
      currentOrder,
      row,
    )
    if (nextOrder !== currentOrder) {
      options.onSelectOrder(nextOrder)
    }
    if (nextTier !== currentTier) {
      options.onSelectTier(nextTier)
    }
  }

  return [
    {
      label: options.t('settings.window.topChromeRowAddress'),
      type: 'checkbox',
      checked: hasAddress,
      click: () => toggleRow('address'),
    },
    {
      label: options.t('settings.window.topChromeRowBookmarks'),
      type: 'checkbox',
      checked: hasBookmarks,
      click: () => toggleRow('bookmarks'),
    },
    { type: 'separator' },
    {
      label: options.t('menus.toolbar.topChromeOrderBookmarksFirst'),
      type: 'checkbox',
      checked: currentOrder === 'bookmarks-first',
      enabled: currentTier !== 1,
      click: () => {
        options.onSelectOrder(
          currentOrder === 'bookmarks-first' ? 'address-first' : 'bookmarks-first',
        )
      },
    },
  ]
}

export type TopBookmarkMenuActionIcon =
  | 'open-in-companion'
  | 'edit'
  | 'move-left'
  | 'move-right'
  | 'move-start'
  | 'remove-from-top-bar'
  | 'add-current'
  | 'manage'
  | 'top-chrome'

export interface TopBookmarkPopupMenuOptions {
  mode: TopBookmarkMenuMode
  list: readonly BookmarkItem[]
  topBarOrder?: readonly string[]
  bookmarkIndex?: number
  parentId?: number
  overflowBookmarkIndices?: readonly number[]
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  language?: AppLanguage
  canAddCurrentPage?: boolean
  /** Synchronous, memory-only icon lookup for external bookmark URLs. */
  getSiteIcon?: (url: string) => NativeImage | undefined
  /** Synchronous, memory-only semantic fallback icon lookup for internal / uncached bookmarks. */
  getSemanticIcon?: (
    url: string,
    hasChildren: boolean,
    customIcon?: BookmarkSemanticIconKind,
  ) => NativeImage | undefined
  /** Synchronous, memory-only vector icon lookup for management and curation action items. */
  getActionIcon?: (action: TopBookmarkMenuActionIcon) => NativeImage | undefined
  t: (key: string, params?: Record<string, string | number>) => string
  onActivateBookmark: (index: number) => void
  onOpenInCompanion?: (index: number) => void
  onEditBookmark?: (index: number) => void
  onMoveTopBarBookmark?: (index: number, direction: TopBarMoveDirection) => void
  onSetTopBarVisible?: (index: number, visible: boolean) => void
  onAddCurrentPageToTopBar?: () => void
  onOpenBookmarkManager: () => void
  onSelectTier: (tier: TopChromeTier) => void
  onSelectOrder: (order: TopChromeOrder) => void
}

function escapeMenuLabel(value: string): string {
  return (value || 'NoName').replace(/&/g, '&&')
}

function formatBookmarkMenuLabel(
  name: string,
  keymap?: string,
  language: AppLanguage = 'zh',
): string {
  const base = escapeMenuLabel(name)
  const formattedKeymap = keymap ? formatBookmarkKeymapLabel(keymap, language) : ''
  return formattedKeymap ? `${base} (${formattedKeymap.replace(/&/g, '&&')})` : base
}

function isNavigableUrl(url: string): boolean {
  return Boolean(url) && !SPECIAL_BOOKMARK_URLS.has(url)
}

function lookupBookmarkMenuIcon(
  url: string,
  hasChildren: boolean,
  getSiteIcon?: (url: string) => NativeImage | undefined,
  getSemanticIcon?: (
    url: string,
    hasChildren: boolean,
    customIcon?: BookmarkSemanticIconKind,
  ) => NativeImage | undefined,
  customIcon?: BookmarkSemanticIconKind,
): NativeImage | undefined {
  if (isExternalBrowsingUrl(url)) {
    const siteIcon = getSiteIcon?.(url)
    if (siteIcon) return siteIcon
  }
  return getSemanticIcon?.(url, hasChildren, customIcon)
}

function buildBookmarkMenuItem(
  entry: BookmarkItem,
  idx: number,
  indexed: ReadonlyArray<{ entry: BookmarkItem; idx: number }>,
  onActivateBookmark: (index: number) => void,
  language: AppLanguage,
  getSiteIcon?: (url: string) => NativeImage | undefined,
  getSemanticIcon?: (
    url: string,
    hasChildren: boolean,
    customIcon?: BookmarkSemanticIconKind,
  ) => NativeImage | undefined,
): MenuItemConstructorOptions {
  const children =
    entry.parent === 0 && entry.index > 0
      ? indexed
          .filter(({ entry: child }) => child.parent === entry.index)
          .sort((a, b) => a.entry.index - b.entry.index)
      : []
  const icon = lookupBookmarkMenuIcon(
    entry.url,
    children.length > 0,
    getSiteIcon,
    getSemanticIcon,
    entry.icon,
  )
  if (children.length > 0) {
    const submenu: MenuItemConstructorOptions[] = []
    if (entry.url !== 'none') {
      submenu.push(
        {
          label: formatBookmarkMenuLabel(entry.name, entry.keymap, language),
          ...(icon ? { icon } : {}),
          click: () => {
            onActivateBookmark(idx)
          },
        },
        { type: 'separator' },
      )
    }
    for (const { entry: child, idx: childIdx } of children) {
      const childIcon = lookupBookmarkMenuIcon(
        child.url,
        false,
        getSiteIcon,
        getSemanticIcon,
        child.icon,
      )
      submenu.push({
        label: formatBookmarkMenuLabel(child.name, child.keymap, language),
        enabled: child.url !== 'none',
        ...(childIcon ? { icon: childIcon } : {}),
        click: () => {
          onActivateBookmark(childIdx)
        },
      })
    }
    return {
      label: escapeMenuLabel(entry.name),
      ...(icon ? { icon } : {}),
      submenu,
    }
  }
  return {
    label: formatBookmarkMenuLabel(entry.name, entry.keymap, language),
    enabled: entry.url !== 'none',
    ...(icon ? { icon } : {}),
    click: () => {
      onActivateBookmark(idx)
    },
  }
}

/**
 * Builds the native popup menu template for top bookmark bar interactions (`all` / `folder` /
 * `context`) plus bookmark management, in-place curation, and top-chrome tier/order shortcuts.
 */
export function buildTopBookmarkPopupMenuTemplate(
  options: TopBookmarkPopupMenuOptions,
): MenuItemConstructorOptions[] {
  const { list, mode } = options
  const language: AppLanguage = options.language ?? 'zh'
  const template: MenuItemConstructorOptions[] = []
  const indexed = list.map((entry, idx) => ({ entry, idx }))
  const actionIcon = (action: TopBookmarkMenuActionIcon): { icon?: NativeImage } => {
    const icon = options.getActionIcon?.(action)
    return icon ? { icon } : {}
  }

  if (mode === 'context' && typeof options.bookmarkIndex === 'number') {
    const item = list[options.bookmarkIndex]
    if (item) {
      const itemIndex = options.bookmarkIndex
      if (
        options.onOpenInCompanion &&
        isNavigableUrl(item.url) &&
        !isExternalBrowsingUrl(item.url)
      ) {
        template.push({
          label: options.t('menus.bookmarkMenu.openInCompanion'),
          ...actionIcon('open-in-companion'),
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
          const folderIcon = lookupBookmarkMenuIcon(
            item.url,
            true,
            options.getSiteIcon,
            options.getSemanticIcon,
            item.icon,
          )
          template.push({
            label: escapeMenuLabel(item.name),
            ...(folderIcon ? { icon: folderIcon } : {}),
            submenu: children.map(({ entry, idx }) => {
              const childIcon = lookupBookmarkMenuIcon(
                entry.url,
                false,
                options.getSiteIcon,
                options.getSemanticIcon,
                entry.icon,
              )
              return {
                label: formatBookmarkMenuLabel(entry.name, entry.keymap, language),
                enabled: entry.url !== 'none',
                ...(childIcon ? { icon: childIcon } : {}),
                click: () => {
                  options.onActivateBookmark(idx)
                },
              }
            }),
          })
        }
      }

      const curationItems: MenuItemConstructorOptions[] = []
      if (options.onEditBookmark) {
        curationItems.push({
          label: options.t('menus.bookmarkMenu.editItem', { name: escapeMenuLabel(item.name) }),
          ...actionIcon('edit'),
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
              ...actionIcon('move-left'),
              enabled: pos > 0,
              click: () => {
                options.onMoveTopBarBookmark?.(itemIndex, 'left')
              },
            },
            {
              label: options.t('menus.toolbar.moveBookmarkRight'),
              ...actionIcon('move-right'),
              enabled: pos < visibleEntries.length - 1,
              click: () => {
                options.onMoveTopBarBookmark?.(itemIndex, 'right')
              },
            },
            {
              label: options.t('menus.toolbar.moveBookmarkToStart'),
              ...actionIcon('move-start'),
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
          ...actionIcon('remove-from-top-bar'),
          click: () => {
            options.onSetTopBarVisible?.(itemIndex, false)
          },
        })
      }
      if (curationItems.length > 0) {
        if (template.length > 0) {
          template.push({ type: 'separator' })
        }
        template.push(...curationItems)
      }
      if (template.length > 0) {
        template.push({ type: 'separator' })
      }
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
      const parentIcon = lookupBookmarkMenuIcon(
        parentEntry.entry.url,
        false,
        options.getSiteIcon,
        options.getSemanticIcon,
        parentEntry.entry.icon,
      )
      template.push({
        label: formatBookmarkMenuLabel(parentEntry.entry.name, parentEntry.entry.keymap, language),
        ...(parentIcon ? { icon: parentIcon } : {}),
        click: () => {
          options.onActivateBookmark(parentEntry.idx)
        },
      })
      if (children.length > 0) {
        template.push({ type: 'separator' })
      }
    }
    for (const { entry, idx } of children) {
      const childIcon = lookupBookmarkMenuIcon(
        entry.url,
        false,
        options.getSiteIcon,
        options.getSemanticIcon,
        entry.icon,
      )
      template.push({
        label: formatBookmarkMenuLabel(entry.name, entry.keymap, language),
        enabled: entry.url !== 'none',
        ...(childIcon ? { icon: childIcon } : {}),
        click: () => {
          options.onActivateBookmark(idx)
        },
      })
    }
    if (template.length > 0) {
      template.push({ type: 'separator' })
    }
  } else if (mode === 'overflow') {
    const overflowSet = new Set(sanitizeOverflowBookmarkIndices(options.overflowBookmarkIndices))
    if (overflowSet.size > 0) {
      const visibleTopBar = resolveTopBarBookmarks(list, options.topBarOrder)
      for (const entry of visibleTopBar) {
        if (!overflowSet.has(entry.originalIndex)) continue
        template.push(
          buildBookmarkMenuItem(
            entry.item,
            entry.originalIndex,
            indexed,
            options.onActivateBookmark,
            language,
            options.getSiteIcon,
            options.getSemanticIcon,
          ),
        )
      }
      if (template.length > 0) {
        template.push({ type: 'separator' })
      }
    }
  } else if (mode === 'bar') {
    // Bar-level management & layout actions only (no duplicated visible bookmarks).
  } else {
    const visibleTopBar = resolveTopBarBookmarks(list, options.topBarOrder)
    for (const entry of visibleTopBar) {
      template.push(
        buildBookmarkMenuItem(
          entry.item,
          entry.originalIndex,
          indexed,
          options.onActivateBookmark,
          language,
          options.getSiteIcon,
          options.getSemanticIcon,
        ),
      )
    }

    if (template.length > 0) {
      template.push({ type: 'separator' })
    }
  }

  if (mode !== 'folder' && options.onAddCurrentPageToTopBar && options.canAddCurrentPage) {
    template.push({
      label: options.t('menus.toolbar.addCurrentPageToTopBar'),
      ...actionIcon('add-current'),
      click: () => {
        options.onAddCurrentPageToTopBar?.()
      },
    })
  }

  template.push(
    {
      label: options.t('menus.toolbar.manageBookmarks'),
      ...actionIcon('manage'),
      click: options.onOpenBookmarkManager,
    },
    {
      label: options.t('menus.toolbar.topChromeTierMenu'),
      ...actionIcon('top-chrome'),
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

export interface BookmarkOverflowPayloadOptions {
  mode: 'overflow' | 'all' | 'folder'
  list: readonly BookmarkItem[]
  topBarOrder?: readonly string[]
  parentId?: number
  overflowBookmarkIndices?: readonly number[]
  currentTier: TopChromeTier
  currentOrder: TopChromeOrder
  theme: 'light' | 'dark'
  language?: AppLanguage
  canAddCurrentPage?: boolean
  getFaviconDataUrl?: (url: string) => string | null
  t: (key: string, params?: Record<string, string | number>) => string
}

function buildOverflowEntry(
  item: BookmarkItem,
  bookmarkIndex: number,
  language: AppLanguage,
  hasChildren: boolean,
  getFaviconDataUrl?: (url: string) => string | null,
  children?: BookmarkOverflowMenuEntry[],
  topBarPosition?: number,
): BookmarkOverflowMenuEntry {
  const keymapLabel = item.keymap ? formatBookmarkKeymapLabel(item.keymap, language) : ''
  const faviconDataUrl = isExternalBrowsingUrl(item.url)
    ? (getFaviconDataUrl?.(item.url) ?? undefined)
    : undefined
  return {
    bookmarkIndex,
    ...(typeof topBarPosition === 'number' ? { topBarPosition } : {}),
    label: item.name || 'NoName',
    ...(keymapLabel ? { keymapLabel } : {}),
    disabled: item.url === 'none' && !hasChildren,
    canOpenInCompanion: isNavigableUrl(item.url),
    semanticIcon: resolveBookmarkSemanticIconKind(item.url, hasChildren, item.icon),
    ...(faviconDataUrl ? { faviconDataUrl } : {}),
    ...(children && children.length > 0 ? { children } : {}),
  }
}

/**
 * Builds the serializable render payload for the custom frameless bookmark overflow/folder popup.
 */
export function buildBookmarkOverflowMenuPayload(
  options: BookmarkOverflowPayloadOptions,
): BookmarkOverflowRenderPayload {
  const language: AppLanguage = options.language ?? 'zh'
  const indexed = options.list.map((entry, idx) => ({ entry, idx }))
  const items: BookmarkOverflowMenuEntry[] = []

  const buildTopLevelEntry = (
    item: BookmarkItem,
    originalIndex: number,
    topBarPosition: number,
  ): BookmarkOverflowMenuEntry => {
    const rawChildren =
      item.parent === 0 && item.index > 0
        ? indexed
            .filter(({ entry: child }) => child.parent === item.index)
            .sort((a, b) => a.entry.index - b.entry.index)
        : []
    const children: BookmarkOverflowMenuEntry[] = []
    if (rawChildren.length > 0) {
      if (item.url !== 'none') {
        children.push(
          buildOverflowEntry(item, originalIndex, language, false, options.getFaviconDataUrl),
        )
      }
      for (const { entry: child, idx: childIdx } of rawChildren) {
        children.push(
          buildOverflowEntry(child, childIdx, language, false, options.getFaviconDataUrl),
        )
      }
    }
    return buildOverflowEntry(
      item,
      originalIndex,
      language,
      rawChildren.length > 0,
      options.getFaviconDataUrl,
      children,
      topBarPosition,
    )
  }

  if (
    options.mode === 'folder' &&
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
      items.push(
        buildOverflowEntry(
          parentEntry.entry,
          parentEntry.idx,
          language,
          false,
          options.getFaviconDataUrl,
        ),
      )
    }
    for (const { entry, idx } of children) {
      items.push(buildOverflowEntry(entry, idx, language, false, options.getFaviconDataUrl))
    }
  } else if (options.mode === 'overflow') {
    const overflowSet = new Set(sanitizeOverflowBookmarkIndices(options.overflowBookmarkIndices))
    if (overflowSet.size > 0) {
      const visibleTopBar = resolveTopBarBookmarks(options.list, options.topBarOrder)
      for (let pos = 0; pos < visibleTopBar.length; pos += 1) {
        const entry = visibleTopBar[pos]!
        if (!overflowSet.has(entry.originalIndex)) continue
        items.push(buildTopLevelEntry(entry.item, entry.originalIndex, pos))
      }
    }
  } else {
    const visibleTopBar = resolveTopBarBookmarks(options.list, options.topBarOrder)
    for (let pos = 0; pos < visibleTopBar.length; pos += 1) {
      const entry = visibleTopBar[pos]!
      items.push(buildTopLevelEntry(entry.item, entry.originalIndex, pos))
    }
  }

  const currentTier = sanitizeTopChromeTier(options.currentTier)
  const currentOrder = sanitizeTopChromeOrder(options.currentOrder)

  return {
    visible: true,
    theme: options.theme,
    items,
    actions: {
      ...(options.mode !== 'folder' && options.canAddCurrentPage
        ? { addCurrentPage: options.t('menus.toolbar.addCurrentPageToTopBar') }
        : {}),
      manageBookmarks: options.t('menus.toolbar.manageBookmarks'),
    },
    layout: {
      addressVisible: isTopChromeAddressRowVisible(currentTier, currentOrder),
      bookmarksVisible: isTopChromeBookmarkRowVisible(currentTier, currentOrder),
      bookmarksFirst: currentOrder === 'bookmarks-first',
      orderEnabled: currentTier !== 1,
      labels: {
        topBarLayout: options.t('menus.toolbar.topChromeTierMenu'),
        addressRow: options.t('settings.window.topChromeRowAddress'),
        bookmarksRow: options.t('settings.window.topChromeRowBookmarks'),
        bookmarksFirst: options.t('menus.toolbar.topChromeOrderBookmarksFirst'),
      },
    },
  }
}
