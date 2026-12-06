import { contextBridge, ipcRenderer } from 'electron'
import type {
  CompanionTitlebarActionPayload,
  CompanionTitlebarApi,
  CompanionTitlebarMaxButtonState,
  CompanionTitlebarState,
} from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const COMPANION_TITLEBAR_GET_STATE_CHANNEL = 'companionTitlebar:getState'
const COMPANION_TITLEBAR_STATE_CHANNEL = 'companionTitlebar:state'
const COMPANION_TITLEBAR_MAX_BUTTON_STATE_CHANNEL = 'companionTitlebar:maxButtonState'
const COMPANION_TITLEBAR_ACTION_CHANNEL = 'companionTitlebar:action'

const api: CompanionTitlebarApi = {
  platform: process.platform,
  getState: () => ipcRenderer.invoke(COMPANION_TITLEBAR_GET_STATE_CHANNEL),
  onState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, state: CompanionTitlebarState) =>
      cb(state)
    ipcRenderer.on(COMPANION_TITLEBAR_STATE_CHANNEL, listener)
    return () => ipcRenderer.removeListener(COMPANION_TITLEBAR_STATE_CHANNEL, listener)
  },
  onMaxButtonState: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: CompanionTitlebarMaxButtonState,
    ) => cb(state)
    ipcRenderer.on(COMPANION_TITLEBAR_MAX_BUTTON_STATE_CHANNEL, listener)
    return () =>
      ipcRenderer.removeListener(COMPANION_TITLEBAR_MAX_BUTTON_STATE_CHANNEL, listener)
  },
  sendAction: (payload: CompanionTitlebarActionPayload) => {
    ipcRenderer.send(COMPANION_TITLEBAR_ACTION_CHANNEL, payload)
  },
}

contextBridge.exposeInMainWorld('companionTitlebar', api)
