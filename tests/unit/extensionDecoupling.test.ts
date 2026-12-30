import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow, Session, WebContents } from 'electron'

const { createdWindows, mockMenuBuildFromTemplate, MockBrowserWindow, MockEventEmitter, tmpDir } =
  await vi.hoisted(async () => {
    const { EventEmitter: NodeEventEmitter } = await import('node:events')
    const nodeOs = await import('node:os')
    const createdWindows: Array<{
      id: number
      loadURL: ReturnType<typeof vi.fn>
      close: ReturnType<typeof vi.fn>
      destroy: ReturnType<typeof vi.fn>
      show: ReturnType<typeof vi.fn>
      showInactive: ReturnType<typeof vi.fn>
      hide: ReturnType<typeof vi.fn>
      focus: ReturnType<typeof vi.fn>
      isDestroyed: ReturnType<typeof vi.fn>
      isVisible: ReturnType<typeof vi.fn>
      isMinimized: ReturnType<typeof vi.fn>
      isFocused: ReturnType<typeof vi.fn>
      getTitle: ReturnType<typeof vi.fn>
      restore: ReturnType<typeof vi.fn>
      setMenuBarVisibility: ReturnType<typeof vi.fn>
      setAlwaysOnTop: ReturnType<typeof vi.fn>
      setBounds: ReturnType<typeof vi.fn>
      webContents: {
        id: number
        getURL: ReturnType<typeof vi.fn>
        setWindowOpenHandler: ReturnType<typeof vi.fn>
        setBackgroundThrottling: ReturnType<typeof vi.fn>
        once: ReturnType<typeof vi.fn>
        on: ReturnType<typeof vi.fn>
        isDestroyed: ReturnType<typeof vi.fn>
        isAudioMuted: ReturnType<typeof vi.fn>
        setAudioMuted: ReturnType<typeof vi.fn>
      }
      emitClosed: () => void
    }> = []

    let nextWinId = 100

    class MockBrowserWindow extends NodeEventEmitter {
      id = ++nextWinId
      destroyed = false
      visible = true
      loadURL = vi.fn(async () => {})
      close = vi.fn(() => {
        if (this.destroyed) return
        this.destroyed = true
        this.emit('closed')
      })
      destroy = vi.fn(() => {
        this.destroyed = true
        this.emit('closed')
      })
      show = vi.fn(() => {
        this.visible = true
      })
      showInactive = vi.fn(() => {
        this.visible = true
      })
      hide = vi.fn(() => {
        this.visible = false
      })
      focus = vi.fn()
      restore = vi.fn()
      setMenuBarVisibility = vi.fn()
      setAlwaysOnTop = vi.fn()
      isDestroyed = vi.fn(() => this.destroyed)
      isVisible = vi.fn(() => this.visible)
      isMinimized = vi.fn(() => false)
      isFocused = vi.fn(() => true)
      getTitle = vi.fn(() => 'Popup')
      getBounds = vi.fn(() => ({ x: 100, y: 100, width: 420, height: 640 }))
      setBounds = vi.fn()
      webContents = {
        id: 1000 + this.id,
        getURL: vi.fn(() => ''),
        setWindowOpenHandler: vi.fn(),
        setBackgroundThrottling: vi.fn(),
        once: vi.fn(),
        on: vi.fn(),
        isDestroyed: vi.fn(() => this.destroyed),
        isAudioMuted: vi.fn(() => false),
        setAudioMuted: vi.fn(),
      }

      constructor() {
        super()
        createdWindows.push({
          id: this.id,
          loadURL: this.loadURL,
          close: this.close,
          destroy: this.destroy,
          show: this.show,
          showInactive: this.showInactive,
          hide: this.hide,
          focus: this.focus,
          isDestroyed: this.isDestroyed,
          isVisible: this.isVisible,
          isMinimized: this.isMinimized,
          isFocused: this.isFocused,
          getTitle: this.getTitle,
          restore: this.restore,
          setMenuBarVisibility: this.setMenuBarVisibility,
          setAlwaysOnTop: this.setAlwaysOnTop,
          setBounds: this.setBounds,
          webContents: this.webContents,
          emitClosed: () => this.close(),
        })
      }

      static getAllWindows() {
        return []
      }
    }

    const mockMenuBuildFromTemplate = vi.fn((template: unknown[]) => ({
      template,
      popup: vi.fn(),
    }))

    return {
      createdWindows,
      mockMenuBuildFromTemplate,
      MockBrowserWindow,
      MockEventEmitter: NodeEventEmitter,
      tmpDir: nodeOs.tmpdir(),
    }
  })

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn(() => tmpDir),
    isPackaged: false,
  },
  BrowserWindow: MockBrowserWindow,
  Menu: {
    buildFromTemplate: mockMenuBuildFromTemplate,
  },
  nativeImage: {
    createFromDataURL: vi.fn((dataUrl: string) => {
      if (dataUrl.includes('svg')) {
        return {
          isEmpty: (): boolean => true,
          getSize: () => ({ width: 0, height: 0 }),
          resize: () => ({ isEmpty: (): boolean => true, toPNG: () => Buffer.alloc(0) }),
          toPNG: () => Buffer.alloc(0),
        }
      }
      interface MockNativeImg {
        isEmpty: () => boolean
        getSize: () => { width: number; height: number }
        resize: (opts: { width: number; height: number }) => MockNativeImg
        toPNG: () => Buffer
      }
      const makeImg = (w: number, h: number): MockNativeImg => ({
        isEmpty: () => false,
        getSize: () => ({ width: w, height: h }),
        resize: (opts: { width: number; height: number }) => makeImg(opts.width, opts.height),
        toPNG: () => Buffer.from(`png-${w}x${h}`),
      })
      return makeImg(48, 48)
    }),
    createEmpty: vi.fn(() => {
      const reps: Array<{ scaleFactor?: number; buffer?: Buffer }> = []
      return {
        addRepresentation: (opts: { scaleFactor?: number; buffer?: Buffer }) => reps.push(opts),
        isEmpty: () => reps.length === 0,
        getScaleFactors: () => reps.map((r) => r.scaleFactor ?? 1),
      }
    }),
  },
  shell: {
    readShortcutLink: vi.fn(),
  },
  Notification: class MockNotification extends MockEventEmitter {
    static isSupported() {
      return true
    }
    show = vi.fn()
    close = vi.fn()
  },
  screen: {
    getPrimaryDisplay: () => ({
      id: 1,
      label: 'Primary',
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    }),
    getAllDisplays: () => [
      {
        id: 1,
        label: 'Primary',
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        workArea: { x: 0, y: 0, width: 1920, height: 1040 },
        scaleFactor: 1,
      },
      {
        id: 2,
        label: 'Secondary',
        bounds: { x: 1920, y: 0, width: 1280, height: 1024 },
        workArea: { x: 1920, y: 0, width: 1280, height: 984 },
        scaleFactor: 1.25,
      },
    ],
  },
  WebContentsView: class MockWebContentsView {},
}))

