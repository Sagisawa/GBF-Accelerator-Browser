import { describe, expect, it } from 'vitest'
import {
  buildDefaultQuickSiteTitle,
  findQuickSiteByUrl,
  formatCompactAddressDisplay,
  GBF_QUICK_SITE_PRESETS,
  isExternalBrowsingUrl,
  MAX_ADDRESS_BAR_QUICK_SITES,
  mergeQuickSitePresets,
  normalizeQuickSiteUrl,
  resolveAddressBarInput,
  sanitizeAddressBarQuickSites,
  sanitizeAddressBarSearchEngine,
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
  })

  it('routes non-URL keywords to the configured search engine or rejects when none', () => {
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
