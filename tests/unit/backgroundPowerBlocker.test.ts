import { describe, expect, it, vi } from 'vitest'
import {
  BackgroundPowerBlocker,
  type PowerSaveBlockerLike,
} from '../../src/main/backgroundPowerBlocker'

function createFakeBlocker() {
  let nextId = 1
  const activeIds = new Set<number>()
  const start = vi.fn((_type: 'prevent-app-suspension' | 'prevent-display-sleep') => {
    const id = nextId++
    activeIds.add(id)
    return id
  })
  const stop = vi.fn((id: number) => activeIds.delete(id))
  const isStarted = vi.fn((id: number) => activeIds.has(id))
  const blocker: PowerSaveBlockerLike = { start, stop, isStarted }
  return { blocker, activeIds, start, stop, isStarted }
}

describe('BackgroundPowerBlocker', () => {
  it('starts prevent-app-suspension once when enabled and stops when disabled', () => {
    const fake = createFakeBlocker()
    const ctrl = new BackgroundPowerBlocker(fake.blocker)

    expect(ctrl.isActive()).toBe(false)

    ctrl.sync(true)
    ctrl.sync(true)
    expect(fake.start).toHaveBeenCalledTimes(1)
    expect(fake.start).toHaveBeenCalledWith('prevent-app-suspension')
    expect(ctrl.isActive()).toBe(true)

    ctrl.sync(false)
    ctrl.sync(false)
    expect(fake.stop).toHaveBeenCalledTimes(1)
    expect(fake.stop).toHaveBeenCalledWith(1)
    expect(ctrl.isActive()).toBe(false)
  })

  it('re-acquires blocker if externally stopped and cleans up on dispose', () => {
    const fake = createFakeBlocker()
    const ctrl = new BackgroundPowerBlocker(fake.blocker)

    ctrl.sync(true)
    expect(ctrl.isActive()).toBe(true)

    fake.activeIds.clear()
    expect(ctrl.isActive()).toBe(false)

    ctrl.sync(true)
    expect(fake.start).toHaveBeenCalledTimes(2)
    expect(ctrl.isActive()).toBe(true)

    ctrl.dispose()
    expect(fake.stop).toHaveBeenCalledWith(2)
    expect(ctrl.isActive()).toBe(false)
  })

  it('handles stop errors safely during dispose', () => {
    const fake = createFakeBlocker()
    fake.stop.mockImplementation(() => {
      throw new Error('disposed')
    })
    const ctrl = new BackgroundPowerBlocker(fake.blocker)

    ctrl.sync(true)
    expect(() => ctrl.dispose()).not.toThrow()
    expect(ctrl.isActive()).toBe(false)
  })
})
