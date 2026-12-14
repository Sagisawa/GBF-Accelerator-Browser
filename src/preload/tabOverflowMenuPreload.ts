import { contextBridge, ipcRenderer } from 'electron'

const CHANNEL_RENDER = 'tabOverflow:render'
const CHANNEL_SELECT = 'tabOverflow:select'
const CHANNEL_CLOSE = 'tabOverflow:close'

export interface TabOverflowRenderPayload {
  items: Array<{ id: string; label: string }>
  theme: 'light' | 'dark'
  visible: boolean
}

const api = {
  onRender: (cb: (payload: TabOverflowRenderPayload) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: TabOverflowRenderPayload) => {
      cb(payload)
    }
    ipcRenderer.on(CHANNEL_RENDER, listener)
    return () => {
      ipcRenderer.removeListener(CHANNEL_RENDER, listener)
    }
  },
  select: (id: string) => ipcRenderer.send(CHANNEL_SELECT, id),
  close: () => ipcRenderer.send(CHANNEL_CLOSE),
}

contextBridge.exposeInMainWorld('tabOverflowMenu', api)
