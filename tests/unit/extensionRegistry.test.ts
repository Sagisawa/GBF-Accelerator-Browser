import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const {
  createdSidePanelViews,
  menuTemplates,
  mockPopup,
} = vi.hoisted(() => ({
  createdSidePanelViews: [] as Array<{
    webContents: {
      listeners: Map<string, (...args: unknown[]) => void>
      setWindowOpenHandler: ReturnType<typeof vi.fn>
      setBackgroundThrottling: ReturnType<typeof vi.fn>
      setAudioMuted: ReturnType<typeof vi.fn>
      setZoomFactor: ReturnType<typeof vi.fn>
      insertCSS: ReturnType<typeof vi.fn>
      reload: ReturnType<typeof vi.fn>
      openDevTools: ReturnType<typeof vi.fn>
      getURL: ReturnType<typeof vi.fn>
    }
    setBackgroundColor: ReturnType<typeof vi.fn>
  }>,
  menuTemplates: [] as Array<Array<{ label?: string; role?: string }>>,
  mockPopup: vi.fn(),
}))

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
    getVersion: () => '1.1.0',
  },
  BrowserWindow: vi.fn(),
  WebContentsView: vi.fn(() => {
    const listeners = new Map<string, (...args: unknown[]) => void>()
    const view = {
      setBackgroundColor: vi.fn(),
      webContents: {
        listeners,
        setBackgroundThrottling: vi.fn(),
        setAudioMuted: vi.fn(),
        setZoomFactor: vi.fn(),
        insertCSS: vi.fn(async () => ''),
        reload: vi.fn(),
        openDevTools: vi.fn(),
        getURL: vi.fn(() => 'chrome-extension://extalpha/panel.html'),
        setWindowOpenHandler: vi.fn(),
        on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
          listeners.set(event, cb)
        }),
      },
    }
    createdSidePanelViews.push(view)
    return view
  }),
  Menu: {
    buildFromTemplate: vi.fn((template: Array<{ label?: string; role?: string }>) => {
      menuTemplates.push(template)
      return { popup: mockPopup }
    }),
  },
  Notification: {
    isSupported: () => false,
  },
}))

import {
  createTarouCompatProfile,
  GENERIC_EXTENSION_COMPAT_PROFILE,
} from '@main/extensionCompatProfile'
import { encodeWsTextFrame, ExtensionHostBridge } from '@main/extensionHostBridge'
import { ExtensionRegistry } from '@main/extensionRegistry'
import { createExtensionSidePanelView } from '@main/extensionSidePanelView'
import { stageMv3Extension, validateMv3ExtensionDir } from '@main/extensionStaging'

const activeBridges: ExtensionHostBridge[] = []
const activeSockets: net.Socket[] = []
const tempDirs: string[] = []

afterEach(async () => {
  createdSidePanelViews.length = 0
  menuTemplates.length = 0
  while (activeSockets.length > 0) {
    activeSockets.pop()!.destroy()
  }
  while (activeBridges.length > 0) {
    await activeBridges.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
  vi.clearAllMocks()
})

function decodeAllWsFrames(buf: Buffer): string[] {
  const out: string[] = []
  let offset = 0
  while (offset + 2 <= buf.length) {
    let len = buf[offset + 1] & 0x7f
    let headerLen = 2
    if (len === 126) {
      if (offset + 4 > buf.length) break
      len = buf.readUInt16BE(offset + 2)
      headerLen = 4
    } else if (len === 127) {
      if (offset + 10 > buf.length) break
      len = Number(buf.readBigUInt64BE(offset + 2))
      headerLen = 10
    }
    if (offset + headerLen + len > buf.length) break
    out.push(buf.subarray(offset + headerLen, offset + headerLen + len).toString('utf8'))
    offset += headerLen + len
  }
  return out
}

function writeSampleMv3Extension(dir: string, name: string, options?: { sidePanel?: string }): void {
  fs.mkdirSync(path.join(dir, 'ui'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'sw.js'), 'console.log("sw")\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'ui', 'panel.html'), '<html><body>panel</body></html>\n', 'utf8')
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: '2.0.0',
      background: { service_worker: 'sw.js' },
      ...(options?.sidePanel ? { side_panel: { default_path: options.sidePanel } } : {}),
      action: { default_popup: 'ui/panel.html' },
    }),
    'utf8',
  )
}

