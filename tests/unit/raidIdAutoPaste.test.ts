import { describe, expect, it, vi } from 'vitest'
import {
  extractRaidIdFromClipboard,
  isPlainTextOnlyClipboardItems,
  isRaidIdInputPageUrl,
  RAID_ID_PASTE_COOLDOWN_MS,
  RaidIdAutoPaster,
  type RaidIdPasteTarget,
} from '../../src/main/raidIdAutoPaste'

const RAID_PAGE = 'https://game.granbluefantasy.jp/#quest/assist_entry_id/0'
const OTHER_PAGE = 'https://game.granbluefantasy.jp/#mypage'

function makeTarget(overrides: Partial<RaidIdPasteTarget> = {}) {
  return {
    isDestroyed: vi.fn(() => false),
    getURL: vi.fn(() => RAID_PAGE),
    paste: vi.fn(),
    insertText: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('isRaidIdInputPageUrl', () => {
  it('accepts the raid ID entry route on all GBF game hosts', () => {
    expect(isRaidIdInputPageUrl('https://game.granbluefantasy.jp/#quest/assist_entry_id/0')).toBe(true)
    expect(isRaidIdInputPageUrl('https://game.granbluefantasy.jp/#quest/assist_entry_id')).toBe(true)
    expect(isRaidIdInputPageUrl('https://gbf.game.mbga.jp/#quest/assist_entry_id/0')).toBe(true)
    expect(isRaidIdInputPageUrl('https://steam.granbluefantasy.com/#quest/assist_entry_id/0')).toBe(true)
  })

  it('rejects other routes, hosts and protocols', () => {
    expect(isRaidIdInputPageUrl('https://game.granbluefantasy.jp/#quest/assist')).toBe(false)
    expect(isRaidIdInputPageUrl('https://game.granbluefantasy.jp/#quest/assist_entry_idx')).toBe(false)
    expect(isRaidIdInputPageUrl(OTHER_PAGE)).toBe(false)
    expect(isRaidIdInputPageUrl('https://evil.example.com/#quest/assist_entry_id/0')).toBe(false)
    expect(isRaidIdInputPageUrl('https://granbluefantasy.jp.evil.com/#quest/assist_entry_id/0')).toBe(false)
    expect(isRaidIdInputPageUrl('file:///#quest/assist_entry_id/0')).toBe(false)
    expect(isRaidIdInputPageUrl('')).toBe(false)
    expect(isRaidIdInputPageUrl('not a url')).toBe(false)
  })
})

describe('extractRaidIdFromClipboard', () => {
  it('accepts exactly one 8-char alphanumeric ID (case-insensitive game IDs)', () => {
    expect(extractRaidIdFromClipboard('A1B2C3D4')).toBe('A1B2C3D4')
    expect(extractRaidIdFromClipboard('a1b2c3d4')).toBe('a1b2c3d4')
    expect(extractRaidIdFromClipboard('  A1B2C3D4\r\n')).toBe('A1B2C3D4')
  })

  it('rejects everything else', () => {
    expect(extractRaidIdFromClipboard('')).toBeNull()
    expect(extractRaidIdFromClipboard('A1B2C3D')).toBeNull()
    expect(extractRaidIdFromClipboard('A1B2C3D45')).toBeNull()
    expect(extractRaidIdFromClipboard('A1B2 C3D4')).toBeNull()
    expect(extractRaidIdFromClipboard('A1B2C3D4 Lv100 \u30eb\u30b7\u30d5\u30a1\u30fc')).toBeNull()
    expect(extractRaidIdFromClipboard('A1B2C3D4\nE5F6A7B8')).toBeNull()
    // Full-width exclamation mark as the 8th character must not count as alphanumeric.
    expect(extractRaidIdFromClipboard('A1B2C3D\uff01')).toBeNull()
    expect(extractRaidIdFromClipboard('x'.repeat(5000))).toBeNull()
    expect(extractRaidIdFromClipboard(undefined)).toBeNull()
    expect(extractRaidIdFromClipboard(12345678)).toBeNull()
  })
})

describe('isPlainTextOnlyClipboardItems', () => {
  it('accepts a strictly plain-text clipboard and its charset parameter', () => {
    expect(isPlainTextOnlyClipboardItems([{ types: ['text/plain'] }])).toBe(true)
    expect(isPlainTextOnlyClipboardItems([{ types: ['text/plain; charset=utf-8'] }])).toBe(true)
    expect(
      isPlainTextOnlyClipboardItems([{ types: ['TEXT/PLAIN'] }, { types: ['text/plain;charset=UTF-8'] }]),
    ).toBe(true)
  })

  it('rejects any rich-text payload and empty clipboards', () => {
    expect(isPlainTextOnlyClipboardItems([{ types: ['text/plain', 'text/html'] }])).toBe(false)
    expect(isPlainTextOnlyClipboardItems([{ types: ['text/plain', 'text/rtf'] }])).toBe(false)
    expect(isPlainTextOnlyClipboardItems([{ types: ['text/html'] }])).toBe(false)
    expect(isPlainTextOnlyClipboardItems([])).toBe(false)
    // An item with no MIME list gives no evidence that trimming is safe.
    expect(isPlainTextOnlyClipboardItems([{ types: [] }])).toBe(false)
  })
})

describe('RaidIdAutoPaster', () => {
  it('uses the native paste command for a clean clipboard ID (async clipboard read)', async () => {
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => 1000)
    const result = await paster.tryPaste({
      target,
      readClipboardText: async () => 'A1B2C3D4',
    })
    expect(result).toBe('pasted')
    expect(target.paste).toHaveBeenCalledTimes(1)
    expect(target.insertText).not.toHaveBeenCalled()
  })

  it('inserts only the validated ID when the clipboard has surrounding whitespace', async () => {
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => 1000)
    const result = await paster.tryPaste({
      target,
      readClipboardText: async () => ' A1B2C3D4\r\n',
    })
    expect(result).toBe('pasted')
    expect(target.paste).not.toHaveBeenCalled()
    expect(target.insertText).toHaveBeenCalledWith('A1B2C3D4')
  })

  it('does nothing outside the raid ID page and never reads the clipboard', async () => {
    const target = makeTarget({ getURL: vi.fn(() => OTHER_PAGE) })
    const read = vi.fn(async () => 'A1B2C3D4')
    const result = await new RaidIdAutoPaster().tryPaste({
      target,
      readClipboardText: read,
    })
    expect(result).toBe('not-raid-page')
    expect(read).not.toHaveBeenCalled()
    expect(target.paste).not.toHaveBeenCalled()
  })

  it('does nothing for destroyed targets', async () => {
    const target = makeTarget({ isDestroyed: vi.fn(() => true) })
    const result = await new RaidIdAutoPaster().tryPaste({
      target,
      readClipboardText: async () => 'A1B2C3D4',
    })
    expect(result).toBe('destroyed')
    expect(target.paste).not.toHaveBeenCalled()
  })

  it('skips invalid or unreadable clipboard content', async () => {
    const target = makeTarget()
    const paster = new RaidIdAutoPaster()
    expect(
      await paster.tryPaste({ target, readClipboardText: async () => 'hello world' }),
    ).toBe('invalid-clipboard')
    expect(
      await paster.tryPaste({
        target,
        readClipboardText: async () => {
          throw new Error('clipboard unavailable')
        },
      }),
    ).toBe('invalid-clipboard')
    expect(
      await paster.tryPaste({
        target,
        readClipboardText: () => {
          throw new Error('sync failure')
        },
      }),
    ).toBe('invalid-clipboard')
    expect(target.paste).not.toHaveBeenCalled()
    expect(target.insertText).not.toHaveBeenCalled()
  })

  it('debounces rapid repeated clicks and allows pasting again after the cooldown', async () => {
    let now = 10_000
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => now)
    const params = { target, readClipboardText: async () => 'A1B2C3D4' }

    expect(await paster.tryPaste(params)).toBe('pasted')
    now += RAID_ID_PASTE_COOLDOWN_MS - 1
    expect(await paster.tryPaste(params)).toBe('cooldown')
    now += 1
    expect(await paster.tryPaste(params)).toBe('pasted')
    expect(target.paste).toHaveBeenCalledTimes(2)
  })

  it('does not start a cooldown when nothing was pasted', async () => {
    let now = 10_000
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => now)
    expect(
      await paster.tryPaste({ target, readClipboardText: async () => 'nope' }),
    ).toBe('invalid-clipboard')
    now += 10
    expect(
      await paster.tryPaste({ target, readClipboardText: async () => 'A1B2C3D4' }),
    ).toBe('pasted')
  })

  it('ignores a second click while the first clipboard read is still in flight', async () => {
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => 1000)
    let release: (value: string) => void = () => {}
    const slowRead = () =>
      new Promise<string>((resolve) => {
        release = resolve
      })

    const first = paster.tryPaste({ target, readClipboardText: slowRead })
    const second = await paster.tryPaste({
      target,
      readClipboardText: async () => 'A1B2C3D4',
    })
    expect(second).toBe('cooldown')

    release('A1B2C3D4')
    expect(await first).toBe('pasted')
    expect(target.paste).toHaveBeenCalledTimes(1)
  })

  it('aborts when the page navigates away while the clipboard is being read', async () => {
    let url = RAID_PAGE
    const target = makeTarget({ getURL: vi.fn(() => url) })
    const paster = new RaidIdAutoPaster(() => 1000)
    const result = await paster.tryPaste({
      target,
      readClipboardText: async () => {
        url = OTHER_PAGE
        return 'A1B2C3D4'
      },
    })
    expect(result).toBe('not-raid-page')
    expect(target.paste).not.toHaveBeenCalled()
    expect(target.insertText).not.toHaveBeenCalled()
  })

  it('aborts when the target is destroyed while the clipboard is being read', async () => {
    let destroyed = false
    const target = makeTarget({ isDestroyed: vi.fn(() => destroyed) })
    const paster = new RaidIdAutoPaster(() => 1000)
    const result = await paster.tryPaste({
      target,
      readClipboardText: async () => {
        destroyed = true
        return 'A1B2C3D4'
      },
    })
    expect(result).toBe('destroyed')
    expect(target.paste).not.toHaveBeenCalled()
  })

  it('reads the live clipboard atomically on every trigger so stale values are never reused', async () => {
    let now = 10_000
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => now)
    let clip = 'A1B2C3D4'
    const read = vi.fn(() => clip)

    expect(await paster.tryPaste({ target, readClipboardText: read })).toBe('pasted')
    expect(target.paste).toHaveBeenCalledTimes(1)

    now += RAID_ID_PASTE_COOLDOWN_MS
    clip = 'not-an-id'
    expect(await paster.tryPaste({ target, readClipboardText: read })).toBe('invalid-clipboard')
    expect(read).toHaveBeenCalledTimes(2)
    expect(target.paste).toHaveBeenCalledTimes(1)
  })

  it('normalizes whitespace-padded plain-text clipboards and falls back to native paste()', async () => {
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => 1000)
    const write = vi.fn()

    const result = await paster.tryPaste({
      target,
      readClipboardText: () => ' A1B2C3D4\r\n',
      writeClipboardText: write,
      canTrimClipboard: () => true,
    })

    expect(result).toBe('pasted')
    expect(write).toHaveBeenCalledWith('A1B2C3D4')
    expect(target.paste).toHaveBeenCalledTimes(1)
    expect(target.insertText).not.toHaveBeenCalled()
  })

  it('falls back to insertText when clipboard carries non-text formats or write fails', async () => {
    let now = 10_000
    const target1 = makeTarget()
    const paster = new RaidIdAutoPaster(() => now)
    const write = vi.fn()

    expect(
      await paster.tryPaste({
        target: target1,
        readClipboardText: () => ' A1B2C3D4 ',
        writeClipboardText: write,
        canTrimClipboard: () => false,
      }),
    ).toBe('pasted')
    expect(write).not.toHaveBeenCalled()
    expect(target1.paste).not.toHaveBeenCalled()
    expect(target1.insertText).toHaveBeenCalledWith('A1B2C3D4')

    now += RAID_ID_PASTE_COOLDOWN_MS
    const target2 = makeTarget()
    const throwingWrite = vi.fn(() => {
      throw new Error('clipboard busy')
    })
    expect(
      await paster.tryPaste({
        target: target2,
        readClipboardText: () => ' E5F6A7B8\n',
        writeClipboardText: throwingWrite,
        canTrimClipboard: () => true,
      }),
    ).toBe('pasted')
    expect(throwingWrite).toHaveBeenCalledWith('E5F6A7B8')
    expect(target2.paste).not.toHaveBeenCalled()
    expect(target2.insertText).toHaveBeenCalledWith('E5F6A7B8')
  })

  it('never rewrites a rich clipboard, and a throwing capability probe falls back to insertText', async () => {
    let now = 10_000
    const paster = new RaidIdAutoPaster(() => now)
    const write = vi.fn()

    // Rich clipboard (text/plain + text/html) reports it cannot be trimmed.
    const richTarget = makeTarget()
    expect(
      await paster.tryPaste({
        target: richTarget,
        readClipboardText: () => ' A1B2C3D4 ',
        writeClipboardText: write,
        canTrimClipboard: () => Promise.resolve(false),
      }),
    ).toBe('pasted')
    expect(write).not.toHaveBeenCalled()
    expect(richTarget.paste).not.toHaveBeenCalled()
    expect(richTarget.insertText).toHaveBeenCalledWith('A1B2C3D4')

    // A failing probe must not throw out of tryPaste and must not touch the clipboard.
    now += RAID_ID_PASTE_COOLDOWN_MS
    const probeFailureTarget = makeTarget()
    expect(
      await paster.tryPaste({
        target: probeFailureTarget,
        readClipboardText: () => ' E5F6A7B8 ',
        writeClipboardText: write,
        canTrimClipboard: () => {
          throw new Error('clipboard.read failed')
        },
      }),
    ).toBe('pasted')
    expect(write).not.toHaveBeenCalled()
    expect(probeFailureTarget.insertText).toHaveBeenCalledWith('E5F6A7B8')
  })

  it('re-validates the page after the async capability probe and skips the paste', async () => {
    const paster = new RaidIdAutoPaster(() => 10_000)
    const target = makeTarget()
    const write = vi.fn()

    // Page is still the raid route when the paste starts, then navigates during the probe.
    const urls = [RAID_PAGE, RAID_PAGE, OTHER_PAGE]
    let call = 0
    target.getURL = vi.fn(() => urls[Math.min(call++, urls.length - 1)])

    const result = await paster.tryPaste({
      target,
      readClipboardText: () => ' A1B2C3D4 ',
      writeClipboardText: write,
      canTrimClipboard: async () => false,
    })

    expect(result).toBe('not-raid-page')
    expect(target.paste).not.toHaveBeenCalled()
    expect(target.insertText).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('re-validates the page after the async clipboard write (success or failure) and skips pasting', async () => {
    const paster = new RaidIdAutoPaster(() => 10_000)
    const target = makeTarget()
    // Calls: initial guard (1), post-read (2), post-probe (3), post-write (4) -> navigated away during write.
    const urls = [RAID_PAGE, RAID_PAGE, RAID_PAGE, OTHER_PAGE]
    let call = 0
    target.getURL = vi.fn(() => urls[Math.min(call++, urls.length - 1)])
    const write = vi.fn(async () => {})

    const result = await paster.tryPaste({
      target,
      readClipboardText: () => ' A1B2C3D4 ',
      writeClipboardText: write,
      canTrimClipboard: async () => true,
    })

    expect(write).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledWith('A1B2C3D4')
    expect(result).toBe('not-raid-page')
    expect(target.paste).not.toHaveBeenCalled()
    expect(target.insertText).not.toHaveBeenCalled()

    // Same guard must hold if writeClipboardText rejects asynchronously while the page navigates.
    const failTarget = makeTarget()
    const failUrls = [RAID_PAGE, RAID_PAGE, RAID_PAGE, OTHER_PAGE]
    let failCall = 0
    failTarget.getURL = vi.fn(() => failUrls[Math.min(failCall++, failUrls.length - 1)])
    const failingWrite = vi.fn(async () => {
      throw new Error('clipboard locked')
    })

    const failResult = await paster.tryPaste({
      target: failTarget,
      readClipboardText: () => ' E5F6A7B8 ',
      writeClipboardText: failingWrite,
      canTrimClipboard: async () => true,
    })

    expect(failingWrite).toHaveBeenCalledTimes(1)
    expect(failResult).toBe('not-raid-page')
    expect(failTarget.paste).not.toHaveBeenCalled()
    expect(failTarget.insertText).not.toHaveBeenCalled()

    // Aborted attempts must not start a cooldown: the next click may paste immediately.
    const retryTarget = makeTarget()
    expect(await paster.tryPaste({ target: retryTarget, readClipboardText: () => 'A1B2C3D4' })).toBe(
      'pasted',
    )
  })

  it('deduplicates rapid focus/mousedown + click triggers within the cooldown window', async () => {
    let now = 10_000
    const target = makeTarget()
    const paster = new RaidIdAutoPaster(() => now)

    expect(await paster.tryPaste({ target, readClipboardText: () => 'A1B2C3D4' })).toBe('pasted')
    now += 80
    expect(await paster.tryPaste({ target, readClipboardText: () => 'A1B2C3D4' })).toBe('cooldown')
    expect(target.paste).toHaveBeenCalledTimes(1)
  })
})
