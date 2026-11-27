import { contextBridge, ipcRenderer } from 'electron'
import type { TarouNotificationOverlaySnapshot } from '@shared/tarouNotification'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_SNAPSHOT = 'tarouNotification:getSnapshot'
const CHANNEL_SNAPSHOT = 'tarouNotification:snapshot'
const CHANNEL_DISMISS = 'tarouNotification:dismiss'
const CHANNEL_CLICK = 'tarouNotification:click'
const CHANNEL_SET_HOVER = 'tarouNotification:setHover'
const CHANNEL_SET_INTERACTIVE = 'tarouNotification:setInteractive'

export interface TarouNotificationOverlayApi {
  getSnapshot(): Promise<TarouNotificationOverlaySnapshot | null>
  onSnapshot(cb: (snapshot: TarouNotificationOverlaySnapshot) => void): () => void
  dismiss(id: string): void
  click(id: string): void
  setHover(id: string | null): void
  setInteractive(interactive: boolean): void
}

const api: TarouNotificationOverlayApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNEL_GET_SNAPSHOT),
  onSnapshot: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      snapshot: TarouNotificationOverlaySnapshot,
    ) => cb(snapshot)
    ipcRenderer.on(CHANNEL_SNAPSHOT, listener)
    return () => ipcRenderer.removeListener(CHANNEL_SNAPSHOT, listener)
  },
  dismiss: (id) => ipcRenderer.send(CHANNEL_DISMISS, id),
  click: (id) => ipcRenderer.send(CHANNEL_CLICK, id),
  setHover: (id) => ipcRenderer.send(CHANNEL_SET_HOVER, id),
  setInteractive: (interactive) => ipcRenderer.send(CHANNEL_SET_INTERACTIVE, interactive),
}

contextBridge.exposeInMainWorld('tarouNotificationOverlay', api)
