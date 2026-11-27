import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { EngineManager } from './engineManager'
import { ExtensionHostBridge } from './extensionHostBridge'
import { GameSessionController } from './gameSession'
import { buildCleanChromeUserAgent } from './gbfDomains'
import { BookmarkManager } from './bookmarkManager'
import { BookmarkOverlay } from './bookmarkOverlay'
import { GestureManager } from './gestureManager'
import { GestureOverlay } from './gestureOverlay'
import { IpcBridge } from './ipc'
import { TarouExtensionHost } from './tarouExtensionHost'
import { WindowManager } from './windowManager'

if (process.platform === 'win32') {
  app.setAppUserModelId('com.gbf.dedicated-browser')
}

app.commandLine.appendSwitch('silent-debugger-extension-api')
app.commandLine.appendSwitch(
  'disable-features',
  'FedCm,FedCmWithStorageAccessAPI,ThirdPartyStoragePartitioning,TrackingProtection3pcd,BlockThirdPartyCookies,CookieDeprecationFacilitatedTesting',
)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let engineManager: EngineManager | null = null
let ipcBridge: IpcBridge | null = null
let extensionBridge: ExtensionHostBridge | null = null
let gestureOverlay: GestureOverlay | null = null
let bookmarkOverlay: BookmarkOverlay | null = null
let bookmarkManager: BookmarkManager | null = null
let isQuitting = false

