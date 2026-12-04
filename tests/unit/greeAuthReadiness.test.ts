import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GREE_AUTH_SDK_LOADING_TOAST_DELAY_MS,
  GreeAuthReadinessTracker,
  isGreeApiFrameUrl,
  isGreeAuthPageUrl,
  isGreeAuthorizeFrameUrl,
} from '@main/greeAuthReadiness'

describe('GreeAuthReadinessTracker', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('classifies GREE auth page and subframe URLs accurately', () => {
    expect(isGreeAuthPageUrl('https://game.granbluefantasy.jp/#authentication')).toBe(true)
    expect(isGreeAuthPageUrl('https://game.granbluefantasy.jp/#authentication?from=top')).toBe(true)
    expect(isGreeAuthPageUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(isGreeAuthPageUrl('https://steam.granbluefantasy.com/#authentication')).toBe(false)

    expect(isGreeApiFrameUrl('https://link.gree.net/apiframe?client_id=123')).toBe(true)
    expect(isGreeApiFrameUrl('https://link.gree.net//apiframe')).toBe(true)
    expect(isGreeApiFrameUrl('https://link.gree.net/authorize')).toBe(false)

    expect(isGreeAuthorizeFrameUrl('https://link.gree.net/authorize?prompt=none')).toBe(true)
    expect(isGreeAuthorizeFrameUrl('https://link.gree.net//authorize')).toBe(true)
    expect(isGreeAuthorizeFrameUrl('https://id.gree.net/login/entry')).toBe(false)
  })

  it('stays completely silent when apiframe -> authorize finishes faster than delayMs (warm cache)', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const preconnectSpy = vi.fn()
    const tracker = new GreeAuthReadinessTracker({
      onEnterAuthPage: preconnectSpy,
      onStateChanged: (ev) => events.push(ev),
    })

    tracker.onMainFrameUrl('https://game.granbluefantasy.jp/#authentication', true)
    expect(preconnectSpy).toHaveBeenCalledTimes(1)

    tracker.onSubFrameNavigate('https://link.gree.net/apiframe?client_id=1', true)
    vi.advanceTimersByTime(GREE_AUTH_SDK_LOADING_TOAST_DELAY_MS - 100)
    tracker.onSubFrameNavigate('https://link.gree.net/authorize?prompt=none', true)
    vi.advanceTimersByTime(2000)

    expect(events).toEqual([])
  })

  it('emits loading after delayMs and ready when authorize iframe commits during cold init', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const tracker = new GreeAuthReadinessTracker({
      onStateChanged: (ev) => events.push(ev),
    })

    tracker.onMainFrameUrl('https://game.granbluefantasy.jp/#authentication', true)
    tracker.onSubFrameNavigate('https://link.gree.net/apiframe?client_id=1', true)

    vi.advanceTimersByTime(GREE_AUTH_SDK_LOADING_TOAST_DELAY_MS)
    expect(events).toEqual(['loading'])

    tracker.onSubFrameNavigate('https://link.gree.net/authorize?prompt=none', true)
    expect(events).toEqual(['loading', 'ready'])

    // Subsequent duplicate authorize event does not re-emit ready
    tracker.onSubFrameNavigate('https://link.gree.net/authorize?prompt=none', true)
    expect(events).toEqual(['loading', 'ready'])
  })

  it('cancels pending loading notification on navigation away, popup open, or non-mobile mode', () => {
    vi.useFakeTimers()
    const events: string[] = []
    const preconnectSpy = vi.fn()
    const tracker = new GreeAuthReadinessTracker({
      onEnterAuthPage: preconnectSpy,
      onStateChanged: (ev) => events.push(ev),
    })

    // Non-mobile (web/steam) is ignored
    tracker.onMainFrameUrl('https://game.granbluefantasy.jp/#authentication', false)
    tracker.onSubFrameNavigate('https://link.gree.net/apiframe', false)
    vi.advanceTimersByTime(2000)
    expect(preconnectSpy).not.toHaveBeenCalled()
    expect(events).toEqual([])

    // Popup opening cancels pending loading timer
    tracker.onMainFrameUrl('https://game.granbluefantasy.jp/#authentication', true)
    tracker.onSubFrameNavigate('https://link.gree.net/apiframe', true)
    tracker.onAuthPopupOpened()
    vi.advanceTimersByTime(2000)
    expect(events).toEqual([])

    // Navigating away cancels pending loading timer
    tracker.onSubFrameNavigate('https://link.gree.net/apiframe', true)
    tracker.onMainFrameUrl('https://game.granbluefantasy.jp/#mypage', true)
    vi.advanceTimersByTime(2000)
    expect(events).toEqual([])
  })
})
