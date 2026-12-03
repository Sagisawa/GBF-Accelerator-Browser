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
  Notification: class MockNotification extends MockEventEmitter {
    static isSupported() {
      return true
    }
    show = vi.fn()
    close = vi.fn()
  },
  WebContentsView: class MockWebContentsView {},
}))

import { ExtensionHostBridge } from '../../src/main/extensionHostBridge'
import { ExtensionRegistry } from '../../src/main/extensionRegistry'
import { stageMv3Extension } from '../../src/main/extensionStaging'
import { TarouExtensionHost } from '../../src/main/tarouExtensionHost'
import { buildToolbarCustomExtensionsMenuTemplate } from '../../src/main/ipc/extensionIpc'
import { GameViewController } from '../../src/main/window/gameViewController'
import { translate } from '../../src/shared/i18n'

const activeBridges: ExtensionHostBridge[] = []
const tempDirs: string[] = []

afterEach(async () => {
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
      'X-Bridge-Token': bridge.getToken(),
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
    })
    bridge.registerExtension({
      extensionId: 'ext-b',
      extBaseUrl: 'chrome-extension://ext-b',
      extensionName: 'Ext B',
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
      interceptScriptingExecuteScript: false,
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

    await postRpc(bridge, 'windows.remove', [createdWindows[0].id], customId)
    expect(createdWindows[0].close).toHaveBeenCalledTimes(1)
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
        `ws://127.0.0.1:${bridge.getPort()}/ws?token=${encodeURIComponent(bridge.getToken())}&role=sw&extensionId=${extensionId}`,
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

  it('keeps native chrome.scripting/tabs intact for generic extensions while enabling interception for Tarou', () => {
    const tmp = makeTempDir('gbf-shim-scripting-')
    const src = makeSyntheticExtDir(tmp, 'Generic')

    stageMv3Extension({
      sourceDir: src,
      stagedDir: path.join(tmp, 'staged-generic'),
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
      allowMv2: true,
      interceptScriptingExecuteScript: false,
    })
    const genericShim = fs.readFileSync(
      path.join(tmp, 'staged-generic', 'electron_shim.js'),
      'utf8',
    )
    expect(genericShim).toContain('INTERCEPT_SCRIPTING_EXECUTE_SCRIPT = false')

    stageMv3Extension({
      sourceDir: src,
      stagedDir: path.join(tmp, 'staged-tarou'),
      bridgePort: 12345,
      bridgeToken: 'tok',
      initialGameTabId: 1,
      interceptScriptingExecuteScript: true,
    })
    const tarouShim = fs.readFileSync(
      path.join(tmp, 'staged-tarou', 'electron_shim.js'),
      'utf8',
    )
    expect(tarouShim).toContain('INTERCEPT_SCRIPTING_EXECUTE_SCRIPT = true')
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
    expect(labels).toContain('打开开发者模式设置...')
  })
})
