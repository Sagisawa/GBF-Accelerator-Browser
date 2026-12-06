import { contextBridge, ipcRenderer } from 'electron'
import type { ImmersiveHandleDragSource, ImmersiveHandleOverlayState } from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const IMMERSIVE_HANDLE_STATE_CHANNEL = 'immersiveHandle:state'
const IMMERSIVE_HANDLE_CLICK_CHANNEL = 'immersiveHandle:click'
const IMMERSIVE_HANDLE_SET_INTERACTIVE_CHANNEL = 'immersiveHandle:setInteractive'
const IMMERSIVE_HANDLE_DRAG_START_CHANNEL = 'immersiveHandle:dragStart'
const IMMERSIVE_HANDLE_DRAG_MOVE_CHANNEL = 'immersiveHandle:dragMove'
const IMMERSIVE_HANDLE_DRAG_END_CHANNEL = 'immersiveHandle:dragEnd'
const IMMERSIVE_HANDLE_DRAG_ENDED_CHANNEL = 'immersiveHandle:dragEnded'

export interface ImmersiveHandleOverlayApi {
  platform: NodeJS.Platform
  onState(cb: (state: ImmersiveHandleOverlayState) => void): () => void
  requestReveal(): void
  setInteractive(interactive: boolean): void
  startDrag(source: ImmersiveHandleDragSource): void
  moveDrag(): void
  endDrag(canceled?: boolean): void
  onDragEnded(cb: () => void): () => void
}

const api: ImmersiveHandleOverlayApi = {
  platform: process.platform,
  onState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: ImmersiveHandleOverlayState) =>
      cb(state)
    ipcRenderer.on(IMMERSIVE_HANDLE_STATE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(IMMERSIVE_HANDLE_STATE_CHANNEL, listener)
  },
  requestReveal: () => {
    ipcRenderer.send(IMMERSIVE_HANDLE_CLICK_CHANNEL)
  },
  setInteractive: (interactive) => {
    ipcRenderer.send(IMMERSIVE_HANDLE_SET_INTERACTIVE_CHANNEL, Boolean(interactive))
  },
  startDrag: (source) => {
    ipcRenderer.send(IMMERSIVE_HANDLE_DRAG_START_CHANNEL, source)
  },
  moveDrag: () => {
    ipcRenderer.send(IMMERSIVE_HANDLE_DRAG_MOVE_CHANNEL)
  },
  endDrag: (canceled = false) => {
    ipcRenderer.send(IMMERSIVE_HANDLE_DRAG_END_CHANNEL, Boolean(canceled))
  },
  onDragEnded: (cb) => {
    const listener = () => cb()
    ipcRenderer.on(IMMERSIVE_HANDLE_DRAG_ENDED_CHANNEL, listener)
    return () => ipcRenderer.removeListener(IMMERSIVE_HANDLE_DRAG_ENDED_CHANNEL, listener)
  },
}

contextBridge.exposeInMainWorld('immersiveHandleOverlay', api)
