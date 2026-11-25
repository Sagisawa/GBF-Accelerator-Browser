import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import { CdpSniffer } from './cdpSniffer'
import { EngineManager } from './engineManager'
import { GameSessionController } from './gameSession'
import { buildCleanChromeUserAgent } from './gbfDomains'
import { IpcBridge } from './ipc'
import { PacketRecorder } from './packetRecorder'
import { WindowManager } from './windowManager'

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
let cdpSniffer: CdpSniffer | null = null
let isQuitting = false

async function bootstrap(): Promise<void> {
  const cleanFallbackUa = buildCleanChromeUserAgent(app.userAgentFallback)
  if (cleanFallbackUa) {
    app.userAgentFallback = cleanFallbackUa
  }

  const userDataDir = app.getPath('userData')
  const appRootDir = app.getAppPath()

  const captureRootDir = app.isPackaged
    ? path.join(userDataDir, 'captures')
    : path.join(appRootDir, 'tests', 'fixtures', 'live-captures')
  fs.mkdirSync(captureRootDir, { recursive: true })

  engineManager = new EngineManager({
    userDataDir,
    resourcesPath: process.resourcesPath,
    appRootDir,
  })
  const sessionCtrl = new GameSessionController()
  const recorder = new PacketRecorder(captureRootDir)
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

  ipcBridge = new IpcBridge({
    engineManager,
    sessionCtrl,
    windowManager,
    recorder,
  })
  ipcBridge.registerHandlers()

  const { mainWindow, gameView } = windowManager.createWindows()

  const attachSnifferToGameView = async (wc: Electron.WebContents) => {
    cdpSniffer?.dispose()
    cdpSniffer = new CdpSniffer({
      webContents: wc,
      onHttp: (raw) => {
        const evt = recorder.ingestHttp(raw)
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.RECORDER_EVENT, evt)
        }
      },
      onWs: (raw) => {
        const evt = recorder.ingestWs(raw)
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send(IPC_CHANNELS.RECORDER_EVENT, evt)
        }
      },
      onStateChange: (attached, error) => {
        recorder.setSnifferState(attached, error)
      },
    })
    await cdpSniffer.attach()
  }

  windowManager.setOnGameWebContentsCreated((wc) => {
    void attachSnifferToGameView(wc)
  })

  await attachSnifferToGameView(gameView.webContents)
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
  ipcBridge?.dispose()
  cdpSniffer?.dispose()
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
