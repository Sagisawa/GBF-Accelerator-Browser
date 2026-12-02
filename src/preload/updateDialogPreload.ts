import { contextBridge, ipcRenderer } from 'electron'
import type {
  UpdateDialogAction,
  UpdateDialogActionPayload,
  UpdateDialogApi,
  UpdateDialogSnapshot,
} from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_SNAPSHOT = 'updateDialog:getSnapshot'
const CHANNEL_SNAPSHOT = 'updateDialog:snapshot'
const CHANNEL_ACTION = 'updateDialog:action'

const api: UpdateDialogApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNEL_GET_SNAPSHOT) as Promise<UpdateDialogSnapshot | null>,
  onSnapshot: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: UpdateDialogSnapshot) =>
      cb(snapshot)
    ipcRenderer.on(CHANNEL_SNAPSHOT, listener)
    return () => ipcRenderer.removeListener(CHANNEL_SNAPSHOT, listener)
  },
  performAction: (action: UpdateDialogAction, payload?: UpdateDialogActionPayload) =>
    ipcRenderer.invoke(CHANNEL_ACTION, action, payload) as Promise<{ ok: boolean; error?: string }>,
}

contextBridge.exposeInMainWorld('updateDialog', api)
