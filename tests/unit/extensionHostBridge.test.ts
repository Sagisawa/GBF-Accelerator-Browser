import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  ipcHandlers,
  ipcOnListeners,
  mockAppGetVersion,
  mockAppGetAppPath,
  mockNotificationCtor,
  mockNotificationShow,
  notificationState,
} = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  ipcOnListeners: new Map<string, (...args: unknown[]) => unknown>(),
  mockAppGetVersion: vi.fn(() => '0.1.0-fallback'),
  mockAppGetAppPath: vi.fn(() => process.cwd()),
  mockNotificationCtor: vi.fn(),
  mockNotificationShow: vi.fn(),
  notificationState: { supported: false },
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: mockAppGetAppPath,
    getVersion: mockAppGetVersion,
  },
  dialog: {
    showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] })),
    showSaveDialog: vi.fn(async () => ({ canceled: true })),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, handler)
    }),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => unknown) => {
      ipcOnListeners.set(channel, listener)
    }),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
  BrowserWindow: vi.fn(),
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  Notification: class MockNotification {
    static isSupported(): boolean {
      return notificationState.supported
    }
    constructor(opts: unknown) {
      mockNotificationCtor(opts)
    }
    show(): void {
      mockNotificationShow()
    }
  },
}))

import { BrowserWindow, Menu } from 'electron'
import {
  resolveExtensionIconFromDir,
  resolveExtensionWindowIconPath,
} from '@main/appIcon'
import { resolveExtensionCompatProfile } from '@main/extensionCompatProfile'
import { createTarouCompatProfile } from '@main/extensionCompatProfile'
import { ExtensionHostBridge } from '@main/extensionHostBridge'
import { IpcBridge } from '@main/ipc'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { EngineInfo } from '@shared/types'

const activeBridges: ExtensionHostBridge[] = []
/** Deterministic DNS stub for remote-icon fetches (never touch live DNS in unit tests). */
const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }]
const activeServers: http.Server[] = []
const tempDirs: string[] = []

afterEach(async () => {
  ipcHandlers.clear()
  ipcOnListeners.clear()
  notificationState.supported = false
  mockNotificationCtor.mockClear()
  mockNotificationShow.mockClear()
  while (activeBridges.length > 0) {
    await activeBridges.pop()!.stop()
  }
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function createMockWebContents() {
  const dbgListeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const wcListeners = new Map<string, Array<(...args: unknown[]) => void>>()
  let attached = false
  const sendCommand = vi.fn(async () => ({}))
  const dbg = {
    isAttached: () => attached,
    attach: vi.fn(() => {
      attached = true
    }),
    detach: vi.fn(() => {
      attached = false
    }),
    sendCommand,
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      const list = dbgListeners.get(event) ?? []
      list.push(fn)
      dbgListeners.set(event, list)
    }),
    emit: (event: string, ...args: unknown[]) => {
      for (const fn of dbgListeners.get(event) ?? []) {
        fn({}, ...args)
      }
    },
  }
  const wc = {
    isDestroyed: () => false,
    debugger: dbg,
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => {
      const list = wcListeners.get(event) ?? []
      list.push(fn)
      wcListeners.set(event, list)
    }),
  }
  return { wc, dbg, sendCommand }
}

async function connectRawWs(port: number, token: string): Promise<net.Socket> {
  const wsKey = crypto.randomBytes(16).toString('base64')
  return new Promise<net.Socket>((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
      sock.write(
        [
          `GET /ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1`,
          `Host: 127.0.0.1:${port}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Key: ${wsKey}`,
          'Sec-WebSocket-Version: 13',
          '\r\n',
        ].join('\r\n'),
      )
    })
    let acc = Buffer.alloc(0)
    sock.on('data', (chunk) => {
      acc = Buffer.concat([acc, chunk])
      if (acc.includes('\r\n\r\n')) {
        resolve(sock)
      }
    })
    sock.on('error', reject)
  })
}

