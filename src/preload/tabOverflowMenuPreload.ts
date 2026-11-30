import { contextBridge, ipcRenderer } from 'electron'

const CHANNEL_SELECT = 'tabOverflow:select'
const CHANNEL_CLOSE = 'tabOverflow:close'

const api = {
  select: (id: string) => ipcRenderer.send(CHANNEL_SELECT, id),
  close: () => ipcRenderer.send(CHANNEL_CLOSE),
}

contextBridge.exposeInMainWorld('tabOverflowMenu', api)
