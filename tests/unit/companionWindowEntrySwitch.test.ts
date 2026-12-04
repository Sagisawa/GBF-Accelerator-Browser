import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  BaseWindow: class {},
  BrowserWindow: class {},
  Menu: { buildFromTemplate: vi.fn() },
  View: class {},
  WebContentsView: class {},
  clipboard: { writeText: vi.fn() },
  screen: { getDisplayMatching: vi.fn() },
}))

import { resolveCompanionEntryReloadAction } from '@main/companionWindow'

describe('resolveCompanionEntryReloadAction', () => {
  it('reloads in place for same-origin web <-> gree switches on game.granbluefantasy.jp', () => {
    expect(
      resolveCompanionEntryReloadAction('https://game.granbluefantasy.jp/#quest/assist', 'gree'),
    ).toEqual({ kind: 'reload' })
    expect(
      resolveCompanionEntryReloadAction('https://game.granbluefantasy.jp/#quest/assist', 'web'),
    ).toEqual({ kind: 'reload' })
  })

  it('navigates across origins while preserving route/hash for steam <-> gree switches', () => {
    expect(
      resolveCompanionEntryReloadAction(
        'https://steam.granbluefantasy.com/#quest/assist?foo=1',
        'gree',
      ),
    ).toEqual({
      kind: 'navigate',
      url: 'https://game.granbluefantasy.jp/#quest/assist?foo=1',
    })

    expect(
      resolveCompanionEntryReloadAction('https://game.granbluefantasy.jp/#quest/assist', 'steam'),
    ).toEqual({
      kind: 'navigate',
      url: 'https://steam.granbluefantasy.com/#quest/assist',
    })
  })

  it('returns none for non-GBF auth/external URLs or invalid/empty URLs', () => {
    expect(resolveCompanionEntryReloadAction('https://id.gree.net/login/entry', 'gree')).toEqual({
      kind: 'none',
    })
    expect(resolveCompanionEntryReloadAction('https://example.com/', 'web')).toEqual({
      kind: 'none',
    })
    expect(resolveCompanionEntryReloadAction('', 'gree')).toEqual({ kind: 'none' })
    expect(resolveCompanionEntryReloadAction('not-a-url', 'gree')).toEqual({ kind: 'none' })
  })
})
