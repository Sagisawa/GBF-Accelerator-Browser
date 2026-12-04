import { describe, expect, it, vi } from 'vitest'
import {
  isMobileScrollbarTargetUrl,
  MOBILE_SCROLLBAR_HIDE_CSS,
  MobileScrollbarCssController,
} from '@main/mobileScrollbarCss'
import type { CssInjectableWebContents } from '@main/raidNoAnimCss'

function createMockWebContents(initialUrl: string): CssInjectableWebContents & {
  setUrl: (next: string) => void
  setDestroyed: (destroyed: boolean) => void
  insertCSSMock: ReturnType<typeof vi.fn>
  removeInsertedCSSMock: ReturnType<typeof vi.fn>
} {
  let currentUrl = initialUrl
  let destroyed = false
  let counter = 0
  const insertCSSMock = vi.fn(async () => `css-key-${++counter}`)
  const removeInsertedCSSMock = vi.fn(async () => {})
  return {
    isDestroyed: () => destroyed,
    getURL: () => currentUrl,
    insertCSS: insertCSSMock,
    removeInsertedCSS: removeInsertedCSSMock,
    setUrl(next: string) {
      currentUrl = next
    },
    setDestroyed(value: boolean) {
      destroyed = value
    },
    insertCSSMock,
    removeInsertedCSSMock,
  }
}

describe('MobileScrollbarCssController', () => {
  it('only targets GBF game hosts and excludes GREE/Mobage auth origins', () => {
    expect(isMobileScrollbarTargetUrl('https://game.granbluefantasy.jp/#mypage')).toBe(true)
    expect(isMobileScrollbarTargetUrl('https://gbf.game.mbga.jp/')).toBe(true)
    expect(isMobileScrollbarTargetUrl('https://steam.granbluefantasy.com/')).toBe(true)

    expect(isMobileScrollbarTargetUrl('https://link.gree.net/authorize')).toBe(false)
    expect(isMobileScrollbarTargetUrl('https://id.gree.net/login/entry')).toBe(false)
    expect(isMobileScrollbarTargetUrl('https://connect.mobage.jp/')).toBe(false)
    expect(isMobileScrollbarTargetUrl('about:blank')).toBe(false)
    expect(isMobileScrollbarTargetUrl('file:///tmp/index.html')).toBe(false)
    expect(isMobileScrollbarTargetUrl('')).toBe(false)
  })

  it('is disabled by default (web/steam) and never calls insertCSS', async () => {
    const wc = createMockWebContents('https://game.granbluefantasy.jp/#mypage')
    const ctrl = new MobileScrollbarCssController()

    expect(ctrl.isEnabled()).toBe(false)
    await ctrl.sync(wc)

    expect(wc.insertCSSMock).not.toHaveBeenCalled()
    expect(ctrl.getInsertedKey()).toBeNull()
  })

  it('injects user-origin CSS once on GBF game URLs when enabled, and removes cleanly on disable or non-game URL', async () => {
    const wc = createMockWebContents('https://game.granbluefantasy.jp/#mypage')
    const ctrl = new MobileScrollbarCssController(true)

    expect(ctrl.isEnabled()).toBe(true)
    await ctrl.sync(wc)
    expect(wc.insertCSSMock).toHaveBeenCalledTimes(1)
    expect(wc.insertCSSMock).toHaveBeenCalledWith(MOBILE_SCROLLBAR_HIDE_CSS, { cssOrigin: 'user' })
    expect(ctrl.getInsertedKey()).toBe('css-key-1')

    // Idempotent repeated sync
    await ctrl.sync(wc)
    expect(wc.insertCSSMock).toHaveBeenCalledTimes(1)

    // Navigating away to an auth origin removes injected CSS
    wc.setUrl('https://link.gree.net/authorize')
    await ctrl.sync(wc)
    expect(wc.removeInsertedCSSMock).toHaveBeenCalledWith('css-key-1')
    expect(ctrl.getInsertedKey()).toBeNull()

    // Returning to GBF game URL re-injects CSS
    wc.setUrl('https://game.granbluefantasy.jp/#mypage')
    await ctrl.sync(wc)
    expect(wc.insertCSSMock).toHaveBeenCalledTimes(2)
    expect(ctrl.getInsertedKey()).toBe('css-key-2')

    // Disabling removes injected CSS
    await ctrl.setEnabled(false, wc)
    expect(ctrl.isEnabled()).toBe(false)
    expect(wc.removeInsertedCSSMock).toHaveBeenCalledWith('css-key-2')
    expect(ctrl.getInsertedKey()).toBeNull()
  })

  it('resets tracked key on main-frame navigation and discards stale in-flight injections', async () => {
    const wc = createMockWebContents('https://game.granbluefantasy.jp/#mypage')
    let resolvePending!: (key: string) => void
    wc.insertCSS = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePending = resolve
        }),
    )

    const ctrl = new MobileScrollbarCssController(true)
    const pendingSync = ctrl.sync(wc)
    expect(ctrl.getInsertedKey()).toBeNull()

    // Disable while insertCSS is still pending
    await ctrl.setEnabled(false, wc)
    resolvePending('stale-key')
    await pendingSync

    expect(wc.removeInsertedCSSMock).toHaveBeenCalledWith('stale-key')
    expect(ctrl.getInsertedKey()).toBeNull()

    // Normal injection + navigation reset allows clean re-insertion on new document
    const wc2 = createMockWebContents('https://game.granbluefantasy.jp/#top')
    await ctrl.setEnabled(true, wc2)
    expect(ctrl.getInsertedKey()).toBe('css-key-1')

    ctrl.onMainFrameNavigationStart()
    expect(ctrl.getInsertedKey()).toBeNull()

    await ctrl.sync(wc2)
    expect(wc2.insertCSSMock).toHaveBeenCalledTimes(2)
    expect(ctrl.getInsertedKey()).toBe('css-key-2')
  })

  it('deduplicates concurrent in-flight sync calls (e.g. did-navigate followed immediately by dom-ready)', async () => {
    const wc = createMockWebContents('https://game.granbluefantasy.jp/#mypage')
    let resolveInsert!: (key: string) => void
    const insertSpy = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveInsert = resolve
        }),
    )
    wc.insertCSS = insertSpy

    const ctrl = new MobileScrollbarCssController(true)
    const firstSync = ctrl.sync(wc)
    const secondSync = ctrl.sync(wc)

    expect(insertSpy).toHaveBeenCalledTimes(1)

    resolveInsert('dedup-key')
    await Promise.all([firstSync, secondSync])

    expect(insertSpy).toHaveBeenCalledTimes(1)
    expect(wc.removeInsertedCSSMock).not.toHaveBeenCalled()
    expect(ctrl.getInsertedKey()).toBe('dedup-key')
  })
})
