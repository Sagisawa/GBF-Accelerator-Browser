import { contextBridge, ipcRenderer } from 'electron'
import type { ExtensionNotificationOverlaySnapshot } from '@shared/extensionNotification'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_SNAPSHOT = 'extensionNotification:getSnapshot'
const CHANNEL_SNAPSHOT = 'extensionNotification:snapshot'
const CHANNEL_DISMISS = 'extensionNotification:dismiss'
const CHANNEL_CLICK = 'extensionNotification:click'
const CHANNEL_SET_HOVER = 'extensionNotification:setHover'
const CHANNEL_SET_INTERACTIVE = 'extensionNotification:setInteractive'

export interface ExtensionNotificationOverlayApi {
  getSnapshot(): Promise<ExtensionNotificationOverlaySnapshot | null>
  onSnapshot(cb: (snapshot: ExtensionNotificationOverlaySnapshot) => void): () => void
  dismiss(id: string): void
  click(id: string): void
  setHover(id: string | null): void
  setInteractive(interactive: boolean): void
}

const api: ExtensionNotificationOverlayApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNEL_GET_SNAPSHOT),
  onSnapshot: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      snapshot: ExtensionNotificationOverlaySnapshot,
    ) => cb(snapshot)
    ipcRenderer.on(CHANNEL_SNAPSHOT, listener)
    return () => ipcRenderer.removeListener(CHANNEL_SNAPSHOT, listener)
  },
  dismiss: (id) => ipcRenderer.send(CHANNEL_DISMISS, id),
  click: (id) => ipcRenderer.send(CHANNEL_CLICK, id),
  setHover: (id) => ipcRenderer.send(CHANNEL_SET_HOVER, id),
  setInteractive: (interactive) => ipcRenderer.send(CHANNEL_SET_INTERACTIVE, interactive),
}

contextBridge.exposeInMainWorld('extensionNotificationOverlay', api)
