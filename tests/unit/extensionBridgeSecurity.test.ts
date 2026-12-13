import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Session, WebContents } from 'electron'

interface FakeWebContents {
  id: number
  getURL: () => string
  setURL: (url: string) => void
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  setBackgroundThrottling: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  setZoomFactor: ReturnType<typeof vi.fn>
  insertCSS: ReturnType<typeof vi.fn>
  executeJavaScript: ReturnType<typeof vi.fn>
  executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>
  once: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
}

const { createdWindows, MockBrowserWindow } = await vi.hoisted(async () => {
  const { EventEmitter: NodeEventEmitter } = await import('node:events')
  const createdWindows: Array<Record<string, unknown>> = []
  let nextWinId = 300
  let nextWcId = 3000

  class MockBrowserWindow extends NodeEventEmitter {
    id = ++nextWinId
    destroyed = false
    visible = false
    focused = false
    bounds = { x: 100, y: 100, width: 820, height: 760 }
    webContents: FakeWebContents
    loadURL: ReturnType<typeof vi.fn>
    loadFile = vi.fn(async () => {})
    close = vi.fn(() => {
      if (this.destroyed) return
      this.destroyed = true
      this.emit('closed')
    })
    destroy = this.close
    show = vi.fn(() => {
      this.visible = true
    })
    showInactive = vi.fn(() => {
      this.visible = true
    })
    hide = vi.fn(() => {
      this.visible = false
    })
    focus = vi.fn(() => {
      this.focused = true
    })
    isFocused = vi.fn(() => this.focused)
    isVisible = vi.fn(() => this.visible)
    isMinimized = vi.fn(() => false)
    isMaximized = vi.fn(() => false)
    isFullScreen = vi.fn(() => false)
    isAlwaysOnTop = vi.fn(() => false)
    isDestroyed = vi.fn(() => this.destroyed)
    setMenuBarVisibility = vi.fn()
    setAlwaysOnTop = vi.fn()
    setBackgroundThrottling = vi.fn()
    setAudioMuted = vi.fn()
    restore = vi.fn()
    maximize = vi.fn()
    minimize = vi.fn()
    setFullScreen = vi.fn()
    setContentSize = vi.fn()
    getBounds = vi.fn(() => ({ ...this.bounds }))
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...next }
    })
    getTitle = vi.fn(() => 'Popup')
    getContentBounds = vi.fn(() => ({ ...this.bounds }))

    constructor() {
      super()
      let currentUrl = ''
      this.webContents = {
        id: ++nextWcId,
        getURL: () => currentUrl,
        setURL: (url: string) => {
          currentUrl = url
        },
        setWindowOpenHandler: vi.fn(),
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => 'css-key'),
        executeJavaScript: vi.fn(async () => ({ ok: true })),
        executeJavaScriptInIsolatedWorld: vi.fn(async () => ({ ok: true })),
        once: vi.fn(),
        on: vi.fn(),
        isDestroyed: () => this.destroyed,
      }
      this.loadURL = vi.fn(async (url: string) => {
        this.webContents.setURL(url)
      })
      createdWindows.push(this as unknown as Record<string, unknown>)
    }
  }

  return { createdWindows, MockBrowserWindow }
})

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
  },
  BrowserWindow: MockBrowserWindow,
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  Notification: class MockNotification {
    static isSupported(): boolean {
      return false
    }
    constructor(_opts: unknown) {}
    show(): void {}
  },
  screen: {
    getPrimaryDisplay: () => ({ id: 1 }),
    getAllDisplays: () => [],
  },
  nativeImage: {
    createFromPath: vi.fn(() => ({
      isEmpty: () => true,
      getSize: () => ({ width: 0, height: 0 }),
      resize: () => ({ toPNG: () => Buffer.alloc(0) }),
      toPNG: () => Buffer.alloc(0),
    })),
  },
  shell: {
    readShortcutLink: vi.fn(),
    openExternal: vi.fn(async () => {}),
  },
}))

import { createTarouCompatProfile } from '@main/extensionCompatProfile'
import { ExtensionHostBridge } from '@main/extensionHostBridge'

const GAME_URL = 'https://game.granbluefantasy.jp/#gacha'
const activeBridges: ExtensionHostBridge[] = []
const tempDirs: string[] = []

