import { contextBridge, ipcRenderer } from 'electron'
import type { BookmarkOverlayState } from '@shared/bookmarks'
import type {
  FloatingBallNativeDragEvent,
  FloatingBallNavigateResult,
  FloatingBallOverlaySnapshot,
  FloatingBallPosition,
  FloatingBallSaveResult,
} from '@shared/floatingBall'
import type { GestureOverlayFrame } from '@shared/gestures'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const BOOKMARK_GET_STATE = 'bookmark:getState'
const BOOKMARK_STATE_CHANGED = 'bookmark:stateChanged'
const BOOKMARK_ACTIVATE_INDEX = 'bookmark:activateIndex'
const BOOKMARK_OPEN_IN_COMPANION = 'bookmark:openInCompanion'
const BOOKMARK_SET_HOVERED_INDEX = 'bookmark:setHoveredIndex'
const BOOKMARK_SET_INTERACTIVE = 'bookmark:overlaySetInteractive'
const BOOKMARK_OVERLAY_CURSOR = 'bookmark:overlayCursor'
const BOOKMARK_CONTEXT_MENU = 'bookmark:overlayContextMenu'
const BOOKMARK_HOVER_BIND_MOUSE = 'bookmark:hoverBindMouse'

const BALL_GET_SNAPSHOT = 'floatingBall:getOverlaySnapshot'
const BALL_SNAPSHOT = 'floatingBall:overlaySnapshot'
const BALL_SAVE_CURRENT_URL = 'floatingBall:saveCurrentUrl'
const BALL_NAVIGATE_SAVED = 'floatingBall:navigateSaved'
const BALL_COMMIT_POSITION = 'floatingBall:commitPosition'
const BALL_SET_INTERACTIVE = 'floatingBall:overlaySetInteractive'
const BALL_SET_INTERACTION_ACTIVE = 'floatingBall:overlaySetInteractionActive'
const BALL_NATIVE_DRAG = 'floatingBall:overlayNativeDrag'
const BALL_CONTEXT_MENU = 'floatingBall:overlayContextMenu'

const GESTURE_OVERLAY_FRAME = 'gesture:overlayFrame'

export type GameSurfaceBookmarkCursorEvent =
  | { type: 'move'; x: number; y: number }
  | { type: 'leave' }

export interface GameSurfaceOverlayApi {
  platform: NodeJS.Platform
  bookmark: {
    getState(): Promise<BookmarkOverlayState>
    onStateChanged(cb: (state: BookmarkOverlayState) => void): () => void
    onCursor(cb: (event: GameSurfaceBookmarkCursorEvent) => void): () => void
    activateIndex(index: number): void
    openInCompanion(index: number): void
    setHoveredIndex(index: number | null): void
    setInteractive(interactive: boolean): void
    openContextMenu(index: number | null): void
    bindHoveredMouse(index: number | null, keymap: string): void
  }
  floatingBall: {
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
  gesture: {
    onFrame(cb: (frame: GestureOverlayFrame) => void): () => void
  }
}

const api: GameSurfaceOverlayApi = {
  platform: process.platform,
  bookmark: {
    getState: () => ipcRenderer.invoke(BOOKMARK_GET_STATE),
    onStateChanged: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, state: BookmarkOverlayState) => cb(state)
      ipcRenderer.on(BOOKMARK_STATE_CHANGED, listener)
      return () => ipcRenderer.removeListener(BOOKMARK_STATE_CHANGED, listener)
    },
    onCursor: (cb) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        event: GameSurfaceBookmarkCursorEvent,
      ) => cb(event)
      ipcRenderer.on(BOOKMARK_OVERLAY_CURSOR, listener)
      return () => ipcRenderer.removeListener(BOOKMARK_OVERLAY_CURSOR, listener)
    },
    activateIndex: (index) => ipcRenderer.send(BOOKMARK_ACTIVATE_INDEX, index),
    openInCompanion: (index) => ipcRenderer.send(BOOKMARK_OPEN_IN_COMPANION, index),
    setHoveredIndex: (index) => ipcRenderer.send(BOOKMARK_SET_HOVERED_INDEX, index),
    setInteractive: (interactive) => ipcRenderer.send(BOOKMARK_SET_INTERACTIVE, interactive),
    openContextMenu: (index) => ipcRenderer.send(BOOKMARK_CONTEXT_MENU, index),
    bindHoveredMouse: (index, keymap) =>
      ipcRenderer.send(BOOKMARK_HOVER_BIND_MOUSE, { index, keymap }),
  },
  floatingBall: {
    getSnapshot: () => ipcRenderer.invoke(BALL_GET_SNAPSHOT),
    onSnapshot: (cb) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        snapshot: FloatingBallOverlaySnapshot,
      ) => cb(snapshot)
      ipcRenderer.on(BALL_SNAPSHOT, listener)
      return () => ipcRenderer.removeListener(BALL_SNAPSHOT, listener)
    },
    onNativeDrag: (cb) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        dragEvent: FloatingBallNativeDragEvent,
      ) => cb(dragEvent)
      ipcRenderer.on(BALL_NATIVE_DRAG, listener)
      return () => ipcRenderer.removeListener(BALL_NATIVE_DRAG, listener)
    },
    saveCurrentUrl: (ballId) => ipcRenderer.invoke(BALL_SAVE_CURRENT_URL, ballId),
    navigateSaved: (ballId) => ipcRenderer.invoke(BALL_NAVIGATE_SAVED, ballId),
    commitPosition: (ballId, position) =>
      ipcRenderer.send(BALL_COMMIT_POSITION, ballId, position),
    setInteractive: (interactive) => ipcRenderer.send(BALL_SET_INTERACTIVE, interactive),
    setInteractionActive: (active) => ipcRenderer.send(BALL_SET_INTERACTION_ACTIVE, active),
    openContextMenu: (ballId) => ipcRenderer.send(BALL_CONTEXT_MENU, ballId),
  },
  gesture: {
    onFrame: (cb) => {
      const listener = (_event: Electron.IpcRendererEvent, frame: GestureOverlayFrame) => cb(frame)
      ipcRenderer.on(GESTURE_OVERLAY_FRAME, listener)
      return () => ipcRenderer.removeListener(GESTURE_OVERLAY_FRAME, listener)
    },
  },
}

contextBridge.exposeInMainWorld('gameSurfaceOverlay', api)
