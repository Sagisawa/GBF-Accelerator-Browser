import { describe, expect, it, vi } from 'vitest'
import type { MenuItemConstructorOptions } from 'electron'
import type { BookmarkItem } from '@shared/bookmarks'
import { translate } from '@shared/i18n'
import { buildTopBookmarkPopupMenuTemplate } from '@main/topBookmarkMenu'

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

    const openCompanion = template.find((i) => i.label === t('menus.bookmarkMenu.openInCompanion'))
    const editItem = template.find((i) => i.label === t('menus.bookmarkMenu.editItem', { name: '首页' }))
    const moveLeft = template.find((i) => i.label === t('menus.toolbar.moveBookmarkLeft'))
    const moveRight = template.find((i) => i.label === t('menus.toolbar.moveBookmarkRight'))
    const moveStart = template.find((i) => i.label === t('menus.toolbar.moveBookmarkToStart'))
    const removeTop = template.find((i) => i.label === t('menus.toolbar.removeFromTopBar'))
    const addCurrent = template.find((i) => i.label === t('menus.toolbar.addCurrentPageToTopBar'))

    expect(openCompanion).toBeDefined()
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

    // First item (action URL 'reload') disables Move Left/Start and omits Open in Companion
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
    expect(firstTemplate.some((i) => i.label === t('menus.bookmarkMenu.openInCompanion'))).toBe(false)
    expect(firstTemplate.find((i) => i.label === t('menus.toolbar.moveBookmarkLeft'))?.enabled).toBe(false)
    expect(firstTemplate.find((i) => i.label === t('menus.toolbar.moveBookmarkRight'))?.enabled).toBe(true)
  })

  it('builds all-bookmarks menu with custom order, hidden-bookmarks submenu, checkbox curation, and order reset', () => {
    const onActivateBookmark = vi.fn()
    const onSetTopBarVisible = vi.fn()
    const onResetTopBarOrder = vi.fn()

    const template = buildTopBookmarkPopupMenuTemplate({
      mode: 'all',
      list: sampleList,
      topBarOrder: ['bm-reload', 'bm-home', 'bm-folder'],
      currentTier: 2,
      currentOrder: 'address-first',
      t,
      onActivateBookmark,
      onSetTopBarVisible,
      onResetTopBarOrder,
      onOpenBookmarkManager: vi.fn(),
      onSelectTier: vi.fn(),
      onSelectOrder: vi.fn(),
    })

    // First three visible entries follow custom topBarOrder: 刷新, 首页, 分组
    expect(template[0]?.label).toBe('刷新')
    expect(template[1]?.label).toBe('首页\tH')
    expect(template[2]?.label).toBe('分组')

    // Hidden top-level bookmark is accessible via submenu
    const hiddenMenu = template.find(
      (i) => i.label === t('menus.toolbar.hiddenBookmarksMenu', { count: 1 }),
    )
    expect(hiddenMenu).toBeDefined()
    const hiddenSub = hiddenMenu!.submenu as MenuItemConstructorOptions[]
    expect(hiddenSub).toHaveLength(1)
    expect(hiddenSub[0]?.label).toBe('隐藏项')
    hiddenSub[0]!.click?.({} as never, undefined, {} as never)
    expect(onActivateBookmark).toHaveBeenCalledWith(3)

    // Customize submenu toggles both top-level and child items and includes Reset Top Bar Order
    const customizeMenu = template.find((i) => i.label === t('menus.toolbar.customizeTopBarItems'))
    expect(customizeMenu).toBeDefined()
    const customizeSub = customizeMenu!.submenu as MenuItemConstructorOptions[]
    const hiddenCheckbox = customizeSub.find((i) => i.label === '隐藏项')
    const childCheckbox = customizeSub.find((i) => i.label === '分组 / 子页')
    const resetItem = customizeSub.find((i) => i.label === t('menus.toolbar.resetTopBarOrder'))

    expect(hiddenCheckbox?.type).toBe('checkbox')
    expect(hiddenCheckbox?.checked).toBe(false)
    expect(childCheckbox?.type).toBe('checkbox')
    expect(childCheckbox?.checked).toBe(false)
    expect(resetItem).toBeDefined()

    hiddenCheckbox!.click?.({} as never, undefined, {} as never)
    childCheckbox!.click?.({} as never, undefined, {} as never)
    resetItem!.click?.({} as never, undefined, {} as never)

    expect(onSetTopBarVisible).toHaveBeenCalledWith(3, true)
    expect(onSetTopBarVisible).toHaveBeenCalledWith(2, true)
    expect(onResetTopBarOrder).toHaveBeenCalledTimes(1)
  })
})