afterEach(async () => {
  createdWindows.length = 0
  while (activeBridges.length > 0) {
    await activeBridges.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
  vi.restoreAllMocks()
})

function createMockGameWebContents() {
  const executed: string[] = []
  const wc = {
    isDestroyed: () => false,
    getURL: () => GAME_URL,
    debugger: {
      isAttached: () => false,
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(async () => ({})),
      on: vi.fn(),
    },
    executeJavaScript: vi.fn(async (code: string) => {
      executed.push(code)
      return { ok: true }
    }),
    executeJavaScriptInIsolatedWorld: vi.fn(
      async (_world: number, scripts: Array<{ code: string }>) => {
        executed.push(scripts[0]?.code ?? '')
        return { ok: true }
      },
    ),
    insertCSS: vi.fn(async () => 'css-key'),
    removeInsertedCSS: vi.fn(async () => {}),
    on: vi.fn(),
  }
  return { wc, executed }
}

async function createBridge(options?: {
  gameWc?: unknown
  canDetachDebugger?: () => boolean
}): Promise<ExtensionHostBridge> {
  const bridge = new ExtensionHostBridge({
    getMainWindow: () => null,
    getGameSession: () =>
      ({
        extensions: {
          getExtension: () => null,
          getAllExtensions: () => [],
        },
        fetch: vi.fn(async () => new Response('', { status: 404 })),
      }) as unknown as Session,
    getGameWebContents: () => (options?.gameWc ?? null) as WebContents | null,
    getGameTabInfo: () => ({ id: 1, windowId: 1, url: GAME_URL, title: 'GBF' }),
    navigateGame: () => {},
    getSidePanelInfo: () => ({ mounted: false, url: null }),
    openSidePanel: () => {},
    playAudioInExtension: () => {},
    ...(options?.canDetachDebugger ? { canDetachDebugger: options.canDetachDebugger } : {}),
  })
  await bridge.start()
  activeBridges.push(bridge)
  return bridge
}

async function postRpc(
  bridge: ExtensionHostBridge,
  method: string,
  args: unknown[],
  token: string,
  options?: { extensionId?: string; origin?: string },
): Promise<{ status: number; headers: Headers; body: { ok: boolean; result?: unknown; error?: string } }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Bridge-Token': token,
  }
  if (options?.origin) headers.Origin = options.origin
  const res = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      method,
      args,
      ...(options?.extensionId ? { extensionId: options.extensionId } : {}),
    }),
  })
  return {
    status: res.status,
    headers: res.headers,
    body: (await res.json()) as { ok: boolean; result?: unknown; error?: string },
  }
}

function connectRawWs(
  port: number,
  token: string,
  origin?: string,
): Promise<{ status: string; socket: net.Socket }> {
  return new Promise((resolve, reject) => {
    const key = Buffer.from('0123456789abcdef').toString('base64')
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(
        [
          `GET /ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${key}`,
          'Sec-WebSocket-Version: 13',
          ...(origin ? [`Origin: ${origin}`] : []),
          '\r\n',
        ].join('\r\n'),
      )
    })
    let acc = ''
    sock.on('data', (chunk) => {
      acc += chunk.toString('utf8')
      if (acc.includes('\r\n\r\n')) {
        resolve({ status: acc.split('\r\n')[0], socket: sock })
      }
    })
    sock.on('error', reject)
  })
}

function waitForSocketClose(socket: net.Socket): Promise<void> {
  return new Promise((resolve) => {
    if (socket.destroyed) {
      resolve()
      return
    }
    socket.once('close', () => resolve())
  })
}

