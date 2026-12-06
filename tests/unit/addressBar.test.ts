import { describe, expect, it } from 'vitest'
import {
  formatCompactAddressDisplay,
  isExternalBrowsingUrl,
  resolveAddressBarInput,
  sanitizeAddressBarSearchEngine,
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
