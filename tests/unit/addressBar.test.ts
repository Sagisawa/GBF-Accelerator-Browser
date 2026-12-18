import { describe, expect, it } from 'vitest'
import {
  buildDefaultQuickSiteTitle,
  extractExternalHostLabel,
  findQuickSiteByUrl,
  formatCompactAddressDisplay,
  GBF_QUICK_SITE_PRESETS,
  isExternalBrowsingUrl,
  MAX_ADDRESS_BAR_QUICK_SITES,
  MAX_EXTERNAL_WINDOW_TITLE_LEN,
  mergeQuickSitePresets,
  normalizeQuickSiteUrl,
  resolveAddressBarInput,
  resolveExternalPageDisplayTitle,
  sanitizeAddressBarQuickSites,
  sanitizeAddressBarSearchEngine,
  sanitizeExternalPageTitle,
  sanitizeRestoredExternalPageTitle,
  toggleQuickSiteInList,
} from '@shared/addressBar'

describe('sanitizeAddressBarSearchEngine', () => {
  it('accepts google, bing, none and falls back to google', () => {
    expect(sanitizeAddressBarSearchEngine('google')).toBe('google')
    expect(sanitizeAddressBarSearchEngine('bing')).toBe('bing')
    expect(sanitizeAddressBarSearchEngine('none')).toBe('none')
    expect(sanitizeAddressBarSearchEngine('duckduckgo')).toBe('google')
    expect(sanitizeAddressBarSearchEngine(null)).toBe('google')
  })
})

describe('resolveAddressBarInput', () => {
  it('rejects empty and whitespace-only inputs', () => {
    expect(resolveAddressBarInput('')).toEqual({ ok: false, reason: 'empty' })
    expect(resolveAddressBarInput('   ')).toEqual({ ok: false, reason: 'empty' })
  })

  it('resolves #hash against the current GBF origin or game entry fallback', () => {
    expect(
      resolveAddressBarInput('#mypage', {
        currentUrl: 'https://gbf.game.mbga.jp/#quest/assist',
        gameEntry: 'web',
      }),
    ).toEqual({
      ok: true,
      url: 'https://gbf.game.mbga.jp/#mypage',
      kind: 'hash',
    })

    expect(
      resolveAddressBarInput('#quest/assist', {
        currentUrl: 'https://gbf.wiki/Main_Page',
        gameEntry: 'steam',
      }),
    ).toEqual({
      ok: true,
      url: 'https://steam.granbluefantasy.com/#quest/assist',
      kind: 'hash',
    })

    expect(resolveAddressBarInput('#')).toEqual({ ok: false, reason: 'invalid-url' })
    expect(resolveAddressBarInput('#bad hash')).toEqual({ ok: false, reason: 'invalid-url' })
  })

  it('accepts explicit http and https URLs', () => {
    expect(resolveAddressBarInput('https://gbf.wiki/Main_Page')).toEqual({
      ok: true,
      url: 'https://gbf.wiki/Main_Page',
      kind: 'url',
    })
    expect(resolveAddressBarInput('HTTP://localhost:3000/test')).toEqual({
      ok: true,
      url: 'http://localhost:3000/test',
      kind: 'url',
    })
  })

  it('blocks unsafe or non-http protocols without passing them to search', () => {
    for (const raw of [
      'javascript:alert(1)',
      'JAVASCRIPT:void(0)',
      'file:///C:/Windows/System32',
      'data:text/html,<script>alert(1)</script>',
      'chrome://settings',
      'about:blank',
      'ftp://example.com/file',
      'mailto:test@example.com',
      'custom://foo',
    ]) {
      expect(resolveAddressBarInput(raw, { searchEngine: 'google' })).toEqual({
        ok: false,
        reason: 'blocked-protocol',
      })
    }
  })

  it('auto-prepends https:// for domains and http:// for localhost / IPv4 / IPv6', () => {
    expect(resolveAddressBarInput('gbf.wiki')).toEqual({
      ok: true,
      url: 'https://gbf.wiki/',
      kind: 'url',
    })
    expect(resolveAddressBarInput('gbf.wiki/Main_Page?q=1#sec')).toEqual({
      ok: true,
      url: 'https://gbf.wiki/Main_Page?q=1#sec',
      kind: 'url',
    })
    expect(resolveAddressBarInput('example.com:8443/path')).toEqual({
      ok: true,
      url: 'https://example.com:8443/path',
      kind: 'url',
    })
    expect(resolveAddressBarInput('localhost:5173/app')).toEqual({
      ok: true,
      url: 'http://localhost:5173/app',
      kind: 'url',
    })
    expect(resolveAddressBarInput('127.0.0.1:8125/api')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8125/api',
      kind: 'url',
    })
    expect(resolveAddressBarInput('[::1]:8080/status')).toEqual({
      ok: true,
      url: 'http://[::1]:8080/status',
      kind: 'url',
    })
    expect(resolveAddressBarInput('[::1]')).toEqual({
      ok: true,
      url: 'http://[::1]/',
      kind: 'url',
    })
  })

  it('routes non-URL keywords to the configured search engine or rejects when none', () => {
    expect(resolveAddressBarInput('[gbf]', { searchEngine: 'google' })).toEqual({
      ok: true,
      url: 'https://www.google.com/search?q=%5Bgbf%5D',
      kind: 'search',
    })
    expect(resolveAddressBarInput('[天星器]', { searchEngine: 'bing' })).toEqual({
      ok: true,
      url: 'https://www.bing.com/search?q=%5B%E5%A4%A9%E6%98%9F%E5%99%A8%5D',
      kind: 'search',
    })
    expect(resolveAddressBarInput('[gbf]', { searchEngine: 'none' })).toEqual({
      ok: false,
      reason: 'invalid-url',
    })
    expect(resolveAddressBarInput('gbf dark opus', { searchEngine: 'google' })).toEqual({
      ok: true,
      url: 'https://www.google.com/search?q=gbf%20dark%20opus',
      kind: 'search',
    })
    expect(resolveAddressBarInput('古戦場 ボーダー', { searchEngine: 'bing' })).toEqual({
      ok: true,
      url: 'https://www.bing.com/search?q=%E5%8F%A4%E6%88%A6%E5%A0%B4%20%E3%83%9C%E3%83%BC%E3%83%80%E3%83%BC',
      kind: 'search',
    })
    expect(resolveAddressBarInput('gbf dark opus', { searchEngine: 'none' })).toEqual({
      ok: false,
      reason: 'invalid-url',
    })
    expect(resolveAddressBarInput('site:gbf.wiki dark opus', { searchEngine: 'google' })).toEqual({
      ok: true,
      url: 'https://www.google.com/search?q=site%3Agbf.wiki%20dark%20opus',
      kind: 'search',
    })
    expect(resolveAddressBarInput('intitle:古戦場', { searchEngine: 'bing' })).toEqual({
      ok: true,
      url: 'https://www.bing.com/search?q=intitle%3A%E5%8F%A4%E6%88%A6%E5%A0%B4',
      kind: 'search',
    })
    expect(resolveAddressBarInput('site:gbf.wiki', { searchEngine: 'none' })).toEqual({
      ok: false,
      reason: 'invalid-url',
    })
  })

  it('rejects control characters', () => {
    expect(resolveAddressBarInput('https://gbf.wiki/\nMain_Page')).toEqual({
      ok: false,
      reason: 'invalid-url',
    })
  })
})

