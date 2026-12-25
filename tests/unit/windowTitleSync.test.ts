import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_WINDOW_TITLE_SYNC_THROTTLE_MS,
  OsWindowTitleDeduper,
  WindowTitleSync,
} from '../../src/main/window/windowTitleSync'

describe('OsWindowTitleDeduper', () => {
  it('deduplicates repeated titles, honours seeded initial title, and skips destroyed windows', () => {
    let destroyed = false
    const win = {
      isDestroyed: () => destroyed,
      setTitle: vi.fn(),
    }

    const deduper = new OsWindowTitleDeduper('GBF ACC')
    expect(deduper.getLastApplied()).toBe('GBF ACC')

    // Initial seed matches -> no redundant OS setTitle call
    expect(deduper.applyTitle(win, 'GBF ACC')).toBe(false)
    expect(win.setTitle).not.toHaveBeenCalled()

    // Changed title applies once and suppresses duplicates
    expect(deduper.applyTitle(win, 'Wiki - GBF ACC')).toBe(true)
    expect(win.setTitle).toHaveBeenCalledTimes(1)
    expect(win.setTitle).toHaveBeenLastCalledWith('Wiki - GBF ACC')
    expect(deduper.applyTitle(win, 'Wiki - GBF ACC')).toBe(false)
    expect(win.setTitle).toHaveBeenCalledTimes(1)

    // Destroyed or null windows never call setTitle or overwrite cached state
    destroyed = true
    expect(deduper.applyTitle(win, 'Ignored')).toBe(false)
    expect(deduper.applyTitle(null, 'Ignored')).toBe(false)
    expect(deduper.getLastApplied()).toBe('Wiki - GBF ACC')

    // Reset + seed work cleanly for recreated windows
    destroyed = false
    deduper.reset()
    expect(deduper.getLastApplied()).toBe('')
    deduper.seed('Fresh')
    expect(deduper.applyTitle(win, 'Fresh')).toBe(false)
    expect(deduper.applyTitle(win, 'Updated')).toBe(true)
    expect(win.setTitle).toHaveBeenLastCalledWith('Updated')
  })
})

describe('WindowTitleSync', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('applies leading edge immediately and coalesces rapid updates into one trailing edge', () => {
    vi.useFakeTimers()
    let alive = true
    let latestTitle = 'T1'
    const applied: string[] = []

    const sync = new WindowTitleSync({
      isAlive: () => alive,
      apply: () => applied.push(latestTitle),
    })

    // First call fires immediately (leading edge)
    sync.schedule()
    expect(applied).toEqual(['T1'])
    expect(sync.hasPendingTimer()).toBe(true)

    // Rapid burst within 120ms coalesces into a single trailing call
    latestTitle = 'T2'
    sync.schedule()
    latestTitle = 'T3'
    sync.schedule()
    latestTitle = 'T4'
    sync.schedule()
    expect(applied).toEqual(['T1'])

    vi.advanceTimersByTime(DEFAULT_WINDOW_TITLE_SYNC_THROTTLE_MS - 1)
    expect(applied).toEqual(['T1'])

    vi.advanceTimersByTime(1)
    expect(applied).toEqual(['T1', 'T4'])

    // No further updates during the second cooldown window -> timer settles cleanly
    vi.advanceTimersByTime(DEFAULT_WINDOW_TITLE_SYNC_THROTTLE_MS)
    expect(applied).toEqual(['T1', 'T4'])
    expect(sync.hasPendingTimer()).toBe(false)

    // Dead targets bail cleanly on both schedule and syncNow
    alive = false
    latestTitle = 'Dead'
    sync.schedule()
    sync.syncNow()
    expect(applied).toEqual(['T1', 'T4'])
    sync.dispose()
  })

  it('cancels queued trailing edges on clear() and supports immediate syncNow()', () => {
    vi.useFakeTimers()
    let title = 'Initial'
    const applied: string[] = []

    const sync = new WindowTitleSync({
      throttleMs: 100,
      isAlive: () => true,
      apply: () => applied.push(title),
    })

    sync.schedule()
    title = 'Queued'
    sync.schedule()
    expect(applied).toEqual(['Initial'])

    // Navigation commits: clear cancels the queued trailing title from the outgoing page
    sync.clear()
    expect(sync.hasPendingTimer()).toBe(false)
    vi.advanceTimersByTime(500)
    expect(applied).toEqual(['Initial'])

    title = 'Committed'
    sync.syncNow()
    expect(applied).toEqual(['Initial', 'Committed'])
    expect(sync.hasPendingTimer()).toBe(false)
  })
})
