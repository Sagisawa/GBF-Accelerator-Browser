import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    isPackaged: false,
  },
  BrowserWindow: class MockBrowserWindow {},
  Menu: {
    buildFromTemplate: vi.fn(() => ({ popup: vi.fn() })),
  },
  Notification: {
    isSupported: () => false,
  },
  screen: {
    getPrimaryDisplay: () => ({
      id: 1,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    }),
  },
}))

import { createTarouCompatProfile } from '@main/extensionCompatProfile'
import { ExtensionHostBridge } from '@main/extensionHostBridge'
import { stageMv3Extension } from '@main/extensionStaging'
import type { Session, WebContents } from 'electron'

const GAME_URL = 'https://game.granbluefantasy.jp/#gacha'

const activeBridges: ExtensionHostBridge[] = []
const tempDirs: string[] = []

afterEach(async () => {
  while (activeBridges.length > 0) {
    await activeBridges.pop()!.stop()
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
  vi.restoreAllMocks()
})

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function createMockGameWebContents(url = GAME_URL) {
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const executeJavaScript = vi.fn(async (_code: string) => ({ world: 'MAIN' }))
  const executeJavaScriptInIsolatedWorld = vi.fn(
    async (worldId: number, _scripts: Array<{ code: string }>) => ({ world: 'ISOLATED', worldId }),
  )
  const insertCSS = vi.fn(async (_css: string, _opts?: { cssOrigin?: string }) => 'css-key-1')
  const removeInsertedCSS = vi.fn(async (_key: string) => {})
  const wc = {
    isDestroyed: () => false,
    getURL: () => url,
    executeJavaScript,
    executeJavaScriptInIsolatedWorld,
    insertCSS,
    removeInsertedCSS,
    on: (event: string, fn: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? []
      list.push(fn)
      listeners.set(event, list)
    },
    debugger: {
      isAttached: () => false,
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(async () => ({})),
      on: vi.fn(),
    },
  }
  const emit = (event: string, ...args: unknown[]) => {
    for (const fn of listeners.get(event) ?? []) fn(...args)
  }
  return {
    wc: wc as unknown as WebContents,
    executeJavaScript,
    executeJavaScriptInIsolatedWorld,
    insertCSS,
    removeInsertedCSS,
    emit,
  }
}

async function createBridge(wc: WebContents, gameTabId = 1, playAudio: (url: string, volume?: number) => void = () => {}) {
  const bridge = new ExtensionHostBridge({
    getMainWindow: () => null,
    getGameSession: () => ({}) as unknown as Session,
    getGameWebContents: () => wc,
    getGameTabInfo: () => ({ id: gameTabId, windowId: 1, url: GAME_URL, title: 'GBF' }),
    navigateGame: () => {},
    getSidePanelInfo: () => ({ mounted: false, url: null }),
    openSidePanel: () => {},
    playAudioInExtension: playAudio,
  })
  await bridge.start()
  activeBridges.push(bridge)
  return bridge
}

async function postRpc(
  bridge: ExtensionHostBridge,
  method: string,
  args: unknown[],
  extensionId?: string,
) {
  const res = await fetch(`http://127.0.0.1:${bridge.getPort()}/rpc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Tokens are per-extension now: authenticate as the extension being addressed.
      'X-Bridge-Token': (extensionId && bridge.getExtensionToken(extensionId)) || bridge.getToken(),
    },
    body: JSON.stringify({ extensionId, method, args }),
  })
  return (await res.json()) as { ok: boolean; result?: unknown; error?: string }
}

describe('generic chrome.scripting.executeScript support', () => {
  it('denies injection when the manifest declares no access to the page', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting', 'storage'],
        hostPermissions: ['https://example.com/*'],
      },
      { primary: false },
    )

    const res = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', funcSource: '() => 1' }],
      'ext-a',
    )
    expect(res.ok).toBe(false)
    expect(res.error).toContain('Cannot access contents of url')
    expect(game.executeJavaScript).not.toHaveBeenCalled()
  })

  it('runs in the MAIN world when host_permissions match, and returns Chrome-shaped results', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['https://game.granbluefantasy.jp/*'],
      },
      { primary: false },
    )

    const res = await postRpc(
      bridge,
      'scripting.executeScript',
      [
        {
          target: { tabId: 1 },
          world: 'MAIN',
          funcSource: '(a) => a + 1',
          args: [41],
        },
      ],
      'ext-a',
    )

    expect(res.ok).toBe(true)
    expect(res.result).toEqual([{ frameId: 0, result: { world: 'MAIN' } }])
    expect(game.executeJavaScript).toHaveBeenCalledTimes(1)
    const code = game.executeJavaScript.mock.calls[0][0] as string
    expect(code).toContain('const __hostExtFn = ((a) => a + 1);')
    expect(code).toContain('const __hostExtArgs = [41];')
    expect(game.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()
  })

  it('defaults to a stable isolated world per extension', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['<all_urls>'],
      },
      { primary: false },
    )

    const injection = { target: { tabId: 1 }, funcSource: '() => 1' }
    const first = await postRpc(bridge, 'scripting.executeScript', [injection], 'ext-a')
    const second = await postRpc(bridge, 'scripting.executeScript', [injection], 'ext-a')

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    expect(game.executeJavaScript).not.toHaveBeenCalled()
    expect(game.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(2)
    const firstWorld = game.executeJavaScriptInIsolatedWorld.mock.calls[0][0]
    const secondWorld = game.executeJavaScriptInIsolatedWorld.mock.calls[1][0]
    expect(firstWorld).toBe(secondWorld)
    expect(firstWorld).toBeGreaterThan(0)
    expect(firstWorld).toBeLessThan(999)
    expect(second.result).toEqual([{ frameId: 0, result: { world: 'ISOLATED', worldId: firstWorld } }])
  })

  it('grants activeTab on a user-invoked action and revokes it on cross-document navigation', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.attachToGameWebContents(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting', 'activeTab'],
        hostPermissions: [],
      },
      { primary: false },
    )

    const injection = { target: { tabId: 1 }, world: 'MAIN', funcSource: '() => 1' }
    const before = await postRpc(bridge, 'scripting.executeScript', [injection], 'ext-a')
    expect(before.ok).toBe(false)

    // A real user click on the toolbar grants `activeTab`; extension-initiated RPCs must not.
    bridge.dispatchActionClicked('ext-a', { userGesture: true })
    const granted = await postRpc(bridge, 'scripting.executeScript', [injection], 'ext-a')
    expect(granted.ok).toBe(true)

    game.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest')
    const revoked = await postRpc(bridge, 'scripting.executeScript', [injection], 'ext-a')
    expect(revoked.ok).toBe(false)
  })

  it('never executes for compat profiles that opt out (Tarou sound triggers stay inert)', async () => {
    const game = createMockGameWebContents()
    const playAudio = vi.fn()
    const bridge = await createBridge(game.wc, 1, playAudio)
    bridge.registerExtension(
      {
        extensionId: 'ext-tarou',
        extBaseUrl: 'chrome-extension://ext-tarou/',
        permissions: ['scripting', 'activeTab'],
        hostPermissions: ['<all_urls>'],
        compatProfile: createTarouCompatProfile(),
      },
      { primary: true },
    )

    const audio = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, funcSource: '() => 1', args: ['https://cdn.example.com/a.mp3'] }],
      'ext-tarou',
    )
    expect(audio.ok).toBe(true)
    expect(audio.result).toEqual([])
    expect(playAudio).toHaveBeenCalledWith('https://cdn.example.com/a.mp3', 1)
    expect(game.executeJavaScript).not.toHaveBeenCalled()

    const other = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', funcSource: '() => 1' }],
      'ext-tarou',
    )
    expect(other.ok).toBe(true)
    expect(other.result).toEqual([])
    expect(game.executeJavaScript).not.toHaveBeenCalled()
  })

  it('injects extension files and rejects path traversal', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    const rootDir = makeTempDir('gbf-scripting-root-')
    const extDir = path.join(rootDir, 'ext')
    fs.mkdirSync(extDir, { recursive: true })
    fs.writeFileSync(path.join(extDir, 'inject.js'), 'window.__injected = true;', 'utf8')
    fs.writeFileSync(path.join(rootDir, 'outside.js'), 'window.__outside = true;', 'utf8')

    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        extensionDir: extDir,
        permissions: ['scripting'],
        hostPermissions: ['https://game.granbluefantasy.jp/*'],
      },
      { primary: false },
    )

    const ok = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', files: ['inject.js'] }],
      'ext-a',
    )
    expect(ok.ok).toBe(true)
    expect(game.executeJavaScript.mock.calls[0][0]).toContain('window.__injected = true;')

    const traversal = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', files: ['../outside.js'] }],
      'ext-a',
    )
    expect(traversal.ok).toBe(false)
    expect(traversal.error).toContain('Invalid script file')

    const missing = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1 }, world: 'MAIN', files: ['nope.js'] }],
      'ext-a',
    )
    expect(missing.ok).toBe(false)
  })

  it('rejects allFrames injection instead of silently running only the top frame', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['<all_urls>'],
      },
      { primary: false },
    )

    const res = await postRpc(
      bridge,
      'scripting.executeScript',
      [{ target: { tabId: 1, allFrames: true }, world: 'MAIN', funcSource: '() => 1' }],
      'ext-a',
    )
    expect(res.ok).toBe(false)
    expect(res.error).toContain('allFrames')
    expect(game.executeJavaScript).not.toHaveBeenCalled()
  })

  it('gates insertCSS with the same access check and honours the requested origin', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['https://example.com/*'],
      },
      { primary: false },
    )

    const denied = await postRpc(
      bridge,
      'scripting.insertCSS',
      [{ target: { tabId: 1 }, css: 'body { color: red }', origin: 'user' }],
      'ext-a',
    )
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('Cannot access contents of url')
    expect(game.insertCSS).not.toHaveBeenCalled()

    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a/',
      permissions: ['scripting'],
      hostPermissions: ['https://game.granbluefantasy.jp/*'],
    })
    const allowed = await postRpc(
      bridge,
      'scripting.insertCSS',
      [{ target: { tabId: 1 }, css: 'body { color: red }', origin: 'user' }],
      'ext-a',
    )
    expect(allowed.ok).toBe(true)
    expect(game.insertCSS).toHaveBeenCalledWith('body { color: red }', { cssOrigin: 'user' })
  })

  it('removes previously inserted stylesheets by CSS text', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['<all_urls>'],
      },
      { primary: false },
    )

    const injection = { target: { tabId: 1 }, css: 'body { color: red }' }
    expect((await postRpc(bridge, 'scripting.insertCSS', [injection], 'ext-a')).ok).toBe(true)
    // Default origin is author, like Chrome.
    expect(game.insertCSS).toHaveBeenCalledWith('body { color: red }', { cssOrigin: 'author' })

    expect((await postRpc(bridge, 'scripting.removeCSS', [injection], 'ext-a')).ok).toBe(true)
    expect(game.removeInsertedCSS).toHaveBeenCalledWith('css-key-1')

    // Removing the same text twice must not throw.
    expect((await postRpc(bridge, 'scripting.removeCSS', [injection], 'ext-a')).ok).toBe(true)
    expect(game.removeInsertedCSS).toHaveBeenCalledTimes(1)
  })

  it('drops injected stylesheets from the game tab when the extension unloads', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting'],
        hostPermissions: ['<all_urls>'],
      },
      { primary: false },
    )

    expect(
      (
        await postRpc(
          bridge,
          'scripting.insertCSS',
          [{ target: { tabId: 1 }, css: 'body { color: red }' }],
          'ext-a',
        )
      ).ok,
    ).toBe(true)
    expect(game.removeInsertedCSS).not.toHaveBeenCalled()

    bridge.unregisterExtension('ext-a')
    expect(game.removeInsertedCSS).toHaveBeenCalledWith('css-key-1')
  })

  it('keeps stylesheet injection inert for opt-out compat profiles', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-tarou',
        extBaseUrl: 'chrome-extension://ext-tarou/',
        permissions: ['scripting'],
        hostPermissions: ['<all_urls>'],
        compatProfile: createTarouCompatProfile(),
      },
      { primary: true },
    )

    const res = await postRpc(
      bridge,
      'scripting.insertCSS',
      [{ target: { tabId: 1 }, css: 'body { color: red }' }],
      'ext-tarou',
    )
    expect(res.ok).toBe(true)
    expect(game.insertCSS).not.toHaveBeenCalled()
  })

  it('only lets dynamic content scripts target hosts the manifest declares', async () => {
    const game = createMockGameWebContents()
    const bridge = await createBridge(game.wc)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['scripting', 'activeTab'],
        hostPermissions: ['https://game.granbluefantasy.jp/*'],
      },
      { primary: false },
    )

    const allowed = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['https://game.granbluefantasy.jp/*'] }],
      'ext-a',
    )
    expect(allowed.ok).toBe(true)

    const denied = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['https://game.granbluefantasy.jp/*', 'https://example.com/*'] }],
      'ext-a',
    )
    expect(denied.ok).toBe(false)
    expect(denied.error).toContain('must request access to this host')

    // A broader declared pattern still covers narrower registrations.
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b/',
      permissions: ['scripting'],
      hostPermissions: ['*://*.granbluefantasy.jp/*'],
    })
    const covered = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['https://game.granbluefantasy.jp/rest/*'] }],
      'ext-b',
    )
    expect(covered.ok).toBe(true)

    // activeTab is a one-shot grant and must never authorise a persistent registration.
    bridge.registerExtension({
      extensionId: 'ext-c',
      extBaseUrl: 'chrome-extension://ext-c/',
      permissions: ['scripting', 'activeTab'],
      hostPermissions: [],
    })
    const activeTabOnly = await postRpc(
      bridge,
      'scripting.validateContentScripts',
      [{ matches: ['https://game.granbluefantasy.jp/*'] }],
      'ext-c',
    )
    expect(activeTabOnly.ok).toBe(false)
  })

  it('serializes func into source text inside the staged shim', () => {
    const tmp = makeTempDir('gbf-scripting-shim-')
    const src = path.join(tmp, 'src')
    fs.mkdirSync(src, { recursive: true })
    fs.writeFileSync(path.join(src, 'popup.html'), '<html><body>popup</body></html>', 'utf8')
    fs.writeFileSync(
      path.join(src, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Scripting Ext',
        version: '1.0.0',
        permissions: ['scripting', 'activeTab'],
        action: { default_popup: 'popup.html' },
      }),
      'utf8',
    )

    stageMv3Extension({
      sourceDir: src,
      stagedDir: path.join(tmp, 'staged'),
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
      interceptScriptingApi: true,
    })

    const shim = fs.readFileSync(path.join(tmp, 'staged', 'electron_shim.js'), 'utf8')
    expect(shim).toContain('INTERCEPT_SCRIPTING_API = true')
    expect(shim).toContain('normalizeScriptingInjection')
    expect(shim).toContain('funcSource')
    // Stylesheets share the same interception so a single gate covers every page mutation.
    expect(shim).toContain('scripting.insertCSS')
    expect(shim).toContain('scripting.removeCSS')
    // Lifecycle events Electron never dispatches natively are replayed by the host.
    expect(shim).toContain('"onInstalled", runtimeOnInstalled')
    expect(shim).toContain('msg.type === "runtime.onInstalled"')
    expect(shim).toContain('onCreated: winCreated')
    expect(shim).toContain('onActivated: tabActivated')
    // Web navigation, offscreen documents and the dynamic registration gate are all shimmed.
    expect(shim).toContain('setProp(chrome, "webNavigation"')
    expect(shim).toContain('webNavigation.onReferenceFragmentUpdated')
    expect(shim).toContain('setProp(chrome, "offscreen"')
    expect(shim).toContain('scripting.validateContentScripts')
  })
})
