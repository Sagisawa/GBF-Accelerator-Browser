import { describe, expect, it, vi } from 'vitest'
import {
  isGreeTouchEmulationTargetUrl,
  MOBILE_TOUCH_EMIT_CONFIGURATION,
  MOBILE_TOUCH_MAX_POINTS,
  MobileTouchEmulationController,
  type TouchEmulatableWebContents,
} from '@main/mobileTouchEmulation'

function createMockWebContents(options: { attached?: boolean; destroyed?: boolean } = {}): {
  wc: TouchEmulatableWebContents
  attachMock: ReturnType<typeof vi.fn>
  detachMock: ReturnType<typeof vi.fn>
  sendCommandMock: ReturnType<typeof vi.fn>
  setDestroyed: (value: boolean) => void
  isAttached: () => boolean
} {
  let attached = Boolean(options.attached)
  let destroyed = Boolean(options.destroyed)
  const attachMock = vi.fn(() => {
    attached = true
  })
  const detachMock = vi.fn(() => {
    attached = false
  })
  const sendCommandMock = vi.fn(async () => ({}))
  return {
    wc: {
      isDestroyed: () => destroyed,
      debugger: {
        isAttached: () => attached,
        attach: attachMock,
        detach: detachMock,
        sendCommand: sendCommandMock,
      },
    },
    attachMock,
    detachMock,
    sendCommandMock,
    setDestroyed(value: boolean) {
      destroyed = value
    },
    isAttached: () => attached,
  }
}

