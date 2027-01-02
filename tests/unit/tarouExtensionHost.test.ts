import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  Notification: {
    isSupported: () => false,
  },
}))

import { encodeWsTextFrame, ExtensionHostBridge } from '@main/extensionHostBridge'
import {
  createTarouCompatProfile,
  GENERIC_EXTENSION_COMPAT_PROFILE,
  resolveExtensionCompatProfile,
} from '@main/extensionCompatProfile'
import {
  isMacTccProtectedPath,
  readStagedSourceDir,
  stageMv3Extension,
  validateMv3ExtensionDir,
} from '@main/extensionStaging'
import {
  cleanStagedDirectorySafely,
  discoverTarouSourceDir,
  discoverTarouSourceDirAsync,
  stageTarouExtension,
  TarouExtensionHost,
  validateTarouDir,
} from '@main/tarouExtensionHost'

const tempDirs: string[] = []
const activeBridges: ExtensionHostBridge[] = []

afterEach(async () => {
  while (activeBridges.length > 0) {
    await activeBridges.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeSyntheticTarouSource(baseDir: string): string {
  const srcDir = path.join(baseDir, 'source-tarou')
  fs.mkdirSync(path.join(srcDir, 'assets'), { recursive: true })
  fs.mkdirSync(path.join(srcDir, 'src', 'views', 'sidePanel'), { recursive: true })
  fs.writeFileSync(path.join(srcDir, 'assets', 'keep.txt'), 'IMPORTANT_SOURCE_ASSET')
  fs.writeFileSync(path.join(srcDir, 'background.js'), 'console.log("bg");')
  fs.writeFileSync(path.join(srcDir, 'inject.js'), 'console.log("inject");')
  fs.writeFileSync(
    path.join(srcDir, 'src', 'views', 'sidePanel', 'main.html'),
    '<!doctype html><html><head><title>Tarou</title></head><body><div id="app"></div></body></html>',
  )
  fs.writeFileSync(
    path.join(srcDir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Tarou',
      version: '4.0.6',
      permissions: ['storage', 'tabs', 'notifications', 'debugger', 'contextMenus', 'sidePanel'],
      host_permissions: ['*://*.granbluefantasy.jp/*'],
      background: { service_worker: 'background.js', type: 'module' },
    }),
  )
  return srcDir
}

function decodeFirstWsServerTextFrame(buf: Buffer): string {
  const opcode = buf[0] & 0x0f
  expect(opcode).toBe(0x1)
  let len = buf[1] & 0x7f
  let offset = 2
  if (len === 126) {
    len = buf.readUInt16BE(2)
    offset = 4
  } else if (len === 127) {
    len = Number(buf.readBigUInt64BE(2))
    offset = 10
  }
  return buf.subarray(offset, offset + len).toString('utf8')
}

describe('Tarou extension staging & non-destructive junction cleanup', () => {
  it('validates MV3 manifest directories accurately', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-val-'))
    tempDirs.push(tmp)

    expect(validateTarouDir(tmp).valid).toBe(false)
    const validDir = makeSyntheticTarouSource(tmp)
    expect(validateTarouDir(validDir)).toEqual({
      valid: true,
      name: 'Tarou',
      version: '4.0.6',
      error: null,
    })
    expect(validateMv3ExtensionDir(validDir).manifest?.capabilityGaps).toEqual([])
  })

  it('reports declared permissions the host cannot honour and keeps them across staging reuse', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-gap-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(tmp)
    const manifestPath = path.join(srcDir, 'manifest.json')
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      permissions: string[]
    }
    manifest.permissions = [...manifest.permissions, 'webRequest']
    fs.writeFileSync(manifestPath, JSON.stringify(manifest))

    const stagedDir = path.join(tmp, 'staged')
    const stageOptions = {
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 19998,
      bridgeToken: 'tok-gap',
      initialGameTabId: 7,
    }

    const first = stageMv3Extension(stageOptions)
    expect(first.manifest.capabilityGaps).toEqual([
      { permission: 'webRequest', apis: ['chrome.webRequest'] },
    ])

    // A `.stage-meta.json` written before capability gaps existed must be backfilled
    // instead of forcing a full restage.
    const metaPath = path.join(stagedDir, '.stage-meta.json')
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
      manifest: { capabilityGaps?: unknown }
    }
    delete meta.manifest.capabilityGaps
    fs.writeFileSync(metaPath, JSON.stringify(meta))

    const second = stageMv3Extension(stageOptions)
    expect(second.reused).toBe(true)
    expect(second.manifest.capabilityGaps).toEqual([
      { permission: 'webRequest', apis: ['chrome.webRequest'] },
    ])
  })

  it('stages sanitized manifest + shim HTML and never deletes source assets on re-staging', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-stage-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(tmp)
    const stagedDir = path.join(tmp, 'staged')

    stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 19999,
      bridgeToken: 'tok-123',
      initialGameTabId: 42,
    })

    const stagedManifest = JSON.parse(
      fs.readFileSync(path.join(stagedDir, 'manifest.json'), 'utf8'),
    ) as { permissions: string[]; host_permissions: string[] }
    expect(stagedManifest.permissions).toEqual(['storage', 'tabs'])
    expect(stagedManifest.host_permissions).toContain('http://127.0.0.1/*')

    const stagedBg = fs.readFileSync(path.join(stagedDir, 'background.js'), 'utf8')
    expect(stagedBg).toContain("import './electron_shim.js'")
    expect(stagedBg).toContain("import './background_orig.js'")

    const stagedHtml = fs.readFileSync(
      path.join(stagedDir, 'src', 'views', 'sidePanel', 'main.html'),
      'utf8',
    )
    expect(stagedHtml).toContain('<script src="/electron_shim.js"></script>')

    const bridgeCfg = JSON.parse(
      fs.readFileSync(path.join(stagedDir, 'bridge-config.json'), 'utf8'),
    ) as { port: number; token: string; initialGameTabId: number }
    expect(bridgeCfg).toEqual({ port: 19999, token: 'tok-123', initialGameTabId: 42 })

    const wakeupHtml = fs.readFileSync(path.join(stagedDir, 'host-wakeup.html'), 'utf8')
    expect(wakeupHtml).toContain('host-wakeup.js')
    const wakeupJs = fs.readFileSync(path.join(stagedDir, 'host-wakeup.js'), 'utf8')
    expect(wakeupJs).toContain('__tarou_host_wakeup__')

    const stagedShim = fs.readFileSync(path.join(stagedDir, 'electron_shim.js'), 'utf8')
    expect(stagedShim).toContain('bridge-config.json')
    expect(stagedShim).toContain('&role=')
    expect(stagedShim).toContain('__tarou_host_wakeup__')

    // Re-stage & clean staged directory multiple times; source assets/keep.txt MUST remain intact
    const firstStage = stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 19999,
      bridgeToken: 'tok-123',
      initialGameTabId: 42,
    })
    expect(firstStage.reused).toBe(true)

    const secondStage = stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 20000,
      bridgeToken: 'tok-456',
      initialGameTabId: 43,
    })
    expect(secondStage.reused).toBe(true)
    expect(
      JSON.parse(fs.readFileSync(path.join(stagedDir, 'bridge-config.json'), 'utf8')),
    ).toEqual({ port: 20000, token: 'tok-456', initialGameTabId: 43 })

    // Modifying source file invalidates signature and forces a full re-stage
    fs.writeFileSync(path.join(srcDir, 'inject.js'), 'console.log("inject-v2");')
    const thirdStage = stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 20001,
      bridgeToken: 'tok-789',
      initialGameTabId: 44,
    })
    expect(thirdStage.reused).toBe(false)
    expect(fs.readFileSync(path.join(stagedDir, 'inject.js'), 'utf8')).toContain('inject-v2')

    cleanStagedDirectorySafely(stagedDir)

    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(fs.readFileSync(path.join(srcDir, 'assets', 'keep.txt'), 'utf8')).toBe(
      'IMPORTANT_SOURCE_ASSET',
    )
  })
})

