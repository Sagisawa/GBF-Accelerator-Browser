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
  it('matches only the gacha result routes on GBF game hosts', () => {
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

  it('leaves every other page on the stock input model', () => {
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage')).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha')).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/assist_entry_id'),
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
