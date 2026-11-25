export type EngineMode = 'attached' | 'spawned' | 'unavailable'

export interface EngineInfo {
  mode: EngineMode
  proxyPort: number
  controlPort: number
  binaryPath: string | null
  baseDir: string
  detectedCacheDir: string
  cacheSource: string
  caFingerprint256: string | null
  error: string | null
}

export interface EngineControlRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE'
  path: string
  body?: unknown
}

export interface EngineControlResponse<T = unknown> {
  ok: boolean
  status: number
  data: T | null
  error?: string
}

export type AspectMode = 'fill' | 'mobile'

export interface LayoutState {
  rightWidth: number
  aspectMode: AspectMode
  isMuted: boolean
  isDevToolsOpen: boolean
  currentUrl: string
}

export interface LogEntry {
  time?: string
  level?: string
  msg?: string
  message?: string
  raw?: string
}

export interface RawHttpCaptureEvent {
  kind: 'http'
  id: string
  timestamp: number
  method: string
  url: string
  status: number
  mimeType: string
  requestData: unknown
  responseData: unknown
}

export interface RawWsCaptureEvent {
  kind: 'ws'
  id: string
  timestamp: number
  url: string
  eventName: string
  payload: unknown
}

export type CapturedPacketEvent = RawHttpCaptureEvent | RawWsCaptureEvent

export interface RecorderStatus {
  recording: boolean
  sessionDir: string | null
  httpCount: number
  wsCount: number
  recentEvents: CapturedPacketEvent[]
  snifferAttached: boolean
  snifferError: string | null
}
