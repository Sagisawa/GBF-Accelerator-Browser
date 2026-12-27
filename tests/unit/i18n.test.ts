import { describe, expect, it } from 'vitest'
import {
  en,
  getHtmlLangForLanguage,
  ja,
  normalizeAppLanguage,
  resolveCacheDirErrorKey,
  translate,
  zh,
} from '../../src/shared/i18n'

function collectLeafEntries(obj: Record<string, unknown>, prefix = ''): Array<[string, string]> {
  const out: Array<[string, string]> = []
  for (const [key, val] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}.${key}` : key
    if (typeof val === 'string') {
      out.push([fullKey, val])
    } else if (val && typeof val === 'object') {
      out.push(...collectLeafEntries(val as Record<string, unknown>, fullKey))
    }
  }
  return out
}

function extractPlaceholders(text: string): string[] {
  return Array.from(text.matchAll(/\{(\w+)\}/g), (m) => m[1]).sort()
}

describe('i18n dictionaries', () => {
  it('has complete non-empty translations and matching placeholders across zh, ja, and en', () => {
    const zhEntries = collectLeafEntries(zh as unknown as Record<string, unknown>)
    const jaMap = new Map(collectLeafEntries(ja as unknown as Record<string, unknown>))
    const enMap = new Map(collectLeafEntries(en as unknown as Record<string, unknown>))

    expect(zhEntries.length).toBeGreaterThan(50)
    expect(jaMap.size).toBe(zhEntries.length)
    expect(enMap.size).toBe(zhEntries.length)

    for (const [key, zhVal] of zhEntries) {
      const jaVal = jaMap.get(key)
      const enVal = enMap.get(key)
      expect(jaVal, `missing ja key: ${key}`).toBeTruthy()
      expect(enVal, `missing en key: ${key}`).toBeTruthy()

      const expectedVars = extractPlaceholders(zhVal)
      expect(extractPlaceholders(jaVal!), `placeholder mismatch in ja: ${key}`).toEqual(expectedVars)
      expect(extractPlaceholders(enVal!), `placeholder mismatch in en: ${key}`).toEqual(expectedVars)
    }
  })

  it('normalizes language codes, maps HTML lang attributes, and interpolates parameters', () => {
    expect(normalizeAppLanguage('ja')).toBe('ja')
    expect(normalizeAppLanguage('en')).toBe('en')
    expect(normalizeAppLanguage('invalid')).toBe('zh')

    expect(getHtmlLangForLanguage('zh')).toBe('zh-CN')
    expect(getHtmlLangForLanguage('ja')).toBe('ja')
    expect(getHtmlLangForLanguage('en')).toBe('en')

    expect(translate('zh', 'settings.window.gameZoom', { percent: 120 })).toBe('游戏画面缩放 (120%)')
    expect(translate('ja', 'settings.window.gameZoom', { percent: 120 })).toBe('ゲーム画面倍率 (120%)')
    expect(translate('en', 'settings.window.gameZoom', { percent: 120 })).toBe('Game Viewport Zoom (120%)')

    expect(
      translate('zh', 'menus.companionWindow.title', {
        name: translate('zh', 'menus.companionWindow.defaultAccount'),
      }),
    ).toBe('GBF 伴随窗 · 主账号')
    expect(
      translate('ja', 'menus.companionWindow.title', {
        name: translate('ja', 'menus.companionWindow.defaultAccount'),
      }),
    ).toBe('GBF 2窓 · メイン')
    expect(
      translate('en', 'menus.companionWindow.title', {
        name: translate('en', 'menus.companionWindow.defaultAccount'),
      }),
    ).toBe('Companion · Main')

    expect(translate('zh', 'tarou.notifyTitle')).toBe('通知')
    expect(translate('en', 'tarou.notifyTitle')).toBe('Notice')
    expect(translate('ja', 'tarou.notifyTitle')).toBe('通知')
    expect(translate('zh', 'accounts.errProtectedDefault')).toBe('默认主账号受保护，不能删除')
    expect(translate('en', 'menus.tarouPopupMenu.openDevTools')).toBe('Open DevTools')
    expect(translate('ja', 'menus.tarouPopupMenu.dock')).toBe('ウィンドウ吸着')

    expect(
      translate('zh', 'settings.window.immersiveModeLabel', { shortcut: 'Command+Shift+F' }),
    ).toBe('极简沉浸模式 (Command+Shift+F)')
    expect(
      translate('en', 'menus.toolbar.immersiveMode', { shortcut: 'Ctrl+Shift+F' }),
    ).toBe('Immersive Mode (Ctrl+Shift+F)')
    expect(
      translate('ja', 'settings.window.immersiveModeLabel', { shortcut: 'Command+Shift+F' }),
    ).toBe('没入モード (Command+Shift+F)')
  })

  it('maps cache directory validation codes to localized accelerator error keys', () => {
    expect(
      resolveCacheDirErrorKey({
        code: 'CACHE_DIR_NOT_WRITABLE',
        validation_code: 'ERR_DIRECTORY_NOT_WRITABLE',
      }),
    ).toBe('accelerator.cacheDirErrNotWritable')
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_SYSTEM_DIRECTORY' })).toBe(
      'accelerator.cacheDirErrSystemDir',
    )
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_DRIVE_ROOT' })).toBe(
      'accelerator.cacheDirErrRootDir',
    )
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_USER_PROTECTED_DIRECTORY' })).toBe(
      'accelerator.cacheDirErrUserProtected',
    )
    expect(resolveCacheDirErrorKey({ code: 'CACHE_DIR_OPEN_FAILED' })).toBe(
      'accelerator.cacheDirErrOpenFailed',
    )
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_CACHE_DIR_IN_INSTALL_DIR' })).toBe(
      'accelerator.cacheDirErrInInstallDir',
    )
    expect(
      resolveCacheDirErrorKey({ validation_code: 'ERR_CACHE_DIR_IN_PORTABLE_MANAGED_DIR' }),
    ).toBe('accelerator.cacheDirErrInPortableManagedDir')
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_CACHE_DIR_IN_PORTABLE_ROOT' })).toBe(
      'accelerator.cacheDirErrInPortableRoot',
    )
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_DIRECTORY_NOT_READABLE' })).toBe(
      'accelerator.cacheDirErrNotReadable',
    )
    expect(resolveCacheDirErrorKey({ validation_code: 'ERR_NOT_A_DIRECTORY' })).toBe(
      'accelerator.cacheDirErrNotADirectory',
    )
    expect(
      resolveCacheDirErrorKey({
        error: 'invalid cache directory (ERR_DIRECTORY_NOT_WRITABLE): Access is denied',
      }),
    ).toBe('accelerator.cacheDirErrNotWritable')
    expect(resolveCacheDirErrorKey({ error: 'unrelated error' })).toBeNull()
  })

  it('ignores prototype keys like toString and constructor during interpolation', () => {
    const out = translate('en', 'menus.toolbar.alwaysOnTopEnabledToast', {})
    expect(out).toContain('{shortcut}')
    expect(
      translate('en', 'settings.window.gameZoom', {
        percent: 120,
      }),
    ).toContain('120')
    expect(
      translate('en', 'common.unknownError', {} as Record<string, string>),
    ).not.toContain('function')
  })
})