describe('MobileTouchEmulationController', () => {
  it('stays inert for web/steam (disabled by default): never attaches or sends CDP commands', async () => {
    const { wc, attachMock, sendCommandMock } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController()

    expect(ctrl.isEnabled()).toBe(false)
    await ctrl.sync(wc)

    expect(attachMock).not.toHaveBeenCalled()
    expect(sendCommandMock).not.toHaveBeenCalled()
    expect(ctrl.isApplied()).toBe(false)
  })

  it('attaches once and enables touch emulation for mouse input', async () => {
    const { wc, attachMock, sendCommandMock } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController(true)

    await ctrl.sync(wc)

    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(attachMock).toHaveBeenCalledWith('1.3')
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
    expect(sendCommandMock).toHaveBeenNthCalledWith(1, 'Emulation.setTouchEmulationEnabled', {
      enabled: true,
      maxTouchPoints: MOBILE_TOUCH_MAX_POINTS,
    })
    expect(sendCommandMock).toHaveBeenNthCalledWith(2, 'Emulation.setEmitTouchEventsForMouse', {
      enabled: true,
      configuration: MOBILE_TOUCH_EMIT_CONFIGURATION,
    })
    expect(ctrl.isApplied()).toBe(true)
  })

  it('is idempotent across repeated syncs (did-navigate followed by dom-ready)', async () => {
    const { wc, attachMock, sendCommandMock } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController(true)

    await Promise.all([ctrl.sync(wc), ctrl.sync(wc)])
    await ctrl.sync(wc)

    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
  })

  it('does not throw when the debugger cannot attach, and retries on the next sync', async () => {
    const { wc, attachMock, sendCommandMock } = createMockWebContents()
    attachMock.mockImplementationOnce(() => {
      throw new Error('Another debugger is already attached')
    })
    const ctrl = new MobileTouchEmulationController(true)

    await expect(ctrl.sync(wc)).resolves.toBeUndefined()
    expect(ctrl.isApplied()).toBe(false)
    expect(sendCommandMock).not.toHaveBeenCalled()

    await ctrl.sync(wc)
    expect(attachMock).toHaveBeenCalledTimes(2)
    expect(ctrl.isApplied()).toBe(true)
  })

  it('clears the overrides on disable and never detaches the shared session', async () => {
    const { wc, attachMock, detachMock, sendCommandMock, isAttached } = createMockWebContents({
      attached: true,
    })
    const ctrl = new MobileTouchEmulationController(true)

    await ctrl.sync(wc)
    expect(attachMock).not.toHaveBeenCalled()
    expect(ctrl.isApplied()).toBe(true)

    sendCommandMock.mockClear()
    await ctrl.setEnabled(false, wc)

    expect(detachMock).not.toHaveBeenCalled()
    expect(isAttached()).toBe(true)
    expect(sendCommandMock).toHaveBeenNthCalledWith(1, 'Emulation.setEmitTouchEventsForMouse', {
      enabled: false,
    })
    expect(sendCommandMock).toHaveBeenNthCalledWith(2, 'Emulation.setTouchEmulationEnabled', {
      enabled: false,
    })
    expect(ctrl.isApplied()).toBe(false)
  })

  it('undoes an in-flight application that was disabled mid-command', async () => {
    const { wc, sendCommandMock } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController(true)

    let releaseSecond!: () => void
    let signalSecond!: () => void
    const secondStarted = new Promise<void>((resolve) => {
      signalSecond = resolve
    })
    sendCommandMock.mockImplementation((method: string) => {
      if (method !== 'Emulation.setEmitTouchEventsForMouse') return Promise.resolve()
      signalSecond()
      return new Promise<void>((resolve) => {
        releaseSecond = resolve
      })
    })

    const applying = ctrl.sync(wc)
    await secondStarted
    // Disabled while the second command is still parked in flight: release() has already
    // run and saw nothing applied, so apply() itself has to undo the overrides.
    await ctrl.setEnabled(false, wc)
    sendCommandMock.mockClear()
    sendCommandMock.mockResolvedValue(undefined)
    releaseSecond()
    await applying

    expect(ctrl.isApplied()).toBe(false)
    expect(sendCommandMock).toHaveBeenCalledWith('Emulation.setEmitTouchEventsForMouse', {
      enabled: false,
    })
    expect(sendCommandMock).toHaveBeenCalledWith('Emulation.setTouchEmulationEnabled', {
      enabled: false,
    })
  })

  it('undoes a partially applied override when the second command fails', async () => {
    const { wc, sendCommandMock } = createMockWebContents()
    sendCommandMock
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Session closed'))
      .mockResolvedValue(undefined)
    const ctrl = new MobileTouchEmulationController(true)

    await ctrl.sync(wc)

    expect(ctrl.isApplied()).toBe(false)
    expect(sendCommandMock).toHaveBeenCalledWith('Emulation.setEmitTouchEventsForMouse', {
      enabled: false,
    })
    expect(sendCommandMock).toHaveBeenCalledWith('Emulation.setTouchEmulationEnabled', {
      enabled: false,
    })
  })

  it('serializes ON → OFF → ON so the cancelled generation cannot wipe the new one', async () => {
    const { wc, sendCommandMock } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController(true)

    let releaseParked!: () => void
    let signalParked!: () => void
    const parked = new Promise<void>((resolve) => {
      signalParked = resolve
    })
    let shouldPark = true
    sendCommandMock.mockImplementation((method: string) => {
      if (shouldPark && method === 'Emulation.setEmitTouchEventsForMouse') {
        shouldPark = false
        signalParked()
        return new Promise<void>((resolve) => {
          releaseParked = resolve
        })
      }
      return Promise.resolve({})
    })

    const first = ctrl.sync(wc)
    await parked
    // OFF must resolve without waiting for the parked command: the in-flight apply is the one
    // that has to undo itself when it resumes.
    await ctrl.setEnabled(false, wc)
    const second = ctrl.setEnabled(true, wc)

    sendCommandMock.mockClear()
    releaseParked()
    await first
    await second

    // The cancelled generation tears its own pair down before the new generation runs, so the
    // document ends up with the override ON rather than silently cleared behind `applied`.
    expect(sendCommandMock.mock.calls.map(([method]) => method)).toEqual([
      'Emulation.setEmitTouchEventsForMouse',
      'Emulation.setTouchEmulationEnabled',
      'Emulation.setTouchEmulationEnabled',
      'Emulation.setEmitTouchEventsForMouse',
    ])
    expect(ctrl.isApplied()).toBe(true)
  })

  it('queues a re-enable behind an in-flight teardown instead of interleaving CDP commands', async () => {
    const { wc, sendCommandMock } = createMockWebContents({ attached: true })
    const ctrl = new MobileTouchEmulationController(true)
    await ctrl.sync(wc)
    expect(ctrl.isApplied()).toBe(true)

    let releaseParked!: () => void
    let signalParked!: () => void
    const parked = new Promise<void>((resolve) => {
      signalParked = resolve
    })
    let shouldPark = true
    sendCommandMock.mockImplementation((method: string) => {
      if (shouldPark && method === 'Emulation.setEmitTouchEventsForMouse') {
        shouldPark = false
        signalParked()
        return new Promise<void>((resolve) => {
          releaseParked = resolve
        })
      }
      return Promise.resolve({})
    })

    const off = ctrl.setEnabled(false, wc)
    await parked
    const on = ctrl.setEnabled(true, wc)

    releaseParked()
    await off
    await on

    expect(sendCommandMock.mock.calls.map(([method]) => method)).toEqual([
      'Emulation.setTouchEmulationEnabled',
      'Emulation.setEmitTouchEventsForMouse',
      'Emulation.setEmitTouchEventsForMouse',
      'Emulation.setTouchEmulationEnabled',
      'Emulation.setTouchEmulationEnabled',
      'Emulation.setEmitTouchEventsForMouse',
    ])
    expect(ctrl.isApplied()).toBe(true)
  })

  it('re-attaches and re-sends the overrides after the shared debugger is detached externally', async () => {
    const { wc, attachMock, sendCommandMock, detachMock, isAttached } = createMockWebContents({
      attached: true,
    })
    const ctrl = new MobileTouchEmulationController(true)
    await ctrl.sync(wc)
    expect(ctrl.isApplied()).toBe(true)

    // DevTools opening, an extension unregistering or `chrome.debugger.detach` all tear the
    // shared session down; Chromium drops every `Emulation.*` override with it.
    detachMock()
    expect(isAttached()).toBe(false)
    attachMock.mockClear()
    sendCommandMock.mockClear()

    await ctrl.sync(wc)

    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(attachMock).toHaveBeenCalledWith('1.3')
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
    expect(ctrl.isApplied()).toBe(true)
  })

  it('clears applied when re-attaching fails after an external detach, and recovers on next sync', async () => {
    const { wc, attachMock, sendCommandMock, detachMock } = createMockWebContents({
      attached: true,
    })
    const ctrl = new MobileTouchEmulationController(true)
    await ctrl.sync(wc)
    expect(ctrl.isApplied()).toBe(true)

    detachMock()
    attachMock.mockImplementationOnce(() => {
      throw new Error('Another debugger is already attached')
    })
    sendCommandMock.mockClear()

    await ctrl.sync(wc)
    expect(ctrl.isApplied()).toBe(false)
    expect(sendCommandMock).not.toHaveBeenCalled()

    await ctrl.sync(wc)
    expect(attachMock).toHaveBeenCalledTimes(2)
    expect(sendCommandMock).toHaveBeenCalledTimes(2)
    expect(ctrl.isApplied()).toBe(true)
  })

  it('releases by clearing the overrides only, so the extension bridge keeps its session', async () => {
    const { wc, detachMock, sendCommandMock, isAttached } = createMockWebContents()
    const ctrl = new MobileTouchEmulationController(true)

    await ctrl.sync(wc)
    sendCommandMock.mockClear()
    await ctrl.release(wc)

    expect(detachMock).not.toHaveBeenCalled()
    expect(isAttached()).toBe(true)
    expect(sendCommandMock).toHaveBeenNthCalledWith(1, 'Emulation.setEmitTouchEventsForMouse', {
      enabled: false,
    })
    expect(sendCommandMock).toHaveBeenNthCalledWith(2, 'Emulation.setTouchEmulationEnabled', {
      enabled: false,
    })
    expect(ctrl.isApplied()).toBe(false)
  })

  it('ignores a destroyed webContents', async () => {
    const { wc, attachMock } = createMockWebContents({ destroyed: true })
    const ctrl = new MobileTouchEmulationController(true)

    await ctrl.sync(wc)

    expect(attachMock).not.toHaveBeenCalled()
    expect(ctrl.isApplied()).toBe(false)
  })
})

