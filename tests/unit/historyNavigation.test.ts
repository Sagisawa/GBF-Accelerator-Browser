import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import {
  canNavigateHistoryBack,
  canNavigateHistoryForward,
  navigateHistoryBack,
  navigateHistoryForward,
} from '../../src/main/window/historyNavigation'

interface MockHistoryOptions {
  urls: string[]
  activeIndex: number
  destroyed?: boolean
  canGoBack?: boolean
  canGoForward?: boolean
  legacyNoOffsetApi?: boolean
}

function createMockWebContents(opts: MockHistoryOptions) {
  const goBack = vi.fn()
  const goForward = vi.fn()
  const goToOffset = vi.fn()

  const baseHistory = {
    canGoBack: vi.fn(() => opts.canGoBack ?? opts.activeIndex > 0),
    canGoForward: vi.fn(() => opts.canGoForward ?? opts.activeIndex < opts.urls.length - 1),
    goBack,
    goForward,
  }

  const navigationHistory = opts.legacyNoOffsetApi
    ? baseHistory
    : {
        ...baseHistory,
        canGoToOffset: vi.fn((offset: number) => {
          const next = opts.activeIndex + offset
          return next >= 0 && next < opts.urls.length
        }),
        goToOffset,
        getActiveIndex: vi.fn(() => opts.activeIndex),
        getEntryAtIndex: vi.fn((index: number) => {
          const url = opts.urls[index]
          return url !== undefined ? { url, title: '' } : null
        }),
      }

  const wc = {
    isDestroyed: vi.fn(() => Boolean(opts.destroyed)),
    getURL: vi.fn(() => opts.urls[opts.activeIndex] ?? ''),
    navigationHistory,
  } as unknown as WebContents

  return { wc, goBack, goForward, goToOffset }
}

