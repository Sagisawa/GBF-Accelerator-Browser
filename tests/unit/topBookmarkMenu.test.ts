import { describe, expect, it, vi } from 'vitest'
import type { NativeImage } from 'electron'
import type { BookmarkItem } from '@shared/bookmarks'
import {
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import { translate } from '@shared/i18n'
import { resolveTopChromeToggleTransition } from '@shared/types'
import { rasterizeBookmarkIconToBgra } from '@main/bookmarkMenuIcons'
import {
  buildBookmarkOverflowMenuPayload,
  buildTopBookmarkPopupMenuTemplate,
  buildTopChromeTierAndOrderSubmenu,
  type TopBookmarkMenuActionIcon,
} from '@main/topBookmarkMenu'

const t = (key: string, params?: Record<string, string | number>) => translate('zh', key, params)

describe('topBookmarkMenu', () => {
  const sampleList: BookmarkItem[] = [
    { id: 'bm-home', name: '首页', url: '#mypage', background: '#297fc8', index: 1, parent: 0, keymap: 'H' },
    { id: 'bm-folder', name: '分组', url: 'none', background: '#5fc829', index: 10, parent: 0, keymap: '' },
    { id: 'bm-child', name: '子页', url: '#arcarum2', background: '#259a80', index: 1, parent: 10, keymap: '' },
    {
      id: 'bm-hidden',
      name: '隐藏项',
      url: '#trial_battle',
      background: '#eee3c8',
      index: 15,
      parent: 0,
      keymap: '',
      showInTopBar: false,
    },
    { id: 'bm-reload', name: '刷新', url: 'reload', background: '#bb1155', index: 18, parent: 0, keymap: '' },
  ]

  it('builds context menu with companion open, edit, move left/right/start, and remove from top bar', () => {
    const onActivateBookmark = vi.fn()
    const onOpenInCompanion = vi.fn()
    const onEditBookmark = vi.fn()
    const onMoveTopBarBookmark = vi.fn()
    const onSetTopBarVisible = vi.fn()
    const onAddCurrentPageToTopBar = vi.fn()

    // Middle item in custom order ['bm-reload', 'bm-home', 'bm-folder'] -> index 0 ('bm-home') at pos 1
    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list: sampleList,
      topBarOrder: ['bm-reload', 'bm-home', 'bm-folder'],
      bookmarkIndex: 0,
      currentTier: 2,
      currentOrder: 'address-first',
      canAddCurrentPage: true,
      t,
      onActivateBookmark,
      onOpenInCompanion,
      onEditBookmark,
      onMoveTopBarBookmark,
      onSetTopBarVisible,
      onAddCurrentPageToTopBar,
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    const openBookmark = template.find((i) => i.label === t('menus.toolbar.openBookmark'))
    const openCompanion = template.find((i) => i.label === t('menus.bookmarkMenu.openInCompanion'))
    const editItem = template.find((i) => i.label === t('menus.bookmarkMenu.editItem', { name: '首页' }))
    const moveLeft = template.find((i) => i.label === t('menus.toolbar.moveBookmarkLeft'))
    const moveRight = template.find((i) => i.label === t('menus.toolbar.moveBookmarkRight'))
    const moveStart = template.find((i) => i.label === t('menus.toolbar.moveBookmarkToStart'))
    const removeTop = template.find((i) => i.label === t('menus.toolbar.removeFromTopBar'))
    const addCurrent = template.find((i) => i.label === t('menus.toolbar.addCurrentPageToTopBar'))

    expect(openBookmark).toBeUndefined()
    expect(openCompanion).toBeDefined()
    expect(template[0]).toBe(openCompanion)
    expect(editItem).toBeDefined()
    expect(moveLeft?.enabled).toBe(true)
    expect(moveRight?.enabled).toBe(true)
    expect(moveStart?.enabled).toBe(true)
    expect(removeTop).toBeDefined()
    expect(addCurrent).toBeDefined()

    openCompanion!.click?.({} as never, undefined, {} as never)
    editItem!.click?.({} as never, undefined, {} as never)
    moveLeft!.click?.({} as never, undefined, {} as never)
    moveRight!.click?.({} as never, undefined, {} as never)
    moveStart!.click?.({} as never, undefined, {} as never)
    removeTop!.click?.({} as never, undefined, {} as never)
    addCurrent!.click?.({} as never, undefined, {} as never)

    expect(onOpenInCompanion).toHaveBeenCalledWith(0)
    expect(onEditBookmark).toHaveBeenCalledWith(0)
    expect(onMoveTopBarBookmark).toHaveBeenCalledWith(0, 'left')
    expect(onMoveTopBarBookmark).toHaveBeenCalledWith(0, 'right')
    expect(onMoveTopBarBookmark).toHaveBeenCalledWith(0, 'start')
    expect(onSetTopBarVisible).toHaveBeenCalledWith(0, false)
    expect(onAddCurrentPageToTopBar).toHaveBeenCalledTimes(1)

    // First item (action URL 'reload') disables Move Left/Start and omits Open in Companion without leading separator
    const firstTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list: sampleList,
      topBarOrder: ['bm-reload', 'bm-home', 'bm-folder'],
      bookmarkIndex: 4,
      currentTier: 2,
      currentOrder: 'address-first',
      t,
      onActivateBookmark,
      onOpenInCompanion,
      onMoveTopBarBookmark,
      onSetTopBarVisible,
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    expect(firstTemplate[0]?.type).not.toBe('separator')
    expect(firstTemplate.some((i) => i.label === t('menus.toolbar.openBookmark'))).toBe(false)
    expect(firstTemplate.some((i) => i.label === t('menus.bookmarkMenu.openInCompanion'))).toBe(false)
    expect(firstTemplate.find((i) => i.label === t('menus.toolbar.moveBookmarkLeft'))?.enabled).toBe(false)
    expect(firstTemplate.find((i) => i.label === t('menus.toolbar.moveBookmarkRight'))?.enabled).toBe(true)
  })

  it('omits both openBookmark and openInCompanion for external URL context menus without leading or consecutive separators', () => {
    const listWithExternal: BookmarkItem[] = [
      ...sampleList,
      {
        id: 'bm-huiji',
        name: 'Huiji Wiki',
        url: 'https://gbf.huijiwiki.com/',
        background: '#259a80',
        index: 22,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ]

    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list: listWithExternal,
      topBarOrder: ['bm-huiji', 'bm-home'],
      bookmarkIndex: 5,
      currentTier: 2,
      currentOrder: 'address-first',
      t,
      onActivateBookmark: vi.fn(),
      onOpenInCompanion: vi.fn(),
      onEditBookmark: vi.fn(),
      onMoveTopBarBookmark: vi.fn(),
      onSetTopBarVisible: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    expect(template.some((i) => i.label === t('menus.toolbar.openBookmark'))).toBe(false)
    expect(template.some((i) => i.label === t('menus.bookmarkMenu.openInCompanion'))).toBe(false)
    expect(template[0]?.label).toBe(t('menus.bookmarkMenu.editItem', { name: 'Huiji Wiki' }))
    for (let i = 1; i < template.length; i += 1) {
      expect(template[i - 1]?.type === 'separator' && template[i]?.type === 'separator').toBe(false)
    }
  })

  it('builds all-bookmarks menu with custom order, external site favicons, and without redundant submenus', () => {
    const onActivateBookmark = vi.fn()
    const fakeWikiIcon = { isEmpty: () => false } as unknown as NativeImage
    const listWithExternal: BookmarkItem[] = [
      ...sampleList,
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 21,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ]

    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list: listWithExternal,
      topBarOrder: ['bm-wiki', 'bm-reload', 'bm-home', 'bm-folder'],
      currentTier: 2,
      currentOrder: 'address-first',
      getSiteIcon: (url) => (url === 'https://gbf.wiki/' ? fakeWikiIcon : undefined),
      t,
      onActivateBookmark,
      onSetTopBarVisible: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    // Visible entries follow custom topBarOrder and attach cached favicon only to external URLs
    expect(template[0]?.label).toBe('GBF Wiki')
    expect(template[0]?.icon).toBe(fakeWikiIcon)
    expect(template[1]?.label).toBe('刷新')
    expect(template[1]?.icon).toBeUndefined()
    expect(template[2]?.label).toBe('首页 (H)')
    expect(template[2]?.label).not.toContain('\t')
    expect(template[2]?.icon).toBeUndefined()
    expect(template[3]?.label).toBe('分组')

    // Redundant hidden-bookmarks and customize-top-bar submenus are omitted
    expect(template.some((i) => i.label?.includes('未固定'))).toBe(false)
    expect(template.some((i) => i.label?.includes('自定义顶部'))).toBe(false)
    expect(template.some((i) => i.label === t('menus.toolbar.manageBookmarks'))).toBe(true)

    template[0]!.click?.({} as never, undefined, {} as never)
    expect(onActivateBookmark).toHaveBeenCalledWith(5)
  })

  it('builds overflow menu containing only overflowed top-bar items in custom order and ignores invalid or hidden indices', () => {
    const onActivateBookmark = vi.fn()
    const fakeWikiIcon = { isEmpty: () => false } as unknown as NativeImage
    const listWithExternal: BookmarkItem[] = [
      ...sampleList,
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 21,
        parent: 0,
        keymap: '',
        showInOverlay: false,
      },
    ]

    // Custom order: ['bm-home'(0), 'bm-reload'(4), 'bm-folder'(1), 'bm-wiki'(5)]
    // Suppose first 2 fit and only folder(1) + wiki(5) overflow; also pass hidden index(3), invalid(99), duplicate(1)
    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'overflow',
      list: listWithExternal,
      topBarOrder: ['bm-home', 'bm-reload', 'bm-folder', 'bm-wiki'],
      overflowBookmarkIndices: [5, 1, 3, 99, -2, 1],
      currentTier: 2,
      currentOrder: 'address-first',
      canAddCurrentPage: true,
      getSiteIcon: (url) => (url === 'https://gbf.wiki/' ? fakeWikiIcon : undefined),
      t,
      onActivateBookmark,
      onAddCurrentPageToTopBar: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    // Strictly follows topBarOrder ('分组' before 'GBF Wiki'), excludes visible items ('首页', '刷新') and hidden ('隐藏项')
    expect(template[0]?.label).toBe('分组')
    expect(Array.isArray(template[0]?.submenu)).toBe(true)
    expect(template[1]?.label).toBe('GBF Wiki')
    expect(template[1]?.icon).toBe(fakeWikiIcon)
    expect(template[2]?.type).toBe('separator')
    expect(template[3]?.label).toBe(t('menus.toolbar.addCurrentPageToTopBar'))
    expect(template[4]?.label).toBe(t('menus.toolbar.manageBookmarks'))
    expect(template.some((i) => i.label?.includes('首页'))).toBe(false)
    expect(template.some((i) => i.label === '刷新')).toBe(false)
    expect(template.some((i) => i.label === '隐藏项')).toBe(false)

    template[1]!.click?.({} as never, undefined, {} as never)
    expect(onActivateBookmark).toHaveBeenCalledWith(5)

    // Empty / invalid overflow indices omit leading separator cleanly
    const emptyOverflow = buildTopBookmarkPopupMenuTemplate({
      mode: 'overflow',
      list: sampleList,
      overflowBookmarkIndices: [3, 99],
      currentTier: 2,
      currentOrder: 'address-first',
      t,
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    expect(emptyOverflow[0]?.type).not.toBe('separator')
    expect(emptyOverflow[0]?.label).toBe(t('menus.toolbar.manageBookmarks'))
  })

  it('builds bar-level management menu with action icons and without duplicating visible bookmarks', () => {
    const onAddCurrentPageToTopBar = vi.fn()
    const onOpenBookmarkManager = vi.fn()
    const actionIcons = new Map<TopBookmarkMenuActionIcon, NativeImage>()
    const getActionIcon = (action: TopBookmarkMenuActionIcon): NativeImage => {
      let icon = actionIcons.get(action)
      if (!icon) {
        icon = { isEmpty: () => false, action } as unknown as NativeImage
        actionIcons.set(action, icon)
      }
      return icon
    }
    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'bar',
      list: sampleList,
      currentTier: 2,
      currentOrder: 'address-first',
      canAddCurrentPage: true,
      getActionIcon,
      t,
      onActivateBookmark: vi.fn(),
      onAddCurrentPageToTopBar,
      onOpenBookmarkManager,
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    expect(template.map((item) => item.label)).toEqual([
      t('menus.toolbar.addCurrentPageToTopBar'),
      t('menus.toolbar.manageBookmarks'),
      t('menus.toolbar.topChromeTierMenu'),
    ])
    expect(template[0]?.icon).toBe(actionIcons.get('add-current'))
    expect(template[1]?.icon).toBe(actionIcons.get('manage'))
    expect(template[2]?.icon).toBe(actionIcons.get('top-chrome'))
    // Top Bar Layout submenu stays native checkboxes (no icon/checkmark conflict on Windows)
    const layoutSub = Array.isArray(template[2]?.submenu) ? template[2].submenu : []
    expect(layoutSub.filter((i) => i.type === 'checkbox').every((i) => !('icon' in i))).toBe(true)

    template[0]!.click?.({} as never, undefined, {} as never)
    template[1]!.click?.({} as never, undefined, {} as never)
    expect(onAddCurrentPageToTopBar).toHaveBeenCalledTimes(1)
    expect(onOpenBookmarkManager).toHaveBeenCalledTimes(1)

    // Context menu attaches action icons to companion open, edit, move, remove, and bottom actions
    const contextTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list: sampleList,
      topBarOrder: ['bm-reload', 'bm-home', 'bm-folder'],
      bookmarkIndex: 0,
      currentTier: 2,
      currentOrder: 'address-first',
      canAddCurrentPage: true,
      getActionIcon,
      t,
      onActivateBookmark: vi.fn(),
      onOpenInCompanion: vi.fn(),
      onEditBookmark: vi.fn(),
      onMoveTopBarBookmark: vi.fn(),
      onSetTopBarVisible: vi.fn(),
      onAddCurrentPageToTopBar: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    const iconByLabel = new Map(contextTemplate.map((item) => [item.label, item.icon]))
    expect(iconByLabel.get(t('menus.bookmarkMenu.openInCompanion'))).toBe(
      actionIcons.get('open-in-companion'),
    )
    expect(iconByLabel.get(t('menus.bookmarkMenu.editItem', { name: '首页' }))).toBe(
      actionIcons.get('edit'),
    )
    expect(iconByLabel.get(t('menus.toolbar.moveBookmarkLeft'))).toBe(actionIcons.get('move-left'))
    expect(iconByLabel.get(t('menus.toolbar.moveBookmarkRight'))).toBe(actionIcons.get('move-right'))
    expect(iconByLabel.get(t('menus.toolbar.moveBookmarkToStart'))).toBe(
      actionIcons.get('move-start'),
    )
    expect(iconByLabel.get(t('menus.toolbar.removeFromTopBar'))).toBe(
      actionIcons.get('remove-from-top-bar'),
    )
    expect(iconByLabel.get(t('menus.toolbar.addCurrentPageToTopBar'))).toBe(
      actionIcons.get('add-current'),
    )
    expect(iconByLabel.get(t('menus.toolbar.manageBookmarks'))).toBe(actionIcons.get('manage'))
    expect(iconByLabel.get(t('menus.toolbar.topChromeTierMenu'))).toBe(
      actionIcons.get('top-chrome'),
    )
  })

  it('attaches cached external site icons to folder children inside context menus', () => {
    const fakeWikiIcon = { isEmpty: () => false } as unknown as NativeImage
    const listWithExternalChild: BookmarkItem[] = [
      { id: 'bm-folder', name: '攻略组', url: 'none', background: '#5fc829', index: 10, parent: 0, keymap: '' },
      {
        id: 'bm-ext-child',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 1,
        parent: 10,
        keymap: '',
      },
    ]

    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list: listWithExternalChild,
      bookmarkIndex: 0,
      currentTier: 2,
      currentOrder: 'address-first',
      getSiteIcon: (url) => (url === 'https://gbf.wiki/' ? fakeWikiIcon : undefined),
      t,
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    const folderItem = template.find((item) => item.label === '攻略组')
    const submenu = Array.isArray(folderItem?.submenu) ? folderItem.submenu : []
    expect(submenu).toHaveLength(1)
    expect(submenu[0]?.label).toBe('GBF Wiki')
    expect(submenu[0]?.icon).toBe(fakeWikiIcon)
  })

  it('formats localized mouse/keyboard keymaps without tab characters and attaches semantic icons when provided', () => {
    const fakeWikiIcon = { isEmpty: () => false } as unknown as NativeImage
    const fakeIcons = new Map<string, NativeImage>()
    const getSemanticIcon = (url: string, hasChildren: boolean): NativeImage => {
      const kind = resolveBookmarkSemanticIconKind(url, hasChildren)
      let icon = fakeIcons.get(kind)
      if (!icon) {
        icon = { isEmpty: () => false, kind } as unknown as NativeImage
        fakeIcons.set(kind, icon)
      }
      return icon
    }

    const list: BookmarkItem[] = [
      {
        id: 'bm-raid',
        name: '副本列表',
        url: '#quest/assist',
        background: '#c96883',
        index: 1,
        parent: 0,
        keymap: '鼠标侧键2',
      },
      {
        id: 'bm-wiki',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 2,
        parent: 0,
        keymap: '',
      },
      {
        id: 'bm-uncached',
        name: 'Example',
        url: 'https://example.org/',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
      },
      {
        id: 'bm-folder',
        name: '分组',
        url: 'none',
        background: '#5fc829',
        index: 10,
        parent: 0,
        keymap: '',
      },
      {
        id: 'bm-child',
        name: '子页',
        url: '#arcarum2',
        background: '#259a80',
        index: 1,
        parent: 10,
        keymap: '鼠标侧键1',
      },
    ]

    const zhTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list,
      currentTier: 2,
      currentOrder: 'address-first',
      language: 'zh',
      getSiteIcon: (url) => (url === 'https://gbf.wiki/' ? fakeWikiIcon : undefined),
      getSemanticIcon,
      t,
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    expect(zhTemplate[0]?.label).toBe('副本列表 (鼠标上侧键)')
    expect(zhTemplate[0]?.label).not.toContain('\t')
    expect(zhTemplate[0]?.icon).toBe(fakeIcons.get('quest'))
    // Cached external favicon takes precedence over semantic globe fallback
    expect(zhTemplate[1]?.icon).toBe(fakeWikiIcon)
    // Uncached external bookmark falls back to semantic globe icon
    expect(zhTemplate[2]?.icon).toBe(fakeIcons.get('globe'))
    // Folder header and child both receive semantic icons and localized labels
    expect(zhTemplate[3]?.icon).toBe(fakeIcons.get('folder'))
    const folderSubmenu = Array.isArray(zhTemplate[3]?.submenu) ? zhTemplate[3].submenu : []
    expect(folderSubmenu[0]?.label).toBe('子页 (鼠标下侧键)')
    expect(folderSubmenu[0]?.icon).toBe(fakeIcons.get('arcarum'))

    const enTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list,
      currentTier: 2,
      currentOrder: 'address-first',
      language: 'en',
      t: (key, params) => translate('en', key, params),
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    expect(enTemplate[0]?.label).toBe('副本列表 (Mouse Upper Side)')

    const jaTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list,
      currentTier: 2,
      currentOrder: 'address-first',
      language: 'ja',
      t: (key, params) => translate('ja', key, params),
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    expect(jaTemplate[0]?.label).toBe('副本列表 (マウス上側ボタン)')

    // Folder popup mode also formats localized keymaps and attaches semantic/site icons
    const folderTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'folder',
      list,
      parentId: 10,
      currentTier: 2,
      currentOrder: 'address-first',
      language: 'en',
      getSiteIcon: (url) => (url === 'https://gbf.wiki/' ? fakeWikiIcon : undefined),
      getSemanticIcon,
      t: (key, params) => translate('en', key, params),
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    expect(folderTemplate[0]?.label).toBe('子页 (Mouse Lower Side)')
    expect(folderTemplate[0]?.icon).toBe(fakeIcons.get('arcarum'))

    // Context mode attaches semantic icon to both folder header and children
    const contextTemplate = buildTopBookmarkPopupMenuTemplate({
      mode: 'context',
      list,
      bookmarkIndex: 3,
      currentTier: 2,
      currentOrder: 'address-first',
      language: 'zh',
      getSemanticIcon,
      t,
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })
    const contextFolder = contextTemplate.find((item) => item.label === '分组')
    expect(contextFolder?.icon).toBe(fakeIcons.get('folder'))
    const contextSubmenu = Array.isArray(contextFolder?.submenu) ? contextFolder.submenu : []
    expect(contextSubmenu[0]?.label).toBe('子页 (鼠标下侧键)')
    expect(contextSubmenu[0]?.icon).toBe(fakeIcons.get('arcarum'))
  })

  it('rasterizes every semantic bookmark icon kind to valid premultiplied BGRA bitmaps', () => {
    const allKinds: BookmarkSemanticIconKind[] = [
      'globe',
      'reload',
      'back',
      'forward',
      'back-forward',
      'folder',
      'home',
      'unclaimed',
      'history',
      'raid-id',
      'trial',
      'coop',
      'coop-room',
      'party',
      'sandbox',
      'arcarum',
      'drops',
      'shop',
      'gacha',
      'present',
      'inventory',
      'upgrade',
      'guild',
      'settings',
      'result',
      'profile',
      'quest',
      'bookmark',
      'star',
      'flame',
      'zap',
      'heart',
      'bell',
      'target',
    ]

    for (const kind of allKinds) {
      const buf = rasterizeBookmarkIconToBgra(kind, 16, [63, 63, 70])
      expect(buf.length).toBe(16 * 16 * 4)
      let nonTransparentPixels = 0
      for (let i = 0; i < buf.length; i += 4) {
        const b = buf[i]!
        const g = buf[i + 1]!
        const r = buf[i + 2]!
        const a = buf[i + 3]!
        // Premultiplied BGRA invariant: each channel must not exceed alpha
        expect(b).toBeLessThanOrEqual(a)
        expect(g).toBeLessThanOrEqual(a)
        expect(r).toBeLessThanOrEqual(a)
        if (a > 0) nonTransparentPixels += 1
      }
      expect(nonTransparentPixels).toBeGreaterThan(15)
    }
  })

  it('maps independent top-chrome row toggles cleanly onto tier/order transitions', () => {
    expect(resolveTopChromeToggleTransition(0, 'address-first', 'bookmarks')).toEqual({
      nextTier: 1,
      nextOrder: 'bookmarks-first',
    })
    expect(resolveTopChromeToggleTransition(0, 'bookmarks-first', 'address')).toEqual({
      nextTier: 1,
      nextOrder: 'address-first',
    })
    expect(resolveTopChromeToggleTransition(1, 'bookmarks-first', 'address')).toEqual({
      nextTier: 2,
      nextOrder: 'bookmarks-first',
    })
    expect(resolveTopChromeToggleTransition(2, 'address-first', 'address')).toEqual({
      nextTier: 1,
      nextOrder: 'bookmarks-first',
    })
    expect(resolveTopChromeToggleTransition(2, 'bookmarks-first', 'bookmarks')).toEqual({
      nextTier: 1,
      nextOrder: 'address-first',
    })
    expect(resolveTopChromeToggleTransition(1, 'bookmarks-first', 'bookmarks')).toEqual({
      nextTier: 0,
      nextOrder: 'bookmarks-first',
    })

    // Submenu updates order before tier so single-row transitions never animate through the wrong row
    const callLog: string[] = []
    const submenu = buildTopChromeTierAndOrderSubmenu({
      currentTier: 0,
      currentOrder: 'address-first',
      t,
      onSelectOrder: (order) => callLog.push(`order:${order}`),
      onSelectTier: (tier) => callLog.push(`tier:${tier}`),
    })
    expect(submenu[3]?.enabled).toBe(true)
    submenu[1]!.click?.({} as never, undefined, {} as never)
    expect(callLog).toEqual(['order:bookmarks-first', 'tier:1'])
  })

  it('propagates custom bookmark icons to native popup menus and custom overflow payloads while keeping external URLs on globe/favicon', () => {
    const requestedSemantic: Array<{ url: string; hasChildren: boolean; customIcon?: string }> = []
    const list: BookmarkItem[] = [
      {
        id: 'bm-custom-raid',
        name: '火团',
        url: '#quest/assist',
        background: '#c96883',
        index: 1,
        parent: 0,
        keymap: '',
        icon: 'flame',
      },
      {
        id: 'bm-custom-folder',
        name: '分组',
        url: 'none',
        background: '#297fc8',
        index: 2,
        parent: 0,
        keymap: '',
        icon: 'star',
      },
      {
        id: 'bm-custom-child',
        name: '子页',
        url: '#mypage',
        background: '#5fc829',
        index: 1,
        parent: 2,
        keymap: '',
        icon: 'target',
      },
      {
        id: 'bm-ext',
        name: 'GBF Wiki',
        url: 'https://gbf.wiki/',
        background: '#297fc8',
        index: 3,
        parent: 0,
        keymap: '',
        icon: 'flame',
      },
    ]

    buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list,
      currentTier: 2,
      currentOrder: 'address-first',
      getSemanticIcon: (url, hasChildren, customIcon) => {
        requestedSemantic.push({ url, hasChildren, customIcon })
        return { isEmpty: () => false } as unknown as NativeImage
      },
      t,
      onActivateBookmark: vi.fn(),
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    expect(requestedSemantic).toEqual([
      { url: '#quest/assist', hasChildren: false, customIcon: 'flame' },
      { url: 'none', hasChildren: true, customIcon: 'star' },
      { url: '#mypage', hasChildren: false, customIcon: 'target' },
      { url: 'https://gbf.wiki/', hasChildren: false, customIcon: 'flame' },
    ])

    const payload = buildBookmarkOverflowMenuPayload({
      mode: 'all',
      list,
      currentTier: 2,
      currentOrder: 'address-first',
      theme: 'light',
      t,
    })

    expect(payload.items[0]?.semanticIcon).toBe('flame')
    expect(payload.items[1]?.semanticIcon).toBe('star')
    expect(payload.items[1]?.children?.[0]?.semanticIcon).toBe('target')
    expect(payload.items[2]?.semanticIcon).toBe('globe')
  })
})
