import { contextBridge, ipcRenderer } from 'electron'
import type { TopToastOverlayState } from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const TOP_TOAST_STATE_CHANNEL = 'topToast:state'
const TOP_TOAST_SET_INTERACTIVE_CHANNEL = 'topToast:setInteractive'
const TOP_TOAST_SET_HOVER_CHANNEL = 'topToast:setHover'
const TOP_TOAST_ACTION_CHANNEL = 'topToast:action'

export interface TopToastOverlayApi {
  onState(cb: (state: TopToastOverlayState) => void): () => void
  setInteractive(interactive: boolean): void
  setHover(hovered: boolean): void
  triggerAction(actionId: string): void
}

const api: TopToastOverlayApi = {
  onState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: TopToastOverlayState) => cb(state)
    ipcRenderer.on(TOP_TOAST_STATE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(TOP_TOAST_STATE_CHANNEL, listener)
  },
  setInteractive: (interactive) => ipcRenderer.send(TOP_TOAST_SET_INTERACTIVE_CHANNEL, interactive),
  setHover: (hovered) => ipcRenderer.send(TOP_TOAST_SET_HOVER_CHANNEL, hovered),
  triggerAction: (actionId) => ipcRenderer.send(TOP_TOAST_ACTION_CHANNEL, actionId),
}

contextBridge.exposeInMainWorld('topToastOverlay', api)