describe('ExtensionHostBridge hardening & per-WebContents CDP tracking', () => {
  it('tracks logical debugger attachment per WebContents so stale detach does not corrupt active tab', async () => {
    const oldMock = createMockWebContents()
    const newMock = createMockWebContents()
    let activeWc = oldMock.wc
    let activeTabId = 101

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => activeWc as never,
      getGameTabInfo: () => ({
        id: activeTabId,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/#raid',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    // chrome.debugger is manifest-gated: register the extension that drives CDP here.
    bridge.registerExtension(
      {
        extensionId: 'ext-dbg',
        extBaseUrl: 'chrome-extension://ext-dbg/',
        permissions: ['debugger'],
      },
      { primary: true },
    )
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const received: Array<Record<string, unknown>> = []
    const sock = await connectRawWs(port, token)
    sock.on('data', (chunk) => {
      let buf = chunk
      while (buf.length >= 2) {
        const opcode = buf[0] & 0x0f
        let len = buf[1] & 0x7f
        let offset = 2
        if (len === 126) {
          len = buf.readUInt16BE(2)
          offset = 4
        }
        if (buf.length < offset + len) break
        const text = buf.subarray(offset, offset + len).toString('utf8')
        buf = buf.subarray(offset + len)
        if (opcode === 0x1) {
          received.push(JSON.parse(text) as Record<string, unknown>)
        }
      }
    })

    const callRpc = async (method: string, args: unknown[]) => {
      const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({ method, args }),
      })
      return (await res.json()) as { ok: boolean; result: unknown }
    }

    // Attach old WebContents
    bridge.attachToGameWebContents(oldMock.wc as never)
    await callRpc('debugger.attach', [{ tabId: 101 }, '1.3'])

    // Switch to new WebContents and attach it
    activeWc = newMock.wc
    activeTabId = 202
    bridge.attachToGameWebContents(newMock.wc as never)
    await callRpc('debugger.attach', [{ tabId: 202 }, '1.3'])

    // Stale detach from old WebContents must NOT detach new WebContents or emit bogus onDetach
    oldMock.dbg.emit('detach', 'target_closed')

    const targetsRes = await callRpc('debugger.getTargets', [])
    expect(targetsRes.result).toEqual([
      expect.objectContaining({
        tabId: 202,
        attached: true,
      }),
    ])
    expect(received.some((m) => m.type === 'debugger.onDetach')).toBe(false)

    // Active WebContents events must still broadcast
    newMock.dbg.emit('message', 'Network.webSocketFrameReceived', {
      response: { payloadData: '42["ok"]' },
    })
    await vi.waitFor(() => {
      expect(
        received.some((m) => m.type === 'debugger.onEvent' && (m.source as { tabId: number }).tabId === 202),
      ).toBe(true)
    })

    sock.destroy()
  })

  it('destroys WebSocket clients that send oversized >4MB frame headers or unsafe lengths', async () => {
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const sock1 = await connectRawWs(port, token)
    const closed1 = new Promise<void>((resolve) => {
      sock1.once('close', () => resolve())
    })
    // Masked 64-bit binary frame claiming 5MB payload
    const header5Mb = Buffer.alloc(14)
    header5Mb[0] = 0x82
    header5Mb[1] = 0x80 | 127
    header5Mb.writeBigUInt64BE(BigInt(5 * 1024 * 1024), 2)
    sock1.write(header5Mb)
    await closed1
    expect(bridge.hasBackgroundWorkerClient()).toBe(false)

    const sock2 = await connectRawWs(port, token)
    const closed2 = new Promise<void>((resolve) => {
      sock2.once('close', () => resolve())
    })
    // Masked 64-bit frame with unsafe big integer length
    const headerUnsafe = Buffer.alloc(14)
    headerUnsafe[0] = 0x81
    headerUnsafe[1] = 0x80 | 127
    headerUnsafe.writeBigUInt64BE(0xffffffffffffffffn, 2)
    sock2.write(headerUnsafe)
    await closed2
    expect(bridge.hasBackgroundWorkerClient()).toBe(false)
  })

  it('localizes non-GBF context menu notice in en/ja while defaulting to zh', () => {
    let lang: 'zh' | 'en' | 'ja' = 'en'
    const onNotification = vi.fn()
    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://connect.mobage.jp/login',
        title: 'Mobage',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      getLanguage: () => lang,
      onNotification,
    })

    bridge.dispatchContextMenuClick('openSidePanel')
    expect(onNotification).toHaveBeenLastCalledWith({
      title: 'Notice',
      message: 'Please perform this action on the game page',
    })

    lang = 'ja'
    bridge.dispatchContextMenuClick('openSidePanel')
    expect(onNotification).toHaveBeenLastCalledWith({
      title: '通知',
      message: 'ゲームページ上で操作してください',
    })
  })

  it('routes popup window.open GBF links to companion window while keeping tabs.update on main gameView', async () => {
    let capturedWindowOpenHandler: ((details: { url: string }) => { action: string }) | null = null
    const mockPopupWin = {
      id: 77,
      isDestroyed: () => false,
      isAlwaysOnTop: () => false,
      isFocused: () => true,
      setAlwaysOnTop: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 380, height: 780 }),
      on: vi.fn(),
      once: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => {}),
      webContents: {
        id: 770,
        isDestroyed: () => false,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        getURL: () => 'chrome-extension://tarou/src/views/popup/main.html?WindowPanel1',
        setWindowOpenHandler: vi.fn((fn: (details: { url: string }) => { action: string }) => {
          capturedWindowOpenHandler = fn
        }),
        on: vi.fn(),
      },
    }
    vi.mocked(BrowserWindow).mockImplementationOnce((() => mockPopupWin) as never)

    const navigateGame = vi.fn()
    const openCompanionWindow = vi.fn()
    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://gbf.game.mbga.jp/#raid/123',
        title: 'GBF',
      }),
      navigateGame,
      openCompanionWindow,
      getDefaultGameEntry: () => 'web',
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    bridge.setExtensionMeta('chrome-extension://tarou/')
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    bridge.openExtensionPopup('src/views/popup/main.html?WindowPanel1')
    expect(capturedWindowOpenHandler).toBeTypeOf('function')

    const res = capturedWindowOpenHandler!({
      url: 'https://game.granbluefantasy.jp/#profile/24680',
    })
    expect(res).toEqual({ action: 'deny' })
    expect(openCompanionWindow).toHaveBeenCalledTimes(1)
    expect(openCompanionWindow).toHaveBeenCalledWith('https://gbf.game.mbga.jp/#profile/24680')
    expect(navigateGame).not.toHaveBeenCalled()

    // chrome.tabs.create (Tarou loadUrl(..., true)) also opens in companion window
    const createRpcRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'tabs.create',
        args: [{ url: 'https://game.granbluefantasy.jp/#profile/13579' }],
      }),
    })
    expect((await createRpcRes.json()) as { ok: boolean }).toMatchObject({ ok: true })
    expect(openCompanionWindow).toHaveBeenCalledTimes(2)
    expect(openCompanionWindow).toHaveBeenLastCalledWith('https://gbf.game.mbga.jp/#profile/13579')
    expect(navigateGame).not.toHaveBeenCalled()

    // tabs.update (e.g. SkipQuest / quest jump) still navigates main gameView
    const rpcRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'tabs.update',
        args: [1, { url: 'https://game.granbluefantasy.jp/#quest/supporter/12345/28' }],
      }),
    })
    expect((await rpcRes.json()) as { ok: boolean }).toMatchObject({ ok: true })
    expect(navigateGame).toHaveBeenCalledWith(
      'https://game.granbluefantasy.jp/#quest/supporter/12345/28',
    )
  })

  it('resolves generic extension icons from session.extensions and manifest.json with traversal protection', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-icon-'))
    tempDirs.push(tmp)

    const outsideSecret = path.join(tmp, 'secret.png')
    fs.writeFileSync(outsideSecret, Buffer.from([1, 2, 3, 4]))

    const extA = path.join(tmp, 'ext-a')
    fs.mkdirSync(path.join(extA, 'images'), { recursive: true })
    fs.writeFileSync(path.join(extA, 'images', 'logo-48.png'), Buffer.from([1, 2, 3, 4]))
    fs.writeFileSync(path.join(extA, 'images', 'logo-128.png'), Buffer.from([1, 2, 3, 4]))
    fs.writeFileSync(
      path.join(extA, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Custom Ext A',
        icons: {
          '48': './images/logo-48.png',
          '128': './images/logo-128.png',
        },
      }),
      'utf8',
    )

    const extB = path.join(tmp, 'ext-b')
    fs.mkdirSync(path.join(extB, 'icons'), { recursive: true })
    fs.writeFileSync(path.join(extB, 'icons', 'action.png'), Buffer.from([1, 2, 3, 4]))
    fs.writeFileSync(
      path.join(extB, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Custom Ext B',
        icons: { '128': '../secret.png' },
        action: { default_icon: '/icons/action.png' },
      }),
      'utf8',
    )

    expect(resolveExtensionIconFromDir(extA)).toBe(
      fs.realpathSync(path.join(extA, 'images', 'logo-128.png')),
    )
    expect(resolveExtensionIconFromDir(extB)).toBe(
      fs.realpathSync(path.join(extB, 'icons', 'action.png')),
    )

    const fakeSession = {
      extensions: {
        getExtension: (id: string) =>
          id === 'extbid'
            ? {
                id: 'extbid',
                name: 'Custom Ext B',
                url: 'chrome-extension://extbid/',
                path: extB,
                manifest: {
                  icons: { '128': '../secret.png' },
                  action: { default_icon: 'icons/action.png' },
                },
              }
            : null,
        getAllExtensions: () => [],
      },
    }

    expect(
      resolveExtensionWindowIconPath({
        url: 'chrome-extension://extbid/popup.html',
        session: fakeSession,
        fallbackExtensionDir: extA,
      }),
    ).toBe(fs.realpathSync(path.join(extB, 'icons', 'action.png')))

    expect(
      resolveExtensionWindowIconPath({
        url: 'https://example.com/popup.html',
        session: fakeSession,
        fallbackExtensionDir: extA,
      }),
    ).toBeUndefined()
  })

  it('uses the loaded extension native icon and name for extension popup BrowserWindows', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-popup-icon-'))
    tempDirs.push(tmp)

    const extDir = path.join(tmp, 'generic-ext')
    fs.mkdirSync(path.join(extDir, 'custom'), { recursive: true })
    const customIconPath = path.join(extDir, 'custom', 'badge-128.png')
    fs.writeFileSync(customIconPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    fs.writeFileSync(
      path.join(extDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Generic Helper',
        icons: { '128': './custom/badge-128.png' },
      }),
      'utf8',
    )

    let capturedOptions: Record<string, unknown> | undefined
    const mockPopupWin = {
      id: 88,
      isDestroyed: () => false,
      isAlwaysOnTop: () => false,
      isFocused: () => true,
      setAlwaysOnTop: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 380, height: 780 }),
      on: vi.fn(),
      once: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => {}),
      webContents: {
        id: 880,
        isDestroyed: () => false,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        getURL: () => 'chrome-extension://genext/src/views/popup/main.html?WindowPanel1',
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
      },
    }
    vi.mocked(BrowserWindow).mockImplementationOnce(((opts: Record<string, unknown>) => {
      capturedOptions = opts
      return mockPopupWin
    }) as never)

    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () =>
        ({
          extensions: {
            getExtension: (id: string) =>
              id === 'genext'
                ? {
                    id: 'genext',
                    name: 'Generic Helper',
                    url: 'chrome-extension://genext/',
                    path: extDir,
                    manifest: {
                      name: 'Generic Helper',
                      icons: { '128': './custom/badge-128.png' },
                    },
                  }
                : null,
          },
        }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    bridge.setExtensionMeta('chrome-extension://genext/', {
      extensionDir: extDir,
      extensionName: 'Generic Helper',
    })
    await bridge.start()
    activeBridges.push(bridge)

    bridge.openExtensionPopup('src/views/popup/main.html?WindowPanel1')
    expect(capturedOptions).toBeDefined()
    expect(capturedOptions?.icon).toBe(fs.realpathSync(customIconPath))
    expect(capturedOptions?.title).toBe('Generic Helper')
  })

  it('keeps url-less windows.create separate from actionPopupPath/sidePanelPath and delegates quick views via compatProfile', async () => {
    const createMockPopup = (id: number, currentUrl: string) => ({
      id,
      isDestroyed: () => false,
      isAlwaysOnTop: () => false,
      isFocused: () => true,
      setAlwaysOnTop: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 820, height: 760 }),
      on: vi.fn(),
      once: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => {}),
      webContents: {
        id: id * 10,
        isDestroyed: () => false,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        getURL: () => currentUrl,
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
      },
    })

    const blankWin = createMockPopup(91, 'about:blank')
    const actionWin = createMockPopup(92, 'chrome-extension://genext/ui/popup.html')
    vi.mocked(BrowserWindow)
      .mockImplementationOnce((() => blankWin) as never)
      .mockImplementationOnce((() => actionWin) as never)

    const genericProfile = resolveExtensionCompatProfile({ name: 'Plain Helper' })
    const tarouProfile = resolveExtensionCompatProfile({ name: 'Tarou' })

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 7,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      compatProfile: genericProfile,
    })
    bridge.setExtensionMeta('chrome-extension://genext/', {
      extensionName: 'Plain Helper',
      actionPopupPath: 'ui/popup.html',
      sidePanelPath: 'ui/side.html',
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    expect(bridge.resolveQuickViewPath('WindowPanel', 7)).toBeNull()
    expect(tarouProfile.resolveQuickViewPath?.('WindowPanel', 7)).toBe(
      'src/views/popup/main.html?WindowPanel7',
    )
    expect(tarouProfile.resolveQuickViewPath?.('ArtifactBox', 7)).toBe(
      'src/views/popup/main.html?ArtifactBox',
    )

    // Calling windows.create({}) without url must NOT open actionPopupPath or sidePanelPath
    const winRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({ method: 'windows.create', args: [{}] }),
    })
    expect(winRes.status).toBe(200)
    expect(blankWin.loadURL).toHaveBeenCalledWith('about:blank')

    // Clicking extension action opens explicit actionPopupPath
    bridge.dispatchActionClicked()
    expect(actionWin.loadURL).toHaveBeenCalledWith('chrome-extension://genext/ui/popup.html')
  })

  it('propagates generic extension display name to context menus and notifications', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-meta-generic-'))
    tempDirs.push(tmp)

    const extDir = path.join(tmp, 'ext')
    fs.mkdirSync(path.join(extDir, 'icons'), { recursive: true })
    const badgeBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
    fs.writeFileSync(path.join(extDir, 'icons', 'badge.png'), badgeBytes)
    fs.writeFileSync(
      path.join(extDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'My Generic Ext',
        icons: { '48': './icons/badge.png' },
      }),
      'utf8',
    )

    const menuUpdates: Array<{ items: Array<{ id: string; title: string }>; name?: string }> = []
    const desktopPayloads: Array<{
      id: string
      sourceName: string
      title: string
      message: string
      badgeIconDataUrl?: string
    }> = []

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () =>
        ({
          extensions: {
            getExtension: (id: string) =>
              id === 'myext'
                ? {
                    id: 'myext',
                    name: 'My Generic Ext',
                    url: 'chrome-extension://myext/',
                    path: extDir,
                    manifest: {
                      name: 'My Generic Ext',
                      icons: { '48': './icons/badge.png' },
                    },
                  }
                : null,
          },
        }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      onContextMenuItemsChanged: (items, extensionName) => {
        menuUpdates.push({ items, name: extensionName })
      },
      showDesktopNotification: (payload) => {
        desktopPayloads.push(payload)
      },
    })
    bridge.setExtensionMeta('chrome-extension://myext/', {
      extensionDir: extDir,
      extensionName: 'My Generic Ext',
    })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'contextMenus.create',
        args: [{ id: 'openTool', title: 'Open Tool', contexts: ['all'] }],
      }),
    })
    expect(menuUpdates).toEqual([
      {
        items: [{ id: 'openTool', title: 'Open Tool', contexts: ['all'] }],
        name: 'My Generic Ext',
      },
    ])

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: ['', { message: 'Ready' }],
      }),
    })

    await vi.waitFor(() => {
      expect(desktopPayloads.length).toBe(1)
    })
    expect(desktopPayloads[0]).toMatchObject({
      sourceName: 'My Generic Ext',
      title: 'My Generic Ext',
      message: 'Ready',
      badgeIconDataUrl: `data:image/png;base64,${badgeBytes.toString('base64')}`,
    })
    expect(desktopPayloads[0].id.startsWith('ext-')).toBe(true)
  })

  it('skips setBounds on focus-only windows.update and syncs dock size when width/height change', async () => {
    const popupBounds = { x: 900, y: 120, width: 380, height: 600 }
    const popupWin = {
      id: 95,
      isDestroyed: () => false,
      isAlwaysOnTop: () => false,
      isFocused: () => false,
      setAlwaysOnTop: vi.fn(),
      focus: vi.fn(),
      getBounds: vi.fn(() => ({ ...popupBounds })),
      setBounds: vi.fn((next: { x: number; y: number; width: number; height: number }) => {
        Object.assign(popupBounds, next)
      }),
      on: vi.fn(),
      once: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => {}),
      webContents: {
        id: 950,
        isDestroyed: () => false,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        getURL: () => 'chrome-extension://ext95/popup.html',
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
      },
    }
    vi.mocked(BrowserWindow).mockImplementationOnce((() => popupWin) as never)

    const syncWindowSize = vi.fn()
    const dockManager = {
      resolveInitialBounds: () => ({
        bounds: { ...popupBounds },
        dockSide: 'right' as const,
      }),
      getPlacement: () => null,
      registerWindow: vi.fn(),
      getWindowDesiredSize: () => ({ width: 380, height: 600 }),
      syncWindowSize,
      syncAllDockedWindows: vi.fn(),
    }

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      getDockManager: () => dockManager as never,
    })
    bridge.setExtensionMeta('chrome-extension://ext95/', { extensionName: 'Popup Ext' })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'windows.create',
        args: [{ url: 'popup.html', type: 'popup', width: 380, height: 600 }],
      }),
    })

    // Focus-only update must NOT trigger setBounds (which inflates size on fractional DPI)
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'windows.update',
        args: [95, { focused: true }],
      }),
    })
    expect(popupWin.focus).toHaveBeenCalledTimes(1)
    expect(popupWin.setBounds).not.toHaveBeenCalled()
    expect(syncWindowSize).not.toHaveBeenCalled()

    // Move-only update uses canonical dock desiredSize (380x600) instead of DPI-inflated getBounds()
    popupBounds.width = 382
    popupBounds.height = 602
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'windows.update',
        args: [95, { left: 120, top: 140 }],
      }),
    })
    expect(popupWin.setBounds).toHaveBeenCalledWith({ x: 120, y: 140, width: 380, height: 600 })
    expect(syncWindowSize).not.toHaveBeenCalled()

    // Explicit geometry update applies setBounds and syncs dock desiredSize
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'windows.update',
        args: [95, { width: 500, height: 680 }],
      }),
    })
    expect(popupWin.setBounds).toHaveBeenCalledTimes(2)
    expect(syncWindowSize).toHaveBeenCalledWith(expect.any(String), { width: 500, height: 680 })
  })

  it('routes notifications.create and notifications.update according to getNotificationPreferences across all 4 combinations', async () => {
    notificationState.supported = true
    let prefs = { inGameToastEnabled: true, desktopNotificationEnabled: true }
    const onNotification = vi.fn()
    const showDesktopNotification = vi.fn()

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      onNotification,
      showDesktopNotification,
      getNotificationPreferences: () => prefs,
      lookupHostname: publicLookup,
    })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const callRpc = (method: string, args: unknown[]) =>
      fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({ method, args }),
      })

    // 1. Both enabled
    await callRpc('notifications.create', ['n1', { title: 'Ext', message: 'Both on' }])
    await vi.waitFor(() => {
      expect(onNotification).toHaveBeenCalledTimes(1)
      expect(showDesktopNotification).toHaveBeenCalledTimes(1)
    })

    // 2. In-game only (desktop disabled -> no desktop popup, no native Electron Notification fallback)
    prefs = { inGameToastEnabled: true, desktopNotificationEnabled: false }
    await callRpc('notifications.update', ['n1', { title: 'Ext', message: 'In-game only' }])
    await vi.waitFor(() => {
      expect(onNotification).toHaveBeenCalledTimes(2)
    })
    expect(showDesktopNotification).toHaveBeenCalledTimes(1)
    expect(mockNotificationCtor).not.toHaveBeenCalled()
    expect(mockNotificationShow).not.toHaveBeenCalled()

    // 3. Desktop only (in-game disabled)
    prefs = { inGameToastEnabled: false, desktopNotificationEnabled: true }
    await callRpc('notifications.create', ['n2', { title: 'Ext', message: 'Desktop only' }])
    await vi.waitFor(() => {
      expect(showDesktopNotification).toHaveBeenCalledTimes(2)
    })
    expect(onNotification).toHaveBeenCalledTimes(2)

    // 4. Both disabled
    prefs = { inGameToastEnabled: false, desktopNotificationEnabled: false }
    await callRpc('notifications.update', ['n2', { title: 'Ext', message: 'Both off' }])
    await new Promise((r) => setTimeout(r, 30))
    expect(onNotification).toHaveBeenCalledTimes(2)
    expect(showDesktopNotification).toHaveBeenCalledTimes(2)
    expect(mockNotificationCtor).not.toHaveBeenCalled()
    expect(mockNotificationShow).not.toHaveBeenCalled()
  })

  it('does not fall back to native Electron Notification when desktopNotificationEnabled is false and showDesktopNotification is omitted', async () => {
    notificationState.supported = true
    const onNotification = vi.fn()

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      onNotification,
      getNotificationPreferences: () => ({
        inGameToastEnabled: true,
        desktopNotificationEnabled: false,
      }),
    })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: ['n-native', { title: 'Ext', message: 'In-game only without overlay' }],
      }),
    })

    await vi.waitFor(() => {
      expect(onNotification).toHaveBeenCalledTimes(1)
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(mockNotificationCtor).not.toHaveBeenCalled()
    expect(mockNotificationShow).not.toHaveBeenCalled()
  })

  it('skips showDesktopNotification if desktopNotificationEnabled becomes false while fetching remote icon', async () => {
    let prefs = { inGameToastEnabled: true, desktopNotificationEnabled: true }
    let resolveFetch!: (resp: Response) => void
    const sessionFetch = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    )
    const onNotification = vi.fn()
    const showDesktopNotification = vi.fn()

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({ fetch: sessionFetch }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      onNotification,
      showDesktopNotification,
      getNotificationPreferences: () => prefs,
      lookupHostname: publicLookup,
    })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: [
          'n-race',
          {
            title: 'Ext',
            message: 'Delayed icon',
            iconUrl: 'https://example.test/icon.png',
          },
        ],
      }),
    })

    await vi.waitFor(() => {
      expect(sessionFetch).toHaveBeenCalledTimes(1)
    })
    expect(onNotification).toHaveBeenCalledTimes(1)

    prefs = { inGameToastEnabled: true, desktopNotificationEnabled: false }
    resolveFetch(
      new Response(Buffer.from([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
    )
    await new Promise((r) => setTimeout(r, 30))
    expect(showDesktopNotification).not.toHaveBeenCalled()
  })

  it('keeps synchronous context menu feedback visible in-window even when inGameToastEnabled is false, while respecting desktopNotificationEnabled', async () => {
    notificationState.supported = true
    const onNotification = vi.fn()
    const showDesktopNotification = vi.fn()

    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://connect.mobage.jp/login',
        title: 'Mobage',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      getLanguage: () => 'zh',
      onNotification,
      showDesktopNotification,
      getNotificationPreferences: () => ({
        inGameToastEnabled: false,
        desktopNotificationEnabled: false,
      }),
    })

    bridge.dispatchContextMenuClick('openSidePanel')
    expect(onNotification).toHaveBeenCalledWith({
      title: '通知',
      message: '请在游戏页面进行操作',
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(showDesktopNotification).not.toHaveBeenCalled()
    expect(mockNotificationCtor).not.toHaveBeenCalled()
  })
})