describe('formatCompactAddressDisplay', () => {
  it('strips https:// and root trailing slash while keeping http:// and paths/hashes', () => {
    expect(formatCompactAddressDisplay('https://gbf.wiki/')).toBe('gbf.wiki')
    expect(formatCompactAddressDisplay('https://game.granbluefantasy.jp/#mypage')).toBe(
      'game.granbluefantasy.jp/#mypage',
    )
    expect(formatCompactAddressDisplay('http://localhost:5173/')).toBe('http://localhost:5173')
    expect(formatCompactAddressDisplay('http://127.0.0.1:8080/test?a=1')).toBe(
      'http://127.0.0.1:8080/test?a=1',
    )
    expect(formatCompactAddressDisplay('')).toBe('')
  })
})

describe('isExternalBrowsingUrl', () => {
  it('returns true for external http/https URLs and false for GBF, auth, and non-web schemes', () => {
    expect(isExternalBrowsingUrl('https://bbs.nga.cn/thread.php')).toBe(true)
    expect(isExternalBrowsingUrl('https://gbf.wiki/Main_Page')).toBe(true)
    expect(isExternalBrowsingUrl('http://localhost:3000/test')).toBe(true)
    expect(isExternalBrowsingUrl('https://www.google.com/search?q=gbf')).toBe(true)

    expect(isExternalBrowsingUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(isExternalBrowsingUrl('https://gbf.game.mbga.jp/')).toBe(false)
    expect(isExternalBrowsingUrl('https://steam.granbluefantasy.com/')).toBe(false)
    expect(isExternalBrowsingUrl('https://connect.mobage.jp/login')).toBe(false)
    expect(isExternalBrowsingUrl('https://sp.mbga.jp/')).toBe(false)
    expect(isExternalBrowsingUrl('https://id.gree.net/login')).toBe(false)
    expect(isExternalBrowsingUrl('https://accounts.dmm.com/')).toBe(false)
    expect(isExternalBrowsingUrl('https://login.yahoo.co.jp/')).toBe(false)

    expect(isExternalBrowsingUrl('javascript:alert(1)')).toBe(false)
    expect(isExternalBrowsingUrl('about:blank')).toBe(false)
    expect(isExternalBrowsingUrl('not a url')).toBe(false)
  })
})

describe('quick site helpers', () => {
  it('normalizes valid http/https URLs and rejects hash or blocked schemes', () => {
    expect(normalizeQuickSiteUrl('gbf.wiki')).toBe('https://gbf.wiki/')
    expect(normalizeQuickSiteUrl(' https://bbs.nga.cn/thread.php?fid=560 ')).toBe(
      'https://bbs.nga.cn/thread.php?fid=560',
    )
    expect(normalizeQuickSiteUrl('#mypage')).toBeNull()
    expect(normalizeQuickSiteUrl('javascript:alert(1)')).toBeNull()
    expect(normalizeQuickSiteUrl('file:///etc/passwd')).toBeNull()
    expect(normalizeQuickSiteUrl('')).toBeNull()
  })

  it('builds default titles from custom text or stripped hostname', () => {
    expect(buildDefaultQuickSiteTitle('https://www.gbf.wiki/', '  GBF\n Wiki  ')).toBe('GBF Wiki')
    expect(buildDefaultQuickSiteTitle('https://www.gbf.wiki/', '')).toBe('gbf.wiki')
  })

  it('sanitizes, deduplicates, and caps quick sites list', () => {
    const raw = [
      { id: 'a', title: 'Wiki', url: 'gbf.wiki' },
      { id: 'a-dup', title: 'Duplicate Wiki', url: 'https://gbf.wiki/' },
      { id: '', title: '', url: 'https://bbs.nga.cn/thread.php?fid=560' },
      { id: 'bad1', title: 'Hash', url: '#mypage' },
      { id: 'bad2', title: 'JS', url: 'javascript:alert(1)' },
    ]
    expect(sanitizeAddressBarQuickSites(raw)).toEqual([
      { id: 'a', title: 'Wiki', url: 'https://gbf.wiki/' },
      { id: 'site-1', title: 'bbs.nga.cn', url: 'https://bbs.nga.cn/thread.php?fid=560' },
    ])

    const oversized = Array.from({ length: MAX_ADDRESS_BAR_QUICK_SITES + 5 }, (_, idx) => ({
      id: `item-${idx}`,
      title: `Site ${idx}`,
      url: `https://site${idx}.example.com/`,
    }))
    expect(sanitizeAddressBarQuickSites(oversized)).toHaveLength(MAX_ADDRESS_BAR_QUICK_SITES)
  })

  it('toggles quick sites by normalized URL and merges presets idempotently', () => {
    const firstAdd = toggleQuickSiteInList([], { url: 'gbf.wiki', title: 'GBF Wiki' })
    expect(firstAdd.added).toBe(true)
    expect(firstAdd.sites).toEqual([{ id: 'site-1', title: 'GBF Wiki', url: 'https://gbf.wiki/' }])
    expect(findQuickSiteByUrl(firstAdd.sites, 'https://gbf.wiki')).toEqual(firstAdd.sites[0])

    const merged = mergeQuickSitePresets(firstAdd.sites)
    expect(merged).toHaveLength(GBF_QUICK_SITE_PRESETS.length)
    expect(merged.filter((s) => s.url === 'https://gbf.wiki/')).toHaveLength(1)
    expect(merged.map((s) => ({ title: s.title, url: s.url }))).toEqual([
      { title: 'GBF Wiki', url: 'https://gbf.wiki/' },
      { title: 'Huiji Wiki', url: 'https://gbf.huijiwiki.com/' },
      { title: 'GameWith GBF', url: 'https://xn--bck3aza1a2if6kra4ee0hf.gamewith.jp/' },
      { title: 'Kamigame GBF', url: 'https://kamigame.jp/%E3%82%B0%E3%83%A9%E3%83%96%E3%83%AB/' },
      { title: 'NGA GBF', url: 'https://bbs.nga.cn/thread.php?fid=560' },
    ])

    const removed = toggleQuickSiteInList(merged, { url: 'https://gbf.wiki' })
    expect(removed.added).toBe(false)
    expect(removed.sites).toHaveLength(GBF_QUICK_SITE_PRESETS.length - 1)
    expect(findQuickSiteByUrl(removed.sites, 'https://gbf.wiki/')).toBeNull()
  })
})

describe('external page title helpers', () => {
  it('collapses control characters and whitespace into single spaces', () => {
    expect(sanitizeExternalPageTitle('  碧蓝幻想\u0000中文\u001f维基  \n')).toBe('碧蓝幻想 中文 维基')
    expect(sanitizeExternalPageTitle('a\t\tb\n\nc')).toBe('a b c')
    expect(sanitizeExternalPageTitle(undefined)).toBe('')
    expect(sanitizeExternalPageTitle('   ')).toBe('')
  })

  it('truncates to the window-title limit and trims the cut edge', () => {
    const long = 'x'.repeat(MAX_EXTERNAL_WINDOW_TITLE_LEN + 40)
    expect(sanitizeExternalPageTitle(long)).toHaveLength(MAX_EXTERNAL_WINDOW_TITLE_LEN)
    // A cut that lands on a space must not leave a trailing blank in the OS title.
    expect(sanitizeExternalPageTitle(`${'a'.repeat(119)} b`)).toBe('a'.repeat(119))
    expect(sanitizeExternalPageTitle('short', 3)).toBe('sho')
    // Surrogate-pair emoji on the cut boundary must never be split into a lone surrogate.
    const withEmoji = sanitizeExternalPageTitle(`${'a'.repeat(119)}🔥extra`, 120)
    expect(Array.from(withEmoji)).toHaveLength(120)
    expect(withEmoji.endsWith('🔥')).toBe(true)
  })

  it('recovers real titles from history entries while filtering URL-shaped placeholders', () => {
    expect(
      sanitizeRestoredExternalPageTitle(
        '碧蓝幻想中文维基 - 灰机wiki',
        'https://gbf.huijiwiki.com/wiki/%E9%A6%96%E9%A1%B5',
      ),
    ).toBe('碧蓝幻想中文维基 - 灰机wiki')

    // URL-like auto-titles (encoded, decoded, compact, bare host) are dropped so the host fallback applies.
    expect(
      sanitizeRestoredExternalPageTitle(
        'https://gbf.huijiwiki.com/wiki/%E9%A6%96%E9%A1%B5',
        'https://gbf.huijiwiki.com/wiki/%E9%A6%96%E9%A1%B5',
      ),
    ).toBe('')
    expect(
      sanitizeRestoredExternalPageTitle(
        'gbf.huijiwiki.com/wiki/首页',
        'https://gbf.huijiwiki.com/wiki/%E9%A6%96%E9%A1%B5',
      ),
    ).toBe('')
    expect(
      sanitizeRestoredExternalPageTitle('www.gbf.wiki/Main_Page', 'https://www.gbf.wiki/Main_Page'),
    ).toBe('')
    expect(sanitizeRestoredExternalPageTitle('gbf.wiki', 'https://www.gbf.wiki/')).toBe('')
    const longUrl = `https://gbf.wiki/${'segment/'.repeat(25)}`
    expect(sanitizeRestoredExternalPageTitle(longUrl, longUrl)).toBe('')
    expect(
      sanitizeRestoredExternalPageTitle(
        'Granblue Fantasy',
        'https://game.granbluefantasy.jp/#mypage',
      ),
    ).toBe('')
  })

  it('extracts a www-less host label for http(s) URLs only', () => {
    expect(extractExternalHostLabel('https://www.gbf.wiki/Main_Page')).toBe('gbf.wiki')
    expect(extractExternalHostLabel('https://bbs.nga.cn/thread.php?fid=560')).toBe('bbs.nga.cn')
    expect(extractExternalHostLabel('not a url')).toBe('')
    expect(extractExternalHostLabel('javascript:alert(1)')).toBe('')
    expect(extractExternalHostLabel('file:///etc/passwd')).toBe('')
  })

  it('prefers the page title, then the host label, then the branded fallback', () => {
    expect(
      resolveExternalPageDisplayTitle({
        currentUrl: 'https://gbf.huijiwiki.com/wiki/首页',
        pageTitle: ' 碧蓝幻想中文维基 - 灰机wiki ',
        fallbackTitle: '伴随窗 · 主账号',
      }),
    ).toBe('碧蓝幻想中文维基 - 灰机wiki')

    // Loading state: no title yet, so the host stands in for it.
    expect(
      resolveExternalPageDisplayTitle({
        currentUrl: 'https://gbf.wiki/Main_Page',
        pageTitle: '',
        fallbackTitle: '伴随窗 · 主账号',
      }),
    ).toBe('gbf.wiki')

    // GBF-family and auth domains always keep the branded title.
    for (const url of [
      'https://game.granbluefantasy.jp/#quest/assist',
      'https://gbf.game.mbga.jp/',
      'https://www.dmm.com/',
      'https://login.yahoo.co.jp/',
    ]) {
      expect(
        resolveExternalPageDisplayTitle({
          currentUrl: url,
          pageTitle: 'Granblue Fantasy',
          fallbackTitle: '伴随窗 · 主账号',
        }),
      ).toBe('伴随窗 · 主账号')
    }
  })
})