import { resetAppIconCacheForTests } from '../../src/main/appIcon'
import { ExtensionHostBridge } from '../../src/main/extensionHostBridge'
import { createTarouCompatProfile } from '../../src/main/extensionCompatProfile'
import { ExtensionRegistry } from '../../src/main/extensionRegistry'
import { stageMv3Extension } from '../../src/main/extensionStaging'
import { TarouExtensionHost } from '../../src/main/tarouExtensionHost'
import { buildToolbarCustomExtensionsMenuTemplate } from '../../src/main/ipc/extensionIpc'
import { GameViewController } from '../../src/main/window/gameViewController'
import { translate } from '../../src/shared/i18n'

const activeBridges: ExtensionHostBridge[] = []
const activeTarouHosts: TarouExtensionHost[] = []
const tempDirs: string[] = []

afterEach(async () => {
  resetAppIconCacheForTests()
  while (activeTarouHosts.length > 0) {
    activeTarouHosts.pop()!.dispose()
  }
  createdWindows.length = 0
  mockMenuBuildFromTemplate.mockClear()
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

function makeSyntheticExtDir(baseDir: string, name: string, opts?: { sidePanel?: boolean }) {
  const dir = path.join(baseDir, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'background.js'), 'console.log("bg");', 'utf8')
  fs.writeFileSync(path.join(dir, 'options.html'), '<html><body>options</body></html>', 'utf8')
  fs.writeFileSync(path.join(dir, 'popup.html'), '<html><body>popup</body></html>', 'utf8')
  if (opts?.sidePanel) {
    fs.writeFileSync(path.join(dir, 'sidepanel.html'), '<html><body>panel</body></html>', 'utf8')
  }
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name,
      version: '1.0.0',
      permissions: ['storage', 'tabs', 'contextMenus', ...(opts?.sidePanel ? ['sidePanel'] : [])],
      host_permissions: ['https://game.granbluefantasy.jp/*'],
      background: { service_worker: 'background.js' },
      action: { default_popup: 'popup.html', default_title: `${name} Title` },
      options_ui: { page: 'options.html' },
      ...(opts?.sidePanel ? { side_panel: { default_path: 'sidepanel.html' } } : {}),
    }),
    'utf8',
  )
  return dir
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