async function bootstrap(): Promise<void> {
  const cleanFallbackUa = buildCleanChromeUserAgent(app.userAgentFallback)
  if (cleanFallbackUa) {
    app.userAgentFallback = cleanFallbackUa
  }

  const userDataDir = app.getPath('userData')
  const appRootDir = app.getAppPath()

  engineManager = new EngineManager({
    userDataDir,
    resourcesPath: process.resourcesPath,
    appRootDir,
  })
  const sessionCtrl = new GameSessionController()
  const windowManager = new WindowManager({
    userDataDir,
    preloadDir: path.join(__dirname, '../preload'),
    rendererDir: path.join(__dirname, '../renderer'),
  })

  try {
    const engineInfo = await engineManager.start()
    if (engineInfo.mode !== 'unavailable') {
      const sha256 = await sessionCtrl.configure(engineInfo.proxyPort, engineInfo.controlPort)
      engineManager.setCaFingerprint(sha256)
    }
  } catch (err) {
    // Allow shell UI to launch so user can inspect engine diagnostics
    console.error('[EngineBootstrap] Failed:', err)
  }

  let tarouHost: TarouExtensionHost | null = null

  extensionBridge = new ExtensionHostBridge({
    getMainWindow: () => windowManager.getMainWindow(),
    getGameSession: () => sessionCtrl.getSession(),
    getGameWebContents: () => windowManager.getAliveGameWebContents(),
    getGameTabInfo: () => windowManager.getGameTabInfo(),
    navigateGame: (url) => windowManager.navigate(url),
    getSidePanelInfo: () => windowManager.getSidePanelInfo(),
    openSidePanel: () => windowManager.openSidePanel(),
    onWindowPanelOpening: () => windowManager.closeSidePanelForWindowPanel(),
    playAudioInExtension: (audioUrl) => windowManager.playAudioInSidePanel(audioUrl),
    onBadgeChanged: (badgeText) => tarouHost?.setBadgeText(badgeText),
    onContextMenuItemsChanged: (items) => {
      windowManager.setTarouContextMenuItems(items)
      tarouHost?.saveContextMenuItems(items)
    },
    onNotification: (payload) => {
      const mainWin = windowManager.getMainWindow()
      if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send(IPC_CHANNELS.TAROU_NOTIFICATION, payload)
      }
    },
  })
  await extensionBridge.start()

  windowManager.setOnBeforeSidePanelExpand(() => {
    extensionBridge?.closeWindowPanelPopups()
  })

  tarouHost = new TarouExtensionHost({
    userDataDir,
    appRootDir,
    bridge: extensionBridge,
  })

  tarouHost.setOnStatusChange((status) => {
    const mainWin = windowManager.getMainWindow()
    if (mainWin && !mainWin.isDestroyed()) {
      mainWin.webContents.send(IPC_CHANNELS.TAROU_STATUS_CHANGED, status)
    }
  })

  windowManager.setOnContextMenuAction((menuItemId, extra) => {
    extensionBridge?.dispatchContextMenuClick(menuItemId, extra)
  })

  const preloadDir = path.join(__dirname, '../preload')
  const rendererDir = path.join(__dirname, '../renderer')
  gestureOverlay = new GestureOverlay({ preloadDir, rendererDir })
  bookmarkOverlay = new BookmarkOverlay({
    preloadDir,
    rendererDir,
    onInteractiveReset: () => bookmarkManager?.setHoveredIndex(null),
  })

  bookmarkManager = new BookmarkManager({
    userDataDir,
    overlay: bookmarkOverlay,
    handlers: {
      getMainWindow: () => windowManager.getMainWindow(),
      getOverlayBounds: () => windowManager.getGameClipScreenBounds(),
      shouldShowOverlay: () => windowManager.shouldShowGameOverlay(),
      getCurrentGameUrl: () => windowManager.getGameTabInfo().url,
      navigate: (url) => windowManager.navigate(url),
      goBack: () => windowManager.goBack(),
      goForward: () => windowManager.goForward(),
      reload: () => windowManager.reload(),
      openBookmarkManager: (editIndex) => windowManager.openBookmarkManager(editIndex),
      onStateChanged: (state) => {
        const mainWin = windowManager.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send(IPC_CHANNELS.BOOKMARK_STATE_CHANGED, state)
        }
      },
    },
  })

  const gestureManager = new GestureManager({
    userDataDir,
    overlay: gestureOverlay,
    handlers: {
      getOverlayBounds: () => windowManager.getGameClipScreenBounds(),
      goBack: () => windowManager.goBack(),
      goForward: () => windowManager.goForward(),
      reload: () => windowManager.reload(),
      navigate: (url) => windowManager.navigate(url),
      toggleMute: () => {
        windowManager.toggleMute()
      },
      toggleRightCollapse: () => {
        windowManager.toggleRightCollapse()
      },
      toggleMobageBar: () => {
        windowManager.toggleMobageBar()
      },
      toggleGbfSubmenu: () => {
        windowManager.toggleGbfSubmenu()
      },
      openTarouWindowPanel: () => {
        const status = tarouHost?.getStatus()
        if (!status?.loaded) return
        const gameTabId = windowManager.getGameTabInfo().id
        extensionBridge?.openExtensionPopup(`src/views/popup/main.html?WindowPanel${gameTabId}`)
      },
      onConfigChanged: (config) => {
        const mainWin = windowManager.getMainWindow()
        if (mainWin && !mainWin.isDestroyed()) {
          mainWin.webContents.send(IPC_CHANNELS.GESTURE_CONFIG_CHANGED, config)
        }
      },
    },
  })

  windowManager.setOnShouldSuppressContextMenu(() => gestureManager.shouldSuppressContextMenu())
  windowManager.setOnGestureCancel(() => gestureManager.cancelActiveGesture())
  windowManager.setIsGestureActive(() => gestureManager.isTracking())
  windowManager.setOnOverlayBoundsChanged(() => bookmarkManager?.syncOverlay())
  windowManager.setOnBeforeInputEvent((input, source) =>
    bookmarkManager ? bookmarkManager.handleBeforeInputEvent(input, source) : false,
  )
  windowManager.setOnGameInputFocusReset(() => bookmarkManager?.setGameInputFocused(false))

  ipcBridge = new IpcBridge({
    engineManager,
    sessionCtrl,
    windowManager,
    tarouHost,
    extensionBridge,
    gestureManager,
    bookmarkManager,
  })
  ipcBridge.registerHandlers()

  const { mainWindow, gameView } = windowManager.createWindows()
  gestureOverlay.init(mainWindow)
  bookmarkOverlay.init(mainWindow)
  bookmarkManager.syncOverlay()
  extensionBridge.attachToGameWebContents(gameView.webContents)

  windowManager.setOnGameWebContentsCreated((wc) => {
    extensionBridge?.attachToGameWebContents(wc)
  })

  const tarouStatus = await tarouHost.init(sessionCtrl.getSession(), gameView.webContents.id)
  if (tarouStatus.sidePanelUrl) {
    windowManager.mountTarouSidePanel(tarouStatus.sidePanelUrl, sessionCtrl.getSession())
  }

  ipcBridge.startSseBridge()

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })
}

async function shutdown(): Promise<void> {
  if (isQuitting) return
  isQuitting = true
  bookmarkManager?.dispose()
  bookmarkManager = null
  bookmarkOverlay?.dispose()
  bookmarkOverlay = null
  gestureOverlay?.dispose()
  gestureOverlay = null
  ipcBridge?.dispose()
  await extensionBridge?.stop()
  if (engineManager) {
    await engineManager.stop()
  }
}

void app.whenReady().then(async () => {
  await bootstrap()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void bootstrap()
    }
  })
})

app.on('before-quit', (event) => {
  if (!isQuitting) {
    event.preventDefault()
    void shutdown().finally(() => {
      app.exit(0)
    })
  }
})

app.on('window-all-closed', () => {
  app.quit()
})
