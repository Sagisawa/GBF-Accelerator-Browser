import { describe, expect, it, vi } from 'vitest'
import type { NativeImage } from 'electron'
import type { BookmarkItem } from '@shared/bookmarks'
import { translate } from '@shared/i18n'
import { resolveTopChromeToggleTransition } from '@shared/types'
import { buildTopBookmarkPopupMenuTemplate, buildTopChromeTierAndOrderSubmenu } from '@main/topBookmarkMenu'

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
    expect(template[2]?.label).toBe('首页\tH')
    expect(template[2]?.icon).toBeUndefined()
    expect(template[3]?.label).toBe('分组')

    // Redundant hidden-bookmarks and customize-top-bar submenus are omitted
    expect(template.some((i) => i.label?.includes('未固定'))).toBe(false)
    expect(template.some((i) => i.label?.includes('自定义顶部'))).toBe(false)
    expect(template.some((i) => i.label === t('menus.toolbar.manageBookmarks'))).toBe(true)

    template[0]!.click?.({} as never, undefined, {} as never)
    expect(onActivateBookmark).toHaveBeenCalledWith(5)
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
})
