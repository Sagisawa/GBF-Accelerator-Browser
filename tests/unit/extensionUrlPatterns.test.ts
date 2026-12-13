import { describe, expect, it } from 'vitest'
import {
  matchesChromeUrlPattern,
  parseMatchPattern,
  patternCoversPattern,
} from '@main/extensionBridge/urlAndIconUtils'

describe('matchesChromeUrlPattern', () => {
  it('rejects empty and malformed patterns instead of matching everything', () => {
    expect(matchesChromeUrlPattern('https://example.com/', '')).toBe(false)
    expect(matchesChromeUrlPattern('https://example.com/', '   ')).toBe(false)
    expect(matchesChromeUrlPattern('https://example.com/', 'not a pattern')).toBe(false)
  })

  it('treats <all_urls> as http(s) only', () => {
    expect(matchesChromeUrlPattern('https://example.com/a', '<all_urls>')).toBe(true)
    expect(matchesChromeUrlPattern('http://example.com/a', '<all_urls>')).toBe(true)
    expect(matchesChromeUrlPattern('file:///C:/secret.txt', '<all_urls>')).toBe(false)
    expect(matchesChromeUrlPattern('chrome-extension://abcdef/page.html', '<all_urls>')).toBe(false)
    expect(matchesChromeUrlPattern('not a url', '<all_urls>')).toBe(false)
  })

  it('never lets a host pattern cross into a sibling or lookalike host', () => {
    const pattern = 'https://*.example.com/*'
    expect(matchesChromeUrlPattern('https://example.com/', pattern)).toBe(true)
    expect(matchesChromeUrlPattern('https://a.example.com/x', pattern)).toBe(true)
    expect(matchesChromeUrlPattern('https://a.b.example.com/x', pattern)).toBe(true)
    expect(matchesChromeUrlPattern('https://example.com.attacker.test/', pattern)).toBe(false)
    expect(matchesChromeUrlPattern('https://notexample.com/', pattern)).toBe(false)
    expect(matchesChromeUrlPattern('https://example.com.evil.test:8443/', pattern)).toBe(false)
  })

  it('enforces the scheme instead of letting a wildcard match any protocol', () => {
    expect(matchesChromeUrlPattern('https://example.com/', '*://example.com/*')).toBe(true)
    expect(matchesChromeUrlPattern('http://example.com/', '*://example.com/*')).toBe(true)
    expect(matchesChromeUrlPattern('wss://example.com/socket', '*://example.com/*')).toBe(false)
    expect(matchesChromeUrlPattern('file:///C:/example.com/x', '*://example.com/*')).toBe(false)
    expect(matchesChromeUrlPattern('http://example.com/', 'https://example.com/*')).toBe(false)
    expect(matchesChromeUrlPattern('https://example.com/', 'http://example.com/*')).toBe(false)
  })

  it('matches exact hosts, escaped path metacharacters and the query string', () => {
    expect(matchesChromeUrlPattern('https://example.com/', 'https://example.com/*')).toBe(true)
    expect(matchesChromeUrlPattern('https://sub.example.com/', 'https://example.com/*')).toBe(false)
    expect(
      matchesChromeUrlPattern('https://example.com/a.b/c', 'https://example.com/a.b/*'),
    ).toBe(true)
    expect(
      matchesChromeUrlPattern('https://example.com/axb/c', 'https://example.com/a.b/*'),
    ).toBe(false)
    expect(
      matchesChromeUrlPattern('https://example.com/path?q=1', 'https://example.com/path*'),
    ).toBe(true)
    // Fragments are not part of the match target.
    expect(
      matchesChromeUrlPattern('https://example.com/path#hash', 'https://example.com/path'),
    ).toBe(true)
  })

  it('keeps the GBF host patterns working through the generic matcher', () => {
    expect(
      matchesChromeUrlPattern(
        'https://game.granbluefantasy.jp/#mypage',
        '*://*.granbluefantasy.jp/*',
      ),
    ).toBe(true)
    expect(
      matchesChromeUrlPattern('https://gbf.game.mbga.jp/', '*://gbf.game.mbga.jp/*'),
    ).toBe(true)
    expect(
      matchesChromeUrlPattern('https://granbluefantasy.jp.evil.test/', '*://*.granbluefantasy.jp/*'),
    ).toBe(false)
  })
})

describe('patternCoversPattern', () => {
  it('never lets a wildcard scheme cover file: or other non-web schemes', () => {
    expect(patternCoversPattern('*://*/*', 'file:///*')).toBe(false)
    expect(patternCoversPattern('*://*/*', 'https://example.com/*')).toBe(true)
    expect(patternCoversPattern('*://*/*', 'http://example.com/*')).toBe(true)
    expect(patternCoversPattern('*://*/*', 'chrome-extension://abcdef/*')).toBe(false)
    expect(patternCoversPattern('https://*/*', 'file:///*')).toBe(false)
  })

  it('keeps host and path containment direction intact', () => {
    expect(patternCoversPattern('https://*.example.com/*', 'https://a.example.com/x*')).toBe(true)
    expect(patternCoversPattern('https://a.example.com/*', 'https://*.example.com/*')).toBe(false)
    expect(patternCoversPattern('https://example.com/a*', 'https://example.com/abc')).toBe(true)
    expect(patternCoversPattern('https://example.com/abc', 'https://example.com/a*')).toBe(false)
  })

  it('parses the scheme and host case-insensitively', () => {
    expect(parseMatchPattern('HTTPS://Example.COM/Path')).toEqual({
      scheme: 'https',
      host: 'example.com',
      path: '/Path',
    })
    expect(parseMatchPattern('not-a-pattern')).toBeNull()
  })
})
