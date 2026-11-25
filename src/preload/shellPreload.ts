import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  AspectMode,
  CapturedPacketEvent,
  EngineControlRequest,
  EngineControlResponse,
  EngineInfo,
  LayoutState,
  LogEntry,
  RecorderStatus,
} from '@shared/types'

export interface GbfShellApi {
  getEngineInfo(): Promise<EngineInfo>
  controlRequest<T = unknown>(req: EngineControlRequest): Promise<EngineControlResponse<T>>
  selectCacheDir(): Promise<{ canceled: boolean; path: string | null }>
  onSseStatus(cb: (payload: Record<string, unknown>) => void): () => void
  onSseLog(cb: (entry: LogEntry) => void): () => void

  getLayoutState(): Promise<LayoutState>
  setRightWidth(width: number): Promise<LayoutState>
  setDragging(dragging: boolean): void
  setAspectMode(mode: AspectMode): Promise<LayoutState>
  onGameStateChanged(cb: (state: LayoutState) => void): () => void

  navigate(url: string): void
  goBack(): void
  reload(): void
  toggleMute(): Promise<LayoutState>
  toggleDevTools(): Promise<LayoutState>

  getRecorderStatus(): Promise<RecorderStatus>
  startRecording(): Promise<RecorderStatus>
  stopRecording(): Promise<RecorderStatus>
  clearRecorder(): Promise<RecorderStatus>
  openRecorderDir(): Promise<string>
  onRecorderEvent(cb: (event: CapturedPacketEvent) => void): () => void
}

function subscribe<T>(channel: string, cb: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T) => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: GbfShellApi = {
  getEngineInfo: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_GET_INFO),
  controlRequest: (req) => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_CONTROL_REQUEST, req),
  selectCacheDir: () => ipcRenderer.invoke(IPC_CHANNELS.ENGINE_SELECT_CACHE_DIR),
  onSseStatus: (cb) => subscribe(IPC_CHANNELS.ENGINE_SSE_STATUS, cb),
  onSseLog: (cb) => subscribe(IPC_CHANNELS.ENGINE_SSE_LOG, cb),

  getLayoutState: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_GET_STATE),
  setRightWidth: (width) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_RIGHT_WIDTH, width),
  setDragging: (dragging) => ipcRenderer.send(IPC_CHANNELS.LAYOUT_SET_DRAGGING, dragging),
  setAspectMode: (mode) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_ASPECT_MODE, mode),
  onGameStateChanged: (cb) => subscribe(IPC_CHANNELS.GAME_STATE_CHANGED, cb),

  navigate: (url) => ipcRenderer.send(IPC_CHANNELS.NAV_GO, url),
  goBack: () => ipcRenderer.send(IPC_CHANNELS.NAV_BACK),
  reload: () => ipcRenderer.send(IPC_CHANNELS.NAV_RELOAD),
  toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_MUTE),
  toggleDevTools: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS),

  getRecorderStatus: () => ipcRenderer.invoke(IPC_CHANNELS.RECORDER_GET_STATUS),
  startRecording: () => ipcRenderer.invoke(IPC_CHANNELS.RECORDER_START),
  stopRecording: () => ipcRenderer.invoke(IPC_CHANNELS.RECORDER_STOP),
  clearRecorder: () => ipcRenderer.invoke(IPC_CHANNELS.RECORDER_CLEAR),
  openRecorderDir: () => ipcRenderer.invoke(IPC_CHANNELS.RECORDER_OPEN_DIR),
  onRecorderEvent: (cb) => subscribe(IPC_CHANNELS.RECORDER_EVENT, cb),
}

contextBridge.exposeInMainWorld('gbfShell', api)
