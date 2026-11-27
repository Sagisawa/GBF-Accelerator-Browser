import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type {
  ActiveRightTab,
  AspectMode,
  EngineControlRequest,
  EngineControlResponse,
  EngineInfo,
  LayoutState,
  LogEntry,
  TarouHostStatus,
  TarouViewTarget,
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
  setActiveTab(tab: ActiveRightTab): Promise<LayoutState>
  toggleRightCollapse(): Promise<LayoutState>
  onGameStateChanged(cb: (state: LayoutState) => void): () => void

  navigate(url: string): void
  goBack(): void
  reload(): void
  toggleMute(): Promise<LayoutState>
  toggleDevTools(): Promise<LayoutState>

  getTarouStatus(): Promise<TarouHostStatus>
  selectTarouDir(): Promise<{ canceled: boolean; status: TarouHostStatus }>
  setTarouEnabled(enabled: boolean): Promise<TarouHostStatus>
  reloadTarou(): Promise<TarouHostStatus>
  openTarouView(target: TarouViewTarget): Promise<void>
  onTarouStatusChanged(cb: (status: TarouHostStatus) => void): () => void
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
  setActiveTab: (tab) => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_SET_ACTIVE_TAB, tab),
  toggleRightCollapse: () => ipcRenderer.invoke(IPC_CHANNELS.LAYOUT_TOGGLE_RIGHT_COLLAPSE),
  onGameStateChanged: (cb) => subscribe(IPC_CHANNELS.GAME_STATE_CHANGED, cb),

  navigate: (url) => ipcRenderer.send(IPC_CHANNELS.NAV_GO, url),
  goBack: () => ipcRenderer.send(IPC_CHANNELS.NAV_BACK),
  reload: () => ipcRenderer.send(IPC_CHANNELS.NAV_RELOAD),
  toggleMute: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_MUTE),
  toggleDevTools: () => ipcRenderer.invoke(IPC_CHANNELS.NAV_TOGGLE_DEVTOOLS),

  getTarouStatus: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_GET_STATUS),
  selectTarouDir: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_SELECT_DIR),
  setTarouEnabled: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.TAROU_SET_ENABLED, enabled),
  reloadTarou: () => ipcRenderer.invoke(IPC_CHANNELS.TAROU_RELOAD),
  openTarouView: (target) => ipcRenderer.invoke(IPC_CHANNELS.TAROU_OPEN_VIEW, target),
  onTarouStatusChanged: (cb) => subscribe(IPC_CHANNELS.TAROU_STATUS_CHANGED, cb),
}

contextBridge.exposeInMainWorld('gbfShell', api)
