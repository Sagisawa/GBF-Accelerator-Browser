import { contextBridge, ipcRenderer } from 'electron'
import type { BookmarkState } from '@shared/bookmarks'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_STATE = 'bookmark:getState'
const CHANNEL_STATE_CHANGED = 'bookmark:stateChanged'
const CHANNEL_ACTIVATE_INDEX = 'bookmark:activateIndex'
const CHANNEL_SET_HOVERED_INDEX = 'bookmark:setHoveredIndex'
const CHANNEL_SET_INTERACTIVE = 'bookmark:overlaySetInteractive'
const CHANNEL_CONTEXT_MENU = 'bookmark:overlayContextMenu'

export interface BookmarkOverlayApi {
  getState(): Promise<BookmarkState>
  onStateChanged(cb: (state: BookmarkState) => void): () => void
  activateIndex(index: number): void
  setHoveredIndex(index: number | null): void
  setInteractive(interactive: boolean): void
  openContextMenu(index: number | null): void
}

const api: BookmarkOverlayApi = {
  getState: () => ipcRenderer.invoke(CHANNEL_GET_STATE),
  onStateChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BookmarkState) => cb(state)
    ipcRenderer.on(CHANNEL_STATE_CHANGED, listener)
    return () => ipcRenderer.removeListener(CHANNEL_STATE_CHANGED, listener)
  },
  activateIndex: (index) => ipcRenderer.send(CHANNEL_ACTIVATE_INDEX, index),
  setHoveredIndex: (index) => ipcRenderer.send(CHANNEL_SET_HOVERED_INDEX, index),
  setInteractive: (interactive) => ipcRenderer.send(CHANNEL_SET_INTERACTIVE, interactive),
  openContextMenu: (index) => ipcRenderer.send(CHANNEL_CONTEXT_MENU, index),
}

contextBridge.exposeInMainWorld('bookmarkOverlay', api)