describe('IpcBridge hardening, dead channel cleanup, and SSE reconnect', () => {
  it('removes dead IPC channels and validates ENGINE_CONTROL_REQUEST method/path', async () => {
    expect('GAME_URL_CHANGED' in IPC_CHANNELS).toBe(false)
    expect('FLOATING_BALL_SET_DRAG_MODE' in IPC_CHANNELS).toBe(false)
    expect('LAYOUT_SET_DRAGGING' in IPC_CHANNELS).toBe(false)

    const backend = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, method: req.method, url: req.url }))
    })
    await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', () => resolve()))
    activeServers.push(backend)
    const addr = backend.address() as net.AddressInfo

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipc-meta-'))
    tempDirs.push(tmp)
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '9.8.7' }), 'utf8')
    mockAppGetAppPath.mockReturnValue(tmp)

    const removePlacement = vi.fn()
    const deleteProfile = vi.fn(async (id: string) => ({
      ok: id === 'alt1',
      profiles: [],
      ...(id === 'alt1' ? {} : { error: 'not found' }),
    }))
    const sendToMainWindow = vi.fn()

    let engineInfo: EngineInfo = {
      mode: 'unavailable',
      proxyPort: 0,
      controlPort: 0,
      binaryPath: null,
      baseDir: tmp,
      detectedCacheDir: '',
      cacheSource: '',
      caFingerprint256: null,
      error: null,
    }

    const fakeShellWc = { id: 101 }
    const fakeOtherWc = { id: 999 }
    const shellEvent = { sender: fakeShellWc }
    const unauthEvent = { sender: fakeOtherWc }

    const bridge = new IpcBridge({
      engineManager: {
        getInfo: () => engineInfo,
        getOrLoadPinnedCa: vi.fn(),
      } as never,
      managedProxyManager: {
        getState: vi.fn(),
        setFollowSystemProxy: vi.fn(),
        syncIfNeeded: vi.fn(),
      } as never,
      appSettingsManager: {
        getSettings: () => ({ language: 'zh' }),
      } as never,
      profileManager: {
        deleteProfile,
        setGetLanguage: vi.fn(),
      } as never,
      bookmarkManager: {} as never,
      gestureManager: {} as never,
      coordinator: {
        getPrimaryRuntime: () =>
          ({
            windowDockManager: { removePlacement },
          }) as never,
        getRuntime: () => null,
        listRuntimes: () =>
          [
            {
              sendToMainWindow,
              windowManager: { getShellWebContents: () => fakeShellWc },
            },
          ] as never,
        resolveRuntimeBySender: () => null,
        openProfile: vi.fn(),
        switchProfile: vi.fn(),
        setProfileDockMode: vi.fn(),
        getEffectiveDockState: vi.fn(),
      },
    })

    bridge.registerHandlers()
    expect(ipcOnListeners.has('layout:setDragging')).toBe(false)

    // APP_GET_META caches version after first readFileSync
    const getMeta = ipcHandlers.get(IPC_CHANNELS.APP_GET_META)!
    expect((getMeta({}) as { version: string }).version).toBe('9.8.7')
    fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ version: '0.0.1' }), 'utf8')
    expect((getMeta({}) as { version: string }).version).toBe('9.8.7')

    // PROFILE_DELETE cleans up leftover dock placement on success only and rejects non-shell senders
    const handleDelete = ipcHandlers.get(IPC_CHANNELS.PROFILE_DELETE)!
    await expect(handleDelete(unauthEvent, 'alt1')).resolves.toMatchObject({ ok: false })
    expect(deleteProfile).not.toHaveBeenCalled()
    await handleDelete(shellEvent, 'missing')
    expect(removePlacement).not.toHaveBeenCalled()
    await handleDelete(shellEvent, 'alt1')
    expect(removePlacement).toHaveBeenCalledWith('profile:alt1')

    // ENGINE_CONTROL_REQUEST validation & sender check
    engineInfo = { ...engineInfo, mode: 'spawned', controlPort: addr.port }
    const handleCtrl = ipcHandlers.get(IPC_CHANNELS.ENGINE_CONTROL_REQUEST)!

    const deniedCtrl = (await handleCtrl(unauthEvent, {
      method: 'GET',
      path: '/api/status',
    })) as { ok: boolean; status: number }
    expect(deniedCtrl).toMatchObject({ ok: false, status: 403 })

    const badMethod = (await handleCtrl(shellEvent, { method: 'TRACE', path: '/api/status' })) as {
      ok: boolean
      status: number
    }
    expect(badMethod).toMatchObject({ ok: false, status: 400 })

    const protoRel = (await handleCtrl(shellEvent, { method: 'GET', path: '//evil.example/api/status' })) as {
      ok: boolean
      status: number
    }
    expect(protoRel).toMatchObject({ ok: false, status: 400 })

    const nonApi = (await handleCtrl(shellEvent, { method: 'GET', path: '/secret' })) as {
      ok: boolean
      status: number
    }
    expect(nonApi).toMatchObject({ ok: false, status: 400 })

    const traversal = (await handleCtrl(shellEvent, { method: 'GET', path: '/api/../secret' })) as {
      ok: boolean
      status: number
    }
    expect(traversal).toMatchObject({ ok: false, status: 400 })

    const validPatch = (await handleCtrl(shellEvent, { method: 'PATCH', path: 'api/status' })) as {
      ok: boolean
      status: number
      data: { method: string; url: string }
    }
    expect(validPatch.ok).toBe(true)
    expect(validPatch.data).toEqual({ ok: true, method: 'PATCH', url: '/api/status' })

    // startSseBridge() starts even when initially unavailable and reads updated port dynamically
    const sseServer = http.createServer((req, res) => {
      if (req.url === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('event: status\ndata: {"hits":42}\n\n')
      } else {
        res.writeHead(404)
        res.end()
      }
    })
    await new Promise<void>((resolve) => sseServer.listen(0, '127.0.0.1', () => resolve()))
    activeServers.push(sseServer)
    const sseAddr = sseServer.address() as net.AddressInfo

    engineInfo = { ...engineInfo, mode: 'unavailable', controlPort: 0 }
    bridge.startSseBridge()
    // Engine becomes available later on sseAddr.port
    engineInfo = { ...engineInfo, mode: 'spawned', controlPort: sseAddr.port }

    await vi.waitFor(
      () => {
        expect(sendToMainWindow).toHaveBeenCalledWith(IPC_CHANNELS.ENGINE_SSE_STATUS, { hits: 42 })
      },
      { timeout: 5000 },
    )

    bridge.dispose()
  })

  it('rejects upgrades off /ws and never throws on a malformed request target', async () => {
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 201,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const statusLine = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
        sock.write(
          [
            `GET /not-ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1`,
            `Host: 127.0.0.1:${port}`,
            'Upgrade: websocket',
            'Connection: Upgrade',
            `Sec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}`,
            'Sec-WebSocket-Version: 13',
            '\r\n',
          ].join('\r\n'),
        )
      })
      let acc = ''
      sock.on('data', (chunk) => {
        acc += chunk.toString('utf8')
        if (acc.includes('\r\n\r\n')) {
          resolve(acc.split('\r\n')[0] ?? '')
          sock.destroy()
        }
      })
      sock.on('error', reject)
    })
    expect(statusLine).toContain('404')

    // A malformed absolute target throws inside `new URL`; the handler must answer and close.
    const fakeSocket = { write: vi.fn(), destroy: vi.fn() }
    const handler = bridge as unknown as {
      handleWsUpgrade(req: unknown, socket: unknown): void
    }
    expect(() => handler.handleWsUpgrade({ url: 'http://[', headers: {} }, fakeSocket)).not.toThrow()
    expect(fakeSocket.write).toHaveBeenCalledWith(expect.stringContaining('400'))
    expect(fakeSocket.destroy).toHaveBeenCalled()
  })
})