describe('isGreeTouchEmulationTargetUrl', () => {
  it('matches the gacha result routes', () => {
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#gacha/normal/result/ticketonly/14131',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha/result/normal/14131'),
    ).toBe(true)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha/result')).toBe(true)
  })

  it('matches the other productions that park their timeline on a canvas click', () => {
    // battle result, including the result_* variants
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345')).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result_multi/12345/2'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result_dungeon/12345'),
    ).toBe(true)
    // character / weapon uncap
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#evolution/123/1/456')).toBe(
      true,
    )
    // Vyrn's stroll result
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#vyrnsampo/area')).toBe(
      true,
    )
    // login bonus and its three limited variants
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#loginbonus/usual_010'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#limitedloginbonus/x'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#rouletteloginbonus/x'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#limited_quantity_login_bonus/x'),
    ).toBe(true)
  })

  it('anchors the route at the start of the hash and tolerates longer result_* names', () => {
    // A nested fragment must not be mistaken for a route of its own.
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#other#result/12345'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#myresult/12345'),
    ).toBe(false)
    // Multi-segment and numeric suffixes are still the same production family.
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result_foo_bar/12345'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result_solo_2/12345'),
    ).toBe(true)
    // Hash queries terminate the route token just like a slash does.
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345?foo=1'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#loginbonus?foo=1'),
    ).toBe(true)
  })

  it('leaves ordinary pages on the stock input model', () => {
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha')).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/assist_entry_id'),
    ).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#raid/12345')).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#coopraid/room/12345'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha/normal/result_set'),
    ).toBe(false)
  })

  it('rejects non-GBF hosts and non-http schemes', () => {
    expect(
      isGreeTouchEmulationTargetUrl('https://link.gree.net/#gacha/normal/result/ticketonly/1'),
    ).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('about:blank')).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('')).toBe(false)
  })
})
