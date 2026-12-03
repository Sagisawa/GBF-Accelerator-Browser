import { contextBridge, ipcRenderer } from 'electron'
import type { TopToastOverlayState } from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const TOP_TOAST_STATE_CHANNEL = 'topToast:state'

export interface TopToastOverlayApi {
  onState(cb: (state: TopToastOverlayState) => void): () => void
}

const api: TopToastOverlayApi = {
  onState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: TopToastOverlayState) => cb(state)
    ipcRenderer.on(TOP_TOAST_STATE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(TOP_TOAST_STATE_CHANNEL, listener)
  },
}

contextBridge.exposeInMainWorld('topToastOverlay', api)
