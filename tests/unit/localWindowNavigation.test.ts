import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { createdWindows, MockBrowserWindow } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  const createdWindows: Array<{
    webContents: {
      listeners: Map<string, (...args: unknown[]) => void>
      setWindowOpenHandler: ReturnType<typeof vi.fn>
    }
  }> = []
  let nextId = 1

  class MockBrowserWindow extends EventEmitter {
    id = ++nextId
    loadURL = vi.fn(async () => {})
    loadFile = vi.fn(async () => {})
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setBounds = vi.fn()
    show = vi.fn()
    focus = vi.fn()
    destroy = vi.fn()
    isDestroyed = vi.fn(() => false)
    getContentBounds = vi.fn(() => ({ x: 0, y: 0, width: 800, height: 600 }))
    webContents: {
      listeners: Map<string, (...args: unknown[]) => void>
      setWindowOpenHandler: ReturnType<typeof vi.fn>
      isDestroyed: () => boolean
      removeAllListeners: ReturnType<typeof vi.fn>
      once: ReturnType<typeof vi.fn>
      on: ReturnType<typeof vi.fn>
    }

    constructor() {
      super()
      const listeners = new Map<string, (...args: unknown[]) => void>()
      this.webContents = {
        listeners,
        setWindowOpenHandler: vi.fn(),
        isDestroyed: () => false,
        removeAllListeners: vi.fn((event: string) => listeners.delete(event)),
        once: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners.set(event, fn)
        }),
        on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
          listeners.set(event, fn)
        }),
      }
      createdWindows.push(this)
    }
  }

  return { createdWindows, MockBrowserWindow }
})

vi.mock('electron', () => ({
  BrowserWindow: MockBrowserWindow,
  screen: {
    getDisplayNearestPoint: () => ({
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    }),
  },
}))

import {
  applyLocalWindowNavigationGuards,
  isAllowedLocalNavigation,
  resolveLocalRendererUrl,
} from '@main/localWindowNavigation'
import { TabOverflowMenuWindow } from '@main/tabOverflowMenuWindow'

afterEach(() => {
  createdWindows.length = 0
  delete process.env.ELECTRON_RENDERER_URL
})

function createFakeWebContents() {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  let openHandler: ((details: { url: string }) => { action: string }) | null = null
  const wc = {
    isDestroyed: () => false,
    setWindowOpenHandler: vi.fn((handler: typeof openHandler) => {
      openHandler = handler
    }),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      listeners.set(event, fn)
    }),
    getOpenHandler: () => openHandler,
    getListener: (event: string) => listeners.get(event),
  }
  return wc
}

describe('local window navigation guards', () => {
  it('denies window.open and restricts will-navigate to the bundled document', () => {
    const wc = createFakeWebContents()
    applyLocalWindowNavigationGuards(
      wc as unknown as Electron.WebContents,
      'file:///C:/app/renderer/toolPanel.html',
    )

    const openHandler = wc.getOpenHandler()
    expect(openHandler).toBeTypeOf('function')
    expect(openHandler!({ url: 'https://evil.example' })).toEqual({ action: 'deny' })

    const willNavigate = wc.getListener('will-navigate')!
    const allowedEvent = { preventDefault: vi.fn() }
    willNavigate(allowedEvent, 'file:///c:/app/renderer/toolPanel.html?mode=inline')
    expect(allowedEvent.preventDefault).not.toHaveBeenCalled()

    const blockedEvent = { preventDefault: vi.fn() }
    willNavigate(blockedEvent, 'https://evil.example/phish')
    expect(blockedEvent.preventDefault).toHaveBeenCalledTimes(1)

    const otherFileEvent = { preventDefault: vi.fn() }
    willNavigate(otherFileEvent, 'file:///C:/app/renderer/index.html')
    expect(otherFileEvent.preventDefault).toHaveBeenCalledTimes(1)
  })

  it('compares dev-server URLs by origin and pathname', () => {
    expect(
      isAllowedLocalNavigation(
        'http://localhost:5173/toolPanel.html?mode=inline',
        'http://localhost:5173/toolPanel.html',
      ),
    ).toBe(true)
    expect(
      isAllowedLocalNavigation(
        'http://localhost:5174/toolPanel.html',
        'http://localhost:5173/toolPanel.html',
      ),
    ).toBe(false)
  })

  it('resolves the renderer document for dev and packaged runs', () => {
    delete process.env.ELECTRON_RENDERER_URL
    const packaged = resolveLocalRendererUrl('C:\\app\\renderer', 'diagnostics.html')
    expect(packaged.startsWith('file:///')).toBe(true)
    expect(packaged.endsWith('/diagnostics.html')).toBe(true)

    process.env.ELECTRON_RENDERER_URL = 'http://localhost:5173'
    expect(resolveLocalRendererUrl('C:\\app\\renderer', 'diagnostics.html')).toBe(
      'http://localhost:5173/diagnostics.html',
    )
  })
})

describe('TabOverflowMenuWindow navigation guard', () => {
  it('locks its renderer to tabOverflowMenu.html on every created window', () => {
    const menu = new TabOverflowMenuWindow({
      preloadDir: path.join(process.cwd(), 'out', 'preload'),
      rendererDir: path.join(process.cwd(), 'out', 'renderer'),
    })
    const parent = {
      isDestroyed: () => false,
      getContentBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }),
    }
    menu.open({
      parent: parent as never,
      items: [{ id: 'tarou', label: 'Tarou' }],
      anchor: { left: 10, top: 10, right: 40, bottom: 40 },
      theme: 'dark',
      onSelect: () => {},
    })

    const win = createdWindows[0]
    expect(win).toBeDefined()
    expect(win.webContents.setWindowOpenHandler).toHaveBeenCalledTimes(1)

    const willNavigate = win.webContents.listeners.get('will-navigate')
    expect(willNavigate).toBeTypeOf('function')
    const blocked = { preventDefault: vi.fn() }
    willNavigate!(blocked, 'https://evil.example')
    expect(blocked.preventDefault).toHaveBeenCalledTimes(1)

    menu.dispose()
  })
})

describe('file:// navigation hardening', () => {
  const localDocument = 'file:///C:/app/renderer/toolPanel.html'

  it('rejects UNC hosts that reuse the allowed pathname', () => {
    expect(
      isAllowedLocalNavigation('file://attacker.evil/C:/app/renderer/toolPanel.html', localDocument),
    ).toBe(false)
    // The URL parser normalises `file://localhost/...` to an empty host, so only a real
    // remote host remains distinguishable from the local bundle.
    expect(new URL('file://LOCALHOST/C:/app/x').host).toBe('')
    expect(isAllowedLocalNavigation('file:///C:/app/renderer/toolPanel.html', localDocument)).toBe(
      true,
    )
  })

  it('rejects malformed percent-encoding without throwing or letting navigation through', () => {
    expect(
      isAllowedLocalNavigation('file:///C:/app/renderer/%E0%A4%A.html', localDocument),
    ).toBe(false)

    const wc = createFakeWebContents()
    applyLocalWindowNavigationGuards(wc as unknown as Electron.WebContents, localDocument)
    const willNavigate = wc.getListener('will-navigate')!
    const blockedEvent = { preventDefault: vi.fn() }
    expect(() => willNavigate(blockedEvent, 'file:///C:/app/renderer/%E0%A4%A.html')).not.toThrow()
    expect(blockedEvent.preventDefault).toHaveBeenCalledTimes(1)
  })
})
