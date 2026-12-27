import { contextBridge, ipcRenderer } from 'electron'
import type {
  BookmarkOverflowMenuAction,
  BookmarkOverflowRenderPayload,
} from '@shared/bookmarkOverflowMenu'

const CHANNEL_RENDER = 'bookmarkOverflow:render'
const CHANNEL_ACTION = 'bookmarkOverflow:action'
const CHANNEL_RESIZE = 'bookmarkOverflow:resize'
const CHANNEL_READY = 'bookmarkOverflow:ready'
const CHANNEL_CLOSE = 'bookmarkOverflow:close'

const api = {
  onRender: (cb: (payload: BookmarkOverflowRenderPayload) => void): (() => void) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: BookmarkOverflowRenderPayload,
    ) => {
      cb(payload)
    }
    ipcRenderer.on(CHANNEL_RENDER, listener)
    return () => {
      ipcRenderer.removeListener(CHANNEL_RENDER, listener)
    }
  },
  sendAction: (action: BookmarkOverflowMenuAction) => ipcRenderer.send(CHANNEL_ACTION, action),
  resize: (height: number) => ipcRenderer.send(CHANNEL_RESIZE, height),
  ready: (seq?: number) => ipcRenderer.send(CHANNEL_READY, seq),
  close: () => ipcRenderer.send(CHANNEL_CLOSE),
}

contextBridge.exposeInMainWorld('bookmarkOverflowMenu', api)