describe('Extension decoupling & multi-extension isolation', () => {
  it('refcounts CDP debugger attachment across multiple extensions and isolates sendCommand', async () => {
    const dbg = new EventEmitter() as EventEmitter & {
      isAttached: ReturnType<typeof vi.fn>
      attach: ReturnType<typeof vi.fn>
      detach: ReturnType<typeof vi.fn>
      sendCommand: ReturnType<typeof vi.fn>
    }
    let attached = false
    dbg.isAttached = vi.fn(() => attached)
    dbg.attach = vi.fn(() => {
      attached = true
    })
    dbg.detach = vi.fn(() => {
      attached = false
    })
    dbg.sendCommand = vi.fn(async (method: string) => ({ echoedMethod: method }))

    const mockGameWc = Object.assign(new EventEmitter(), {
      isDestroyed: vi.fn(() => false),
      debugger: dbg,
    }) as unknown as WebContents

    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => mockGameWc,
      getGameTabInfo: () => ({ id: 7, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)

    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a',
      extensionName: 'Ext A',
      // chrome.debugger is manifest-gated: the bridge rejects calls otherwise.
      permissions: ['debugger'],
    })
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b',
      extensionName: 'Ext B',
      permissions: ['debugger'],
    })

    // Both attach to tab 7 -> native debugger.attach is only called once
    expect((await postRpc(bridge, 'debugger.attach', [{ tabId: 7 }, '1.3'], 'ext-a')).ok).toBe(true)
    expect((await postRpc(bridge, 'debugger.attach', [{ tabId: 7 }, '1.3'], 'ext-b')).ok).toBe(true)
    expect(dbg.attach).toHaveBeenCalledTimes(1)

    // Detaching ext-a keeps native CDP attached for ext-b
    expect((await postRpc(bridge, 'debugger.detach', [{ tabId: 7 }], 'ext-a')).ok).toBe(true)
    expect(dbg.detach).not.toHaveBeenCalled()

    // A detached extension cannot read response bodies that belong to the live CDP session
    dbg.sendCommand.mockClear()
    const deniedBody = await postRpc(
      bridge,
      'debugger.sendCommand',
      [{ tabId: 7 }, 'Network.getResponseBody', { requestId: 'r1' }],
      'ext-a',
    )
    expect(deniedBody.ok).toBe(true)
    expect(deniedBody.result).toEqual({})
    expect(dbg.sendCommand).not.toHaveBeenCalled()

    // The still-attached extension keeps its access
    const allowedBody = await postRpc(
      bridge,
      'debugger.sendCommand',
      [{ tabId: 7 }, 'Network.getResponseBody', { requestId: 'r2' }],
      'ext-b',
    )
    expect(allowedBody.result).toEqual({ echoedMethod: 'Network.getResponseBody' })
    expect(dbg.sendCommand).toHaveBeenCalledTimes(1)

    // Detaching ext-b drops refcount to 0 -> detaches native CDP once
    expect((await postRpc(bridge, 'debugger.detach', [{ tabId: 7 }], 'ext-b')).ok).toBe(true)
    expect(dbg.detach).toHaveBeenCalledTimes(1)
  })

  it('exposes host displays and window state through the bridge', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session
    const mainFocus = vi.fn()
    const mockMainWin = {
      isDestroyed: () => false,
      isFocused: () => true,
      focus: mainFocus,
      getBounds: () => ({ x: 10, y: 20, width: 1200, height: 800 }),
    } as unknown as BaseWindow

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => mockMainWin,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a',
      extensionName: 'Ext A',
    })

    const displays = await postRpc(bridge, 'system.display.getInfo', [], 'ext-a')
    expect(displays.ok).toBe(true)
    const list = displays.result as Array<{
      id: string
      isPrimary: boolean
      scaleFactor: number
      bounds: Record<string, number>
    }>
    expect(list).toHaveLength(2)
    expect(list[0]).toMatchObject({
      id: '1',
      isPrimary: true,
      bounds: { left: 0, top: 0, width: 1920, height: 1080 },
    })
    expect(list[1]).toMatchObject({ id: '2', isPrimary: false, scaleFactor: 1.25 })

    const win = await postRpc(bridge, 'windows.get', [1], 'ext-a')
    expect(win.result).toMatchObject({ id: 1, state: 'normal', left: 10, top: 20 })

    // Focusing the game window (hand-back after an auxiliary popup) is honoured.
    const focusRes = await postRpc(bridge, 'windows.update', [1, { focused: true }], 'ext-a')
    expect(focusRes.result).toMatchObject({ id: 1, focused: true, state: 'normal' })
    expect(mainFocus).toHaveBeenCalledTimes(1)
  })

  it('keeps chrome.windows.create semantics for non-primary extensions', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      { extensionId: 'ext-custom', extBaseUrl: 'chrome-extension://ext-custom', extensionName: 'Custom' },
      { primary: false },
    )

    // Chrome creates a new window every time; identical URLs must not be coalesced.
    const first = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-custom/popup.html', width: 420, height: 300 }],
      'ext-custom',
    )
    const second = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-custom/popup.html', width: 420, height: 300 }],
      'ext-custom',
    )
    expect(createdWindows).toHaveLength(2)
    expect((first.result as { id: number }).id).not.toBe((second.result as { id: number }).id)

    // `focused: false` keeps the window visible without stealing focus.
    const third = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-custom/other.html', focused: false }],
      'ext-custom',
    )
    expect(createdWindows[2].showInactive).toHaveBeenCalledTimes(1)
    expect(createdWindows[2].focus).not.toHaveBeenCalled()
    expect((third.result as { focused: boolean }).focused).toBe(false)

    // Host UI actions keep the focus-existing behaviour.
    const hostA = bridge.openExtensionPopup('chrome-extension://ext-custom/host.html', 'ext-custom')
    const hostB = bridge.openExtensionPopup('chrome-extension://ext-custom/host.html', 'ext-custom')
    expect(hostB.id).toBe(hostA.id)

    // Compat profiles that model a singleton panel keep the focus-existing behaviour.
    bridge.registerExtension({
      extensionId: 'ext-primary',
      extBaseUrl: 'chrome-extension://ext-primary',
      extensionName: 'Primary',
      compatProfile: createTarouCompatProfile(),
    })
    const primaryA = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-primary/panel.html' }],
      'ext-primary',
    )
    const primaryB = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-primary/panel.html' }],
      'ext-primary',
    )
    expect((primaryA.result as { id: number }).id).toBe((primaryB.result as { id: number }).id)
  })

  it('returns Chrome-style tabs.query results and keeps the legacy fallback profile-scoped', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      { extensionId: 'ext-generic', extBaseUrl: 'chrome-extension://ext-generic' },
      { primary: false },
    )
    bridge.registerExtension(
      {
        extensionId: 'ext-legacy',
        extBaseUrl: 'chrome-extension://ext-legacy',
        compatProfile: createTarouCompatProfile(),
      },
      { primary: false },
    )

    const miss = await postRpc(bridge, 'tabs.query', [{ url: 'https://example.com/*' }], 'ext-generic')
    expect(miss.result).toEqual([])

    const hit = await postRpc(
      bridge,
      'tabs.query',
      [{ url: 'https://game.granbluefantasy.jp/*', active: true }],
      'ext-generic',
    )
    const tabs = hit.result as Array<Record<string, unknown>>
    expect(tabs).toHaveLength(1)
    expect(tabs[0]).toMatchObject({
      id: 1,
      windowId: 1,
      active: true,
      status: 'complete',
      pinned: false,
      highlighted: true,
    })

    // Legacy compat profiles keep the historical "always hand back the game tab" fallback.
    const legacy = await postRpc(
      bridge,
      'tabs.query',
      [{ url: 'https://example.com/*' }],
      'ext-legacy',
    )
    expect((legacy.result as unknown[]).length).toBe(1)
  })

  it('keeps custom extensions, popups, badges, and menu items isolated when Tarou resets or disposes', async () => {
    const tmp = makeTempDir('gbf-decouple-tarou-')
    const userDataDir = path.join(tmp, 'userdata')
    const tarouSrc = makeSyntheticExtDir(tmp, 'Tarou', { sidePanel: true })
    const customSrc = makeSyntheticExtDir(tmp, 'CustomExt', { sidePanel: true })

    const loadedExts = new Map<string, Electron.Extension>()
    let seq = 0
    const fakeSession = {
      extensions: {
        getAllExtensions: vi.fn(() => Array.from(loadedExts.values())),
        loadExtension: vi.fn(async (dirPath: string) => {
          seq += 1
          const manifest = JSON.parse(
            fs.readFileSync(path.join(dirPath, 'manifest.json'), 'utf8'),
          ) as { name: string; version: string }
          const ext = {
            id: `crx-${seq}-${manifest.name}`,
            name: manifest.name,
            version: manifest.version,
            path: dirPath,
            url: `chrome-extension://crx-${seq}-${manifest.name}/`,
            manifest,
          } as unknown as Electron.Extension
          loadedExts.set(ext.id, ext)
          return ext
        }),
        removeExtension: vi.fn((id: string) => {
          loadedExts.delete(id)
        }),
      },
    } as unknown as Session

    const openPrimarySidePanel = vi.fn()
    const badgeSpy = vi.fn()
    const menuSpy = vi.fn()
    const sidePanelOptionsSpy = vi.fn()

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: openPrimarySidePanel,
      playAudioInExtension: () => {},
      onBadgeChanged: badgeSpy,
      onContextMenuItemsChanged: menuSpy,
      onSidePanelOptionsChanged: sidePanelOptionsSpy,
    })
    await bridge.start()
    activeBridges.push(bridge)

    const registry = new ExtensionRegistry({ bridge })
    const tarouHost = new TarouExtensionHost({ userDataDir, appRootDir: tmp, bridge, registry })
    activeTarouHosts.push(tarouHost)
    // Isolate Tarou's post-load background timers (400ms SW wakeup window & 700ms default
    // context-menu fallback) so slow CI runners never race with `createdWindows` or `menuSpy`.
    vi.spyOn(tarouHost, 'wakeServiceWorker').mockResolvedValue()
    vi.spyOn(bridge, 'restoreContextMenuItems').mockImplementation(() => {})
    await tarouHost.init(fakeSession, 1)
    const tarouStatus = await tarouHost.setSourceDir(tarouSrc, 1)
    expect(tarouStatus.loaded).toBe(true)
    const tarouId = tarouStatus.extensionId!

    // Register a custom extension alongside Tarou on the shared registry
    const customLoadRes = await registry.loadExtension({
      slotId: 'custom:abcd1234',
      sourceDir: customSrc,
      stagedDir: path.join(userDataDir, 'custom-staged', 'abcd1234'),
      initialGameTabId: 1,
      allowMv2: true,
      primary: false,
      interceptScriptingApi: false,
    })
    const customId = customLoadRes.record!.extensionId

    // Trigger custom extension options page + sidePanel fallback (non-primary opens popup instead of Tarou sidePanel)
    expect((await postRpc(bridge, 'runtime.openOptionsPage', [], customId)).ok).toBe(true)
    expect(createdWindows).toHaveLength(1)
    expect(createdWindows[0].loadURL).toHaveBeenCalledWith(
      `chrome-extension://${customId}/options.html`,
    )

    expect((await postRpc(bridge, 'sidePanel.open', [{}], customId)).ok).toBe(true)
    expect(openPrimarySidePanel).not.toHaveBeenCalled()
    expect(createdWindows).toHaveLength(2)
    expect(createdWindows[1].loadURL).toHaveBeenCalledWith(
      `chrome-extension://${customId}/sidepanel.html`,
    )

    // Primary extension sidePanel.open delegates to main side panel instead of popup
    expect((await postRpc(bridge, 'sidePanel.open', [{}], tarouId)).ok).toBe(true)
    expect(openPrimarySidePanel).toHaveBeenCalledTimes(1)

    // Set badge & context menu on custom extension
    expect((await postRpc(bridge, 'action.setTitle', [{ title: 'Updated' }], customId)).ok).toBe(true)
    expect(
      (await postRpc(bridge, 'action.getTitle', [{}], customId)).result,
    ).toBe('Updated')
    expect((await postRpc(bridge, 'action.setBadgeText', [{ text: '99' }], customId)).ok).toBe(true)
    expect(
      (await postRpc(bridge, 'action.getBadgeText', [{}], customId)).result,
    ).toBe('99')
    expect(
      (
        await postRpc(
          bridge,
          'contextMenus.create',
          [{ id: 'm1', title: 'Custom Item', contexts: ['all'] }],
          customId,
        )
      ).ok,
    ).toBe(true)
    expect(
      (
        await postRpc(
          bridge,
          'contextMenus.update',
          ['m1', { title: 'Renamed Item' }],
          customId,
        )
      ).ok,
    ).toBe(true)
    expect(menuSpy).toHaveBeenLastCalledWith(
      [{ id: 'm1', title: 'Renamed Item', contexts: ['all'] }],
      'CustomExt',
      customId,
    )

    // Resetting Tarou unloads Tarou ONLY and leaves custom extension loaded + its windows open
    await tarouHost.resetConfig(1)
    expect(loadedExts.has(tarouId)).toBe(false)
    expect(loadedExts.has(customId)).toBe(true)
    expect(createdWindows[0].close).not.toHaveBeenCalled()
    expect(createdWindows[1].close).not.toHaveBeenCalled()
    expect(registry.getExtension(customId)).not.toBeNull()

    // Runtime sidePanel.setOptions path is openable even when the manifest has no default path
    expect(
      (await postRpc(bridge, 'sidePanel.setOptions', [{ path: '/dynamic-panel.html' }], customId)).ok,
    ).toBe(true)
    expect(bridge.getRegisteredExtensionRuntimeInfo(customId)?.sidePanelPath).toBe(
      'dynamic-panel.html',
    )
    expect(sidePanelOptionsSpy).toHaveBeenCalledWith(customId)
    // Re-registering the same path must not spam the host with redundant refreshes.
    await postRpc(bridge, 'sidePanel.setOptions', [{ path: 'dynamic-panel.html' }], customId)
    expect(sidePanelOptionsSpy).toHaveBeenCalledTimes(1)
    const dynamicPanel = bridge.openSidePanelWindow(customId)
    expect(dynamicPanel?.url).toContain('dynamic-panel.html')

    // Another slot must not be able to close or move the custom extension's windows
    await postRpc(bridge, 'windows.remove', [createdWindows[1].id], 'ext-foreign')
    expect(createdWindows[1].close).not.toHaveBeenCalled()
    await postRpc(bridge, 'windows.update', [createdWindows[1].id, { width: 500 }], 'ext-foreign')
    expect(createdWindows[1].setBounds).not.toHaveBeenCalled()
    await postRpc(bridge, 'tabs.remove', [createdWindows[1].webContents.id], 'ext-foreign')
    expect(createdWindows[1].close).not.toHaveBeenCalled()

    // Test windows.getAll & windows.remove scoped to customId
    const winsRes = await postRpc(bridge, 'windows.getAll', [], customId)
    expect(winsRes.ok).toBe(true)
    expect(Array.isArray(winsRes.result)).toBe(true)
    expect((winsRes.result as Array<{ id: number }>).length).toBeGreaterThanOrEqual(2)

    const winGetRes = await postRpc(bridge, 'windows.get', [createdWindows[0].id], customId)
    expect((winGetRes.result as { state?: string }).state).toBe('normal')

    await postRpc(bridge, 'windows.remove', [createdWindows[0].id], customId)
    expect(createdWindows[0].close).toHaveBeenCalledTimes(1)
  })

  it('replays runtime.onInstalled on worker connect and announces new popup windows', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)

    const received: string[] = []
    const messages = () => received.map((raw) => JSON.parse(raw) as Record<string, unknown>)
    const waitFor = async (predicate: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('timed out waiting for bridge event')
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }

    // Registered before the worker exists: the replay must wait for it, not get dropped.
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        extensionName: 'Ext A',
        onInstalledReason: 'install',
      },
      { primary: false },
    )

    const ws = new WebSocket(
      `ws://127.0.0.1:${bridge.getPort()}/ws?token=${encodeURIComponent(bridge.getExtensionToken('ext-a')!)}&role=sw&extensionId=ext-a`,
    )
    ws.addEventListener('message', (ev) => received.push(String(ev.data)))
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
    })

    await waitFor(() => messages().some((m) => m.type === 'runtime.onInstalled'))
    expect(messages().find((m) => m.type === 'runtime.onInstalled')!.details).toEqual({
      reason: 'install',
    })

    // A version change replays as `update` with the previous version attached.
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        onInstalledReason: 'update',
        previousVersion: '1.0.0',
      },
      { primary: false },
    )
    await waitFor(
      () => messages().filter((m) => m.type === 'runtime.onInstalled').length >= 2,
    )
    expect(messages().filter((m) => m.type === 'runtime.onInstalled')[1].details).toEqual({
      reason: 'update',
      previousVersion: '1.0.0',
    })

    // Opening a window announces it the way Chrome does.
    const created = await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-a/popup.html' }],
      'ext-a',
    )
    expect(created.ok).toBe(true)
    await waitFor(() => messages().some((m) => m.type === 'windows.onCreated'))
    expect(messages().some((m) => m.type === 'tabs.onCreated')).toBe(true)
    expect(messages().some((m) => m.type === 'tabs.onActivated')).toBe(true)

    ws.close()
  })

  it('derives chrome.webNavigation events from webContents navigation', async () => {
    const wc = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getURL: () => 'https://game.granbluefantasy.jp/#gacha',
      debugger: {
        isAttached: () => false,
        attach: vi.fn(),
        detach: vi.fn(),
        sendCommand: vi.fn(async () => ({})),
        on: vi.fn(),
      },
    })

    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => wc as unknown as Electron.WebContents,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      {
        extensionId: 'ext-a',
        extBaseUrl: 'chrome-extension://ext-a/',
        permissions: ['webNavigation'],
      },
      { primary: false },
    )
    bridge.attachToGameWebContents(wc as unknown as Electron.WebContents)

    const received: string[] = []
    const ws = new WebSocket(
      `ws://127.0.0.1:${bridge.getPort()}/ws?token=${encodeURIComponent(bridge.getExtensionToken('ext-a')!)}&role=sw&extensionId=ext-a`,
    )
    ws.addEventListener('message', (ev) => received.push(String(ev.data)))
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
    })

    wc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#gacha')
    // Same document, fragment only -> reference fragment update.
    wc.emit('did-navigate-in-page', {}, 'https://game.granbluefantasy.jp/#quest/123', true)
    // Same document, path changed -> history state update.
    wc.emit('did-navigate-in-page', {}, 'https://game.granbluefantasy.jp/?tab=2#x', true)

    const deadline = Date.now() + 2000
    while (
      received.filter((raw) => raw.includes('webNavigation.')).length < 3 &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const types = received
      .map((raw) => JSON.parse(raw) as { type?: string; details?: { url?: string; frameId?: number } })
      .filter((msg) => msg.type?.startsWith('webNavigation.'))
    expect(types.map((msg) => msg.type)).toEqual([
      'webNavigation.onCommitted',
      'webNavigation.onReferenceFragmentUpdated',
      'webNavigation.onHistoryStateUpdated',
    ])
    expect(types[0].details).toMatchObject({ frameId: 0, tabId: 1, url: 'https://game.granbluefantasy.jp/#gacha' })

    // Frame queries: the top frame is answered, unknown sub-frames are null (Chrome semantics).
    const topFrame = await postRpc(bridge, 'webNavigation.getFrame', [{ tabId: 1, frameId: 0 }], 'ext-a')
    expect(topFrame.result).toMatchObject({
      frameId: 0,
      parentFrameId: -1,
      url: 'https://game.granbluefantasy.jp/#gacha',
    })
    const missingFrame = await postRpc(bridge, 'webNavigation.getFrame', [{ tabId: 1, frameId: 7 }], 'ext-a')
    expect(missingFrame.ok).toBe(true)
    expect(missingFrame.result).toBeNull()
    const allFrames = await postRpc(bridge, 'webNavigation.getAllFrames', [{ tabId: 1 }], 'ext-a')
    expect(allFrames.result).toEqual([expect.objectContaining({ frameId: 0 })])

    ws.close()
  })

  it('backs chrome.offscreen with a single hidden window per extension', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      { extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' },
      { primary: false },
    )

    expect((await postRpc(bridge, 'offscreen.hasDocument', [], 'ext-a')).result).toBe(false)

    const created = await postRpc(
      bridge,
      'offscreen.createDocument',
      [{ url: 'offscreen.html', reasons: ['DOM_PARSER'], justification: 'test' }],
      'ext-a',
    )
    expect(created.ok).toBe(true)
    expect(createdWindows.at(-1)!.loadURL).toHaveBeenCalledWith(
      'chrome-extension://ext-a/offscreen.html',
    )
    expect((await postRpc(bridge, 'offscreen.hasDocument', [], 'ext-a')).result).toBe(true)

    const duplicate = await postRpc(
      bridge,
      'offscreen.createDocument',
      [{ url: 'offscreen.html' }],
      'ext-a',
    )
    expect(duplicate.ok).toBe(false)
    expect(duplicate.error).toContain('single offscreen document')

    const traversal = await postRpc(
      bridge,
      'offscreen.createDocument',
      [{ url: '../escape.html' }],
      'ext-a',
    )
    expect(traversal.ok).toBe(false)

    await postRpc(bridge, 'offscreen.closeDocument', [], 'ext-a')
    expect((await postRpc(bridge, 'offscreen.hasDocument', [], 'ext-a')).result).toBe(false)
  })

  it('sizes generic popups to their content but leaves fixed-layout profiles alone', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      { extensionId: 'ext-a', extBaseUrl: 'chrome-extension://ext-a/' },
      { primary: false },
    )

    // No explicit size: the host waits for the page and measures it.
    await postRpc(bridge, 'windows.create', [{ url: 'chrome-extension://ext-a/a.html' }], 'ext-a')
    expect(createdWindows.at(-1)!.webContents.once).toHaveBeenCalledWith(
      'did-finish-load',
      expect.any(Function),
    )

    // Explicit size wins; the host must not override the caller.
    await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-a/b.html', width: 420, height: 300 }],
      'ext-a',
    )
    expect(createdWindows.at(-1)!.webContents.once).not.toHaveBeenCalledWith(
      'did-finish-load',
      expect.any(Function),
    )

    // Tarou panels have a fixed layout and opt out.
    bridge.registerExtension(
      {
        extensionId: 'ext-tarou-panel',
        extBaseUrl: 'chrome-extension://ext-tarou-panel/',
        compatProfile: createTarouCompatProfile(),
      },
      { primary: true },
    )
    await postRpc(
      bridge,
      'windows.create',
      [{ url: 'chrome-extension://ext-tarou-panel/panel.html' }],
      'ext-tarou-panel',
    )
    expect(createdWindows.at(-1)!.webContents.once).not.toHaveBeenCalledWith(
      'did-finish-load',
      expect.any(Function),
    )
  })

  it('withholds webNavigation events from extensions that did not declare the permission', async () => {
    const wc = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      getURL: () => 'https://game.granbluefantasy.jp/',
      debugger: {
        isAttached: () => false,
        attach: vi.fn(),
        detach: vi.fn(),
        sendCommand: vi.fn(async () => ({})),
        on: vi.fn(),
      },
    })

    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => wc as unknown as Electron.WebContents,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)
    bridge.registerExtension(
      { extensionId: 'ext-b', extBaseUrl: 'chrome-extension://ext-b/', permissions: ['storage'] },
      { primary: false },
    )
    bridge.attachToGameWebContents(wc as unknown as Electron.WebContents)

    const received: string[] = []
    const ws = new WebSocket(
      `ws://127.0.0.1:${bridge.getPort()}/ws?token=${encodeURIComponent(bridge.getExtensionToken('ext-b')!)}&role=sw&extensionId=ext-b`,
    )
    ws.addEventListener('message', (ev) => received.push(String(ev.data)))
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true })
      ws.addEventListener('error', () => reject(new Error('ws error')), { once: true })
    })

    wc.emit('did-navigate', {}, 'https://game.granbluefantasy.jp/#quest')
    // Wait for a positive signal instead of sleeping, then assert the negative one.
    const deadline = Date.now() + 2000
    while (
      !received.some((raw) => raw.includes('tabs.onUpdated')) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(received.some((raw) => raw.includes('tabs.onUpdated'))).toBe(true)
    expect(received.some((raw) => raw.includes('webNavigation'))).toBe(false)

    ws.close()
  })

  it('never leaks a scoped extension event into another extension worker', async () => {
    const fakeSession = {
      extensions: { getAllExtensions: () => [], loadExtension: vi.fn(), removeExtension: vi.fn() },
    } as unknown as Session

    const bridge = new ExtensionHostBridge({
      getMainWindow: () => null,
      getGameSession: () => fakeSession,
      getGameWebContents: () => null,
      getGameTabInfo: () => ({ id: 1, windowId: 1, url: 'https://game.granbluefantasy.jp/', title: 'GBF' }),
      navigateGame: () => {},
      getSidePanelInfo: () => ({ mounted: false, url: null }),
      openSidePanel: () => {},
      playAudioInExtension: () => {},
    })
    await bridge.start()
    activeBridges.push(bridge)

    bridge.registerExtension({
      extensionId: 'ext-a',
      extBaseUrl: 'chrome-extension://ext-a',
      extensionName: 'Ext A',
    })
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b',
      extensionName: 'Ext B',
    })

    const received = { a: [] as string[], b: [] as string[] }
    const connectWorker = async (extensionId: string, sink: string[]): Promise<WebSocket> => {
      const ws = new WebSocket(
        `ws://127.0.0.1:${bridge.getPort()}/ws?token=${encodeURIComponent(bridge.getExtensionToken(extensionId)!)}&role=sw&extensionId=${extensionId}`,
      )
      ws.addEventListener('message', (ev) => sink.push(String(ev.data)))
      await new Promise<void>((resolve, reject) => {
        ws.addEventListener('open', () => resolve(), { once: true })
        ws.addEventListener('error', () => reject(new Error(`ws error for ${extensionId}`)), {
          once: true,
        })
      })
      return ws
    }
    const waitForMessage = async (predicate: () => boolean): Promise<void> => {
      const deadline = Date.now() + 2000
      while (!predicate()) {
        if (Date.now() > deadline) throw new Error('timed out waiting for WS event')
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
    }

    // Only ext-b's worker is connected: ext-a's event must be dropped, not broadcast to ext-b.
    const wsB = await connectWorker('ext-b', received.b)
    bridge.dispatchActionClicked('ext-a')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(received.b.some((m) => m.includes('action.onClicked'))).toBe(false)

    const wsA = await connectWorker('ext-a', received.a)
    bridge.dispatchActionClicked('ext-a')
    await waitForMessage(() => received.a.some((m) => m.includes('action.onClicked')))
    expect(received.b.some((m) => m.includes('action.onClicked'))).toBe(false)

    wsA.close()
    wsB.close()
  })

  it('stages the scripting shim flag per compat profile and always ships the func serializer', () => {
    const tmp = makeTempDir('gbf-shim-scripting-')
    const src = makeSyntheticExtDir(tmp, 'Generic')

    stageMv3Extension({
      sourceDir: src,
      stagedDir: path.join(tmp, 'staged-generic'),
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
      allowMv2: true,
      interceptScriptingApi: false,
    })
    const genericShim = fs.readFileSync(
      path.join(tmp, 'staged-generic', 'electron_shim.js'),
      'utf8',
    )
    expect(genericShim).toContain('INTERCEPT_SCRIPTING_API = false')
    // The serializer is unconditional so a later flag flip never needs a re-written shim body.
    expect(genericShim).toContain('normalizeScriptingInjection')

    stageMv3Extension({
      sourceDir: src,
      stagedDir: path.join(tmp, 'staged-tarou'),
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
      interceptScriptingApi: true,
    })
    const tarouShim = fs.readFileSync(
      path.join(tmp, 'staged-tarou', 'electron_shim.js'),
      'utf8',
    )
    expect(tarouShim).toContain('INTERCEPT_SCRIPTING_API = true')
  })

  it('groups context menu items per extension in GameViewController and forwards extensionId on click', () => {
    const tmp = makeTempDir('gbf-gvc-menu-')
    const onContextMenuAction = vi.fn()
    const mockMainWin = { isDestroyed: () => false } as unknown as BaseWindow
    const controller = new GameViewController({
      partition: 'persist:test',
      preloadDir: tmp,
      initialUrl: 'https://game.granbluefantasy.jp/',
      callbacks: {
        getMainWindow: () => mockMainWin,
        getDefaultEntryUrl: () => 'https://game.granbluefantasy.jp/',
        isClosingOrDisposed: () => false,
        getTheme: () => 'light',
        getLanguage: () => 'zh',
        getAlwaysOnTop: () => false,
        getKeepRunningInBackground: () => true,
        getTarouAudioMuted: () => false,
        getTarouSidePanelWebContents: () => null,
        setTarouSidePanelMuted: vi.fn(),
        trackPopupWindow: vi.fn(),
        onGameMetricsChanged: vi.fn(),
        onStateChanged: vi.fn(),
        onSyncVisibility: vi.fn(),
        onUpdateViewBounds: vi.fn(),
        onContextMenuAction,
      },
    })

    controller.setTarouContextMenuItems([{ id: 'tarou-1', title: 'Tarou Action', contexts: ['all'] }], '太郎')
    controller.setExtensionContextMenuItems(
      'ext-custom-1',
      [{ id: 'custom-1', title: 'Custom Action', contexts: ['all'] }],
      'MyExt',
    )

    // Simulate context-menu handler on a mock WebContents
    const fakeWc = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      reload: vi.fn(),
      reloadIgnoringCache: vi.fn(),
      openDevTools: vi.fn(),
      navigationHistory: {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: vi.fn(),
        goForward: vi.fn(),
      },
      copy: vi.fn(),
      paste: vi.fn(),
      cut: vi.fn(),
      selectAll: vi.fn(),
    }) as unknown as WebContents

    ;(controller as unknown as { attachContextMenu(wc: WebContents): void }).attachContextMenu(fakeWc)
    ;(fakeWc as unknown as EventEmitter).emit('context-menu', {}, {
      x: 10,
      y: 20,
      pageURL: 'https://game.granbluefantasy.jp/',
      linkURL: '',
      srcURL: '',
      mediaType: 'none',
      isEditable: false,
      selectionText: '',
      editFlags: { canCopy: false, canPaste: false, canCut: false, canSelectAll: false },
    })

    expect(mockMenuBuildFromTemplate).toHaveBeenCalledTimes(1)
    const template = mockMenuBuildFromTemplate.mock.calls[0][0] as Array<{
      label?: string
      submenu?: Array<{ label?: string; click?: () => void }>
    }>
    const tarouMenu = template.find((item) => item.label === '太郎')
    const customMenu = template.find((item) => item.label === 'MyExt')
    expect(tarouMenu?.submenu?.[0].label).toBe('Tarou Action')
    expect(customMenu?.submenu?.[0].label).toBe('Custom Action')

    tarouMenu?.submenu?.[0].click?.()
    expect(onContextMenuAction).toHaveBeenLastCalledWith(
      'tarou-1',
      expect.objectContaining({ pageUrl: 'https://game.granbluefantasy.jp/' }),
      undefined,
    )

    customMenu?.submenu?.[0].click?.()
    expect(onContextMenuAction).toHaveBeenLastCalledWith(
      'custom-1',
      expect.objectContaining({ pageUrl: 'https://game.granbluefantasy.jp/' }),
      'ext-custom-1',
    )
  })

  it('builds top toolbar custom extensions menu with open/toggle/reload/manage actions', () => {
    const runtime = {
      customExtensionHost: {
        getStatus: () => ({
          masterEnabled: true,
          extensions: [
            {
              id: '0123456789abcdef',
              extensionId: 'ext-1',
              sourceDir: 'D:\\ext\\1',
              enabled: true,
              loaded: true,
              manifest: {
                manifestVersion: 3 as const,
                name: 'Toolbar Ext',
                version: '1.0.0',
                description: '',
                permissions: ['storage'],
                hostPermissions: [],
                unsupportedPermissions: [],
                capabilityGaps: [],
                hasServiceWorker: true,
                hasContentScripts: false,
                actionPopupPath: 'popup.html',
                sidePanelPath: 'sidepanel.html',
                optionsPath: 'options.html',
                devtoolsPage: null,
              },
              warnings: [],
              iconDataUrl: null,
              badgeText: '3',
              error: null,
              addedAt: 1,
              updatedAt: 1,
            },
          ],
          error: null,
        }),
        openView: vi.fn(),
        triggerAction: vi.fn(),
        reloadExtension: vi.fn(async () => ({ ok: true })),
        setExtensionEnabled: vi.fn(async () => ({ ok: true })),
        reloadAll: vi.fn(async () => ({ ok: true })),
      },
    } as unknown as Parameters<typeof buildToolbarCustomExtensionsMenuTemplate>[1]

    const template = buildToolbarCustomExtensionsMenuTemplate(
      {
        t: (key, vars) => translate('zh', key, vars),
      },
      runtime,
    )

    const labels = template.map((item) => item.label).filter(Boolean)
    expect(labels.some((l) => l!.includes('Toolbar Ext'))).toBe(true)
    expect(labels).toContain('全部重载已启用扩展')
    expect(labels).toContain('打开自定义扩展设置...')
  })

  it('attaches resized icons for custom extensions with valid iconDataUrl and omits undecodable ones', () => {
    const baseExt = {
      extensionId: 'ext-a',
      sourceDir: '/ext/a',
      enabled: true,
      loaded: true,
      manifest: {
        manifestVersion: 3 as const,
        name: 'Ext With PNG',
        version: '1.0.0',
        description: '',
        permissions: ['storage'],
        hostPermissions: [],
        unsupportedPermissions: [],
        capabilityGaps: [],
        hasServiceWorker: true,
        hasContentScripts: false,
        actionPopupPath: 'popup.html',
        sidePanelPath: null,
        optionsPath: null,
        devtoolsPage: null,
      },
      warnings: [],
      badgeText: '',
      error: null,
      addedAt: 1,
      updatedAt: 1,
    }
    const runtime = {
      windowManager: {
        getGameTabInfo: () => ({ id: 1 }),
        openExperimentalSection: vi.fn(),
        setActiveTab: vi.fn(),
        reload: vi.fn(),
      },
      customExtensionHost: {
        getStatus: () => ({
          masterEnabled: true,
          extensions: [
            { ...baseExt, id: '1', iconDataUrl: 'data:image/png;base64,iVBORw0KGgo=' },
            {
              ...baseExt,
              id: '2',
              manifest: { ...baseExt.manifest, name: 'Ext With SVG' },
              iconDataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
            },
            {
              ...baseExt,
              id: '3',
              manifest: { ...baseExt.manifest, name: 'Ext Without Icon' },
              iconDataUrl: null,
            },
          ],
          error: null,
        }),
        openView: vi.fn(),
        triggerAction: vi.fn(),
        reloadExtension: vi.fn(async () => ({ ok: true })),
        setExtensionEnabled: vi.fn(async () => ({ ok: true })),
        reloadAll: vi.fn(async () => ({ ok: true })),
      },
    } as unknown as Parameters<typeof buildToolbarCustomExtensionsMenuTemplate>[1]

    const template = buildToolbarCustomExtensionsMenuTemplate(
      { t: (key, vars) => translate('zh', key, vars) },
      runtime,
    )

    const pngItem = template.find((item) => item.label === 'Ext With PNG')
    const svgItem = template.find((item) => item.label === 'Ext With SVG')
    const nullItem = template.find((item) => item.label === 'Ext Without Icon')
    expect(pngItem?.icon).toBeDefined()
    expect(svgItem?.icon).toBeUndefined()
    expect(nullItem?.icon).toBeUndefined()
  })
})
