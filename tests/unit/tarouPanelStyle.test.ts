import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import {
  attachTarouSidePanelNormalization,
  TAROU_SIDE_PANEL_NORMALIZE_CSS,
} from '../../src/main/tarouPanelStyle'

function createFakeWebContents(url: string, destroyed = false) {
  const handlers: Record<string, Array<() => void>> = {}
  const insertCSS = vi.fn().mockResolvedValue('css-key')
  const setZoomFactor = vi.fn()
  const wc = {
    isDestroyed: () => destroyed,
    getURL: () => url,
    insertCSS,
    setZoomFactor,
    on: (event: string, cb: () => void) => {
      handlers[event] ??= []
      handlers[event].push(cb)
    },
    emitDomReady: () => {
      for (const cb of handlers['dom-ready'] ?? []) {
        cb()
      }
    },
  }
  return wc as unknown as WebContents & {
    insertCSS: typeof insertCSS
    setZoomFactor: typeof setZoomFactor
    emitDomReady: () => void
  }
}

describe('tarouPanelStyle', () => {
  it('applies dark color-scheme and 1:1 scale override on Tarou sidePanel dom-ready', () => {
    const wc = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    attachTarouSidePanelNormalization(wc)
    wc.emitDomReady()

    expect(wc.setZoomFactor).toHaveBeenCalledWith(1)
    expect(wc.insertCSS).toHaveBeenCalledWith(TAROU_SIDE_PANEL_NORMALIZE_CSS, {
      cssOrigin: 'user',
    })
    expect(TAROU_SIDE_PANEL_NORMALIZE_CSS).toContain('@media (min-width: 360px)')
    expect(TAROU_SIDE_PANEL_NORMALIZE_CSS).toContain('transform: none !important')
    expect(TAROU_SIDE_PANEL_NORMALIZE_CSS).toContain('color-scheme: dark')
  })

  it('skips non-sidePanel extension pages', () => {
    const wc = createFakeWebContents('chrome-extension://abc/src/views/options/main.html')
    attachTarouSidePanelNormalization(wc)
    wc.emitDomReady()

    expect(wc.setZoomFactor).not.toHaveBeenCalled()
    expect(wc.insertCSS).not.toHaveBeenCalled()
  })
})