describe('bridge token, origin and popup boundaries', () => {
  it('reflects only a matching extension Origin and never emits a wildcard CORS header', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a/',
      extensionName: 'A',
    })
    const tokenA = bridge.getExtensionToken('ext-a')!

    const rejected = await postRpc(bridge, 'action.getBadgeText', [], tokenA, {
      origin: 'https://evil.example',
    })
    expect(rejected.status).toBe(403)
    expect(rejected.headers.get('access-control-allow-origin')).not.toBe('*')

    const accepted = await postRpc(bridge, 'action.getBadgeText', [], tokenA, {
      origin: 'chrome-extension://ext-a',
    })
    expect(accepted.status).toBe(200)
    expect(accepted.body.ok).toBe(true)
    expect(accepted.headers.get('access-control-allow-origin')).toBe('chrome-extension://ext-a')
    expect(accepted.headers.get('vary')).toContain('Origin')

    const badPreflight = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    })
    expect(badPreflight.status).toBe(403)

    const goodPreflight = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
      method: 'OPTIONS',
      headers: { Origin: 'chrome-extension://ext-a' },
    })
    expect(goodPreflight.status).toBe(204)
    expect(goodPreflight.headers.get('access-control-allow-origin')).toBe('chrome-extension://ext-a')
  })

  it('binds a token to its own extension and refuses client-supplied id overrides', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' })
    bridge.registerExtension({ extensionId: 'ext-b', extBaseUrl: 'chrome-extension://ext-b/' })
    const tokenA = bridge.getExtensionToken('ext-a')!
    const tokenB = bridge.getExtensionToken('ext-b')!
    expect(tokenA).not.toBe(tokenB)

    const owned = await postRpc(bridge, 'action.getBadgeText', [], tokenB, { extensionId: 'ext-b' })
    expect(owned.status).toBe(200)

    const override = await postRpc(bridge, 'action.getBadgeText', [], tokenA, { extensionId: 'ext-b' })
    expect(override.status).toBe(403)
    expect(override.body.ok).toBe(false)
  })

  it('accepts a booting service worker before registration and adopts it cleanly', async () => {
    const bridge = await createBridge()
    const token = bridge.issueBridgeToken()
    const origin = 'chrome-extension://realextid'

    const preflight = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
      method: 'OPTIONS',
      headers: { Origin: origin },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)

    const earlyPost = await postRpc(bridge, 'action.getBadgeText', [], token, {
      origin,
      extensionId: 'realextid',
    })
    expect(earlyPost.status).toBe(200)
    expect(earlyPost.body.ok).toBe(true)

    const earlyWs = await connectRawWs(bridge.getPort(), token, origin)
    expect(earlyWs.status).toContain('101')

    bridge.registerExtension({
      extensionId: 'realextid',
      extBaseUrl: `${origin}/`,
      extensionName: 'Real Early Extension',
      bridgeToken: token,
    })

    // The early worker socket is adopted by the registered extension.
    expect(bridge.getRegisteredExtensionRuntimeInfo('realextid')).not.toBeNull()
    expect(bridge.hasBackgroundWorkerClient('realextid')).toBe(true)
    expect(bridge.getExtensionToken('realextid')).toBe(token)

    const setBadge = await postRpc(bridge, 'action.setBadgeText', [{ text: 'P' }], token, {
      origin,
      extensionId: 'realextid',
    })
    expect(setBadge.status).toBe(200)
    expect(bridge.getBadgeText('realextid')).toBe('P')

    // Once registered, the pinned origin must match exactly.
    const wrongOriginAfterRegister = await postRpc(bridge, 'action.getBadgeText', [], token, {
      origin: 'chrome-extension://someoneelse',
    })
    expect(wrongOriginAfterRegister.status).toBe(403)

    earlyWs.socket.destroy()
  })

  it('rejects registered or web origins using a pending token and destroys mismatched sockets on register', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-b', extBaseUrl: 'chrome-extension://ext-b/' })
    const pendingToken = bridge.issueBridgeToken()

    // Extension B's already-registered origin must never claim another extension's pending token.
    const hijack = await postRpc(bridge, 'action.getBadgeText', [], pendingToken, {
      origin: 'chrome-extension://ext-b',
      extensionId: 'ext-b',
    })
    expect(hijack.status).toBe(403)

    const webOrigin = await postRpc(bridge, 'action.getBadgeText', [], pendingToken, {
      origin: 'https://evil.example',
      extensionId: 'realextid',
    })
    expect(webOrigin.status).toBe(403)

    const hijackWs = await connectRawWs(bridge.getPort(), pendingToken, 'chrome-extension://ext-b')
    expect(hijackWs.status).toContain('403')
    hijackWs.socket.destroy()

    const webWs = await connectRawWs(bridge.getPort(), pendingToken, 'https://evil.example')
    expect(webWs.status).toContain('403')
    webWs.socket.destroy()

    // A pending client that pinned one origin is dropped when another extension registers
    // with that same token under a different origin.
    const secondToken = bridge.issueBridgeToken()
    const pinned = await connectRawWs(bridge.getPort(), secondToken, 'chrome-extension://pinned')
    expect(pinned.status).toContain('101')
    const closed = waitForSocketClose(pinned.socket)

    bridge.registerExtension({
      extensionId: 'other',
      extBaseUrl: 'chrome-extension://other/',
      extensionName: 'Other',
      bridgeToken: secondToken,
    })
    await closed
    expect(bridge.hasBackgroundWorkerClient('other')).toBe(false)
  })

  it('rejects a WebSocket upgrade whose Origin belongs to a different extension', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' })
    const tokenA = bridge.getExtensionToken('ext-a')!

    const bad = await connectRawWs(bridge.getPort(), tokenA, 'chrome-extension://ext-b')
    expect(bad.status).toContain('403')
    bad.socket.destroy()

    const good = await connectRawWs(bridge.getPort(), tokenA, 'chrome-extension://ext-a')
    expect(good.status).toContain('101')
    good.socket.destroy()
  })

  it('keeps popup windows, tabs and windows listings scoped to their owning extension', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' })
    bridge.registerExtension({ extensionId: 'ext-b', extBaseUrl: 'chrome-extension://ext-b/' })
    const tokenA = bridge.getExtensionToken('ext-a')!
    const tokenB = bridge.getExtensionToken('ext-b')!

    const popup = bridge.openExtensionPopup('popup.html', 'ext-a')
    expect(popup.url).toBe('chrome-extension://ext-a/popup.html')
    const popupWcId = (
      createdWindows.find((w) => (w as { id: number }).id === popup.id) as unknown as {
        webContents: { id: number }
      }
    ).webContents.id

    const ownTabs = await postRpc(bridge, 'tabs.get', [popupWcId], tokenA)
    expect(ownTabs.body.ok).toBe(true)

    const foreignTabs = await postRpc(bridge, 'tabs.get', [popupWcId], tokenB)
    expect(foreignTabs.body.ok).toBe(false)
    expect(foreignTabs.body.error).toContain('No tab with id')

    const foreignWindows = await postRpc(bridge, 'windows.getAll', [{}], tokenB)
    expect(foreignWindows.body.ok).toBe(true)
    const foreignList = foreignWindows.body.result as Array<{ type: string }>
    expect(foreignList.every((w) => w.type !== 'popup')).toBe(true)

    const foreignGet = await postRpc(bridge, 'windows.get', [popup.id], tokenB)
    expect((foreignGet.body.result as { type?: string }).type).not.toBe('popup')

    const ownWindows = await postRpc(bridge, 'windows.getAll', [{}], tokenA)
    const ownList = ownWindows.body.result as Array<{ type: string }>
    expect(ownList.some((w) => w.type === 'popup')).toBe(true)
  })

  it('never opens a chrome-extension:// popup owned by another extension', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' })
    bridge.registerExtension({ extensionId: 'ext-b', extBaseUrl: 'chrome-extension://ext-b/' })

    expect(() =>
      bridge.openExtensionPopup('chrome-extension://ext-b/options.html', 'ext-a'),
    ).toThrow(/outside this extension/)
    expect(() =>
      bridge.openExtensionPopup('chrome-extension://ext-a/options.html', 'ext-a'),
    ).not.toThrow()
  })
})

