import { describe, expect, it, vi } from 'vitest'
import { isGreeTouchEmulationInput, normalizeGreeTouchEmulationMode } from '../../src/shared/types'
import {
  buildGameViewAdditionalArguments,
  isGreeTouchEmulationTargetUrl,
  MOBILE_TOUCH_EMIT_CONFIGURATION,
  MOBILE_TOUCH_MAX_POINTS,
  MOBILE_ZERO_TOUCH_POINTS_ARG,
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

describe('buildGameViewAdditionalArguments', () => {
  it('passes maxTouchPoints=0 strictly for mobile SP (GREE) game views', () => {
    expect(buildGameViewAdditionalArguments(true)).toEqual([MOBILE_ZERO_TOUCH_POINTS_ARG])
    expect(buildGameViewAdditionalArguments(false)).toEqual([])
  })
})

describe('normalizeGreeTouchEmulationMode', () => {
  it('passes valid mode strings through and maps legacy booleans cleanly', () => {
    expect(isGreeTouchEmulationInput('auto')).toBe(true)
    expect(isGreeTouchEmulationInput('always')).toBe(true)
    expect(isGreeTouchEmulationInput('off')).toBe(true)
    expect(isGreeTouchEmulationInput(true)).toBe(true)
    expect(isGreeTouchEmulationInput(false)).toBe(true)
    expect(isGreeTouchEmulationInput('invalid')).toBe(false)
    expect(isGreeTouchEmulationInput(undefined)).toBe(false)
    expect(isGreeTouchEmulationInput(null)).toBe(false)

    expect(normalizeGreeTouchEmulationMode('auto')).toBe('auto')
    expect(normalizeGreeTouchEmulationMode('always')).toBe('always')
    expect(normalizeGreeTouchEmulationMode('off')).toBe('off')
    expect(normalizeGreeTouchEmulationMode(true)).toBe('always')
    expect(normalizeGreeTouchEmulationMode(false)).toBe('off')
    expect(normalizeGreeTouchEmulationMode(undefined)).toBe('off')
    expect(normalizeGreeTouchEmulationMode('invalid')).toBe('off')
    expect(normalizeGreeTouchEmulationMode('invalid', 'auto')).toBe('auto')
  })
})

describe('isGreeTouchEmulationTargetUrl', () => {
  it('matches only the known createjs canvas production routes in auto mode', () => {
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#gacha/normal/result/ticketonly/14131',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha/result/legend/1', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#gacharoulette/start/loginbonus_roulette_202612',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacharoulette', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result_multi/12345/2', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#evolution/123/1/456', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#vyrnsampo/area', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#loginbonus/usual_010', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#limitedloginbonus/event_1',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#rouletteloginbonus/r1', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#limited_quantity_login_bonus/q1',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#comeback_campaign_login_bonus/loginbonus_welcome_home',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#arousal/party_top/1/2/3/4',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#zenith/npc/party/top/1/2/3/4',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#job/index', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#arcarum3/dungeon/result',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/teamraid085/battle_result',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/teamraid085/guild_ability',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/teamraid085/lotteryitem',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/teamraid085/gacha/result/1',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/treasureraid179/gacha/action/2',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#event/terra001/top', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#quest/island/release/10001',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/world', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/air_space', 'auto'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#quest/play_cjs/opening',
        'auto',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#tutorial/3', 'auto'),
    ).toBe(true)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#opmovie', 'auto')).toBe(
      true,
    )

    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/', 'auto')).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage', 'auto')).toBe(
      false,
    )
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha', 'auto')).toBe(
      false,
    )
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest', 'auto')).toBe(
      false,
    )
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/index', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/assist', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#quest/assist_entry_id',
        'auto',
      ),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#quest/supporter/10001/1',
        'auto',
      ),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/extra', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/multi', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#quest/fate', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#event/teamraid085/top', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/teamraid085/gacha/index',
        'auto',
      ),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#raid/12345', 'auto'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#authentication', 'auto'),
    ).toBe(false)
  })

  it('matches all non-auth GBF game pages in always mode', () => {
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/', 'always')).toBe(true)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage', 'always')).toBe(
      true,
    )
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#gacha', 'always')).toBe(
      true,
    )
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#quest/assist_entry_id',
        'always',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#raid/12345', 'always'),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#event/new_canvas_2027',
        'always',
      ),
    ).toBe(true)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345', 'always'),
    ).toBe(true)

    // Auth routes still stay off in always mode so OAuth runs on the unmodified input model.
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#authentication', 'always'),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#authentication/gree',
        'always',
      ),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl(
        'https://game.granbluefantasy.jp/#authentication?from=top',
        'always',
      ),
    ).toBe(false)
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#AUTHENTICATION', 'always'),
    ).toBe(false)
  })

  it('defaults to off mode returning false for every URL', () => {
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345')).toBe(
      false,
    )
    expect(
      isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#result/12345', 'off'),
    ).toBe(false)
    expect(isGreeTouchEmulationTargetUrl('https://game.granbluefantasy.jp/#mypage', 'off')).toBe(
      false,
    )
  })

  it('rejects non-GBF hosts and non-http schemes in both auto and always modes', () => {
    for (const mode of ['auto', 'always'] as const) {
      expect(
        isGreeTouchEmulationTargetUrl(
          'https://link.gree.net/#gacha/normal/result/ticketonly/1',
          mode,
        ),
      ).toBe(false)
      expect(isGreeTouchEmulationTargetUrl('https://gree.net/', mode)).toBe(false)
      expect(isGreeTouchEmulationTargetUrl('https://connect.mobage.jp/login', mode)).toBe(false)
      expect(isGreeTouchEmulationTargetUrl('https://gbf.wiki/Main_Page', mode)).toBe(false)
      expect(isGreeTouchEmulationTargetUrl('about:blank', mode)).toBe(false)
      expect(isGreeTouchEmulationTargetUrl('', mode)).toBe(false)
    }
  })
})