describe('Generic MV3 ExtensionRegistry, Bridge isolation & SidePanel decoupling', () => {
  it('stages generic MV3 extensions with generic wakeup channel and no background.js requirement', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-reg-stage-'))
    tempDirs.push(tmp)

    const invalidCheck = validateMv3ExtensionDir(tmp, { language: 'en' })
    expect(invalidCheck.valid).toBe(false)
    expect(invalidCheck.errorCode).toBe('MISSING_MANIFEST')
    expect(invalidCheck.error).toBe('Missing manifest.json')

    const srcDir = path.join(tmp, 'src')
    const stagedDir = path.join(tmp, 'staged')
    writeSampleMv3Extension(srcDir, 'Generic Helper', { sidePanel: 'ui/panel.html' })

    const staged = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 18888,
      bridgeToken: 'tok-generic',
      initialGameTabId: 5,
    })

    expect(staged.name).toBe('Generic Helper')
    expect(staged.manifest.serviceWorker).toBe('sw.js')
    const wakeupJs = fs.readFileSync(path.join(stagedDir, 'host-wakeup.js'), 'utf8')
    expect(wakeupJs).toContain('__ext_host_wakeup__')
    expect(wakeupJs).not.toContain('__tarou_host_wakeup__')

    const shim = fs.readFileSync(path.join(stagedDir, 'electron_shim.js'), 'utf8')
    expect(shim).toContain('extensionId')
  })

  it('stages a per-extension bridge token and never grants file:// access to loaded extensions', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-reg-token-'))
    tempDirs.push(tmp)
    const srcDir = path.join(tmp, 'src')
    const stagedDir = path.join(tmp, 'staged')
    writeSampleMv3Extension(srcDir, 'Token Helper')

    const loadExtension = vi.fn(async (dir: string) => ({
      id: 'exttoken',
      name: 'Token Helper',
      version: '2.0.0',
      url: 'chrome-extension://exttoken/',
      path: dir,
    }))
    const mockSession = {
      extensions: {
        getAllExtensions: () => [],
        loadExtension,
      },
    }

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => mockSession as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 3,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { token: defaultToken } = await bridge.start()
    activeBridges.push(bridge)
    const registry = new ExtensionRegistry({ bridge, gameSession: mockSession as never })

    const { record } = await registry.loadExtension({
      slotId: 'token',
      sourceDir: srcDir,
      stagedDir,
      initialGameTabId: 3,
    })
    expect(record).not.toBeNull()
    expect(loadExtension).toHaveBeenCalledWith(stagedDir, { allowFileAccess: false })

    const stagedToken = bridge.getExtensionToken('exttoken')
    expect(stagedToken).toBeTruthy()
    const bridgeConfig = JSON.parse(
      fs.readFileSync(path.join(stagedDir, 'bridge-config.json'), 'utf8'),
    ) as { token?: string }
    expect(bridgeConfig.token).toBe(stagedToken)
    // The legacy/default token must not authenticate the new extension.
    expect(stagedToken).not.toBe(defaultToken)

    registry.unloadExtension('token')
    const second = await registry.loadExtension({
      slotId: 'token-2',
      sourceDir: srcDir,
      stagedDir,
      initialGameTabId: 3,
      forceRestage: true,
    })
    expect(second.record).not.toBeNull()
    const secondToken = bridge.getExtensionToken('exttoken')
    expect(secondToken).toBeTruthy()
    expect(secondToken).not.toBe(stagedToken)
  })

  it('isolates multiple simultaneously loaded extensions in ExtensionRegistry and ExtensionHostBridge', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-reg-multi-'))
    tempDirs.push(tmp)

    const srcAlpha = path.join(tmp, 'alpha-src')
    const stagedAlpha = path.join(tmp, 'alpha-staged')
    const srcBeta = path.join(tmp, 'beta-src')
    const stagedBeta = path.join(tmp, 'beta-staged')
    writeSampleMv3Extension(srcAlpha, 'Alpha Translator', { sidePanel: 'ui/panel.html' })
    writeSampleMv3Extension(srcBeta, 'Beta Timer', { sidePanel: 'ui/panel.html' })

    const loadedOrder: string[] = []
    const removedIds: string[] = []
    const mockSession = {
      extensions: {
        getAllExtensions: () => [],
        loadExtension: vi.fn(async (dir: string) => {
          const idx = loadedOrder.length
          loadedOrder.push(dir)
          return idx === 0
            ? { id: 'extalpha', name: 'Alpha Translator', version: '2.0.0', url: 'chrome-extension://extalpha/' }
            : { id: 'extbeta', name: 'Beta Timer', version: '2.0.0', url: 'chrome-extension://extbeta/' }
        }),
        removeExtension: vi.fn((id: string) => {
          removedIds.push(id)
        }),
      },
    }

    const menuUpdates: Array<{ extId?: string; extName?: string; ids: string[] }> = []
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => mockSession as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 11,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'GBF',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({
        mounted: true,
        url: 'chrome-extension://extalpha/ui/panel.html',
      }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      compatProfile: GENERIC_EXTENSION_COMPAT_PROFILE,
      onContextMenuItemsChanged: (items, extName, extId) => {
        menuUpdates.push({ extId, extName, ids: items.map((i) => i.id) })
      },
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)
    // Tokens are per-extension: each RPC/WS must authenticate as the extension it addresses.
    const tokenFor = (extensionId: string): string => bridge.getExtensionToken(extensionId) ?? token

    const registry = new ExtensionRegistry({ bridge, gameSession: mockSession as never })
    const resAlpha = await registry.loadExtension({
      slotId: 'alpha',
      sourceDir: srcAlpha,
      stagedDir: stagedAlpha,
      initialGameTabId: 11,
      audioEnabled: true,
      primary: true,
    })
    const resBeta = await registry.loadExtension({
      slotId: 'beta',
      sourceDir: srcBeta,
      stagedDir: stagedBeta,
      initialGameTabId: 11,
      audioEnabled: true,
      primary: false,
    })

    expect(resAlpha.record?.compatProfile.id).toBe('generic')
    expect(resBeta.record?.compatProfile.id).toBe('generic')
    expect(registry.listExtensions().map((r) => r.extensionId)).toEqual(['extalpha', 'extbeta'])
    expect(bridge.listRegisteredExtensions()).toEqual(['extalpha', 'extbeta'])

    // Audio toggles are isolated per extension
    registry.setAudioEnabled('alpha', false)
    expect(bridge.isExtensionAudioEnabled('extalpha')).toBe(false)
    expect(bridge.isExtensionAudioEnabled('extbeta')).toBe(true)

    // Connect separate SW WebSockets for Alpha and Beta
    const connectSw = async (extId: string) => {
      const wsKey = crypto.randomBytes(16).toString('base64')
      const frames: string[] = []
      const sock = await new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: '127.0.0.1', port }, () => {
          s.write(
            [
              `GET /ws?token=${encodeURIComponent(tokenFor(extId))}&role=sw&extensionId=${extId} HTTP/1.1`,
              `Host: 127.0.0.1:${port}`,
              'Upgrade: websocket',
              'Connection: Upgrade',
              `Sec-WebSocket-Key: ${wsKey}`,
              'Sec-WebSocket-Version: 13',
              '\r\n',
            ].join('\r\n'),
          )
        })
        let upgraded = false
        let acc = Buffer.alloc(0)
        s.on('data', (chunk) => {
          acc = Buffer.concat([acc, chunk])
          if (!upgraded) {
            const idx = acc.indexOf('\r\n\r\n')
            if (idx === -1) return
            upgraded = true
            acc = acc.subarray(idx + 4)
            resolve(s)
          }
          if (upgraded && acc.length > 0) {
            for (const text of decodeAllWsFrames(acc)) {
              frames.push(text)
            }
            acc = Buffer.alloc(0)
          }
        })
        s.on('error', reject)
      })
      activeSockets.push(sock)
      return { sock, frames }
    }

    const alphaSw = await connectSw('extalpha')
    const betaSw = await connectSw('extbeta')

    // Register context menus independently via extensionId
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': tokenFor('extalpha') },
      body: JSON.stringify({
        method: 'contextMenus.create',
        args: [{ id: 'alpha:translate', title: 'Translate', contexts: ['selection'] }],
        extensionId: 'extalpha',
      }),
    })
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': tokenFor('extbeta') },
      body: JSON.stringify({
        method: 'contextMenus.create',
        args: [{ id: 'beta:timer', title: 'Start Timer', contexts: ['all'] }],
        extensionId: 'extbeta',
      }),
    })

    expect(bridge.getContextMenuItems('extalpha').map((m) => m.id)).toEqual(['alpha:translate'])
    expect(bridge.getContextMenuItems('extbeta').map((m) => m.id)).toEqual(['beta:timer'])
    expect(menuUpdates).toContainEqual({ extId: 'extalpha', extName: 'Alpha Translator', ids: ['alpha:translate'] })
    expect(menuUpdates).toContainEqual({ extId: 'extbeta', extName: 'Beta Timer', ids: ['beta:timer'] })

    // Dispatching Beta's menu item routes ONLY to Beta's SW socket
    bridge.dispatchContextMenuClick('beta:timer')
    await vi.waitFor(() => {
      expect(betaSw.frames.some((f) => f.includes('beta:timer'))).toBe(true)
    })
    expect(alphaSw.frames.some((f) => f.includes('beta:timer'))).toBe(false)

    // runtime.getContexts filters SIDE_PANEL to the mounted extension's origin
    const alphaCtxRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': tokenFor('extalpha') },
      body: JSON.stringify({ method: 'runtime.getContexts', args: [{}], extensionId: 'extalpha' }),
    })
    const alphaCtx = (await alphaCtxRes.json()) as { result: Array<{ contextId: string }> }
    expect(alphaCtx.result).toHaveLength(1)
    expect(alphaCtx.result[0].contextId).toBe('extension-side-panel')

    const betaCtxRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': tokenFor('extbeta') },
      body: JSON.stringify({ method: 'runtime.getContexts', args: [{}], extensionId: 'extbeta' }),
    })
    const betaCtx = (await betaCtxRes.json()) as { result: Array<{ contextId: string }> }
    expect(betaCtx.result).toEqual([])

    // Unloading Alpha leaves Beta intact
    expect(registry.unloadExtension('alpha')).toBe(true)
    expect(removedIds).toEqual(['extalpha'])
    expect(bridge.listRegisteredExtensions()).toEqual(['extbeta'])
    expect(registry.listExtensions().map((r) => r.extensionId)).toEqual(['extbeta'])
    expect(encodeWsTextFrame('{}').length).toBeGreaterThan(2)
  })

  it('defaults createExtensionSidePanelView to generic profile without Tarou CSS or Tarou menus', () => {
    const genericView = createExtensionSidePanelView({
      gameSession: { extensions: { getAllExtensions: () => [] } } as never,
      getMenuWindow: () => ({ isDestroyed: () => false }) as never,
      getTheme: () => 'light',
      getLanguage: () => 'en',
      getGameEntry: () => 'web',
      getKeepRunningInBackground: () => true,
      getAudioMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://example.com', title: 'Test' }),
      navigateGame: () => {},
    })

    expect(genericView).toBeTruthy()
    const viewEntry = createdSidePanelViews[0]
    viewEntry.webContents.listeners.get('dom-ready')?.()
    expect(viewEntry.webContents.insertCSS).not.toHaveBeenCalled()

    viewEntry.webContents.listeners.get('context-menu')?.({}, { selectionText: '', isEditable: false })
    expect(menuTemplates[0][0].label).toBe('Reload Extension Panel')
    expect(menuTemplates[0][1].label).toBe('Open Extension Panel DevTools')

    // When TarouCompatProfile is passed explicitly, Tarou menu labels remain unchanged
    createExtensionSidePanelView({
      gameSession: { extensions: { getAllExtensions: () => [] } } as never,
      getMenuWindow: () => ({ isDestroyed: () => false }) as never,
      getTheme: () => 'light',
      getLanguage: () => 'en',
      getGameEntry: () => 'web',
      getKeepRunningInBackground: () => true,
      getAudioMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://example.com', title: 'Test' }),
      navigateGame: () => {},
      compatProfile: createTarouCompatProfile(),
    })
    createdSidePanelViews[1].webContents.listeners.get('context-menu')?.(
      {},
      { selectionText: '', isEditable: false },
    )
    expect(menuTemplates[1][0].label).toBe('Reload Tarou Panel')

    // When TarouCompatProfile provides an autoScale toggle hook, the sidePanel menu prepends it
    let autoScale = false
    createExtensionSidePanelView({
      gameSession: { extensions: { getAllExtensions: () => [] } } as never,
      getMenuWindow: () => ({ isDestroyed: () => false }) as never,
      getTheme: () => 'light',
      getLanguage: () => 'en',
      getGameEntry: () => 'web',
      getKeepRunningInBackground: () => true,
      getAudioMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://example.com', title: 'Test' }),
      navigateGame: () => {},
      compatProfile: createTarouCompatProfile({
        isAutoScaleEnabled: () => autoScale,
        onToggleAutoScale: (next) => {
          autoScale = next
        },
      }),
    })
    createdSidePanelViews[2].webContents.listeners.get('context-menu')?.(
      {},
      { selectionText: '', isEditable: false },
    )
    expect(menuTemplates[2][0]).toMatchObject({
      label: 'Scale with Width',
      type: 'checkbox',
      checked: false,
    })
    ;(menuTemplates[2][0] as { click?: () => void }).click?.()
    expect(autoScale).toBe(true)
    expect(menuTemplates[2][2].label).toBe('Reload Tarou Panel')
  })

  it('routes background-tab links from generic extension side panels to companion while preserving popups', () => {
    const onCompanionOpenRequested = vi.fn()
    createExtensionSidePanelView({
      gameSession: { extensions: { getAllExtensions: () => [] } } as never,
      getMenuWindow: () => ({ isDestroyed: () => false }) as never,
      getTheme: () => 'light',
      getLanguage: () => 'en',
      getGameEntry: () => 'web',
      getKeepRunningInBackground: () => true,
      getAudioMuted: () => false,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/#mypage', title: 'GBF' }),
      navigateGame: () => {},
      onCompanionOpenRequested,
    })

    const panel = createdSidePanelViews[createdSidePanelViews.length - 1]!
    const handler = panel.webContents.setWindowOpenHandler.mock.calls[0]![0] as (details: {
      url: string
      disposition?: string
    }) => { action: string }

    expect(
      handler({
        url: 'https://game.granbluefantasy.jp/#party/index/0/npc/0',
        disposition: 'background-tab',
      }),
    ).toEqual({ action: 'deny' })
    expect(onCompanionOpenRequested).toHaveBeenLastCalledWith(
      'https://game.granbluefantasy.jp/#party/index/0/npc/0',
    )

    expect(
      handler({
        url: 'https://gbf.wiki/Main_Page',
        disposition: 'background-tab',
      }),
    ).toEqual({ action: 'deny' })
    expect(onCompanionOpenRequested).toHaveBeenLastCalledWith('https://gbf.wiki/Main_Page')

    // Foreground popups & auth hosts continue using normal popup creation
    onCompanionOpenRequested.mockClear()
    expect(
      handler({
        url: 'https://gbf.wiki/Main_Page',
        disposition: 'foreground-tab',
      }).action,
    ).toBe('allow')
    expect(
      handler({
        url: 'https://connect.mobage.jp/login',
        disposition: 'background-tab',
      }).action,
    ).toBe('allow')
    expect(onCompanionOpenRequested).not.toHaveBeenCalled()
  })
})
