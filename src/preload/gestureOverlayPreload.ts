import { contextBridge, ipcRenderer } from 'electron'
import type { GestureOverlayFrame } from '@shared/gestures'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const GESTURE_OVERLAY_FRAME_CHANNEL = 'gesture:overlayFrame'

export interface GestureOverlayApi {
  onFrame(cb: (frame: GestureOverlayFrame) => void): () => void
}

const api: GestureOverlayApi = {
  onFrame: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, frame: GestureOverlayFrame) => cb(frame)
    ipcRenderer.on(GESTURE_OVERLAY_FRAME_CHANNEL, listener)
    return () => ipcRenderer.removeListener(GESTURE_OVERLAY_FRAME_CHANNEL, listener)
  },
}

contextBridge.exposeInMainWorld('gestureOverlay', api)
