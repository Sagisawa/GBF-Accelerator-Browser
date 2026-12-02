import { contextBridge, ipcRenderer } from 'electron'
import type {
  FloatingBallNativeDragEvent,
  FloatingBallNavigateResult,
  FloatingBallOverlaySnapshot,
  FloatingBallPosition,
  FloatingBallSaveResult,
} from '@shared/floatingBall'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_SNAPSHOT = 'floatingBall:getOverlaySnapshot'
const CHANNEL_SNAPSHOT = 'floatingBall:overlaySnapshot'
const CHANNEL_SAVE_CURRENT_URL = 'floatingBall:saveCurrentUrl'
const CHANNEL_NAVIGATE_SAVED = 'floatingBall:navigateSaved'
const CHANNEL_COMMIT_POSITION = 'floatingBall:commitPosition'
const CHANNEL_SET_INTERACTIVE = 'floatingBall:overlaySetInteractive'
const CHANNEL_SET_INTERACTION_ACTIVE = 'floatingBall:overlaySetInteractionActive'
const CHANNEL_NATIVE_DRAG = 'floatingBall:overlayNativeDrag'
const CHANNEL_CONTEXT_MENU = 'floatingBall:overlayContextMenu'

export interface FloatingBallOverlayApi {
  platform: NodeJS.Platform
  getSnapshot(): Promise<FloatingBallOverlaySnapshot | null>
  onSnapshot(cb: (snapshot: FloatingBallOverlaySnapshot) => void): () => void
  onNativeDrag(cb: (event: FloatingBallNativeDragEvent) => void): () => void
  saveCurrentUrl(ballId: string): Promise<FloatingBallSaveResult>
  navigateSaved(ballId: string): Promise<FloatingBallNavigateResult>
  commitPosition(ballId: string, position: FloatingBallPosition): void
  setInteractive(interactive: boolean): void
  setInteractionActive(active: boolean): void
  openContextMenu(ballId: string): void
}

const api: FloatingBallOverlayApi = {
  platform: process.platform,
  getSnapshot: () => ipcRenderer.invoke(CHANNEL_GET_SNAPSHOT),
  onSnapshot: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      snapshot: FloatingBallOverlaySnapshot,
    ) => cb(snapshot)
    ipcRenderer.on(CHANNEL_SNAPSHOT, listener)
    return () => ipcRenderer.removeListener(CHANNEL_SNAPSHOT, listener)
  },
  onNativeDrag: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      dragEvent: FloatingBallNativeDragEvent,
    ) => cb(dragEvent)
    ipcRenderer.on(CHANNEL_NATIVE_DRAG, listener)
    return () => ipcRenderer.removeListener(CHANNEL_NATIVE_DRAG, listener)
  },
  saveCurrentUrl: (ballId) => ipcRenderer.invoke(CHANNEL_SAVE_CURRENT_URL, ballId),
  navigateSaved: (ballId) => ipcRenderer.invoke(CHANNEL_NAVIGATE_SAVED, ballId),
  commitPosition: (ballId, position) =>
    ipcRenderer.send(CHANNEL_COMMIT_POSITION, ballId, position),
  setInteractive: (interactive) => ipcRenderer.send(CHANNEL_SET_INTERACTIVE, interactive),
  setInteractionActive: (active) => ipcRenderer.send(CHANNEL_SET_INTERACTION_ACTIVE, active),
  openContextMenu: (ballId) => ipcRenderer.send(CHANNEL_CONTEXT_MENU, ballId),
}

contextBridge.exposeInMainWorld('floatingBallOverlay', api)