describe('chrome.scripting gates', () => {
  it('requires the scripting permission before any injection is attempted', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge({ gameWc: game.wc })
    bridge.registerExtension({
      extensionId: 'ext-no-scripting',
      extBaseUrl: 'chrome-extension://ext-no-scripting/',
      permissions: ['storage'],
      hostPermissions: ['<all_urls>'],
    })
    const token = bridge.getExtensionToken('ext-no-scripting')!

    const res = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', funcSource: '() => 1' }],
      token,
    )
    expect(res.body.ok).toBe(false)
    expect(res.body.error).toContain('"scripting" permission')
    expect(game.executed).toHaveLength(0)
  })

  it('allows scripting this extension own popup pages but not foreign extension pages', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a/',
      permissions: ['scripting'],
      hostPermissions: [],
    })
    const tokenA = bridge.getExtensionToken('ext-a')!
    const popup = bridge.openExtensionPopup('popup.html', 'ext-a')
    const popupWin = createdWindows.find((w) => (w as { id: number }).id === popup.id) as unknown as {
      webContents: {
        id: number
        executeJavaScript: ReturnType<typeof vi.fn>
        executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>
      }
    }

    const ownPage = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: popupWin.webContents.id }, funcSource: '() => 1' }],
      tokenA,
    )
    expect(ownPage.body.ok).toBe(true)
    expect(popupWin.webContents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(1)
    expect(popupWin.webContents.executeJavaScript).not.toHaveBeenCalled()
  })

  it('refuses to script a popup that navigated to another extension page', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a/',
      permissions: ['scripting'],
      hostPermissions: ['<all_urls>'],
    })
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b/',
    })
    const tokenA = bridge.getExtensionToken('ext-a')!
    const popup = bridge.openExtensionPopup('popup.html', 'ext-a')
    const popupWin = createdWindows.find((w) => (w as { id: number }).id === popup.id) as unknown as {
      webContents: {
        id: number
        setURL: (url: string) => void
        executeJavaScript: ReturnType<typeof vi.fn>
      }
    }
    popupWin.webContents.setURL('chrome-extension://ext-b/popup.html')

    const res = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: popupWin.webContents.id }, funcSource: '() => 1' }],
      tokenA,
    )
    expect(res.body.ok).toBe(false)
    expect(res.body.error).toContain('Only http(s) pages')
    expect(popupWin.webContents.executeJavaScript).not.toHaveBeenCalled()
  })

  it('does not let chrome.action.openPopup mint activeTab, while a host click still does', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge({ gameWc: game.wc })
    bridge.attachToGameWebContents(game.wc as unknown as WebContents)
    bridge.registerExtension({
      extensionId: 'ext-popup',
      extBaseUrl: 'chrome-extension://ext-popup/',
      permissions: ['scripting', 'activeTab'],
      hostPermissions: [],
    })
    const token = bridge.getExtensionToken('ext-popup')!
    const injection = { target: { tabId: 1 }, world: 'MAIN', funcSource: '() => 1' }

    const opened = await postRpc(bridge, 'action.openPopup', [], token)
    expect(opened.body.ok).toBe(true)
    const denied = await postRpc(bridge, 'scripting.executeScript', [injection], token)
    expect(denied.body.ok).toBe(false)
    expect(game.executed).toHaveLength(0)

    bridge.dispatchActionClicked('ext-popup', { userGesture: true })
    const granted = await postRpc(bridge, 'scripting.executeScript', [injection], token)
    expect(granted.body.ok).toBe(true)
    expect(game.executed).toHaveLength(1)
  })

  it('gates scripting.validateContentScripts on the permission and the generic opt-in', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({
      extensionId: 'ext-no-scripting',
      extBaseUrl: 'chrome-extension://ext-no-scripting/',
      permissions: ['storage'],
      hostPermissions: ['<all_urls>'],
    })
    bridge.registerExtension({
      extensionId: 'ext-tarou-like',
      extBaseUrl: 'chrome-extension://ext-tarou-like/',
      permissions: ['scripting'],
      hostPermissions: ['<all_urls>'],
      compatProfile: createTarouCompatProfile(),
    })
    const noPerm = bridge.getExtensionToken('ext-no-scripting')!
    const tarouLike = bridge.getExtensionToken('ext-tarou-like')!

    const denied = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['<all_urls>'] }],
      noPerm,
    )
    expect(denied.body.ok).toBe(false)
    expect(denied.body.error).toContain('permission')

    const inert = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['<all_urls>'] }],
      tarouLike,
    )
    expect(inert.body.ok).toBe(false)
    expect(inert.body.error).toContain('not enabled')
  })
})

