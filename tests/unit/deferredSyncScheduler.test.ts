import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeferredSyncScheduler } from '../../src/main/window/deferredSyncScheduler'

describe('DeferredSyncScheduler', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('collapses a burst of schedules into a single commit', () => {
    vi.useFakeTimers()
    const commit = vi.fn()
    const scheduler = new DeferredSyncScheduler(commit, 220)

    scheduler.schedule()
    scheduler.schedule()
    scheduler.schedule()
    expect(commit).not.toHaveBeenCalled()

    vi.advanceTimersByTime(219)
    expect(commit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(commit).toHaveBeenCalledTimes(1)
    expect(scheduler.isPending()).toBe(false)
  })

  it('drops the pending commit on cancel and runs it once on flush', () => {
    vi.useFakeTimers()
    const commit = vi.fn()
    const scheduler = new DeferredSyncScheduler(commit, 220)

    scheduler.schedule()
    scheduler.cancel()
    vi.advanceTimersByTime(1000)
    expect(commit).not.toHaveBeenCalled()

    scheduler.schedule()
    scheduler.flush()
    expect(commit).toHaveBeenCalledTimes(1)
    // A flushed commit must not fire again when the (cancelled) timer would have expired.
    vi.advanceTimersByTime(1000)
    expect(commit).toHaveBeenCalledTimes(1)

    // Flushing with nothing pending is a no-op.
    scheduler.flush()
    expect(commit).toHaveBeenCalledTimes(1)
  })
})
