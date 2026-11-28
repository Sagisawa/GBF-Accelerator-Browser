import { describe, expect, it } from 'vitest'
import {
  DEFAULT_BOOKMARK_CONFIG,
  DEFAULT_BOOKMARK_LIST,
  describeKeyboardKey,
  getBookmarkFontColor,
  getBookmarkItemOuterWidth,
  getDefaultBookmarkList,
  localizeDefaultBookmarks,
  resolveBookmarkNavigationUrl,
  sanitizeBookmarkConfig,
  sanitizeBookmarkState,
  sanitizeBookmarkUrl,
} from '../../src/shared/bookmarks'

describe('bookmarks', () => {
  it('provides 15 default preset bookmarks and tuned default config', () => {
    expect(DEFAULT_BOOKMARK_LIST).toHaveLength(15)
    expect(DEFAULT_BOOKMARK_LIST[0]).toMatchObject({
      url: '#mypage',
      name: '首页',
      index: 3,
      parent: 0,
    })
    expect(DEFAULT_BOOKMARK_LIST[1]).toMatchObject({
      url: '#coopraid/offer/null/0/1',
      name: '共斗',
      index: 4,
    })
    expect(DEFAULT_BOOKMARK_LIST[3]).toMatchObject({
      url: '#quest/assist',
      name: '副本列表',
      index: 7,
      keymap: 'Z',
    })
    expect(DEFAULT_BOOKMARK_LIST[14]).toMatchObject({
      url: '#result/quest/',
      name: '跳过剧情',
      index: 20,
    })
    expect(DEFAULT_BOOKMARK_CONFIG).toEqual({
      enabled: true,
      position: 'left',
      hideDelay: -1,
      animation: true,
      margin: 13,
      size: 3,
      align: 'left',
      mixed: 'no',
      opacity: 1,
      keymapEnabled: true,
      hoverBindEnabled: true,
    })
  })

  it('localizes default presets across zh/ja/en while preserving custom names', () => {
    const jaList = getDefaultBookmarkList('ja')
    const enList = getDefaultBookmarkList('en')
    expect(jaList).toHaveLength(15)
    expect(enList).toHaveLength(15)
    expect(jaList[0].name).toBe('ホーム')
    expect(jaList[3]).toMatchObject({ url: '#quest/assist', name: '救援', keymap: 'Z' })
    expect(jaList[6].name).toBe('木人')
    expect(jaList[7].name).toBe('転世')
    expect(jaList[12]).toMatchObject({ url: 'reload', name: 'リロード' })
    expect(enList[0].name).toBe('Home')
    expect(enList[2].name).toBe('Pending')
    expect(enList[3]).toMatchObject({ url: '#quest/assist', name: 'Raids', keymap: 'Z' })

    const mixed = [
      { ...DEFAULT_BOOKMARK_LIST[0] },
      { ...DEFAULT_BOOKMARK_LIST[1], name: '我的共斗' },
      { url: '#setting/battle', name: '通知設定', index: 9, parent: 0, background: '#efb983', keymap: '' },
      { url: '#shop', name: 'Shop', index: 99, parent: 0, background: '#297fc8', keymap: '' },
    ]
    const toEn = localizeDefaultBookmarks(mixed, 'en')
    expect(toEn.changed).toBe(true)
    expect(toEn.list.map((b) => b.name)).toEqual(['Home', '我的共斗', 'Settings', 'Shop'])

    const toJa = localizeDefaultBookmarks(toEn.list, 'ja')
    expect(toJa.changed).toBe(true)
    expect(toJa.list.map((b) => b.name)).toEqual(['ホーム', '我的共斗', '通知設定', 'Shop'])

    const noOp = localizeDefaultBookmarks(toJa.list, 'ja')
    expect(noOp.changed).toBe(false)
  })

  it('formats single keys and modifier combinations consistently', () => {
    expect(describeKeyboardKey({ key: 'a', code: 'KeyA' })).toBe('A')
    expect(describeKeyboardKey({ key: '1', code: 'Digit1' })).toBe('1')
    expect(describeKeyboardKey({ key: 'F5', code: 'F5' })).toBe('F5')
    expect(describeKeyboardKey({ key: 'ArrowUp', code: 'ArrowUp' })).toBe('↑')
    expect(describeKeyboardKey({ key: ' ', code: 'Space' })).toBe('Space')
    expect(describeKeyboardKey({ key: 'Escape', code: 'Escape' })).toBe('Esc')
    expect(describeKeyboardKey({ key: '1', code: 'Numpad1' })).toBe('Num1')
    expect(describeKeyboardKey({ key: '+', code: 'NumpadAdd' })).toBe('Num+')
    expect(
      describeKeyboardKey({
        key: 'r',
        code: 'KeyR',
        ctrlKey: true,
        shiftKey: true,
      }),
    ).toBe('Ctrl+Shift+R')
    expect(describeKeyboardKey({ key: 'Control', code: 'ControlLeft', ctrlKey: true })).toBe('')
  })

  it('filters leftClickKey and mouse button keymaps on Tampermonkey JSON import', () => {
    const warnings: string[] = []
    const state = sanitizeBookmarkState(
      {
        data: [
          {
            name: '主页',
            url: '#mypage',
            background: '#297fc8',
            index: 3,
            parent: 0,
            keymap: '鼠标侧键1',
          },
          {
            name: '共斗',
            url: '#coopraid',
            background: '#ffeb3b',
            index: 1,
            parent: 0,
            keymap: 'Alt+C',
          },
          {
            name: '恶意链接',
            url: 'javascript:alert(1)',
            index: 2,
          },
        ],
        config: {
          position: 'right',
          hideDelay: -1,
          animation: false,
          margin: 12,
          size: 1,
          align: 'center',
          mixed: 'no',
          keymapEnabled: true,
          hoverBindEnabled: true,
          leftClickKey: 'Space',
        },
      },
      { warnings },
    )

    expect(state.list).toHaveLength(2)
    expect(state.list[0].name).toBe('共斗')
    expect(state.list[0].keymap).toBe('Alt+C')
    expect(state.list[1].name).toBe('主页')
    expect(state.list[1].keymap).toBe('')
    expect(state.config).toEqual({
      enabled: true,
      position: 'right',
      hideDelay: -1,
      animation: false,
      margin: 12,
      size: 1,
      align: 'center',
      mixed: 'no',
      opacity: 1,
      keymapEnabled: true,
      hoverBindEnabled: true,
    })
    expect(warnings).toHaveLength(2)
    expect(warnings.some((w) => w.includes('leftClickKey'))).toBe(true)
    expect(warnings.some((w) => w.includes('鼠标侧键1'))).toBe(true)
  })

  it('clamps config numeric bounds, opacity, and outer widths while rejecting unsafe URLs', () => {
    const cfg = sanitizeBookmarkConfig({
      hideDelay: -99,
      margin: 999,
      size: 99,
      position: 'top',
      align: 'justify',
      mixed: 'maybe',
      opacity: 0.05,
    })

    expect(cfg).toEqual({
      ...DEFAULT_BOOKMARK_CONFIG,
      hideDelay: -2,
      margin: 100,
      size: DEFAULT_BOOKMARK_CONFIG.size,
      opacity: 0.3,
    })
    expect(getBookmarkItemOuterWidth(1)).toBe(74)
    expect(getBookmarkItemOuterWidth(2)).toBe(62)
    expect(getBookmarkItemOuterWidth(3)).toBe(56)

    expect(sanitizeBookmarkUrl('#quest/assist')).toBe('#quest/assist')
    expect(sanitizeBookmarkUrl('back&forward')).toBe('back&forward')
    expect(sanitizeBookmarkUrl('https://game.granbluefantasy.jp/#mypage')).toBe(
      'https://game.granbluefantasy.jp/#mypage',
    )
    expect(sanitizeBookmarkUrl('javascript:void(0)')).toBeNull()
    expect(sanitizeBookmarkUrl('file:///C:/test')).toBeNull()
  })

  it('resolves #hash against active GBF or Mobage origin and supports special actions', () => {
    expect(
      resolveBookmarkNavigationUrl('#quest/assist', 'https://game.granbluefantasy.jp/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://game.granbluefantasy.jp/#quest/assist' })

    expect(
      resolveBookmarkNavigationUrl('#coopraid', 'https://gbf.game.mbga.jp/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://gbf.game.mbga.jp/#coopraid' })

    expect(
      resolveBookmarkNavigationUrl('#coopraid', 'https://steam.granbluefantasy.com/#mypage'),
    ).toEqual({ kind: 'url', url: 'https://steam.granbluefantasy.com/#coopraid' })

    expect(
      resolveBookmarkNavigationUrl('#mypage', 'https://connect.mobage.jp/login', 'steam'),
    ).toEqual({ kind: 'url', url: 'https://steam.granbluefantasy.com/#mypage' })

    expect(
      resolveBookmarkNavigationUrl('#mypage', 'https://connect.mobage.jp/login'),
    ).toEqual({ kind: 'url', url: 'https://game.granbluefantasy.jp/#mypage' })

    expect(resolveBookmarkNavigationUrl('back&forward', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'back&forward',
    })
    expect(resolveBookmarkNavigationUrl('reload', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'reload',
    })
    expect(resolveBookmarkNavigationUrl('none', 'https://game.granbluefantasy.jp/')).toEqual({
      kind: 'action',
      action: 'none',
    })
  })

  it('picks readable black or white foreground color based on luminance', () => {
    expect(getBookmarkFontColor('#ffffff')).toBe('#000')
    expect(getBookmarkFontColor('#ffeb3b')).toBe('#000')
    expect(getBookmarkFontColor('#400040')).toBe('#fff')
    expect(getBookmarkFontColor('#297fc8')).toBe('#fff')
  })
})