describe('historyNavigation', () => {
  it.each([
    'https://game.granbluefantasy.jp/',
    'https://gbf.game.mbga.jp/',
    'https://steam.granbluefantasy.com/',
  ])(
    'steps back exactly one entry via goToOffset(-1) on %s even when Chromium marks same-doc entries skippable',
    (origin) => {
      const { wc, goBack, goToOffset } = createMockWebContents({
        urls: [
          `${origin}#quest/supporter/980521/1`,
          `${origin}#result_multi/47602916307`,
        ],
        activeIndex: 1,
        // Simulates Chromium History Manipulation Intervention marking all prior same-doc entries skippable
        canGoBack: false,
      })

      expect(canNavigateHistoryBack(wc)).toBe(true)
      expect(navigateHistoryBack(wc)).toBe(true)
      expect(goToOffset).toHaveBeenCalledTimes(1)
      expect(goToOffset).toHaveBeenCalledWith(-1)
      expect(goBack).not.toHaveBeenCalled()
    },
  )

  it('uses goToOffset(-1) instead of goBack() on GBF SPA even if an earlier cross-doc entry makes canGoBack() true', () => {
    const { wc, goBack, goToOffset } = createMockWebContents({
      urls: [
        'https://game.granbluefantasy.jp/#mypage',
        'https://game.granbluefantasy.jp/#quest/supporter/980521/1',
        'https://game.granbluefantasy.jp/#result_multi/47602916307',
      ],
      activeIndex: 2,
      canGoBack: true,
    })

    expect(canNavigateHistoryBack(wc)).toBe(true)
    expect(navigateHistoryBack(wc)).toBe(true)
    expect(goToOffset).toHaveBeenCalledWith(-1)
    expect(goBack).not.toHaveBeenCalled()
  })

  it('falls back to standard canGoBack()/goBack() when leaving GBF host to an external/auth page', () => {
    const { wc, goBack, goToOffset } = createMockWebContents({
      urls: [
        'https://connect.mobage.jp/connect/1.0/services/authorize',
        'https://game.granbluefantasy.jp/#mypage',
      ],
      activeIndex: 1,
      canGoBack: true,
    })

    expect(canNavigateHistoryBack(wc)).toBe(true)
    expect(navigateHistoryBack(wc)).toBe(true)
    expect(goBack).toHaveBeenCalledTimes(1)
    expect(goToOffset).not.toHaveBeenCalled()

    const blockedAuthRedirect = createMockWebContents({
      urls: [
        'https://connect.mobage.jp/redirect-trap',
        'https://game.granbluefantasy.jp/#mypage',
      ],
      activeIndex: 1,
      canGoBack: false,
    })
    expect(canNavigateHistoryBack(blockedAuthRedirect.wc)).toBe(false)
    expect(navigateHistoryBack(blockedAuthRedirect.wc)).toBe(false)
    expect(blockedAuthRedirect.goToOffset).not.toHaveBeenCalled()
    expect(blockedAuthRedirect.goBack).not.toHaveBeenCalled()
  })

  it('falls back to standard canGoBack()/goBack() when current page is not a GBF game host', () => {
    const { wc, goBack, goToOffset } = createMockWebContents({
      urls: [
        'https://connect.mobage.jp/login',
        'https://connect.mobage.jp/consent',
      ],
      activeIndex: 1,
      canGoBack: false,
    })

    expect(canNavigateHistoryBack(wc)).toBe(false)
    expect(navigateHistoryBack(wc)).toBe(false)
    expect(goBack).not.toHaveBeenCalled()
    expect(goToOffset).not.toHaveBeenCalled()
  })

  it('handles forward navigation symmetrically with goToOffset(1) within GBF hosts and goForward() outside', () => {
    const gbf = createMockWebContents({
      urls: [
        'https://game.granbluefantasy.jp/#quest/supporter/980521/1',
        'https://game.granbluefantasy.jp/#result_multi/47602916307',
      ],
      activeIndex: 0,
      canGoForward: false,
    })
    expect(canNavigateHistoryForward(gbf.wc)).toBe(true)
    expect(navigateHistoryForward(gbf.wc)).toBe(true)
    expect(gbf.goToOffset).toHaveBeenCalledWith(1)
    expect(gbf.goForward).not.toHaveBeenCalled()

    const crossHost = createMockWebContents({
      urls: [
        'https://game.granbluefantasy.jp/#mypage',
        'https://connect.mobage.jp/logout',
      ],
      activeIndex: 0,
      canGoForward: true,
    })
    expect(canNavigateHistoryForward(crossHost.wc)).toBe(true)
    expect(navigateHistoryForward(crossHost.wc)).toBe(true)
    expect(crossHost.goForward).toHaveBeenCalledTimes(1)
    expect(crossHost.goToOffset).not.toHaveBeenCalled()
  })

  it('returns false safely for destroyed webContents and degrades cleanly on legacy navigationHistory mocks', () => {
    const destroyed = createMockWebContents({
      urls: [
        'https://game.granbluefantasy.jp/#mypage',
        'https://game.granbluefantasy.jp/#quest/assist',
      ],
      activeIndex: 1,
      destroyed: true,
    })
    expect(canNavigateHistoryBack(destroyed.wc)).toBe(false)
    expect(navigateHistoryBack(destroyed.wc)).toBe(false)
    expect(canNavigateHistoryForward(destroyed.wc)).toBe(false)
    expect(navigateHistoryForward(destroyed.wc)).toBe(false)

    const legacy = createMockWebContents({
      urls: [
        'https://game.granbluefantasy.jp/#mypage',
        'https://game.granbluefantasy.jp/#quest/assist',
      ],
      activeIndex: 1,
      canGoBack: true,
      canGoForward: true,
      legacyNoOffsetApi: true,
    })
    expect(canNavigateHistoryBack(legacy.wc)).toBe(true)
    expect(navigateHistoryBack(legacy.wc)).toBe(true)
    expect(legacy.goBack).toHaveBeenCalledTimes(1)
    expect(canNavigateHistoryForward(legacy.wc)).toBe(true)
    expect(navigateHistoryForward(legacy.wc)).toBe(true)
    expect(legacy.goForward).toHaveBeenCalledTimes(1)
  })
})
