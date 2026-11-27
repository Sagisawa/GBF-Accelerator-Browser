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

export type ActiveRightTab = 'tarou' | 'accelerator' | 'bookmarks' | 'settings' | 'experimental'

export interface GamePageMetrics {
  hasGameColumn: boolean
  hasMobageBar: boolean
  leftOffsetPx: number
  gameWidthPx: number
  hasSubmenu: boolean
  submenuOpen: boolean
  submenuWidthPx: number
  hasModalOverlay: boolean
  zoom: number
}

export interface LayoutState {
  rightWidth: number
  activeTab: ActiveRightTab
  rightCollapsed: boolean
  mobageBarVisible: boolean
  gbfSubmenuVisible: boolean
  isMuted: boolean
  isDevToolsOpen: boolean
  currentUrl: string
  tarouManageOpen: boolean
  skipRaidAnimCss: boolean
}

export interface LogEntry {
  time?: string
  level?: string
  msg?: string
  message?: string
  raw?: string
}

export type TarouViewTarget = 'WindowPanel' | 'options' | 'panel' | 'ArtifactBox' | 'BuildCompare'

export interface TarouHostStatus {
  enabled: boolean
  loaded: boolean
  sourceDir: string | null
  sourceSource: string
  extensionId: string | null
  name: string | null
  version: string | null
  sidePanelUrl: string | null
  badgeText: string
  error: string | null
}
