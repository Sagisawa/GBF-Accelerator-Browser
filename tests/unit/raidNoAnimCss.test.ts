import { describe, expect, it, vi } from 'vitest'
import {
  isRaidNoAnimTargetUrl,
  RAID_NO_ANIM_CSS,
  RaidNoAnimCssController,
  type CssInjectableWebContents,
} from '../../src/main/raidNoAnimCss'

function createMockWebContents(url = 'https://game.granbluefantasy.jp/#raid/12345') {
  let destroyed = false
  let currentUrl = url
  let keyCounter = 0
  const insertedKeys = new Set<string>()

  const insertCSS = vi.fn(async (_css: string, _opts?: { cssOrigin?: 'user' | 'author' }) => {
    keyCounter += 1
    const key = `css-key-${keyCounter}`
    insertedKeys.add(key)
    return key
  })
  const removeInsertedCSS = vi.fn(async (key: string) => {
    insertedKeys.delete(key)
  })

  const wc: CssInjectableWebContents = {
    isDestroyed: () => destroyed,
    getURL: () => currentUrl,
    insertCSS,
    removeInsertedCSS,
  }

  return {
    wc,
    insertCSS,
    removeInsertedCSS,
    insertedKeys,
    setUrl: (next: string) => {
      currentUrl = next
    },
    destroy: () => {
      destroyed = true
    },
  }
}

describe('isRaidNoAnimTargetUrl', () => {
  it('matches only GBF game origins over http/https', () => {
    expect(isRaidNoAnimTargetUrl('https://game.granbluefantasy.jp/')).toBe(true)
    expect(isRaidNoAnimTargetUrl('https://game.granbluefantasy.jp/#raid/999')).toBe(true)
    expect(isRaidNoAnimTargetUrl('https://gbf.game.mbga.jp/')).toBe(true)
    expect(isRaidNoAnimTargetUrl('https://steam.granbluefantasy.com/#raid/999')).toBe(true)
    expect(isRaidNoAnimTargetUrl('https://connect.mobage.jp/login')).toBe(false)
    expect(isRaidNoAnimTargetUrl('https://example.com/')).toBe(false)
    expect(isRaidNoAnimTargetUrl('file:///D:/test.html')).toBe(false)
    expect(isRaidNoAnimTargetUrl('')).toBe(false)
  })
})

describe('RaidNoAnimCssController', () => {
  it('defaults to disabled and never inserts CSS while disabled', async () => {
    const ctrl = new RaidNoAnimCssController()
    const mock = createMockWebContents()

    expect(ctrl.isEnabled()).toBe(false)
    await ctrl.sync(mock.wc)
    expect(mock.insertCSS).not.toHaveBeenCalled()
    expect(mock.insertedKeys.size).toBe(0)
  })

  it('inserts user-origin CSS on target URL when enabled and removes it when disabled', async () => {
    const ctrl = new RaidNoAnimCssController(false)
    const mock = createMockWebContents('https://game.granbluefantasy.jp/#raid/1')

    await ctrl.setEnabled(true, mock.wc)
    expect(ctrl.isEnabled()).toBe(true)
    expect(mock.insertCSS).toHaveBeenCalledTimes(1)
    expect(mock.insertCSS).toHaveBeenCalledWith(RAID_NO_ANIM_CSS, { cssOrigin: 'user' })
    expect(mock.insertedKeys.size).toBe(1)

    // Repeated sync on the same document should not duplicate stylesheets
    await ctrl.sync(mock.wc)
    expect(mock.insertCSS).toHaveBeenCalledTimes(1)

    await ctrl.setEnabled(false, mock.wc)
    expect(ctrl.isEnabled()).toBe(false)
    expect(mock.removeInsertedCSS).toHaveBeenCalledTimes(1)
    expect(mock.insertedKeys.size).toBe(0)
  })

  it('re-inserts after full main-frame navigation but skips non-game domains', async () => {
    const ctrl = new RaidNoAnimCssController(true)
    const mock = createMockWebContents('https://connect.mobage.jp/auth')

    await ctrl.sync(mock.wc)
    expect(mock.insertCSS).not.toHaveBeenCalled()

    ctrl.onMainFrameNavigationStart()
    mock.setUrl('https://gbf.game.mbga.jp/#mypage')
    await ctrl.sync(mock.wc)
    expect(mock.insertCSS).toHaveBeenCalledTimes(1)

    ctrl.onMainFrameNavigationStart()
    expect(ctrl.getInsertedKey()).toBeNull()
    mock.setUrl('https://game.granbluefantasy.jp/#raid/2')
    await ctrl.sync(mock.wc)
    expect(mock.insertCSS).toHaveBeenCalledTimes(2)
  })

  it('rolls back an in-flight insertCSS if disabled before completion', async () => {
    const ctrl = new RaidNoAnimCssController(false)
    const mock = createMockWebContents('https://game.granbluefantasy.jp/')

    let resolveInsert!: (key: string) => void
    mock.insertCSS.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          resolveInsert = resolve
        }),
    )

    const enablePromise = ctrl.setEnabled(true, mock.wc)
    await ctrl.setEnabled(false, mock.wc)
    resolveInsert('late-key')
    await enablePromise

    expect(ctrl.isEnabled()).toBe(false)
    expect(ctrl.getInsertedKey()).toBeNull()
    expect(mock.removeInsertedCSS).toHaveBeenCalledWith('late-key')
  })

  it('ignores destroyed webContents safely', async () => {
    const ctrl = new RaidNoAnimCssController(true)
    const mock = createMockWebContents()
    mock.destroy()

    await expect(ctrl.sync(mock.wc)).resolves.toBeUndefined()
    await expect(ctrl.setEnabled(false, mock.wc)).resolves.toBeUndefined()
    expect(mock.insertCSS).not.toHaveBeenCalled()
  })
})