describe('notification icon fetching hardening', () => {
  it('fetches only https images with an image/* content type and refuses loopback endpoints', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('html')) {
        return new Response('<html>nope</html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      }
      return new Response(new Uint8Array(Buffer.from('REMOTE-ICON-BYTES', 'utf8')), {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    })
    const desktopPayloads: Array<{ iconDataUrl?: string; sourceName?: string }> = []
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () =>
        ({
          fetch: fetchMock,
          extensions: { getExtension: () => null, getAllExtensions: () => [] },
        }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      showDesktopNotification: (payload) => {
        desktopPayloads.push({ iconDataUrl: payload.iconDataUrl, sourceName: payload.sourceName })
      },
      getNotificationPreferences: () => ({
        inGameToastEnabled: false,
        desktopNotificationEnabled: true,
      }),
      lookupHostname: publicLookup,
    })
    bridge.registerExtension({
      extensionId: 'ext-remote',
      extBaseUrl: 'chrome-extension://ext-remote/',
      extensionName: 'Remote Icons',
    })
    await bridge.start()
    activeBridges.push(bridge)
    const token = bridge.getExtensionToken('ext-remote')!

    const sendNotification = async (iconUrl: string) => {
      const res = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({
          method: 'notifications.create',
          args: ['', { message: 'Ready', iconUrl }],
        }),
      })
      expect(res.status).toBe(200)
      await vi.waitFor(() => {
        expect(desktopPayloads.length).toBeGreaterThan(0)
      })
      return desktopPayloads.at(-1)!.iconDataUrl
    }

    const imageIcon = await sendNotification('https://cdn.example/icon.png')
    expect(imageIcon).toBe(
      `data:image/png;base64,${Buffer.from('REMOTE-ICON-BYTES').toString('base64')}`,
    )

    fetchMock.mockClear()
    const htmlIcon = await sendNotification('https://cdn.example/icon-html.png')
    expect(htmlIcon ?? '').not.toContain('data:text/html')
    expect(htmlIcon ?? '').not.toContain(Buffer.from('REMOTE-ICON-BYTES').toString('base64'))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockClear()
    await sendNotification('http://127.0.0.1:65530/icon.png')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('wires compatProfile popup context menu extras with live language for WindowPanel and omits them on ArtifactBox', () => {
    const createPopupStub = (id: number, liveUrl: string) => {
      const wcListeners = new Map<string, (...args: unknown[]) => void>()
      return {
        id,
        isDestroyed: () => false,
        isMinimized: () => false,
        isFocused: () => true,
        isAlwaysOnTop: () => false,
        setAlwaysOnTop: vi.fn(),
        show: vi.fn(),
        showInactive: vi.fn(),
        focus: vi.fn(),
        restore: vi.fn(),
        close: vi.fn(),
        loadURL: vi.fn(async () => {}),
        getBounds: () => ({ x: 0, y: 0, width: 380, height: 780 }),
        getTitle: () => 'Tarou',
        on: vi.fn(),
        webContents: {
          id: 5000 + id,
          isDestroyed: () => false,
          setBackgroundThrottling: vi.fn(),
          setAudioMuted: vi.fn(),
          setZoomFactor: vi.fn(),
          insertCSS: vi.fn(async () => 'css-key'),
          getURL: () => liveUrl,
          setWindowOpenHandler: vi.fn(),
          on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
            wcListeners.set(event, cb)
          }),
          once: vi.fn(),
          reload: vi.fn(),
          openDevTools: vi.fn(),
        },
        emitContextMenu: () => {
          wcListeners.get('context-menu')?.({}, {
            isEditable: false,
            selectionText: '',
            editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: true },
          })
        },
      }
    }

    const windowPanelWin = createPopupStub(701, 'chrome-extension://tarou/src/views/sidePanel/main.html?1')
    const artifactBoxWin = createPopupStub(702, 'chrome-extension://tarou/src/views/popup/main.html?ArtifactBox')
    vi.mocked(BrowserWindow)
      .mockImplementationOnce((() => windowPanelWin) as never)
      .mockImplementationOnce((() => artifactBoxWin) as never)

    let autoScale = false
    const onToggleAutoScale = vi.fn((next: boolean) => {
      autoScale = next
    })
    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile({
        isAutoScaleEnabled: () => autoScale,
        onToggleAutoScale,
      }),
      getLanguage: () => 'en',
      getMainWindow: () => null,
      getGameSession: () =>
        ({ extensions: { getExtension: () => null, getAllExtensions: () => [] } }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    bridge.registerExtension({
      extensionId: 'tarou',
      extBaseUrl: 'chrome-extension://tarou/',
      extensionName: 'Tarou',
      compatProfile: createTarouCompatProfile({
        isAutoScaleEnabled: () => autoScale,
        onToggleAutoScale,
      }),
    })

    const buildFromTemplate = vi.mocked(Menu.buildFromTemplate)
    buildFromTemplate.mockClear()

    // WindowPanel popup: shows English "Scale with Width" checkbox and updates state when clicked.
    bridge.openExtensionPopup('src/views/popup/main.html?WindowPanel1', 'tarou')
    windowPanelWin.emitContextMenu()
    const firstTemplate = buildFromTemplate.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      type?: string
      checked?: boolean
      click?: () => void
    }>
    const scaleItem = firstTemplate.find((item) => item.label === 'Scale with Width')
    expect(scaleItem).toMatchObject({ type: 'checkbox', checked: false })
    scaleItem?.click?.()
    expect(onToggleAutoScale).toHaveBeenCalledWith(true)

    windowPanelWin.emitContextMenu()
    const secondTemplate = buildFromTemplate.mock.calls.at(-1)?.[0] as Array<{
      label?: string
      type?: string
      checked?: boolean
    }>
    expect(secondTemplate.find((item) => item.label === 'Scale with Width')).toMatchObject({
      type: 'checkbox',
      checked: true,
    })

    // ArtifactBox popup: does not show the sidePanel/WindowPanel scaling checkbox.
    bridge.openExtensionPopup('src/views/popup/main.html?ArtifactBox', 'tarou')
    artifactBoxWin.emitContextMenu()
    const artifactTemplate = buildFromTemplate.mock.calls.at(-1)?.[0] as Array<{
      label?: string
    }>
    expect(artifactTemplate.some((item) => item.label === 'Scale with Width')).toBe(false)
  })

  it('falls back stale positive tab IDs to gameTab only for opt-in compat profiles while preserving cross-extension isolation', async () => {
    const foreignPopupWin = {
      id: 90,
      isDestroyed: () => false,
      isMinimized: () => false,
      isFocused: () => false,
      isAlwaysOnTop: () => false,
      setAlwaysOnTop: vi.fn(),
      show: vi.fn(),
      showInactive: vi.fn(),
      focus: vi.fn(),
      restore: vi.fn(),
      getBounds: () => ({ x: 0, y: 0, width: 400, height: 400 }),
      on: vi.fn(),
      once: vi.fn(),
      close: vi.fn(),
      loadURL: vi.fn(async () => {}),
      webContents: {
        id: 990,
        isDestroyed: () => false,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        getURL: () => 'chrome-extension://custom-ext/popup.html',
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
      },
    }
    vi.mocked(BrowserWindow).mockImplementationOnce((() => foreignPopupWin) as never)

    const navigateGame = vi.fn()
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 42,
        windowId: 7,
        url: 'https://game.granbluefantasy.jp/#raid_multi/555',
        title: 'GBF',
      }),
      navigateGame,
      getSidePanelInfo: () => ({ mounted: true, url: 'chrome-extension://tarou/src/views/sidePanel/main.html' }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port } = await bridge.start()
    activeBridges.push(bridge)

    const tarouToken = bridge.issueBridgeToken()
    bridge.registerExtension(
      {
        extensionId: 'tarou',
        extBaseUrl: 'chrome-extension://tarou/',
        extensionName: 'Tarou',
        compatProfile: createTarouCompatProfile(),
        bridgeToken: tarouToken,
      },
      { primary: true },
    )
    const customToken = bridge.issueBridgeToken()
    bridge.registerExtension(
      {
        extensionId: 'custom-ext',
        extBaseUrl: 'chrome-extension://custom-ext/',
        extensionName: 'Custom',
        bridgeToken: customToken,
      },
      { primary: false },
    )
    bridge.openExtensionPopup('popup.html', 'custom-ext')

    const rpc = async (token: string, method: string, args: unknown[]) => {
      const res = await fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({ method, args }),
      })
      return (await res.json()) as { ok: boolean; result?: Record<string, unknown>; error?: string }
    }

    // Tarou: stale positive tab ID from an earlier session resolves to the live gameTab.
    const tarouStaleGet = await rpc(tarouToken, 'tabs.get', [3])
    expect(tarouStaleGet).toEqual({
      ok: true,
      result: {
        id: 42,
        windowId: 7,
        active: true,
        url: 'https://game.granbluefantasy.jp/#raid_multi/555',
        title: 'GBF',
      },
    })

    // Tarou: 0 and negative IDs keep error semantics (disconnected obTabId).
    expect((await rpc(tarouToken, 'tabs.get', [0])).ok).toBe(false)
    expect((await rpc(tarouToken, 'tabs.get', [-1])).ok).toBe(false)

    // Tarou: another extension's live popup tab ID is NEVER redirected to gameTab.
    const tarouForeignGet = await rpc(tarouToken, 'tabs.get', [990])
    expect(tarouForeignGet.ok).toBe(false)
    expect(tarouForeignGet.error).toContain('No tab with id: 990')

    // Tarou: tabs.update with stale positive tab ID navigates main gameView, but not foreign popup ID.
    const tarouStaleUpdate = await rpc(tarouToken, 'tabs.update', [
      3,
      { url: 'https://game.granbluefantasy.jp/#quest/supporter/1/28' },
    ])
    expect(tarouStaleUpdate.ok).toBe(true)
    expect(navigateGame).toHaveBeenCalledTimes(1)
    expect(navigateGame).toHaveBeenLastCalledWith(
      'https://game.granbluefantasy.jp/#quest/supporter/1/28',
    )
    await rpc(tarouToken, 'tabs.update', [990, { url: 'https://game.granbluefantasy.jp/#mypage' }])
    expect(navigateGame).toHaveBeenCalledTimes(1)

    // Generic extension: stale positive tab ID keeps strict Chrome behavior.
    expect((await rpc(customToken, 'tabs.get', [3])).ok).toBe(false)
    await rpc(customToken, 'tabs.update', [3, { url: 'https://game.granbluefantasy.jp/#mypage' }])
    expect(navigateGame).toHaveBeenCalledTimes(1)
  })

  it('keeps the WS heartbeat timer idle when no clients are connected and starts/stops it on demand', async () => {
    const net = await import('node:net')
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const internals = bridge as unknown as { heartbeatTimer: NodeJS.Timeout | null }
    expect(internals.heartbeatTimer).toBeNull()

    const client = net.createConnection({ host: '127.0.0.1', port })
    await new Promise<void>((resolve, reject) => {
      client.once('error', reject)
      client.once('connect', () => {
        client.write(
          `GET /ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${port}\r\n` +
            `Upgrade: websocket\r\n` +
            `Connection: Upgrade\r\n` +
            `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
            `Sec-WebSocket-Version: 13\r\n\r\n`,
        )
      })
      client.once('data', () => resolve())
    })

    await vi.waitFor(() => {
      expect(internals.heartbeatTimer).not.toBeNull()
    })

    client.destroy()
    await vi.waitFor(() => {
      expect(internals.heartbeatTimer).toBeNull()
    })
  })

  it('encodes Network.webSocketFrameReceived once and fans it out only to attached extensions', async () => {
    const { EventEmitter } = await import('node:events')
    const net = await import('node:net')

    const debuggerEmitter = new EventEmitter()
    let isAttached = false
    const gameWc = Object.assign(new EventEmitter(), {
      id: 77,
      isDestroyed: () => false,
      getURL: () => 'https://game.granbluefantasy.jp/#raid',
      debugger: Object.assign(debuggerEmitter, {
        isAttached: () => isAttached,
        attach: vi.fn(() => { isAttached = true }),
        detach: vi.fn(() => { isAttached = false }),
        sendCommand: vi.fn(async () => ({})),
      }),
    })

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => gameWc as never,
      getGameTabInfo: () => ({ id: 77, windowId: 1, url: 'https://game.granbluefantasy.jp/#raid', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port } = await bridge.start()
    activeBridges.push(bridge)
    bridge.attachToGameWebContents(gameWc as never)

    const tokenA = bridge.issueBridgeToken()
    const tokenB = bridge.issueBridgeToken()
    const tokenC = bridge.issueBridgeToken()
    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a/',
      bridgeToken: tokenA,
      permissions: ['debugger'],
    })
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b/',
      bridgeToken: tokenB,
      permissions: ['debugger'],
    })
    bridge.registerExtension({
      extensionId: 'ext-c',
      extBaseUrl: 'chrome-extension://ext-c/',
      bridgeToken: tokenC,
      permissions: ['debugger'],
    })

    const connectWs = async (tok: string, origin: string) => {
      const chunks: Buffer[] = []
      const sock = net.createConnection({ host: '127.0.0.1', port })
      await new Promise<void>((resolve, reject) => {
        sock.once('error', reject)
        sock.once('connect', () => {
          sock.write(
            `GET /ws?token=${encodeURIComponent(tok)}&role=sw HTTP/1.1\r\n` +
              `Host: 127.0.0.1:${port}\r\n` +
              `Origin: ${origin}\r\n` +
              `Upgrade: websocket\r\n` +
              `Connection: Upgrade\r\n` +
              `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
              `Sec-WebSocket-Version: 13\r\n\r\n`,
          )
        })
        sock.once('data', () => resolve())
      })
      sock.on('data', (d) => chunks.push(d))
      return { sock, chunks }
    }

    const wsA = await connectWs(tokenA, 'chrome-extension://ext-a')
    const wsB = await connectWs(tokenB, 'chrome-extension://ext-b')
    const wsC = await connectWs(tokenC, 'chrome-extension://ext-c')

    try {
      // Only ext-a and ext-b attach to the debugger; ext-c remains unattached.
      for (const [tok, origin] of [
        [tokenA, 'chrome-extension://ext-a'],
        [tokenB, 'chrome-extension://ext-b'],
      ]) {
        const resp = await fetch(`http://127.0.0.1:${port}/rpc`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bridge-Token': tok,
            Origin: origin,
          },
          body: JSON.stringify({ method: 'debugger.attach', args: [{ tabId: 77 }, '1.3'] }),
        })
        expect(resp.ok).toBe(true)
      }

      const stringifySpy = vi.spyOn(JSON, 'stringify')
      debuggerEmitter.emit('message', {}, 'Network.webSocketFrameReceived', {
        requestId: 'ws-1',
        response: { payloadData: '{"battle":true}' },
      })

      await vi.waitFor(() => {
        expect(Buffer.concat(wsA.chunks).toString('utf8')).toContain('Network.webSocketFrameReceived')
        expect(Buffer.concat(wsB.chunks).toString('utf8')).toContain('Network.webSocketFrameReceived')
      })
      expect(Buffer.concat(wsC.chunks).toString('utf8')).not.toContain('Network.webSocketFrameReceived')
      // Single serialization shared across both attached extensions.
      expect(stringifySpy).toHaveBeenCalledTimes(1)
      stringifySpy.mockRestore()
    } finally {
      wsA.sock.destroy()
      wsB.sock.destroy()
      wsC.sock.destroy()
    }
  })

  it('does not resurrect heartbeatTimer during stop() when wsClients contains both a dead and live socket', async () => {
    const net = await import('node:net')
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const liveClient = net.createConnection({ host: '127.0.0.1', port })
    await new Promise<void>((resolve, reject) => {
      liveClient.once('error', reject)
      liveClient.once('connect', () => {
        liveClient.write(
          `GET /ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1\r\n` +
            `Host: 127.0.0.1:${port}\r\n` +
            `Upgrade: websocket\r\n` +
            `Connection: Upgrade\r\n` +
            `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
            `Sec-WebSocket-Version: 13\r\n\r\n`,
        )
      })
      liveClient.once('data', () => resolve())
    })

    const internals = bridge as unknown as {
      heartbeatTimer: NodeJS.Timeout | null
      wsClients: Set<import('node:net').Socket>
    }
    await vi.waitFor(() => {
      expect(internals.heartbeatTimer).not.toBeNull()
    })

    // Inject an already-destroyed socket ahead of the live socket so broadcastEvent('bridge.shutdown')
    // triggers writeFrameToSockets() removal while another socket is still present.
    const deadSocket = { destroyed: true, destroy: vi.fn(), write: vi.fn() } as unknown as import('node:net').Socket
    const existing = Array.from(internals.wsClients)
    internals.wsClients.clear()
    internals.wsClients.add(deadSocket)
    for (const sock of existing) internals.wsClients.add(sock)

    await bridge.stop()
    expect(internals.heartbeatTimer).toBeNull()
    liveClient.destroy()
  })

  it('skips JSON.stringify on CDP WS frames when no extension WS clients are connected while still clearing detach tracking', async () => {
    const { EventEmitter } = await import('node:events')
    const debuggerEmitter = new EventEmitter()
    let isAttached = false
    const gameWc = Object.assign(new EventEmitter(), {
      id: 88,
      isDestroyed: () => false,
      getURL: () => 'https://game.granbluefantasy.jp/#raid',
      debugger: Object.assign(debuggerEmitter, {
        isAttached: () => isAttached,
        attach: vi.fn(() => { isAttached = true }),
        detach: vi.fn(() => { isAttached = false }),
        sendCommand: vi.fn(async () => ({})),
      }),
    })

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => gameWc as never,
      getGameTabInfo: () => ({ id: 88, windowId: 1, url: 'https://game.granbluefantasy.jp/#raid', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port } = await bridge.start()
    activeBridges.push(bridge)
    bridge.attachToGameWebContents(gameWc as never)

    const tokenA = bridge.issueBridgeToken()
    bridge.registerExtension({
      extensionId: 'ext-idle',
      extBaseUrl: 'chrome-extension://ext-idle/',
      bridgeToken: tokenA,
      permissions: ['debugger'],
    })

    const resp = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': tokenA,
        Origin: 'chrome-extension://ext-idle',
      },
      body: JSON.stringify({ method: 'debugger.attach', args: [{ tabId: 88 }, '1.3'] }),
    })
    expect(resp.ok).toBe(true)

    const stringifySpy = vi.spyOn(JSON, 'stringify')
    debuggerEmitter.emit('message', {}, 'Network.webSocketFrameReceived', {
      requestId: 'ws-2',
      response: { payloadData: '{"battle":true}' },
    })
    expect(stringifySpy).not.toHaveBeenCalled()

    // External detach with zero WS clients skips serialization yet clears local tracking.
    isAttached = false
    debuggerEmitter.emit('detach', {}, 'target_closed')
    expect(stringifySpy).not.toHaveBeenCalled()
    stringifySpy.mockRestore()

    const targetsResp = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Token': tokenA,
        Origin: 'chrome-extension://ext-idle',
      },
      body: JSON.stringify({ method: 'debugger.getTargets', args: [] }),
    })
    const targetsJson = (await targetsResp.json()) as { result: Array<{ attached: boolean }> }
    expect(targetsJson.result[0]?.attached).toBe(false)
  })

  it('probes extension assets via authoritative dir with cache invalidation on re-register and handles popup loadURL rejections', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-quick-view-'))
    tempDirs.push(tmp)

    const v4Dir = path.join(tmp, 'tarou-v4')
    fs.mkdirSync(path.join(v4Dir, 'src', 'views', 'popup'), { recursive: true })
    fs.writeFileSync(path.join(v4Dir, 'src', 'views', 'popup', 'main.html'), '<html></html>')

    const legacyDir = path.join(tmp, 'tarou-legacy')
    fs.mkdirSync(path.join(legacyDir, 'src', 'views', 'options'), { recursive: true })
    fs.writeFileSync(path.join(legacyDir, 'src', 'views', 'options', 'main.html'), '<html></html>')

    const dirCollision = path.join(tmp, 'tarou-dir-collision')
    fs.mkdirSync(path.join(dirCollision, 'src', 'views', 'options', 'main.html'), {
      recursive: true,
    })
    fs.mkdirSync(path.join(dirCollision, 'src', 'views', 'popup'), { recursive: true })
    fs.writeFileSync(path.join(dirCollision, 'src', 'views', 'popup', 'main.html'), '<html></html>')

    const failingWin = {
      id: 901,
      isDestroyed: () => false,
      isMinimized: () => false,
      isFocused: () => true,
      isMaximized: () => false,
      isFullScreen: () => false,
      restore: vi.fn(),
      show: vi.fn(),
      showInactive: vi.fn(),
      focus: vi.fn(),
      close: vi.fn(),
      setAlwaysOnTop: vi.fn(),
      getBounds: () => ({ x: 100, y: 100, width: 760, height: 780 }),
      on: vi.fn(),
      loadURL: vi.fn(async () => {
        throw new Error('ERR_FILE_NOT_FOUND')
      }),
      webContents: {
        id: 1901,
        getURL: () => '',
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setWindowOpenHandler: vi.fn(),
        on: vi.fn(),
        once: vi.fn(),
        isDestroyed: () => false,
      },
    }
    vi.mocked(BrowserWindow).mockImplementationOnce((() => failingWin) as never)

    const bridge = new ExtensionHostBridge({
      getGameTabInfo: () => ({
        id: 42,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      getGameWebContents: () => null,
      getGameSession: () => ({}) as never,
      getMainWindow: () => null,
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)

    // Authoritative staged extDir (v4) must not fall through to a legacy extSourceDir.
    bridge.registerExtension(
      {
        extensionId: 'tarou-v4',
        extBaseUrl: 'chrome-extension://tarou-v4/',
        extensionDir: v4Dir,
        extensionSourceDir: legacyDir,
        extensionName: 'Tarou',
        compatProfile: createTarouCompatProfile(),
      },
      { primary: true },
    )
    bridge.registerExtension({
      extensionId: 'tarou-legacy',
      extBaseUrl: 'chrome-extension://tarou-legacy/',
      extensionDir: legacyDir,
      extensionSourceDir: legacyDir,
      extensionName: 'Tarou',
      compatProfile: createTarouCompatProfile(),
    })
    bridge.registerExtension({
      extensionId: 'tarou-collision',
      extBaseUrl: 'chrome-extension://tarou-collision/',
      extensionDir: dirCollision,
      extensionSourceDir: dirCollision,
      extensionName: 'Tarou',
      compatProfile: createTarouCompatProfile(),
    })

    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-v4')).toBe(
      'src/views/popup/main.html?Settings',
    )
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-legacy')).toBe(
      'src/views/options/main.html',
    )
    // Directory at options/main.html must not pass as a loadable file.
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-collision')).toBe(
      'src/views/popup/main.html?Settings',
    )

    // Repeated calls reuse both the cached authoritative dir and file-existence cache even if
    // the directory disappears on disk; re-registering invalidates both caches.
    fs.rmSync(legacyDir, { recursive: true, force: true })
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-legacy')).toBe(
      'src/views/options/main.html',
    )
    bridge.registerExtension({
      extensionId: 'tarou-legacy',
      extBaseUrl: 'chrome-extension://tarou-legacy/',
      extensionDir: v4Dir,
      extensionSourceDir: v4Dir,
      extensionName: 'Tarou',
      compatProfile: createTarouCompatProfile(),
    })
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-legacy')).toBe(
      'src/views/popup/main.html?Settings',
    )

    // Stopping the bridge clears both cached authoritative dir and asset-existence entries.
    fs.rmSync(dirCollision, { recursive: true, force: true })
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-collision')).toBe(
      'src/views/popup/main.html?Settings',
    )
    await bridge.stop()
    await bridge.start()
    fs.mkdirSync(path.join(dirCollision, 'src', 'views', 'options'), { recursive: true })
    fs.writeFileSync(path.join(dirCollision, 'src', 'views', 'options', 'main.html'), '<html></html>')
    expect(bridge.resolveQuickViewPath('options', 42, 'tarou-collision')).toBe(
      'src/views/options/main.html',
    )

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const opened = bridge.openExtensionPopup('src/views/popup/main.html?Settings', 'tarou-v4')
      expect(opened.url).toBe('chrome-extension://tarou-v4/src/views/popup/main.html?Settings')
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(failingWin.loadURL).toHaveBeenCalledWith(
        'chrome-extension://tarou-v4/src/views/popup/main.html?Settings',
      )
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