describe('ExtensionHostBridge RPC and WebSocket protocol', () => {
  it('enforces auth token and serves runtime.getContexts / tabs.query / debugger.getTargets', async () => {
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 77,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/#raid_multi/123',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({
        mounted: true,
        url: 'chrome-extension://abcdef/src/views/sidePanel/main.html',
      }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    bridge.setExtensionMeta('chrome-extension://abcdef/')
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const unauth = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'tabs.query', args: [{}] }),
    })
    expect(unauth.status).toBe(401)

    const contextsRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({ method: 'runtime.getContexts', args: [{}] }),
    })
    const contextsJson = (await contextsRes.json()) as {
      ok: boolean
      result: Array<{ contextType: string; documentUrl: string }>
    }
    expect(contextsJson.ok).toBe(true)
    expect(contextsJson.result[0].contextType).toBe('SIDE_PANEL')
    expect(contextsJson.result[0].documentUrl).toContain('src/views/sidePanel/main.html')

    const tabsRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({ method: 'tabs.query', args: [{ active: true }] }),
    })
    const tabsJson = (await tabsRes.json()) as { ok: boolean; result: Array<{ id: number }> }
    expect(tabsJson.result[0].id).toBe(77)

    const missingTabRes = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({ method: 'tabs.get', args: [9999] }),
    })
    const missingTabJson = (await missingTabRes.json()) as { ok: boolean; error: string }
    expect(missingTabJson.ok).toBe(false)
  })

  it('encodes RFC 6455 frames up to >65535 bytes and broadcasts over WebSocket', async () => {
    const bigPayload = 'x'.repeat(70_000)
    const bigFrame = encodeWsTextFrame(bigPayload)
    expect(decodeFirstWsServerTextFrame(bigFrame)).toBe(bigPayload)

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 88, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const wsKey = crypto.randomBytes(16).toString('base64')
    const received = await new Promise<string>((resolve, reject) => {
      const sock = net.createConnection({ host: '127.0.0.1', port }, () => {
        sock.write(
          [
            `GET /ws?token=${encodeURIComponent(token)} HTTP/1.1`,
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
      sock.on('data', (chunk) => {
        acc = Buffer.concat([acc, chunk])
        if (!upgraded) {
          const idx = acc.indexOf('\r\n\r\n')
          if (idx === -1) return
          const headerText = acc.subarray(0, idx).toString('utf8')
          expect(headerText).toContain('101 Switching Protocols')
          upgraded = true
          acc = acc.subarray(idx + 4)
          bridge.broadcastEvent({
            type: 'debugger.onEvent',
            method: 'Network.webSocketFrameReceived',
            params: { response: { payloadData: '42["raid",{"ok":true}]' } },
          })
        }
        if (upgraded && acc.length >= 2) {
          const text = decodeFirstWsServerTextFrame(acc)
          sock.destroy()
          resolve(text)
        }
      })
      sock.on('error', reject)
    })

    const parsed = JSON.parse(received) as { type: string; params: { response: { payloadData: string } } }
    expect(parsed.type).toBe('debugger.onEvent')
    expect(parsed.params.response.payloadData).toBe('42["raid",{"ok":true}]')
  })

  it('registers, clears, and restores contextMenus items cleanly', async () => {
    const snapshots: Array<Array<{ id: string; title: string; contexts: string[] }>> = []
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 9, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      onContextMenuItemsChanged: (items) => snapshots.push(items),
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'contextMenus.create',
        args: [{ id: 'pushInTargetItem', title: '加入掉落监控', contexts: ['image'] }],
      }),
    })
    expect(bridge.getContextMenuItems()).toEqual([
      { id: 'pushInTargetItem', title: '加入掉落监控', contexts: ['image'] },
    ])

    const saved = bridge.getContextMenuItems()
    bridge.clearExtensionRegistrationState()
    expect(bridge.getContextMenuItems()).toEqual([])

    bridge.restoreContextMenuItems(saved)
    expect(bridge.getContextMenuItems()).toEqual([
      { id: 'pushInTargetItem', title: '加入掉落监控', contexts: ['image'] },
    ])
    expect(snapshots.at(-1)).toEqual([
      { id: 'pushInTargetItem', title: '加入掉落监控', contexts: ['image'] },
    ])
  })

  it('handles openSidePanel/openWindowPanel directly, wakes SW for pushInTargetItem, and rejects non-GBF pages', async () => {
    const openSidePanel = vi.fn()
    const onNotification = vi.fn()
    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 77,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/#quest/assist',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel,
      playAudioInExtension: () => {},
      onNotification,
    })
    bridge.setExtensionMeta('chrome-extension://abcdef/')
    const closeWindowPanelSpy = vi.spyOn(bridge, 'closeWindowPanelPopups')
    const openPopupSpy = vi
      .spyOn(bridge, 'openExtensionPopup')
      .mockReturnValue({ id: 901, url: 'chrome-extension://abcdef/src/views/popup/main.html?WindowPanel77' })

    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const connectWsClient = async (role: 'view' | 'sw') => {
      const wsKey = crypto.randomBytes(16).toString('base64')
      const received: string[] = []
      const sock = await new Promise<net.Socket>((resolve, reject) => {
        const s = net.createConnection({ host: '127.0.0.1', port }, () => {
          s.write(
            [
              `GET /ws?token=${encodeURIComponent(token)}&role=${role} HTTP/1.1`,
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
          while (upgraded && acc.length >= 2) {
            const opcode = acc[0] & 0x0f
            let len = acc[1] & 0x7f
            let offset = 2
            if (len === 126) {
              if (acc.length < 4) break
              len = acc.readUInt16BE(2)
              offset = 4
            } else if (len === 127) {
              if (acc.length < 10) break
              len = Number(acc.readBigUInt64BE(2))
              offset = 10
            }
            if (acc.length < offset + len) break
            const payload = acc.subarray(offset, offset + len).toString('utf8')
            acc = acc.subarray(offset + len)
            if (opcode === 0x1) received.push(payload)
          }
        })
        s.on('error', reject)
      })
      return { sock, received }
    }

    // 1. Simulate an open Tarou popup view (role=view) while background SW is asleep (swClients = 0)
    const viewClient = await connectWsClient('view')

    // openSidePanel must still work unconditionally even though wsClients.size === 1
    bridge.dispatchContextMenuClick('openSidePanel')
    expect(closeWindowPanelSpy).toHaveBeenCalledTimes(1)
    expect(openSidePanel).toHaveBeenCalledTimes(1)

    // openWindowPanel must open WindowPanel directly in host
    bridge.dispatchContextMenuClick('openWindowPanel')
    expect(openPopupSpy).toHaveBeenCalledWith('src/views/popup/main.html?WindowPanel77')

    // Non-GBF page must notify user and never open panels
    bridge.dispatchContextMenuClick('openSidePanel', { pageUrl: 'https://connect.mobage.jp/login' })
    expect(openSidePanel).toHaveBeenCalledTimes(1)
    expect(onNotification).toHaveBeenCalledWith({
      title: '通知',
      message: '请在游戏页面进行操作',
    })

    // 2. pushInTargetItem wakes dormant SW and delivers contextMenus.onClicked only to role=sw
    let swClient: { sock: net.Socket; received: string[] } | null = null
    const wakeSpy = vi.fn(async () => {
      swClient = await connectWsClient('sw')
    })
    bridge.setWakeExtensionWorker(wakeSpy)

    const imgUrl = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/img/sp/assets/item/article/s/215.jpg'
    bridge.dispatchContextMenuClick('pushInTargetItem', {
      srcUrl: imgUrl,
      pageUrl: 'https://game.granbluefantasy.jp/#quest/assist',
    })

    await vi.waitFor(() => {
      expect(wakeSpy).toHaveBeenCalledTimes(1)
      expect(swClient?.received.length).toBeGreaterThanOrEqual(1)
    })

    const parsed = JSON.parse(swClient!.received[0]) as {
      type: string
      info: { menuItemId: string; srcUrl: string; pageUrl: string }
      tab: { id: number; url: string }
    }
    expect(parsed.type).toBe('contextMenus.onClicked')
    expect(parsed.info).toEqual({
      menuItemId: 'pushInTargetItem',
      srcUrl: imgUrl,
      pageUrl: 'https://game.granbluefantasy.jp/#quest/assist',
    })
    expect(parsed.tab.id).toBe(77)
    expect(viewClient.received.some((msg) => msg.includes('contextMenus.onClicked'))).toBe(false)

    // 3. bridge.stop() broadcasts bridge.shutdown before closing sockets so shim stops reconnecting
    await bridge.stop()
    await vi.waitFor(() => {
      expect(swClient!.received.some((msg) => msg.includes('"type":"bridge.shutdown"'))).toBe(true)
    })

    viewClient.sock.destroy()
    swClient!.sock.destroy()
  })

  it('includes bridge.shutdown handling and bounded WS failure guard in electron_shim.js', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-shim-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(tmp)
    const stagedDir = path.join(tmp, 'staged')
    stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 19999,
      bridgeToken: 'tok-xyz',
      initialGameTabId: 12,
    })

    const shim = fs.readFileSync(path.join(stagedDir, 'electron_shim.js'), 'utf8')
    expect(shim).toContain('bridge.shutdown')
    expect(shim).toContain('consecutiveFailures >= 3')
  })

  it('resolves drop item iconUrl and Tarou badge icon for notifications.create', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-notif-'))
    tempDirs.push(tmp)

    const extDir = path.join(tmp, 'ext')
    fs.mkdirSync(path.join(extDir, 'assets'), { recursive: true })
    const badgePngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])
    fs.writeFileSync(path.join(extDir, 'assets', 'icon-48.png'), badgePngBytes)
    fs.writeFileSync(
      path.join(extDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Tarou',
        version: '1.0.0',
        icons: { '48': './assets/icon-48.png' },
      }),
      'utf8',
    )

    const outsideSecret = path.join(tmp, 'secret.png')
    fs.writeFileSync(outsideSecret, Buffer.from([9, 9, 9, 9]))

    const dropJpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const sessionFetch = vi.fn(async () => ({
      ok: true,
      headers: {
        get: (name: string) => (name.toLowerCase() === 'content-type' ? 'image/jpeg' : null),
      },
      arrayBuffer: async () =>
        dropJpgBytes.buffer.slice(dropJpgBytes.byteOffset, dropJpgBytes.byteOffset + dropJpgBytes.byteLength),
    }))

    const desktopPayloads: Array<{
      id: string
      sourceName: string
      title: string
      message: string
      iconDataUrl?: string
      badgeIconDataUrl?: string
    }> = []

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({ fetch: sessionFetch }) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 77,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/#result_multi/123',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
      lookupHostname: async () => [{ address: '93.184.216.34', family: 4 }],
      showDesktopNotification: (payload) => {
        desktopPayloads.push(payload)
      },
    })
    bridge.setExtensionMeta('chrome-extension://abcdef/', {
      extensionDir: extDir,
      extensionName: 'Tarou',
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const dropUrl = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/sp/assets/item/article/s/203.jpg'
    const res1 = await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: [
          '',
          {
            type: 'basic',
            title: '通知',
            message: 'Geeeeeeeet☆Daze!',
            iconUrl: dropUrl,
            silent: true,
          },
        ],
      }),
    })
    expect(res1.status).toBe(200)

    await vi.waitFor(() => {
      expect(desktopPayloads.length).toBe(1)
    })

    const expectedBadge = `data:image/png;base64,${badgePngBytes.toString('base64')}`
    const expectedDrop = `data:image/jpeg;base64,${dropJpgBytes.toString('base64')}`
    expect(desktopPayloads[0]).toMatchObject({
      sourceName: 'Tarou',
      title: '通知',
      message: 'Geeeeeeeet☆Daze!',
      iconDataUrl: expectedDrop,
      badgeIconDataUrl: expectedBadge,
    })
    expect(sessionFetch).toHaveBeenCalledTimes(1)

    // Repeat same drop URL -> served from cache without extra fetch
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: ['', { title: '通知', message: 'Geeeeet☆Daze!', iconUrl: dropUrl }],
      }),
    })
    await vi.waitFor(() => {
      expect(desktopPayloads.length).toBe(2)
    })
    expect(sessionFetch).toHaveBeenCalledTimes(1)

    // Path traversal must fall back to Tarou badge icon rather than reading outside extDir
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'notifications.create',
        args: ['', { title: '通知', message: 'Hell提醒', iconUrl: '/../secret.png' }],
      }),
    })
    await vi.waitFor(() => {
      expect(desktopPayloads.length).toBe(3)
    })
    expect(desktopPayloads[2].iconDataUrl).toBe(expectedBadge)
  })

  it('forwards clamped notification audio volume and skips playback when volume is 0', async () => {
    const playSpy = vi.fn()
    const bridge = new ExtensionHostBridge({
      compatProfile: createTarouCompatProfile(),
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 77,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: playSpy,
    })
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    const mp3 = 'https://prd-game-a5-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3'
    const invokeAudio = (args: unknown[]) =>
      fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({ method: 'scripting.executeScript', args: [{ args }] }),
      })

    await invokeAudio([mp3, 0])
    expect(playSpy).not.toHaveBeenCalled()

    await invokeAudio([mp3, 0.25])
    expect(playSpy).toHaveBeenLastCalledWith(mp3, 0.25)

    await invokeAudio([mp3, 1.5])
    expect(playSpy).toHaveBeenLastCalledWith(mp3, 1)

    await invokeAudio([mp3])
    expect(playSpy).toHaveBeenLastCalledWith(mp3, 1)
    expect(playSpy).toHaveBeenCalledTimes(3)

    // Disabling Tarou sound blocks scripting audio even when volume > 0
    bridge.setTarouSoundEnabled(false)
    await invokeAudio([mp3, 0.8])
    expect(playSpy).toHaveBeenCalledTimes(3)
  })

  it('defaults Tarou sound to disabled and persists soundEnabled toggle in tarou-host.json', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-sound-'))
    tempDirs.push(tmp)

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })

    const host = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    expect(host.isSoundEnabled()).toBe(false)
    expect(host.getStatus().soundEnabled).toBe(false)

    const enabledStatus = host.setSoundEnabled(true)
    expect(enabledStatus.soundEnabled).toBe(true)
    expect(host.isSoundEnabled()).toBe(true)

    const reloadedHost = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    expect(reloadedHost.isSoundEnabled()).toBe(true)
    expect(reloadedHost.getStatus().soundEnabled).toBe(true)
  })

  it('syncs persisted enabled=false and sourceDir into getStatus() before init() runs', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-disabled-init-'))
    tempDirs.push(tmp)
    fs.writeFileSync(
      path.join(tmp, 'tarou-host.json'),
      JSON.stringify({ enabled: false, sourceDir: 'E:\\Chrome-Extension-Tarou' }),
      'utf8',
    )

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })

    const host = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    expect(host.getStatus().enabled).toBe(false)
    expect(host.getStatus().sourceDir).toBe('E:\\Chrome-Extension-Tarou')
  })

  it('defaults Tarou autoScaleEnabled to false, persists in tarou-host.json, and resets on resetConfig', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-autoscale-'))
    tempDirs.push(tmp)

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/',
        title: 'Granblue Fantasy',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })

    const statusUpdates: Array<boolean | undefined> = []
    const host = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    host.setOnStatusChange((status) => {
      statusUpdates.push(status.autoScaleEnabled)
    })

    expect(host.isAutoScaleEnabled()).toBe(false)
    expect(host.getStatus().autoScaleEnabled).toBe(false)

    const enabledStatus = host.setAutoScaleEnabled(true)
    expect(enabledStatus.autoScaleEnabled).toBe(true)
    expect(host.isAutoScaleEnabled()).toBe(true)
    expect(statusUpdates).toEqual([true])

    const reloadedHost = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    expect(reloadedHost.isAutoScaleEnabled()).toBe(true)
    expect(reloadedHost.getStatus().autoScaleEnabled).toBe(true)

    const resetStatus = await reloadedHost.resetConfig(1)
    expect(reloadedHost.isAutoScaleEnabled()).toBe(false)
    expect(resetStatus.autoScaleEnabled).toBe(false)
  })

  it('exposes Tarou autoScale context menu toggle only for sidePanel and WindowPanel views', () => {
    let autoScale = false
    const onToggle = vi.fn((next: boolean) => {
      autoScale = next
    })
    const profile = createTarouCompatProfile({
      isAutoScaleEnabled: () => autoScale,
      onToggleAutoScale: onToggle,
    })

    const sideExtras =
      profile.getContextMenuExtras?.({
        surface: 'sidePanel',
        url: 'chrome-extension://abc/src/views/sidePanel/main.html',
        language: 'zh',
      }) ?? []
    expect(sideExtras).toHaveLength(1)
    expect(sideExtras[0]).toMatchObject({ type: 'checkbox', checked: false })
    ;(sideExtras[0].click as (() => void) | undefined)?.()
    expect(onToggle).toHaveBeenCalledWith(true)

    const popupWindowPanelExtras =
      profile.getContextMenuExtras?.({
        surface: 'popup',
        url: 'chrome-extension://abc/src/views/sidePanel/main.html?1',
        language: 'en',
      }) ?? []
    expect(popupWindowPanelExtras).toHaveLength(1)
    expect(popupWindowPanelExtras[0]).toMatchObject({ type: 'checkbox', checked: true })

    // Non-sidePanel Tarou popups (ArtifactBox, CombatPanel, Settings) should not show the toggle.
    expect(
      profile.getContextMenuExtras?.({
        surface: 'popup',
        url: 'chrome-extension://abc/src/views/popup/main.html?ArtifactBox',
        language: 'zh',
      }),
    ).toEqual([])
    expect(
      profile.getContextMenuExtras?.({
        surface: 'popup',
        url: 'chrome-extension://abc/src/views/combatPanel/main.html',
        language: 'zh',
      }),
    ).toEqual([])
  })

  it('resolves Tarou options and panel quick views purely from injected asset predicates and manifest options', () => {
    const makeHasFile = (files: readonly string[]) => {
      const set = new Set(files)
      return (relPath: string): boolean => set.has(relPath.split(/[?#]/, 1)[0] ?? '')
    }
    const profile = createTarouCompatProfile()

    const hasV4File = makeHasFile([
      'src/views/popup/main.html',
      'src/views/sidePanel/main.html',
      'src/views/combatPanel/main.html',
    ])
    expect(profile.resolveQuickViewPath?.('options', 7, { hasExtensionFile: hasV4File })).toBe(
      'src/views/popup/main.html?Settings',
    )
    expect(profile.resolveQuickViewPath?.('panel', 7, { hasExtensionFile: hasV4File })).toBe(
      'src/views/combatPanel/main.html',
    )
    expect(profile.getPopupDockKey?.('/src/views/popup/main.html?Settings')).toBe(
      'tarouPopup:options',
    )
    expect(profile.getPopupDockKey?.('/src/views/options/main.html')).toBe('tarouPopup:options')
    expect(profile.getPopupDockKey?.('/src/views/popup/main.html?Other&Settings=1')).toBe(
      'tarouPopup:/src/views/popup/main.html?Other&Settings=1',
    )
    expect(profile.getPopupDefaultBounds?.('/src/views/popup/main.html?Settings')).toEqual({
      width: 760,
      height: 780,
    })

    const hasLegacyFile = makeHasFile([
      'src/views/options/main.html',
      'src/views/panel/main.html',
      'src/views/popup/main.html',
    ])
    expect(profile.resolveQuickViewPath?.('options', 7, { hasExtensionFile: hasLegacyFile })).toBe(
      'src/views/options/main.html',
    )
    expect(profile.resolveQuickViewPath?.('panel', 7, { hasExtensionFile: hasLegacyFile })).toBe(
      'src/views/panel/main.html',
    )

    // Explicit manifest options_page takes priority when present (preserving query suffixes,
    // including query values that happen to contain URLs).
    const hasCustomOptions = makeHasFile(['custom/settings.html'])
    expect(
      profile.resolveQuickViewPath?.('options', 7, {
        optionsPath: '/custom/settings.html?tab=general&from=https://example.com',
        hasExtensionFile: hasCustomOptions,
      }),
    ).toBe('custom/settings.html?tab=general&from=https://example.com')

    // Missing manifest options_page falls back to probed defaults.
    expect(
      profile.resolveQuickViewPath?.('options', 7, {
        optionsPath: 'custom/missing.html',
        hasExtensionFile: hasV4File,
      }),
    ).toBe('src/views/popup/main.html?Settings')

    // Unsafe manifest optionsPath values (external URLs / traversal / drive paths) are rejected.
    expect(
      profile.resolveQuickViewPath?.('options', 7, {
        optionsPath: 'https://evil.example/options.html',
      }),
    ).toBe('src/views/popup/main.html?Settings')
    expect(
      profile.resolveQuickViewPath?.('options', 7, {
        optionsPath: '../outside.html',
      }),
    ).toBe('src/views/popup/main.html?Settings')
    expect(
      profile.resolveQuickViewPath?.('options', 7, {
        optionsPath: 'C:\\Windows\\win.ini',
      }),
    ).toBe('src/views/popup/main.html?Settings')

    // When the host reports no matching options or popup asset, return null instead of opening 404.
    const hasNone = makeHasFile([])
    expect(profile.resolveQuickViewPath?.('options', 7, { hasExtensionFile: hasNone })).toBeNull()
    expect(profile.resolveQuickViewPath?.('panel', 7, { hasExtensionFile: hasNone })).toBeNull()

    // Without host file context, default to the current v4 Settings popup route.
    expect(profile.resolveQuickViewPath?.('options', 7)).toBe('src/views/popup/main.html?Settings')
  })

  it('attaches CDP on-demand only when debugger.attach / Network.enable is requested and detaches cleanly', async () => {
    const attachMock = vi.fn()
    const detachMock = vi.fn()
    const sendCommandMock = vi.fn(async () => ({}))
    let attached = false

    const fakeDebugger = {
      isAttached: () => attached,
      attach: vi.fn((_ver: string) => {
        attached = true
        attachMock(_ver)
      }),
      detach: vi.fn(() => {
        attached = false
        detachMock()
      }),
      sendCommand: sendCommandMock,
      on: vi.fn(),
    }

    const fakeWc = {
      isDestroyed: () => false,
      debugger: fakeDebugger,
      on: vi.fn(),
    }

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => fakeWc as never,
      getGameTabInfo: () => ({
        id: 77,
        windowId: 1,
        url: 'https://game.granbluefantasy.jp/#raid_multi/1',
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
        extensionId: 'ext-cdp',
        extBaseUrl: 'chrome-extension://ext-cdp/',
        permissions: ['debugger'],
      },
      { primary: true },
    )
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)

    // Wiring game WebContents must NOT eagerly attach CDP
    bridge.attachToGameWebContents(fakeWc as never)
    expect(attachMock).not.toHaveBeenCalled()
    expect(sendCommandMock).not.toHaveBeenCalled()

    const callRpc = (method: string, args: unknown[]) =>
      fetch(`http://127.0.0.1:${port}/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
        body: JSON.stringify({ method, args }),
      })

    // debugger.attach attaches CDP and enables Network once
    await callRpc('debugger.attach', [{ tabId: 77 }, '1.3'])
    expect(attachMock).toHaveBeenCalledTimes(1)
    expect(sendCommandMock).toHaveBeenCalledTimes(1)

    // Subsequent Network.enable does not re-issue redundant command on same attached session
    await callRpc('debugger.sendCommand', [{ tabId: 77 }, 'Network.enable', {}])
    expect(sendCommandMock).toHaveBeenCalledTimes(1)

    // debugger.detach detaches native CDP and frees buffers
    await callRpc('debugger.detach', [{ tabId: 77 }])
    expect(detachMock).toHaveBeenCalledTimes(1)
  })
})

describe('TarouExtensionHost timer cleanup, discovery, and i18n', () => {
  it('clears pending loadOrReload timers on reload and dispose', async () => {
    vi.useFakeTimers()
    try {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-timers-'))
      tempDirs.push(tmp)
      const srcDir = makeSyntheticTarouSource(tmp)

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

      let loadCount = 0
      const fakeSession = {
        extensions: {
          loadExtension: vi.fn(async () => ({
            id: `ext-${++loadCount}`,
            name: 'Tarou',
            version: '4.0.6',
            url: 'chrome-extension://abcdef/',
          })),
          removeExtension: vi.fn(),
        },
      }

      const host = new TarouExtensionHost({
        userDataDir: tmp,
        appRootDir: tmp,
        bridge,
      })
      const wakeSpy = vi.spyOn(host, 'wakeServiceWorker').mockResolvedValue()
      const restoreMenuSpy = vi.spyOn(bridge, 'restoreContextMenuItems')

      await host.setSourceDir(srcDir, 1)
      // Init without session only sets config, so init with fakeSession
      await host.init(fakeSession as never, 1)

      // Reload before the 400ms / 700ms timers fire: old timers must be cleared
      await host.reload(1)
      // Dispose before the new 400ms / 700ms timers fire: pending timers must not run
      host.dispose()

      await vi.advanceTimersByTimeAsync(1500)
      expect(wakeSpy).not.toHaveBeenCalled()
      expect(restoreMenuSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('discovers Tarou source dir both synchronously and asynchronously with consistent precedence', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-discover-'))
    tempDirs.push(tmp)
    const envDir = makeSyntheticTarouSource(path.join(tmp, 'env'))
    const bundledParent = path.join(tmp, 'app')
    const bundledTarou = path.join(bundledParent, 'extensions', 'tarou')
    fs.mkdirSync(bundledTarou, { recursive: true })
    fs.writeFileSync(path.join(bundledTarou, 'background.js'), 'console.log(1);')
    fs.writeFileSync(
      path.join(bundledTarou, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, name: 'Tarou', version: '1.0.0' }),
    )

    const syncEnv = discoverTarouSourceDir({ envDir, appRootDir: bundledParent })
    const asyncEnv = await discoverTarouSourceDirAsync({ envDir, appRootDir: bundledParent })
    expect(syncEnv).toEqual({ path: path.resolve(envDir), source: 'env:TAROU_EXTENSION_DIR' })
    expect(asyncEnv).toEqual(syncEnv)

    const syncBundled = discoverTarouSourceDir({ appRootDir: bundledParent, drives: [] })
    const asyncBundled = await discoverTarouSourceDirAsync({ appRootDir: bundledParent, drives: [] })
    expect(syncBundled).toEqual({ path: path.resolve(bundledTarou), source: 'bundled-extensions' })
    expect(asyncBundled).toEqual(syncBundled)

    const syncMissing = discoverTarouSourceDir({ appRootDir: tmp, drives: [] })
    const asyncMissing = await discoverTarouSourceDirAsync({ appRootDir: tmp, drives: [] })
    expect(syncMissing).toEqual({ path: null, source: 'not-found' })
    expect(asyncMissing).toEqual(syncMissing)

    const macHome = path.join(tmp, 'mac-home')
    const macDownloadsTarou = makeSyntheticTarouSource(path.join(macHome, 'Downloads', 'tmp-src'))
    const macDownloadsDest = path.join(macHome, 'Downloads', 'Chrome-Extension-Tarou')
    fs.mkdirSync(path.dirname(macDownloadsDest), { recursive: true })
    fs.renameSync(macDownloadsTarou, macDownloadsDest)

    const macDocumentsTarou = makeSyntheticTarouSource(path.join(macHome, 'Documents', 'tmp-src'))
    const macDocumentsDest = path.join(macHome, 'Documents', 'Chrome-Extension-Tarou')
    fs.mkdirSync(path.dirname(macDocumentsDest), { recursive: true })
    fs.renameSync(macDocumentsTarou, macDocumentsDest)

    // macOS blind auto-discovery must NOT touch TCC-protected ~/Downloads or ~/Documents
    const syncMacProtectedOnly = discoverTarouSourceDir({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    const asyncMacProtectedOnly = await discoverTarouSourceDirAsync({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(syncMacProtectedOnly).toEqual({ path: null, source: 'not-found' })
    expect(asyncMacProtectedOnly).toEqual(syncMacProtectedOnly)

    // Explicit user selection inside ~/Downloads still resolves as saved-config
    const syncMacExplicit = discoverTarouSourceDir({
      persistedDir: macDownloadsDest,
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    const asyncMacExplicit = await discoverTarouSourceDirAsync({
      persistedDir: macDownloadsDest,
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(syncMacExplicit).toEqual({
      path: path.resolve(macDownloadsDest),
      source: 'saved-config',
    })
    expect(asyncMacExplicit).toEqual(syncMacExplicit)

    // Non-TCC macOS default paths (App Support and ~/Chrome-Extension-Tarou) still auto-discover
    const macAppSupportTarou = makeSyntheticTarouSource(path.join(macHome, 'tmp-app-support'))
    const macAppSupportDest = path.join(
      macHome,
      'Library',
      'Application Support',
      'GBF Accelerator Browser',
      'extensions',
      'tarou',
    )
    fs.mkdirSync(path.dirname(macAppSupportDest), { recursive: true })
    fs.renameSync(macAppSupportTarou, macAppSupportDest)

    const syncMacAppSupport = discoverTarouSourceDir({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    const asyncMacAppSupport = await discoverTarouSourceDirAsync({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(syncMacAppSupport).toEqual({
      path: path.resolve(macAppSupportDest),
      source: 'mac-app-support',
    })
    expect(asyncMacAppSupport).toEqual(syncMacAppSupport)

    const macHomeTarou = makeSyntheticTarouSource(path.join(macHome, 'tmp-home-src'))
    const macHomeDest = path.join(macHome, 'Chrome-Extension-Tarou')
    fs.renameSync(macHomeTarou, macHomeDest)

    const syncMacHome = discoverTarouSourceDir({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    const asyncMacHome = await discoverTarouSourceDirAsync({
      appRootDir: tmp,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(syncMacHome).toEqual({
      path: path.resolve(macHomeDest),
      source: 'default-mac-home',
    })
    expect(asyncMacHome).toEqual(syncMacHome)
  })

  it('returns immediately from discoverTarouSourceDirAsync without waiting on hung trailing or stalled earlier drives', async () => {
    vi.useFakeTimers()
    try {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-slow-drive-'))
      tempDirs.push(tmp)
      const driveDir = (letter: string): string => path.resolve(`${letter}:\\Chrome-Extension-Tarou`)

      // 1) Earlier drive (C) is valid; trailing drive (Z) hangs forever -> resolves immediately.
      const hungPromise = new Promise<boolean>(() => {})
      const fastEarlier = await discoverTarouSourceDirAsync({
        appRootDir: tmp,
        drives: ['C', 'E', 'Z'],
        earlierGraceMs: 150,
        driveProbeTimeoutMs: 1500,
        validateCandidateAsync: async (dir) => {
          if (dir === driveDir('C')) return true
          if (dir === driveDir('Z')) return hungPromise
          return false
        },
      })
      expect(fastEarlier).toEqual({
        path: path.resolve('C:\\Chrome-Extension-Tarou'),
        source: 'scan:C',
      })

      // 2) Both C and E are valid; E responds faster, C responds within earlierGraceMs -> C wins.
      const precedencePending = discoverTarouSourceDirAsync({
        appRootDir: tmp,
        drives: ['C', 'E', 'Z'],
        earlierGraceMs: 150,
        driveProbeTimeoutMs: 1500,
        validateCandidateAsync: (dir) => {
          if (dir === driveDir('E')) return Promise.resolve(true)
          if (dir === driveDir('C')) {
            return new Promise((resolve) => setTimeout(() => resolve(true), 40))
          }
          if (dir === driveDir('Z')) return hungPromise
          return Promise.resolve(false)
        },
      })
      await vi.advanceTimersByTimeAsync(40)
      await expect(precedencePending).resolves.toEqual({
        path: path.resolve('C:\\Chrome-Extension-Tarou'),
        source: 'scan:C',
      })

      // 3) Earlier drive (C) hangs; later drive (E) is valid -> resolves with E after earlierGraceMs.
      const laterFallbackPending = discoverTarouSourceDirAsync({
        appRootDir: tmp,
        drives: ['C', 'E'],
        earlierGraceMs: 150,
        driveProbeTimeoutMs: 1500,
        validateCandidateAsync: (dir) => {
          if (dir === driveDir('C')) return hungPromise
          if (dir === driveDir('E')) return Promise.resolve(true)
          return Promise.resolve(false)
        },
      })
      await vi.advanceTimersByTimeAsync(150)
      await expect(laterFallbackPending).resolves.toEqual({
        path: path.resolve('E:\\Chrome-Extension-Tarou'),
        source: 'scan:E',
      })

      // 4) No drive has Tarou and Z hangs -> driveProbeTimeoutMs bounds discovery cleanly.
      const allMissingPending = discoverTarouSourceDirAsync({
        appRootDir: tmp,
        drives: ['C', 'Z'],
        earlierGraceMs: 150,
        driveProbeTimeoutMs: 1500,
        validateCandidateAsync: (dir) => {
          if (dir === driveDir('Z')) return hungPromise
          return Promise.resolve(false)
        },
      })
      await vi.advanceTimersByTimeAsync(1500)
      await expect(allMissingPending).resolves.toEqual({
        path: null,
        source: 'not-found',
      })

      // 5) Windows default-drive-d hangs while E is valid -> driveProbeTimeoutMs bounds D and falls through to E.
      const stalledDriveDPending = discoverTarouSourceDirAsync({
        appRootDir: tmp,
        platform: 'win32',
        earlierGraceMs: 150,
        driveProbeTimeoutMs: 1500,
        validateCandidateAsync: (dir) => {
          if (dir === driveDir('D')) return hungPromise
          if (dir === driveDir('E')) return Promise.resolve(true)
          return Promise.resolve(false)
        },
      })
      await vi.advanceTimersByTimeAsync(1500)
      await expect(stalledDriveDPending).resolves.toEqual({
        path: path.resolve('E:\\Chrome-Extension-Tarou'),
        source: 'scan:E',
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('copies resource directories instead of symlinking when staging from macOS TCC-protected folders and re-stages on asset updates', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-mac-tcc-stage-'))
    tempDirs.push(tmp)

    const macHome = path.join(tmp, 'mac-home')
    const downloadsDir = path.join(macHome, 'Downloads')
    const srcDir = makeSyntheticTarouSource(path.join(downloadsDir, 'ext-src'))
    const symlinkToDownloads = path.join(macHome, 'linked-ext')
    fs.symlinkSync(srcDir, symlinkToDownloads, process.platform === 'win32' ? 'junction' : 'dir')

    expect(isMacTccProtectedPath(srcDir, { platform: 'darwin', homeDir: macHome })).toBe(true)
    expect(
      isMacTccProtectedPath(path.join(macHome, 'downloads', 'ext-src'), {
        platform: 'darwin',
        homeDir: macHome,
      }),
    ).toBe(true)
    expect(
      isMacTccProtectedPath(path.join(macHome, 'Documents', 'ext'), {
        platform: 'darwin',
        homeDir: macHome,
      }),
    ).toBe(true)
    expect(
      isMacTccProtectedPath(path.join(macHome, 'Desktop', 'ext'), {
        platform: 'darwin',
        homeDir: macHome,
      }),
    ).toBe(true)
    expect(isMacTccProtectedPath(symlinkToDownloads, { platform: 'darwin', homeDir: macHome })).toBe(
      true,
    )
    expect(
      isMacTccProtectedPath(path.join(macHome, 'DownloadsBackup', 'ext'), {
        platform: 'darwin',
        homeDir: macHome,
      }),
    ).toBe(false)
    expect(
      isMacTccProtectedPath(path.join(macHome, 'Chrome-Extension-Tarou'), {
        platform: 'darwin',
        homeDir: macHome,
      }),
    ).toBe(false)
    // Non-macOS platforms are completely unaffected
    expect(isMacTccProtectedPath(srcDir, { platform: 'win32', homeDir: macHome })).toBe(false)
    expect(isMacTccProtectedPath(srcDir, { platform: 'linux', homeDir: macHome })).toBe(false)

    // macOS staging inside ~/Downloads copies assets/ (no symlink) and detects updates
    const macStagedDir = path.join(tmp, 'staged-mac')
    const first = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir: macStagedDir,
      bridgePort: 10099,
      bridgeToken: 'tok-mac',
      initialGameTabId: 1,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(first.usedLinks).toBe(false)
    expect(first.reused).toBe(false)
    expect(fs.lstatSync(path.join(macStagedDir, 'assets')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(macStagedDir, 'assets', 'keep.txt'), 'utf8')).toBe(
      'IMPORTANT_SOURCE_ASSET',
    )

    // Unchanged source reuses cached staging without re-copying
    const second = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir: macStagedDir,
      bridgePort: 10099,
      bridgeToken: 'tok-mac',
      initialGameTabId: 1,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(second.reused).toBe(true)
    expect(second.usedLinks).toBe(false)

    // Updating a file inside assets/ triggers automatic re-staging with updated contents
    // Use a distinct byte length so size:mtimeMs cannot collide within the same millisecond on fast CI.
    fs.writeFileSync(
      path.join(srcDir, 'assets', 'keep.txt'),
      'UPDATED_TAROU_ASSET_V2_WITH_NEW_LENGTH',
      'utf8',
    )
    const third = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir: macStagedDir,
      bridgePort: 10099,
      bridgeToken: 'tok-mac',
      initialGameTabId: 1,
      platform: 'darwin',
      homeDir: macHome,
    })
    expect(third.reused).toBe(false)
    expect(third.usedLinks).toBe(false)
    expect(fs.readFileSync(path.join(macStagedDir, 'assets', 'keep.txt'), 'utf8')).toBe(
      'UPDATED_TAROU_ASSET_V2_WITH_NEW_LENGTH',
    )

    // Windows staging from the exact same Downloads path still uses links/junctions
    const winStagedDir = path.join(tmp, 'staged-win')
    const winResult = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir: winStagedDir,
      bridgePort: 10099,
      bridgeToken: 'tok-win',
      initialGameTabId: 1,
      platform: 'win32',
      homeDir: macHome,
    })
    expect(winResult.usedLinks).toBe(true)
    expect(fs.lstatSync(path.join(winStagedDir, 'assets')).isSymbolicLink()).toBe(true)
  })

  it('localizes validation and host error messages while preserving zh defaults', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-i18n-'))
    tempDirs.push(tmp)

    expect(validateTarouDir(tmp).error).toBe('缺少 manifest.json 或 background.js')
    expect(validateTarouDir(tmp, 'en').error).toBe('Missing manifest.json or background.js')
    expect(validateTarouDir(tmp, 'ja').error).toBe(
      'manifest.json または background.js が見つかりません',
    )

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
    let lang: 'zh' | 'en' | 'ja' = 'en'
    const host = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
      getLanguage: () => lang,
    })
    const resEn = await host.setSourceDir(tmp, 1)
    expect(resEn.error).toBe('Missing manifest.json or background.js')

    lang = 'zh'
    const resZh = await host.setSourceDir(tmp, 1)
    expect(resZh.error).toBe('缺少 manifest.json 或 background.js')
  })

  it('preserves source assets when cleaning staged directory and aborts if junction unlink fails', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-clean-safe-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(path.join(tmp, 'src-tarou'))
    const stagedDir = path.join(tmp, 'staged')
    stageTarouExtension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 10002,
      bridgeToken: 'tok',
      initialGameTabId: 1,
    })
    expect(fs.existsSync(path.join(stagedDir, 'assets', 'keep.txt'))).toBe(true)

    const rmdirSpy = vi.spyOn(fs, 'rmdirSync').mockImplementationOnce(() => {
      throw new Error('EBUSY')
    })
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementationOnce(() => {
      throw new Error('EPERM')
    })

    expect(() => cleanStagedDirectorySafely(stagedDir)).toThrow('EPERM')
    expect(fs.existsSync(stagedDir)).toBe(true)
    expect(fs.readFileSync(path.join(srcDir, 'assets', 'keep.txt'), 'utf8')).toBe('IMPORTANT_SOURCE_ASSET')

    rmdirSpy.mockRestore()
    unlinkSpy.mockRestore()

    cleanStagedDirectorySafely(stagedDir)
    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(fs.readFileSync(path.join(srcDir, 'assets', 'keep.txt'), 'utf8')).toBe('IMPORTANT_SOURCE_ASSET')
  })

  it('stages generic MV3 extensions with arbitrary directories, classic nested SW, and manifest entrypoints safely', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'generic-mv3-stage-'))
    tempDirs.push(tmp)

    const srcDir = path.join(tmp, 'custom-ext')
    fs.mkdirSync(path.join(srcDir, 'worker'), { recursive: true })
    fs.mkdirSync(path.join(srcDir, 'pages'), { recursive: true })
    fs.mkdirSync(path.join(srcDir, 'icons'), { recursive: true })
    fs.mkdirSync(path.join(srcDir, 'vendor'), { recursive: true })
    fs.writeFileSync(path.join(srcDir, 'worker', 'sw.js'), 'console.log("classic-sw");')
    fs.writeFileSync(
      path.join(srcDir, 'pages', 'panel.html'),
      '<!doctype html><html><head><title>Side</title></head><body>Panel</body></html>',
    )
    fs.writeFileSync(
      path.join(srcDir, 'popup.html'),
      '<!doctype html><html><head><title>Pop</title></head><body>Popup</body></html>',
    )
    fs.writeFileSync(path.join(srcDir, 'icons', 'logo.png'), 'PNG_KEEP')
    fs.writeFileSync(path.join(srcDir, 'vendor', 'lib.js'), 'export const x = 1;')
    fs.writeFileSync(
      path.join(srcDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Custom Helper',
        version: '2.1.0',
        permissions: ['storage', 'sidePanel'],
        background: { service_worker: 'worker/sw.js' },
        side_panel: { default_path: 'pages/panel.html' },
        action: { default_popup: 'popup.html' },
        options_ui: { page: 'pages/panel.html' },
      }),
    )

    expect(validateTarouDir(srcDir).valid).toBe(false)
    const genericCheck = validateMv3ExtensionDir(srcDir)
    expect(genericCheck.valid).toBe(true)
    expect(genericCheck.manifest).toMatchObject({
      serviceWorker: 'worker/sw.js',
      serviceWorkerType: 'classic',
      sidePanelPath: 'pages/panel.html',
      actionPopupPath: 'popup.html',
      optionsPath: 'pages/panel.html',
    })

    const stagedDir = path.join(tmp, 'staged')
    const staged = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 23456,
      bridgeToken: 'gen-tok',
      initialGameTabId: 99,
    })

    expect(staged.manifest.sidePanelPath).toBe('pages/panel.html')
    const swWrapper = fs.readFileSync(path.join(stagedDir, 'worker', 'sw.js'), 'utf8')
    expect(swWrapper).toContain("importScripts('/electron_shim.js', './sw_orig.js');")
    expect(fs.readFileSync(path.join(stagedDir, 'worker', 'sw_orig.js'), 'utf8')).toContain('classic-sw')
    expect(fs.readFileSync(path.join(stagedDir, 'pages', 'panel.html'), 'utf8')).toContain('/electron_shim.js')
    expect(fs.readFileSync(path.join(stagedDir, 'popup.html'), 'utf8')).toContain('/electron_shim.js')
    expect(fs.readFileSync(path.join(stagedDir, 'icons', 'logo.png'), 'utf8')).toBe('PNG_KEEP')
    expect(fs.readFileSync(path.join(stagedDir, 'vendor', 'lib.js'), 'utf8')).toContain('export const x = 1')

    // Reuse hit without re-staging
    const reused = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 23457,
      bridgeToken: 'gen-tok-2',
      initialGameTabId: 100,
    })
    expect(reused.reused).toBe(true)

    // Safe cleanup unlinks ALL junctions (icons, vendor) without touching sourceDir files
    cleanStagedDirectorySafely(stagedDir)
    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(fs.readFileSync(path.join(srcDir, 'icons', 'logo.png'), 'utf8')).toBe('PNG_KEEP')
    expect(fs.readFileSync(path.join(srcDir, 'vendor', 'lib.js'), 'utf8')).toContain('export const x = 1')
  })

  it('loads generic MV3 extensions without Tarou menus, CSS hijacking, or GBF-only context restrictions', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'generic-host-'))
    tempDirs.push(tmp)

    const srcDir = path.join(tmp, 'no-bg-ext')
    fs.mkdirSync(path.join(srcDir, 'ui'), { recursive: true })
    fs.writeFileSync(
      path.join(srcDir, 'ui', 'side.html'),
      '<!doctype html><html><head><title>Side</title></head><body>Generic</body></html>',
    )
    fs.writeFileSync(
      path.join(srcDir, 'ui', 'popup.html'),
      '<!doctype html><html><head><title>Pop</title></head><body>Popup</body></html>',
    )
    fs.writeFileSync(
      path.join(srcDir, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Plain Helper',
        version: '1.0.0',
        side_panel: { default_path: 'ui/side.html' },
        action: { default_popup: 'ui/popup.html' },
      }),
    )

    expect(resolveExtensionCompatProfile({ name: 'Plain Helper' })).toBe(GENERIC_EXTENSION_COMPAT_PROFILE)
    expect(resolveExtensionCompatProfile({ name: 'Tarou' }).id).toBe('tarou')

    const onNotification = vi.fn()
    const playAudioSpy = vi.fn()
    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => ({}) as never,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({
        id: 1,
        windowId: 1,
        url: 'https://example.com/',
        title: 'Example',
      }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: playAudioSpy,
      onNotification,
    })

    const fakeSession = {
      extensions: {
        loadExtension: vi.fn(async () => ({
          id: 'plain-ext-id',
          name: 'Plain Helper',
          version: '1.0.0',
          url: 'chrome-extension://plainext/',
        })),
        removeExtension: vi.fn(),
      },
    }

    const host = new TarouExtensionHost({
      userDataDir: tmp,
      appRootDir: tmp,
      bridge,
    })
    const status = await host.setSourceDir(srcDir, 1)
    expect(status.error).toBeNull()
    const loadedStatus = await host.init(fakeSession as never, 1)

    expect(loadedStatus.loaded).toBe(true)
    expect(loadedStatus.name).toBe('Plain Helper')
    expect(loadedStatus.sidePanelUrl).toBe('chrome-extension://plainext/ui/side.html')
    expect(bridge.getCompatProfile()).toBe(GENERIC_EXTENSION_COMPAT_PROFILE)
    expect(bridge.getContextMenuItems()).toEqual([])

    // Generic mode does not block context menu clicks on non-GBF hosts
    bridge.dispatchContextMenuClick('customAction', { pageUrl: 'https://example.com/' })
    expect(onNotification).not.toHaveBeenCalled()

    // Generic mode opens action.default_popup on action click
    const openPopupSpy = vi
      .spyOn(bridge, 'openExtensionPopup')
      .mockReturnValue({ id: 55, url: 'chrome-extension://plainext/ui/popup.html' })
    bridge.dispatchActionClicked()
    expect(openPopupSpy).toHaveBeenCalledWith('ui/popup.html')

    // Generic mode does not hijack scripting.executeScript audio args
    const { port, token } = await bridge.start()
    activeBridges.push(bridge)
    await fetch(`http://127.0.0.1:${port}/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': token },
      body: JSON.stringify({
        method: 'scripting.executeScript',
        args: [{ args: ['https://example.com/sound.mp3', 1] }],
      }),
    })
    expect(playAudioSpy).not.toHaveBeenCalled()

    host.dispose()
  })

  it('falls back to copying resource directories when symlink/junction creation or reading fails', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-link-fallback-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(path.join(tmp, 'src-tarou'))
    const stagedDir = path.join(tmp, 'staged')

    const symlinkSpy = vi.spyOn(fs, 'symlinkSync').mockImplementationOnce(() => {
      throw new Error('EPERM: symlink blocked')
    })

    const staged = stageMv3Extension({
      sourceDir: srcDir,
      stagedDir,
      bridgePort: 10010,
      bridgeToken: 'tok-inline',
      initialGameTabId: 1,
      requireBackgroundJs: true,
    })
    symlinkSpy.mockRestore()

    expect(staged.usedLinks).toBe(false)
    const stagedAssetsPath = path.join(stagedDir, 'assets')
    expect(fs.lstatSync(stagedAssetsPath).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(stagedAssetsPath, 'keep.txt'), 'utf8')).toBe(
      'IMPORTANT_SOURCE_ASSET',
    )

    cleanStagedDirectorySafely(stagedDir)
    expect(fs.existsSync(stagedDir)).toBe(false)
    expect(fs.readFileSync(path.join(srcDir, 'assets', 'keep.txt'), 'utf8')).toBe(
      'IMPORTANT_SOURCE_ASSET',
    )
  })

  it('retries loadExtension with copied assets on link error, persists preferCopyStaging, and resets it on source change', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-copy-retry-'))
    tempDirs.push(tmp)

    const srcDirA = makeSyntheticTarouSource(path.join(tmp, 'src-a'))
    const srcDirB = makeSyntheticTarouSource(path.join(tmp, 'src-b'))
    const userDataDir = path.join(tmp, 'user-data')
    fs.mkdirSync(userDataDir, { recursive: true })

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

    let loadAttempt = 0
    const loadExtension = vi.fn(async (dir: string) => {
      loadAttempt += 1
      const assetsStat = fs.lstatSync(path.join(dir, 'assets'))
      if (assetsStat.isSymbolicLink()) {
        throw new Error(
          `Loading extension at ${dir} failed with: Could not load icon './assets/icon-16.png' specified in 'icons'.`,
        )
      }
      return {
        id: `ext-id-${loadAttempt}`,
        name: 'Tarou',
        version: '4.0.8',
        url: 'chrome-extension://tarouext/',
      }
    })
    const fakeSession = {
      extensions: {
        loadExtension,
        removeExtension: vi.fn(),
      },
    }

    const host = new TarouExtensionHost({
      userDataDir,
      appRootDir: tmp,
      bridge,
    })
    await host.setSourceDir(srcDirA, 1)
    const firstStatus = await host.init(fakeSession as never, 1)

    expect(firstStatus.loaded).toBe(true)
    expect(firstStatus.error).toBeNull()
    // A successful copy fallback must not leave the failed first attempt's
    // attribution behind (the status is rebuilt wholesale on success).
    expect(firstStatus.loadFailure).toBeUndefined()
    expect(loadExtension).toHaveBeenCalledTimes(3)
    expect(fs.lstatSync(path.join(userDataDir, 'tarou-staged', 'assets')).isSymbolicLink()).toBe(false)

    const savedCfg = JSON.parse(fs.readFileSync(path.join(userDataDir, 'tarou-host.json'), 'utf8')) as {
      preferCopyStaging?: boolean
    }
    expect(savedCfg.preferCopyStaging).toBe(true)

    // Subsequent host instance reads preferCopyStaging and loads on the first attempt without symlink failure
    host.dispose()
    loadExtension.mockClear()

    const host2 = new TarouExtensionHost({
      userDataDir,
      appRootDir: tmp,
      bridge,
    })
    const secondStatus = await host2.init(fakeSession as never, 1)
    expect(secondStatus.loaded).toBe(true)
    expect(loadExtension).toHaveBeenCalledTimes(1)

    // Switching sourceDir clears preferCopyStaging so healthy locations can still use links (or fall back again if needed)
    const switchStatus = await host2.setSourceDir(srcDirB, 1)
    expect(switchStatus.loaded).toBe(true)
    expect(loadExtension).toHaveBeenCalledTimes(3)

    host2.dispose()
  })

  it('does not persist preferCopyStaging when loadExtension still fails after copy fallback', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-copy-fail-'))
    tempDirs.push(tmp)

    const srcDir = makeSyntheticTarouSource(path.join(tmp, 'src-broken'))
    const userDataDir = path.join(tmp, 'user-data')
    fs.mkdirSync(userDataDir, { recursive: true })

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

    const loadExtension = vi.fn(async (dir: string) => {
      throw new Error(
        `Loading extension at ${dir} failed with: Could not load icon './assets/icon-16.png' specified in 'icons'.`,
      )
    })
    const fakeSession = {
      extensions: {
        loadExtension,
        removeExtension: vi.fn(),
      },
    }

    const host = new TarouExtensionHost({
      userDataDir,
      appRootDir: tmp,
      bridge,
    })
    await host.setSourceDir(srcDir, 1)
    const status = await host.init(fakeSession as never, 1)

    expect(status.loaded).toBe(false)
    expect(status.error).toContain("Could not load icon './assets/icon-16.png'")
    expect(loadExtension).toHaveBeenCalledTimes(2)
    // The copy-fallback retry failed too: the attribution must describe the
    // second (final) attempt, not the discarded junction-related first one.
    expect(status.loadFailure?.code).toBe('MISSING_ICON')
    expect(status.loadFailure?.file).toBe('assets/icon-16.png')

    const savedCfg = JSON.parse(fs.readFileSync(path.join(userDataDir, 'tarou-host.json'), 'utf8')) as {
      preferCopyStaging?: boolean
    }
    expect(savedCfg.preferCopyStaging).toBeUndefined()

    host.dispose()
  })

  it('migrates previously staged macOS TCC Tarou directory into saved-config while keeping new/moved/deleted cases clean', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-mac-migrate-'))
    tempDirs.push(tmp)

    const macHome = path.join(tmp, 'mac-home')
    const downloadsTarou = makeSyntheticTarouSource(path.join(macHome, 'Downloads', 'tmp-dl'))
    const downloadsDest = path.join(macHome, 'Downloads', 'Chrome-Extension-Tarou')
    fs.mkdirSync(path.dirname(downloadsDest), { recursive: true })
    fs.renameSync(downloadsTarou, downloadsDest)

    const makeBridgeAndSession = () => {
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
      const loadExtension = vi.fn(async () => ({
        id: 'ext-migrated-tarou',
        name: 'Tarou',
        version: '4.0.9',
        url: 'chrome-extension://ext-migrated-tarou/',
      }))
      const fakeSession = {
        extensions: {
          loadExtension,
          removeExtension: vi.fn(),
        },
      }
      return { bridge, loadExtension, fakeSession }
    }

    // 1) readStagedSourceDir returns null when missing or corrupt
    const missingStagedDir = path.join(tmp, 'missing-staged')
    expect(readStagedSourceDir(missingStagedDir)).toBeNull()
    fs.mkdirSync(missingStagedDir, { recursive: true })
    fs.writeFileSync(path.join(missingStagedDir, '.stage-meta.json'), '{bad json', 'utf8')
    expect(readStagedSourceDir(missingStagedDir)).toBeNull()

    // 2) Brand-new macOS user (no tarou-staged): does NOT probe ~/Downloads
    const freshUd = path.join(tmp, 'ud-fresh')
    fs.mkdirSync(freshUd, { recursive: true })
    const fresh = makeBridgeAndSession()
    const freshHost = new TarouExtensionHost({
      userDataDir: freshUd,
      appRootDir: tmp,
      bridge: fresh.bridge,
      platform: 'darwin',
      homeDir: macHome,
    })
    const freshStatus = await freshHost.init(fresh.fakeSession as never, 1)
    expect(freshStatus.loaded).toBe(false)
    expect(freshStatus.sourceDir).toBeNull()
    expect(freshStatus.sourceSource).toBe('not-found')
    freshHost.dispose()

    // 3) Existing macOS user with prior tarou-staged from ~/Downloads & sourceDir: null:
    //    seamlessly migrates into tarou-host.json saved-config and loads Tarou
    const existingUd = path.join(tmp, 'ud-existing')
    const existingStaged = path.join(existingUd, 'tarou-staged')
    fs.mkdirSync(existingStaged, { recursive: true })
    fs.writeFileSync(
      path.join(existingUd, 'tarou-host.json'),
      JSON.stringify({ sourceDir: null, enabled: true, soundEnabled: false, shimVersion: 11 }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(existingStaged, '.stage-meta.json'),
      JSON.stringify({
        sourceSignature: `shim=11\ndir=${downloadsDest}\nmanifest.json=100:1`,
        name: 'Tarou',
        version: '4.0.9',
      }),
      'utf8',
    )
    expect(readStagedSourceDir(existingStaged)).toBe(path.resolve(downloadsDest))

    const existing = makeBridgeAndSession()
    const existingHost = new TarouExtensionHost({
      userDataDir: existingUd,
      appRootDir: tmp,
      bridge: existing.bridge,
      platform: 'darwin',
      homeDir: macHome,
    })
    const migratedStatus = await existingHost.init(existing.fakeSession as never, 1)
    expect(migratedStatus.loaded).toBe(true)
    expect(migratedStatus.sourceDir).toBe(path.resolve(downloadsDest))
    expect(migratedStatus.sourceSource).toBe('saved-config')
    const persistedCfg = JSON.parse(
      fs.readFileSync(path.join(existingUd, 'tarou-host.json'), 'utf8'),
    ) as { sourceDir?: string | null }
    expect(persistedCfg.sourceDir).toBe(path.resolve(downloadsDest))
    existingHost.dispose()

    // 4) Disabled existing user does NOT touch or migrate ~/Downloads while Tarou is turned off
    const disabledUd = path.join(tmp, 'ud-disabled')
    const disabledStaged = path.join(disabledUd, 'tarou-staged')
    fs.mkdirSync(disabledStaged, { recursive: true })
    fs.writeFileSync(
      path.join(disabledUd, 'tarou-host.json'),
      JSON.stringify({ sourceDir: null, enabled: false, soundEnabled: false }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(disabledStaged, '.stage-meta.json'),
      JSON.stringify({
        sourceSignature: `shim=11\ndir=${downloadsDest}\nmanifest.json=100:1`,
        name: 'Tarou',
        version: '4.0.9',
      }),
      'utf8',
    )
    const disabled = makeBridgeAndSession()
    const disabledHost = new TarouExtensionHost({
      userDataDir: disabledUd,
      appRootDir: tmp,
      bridge: disabled.bridge,
      platform: 'darwin',
      homeDir: macHome,
    })
    const disabledStatus = await disabledHost.init(disabled.fakeSession as never, 1)
    expect(disabledStatus.loaded).toBe(false)
    expect(disabledStatus.sourceDir).toBeNull()
    const disabledCfg = JSON.parse(
      fs.readFileSync(path.join(disabledUd, 'tarou-host.json'), 'utf8'),
    ) as { sourceDir?: string | null }
    expect(disabledCfg.sourceDir).toBeNull()
    disabledHost.dispose()

    // 5) Non-macOS (win32) never triggers macOS staged-dir migration
    const winUd = path.join(tmp, 'ud-win')
    const winStaged = path.join(winUd, 'tarou-staged')
    fs.mkdirSync(winStaged, { recursive: true })
    fs.writeFileSync(
      path.join(winStaged, '.stage-meta.json'),
      JSON.stringify({
        sourceSignature: `shim=11\ndir=${downloadsDest}\nmanifest.json=100:1`,
        name: 'Tarou',
        version: '4.0.9',
      }),
      'utf8',
    )
    const winObj = makeBridgeAndSession()
    const winHost = new TarouExtensionHost({
      userDataDir: winUd,
      appRootDir: tmp,
      bridge: winObj.bridge,
      platform: 'win32',
      homeDir: macHome,
    })
    const winStatus = await winHost.init(winObj.fakeSession as never, 1)
    expect(winStatus.sourceDir).not.toBe(path.resolve(downloadsDest))
    winHost.dispose()

    // 6) Existing macOS user who moved Tarou to ~/Chrome-Extension-Tarou takes the new path instead
    const homeTarou = makeSyntheticTarouSource(path.join(macHome, 'tmp-home'))
    const homeDest = path.join(macHome, 'Chrome-Extension-Tarou')
    fs.renameSync(homeTarou, homeDest)
    const movedUd = path.join(tmp, 'ud-moved')
    const movedStaged = path.join(movedUd, 'tarou-staged')
    fs.mkdirSync(movedStaged, { recursive: true })
    fs.writeFileSync(
      path.join(movedStaged, '.stage-meta.json'),
      JSON.stringify({
        sourceSignature: `shim=11\ndir=${downloadsDest}\nmanifest.json=100:1`,
        name: 'Tarou',
        version: '4.0.9',
      }),
      'utf8',
    )
    const moved = makeBridgeAndSession()
    const movedHost = new TarouExtensionHost({
      userDataDir: movedUd,
      appRootDir: tmp,
      bridge: moved.bridge,
      platform: 'darwin',
      homeDir: macHome,
    })
    const movedStatus = await movedHost.init(moved.fakeSession as never, 1)
    expect(movedStatus.loaded).toBe(true)
    expect(movedStatus.sourceDir).toBe(path.resolve(homeDest))
    expect(movedStatus.sourceSource).toBe('default-mac-home')
    movedHost.dispose()

    // 7) Existing macOS user who deleted ~/Downloads/Chrome-Extension-Tarou cleans stale tarou-staged
    fs.rmSync(homeDest, { recursive: true, force: true })
    fs.rmSync(downloadsDest, { recursive: true, force: true })
    const deletedUd = path.join(tmp, 'ud-deleted')
    const deletedStaged = path.join(deletedUd, 'tarou-staged')
    fs.mkdirSync(deletedStaged, { recursive: true })
    fs.writeFileSync(
      path.join(deletedStaged, '.stage-meta.json'),
      JSON.stringify({
        sourceSignature: `shim=11\ndir=${downloadsDest}\nmanifest.json=100:1`,
        name: 'Tarou',
        version: '4.0.9',
      }),
      'utf8',
    )
    const deleted = makeBridgeAndSession()
    const deletedHost = new TarouExtensionHost({
      userDataDir: deletedUd,
      appRootDir: tmp,
      bridge: deleted.bridge,
      platform: 'darwin',
      homeDir: macHome,
    })
    const deletedStatus = await deletedHost.init(deleted.fakeSession as never, 1)
    expect(deletedStatus.loaded).toBe(false)
    expect(deletedStatus.sourceDir).toBeNull()
    expect(fs.existsSync(deletedStaged)).toBe(false)
    deletedHost.dispose()
  })

  it('gates startup navigation only when Tarou is enabled with a configured, env, or previously staged source', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tarou-gate-'))
    tempDirs.push(tmp)
    const prevEnv = process.env.TAROU_EXTENSION_DIR
    delete process.env.TAROU_EXTENSION_DIR

    const makeBridge = (): ExtensionHostBridge => {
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
      activeBridges.push(bridge)
      return bridge
    }

    try {
      // 1) Fresh non-Tarou install: enabled defaults to true, sourceDir null, no staging -> do not stall startup
      const freshUd = path.join(tmp, 'ud-fresh')
      const freshHost = new TarouExtensionHost({
        userDataDir: freshUd,
        appRootDir: tmp,
        bridge: makeBridge(),
        platform: 'win32',
      })
      expect(freshHost.getStatus().enabled).toBe(true)
      expect(freshHost.shouldGateStartupNavigation()).toBe(false)
      freshHost.dispose()

      // 2) Previously auto-discovered & staged install (.stage-meta.json exists) -> gate startup
      const stagedUd = path.join(tmp, 'ud-staged')
      const stagedDir = path.join(stagedUd, 'tarou-staged')
      fs.mkdirSync(stagedDir, { recursive: true })
      fs.writeFileSync(
        path.join(stagedDir, '.stage-meta.json'),
        JSON.stringify({
          sourceSignature: 'shim=11\ndir=D:\\Chrome-Extension-Tarou\nmanifest.json=100:1',
          name: 'Tarou',
          version: '4.0.9',
        }),
        'utf8',
      )
      const stagedHost = new TarouExtensionHost({
        userDataDir: stagedUd,
        appRootDir: tmp,
        bridge: makeBridge(),
        platform: 'win32',
      })
      expect(stagedHost.shouldGateStartupNavigation()).toBe(true)
      stagedHost.dispose()

      // 3) Explicitly configured sourceDir -> gate startup
      const configuredUd = path.join(tmp, 'ud-configured')
      fs.mkdirSync(configuredUd, { recursive: true })
      fs.writeFileSync(
        path.join(configuredUd, 'tarou-host.json'),
        JSON.stringify({ enabled: true, sourceDir: 'D:\\Chrome-Extension-Tarou' }),
        'utf8',
      )
      const configuredHost = new TarouExtensionHost({
        userDataDir: configuredUd,
        appRootDir: tmp,
        bridge: makeBridge(),
        platform: 'win32',
      })
      expect(configuredHost.shouldGateStartupNavigation()).toBe(true)
      configuredHost.dispose()

      // 4) Explicit TAROU_EXTENSION_DIR env var -> gate startup when enabled
      process.env.TAROU_EXTENSION_DIR = 'D:\\Env-Tarou'
      const envHost = new TarouExtensionHost({
        userDataDir: freshUd,
        appRootDir: tmp,
        bridge: makeBridge(),
        platform: 'win32',
      })
      expect(envHost.shouldGateStartupNavigation()).toBe(true)
      envHost.dispose()

      // 5) Explicitly disabled -> never gate startup, even with sourceDir + env + staging
      const disabledUd = path.join(tmp, 'ud-disabled')
      fs.mkdirSync(path.join(disabledUd, 'tarou-staged'), { recursive: true })
      fs.writeFileSync(
        path.join(disabledUd, 'tarou-host.json'),
        JSON.stringify({ enabled: false, sourceDir: 'D:\\Chrome-Extension-Tarou' }),
        'utf8',
      )
      const disabledHost = new TarouExtensionHost({
        userDataDir: disabledUd,
        appRootDir: tmp,
        bridge: makeBridge(),
        platform: 'win32',
      })
      expect(disabledHost.shouldGateStartupNavigation()).toBe(false)
      disabledHost.dispose()
    } finally {
      if (prevEnv === undefined) {
        delete process.env.TAROU_EXTENSION_DIR
      } else {
        process.env.TAROU_EXTENSION_DIR = prevEnv
      }
    }
  })
})