describe('chrome.debugger gates', () => {
  it('requires the debugger permission', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge({ gameWc: game.wc })
    bridge.registerExtension({
      extensionId: 'ext-no-debugger',
      extBaseUrl: 'chrome-extension://ext-no-debugger/',
      permissions: ['storage'],
    })
    const token = bridge.getExtensionToken('ext-no-debugger')!
    const res = await postRpc(bridge, 'debugger.attach', [{ tabId: 1 }, '1.3'], token)
    expect(res.body.ok).toBe(false)
    expect(res.body.error).toContain('"debugger" permission')
  })

  it('disables Network but keeps the shared CDP session attached while another host holds it', async () => {
    let attached = false
    const sendCommand = vi.fn(async () => ({}))
    const detach = vi.fn(() => {
      attached = false
    })
    const wc = {
      isDestroyed: () => false,
      getURL: () => GAME_URL,
      debugger: {
        isAttached: () => attached,
        attach: vi.fn(() => {
          attached = true
        }),
        detach,
        sendCommand,
        on: vi.fn(),
      },
      on: vi.fn(),
    }
    const bridge = await createBridge({
      gameWc: wc,
      canDetachDebugger: () => false,
    })
    bridge.registerExtension({
      extensionId: 'ext-cdp',
      extBaseUrl: 'chrome-extension://ext-cdp/',
      permissions: ['debugger'],
    })
    const token = bridge.getExtensionToken('ext-cdp')!

    expect((await postRpc(bridge, 'debugger.attach', [{ tabId: 1 }, '1.3'], token)).body.ok).toBe(true)
    expect(attached).toBe(true)
    sendCommand.mockClear()

    expect((await postRpc(bridge, 'debugger.detach', [{ tabId: 1 }], token)).body.ok).toBe(true)
    expect(sendCommand).toHaveBeenCalledWith('Network.disable')
    expect(detach).not.toHaveBeenCalled()
    expect(attached).toBe(true)

    // Unregistering the last extension must not detach the session either.
    expect((await postRpc(bridge, 'debugger.attach', [{ tabId: 1 }, '1.3'], token)).body.ok).toBe(true)
    sendCommand.mockClear()
    bridge.unregisterExtension('ext-cdp')
    await vi.waitFor(() => {
      expect(sendCommand).toHaveBeenCalledWith('Network.disable')
    })
    expect(detach).not.toHaveBeenCalled()
    expect(attached).toBe(true)
  })
})

