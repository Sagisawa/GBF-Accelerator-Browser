import { contextBridge, ipcRenderer } from 'electron'
import type {
  DiagnosticsApi,
  DiagnosticsEntry,
  DiagnosticsSaveResult,
  DiagnosticsSnapshot,
  DiagnosticsStallReport,
} from '@shared/diagnostics'

import type { AppLanguage } from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const CHANNEL_GET_SNAPSHOT = 'diagnostics:getSnapshot'
const CHANNEL_ENTRY = 'diagnostics:entry'
const CHANNEL_LANGUAGE_CHANGED = 'diagnostics:languageChanged'
const CHANNEL_SAVE_REPORT = 'diagnostics:saveReport'
const CHANNEL_COPY_REPORT = 'diagnostics:copyReport'
const CHANNEL_OPEN_GAME_DEVTOOLS = 'diagnostics:openGameDevTools'
const CHANNEL_OPEN_BUG_REPORT = 'diagnostics:openBugReport'
const CHANNEL_REPORT_STALL = 'diagnostics:reportStall'

const api: DiagnosticsApi = {
  getSnapshot: () => ipcRenderer.invoke(CHANNEL_GET_SNAPSHOT) as Promise<DiagnosticsSnapshot | null>,
  onEntry: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: DiagnosticsEntry | DiagnosticsEntry[],
    ) => {
      if (Array.isArray(payload)) {
        for (const entry of payload) cb(entry)
        return
      }
      cb(payload)
    }
    ipcRenderer.on(CHANNEL_ENTRY, listener)
    return () => ipcRenderer.removeListener(CHANNEL_ENTRY, listener)
  },
  onLanguageChanged: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, language: AppLanguage) => {
      cb(language)
    }
    ipcRenderer.on(CHANNEL_LANGUAGE_CHANGED, listener)
    return () => ipcRenderer.removeListener(CHANNEL_LANGUAGE_CHANGED, listener)
  },
  saveReport: () => ipcRenderer.invoke(CHANNEL_SAVE_REPORT) as Promise<DiagnosticsSaveResult>,
  copyReport: () => ipcRenderer.invoke(CHANNEL_COPY_REPORT) as Promise<boolean>,
  openGameDevTools: () =>
    ipcRenderer.invoke(CHANNEL_OPEN_GAME_DEVTOOLS) as Promise<boolean>,
  openBugReport: () =>
    ipcRenderer.invoke(CHANNEL_OPEN_BUG_REPORT) as Promise<{ ok: boolean; error?: string }>,
  reportCompositorStall: (payload: DiagnosticsStallReport) => {
    ipcRenderer.send(CHANNEL_REPORT_STALL, payload)
  },
}

contextBridge.exposeInMainWorld('diagnostics', api)
