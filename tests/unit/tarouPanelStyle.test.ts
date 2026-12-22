import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import {
  attachTarouSidePanelNormalization,
  createTarouSidePanelStyleController,
  TAROU_SIDE_PANEL_BASE_CSS,
  TAROU_SIDE_PANEL_NORMALIZE_CSS,
} from '../../src/main/tarouPanelStyle'

function createFakeWebContents(initialUrl: string, destroyed = false) {
  let currentUrl = initialUrl
  let isDestroyedFlag = destroyed
  let keySeq = 0
  const handlers: Record<string, Array<() => void>> = {}
  const onceHandlers: Record<string, Array<() => void>> = {}
  const insertCSS = vi.fn().mockImplementation(async () => `css-key-${++keySeq}`)
  const removeInsertedCSS = vi.fn().mockResolvedValue(undefined)
  const setZoomFactor = vi.fn()
  const wc = {
    isDestroyed: () => isDestroyedFlag,
    getURL: () => currentUrl,
    setURL: (next: string) => {
      currentUrl = next
    },
    insertCSS,
    removeInsertedCSS,
    setZoomFactor,
    on: (event: string, cb: () => void) => {
      handlers[event] ??= []
      handlers[event].push(cb)
    },
    once: (event: string, cb: () => void) => {
      onceHandlers[event] ??= []
      onceHandlers[event].push(cb)
    },
    removeListener: (event: string, cb: () => void) => {
      if (handlers[event]) {
        handlers[event] = handlers[event].filter((fn) => fn !== cb)
      }
      if (onceHandlers[event]) {
        onceHandlers[event] = onceHandlers[event].filter((fn) => fn !== cb)
      }
    },
    emitDomReady: () => {
      for (const cb of [...(handlers['dom-ready'] ?? [])]) {
        cb()
      }
    },
    emitDestroyed: () => {
      isDestroyedFlag = true
      for (const cb of [...(handlers['destroyed'] ?? [])]) {
        cb()
      }
      const ones = [...(onceHandlers['destroyed'] ?? [])]
      onceHandlers['destroyed'] = []
      for (const cb of ones) {
        cb()
      }
    },
  }
  return wc as unknown as WebContents & {
    setURL: (next: string) => void
    insertCSS: typeof insertCSS
    removeInsertedCSS: typeof removeInsertedCSS
    setZoomFactor: typeof setZoomFactor
    emitDomReady: () => void
    emitDestroyed: () => void
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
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

  it('hot-swaps between 1:1 lock CSS and base-only CSS without reloading', async () => {
    const ctrl = createTarouSidePanelStyleController(false)
    const wc = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    ctrl.attach(wc)

    wc.emitDomReady()
    await flushMicrotasks()
    expect(wc.insertCSS).toHaveBeenNthCalledWith(1, TAROU_SIDE_PANEL_NORMALIZE_CSS, {
      cssOrigin: 'user',
    })
    expect(wc.removeInsertedCSS).not.toHaveBeenCalled()

    // Enable auto-scale: inserts base dark/overflow CSS first, then removes 1:1 lock sheet.
    ctrl.setAutoScaleEnabled(true)
    await flushMicrotasks()
    expect(ctrl.isAutoScaleEnabled()).toBe(true)
    expect(wc.insertCSS).toHaveBeenNthCalledWith(2, TAROU_SIDE_PANEL_BASE_CSS, {
      cssOrigin: 'user',
    })
    expect(TAROU_SIDE_PANEL_BASE_CSS).toContain('color-scheme: dark')
    expect(TAROU_SIDE_PANEL_BASE_CSS).not.toContain('transform: none')
    expect(wc.removeInsertedCSS).toHaveBeenNthCalledWith(1, 'css-key-1')

    // Disable auto-scale: re-inserts 1:1 lock sheet, then removes base-only sheet.
    ctrl.setAutoScaleEnabled(false)
    await flushMicrotasks()
    expect(ctrl.isAutoScaleEnabled()).toBe(false)
    expect(wc.insertCSS).toHaveBeenNthCalledWith(3, TAROU_SIDE_PANEL_NORMALIZE_CSS, {
      cssOrigin: 'user',
    })
    expect(wc.removeInsertedCSS).toHaveBeenNthCalledWith(2, 'css-key-2')
  })

  it('handles WindowPanel redirect from popup/main.html to sidePanel/main.html', async () => {
    const ctrl = createTarouSidePanelStyleController(true)
    const wc = createFakeWebContents('chrome-extension://abc/src/views/popup/main.html?WindowPanel1')
    ctrl.attach(wc)

    // Initial redirect stub is skipped.
    wc.emitDomReady()
    await flushMicrotasks()
    expect(wc.insertCSS).not.toHaveBeenCalled()

    // After WindowPanel redirects into sidePanel/main.html, base-only CSS is injected.
    wc.setURL('chrome-extension://abc/src/views/sidePanel/main.html?1')
    wc.emitDomReady()
    await flushMicrotasks()
    expect(wc.setZoomFactor).toHaveBeenCalledWith(1)
    expect(wc.insertCSS).toHaveBeenCalledWith(TAROU_SIDE_PANEL_BASE_CSS, { cssOrigin: 'user' })

    // Live toggle to 1:1 lock applies to the redirected WindowPanel too.
    ctrl.setAutoScaleEnabled(false)
    await flushMicrotasks()
    expect(wc.insertCSS).toHaveBeenLastCalledWith(TAROU_SIDE_PANEL_NORMALIZE_CSS, {
      cssOrigin: 'user',
    })
    expect(wc.removeInsertedCSS).toHaveBeenCalledWith('css-key-1')
  })

  it('cleans up superseded CSS keys when toggled rapidly before insertCSS resolves', async () => {
    const ctrl = createTarouSidePanelStyleController(false)
    const wc = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    const resolvers: Array<(key: string) => void> = []
    wc.insertCSS.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvers.push(resolve)
        }),
    )

    ctrl.attach(wc)
    wc.emitDomReady()
    expect(resolvers).toHaveLength(1)
    resolvers[0]('lock-initial')
    await flushMicrotasks()

    // Toggle true then back to false before the intermediate insertCSS resolves.
    ctrl.setAutoScaleEnabled(true)
    ctrl.setAutoScaleEnabled(false)
    // Back to already-active locked mode: invalidates the in-flight insert without redundant re-insert.
    expect(resolvers).toHaveLength(2)

    // Stale intermediate insert resolves: must be removed without removing lock-initial.
    resolvers[1]('stale-base')
    await flushMicrotasks()
    expect(wc.removeInsertedCSS).toHaveBeenCalledWith('stale-base')
    expect(wc.removeInsertedCSS).not.toHaveBeenCalledWith('lock-initial')

    // Also verify toggling before initial dom-ready insert resolves cleans up the stale initial key.
    const wc2 = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    const resolvers2: Array<(key: string) => void> = []
    wc2.insertCSS.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvers2.push(resolve)
        }),
    )
    ctrl.attach(wc2)
    wc2.emitDomReady()
    ctrl.setAutoScaleEnabled(true)
    expect(resolvers2).toHaveLength(2)
    resolvers2[0]('stale-initial-lock')
    resolvers2[1]('final-base')
    await flushMicrotasks()
    expect(wc2.removeInsertedCSS).toHaveBeenCalledWith('stale-initial-lock')
    expect(wc2.removeInsertedCSS).not.toHaveBeenCalledWith('final-base')
  })

  it('stops tracking destroyed webContents and supports dispose', async () => {
    const ctrl = createTarouSidePanelStyleController(false)
    const wc = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    ctrl.attach(wc)
    wc.emitDomReady()
    await flushMicrotasks()

    wc.emitDestroyed()
    ctrl.setAutoScaleEnabled(true)
    await flushMicrotasks()
    expect(wc.insertCSS).toHaveBeenCalledTimes(1)

    const wc2 = createFakeWebContents('chrome-extension://abc/src/views/sidePanel/main.html')
    ctrl.attach(wc2)
    ctrl.dispose()
    wc2.emitDomReady()
    await flushMicrotasks()
    expect(wc2.insertCSS).not.toHaveBeenCalled()
  })
})