describe('path hardening on bridge-controlled URIs', () => {
  it('rejects scheme-bearing side panel and popup paths but still clears the popup', async () => {
    const bridge = await createBridge()
    bridge.registerExtension({ extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' })
    const token = bridge.getExtensionToken('ext-a')!

    const badPanel = await postRpc(
      bridge,
      'sidePanel.setOptions',
      [{ path: 'https://evil.example/x.html' }],
      token,
    )
    expect(badPanel.body.ok).toBe(false)
    const badPopup = await postRpc(
      bridge,
      'action.setPopup',
      [{ popup: 'chrome-extension://ext-b/x.html' }],
      token,
    )
    expect(badPopup.body.ok).toBe(false)

    const okPopup = await postRpc(bridge, 'action.setPopup', [{ popup: './ui/popup.html' }], token)
    expect(okPopup.body.ok).toBe(true)
    const cleared = await postRpc(bridge, 'action.setPopup', [{ popup: '' }], token)
    expect(cleared.body.ok).toBe(true)
    const current = await postRpc(bridge, 'action.getPopup', [], token)
    expect(current.body.result).toBe('')
  })

  it('reads only regular extension assets that stay inside the staged tree', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-asset-'))
    tempDirs.push(root)
    const staged = path.join(root, 'staged')
    const outside = path.join(root, 'outside')
    fs.mkdirSync(staged, { recursive: true })
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(path.join(staged, 'ok.js'), 'globalThis.__ok = 1', 'utf8')
    fs.writeFileSync(path.join(outside, 'secret.js'), 'globalThis.__secret = 1', 'utf8')
    try {
      fs.symlinkSync(path.join(outside, 'secret.js'), path.join(staged, 'link.js'), 'file')
    } catch {
      // Symlink creation may require privileges on Windows without developer mode; skip then.
      return
    }

    const game = createMockGameWebContents()
    const bridge = await createBridge({ gameWc: game.wc })
    bridge.registerExtension({
      extensionId: 'ext-files',
      extBaseUrl: 'chrome-extension://ext-files/',
      extensionDir: staged,
      permissions: ['scripting'],
      hostPermissions: ['<all_urls>'],
    })
    const token = bridge.getExtensionToken('ext-files')!

    const good = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, files: ['ok.js'] }],
      token,
    )
    expect(good.body.ok).toBe(true)
    expect(game.executed.join('\n')).toContain('__ok')

    const escaped = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, files: ['link.js'] }],
      token,
    )
    expect(escaped.body.ok).toBe(false)
    expect(game.executed.join('\n')).not.toContain('__secret')
  })
})
