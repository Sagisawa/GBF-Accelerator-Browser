import { contextBridge, ipcRenderer } from 'electron'
import type { BookmarkOverlayState } from '@shared/bookmarks'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_STATE = 'bookmark:getState'
const CHANNEL_STATE_CHANGED = 'bookmark:stateChanged'
const CHANNEL_ACTIVATE_INDEX = 'bookmark:activateIndex'
const CHANNEL_OPEN_IN_COMPANION = 'bookmark:openInCompanion'
const CHANNEL_SET_HOVERED_INDEX = 'bookmark:setHoveredIndex'
const CHANNEL_SET_INTERACTIVE = 'bookmark:overlaySetInteractive'
const CHANNEL_OVERLAY_CURSOR = 'bookmark:overlayCursor'
const CHANNEL_CONTEXT_MENU = 'bookmark:overlayContextMenu'
const CHANNEL_HOVER_BIND_MOUSE = 'bookmark:hoverBindMouse'

export type BookmarkOverlayCursorEvent =
  | { type: 'move'; x: number; y: number }
  | { type: 'leave' }

export interface BookmarkOverlayApi {
  getState(): Promise<BookmarkOverlayState>
  onStateChanged(cb: (state: BookmarkOverlayState) => void): () => void
  onCursor(cb: (event: BookmarkOverlayCursorEvent) => void): () => void
  activateIndex(index: number): void
  openInCompanion(index: number): void
  setHoveredIndex(index: number | null): void
  setInteractive(interactive: boolean): void
  openContextMenu(index: number | null): void
  bindHoveredMouse(index: number | null, keymap: string): void
}

const api: BookmarkOverlayApi = {
  getState: () => ipcRenderer.invoke(CHANNEL_GET_STATE),
  onStateChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: BookmarkOverlayState) => cb(state)
    ipcRenderer.on(CHANNEL_STATE_CHANGED, listener)
    return () => ipcRenderer.removeListener(CHANNEL_STATE_CHANGED, listener)
  },
  onCursor: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, event: BookmarkOverlayCursorEvent) =>
      cb(event)
    ipcRenderer.on(CHANNEL_OVERLAY_CURSOR, listener)
    return () => ipcRenderer.removeListener(CHANNEL_OVERLAY_CURSOR, listener)
  },
  activateIndex: (index) => ipcRenderer.send(CHANNEL_ACTIVATE_INDEX, index),
  openInCompanion: (index) => ipcRenderer.send(CHANNEL_OPEN_IN_COMPANION, index),
  setHoveredIndex: (index) => ipcRenderer.send(CHANNEL_SET_HOVERED_INDEX, index),
  setInteractive: (interactive) => ipcRenderer.send(CHANNEL_SET_INTERACTIVE, interactive),
  openContextMenu: (index) => ipcRenderer.send(CHANNEL_CONTEXT_MENU, index),
  bindHoveredMouse: (index, keymap) =>
    ipcRenderer.send(CHANNEL_HOVER_BIND_MOUSE, { index, keymap }),
}

contextBridge.exposeInMainWorld('bookmarkOverlay', api)
