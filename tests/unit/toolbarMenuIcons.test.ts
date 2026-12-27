import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { translate } from '@shared/i18n'
import { DEFAULT_GAME_ZOOM_FACTOR } from '@shared/types'

interface MockRep {
  scaleFactor: number
  buffer: Buffer
}

const nativeImageMock = vi.hoisted(() => ({
  shouldFailBitmap: false,
  createdBitmaps: [] as Array<{ width: number; height: number; byteLength: number; buf: Buffer }>,
  composites: [] as Array<{ reps: MockRep[]; template: boolean }>,
  createFromBitmap: vi.fn((buf: Buffer, opts: { width: number; height: number }) => {
    nativeImageMock.createdBitmaps.push({
      width: opts.width,
      height: opts.height,
      byteLength: buf.length,
      buf,
    })
    if (nativeImageMock.shouldFailBitmap) {
      return { isEmpty: () => true, toPNG: () => Buffer.alloc(0) }
    }
    return {
      isEmpty: () => false,
      toPNG: () => Buffer.from(`png-${opts.width}x${opts.height}`),
    }
  }),
  createEmpty: vi.fn(() => {
    const record = { reps: [] as MockRep[], template: false }
    nativeImageMock.composites.push(record)
    return {
      isEmpty: () => record.reps.length === 0,
      addRepresentation: (rep: MockRep) => {
        record.reps.push(rep)
      },
      setTemplateImage: (flag: boolean) => {
        record.template = flag
      },
    }
  }),
}))

vi.mock('electron', () => ({
  nativeImage: {
    createFromBitmap: nativeImageMock.createFromBitmap,
    createEmpty: nativeImageMock.createEmpty,
  },
}))

import {
  ALL_TOOLBAR_MENU_ICON_KINDS,
  clearToolbarMenuIconCacheForTests,
  createToolbarMenuIconHelpers,
  getProfileDotMenuIcon,
  getToolbarMenuIcon,
  rasterizeToolbarMenuIconToBgra,
} from '@main/toolbarMenuIcons'
import { getSemanticBookmarkMenuIcon } from '@main/bookmarkMenuIcons'
import { buildToolbarMenuTemplate, type CompanionMenuModel } from '@main/companion/menus'
import type { CompanionWindowEntry } from '@main/companion/types'
import { buildProfileMenuTemplate } from '@main/ipc/profileIpc'
import { buildDownloadsMenuTemplate } from '@main/ipc/toolsIpc'
import type { IpcContext } from '@main/ipc/context'
import type { ProfileRuntime } from '@main/profileRuntime'
import { buildQuickSitesMenuItems } from '@main/quickSitesMenu'

function countOpaquePixels(bgra: Buffer): number {
  let count = 0
  for (let i = 3; i < bgra.length; i += 4) {
    if (bgra[i]! > 0) count += 1
  }
  return count
}

function assertValidPremultipliedBgra(bgra: Buffer, label: string): void {
  let firstViolation: string | null = null
  for (let i = 0; i < bgra.length; i += 4) {
    const b = bgra[i]!
    const g = bgra[i + 1]!
    const r = bgra[i + 2]!
    const a = bgra[i + 3]!
    if (b > a || g > a || r > a) {
      firstViolation = `${label} offset=${i} bgra=(${b},${g},${r},${a})`
      break
    }
  }
  expect(firstViolation).toBeNull()
}

