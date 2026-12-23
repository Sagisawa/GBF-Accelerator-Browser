import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface MockObserverRecord {
  target: unknown
  options: MutationObserverInit | undefined
  callback: MutationCallback
  disconnected: boolean
}

function createFakeRect(left: number, width: number, top = 0, height = 600): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect
}

describe('gamePreload', () => {
  const originalGlobals: Record<string, PropertyDescriptor | undefined> = {}
  const trackedKeys = ['window', 'document', 'MutationObserver', 'ResizeObserver', 'Node']

  beforeEach(() => {
    vi.resetModules()
    for (const key of trackedKeys) {
      originalGlobals[key] = Object.getOwnPropertyDescriptor(globalThis, key)
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    for (const key of trackedKeys) {
      const desc = originalGlobals[key]
      if (desc) {
        Object.defineProperty(globalThis, key, desc)
      } else {
        delete (globalThis as Record<string, unknown>)[key]
      }
    }
  })

  it('obeys P0 zero-mutation and sandbox single-file constraints', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/preload/gamePreload.ts'), 'utf8')
    expect(src).not.toMatch(/contextBridge/)
    expect(src).not.toMatch(/exposeInMainWorld/)
    expect(src).not.toMatch(/\.(createElement|appendChild|insertBefore|removeChild|setAttribute|replaceWith)\s*\(/)
    // Only type import from @shared/types and electron ipcRenderer
    const runtimeImports = src
      .split(/\r?\n/)
      .filter((line) => /^\s*import\s+(?!type\b)/.test(line))
    expect(runtimeImports).toEqual(["import { ipcRenderer } from 'electron'"])
  })

  it('coalesces multiple triggers per frame via rAF, skips idle modal scans, and disconnects head observer once settled', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const mutationRecords: MockObserverRecord[] = []
    const resizeCallbacks: Array<{ target: unknown; cb: ResizeObserverCallback }> = []
    const docListeners = new Map<string, EventListener[]>()
    const winListeners = new Map<string, EventListener[]>()

    const submenuClasses = new Set<string>()
    let bodyChildren: Array<{
      tagName: string
      contains: (el: unknown) => boolean
      querySelector: (sel: string) => unknown
      getBoundingClientRect: () => DOMRect
      _style?: { display?: string; visibility?: string }
    }> = []

    const containerEl = {
      id: 'mobage-game-container',
      tagName: 'DIV',
      style: { zoom: '1.5' },
      parentElement: null as unknown,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(64, 480),
    }
    const wrapperEl = {
      id: 'wrapper',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(64, 480),
    }
    const submenuEl = {
      id: 'submenu',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      classList: {
        contains: (name: string) => submenuClasses.has(name),
      },
      getBoundingClientRect: () => createFakeRect(544, submenuClasses.has('open') ? 384 : 64),
    }
    const naviEl = {
      id: 'cnt-submenu-navi-vertical',
      tagName: 'DIV',
      style: {},
      parentElement: submenuEl,
      getBoundingClientRect: () => createFakeRect(544, 96),
    }
    const headEl = { tagName: 'HEAD' }
    const bodyEl = {
      tagName: 'BODY',
      parentElement: null as unknown,
      get children() {
        return bodyChildren
      },
    }
    const docEl = { tagName: 'HTML', parentElement: null }
    containerEl.parentElement = bodyEl

    const querySelectorSpy = vi.fn((selector: string) => {
      if (selector === '.__mobage_popup_wrapper') {
        return bodyChildren.find((c) => c.tagName === 'POPUP') ?? null
      }
      return null
    })

    const mockDocument = {
      hidden: false,
      head: headEl,
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'mobage-game-container') return containerEl
        if (id === 'wrapper') return wrapperEl
        if (id === 'submenu') return submenuEl
        if (id === 'cnt-submenu-navi-vertical') return naviEl
        return null
      },
      querySelector: querySelectorSpy,
      addEventListener: (type: string, cb: EventListener) => {
        const list = docListeners.get(type) ?? []
        list.push(cb)
        docListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '#mypage' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn((el: { _style?: { display?: string; visibility?: string } }) => ({
        zoom: '1',
        display: el?._style?.display ?? 'block',
        visibility: el?._style?.visibility ?? 'visible',
      })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      private record: MockObserverRecord
      constructor(cb: MutationCallback) {
        this.record = { target: null, options: undefined, callback: cb, disconnected: false }
        mutationRecords.push(this.record)
      }
      observe(target: unknown, options?: MutationObserverInit) {
        this.record.target = target
        this.record.options = options
      }
      disconnect() {
        this.record.disconnected = true
      }
    }

    class MockResizeObserver {
      private cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: unknown) {
        resizeCallbacks.push({ target, cb: this.cb })
      }
      disconnect() {}
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'ResizeObserver', {
      value: MockResizeObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // Initial scheduleSync queues 1 rAF (not synchronous microtask flood)
    expect(mockWindow.requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(sentMessages).toHaveLength(0)

    // Flush first rAF -> attaches observers & emits initial GamePageMetrics
    rafQueue.shift()!(16)
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]).toEqual({
      channel: 'game:metricsChanged',
      payload: {
        hasGameColumn: true,
        hasMobageBar: true,
        leftOffsetPx: 64,
        gameWidthPx: 480,
        hasSubmenu: true,
        submenuOpen: false,
        submenuWidthPx: 96,
        hasModalOverlay: false,
        zoom: 1.5,
        scrollX: 0,
      },
    })
    // Head observer was never needed because container & submenu were already settled
    const headObservers = mutationRecords.filter((r) => r.target === headEl)
    expect(headObservers.every((r) => r.disconnected)).toBe(true)

    const initialModalQueryCount = querySelectorSpy.mock.calls.length
    expect(initialModalQueryCount).toBe(1)

    // Trigger multiple attribute + resize events in the same frame -> coalesced into 1 rAF
    submenuClasses.add('open')
    const submenuAttrObs = mutationRecords.find((r) => r.target === submenuEl)!
    const wrapperResizeObs = resizeCallbacks.find((r) => r.target === wrapperEl)!
    const bodyObs = mutationRecords.find((r) => r.target === bodyEl)!
    submenuAttrObs.callback([], {} as MutationObserver)
    wrapperResizeObs.cb([], {} as ResizeObserver)
    bodyObs.callback(
      [{ type: 'attributes' } as unknown as MutationRecord],
      {} as MutationObserver,
    )

    expect(rafQueue).toHaveLength(1)
    rafQueue.shift()!(32)

    // Emitted updated submenuOpen=true WITHOUT re-running detectModalOverlay()
    expect(sentMessages).toHaveLength(2)
    expect((sentMessages[1].payload as { submenuOpen: boolean }).submenuOpen).toBe(true)
    expect(querySelectorSpy.mock.calls.length).toBe(initialModalQueryCount)

    // Now simulate a document.body childList mutation adding a modal iframe
    const modalIframe = {
      tagName: 'IFRAME',
      getBoundingClientRect: () => createFakeRect(100, 500, 80, 400),
    }
    bodyChildren = [
      {
        tagName: 'DIV',
        contains: () => false,
        querySelector: (sel: string) => (sel === 'iframe' ? modalIframe : null),
        getBoundingClientRect: () => createFakeRect(100, 500, 80, 400),
      },
    ]
    bodyObs.callback(
      [{ type: 'childList' } as unknown as MutationRecord],
      {} as MutationObserver,
    )
    expect(rafQueue).toHaveLength(1)
    rafQueue.shift()!(48)

    expect(querySelectorSpy.mock.calls.length).toBe(initialModalQueryCount + 1)
    expect(sentMessages).toHaveLength(3)
    expect((sentMessages[2].payload as { hasModalOverlay: boolean }).hasModalOverlay).toBe(true)
  })

  it('does not resurrect bootstrap subtree observer after the 3s load timeout on non-game pages', async () => {
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: vi.fn(),
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const mutationRecords: MockObserverRecord[] = []
    const winListeners = new Map<string, EventListener[]>()
    const scheduledTimeouts: Array<{ delay: number; cb: () => void }> = []

    const docEl = { tagName: 'HTML', parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const headEl = { tagName: 'HEAD', parentElement: docEl }

    const mockDocument = {
      hidden: false,
      head: headEl,
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: () => null,
      querySelector: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'connect.mobage.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((cb: () => void, delay = 0) => {
        scheduledTimeouts.push({ delay, cb })
        return scheduledTimeouts.length
      }),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      private record: MockObserverRecord
      constructor(cb: MutationCallback) {
        this.record = { target: null, options: undefined, callback: cb, disconnected: false }
        mutationRecords.push(this.record)
      }
      observe(target: unknown, options?: MutationObserverInit) {
        this.record.target = target
        this.record.options = options
      }
      disconnect() {
        this.record.disconnected = true
      }
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // Initial bootstrap subtree observer is active before load settles
    expect(mutationRecords.some((r) => r.target === docEl && r.options?.subtree === true && !r.disconnected)).toBe(true)

    for (const cb of winListeners.get('load') ?? []) {
      cb({} as Event)
    }

    const timeout3s = scheduledTimeouts.find((t) => t.delay === 3000)
    expect(timeout3s).toBeDefined()
    timeout3s!.cb()

    while (rafQueue.length > 0) {
      rafQueue.shift()!(16)
    }

    // Trigger resize after 3s timeout: subtree bootstrap observer must stay permanently disconnected
    for (const cb of winListeners.get('resize') ?? []) {
      cb({} as Event)
    }
    while (rafQueue.length > 0) {
      rafQueue.shift()!(32)
    }

    const subtreeObservers = mutationRecords.filter((r) => r.target === docEl && r.options?.subtree === true)
    expect(subtreeObservers.length).toBeGreaterThanOrEqual(1)
    expect(subtreeObservers.every((r) => r.disconnected)).toBe(true)
  })

  it('keeps observers attached when pagehide enters bfcache but tears down on real unload', async () => {
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: vi.fn(),
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const mutationRecords: MockObserverRecord[] = []
    const winListeners = new Map<string, EventListener[]>()

    const docEl = { tagName: 'HTML', parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const headEl = { tagName: 'HEAD', parentElement: docEl }

    const mockDocument = {
      hidden: false,
      head: headEl,
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: () => null,
      querySelector: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      private record: MockObserverRecord
      constructor(cb: MutationCallback) {
        this.record = { target: null, options: undefined, callback: cb, disconnected: false }
        mutationRecords.push(this.record)
      }
      observe(target: unknown, options?: MutationObserverInit) {
        this.record.target = target
        this.record.options = options
      }
      disconnect() {
        this.record.disconnected = true
      }
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    const pagehide = winListeners.get('pagehide') ?? []
    expect(pagehide).toHaveLength(1)

    // bfcache: the page is restored later, so observers must stay attached.
    pagehide[0]!({ persisted: true } as unknown as Event)
    expect(mutationRecords.some((r) => r.disconnected)).toBe(false)

    // Real unload: every observer is torn down and no subtree observer survives.
    pagehide[0]!({ persisted: false } as unknown as Event)
    const subtreeObservers = mutationRecords.filter(
      (r) => r.target === docEl && r.options?.subtree === true,
    )
    expect(subtreeObservers.length).toBeGreaterThanOrEqual(1)
    expect(subtreeObservers.every((r) => r.disconnected)).toBe(true)
  })

  it('does not re-schedule requestAnimationFrame inside flushSync when container+submenu exist without wrapper', async () => {
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: vi.fn(),
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const docListeners = new Map<string, EventListener[]>()
    const winListeners = new Map<string, EventListener[]>()
    const clearedTimeouts: number[] = []
    let nextTimerId = 1
    let fallbackTimerId = -1

    const docEl = { tagName: 'HTML', parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const headEl = { tagName: 'HEAD', parentElement: docEl }
    const containerEl = {
      tagName: 'DIV',
      id: 'mobage-game-container',
      parentElement: bodyEl,
      getBoundingClientRect: () => ({ left: 64, top: 0, width: 480, height: 800 }),
    }
    const submenuEl = {
      tagName: 'DIV',
      id: 'submenu',
      parentElement: bodyEl,
      classList: { contains: () => false },
      getBoundingClientRect: () => ({ left: 544, top: 0, width: 64, height: 800 }),
    }

    const mockDocument = {
      hidden: false,
      readyState: 'interactive',
      head: headEl,
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'mobage-game-container') return containerEl
        if (id === 'submenu') return submenuEl
        return null
      },
      querySelector: () => null,
      addEventListener: (type: string, cb: EventListener) => {
        const list = docListeners.get(type) ?? []
        list.push(cb)
        docListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((_cb: () => void, delay = 0) => {
        const id = nextTimerId++
        if (delay === 10_000) fallbackTimerId = id
        return id
      }),
      clearTimeout: vi.fn((id: number) => {
        clearedTimeouts.push(id)
      }),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      observe() {}
      disconnect() {}
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // Trigger one resize -> schedules a single flushSync via rAF while #wrapper is absent.
    const resizeListeners = winListeners.get('resize') ?? []
    expect(resizeListeners.length).toBeGreaterThanOrEqual(1)
    resizeListeners[0]!(new Event('resize'))
    expect(rafQueue).toHaveLength(1)

    // Draining that rAF must settle the fallback timer WITHOUT queueing another rAF (no 60fps loop).
    const firstFlush = rafQueue.shift()!
    firstFlush(16)
    expect(rafQueue).toHaveLength(0)
    expect(fallbackTimerId).toBeGreaterThan(0)
    expect(clearedTimeouts).toContain(fallbackTimerId)
  })

  it('detaches the startup subtree observer on the 10s fallback when load never fires', async () => {
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: vi.fn(),
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const mutationRecords: MockObserverRecord[] = []
    const scheduledTimeouts: Array<{ delay: number; cb: () => void }> = []

    const docEl = { tagName: 'HTML', parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const headEl = { tagName: 'HEAD', parentElement: docEl }

    const mockDocument = {
      hidden: false,
      head: headEl,
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: () => null,
      querySelector: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((cb: () => void, delay = 0) => {
        scheduledTimeouts.push({ delay, cb })
        return scheduledTimeouts.length
      }),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      private record: MockObserverRecord
      constructor(cb: MutationCallback) {
        this.record = { target: null, options: undefined, callback: cb, disconnected: false }
        mutationRecords.push(this.record)
      }
      observe(target: unknown, options?: MutationObserverInit) {
        this.record.target = target
        this.record.options = options
      }
      disconnect() {
        this.record.disconnected = true
      }
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // No `load` event: a blocked sub-resource stalls it indefinitely.
    const subtreeObservers = mutationRecords.filter(
      (r) => r.target === docEl && r.options?.subtree === true,
    )
    expect(subtreeObservers.length).toBeGreaterThanOrEqual(1)
    expect(subtreeObservers.some((r) => !r.disconnected)).toBe(true)

    const fallback = scheduledTimeouts.find((t) => t.delay === 10_000)
    expect(fallback).toBeDefined()
    fallback!.cb()

    // The unconditional fallback must leave zero subtree observers attached to the document.
    expect(subtreeObservers.every((r) => r.disconnected)).toBe(true)
    const headObservers = mutationRecords.filter((r) => r.target === headEl)
    expect(headObservers.every((r) => r.disconnected)).toBe(true)
  })

  it('suppresses premature 320px container fallback while document.readyState is loading and emits once layout settles', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const docListeners = new Map<string, EventListener[]>()
    let readyState: DocumentReadyState = 'loading'
    let wrapperWidth = 0

    const containerEl = {
      id: 'mobage-game-container',
      tagName: 'DIV',
      style: { zoom: '' },
      parentElement: null as unknown,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, 0),
    }
    const wrapperEl = {
      id: 'wrapper',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, wrapperWidth),
    }
    const docEl = { tagName: 'HTML', parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    containerEl.parentElement = bodyEl

    const mockDocument = {
      hidden: false,
      get readyState() {
        return readyState
      },
      head: { tagName: 'HEAD' },
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'mobage-game-container') return containerEl
        if (id === 'wrapper') return wrapperEl
        return null
      },
      querySelector: () => null,
      addEventListener: (type: string, cb: EventListener) => {
        const list = docListeners.get(type) ?? []
        list.push(cb)
        docListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '#mypage' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      observe() {}
      disconnect() {}
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // First frame while document.readyState === 'loading' and #wrapper has 0 width: must NOT emit 320px fallback
    rafQueue.shift()!(16)
    expect(sentMessages).toHaveLength(0)

    // Once DOMContentLoaded fires and GBF zoom is applied, emit the real zoomed width
    readyState = 'interactive'
    containerEl.style.zoom = '1.96'
    wrapperWidth = 627
    for (const cb of docListeners.get('DOMContentLoaded') ?? []) {
      cb({} as Event)
    }

    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]).toEqual({
      channel: 'game:metricsChanged',
      payload: expect.objectContaining({
        hasGameColumn: true,
        gameWidthPx: 627,
        zoom: 1.96,
      }),
    })
  })

  it('reads documentElement zoom and settles observers in GREE SP layout without #submenu', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const docListeners = new Map<string, EventListener[]>()
    const winListeners = new Map<string, EventListener[]>()
    const timeouts: Array<{ cb: () => void; delay: number }> = []
    const observerRecords: Array<{ target: unknown; disconnected: boolean }> = []

    const docEl = { tagName: 'HTML', style: { zoom: '1.2875' }, parentElement: null }
    const bodyEl = { tagName: 'BODY', style: {}, parentElement: docEl, children: [] }
    const containerEl = {
      id: 'gree-game-container',
      tagName: 'DIV',
      style: { zoom: '1' },
      parentElement: bodyEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, 412),
    }
    const wrapperEl = {
      id: 'wrapper',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, 412),
    }

    const mockDocument = {
      hidden: false,
      readyState: 'complete',
      head: { tagName: 'HEAD' },
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'gree-game-container') return containerEl
        if (id === 'wrapper') return wrapperEl
        return null
      },
      querySelector: () => null,
      addEventListener: (type: string, cb: EventListener) => {
        const list = docListeners.get(type) ?? []
        list.push(cb)
        docListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '#mypage' },
      scrollX: 0,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((cb: () => void, delay = 0) => {
        timeouts.push({ cb, delay })
        return timeouts.length
      }),
      clearTimeout: vi.fn(),
      getComputedStyle: vi.fn((el: { style?: { zoom?: string } }) => ({
        zoom: el?.style?.zoom || '1',
        display: 'block',
        visibility: 'visible',
      })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      private record = { target: null as unknown, disconnected: false }
      observe(target: unknown) {
        this.record.target = target
        observerRecords.push(this.record)
      }
      disconnect() {
        this.record.disconnected = true
      }
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    for (const cb of winListeners.get('load') ?? []) {
      cb({} as Event)
    }
    while (rafQueue.length > 0) {
      rafQueue.shift()!(16)
    }

    expect(sentMessages[0]).toEqual({
      channel: 'game:metricsChanged',
      payload: expect.objectContaining({
        hasGameColumn: true,
        hasMobageBar: false,
        leftOffsetPx: 0,
        gameWidthPx: 412,
        hasSubmenu: false,
        zoom: 1.2875,
      }),
    })

    // Fire the 3000ms post-load settle timer and flush the resulting rAF
    for (const t of timeouts.filter((item) => item.delay === 3000)) {
      t.cb()
    }
    while (rafQueue.length > 0) {
      rafQueue.shift()!(16)
    }

    // Bootstrap subtree observer on documentElement must now be disconnected without needing #submenu
    const bootstrapRec = observerRecords.find((r) => r.target === docEl)
    expect(bootstrapRec?.disconnected).toBe(true)

    // Subsequent hashchange uses the settled short delays [80, 300], not the unsettled 5-tier timers
    timeouts.length = 0
    for (const cb of winListeners.get('hashchange') ?? []) {
      cb({} as Event)
    }
    expect(timeouts.map((t) => t.delay)).toEqual([80, 300])
  })

  it('forwards trusted middle and side mousedown buttons with modifier flags via bookmark:mouseInput', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const winListeners = new Map<string, EventListener[]>()
    const mockDocument = {
      hidden: false,
      head: null,
      body: null,
      documentElement: null,
      activeElement: null,
      getElementById: () => null,
      querySelector: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }
    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '#mypage' },
      scrollX: 0,
      requestAnimationFrame: vi.fn(() => 1),
      setTimeout: vi.fn(() => 1),
      clearTimeout: vi.fn(),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')
    sentMessages.length = 0

    const mousedownHandlers = winListeners.get('mousedown') ?? []
    expect(mousedownHandlers.length).toBeGreaterThan(0)

    const fireMouseDown = (event: Partial<MouseEvent>) => {
      for (const handler of mousedownHandlers) {
        handler(event as MouseEvent)
      }
    }

    // Untrusted and primary left click are ignored
    fireMouseDown({ isTrusted: false, button: 1, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })
    fireMouseDown({ isTrusted: true, button: 0, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })
    expect(sentMessages.filter((m) => m.channel === 'bookmark:mouseInput')).toEqual([])

    // Trusted middle (1), lower side (3), and upper side (4) forward exact modifier flags
    fireMouseDown({ isTrusted: true, button: 1, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false })
    fireMouseDown({ isTrusted: true, button: 3, ctrlKey: false, altKey: true, shiftKey: false, metaKey: false })
    fireMouseDown({ isTrusted: true, button: 4, ctrlKey: false, altKey: false, shiftKey: true, metaKey: true })

    expect(sentMessages.filter((m) => m.channel === 'bookmark:mouseInput')).toEqual([
      {
        channel: 'bookmark:mouseInput',
        payload: { button: 1, ctrlKey: true, altKey: false, shiftKey: false, metaKey: false },
      },
      {
        channel: 'bookmark:mouseInput',
        payload: { button: 3, ctrlKey: false, altKey: true, shiftKey: false, metaKey: false },
      },
      {
        channel: 'bookmark:mouseInput',
        payload: { button: 4, ctrlKey: false, altKey: false, shiftKey: true, metaKey: true },
      },
    ])
  })

  it('ignores non-game granbluefantasy.com hosts (such as minigame.granbluefantasy.com) while still observing steam.granbluefantasy.com', async () => {
    const runForHost = async (hostname: string) => {
      vi.resetModules()
      const sentMessages: Array<{ channel: string; payload: unknown }> = []
      vi.doMock('electron', () => ({
        ipcRenderer: {
          send: (channel: string, payload: unknown) => {
            sentMessages.push({ channel, payload })
          },
        },
      }))

      const rafQueue: FrameRequestCallback[] = []
      const mutationRecords: MockObserverRecord[] = []
      const containerEl = {
        id: 'mobage-game-container',
        tagName: 'DIV',
        style: { zoom: '1.5' },
        parentElement: null as unknown,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(400, 480),
      }
      const wrapperEl = {
        id: 'wrapper',
        tagName: 'DIV',
        style: {},
        parentElement: containerEl,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(400, 480),
      }
      const bodyEl = { tagName: 'BODY', parentElement: null as unknown, children: [] }
      const docEl = { tagName: 'HTML', parentElement: null }
      containerEl.parentElement = bodyEl

      const mockDocument = {
        hidden: false,
        head: { tagName: 'HEAD' },
        body: bodyEl,
        documentElement: docEl,
        activeElement: null,
        getElementById: (id: string) => {
          if (id === 'mobage-game-container') return containerEl
          if (id === 'wrapper') return wrapperEl
          return null
        },
        querySelector: () => null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const mockWindow = {
        location: { hostname, protocol: 'https:', hash: '' },
        scrollX: 0,
        requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
          rafQueue.push(cb)
          return rafQueue.length
        }),
        setTimeout: vi.fn(() => 1),
        clearTimeout: vi.fn(),
        getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }

      class MockMutationObserver {
        private record: MockObserverRecord
        constructor(cb: MutationCallback) {
          this.record = { target: null, options: undefined, callback: cb, disconnected: false }
          mutationRecords.push(this.record)
        }
        observe(target: unknown, options?: MutationObserverInit) {
          this.record.target = target
          this.record.options = options
        }
        disconnect() {
          this.record.disconnected = true
        }
      }

      Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
      Object.defineProperty(globalThis, 'MutationObserver', {
        value: MockMutationObserver,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

      await import('../../src/preload/gamePreload')
      while (rafQueue.length > 0) {
        rafQueue.shift()!(16)
      }
      return {
        metricsMessages: sentMessages.filter((m) => m.channel === 'game:metricsChanged'),
        observerCount: mutationRecords.length,
      }
    }

    const minigameResult = await runForHost('minigame.granbluefantasy.com')
    expect(minigameResult.metricsMessages).toEqual([])
    expect(minigameResult.observerCount).toBe(0)

    const rootComResult = await runForHost('granbluefantasy.com')
    expect(rootComResult.metricsMessages).toEqual([])
    expect(rootComResult.observerCount).toBe(0)

    const steamResult = await runForHost('steam.granbluefantasy.com')
    expect(steamResult.metricsMessages).toHaveLength(1)
    expect(steamResult.metricsMessages[0]?.payload).toMatchObject({
      hasGameColumn: true,
      gameWidthPx: 480,
    })
  })

  it('suppresses transient unstyled full-viewport column width across interactive and load until CSS settles', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const docListeners = new Map<string, EventListener[]>()
    const winListeners = new Map<string, EventListener[]>()
    const resizeCallbacks: Array<{ target: unknown; callback: ResizeObserverCallback }> = []
    const scheduledTimers = new Map<number, { cb: () => void; delay: number; cleared: boolean }>()
    let nextTimerId = 1

    let readyState: DocumentReadyState = 'interactive'
    let wrapperWidth = 0

    const docEl = { tagName: 'HTML', clientWidth: 1265, parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const containerEl = {
      id: 'mobage-game-container',
      tagName: 'DIV',
      style: { zoom: '' },
      parentElement: bodyEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, 0),
    }
    const wrapperEl = {
      id: 'wrapper',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, wrapperWidth),
    }

    const mockDocument = {
      hidden: false,
      get readyState() {
        return readyState
      },
      head: { tagName: 'HEAD' },
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'mobage-game-container') return containerEl
        if (id === 'wrapper') return wrapperEl
        return null
      },
      querySelector: () => null,
      addEventListener: (type: string, cb: EventListener) => {
        const list = docListeners.get(type) ?? []
        list.push(cb)
        docListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      innerWidth: 1280,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((cb: () => void, delay = 0) => {
        const id = nextTimerId++
        scheduledTimers.set(id, { cb, delay, cleared: false })
        return id
      }),
      clearTimeout: vi.fn((id: number) => {
        const entry = scheduledTimers.get(id)
        if (entry) entry.cleared = true
      }),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: (type: string, cb: EventListener) => {
        const list = winListeners.get(type) ?? []
        list.push(cb)
        winListeners.set(type, list)
      },
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      observe() {}
      disconnect() {}
    }

    class MockResizeObserver {
      private cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: Element) {
        resizeCallbacks.push({ target, callback: this.cb })
      }
      disconnect() {}
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'ResizeObserver', {
      value: MockResizeObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // 1. Interactive frame before #wrapper has width: emits 320px container fallback
    rafQueue.shift()!(16)
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]?.payload).toMatchObject({ hasGameColumn: true, gameWidthPx: 320 })

    // 2. Unstyled #wrapper expands to full viewport width (1265px) before CSS applies
    wrapperWidth = 1265
    const wrapperResize = resizeCallbacks.find((r) => r.target === wrapperEl)
    expect(wrapperResize).toBeDefined()
    wrapperResize!.callback([], {} as ResizeObserver)
    while (rafQueue.length > 0) rafQueue.shift()!(32)

    expect(sentMessages).toHaveLength(1)
    const preLoadTimer = [...scheduledTimers.entries()].find(
      ([, entry]) => entry.delay === 1000 && !entry.cleared,
    )
    expect(preLoadTimer).toBeDefined()

    // 3. window.load fires while page's own load/CSS layout still reads 1265px:
    //    must upgrade to 150ms post-load confirmation instead of emitting 1265px immediately.
    readyState = 'complete'
    for (const cb of winListeners.get('load') ?? []) {
      cb({} as Event)
    }
    expect(sentMessages).toHaveLength(1)
    expect(preLoadTimer![1].cleared).toBe(true)
    const postLoadTimer = [...scheduledTimers.entries()].find(
      ([, entry]) => entry.delay === 150 && !entry.cleared,
    )
    expect(postLoadTimer).toBeDefined()

    // 4. 11ms later CSS settles #wrapper back to 320px -> confirmation timer is cancelled and 1265px is never emitted
    wrapperWidth = 320
    wrapperResize!.callback([], {} as ResizeObserver)
    while (rafQueue.length > 0) rafQueue.shift()!(48)

    expect(postLoadTimer![1].cleared).toBe(true)
    expect(sentMessages).toHaveLength(1)
    expect(sentMessages[0]?.payload).toMatchObject({ gameWidthPx: 320 })
  })

  it('confirms genuinely full-viewport column widths after post-load delay or pre-load fallback', async () => {
    async function runScenario(mode: 'post-load' | 'pre-load-fallback') {
      vi.resetModules()
      const sentMessages: Array<{ channel: string; payload: unknown }> = []
      vi.doMock('electron', () => ({
        ipcRenderer: {
          send: (channel: string, payload: unknown) => {
            sentMessages.push({ channel, payload })
          },
        },
      }))

      const rafQueue: FrameRequestCallback[] = []
      const winListeners = new Map<string, EventListener[]>()
      const resizeCallbacks: Array<{ target: unknown; callback: ResizeObserverCallback }> = []
      const scheduledTimers = new Map<
        number,
        { cb: () => void; delay: number; cleared: boolean; fired: boolean }
      >()
      let nextTimerId = 1

      let readyState: DocumentReadyState = 'interactive'
      let wrapperWidth = 1265

      const docEl = { tagName: 'HTML', clientWidth: 1265, parentElement: null }
      const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
      const containerEl = {
        id: 'mobage-game-container',
        tagName: 'DIV',
        style: { zoom: '' },
        parentElement: bodyEl,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(0, 1265),
      }
      const wrapperEl = {
        id: 'wrapper',
        tagName: 'DIV',
        style: {},
        parentElement: containerEl,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(0, wrapperWidth),
      }

      const mockDocument = {
        hidden: false,
        get readyState() {
          return readyState
        },
        head: { tagName: 'HEAD' },
        body: bodyEl,
        documentElement: docEl,
        activeElement: null,
        getElementById: (id: string) => {
          if (id === 'mobage-game-container') return containerEl
          if (id === 'wrapper') return wrapperEl
          return null
        },
        querySelector: () => null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }

      const mockWindow = {
        location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
        scrollX: 0,
        innerWidth: 1280,
        requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
          rafQueue.push(cb)
          return rafQueue.length
        }),
        setTimeout: vi.fn((cb: () => void, delay = 0) => {
          const id = nextTimerId++
          scheduledTimers.set(id, { cb, delay, cleared: false, fired: false })
          return id
        }),
        clearTimeout: vi.fn((id: number) => {
          const entry = scheduledTimers.get(id)
          if (entry) entry.cleared = true
        }),
        getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
        addEventListener: (type: string, cb: EventListener) => {
          const list = winListeners.get(type) ?? []
          list.push(cb)
          winListeners.set(type, list)
        },
        removeEventListener: vi.fn(),
      }

      class MockMutationObserver {
        observe() {}
        disconnect() {}
      }
      class MockResizeObserver {
        private cb: ResizeObserverCallback
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb
        }
        observe(target: Element) {
          resizeCallbacks.push({ target, callback: this.cb })
        }
        disconnect() {}
      }

      Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
      Object.defineProperty(globalThis, 'MutationObserver', {
        value: MockMutationObserver,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'ResizeObserver', {
        value: MockResizeObserver,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

      await import('../../src/preload/gamePreload')

      // Initial interactive frame is deferred
      while (rafQueue.length > 0) rafQueue.shift()!(16)
      expect(sentMessages).toHaveLength(0)

      if (mode === 'post-load') {
        readyState = 'complete'
        for (const cb of winListeners.get('load') ?? []) cb({} as Event)
        expect(sentMessages).toHaveLength(0)

        const postLoadTimer = [...scheduledTimers.values()].find(
          (entry) => entry.delay === 150 && !entry.cleared && !entry.fired,
        )
        expect(postLoadTimer).toBeDefined()
        postLoadTimer!.fired = true
        postLoadTimer!.cb()
        while (rafQueue.length > 0) rafQueue.shift()!(180)
      } else {
        const preLoadTimer = [...scheduledTimers.values()].find(
          (entry) => entry.delay === 1000 && !entry.cleared && !entry.fired,
        )
        expect(preLoadTimer).toBeDefined()
        preLoadTimer!.fired = true
        preLoadTimer!.cb()
        while (rafQueue.length > 0) rafQueue.shift()!(1020)
      }

      expect(sentMessages).toHaveLength(1)
      expect(sentMessages[0]?.payload).toMatchObject({ hasGameColumn: true, gameWidthPx: 1265 })

      // Shrinking back to 320px resets confirmation so a later transient 1265px is guarded again
      wrapperWidth = 320
      const wrapperResize = resizeCallbacks.find((r) => r.target === wrapperEl)!
      wrapperResize.callback([], {} as ResizeObserver)
      while (rafQueue.length > 0) rafQueue.shift()!(1040)
      expect(sentMessages).toHaveLength(2)
      expect(sentMessages[1]?.payload).toMatchObject({ gameWidthPx: 320 })

      wrapperWidth = 1265
      wrapperResize.callback([], {} as ResizeObserver)
      while (rafQueue.length > 0) rafQueue.shift()!(1060)
      expect(sentMessages).toHaveLength(2)

      // pagehide tears down pending confirmation timer cleanly
      const pendingTimer = [...scheduledTimers.values()].find(
        (entry) => (entry.delay === 150 || entry.delay === 1000) && !entry.cleared && !entry.fired,
      )
      expect(pendingTimer).toBeDefined()
      for (const cb of winListeners.get('pagehide') ?? []) {
        cb({ persisted: false } as PageTransitionEvent)
      }
      expect(pendingTimer!.cleared).toBe(true)
    }

    await runScenario('post-load')
    await runScenario('pre-load-fallback')
  })

  it('does not delay modal overlays or normal zoomed columns matching 320 * zoom', async () => {
    async function runImmediateCase(options: {
      hasModal: boolean
      zoom: string
      wrapperWidth: number
      clientWidth: number
      innerWidth: number
    }) {
      vi.resetModules()
      const sentMessages: Array<{ channel: string; payload: unknown }> = []
      vi.doMock('electron', () => ({
        ipcRenderer: {
          send: (channel: string, payload: unknown) => {
            sentMessages.push({ channel, payload })
          },
        },
      }))

      const rafQueue: FrameRequestCallback[] = []
      const delays: number[] = []
      const docEl = { tagName: 'HTML', clientWidth: options.clientWidth, parentElement: null }
      const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
      const containerEl = {
        id: 'mobage-game-container',
        tagName: 'DIV',
        style: { zoom: options.zoom },
        parentElement: bodyEl,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(0, options.wrapperWidth),
      }
      const wrapperEl = {
        id: 'wrapper',
        tagName: 'DIV',
        style: {},
        parentElement: containerEl,
        contains: () => false,
        getBoundingClientRect: () => createFakeRect(0, options.wrapperWidth),
      }

      const mockDocument = {
        hidden: false,
        readyState: 'interactive' as DocumentReadyState,
        head: { tagName: 'HEAD' },
        body: bodyEl,
        documentElement: docEl,
        activeElement: null,
        getElementById: (id: string) => {
          if (id === 'mobage-game-container') return containerEl
          if (id === 'wrapper') return wrapperEl
          return null
        },
        querySelector: (selector: string) =>
          options.hasModal && selector === '.__mobage_popup_wrapper' ? { tagName: 'DIV' } : null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }

      const mockWindow = {
        location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
        scrollX: 0,
        innerWidth: options.innerWidth,
        requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
          rafQueue.push(cb)
          return rafQueue.length
        }),
        setTimeout: vi.fn((_cb: () => void, delay = 0) => {
          delays.push(delay)
          return delays.length
        }),
        clearTimeout: vi.fn(),
        getComputedStyle: vi.fn(() => ({
          zoom: options.zoom || '1',
          display: 'block',
          visibility: 'visible',
        })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }

      class MockMutationObserver {
        observe() {}
        disconnect() {}
      }

      Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
      Object.defineProperty(globalThis, 'MutationObserver', {
        value: MockMutationObserver,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

      await import('../../src/preload/gamePreload')
      while (rafQueue.length > 0) rafQueue.shift()!(16)

      return { sentMessages, delays }
    }

    // Modal overlay active: emit immediately even when wrapper spans full viewport
    const modalCase = await runImmediateCase({
      hasModal: true,
      zoom: '1',
      wrapperWidth: 1265,
      clientWidth: 1265,
      innerWidth: 1280,
    })
    expect(modalCase.sentMessages).toHaveLength(1)
    expect(modalCase.sentMessages[0]?.payload).toMatchObject({
      hasModalOverlay: true,
      gameWidthPx: 1265,
    })
    expect(modalCase.delays).not.toContain(150)
    expect(modalCase.delays).not.toContain(1000)

    // Normal zoomed desktop GBF column (zoom 1.5 -> 480px inside 1280px view): emit immediately
    const normalZoomCase = await runImmediateCase({
      hasModal: false,
      zoom: '1.5',
      wrapperWidth: 480,
      clientWidth: 843,
      innerWidth: 1280,
    })
    expect(normalZoomCase.sentMessages).toHaveLength(1)
    expect(normalZoomCase.sentMessages[0]?.payload).toMatchObject({
      hasGameColumn: true,
      gameWidthPx: 480,
      zoom: 1.5,
    })
    expect(normalZoomCase.delays).not.toContain(150)
    expect(normalZoomCase.delays).not.toContain(1000)

    // GREE mobile 320px viewport (clientWidth === 320, wrapperWidth === 320): emit immediately
    const mobileCase = await runImmediateCase({
      hasModal: false,
      zoom: '1',
      wrapperWidth: 320,
      clientWidth: 320,
      innerWidth: 320,
    })
    expect(mobileCase.sentMessages).toHaveLength(1)
    expect(mobileCase.sentMessages[0]?.payload).toMatchObject({
      hasGameColumn: true,
      gameWidthPx: 320,
      zoom: 1,
    })
    expect(mobileCase.delays).not.toContain(150)
    expect(mobileCase.delays).not.toContain(1000)
  })

  it('clears pending full-width confirmation timer if column disappears while document.readyState is still loading', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    const rafQueue: FrameRequestCallback[] = []
    const resizeCallbacks: Array<{ target: unknown; callback: ResizeObserverCallback }> = []
    const scheduledTimers = new Map<number, { cb: () => void; delay: number; cleared: boolean }>()
    let nextTimerId = 1
    let wrapperWidth = 1265

    const docEl = { tagName: 'HTML', clientWidth: 1265, parentElement: null }
    const bodyEl = { tagName: 'BODY', parentElement: docEl, children: [] }
    const containerEl = {
      id: 'mobage-game-container',
      tagName: 'DIV',
      style: { zoom: '' },
      parentElement: bodyEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, 0),
    }
    const wrapperEl = {
      id: 'wrapper',
      tagName: 'DIV',
      style: {},
      parentElement: containerEl,
      contains: () => false,
      getBoundingClientRect: () => createFakeRect(0, wrapperWidth),
    }

    const mockDocument = {
      hidden: false,
      readyState: 'loading' as DocumentReadyState,
      head: { tagName: 'HEAD' },
      body: bodyEl,
      documentElement: docEl,
      activeElement: null,
      getElementById: (id: string) => {
        if (id === 'mobage-game-container') return containerEl
        if (id === 'wrapper') return wrapperEl
        return null
      },
      querySelector: () => null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    const mockWindow = {
      location: { hostname: 'game.granbluefantasy.jp', protocol: 'https:', hash: '' },
      scrollX: 0,
      innerWidth: 1280,
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        rafQueue.push(cb)
        return rafQueue.length
      }),
      setTimeout: vi.fn((cb: () => void, delay = 0) => {
        const id = nextTimerId++
        scheduledTimers.set(id, { cb, delay, cleared: false })
        return id
      }),
      clearTimeout: vi.fn((id: number) => {
        const entry = scheduledTimers.get(id)
        if (entry) entry.cleared = true
      }),
      getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }

    class MockMutationObserver {
      observe() {}
      disconnect() {}
    }
    class MockResizeObserver {
      private cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: Element) {
        resizeCallbacks.push({ target, callback: this.cb })
      }
      disconnect() {}
    }

    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
    Object.defineProperty(globalThis, 'MutationObserver', {
      value: MockMutationObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'ResizeObserver', {
      value: MockResizeObserver,
      configurable: true,
    })
    Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })

    await import('../../src/preload/gamePreload')

    // Frame 1 during loading: #wrapper transiently reports full viewport width -> schedules 1000ms timer
    while (rafQueue.length > 0) rafQueue.shift()!(16)
    expect(sentMessages).toHaveLength(0)
    const preLoadTimer = [...scheduledTimers.values()].find(
      (entry) => entry.delay === 1000 && !entry.cleared,
    )
    expect(preLoadTimer).toBeDefined()

    // Frame 2 still during loading: #wrapper collapses to 0 width (!hasMeasuredColumn early return)
    // Must clear the stale 1000ms confirmation timer instead of leaving it orphaned.
    wrapperWidth = 0
    const wrapperResize = resizeCallbacks.find((r) => r.target === wrapperEl)!
    wrapperResize.callback([], {} as ResizeObserver)
    while (rafQueue.length > 0) rafQueue.shift()!(32)

    expect(preLoadTimer!.cleared).toBe(true)
    expect(sentMessages).toHaveLength(0)
  })

  it('triggers raid ID auto-paste on the first click for mobile SP frm-battle-key password and text-like inputs while rejecting generic password/non-text inputs', async () => {
    const sentMessages: Array<{ channel: string; payload: unknown }> = []
    vi.doMock('electron', () => ({
      ipcRenderer: {
        send: (channel: string, payload: unknown) => {
          sentMessages.push({ channel, payload })
        },
      },
    }))

    class MockHTMLInputElement {
      type: string
      disabled = false
      readOnly = false
      value = ''
      classList: { contains: (name: string) => boolean }
      constructor(type: string, classes: string[] = []) {
        this.type = type
        const set = new Set(classes)
        this.classList = { contains: (name: string) => set.has(name) }
      }
    }
    class MockHTMLTextAreaElement {}
    class MockHTMLSelectElement {}

    const prevInput = Object.getOwnPropertyDescriptor(globalThis, 'HTMLInputElement')
    const prevTextarea = Object.getOwnPropertyDescriptor(globalThis, 'HTMLTextAreaElement')
    const prevSelect = Object.getOwnPropertyDescriptor(globalThis, 'HTMLSelectElement')

    try {
      const winListeners = new Map<string, EventListener[]>()
      const mockDocument = {
        hidden: false,
        readyState: 'complete' as DocumentReadyState,
        head: { tagName: 'HEAD' },
        body: { tagName: 'BODY', parentElement: null, children: [] },
        documentElement: { tagName: 'HTML', clientWidth: 320, parentElement: null },
        activeElement: null as unknown,
        getElementById: () => null,
        querySelector: () => null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }
      const mockWindow = {
        location: {
          hostname: 'game.granbluefantasy.jp',
          protocol: 'https:',
          hash: '#quest/assist_entry_id/0',
        },
        scrollX: 0,
        innerWidth: 320,
        requestAnimationFrame: vi.fn(() => 1),
        setTimeout: vi.fn(() => 1),
        clearTimeout: vi.fn(),
        getComputedStyle: vi.fn(() => ({ zoom: '1', display: 'block', visibility: 'visible' })),
        addEventListener: vi.fn((type: string, cb: EventListener) => {
          const list = winListeners.get(type) ?? []
          list.push(cb)
          winListeners.set(type, list)
        }),
        removeEventListener: vi.fn(),
      }

      class MockMutationObserver {
        observe() {}
        disconnect() {}
      }

      Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true })
      Object.defineProperty(globalThis, 'document', { value: mockDocument, configurable: true })
      Object.defineProperty(globalThis, 'MutationObserver', {
        value: MockMutationObserver,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'Node', { value: class {}, configurable: true })
      Object.defineProperty(globalThis, 'HTMLInputElement', {
        value: MockHTMLInputElement,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'HTMLTextAreaElement', {
        value: MockHTMLTextAreaElement,
        configurable: true,
      })
      Object.defineProperty(globalThis, 'HTMLSelectElement', {
        value: MockHTMLSelectElement,
        configurable: true,
      })

      await import('../../src/preload/gamePreload')

      const emit = (type: string, event: Record<string, unknown>) => {
        for (const fn of winListeners.get(type) ?? []) {
          fn(event as unknown as Event)
        }
      }
      const raidPasteCount = () =>
        sentMessages.filter((m) => m.channel === 'game:raidIdInputClicked').length

      // Live GREE SP renders `<input class="frm-battle-key" type="password" value="" maxlength="10">`
      // before GBF's 100ms `changeInputType` flips it to `text`. Must fire once on the first click.
      const allowedCases: Array<[string, string[]]> = [
        ['password', ['frm-battle-key']],
        ['url', []],
        ['email', []],
        ['text', []],
        ['tel', []],
        ['search', []],
        ['', []],
      ]
      for (const [initialType, classes] of allowedCases) {
        sentMessages.length = 0
        mockDocument.activeElement = null
        const input = new MockHTMLInputElement(initialType, classes)

        emit('mousedown', { isTrusted: true, button: 0, target: input })
        mockDocument.activeElement = input
        emit('focus', { isTrusted: true, target: input })
        emit('mouseup', { isTrusted: true, button: 0, target: input })
        emit('click', { isTrusted: true, button: 0, target: input })

        expect(
          raidPasteCount(),
          `type="${initialType}" classes=${JSON.stringify(classes)} should trigger on first click`,
        ).toBe(1)
      }

      // Generic password inputs (without `.frm-battle-key`), non-text inputs, non-empty inputs,
      // and untrusted clicks must stay ignored.
      for (const blockedType of ['password', 'button', 'checkbox', 'submit', 'hidden']) {
        sentMessages.length = 0
        mockDocument.activeElement = null
        const input = new MockHTMLInputElement(blockedType)

        emit('mousedown', { isTrusted: true, button: 0, target: input })
        mockDocument.activeElement = input
        emit('focus', { isTrusted: true, target: input })
        emit('click', { isTrusted: true, button: 0, target: input })

        expect(raidPasteCount(), `type="${blockedType}" without frm-battle-key must not trigger`).toBe(
          0,
        )
      }

      sentMessages.length = 0
      const filledBattleKey = new MockHTMLInputElement('password', ['frm-battle-key'])
      filledBattleKey.value = '12345678'
      mockDocument.activeElement = filledBattleKey
      emit('mousedown', { isTrusted: true, button: 0, target: filledBattleKey })
      emit('click', { isTrusted: true, button: 0, target: filledBattleKey })
      expect(raidPasteCount()).toBe(0)

      sentMessages.length = 0
      const untrustedBattleKey = new MockHTMLInputElement('password', ['frm-battle-key'])
      mockDocument.activeElement = untrustedBattleKey
      emit('mousedown', { isTrusted: false, button: 0, target: untrustedBattleKey })
      emit('click', { isTrusted: false, button: 0, target: untrustedBattleKey })
      expect(raidPasteCount()).toBe(0)
    } finally {
      for (const [key, desc] of [
        ['HTMLInputElement', prevInput],
        ['HTMLTextAreaElement', prevTextarea],
        ['HTMLSelectElement', prevSelect],
      ] as const) {
        if (desc) Object.defineProperty(globalThis, key, desc)
        else delete (globalThis as Record<string, unknown>)[key]
      }
    }
  })
})