describe('toolbarMenuIcons', () => {
  const originalPlatform = process.platform

  beforeEach(() => {
    clearToolbarMenuIconCacheForTests()
    nativeImageMock.shouldFailBitmap = false
    nativeImageMock.createdBitmaps = []
    nativeImageMock.composites = []
    nativeImageMock.createFromBitmap.mockClear()
    nativeImageMock.createEmpty.mockClear()
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  })

  it('rasterizes non-empty glyphs for every toolbar menu icon kind at 1x and 2x', () => {
    expect(ALL_TOOLBAR_MENU_ICON_KINDS.length).toBeGreaterThanOrEqual(30)
    for (const kind of ALL_TOOLBAR_MENU_ICON_KINDS) {
      const buf1x = rasterizeToolbarMenuIconToBgra(kind, 16, [63, 63, 70])
      const buf2x = rasterizeToolbarMenuIconToBgra(kind, 32, [63, 63, 70])
      expect(buf1x.length, `${kind} 1x size`).toBe(16 * 16 * 4)
      expect(buf2x.length, `${kind} 2x size`).toBe(32 * 32 * 4)
      expect(countOpaquePixels(buf1x), `${kind} 1x pixels`).toBeGreaterThan(8)
      expect(countOpaquePixels(buf2x), `${kind} 2x pixels`).toBeGreaterThan(32)
      assertValidPremultipliedBgra(buf1x, `${kind} 1x`)
      assertValidPremultipliedBgra(buf2x, `${kind} 2x`)
    }
  })

  it('caches 1x/2x icons per theme and tone on Windows', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const lightDefault = getToolbarMenuIcon('pin', 'light')
    const lightDefaultCached = getToolbarMenuIcon('pin', 'light', { tone: 'default' })
    const lightAccent = getToolbarMenuIcon('pin', 'light', { tone: 'accent' })
    const darkWarning = getToolbarMenuIcon('volume-on', 'dark', { tone: 'warning' })
    const lightSuccess = getToolbarMenuIcon('check-circle', 'light', { tone: 'success' })

    expect(lightDefault).toBeDefined()
    expect(lightDefaultCached).toBe(lightDefault)
    expect(lightAccent).toBeDefined()
    expect(lightAccent).not.toBe(lightDefault)
    expect(darkWarning).toBeDefined()
    expect(lightSuccess).toBeDefined()
    expect(nativeImageMock.composites).toHaveLength(4)
    expect(nativeImageMock.composites.every((c) => !c.template)).toBe(true)
    expect(nativeImageMock.composites[0]!.reps.map((r) => r.scaleFactor)).toEqual([1, 2])
  })

  it('marks vector toolbar menu icons as template images on macOS and shares cache across themes/tones', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const light = getToolbarMenuIcon('pin-off', 'light', { tone: 'default' })
    const darkAccent = getToolbarMenuIcon('pin-off', 'dark', { tone: 'accent' })

    expect(light).toBeDefined()
    expect(darkAccent).toBe(light)
    expect(nativeImageMock.composites).toHaveLength(1)
    expect(nativeImageMock.composites[0]!.template).toBe(true)
  })

  it('builds non-template colored profile dots with fallback color parsing and caching', () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })

    const dot1 = getProfileDotMenuIcon('#f43f5e', 'light')
    const dot2 = getProfileDotMenuIcon('f43f5e', 'dark')
    const fallback1 = getProfileDotMenuIcon('not-a-color', 'light')
    const fallback2 = getProfileDotMenuIcon('#38bdf8', 'light')

    expect(dot1).toBeDefined()
    expect(dot2).toBe(dot1)
    expect(fallback1).toBeDefined()
    expect(fallback2).toBe(fallback1)
    expect(fallback1).not.toBe(dot1)
    expect(nativeImageMock.composites).toHaveLength(2)
    expect(nativeImageMock.composites.every((c) => !c.template)).toBe(true)

    // Verify center pixel of #f43f5e dot has high red channel and valid premultiplied BGRA
    const first1x = nativeImageMock.createdBitmaps[0]!.buf
    assertValidPremultipliedBgra(first1x, 'profile dot #f43f5e 1x')
    const centerOffset = (8 * 16 + 8) * 4
    expect(first1x[centerOffset + 2]).toBeGreaterThan(200) // R
    expect(first1x[centerOffset + 3]).toBe(255) // A

    // Bright #ffffff dot on dark theme with white ring must still satisfy RGB <= A everywhere
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const whiteDot = getProfileDotMenuIcon('#ffffff', 'dark')
    expect(whiteDot).toBeDefined()
    for (const bmp of nativeImageMock.createdBitmaps) {
      assertValidPremultipliedBgra(bmp.buf, `dot ${bmp.width}x${bmp.height}`)
    }
  })

  it('does not permanently cache failed NativeImage builds', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    nativeImageMock.shouldFailBitmap = true
    expect(getToolbarMenuIcon('go-to-url', 'light')).toBeUndefined()
    expect(getProfileDotMenuIcon('#38bdf8', 'light')).toBeUndefined()

    nativeImageMock.shouldFailBitmap = false
    expect(getToolbarMenuIcon('go-to-url', 'light')).toBeDefined()
    expect(getProfileDotMenuIcon('#38bdf8', 'light')).toBeDefined()
  })

  it('attaches icons to every top-level item in companion buildToolbarMenuTemplate without checkbox conflicts', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const makeModel = (overrides: Partial<CompanionMenuModel> = {}): CompanionMenuModel => ({
      entry: {
        zoomFactor: DEFAULT_GAME_ZOOM_FACTOR,
        dockSide: 'none',
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        isMuted: false,
      } as CompanionWindowEntry,
      t: (key, params) => translate('zh', key, params),
      setZoomFactor: vi.fn(),
      setDockSide: vi.fn(),
      toggleMobageBar: vi.fn(),
      toggleGbfSubmenu: vi.fn(),
      toggleMute: vi.fn(),
      language: 'zh',
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      getCurrentUrl: () => 'https://game.granbluefantasy.jp/#mypage',
      quickSites: [],
      canSaveQuickSite: false,
      isCurrentUrlQuickSite: false,
      isMobileEntry: false,
      windowKind: 'game',
      topChromeSubmenu: [{ label: 'sub' }],
      canGoBack: true,
      canGoForward: false,
      alwaysOnTop: false,
      shortcutAlwaysOnTop: 'Alt+T',
      shortcutFocusAddressBar: 'Alt+D',
      onNavigateMain: vi.fn(),
      canOpenExternalLink: () => true,
      onFocusAddressBar: vi.fn(),
      onCopy: vi.fn(),
      onInspect: vi.fn(),
      onClose: vi.fn(),
      onBack: vi.fn(),
      onForward: vi.fn(),
      onReload: vi.fn(),
      onToggleAlwaysOnTop: vi.fn(),
      onToggleQuickSite: vi.fn(),
      onOpenQuickSite: vi.fn(),
      getToolbarMenuIcon: (kind, tone) => getToolbarMenuIcon(kind, 'light', { tone }),
      ...overrides,
    })

    const inactiveMenu = buildToolbarMenuTemplate(makeModel())
    const actionItems = inactiveMenu.filter((item) => item.type !== 'separator')
    expect(actionItems.length).toBeGreaterThanOrEqual(10)
    for (const item of actionItems) {
      expect(item.type, `item "${item.label}" should not use checkbox`).not.toBe('checkbox')
      expect(item.icon, `item "${item.label}" should have an icon`).toBeDefined()
    }
    expect(actionItems.some((item) => item.label === translate('zh', 'menus.companionWindow.mute'))).toBe(true)
    expect(
      actionItems.some(
        (item) => item.label === translate('zh', 'menus.toolbar.alwaysOnTop', { shortcut: 'Alt+T' }),
      ),
    ).toBe(true)

    const activeMenu = buildToolbarMenuTemplate(
      makeModel({
        alwaysOnTop: true,
        entry: {
          zoomFactor: 1.2,
          dockSide: 'right',
          mobageBarVisible: true,
          gbfSubmenuVisible: false,
          isMuted: true,
        } as CompanionWindowEntry,
      }),
    )
    expect(activeMenu.some((item) => item.label === translate('zh', 'menus.companionWindow.unmute'))).toBe(true)
    expect(
      activeMenu.some(
        (item) =>
          item.label === translate('zh', 'menus.toolbar.unpinAlwaysOnTop', { shortcut: 'Alt+T' }),
      ),
    ).toBe(true)
  })

  it('attaches profile color dots and action icons in buildProfileMenuTemplate without radio conflict on top level', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const fakeRuntime = {
      profileId: 'alt',
      windowManager: {
        getLayoutState: () => ({ profileId: 'alt' }),
        setActiveTab: vi.fn(),
      },
    } as unknown as ProfileRuntime

    const fakeCtx = {
      appSettingsManager: { getSettings: () => ({ theme: 'light' }) },
      profileManager: {
        listProfiles: () => [
          { id: 'default', name: '主账号', color: '#38bdf8', isDefault: true, isRunning: true },
          { id: 'alt', name: '小号A', color: '#f43f5e', isDefault: false, isRunning: true },
          { id: 'alt2', name: '小号B', color: '#22c55e', isDefault: false, isRunning: false },
        ],
      },
      coordinator: {
        getPrimaryRuntime: () => ({ profileId: 'default' }),
        getEffectiveDockState: () => ({ profileWindowMode: 'none', placements: {} }),
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
      },
      t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
    } as unknown as IpcContext

    const menu = buildProfileMenuTemplate(fakeCtx, fakeRuntime)
    const nonSeparators = menu.filter((item) => item.type !== 'separator')
    expect(nonSeparators.length).toBeGreaterThanOrEqual(6)
    for (const item of nonSeparators) {
      expect(item.type, `profile item "${item.label}" should not use radio/checkbox`).toBeUndefined()
      expect(item.icon, `profile item "${item.label}" should have an icon`).toBeDefined()
    }

    const openNewWin = menu.find(
      (item) => item.label === translate('zh', 'menus.profileMenu.openInNewWindow'),
    )
    const openNewWinSub = openNewWin?.submenu as Array<{ label?: string; icon?: unknown }>
    expect(openNewWinSub).toHaveLength(1)
    expect(openNewWinSub[0]?.icon).toBeDefined()
  })

  it('attaches status and action icons in buildDownloadsMenuTemplate', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const fakeRuntime = {
      downloadManager: {
        getDownloads: () => [
          {
            id: 'd1',
            filename: 'a.zip',
            state: 'progressing',
            percent: 50,
            receivedBytes: 500,
            totalBytes: 1000,
            speedBytesPerSec: 100,
          },
          {
            id: 'd2',
            filename: 'b.zip',
            state: 'completed',
            percent: 100,
            receivedBytes: 2048,
            totalBytes: 2048,
            speedBytesPerSec: 0,
          },
          {
            id: 'd3',
            filename: 'c.zip',
            state: 'interrupted',
            percent: null,
            receivedBytes: 128,
            totalBytes: 0,
            speedBytesPerSec: 0,
          },
        ],
        cancel: vi.fn(),
        openFile: vi.fn(),
        showInFolder: vi.fn(),
        clearFinished: vi.fn(),
      },
    } as unknown as ProfileRuntime

    const fakeCtx = {
      appSettingsManager: { getSettings: () => ({ theme: 'dark' }) },
      t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
    } as unknown as IpcContext

    const menu = buildDownloadsMenuTemplate(fakeCtx, fakeRuntime)
    const nonSeparators = menu.filter((item) => item.type !== 'separator')
    expect(nonSeparators).toHaveLength(4)
    for (const item of nonSeparators) {
      expect(item.icon, `download item "${item.label}" should have an icon`).toBeDefined()
    }
    const progressingSub = nonSeparators[0]!.submenu as Array<{ icon?: unknown }>
    const completedSub = nonSeparators[1]!.submenu as Array<{ icon?: unknown }>
    expect(progressingSub[0]?.icon).toBeDefined()
    expect(completedSub[0]?.icon).toBeDefined()
    expect(completedSub[1]?.icon).toBeDefined()
  })

  it('attaches action icons in buildQuickSitesMenuItems while keeping uncached sites icon-less', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const getActionIcon = (action: 'save-current' | 'remove-current' | 'fill-presets' | 'manage') =>
      getToolbarMenuIcon(
        action === 'save-current'
          ? 'star'
          : action === 'remove-current'
            ? 'star-off'
            : action === 'fill-presets'
              ? 'sparkles'
              : 'settings',
        'light',
      )

    const populated = buildQuickSitesMenuItems({
      sites: [{ id: 's1', title: 'Wiki', url: 'https://gbf.wiki/' }],
      language: 'zh',
      onOpenSite: vi.fn(),
      onManageQuickSites: vi.fn(),
      getSiteIcon: () => undefined,
      getActionIcon,
      currentPageToggle: { canSave: true, isSaved: false, onToggle: vi.fn() },
    })
    const saveItem = populated.find((item) => item.label === translate('zh', 'menus.quickSites.saveCurrent'))
    const siteItem = populated.find((item) => item.label === 'Wiki')
    const manageItem = populated.find((item) => item.label === translate('zh', 'menus.quickSites.manage'))
    expect(saveItem?.icon).toBeDefined()
    expect('icon' in siteItem!).toBe(false)
    expect(manageItem?.icon).toBeDefined()

    const empty = buildQuickSitesMenuItems({
      sites: [],
      language: 'zh',
      onOpenSite: vi.fn(),
      onApplyPresets: vi.fn(),
      onManageQuickSites: vi.fn(),
      getActionIcon,
    })
    const fillItem = empty.find((item) => item.label === translate('zh', 'menus.quickSites.fillPresets'))
    expect(fillItem?.icon).toBeDefined()
  })

  it('shares default-tone NativeImage cache entries with bookmarkMenuIcons for overlapping glyphs', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })

    const toolbarHome = getToolbarMenuIcon('home', 'light')
    const bookmarkHome = getSemanticBookmarkMenuIcon('#mypage', false, 'light')
    const toolbarSettings = getToolbarMenuIcon('settings', 'dark')
    const bookmarkSettings = getSemanticBookmarkMenuIcon('#setting', false, 'dark')

    expect(toolbarHome).toBeDefined()
    expect(bookmarkHome).toBe(toolbarHome)
    expect(toolbarSettings).toBeDefined()
    expect(bookmarkSettings).toBe(toolbarSettings)
    // Only 2 composite builds total (home light + settings dark), zero duplicate rasterization
    expect(nativeImageMock.composites).toHaveLength(2)

    // Non-default tone on Windows remains distinct from the shared default bookmark icon
    const accentSettings = getToolbarMenuIcon('settings', 'dark', { tone: 'accent' })
    expect(accentSettings).toBeDefined()
    expect(accentSettings).not.toBe(bookmarkSettings)
    expect(nativeImageMock.composites).toHaveLength(3)
  })

  it('resolves non-empty icons for every top-bookmark popup menu action via createToolbarMenuIconHelpers', () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const { topBookmarkActionIcon } = createToolbarMenuIconHelpers('light')
    const actions = [
      'open-in-companion',
      'edit',
      'move-left',
      'move-right',
      'move-start',
      'remove-from-top-bar',
      'add-current',
      'manage',
      'top-chrome',
    ] as const
    for (const action of actions) {
      expect(topBookmarkActionIcon(action), `action "${action}" icon`).toBeDefined()
    }
  })
})
