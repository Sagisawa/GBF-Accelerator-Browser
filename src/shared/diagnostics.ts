import type { AppLanguage } from './types'

export type DiagnosticsCategory =
  | 'app'
  | 'nav'
  | 'viewport'
  | 'session'
  | 'engine'
  | 'console'
  | 'error'

export interface DiagnosticsEntry {
  seq: number
  t: string
  /** Milliseconds since process start, for cross-event timeline ordering. */
  uptimeMs: number
  category: DiagnosticsCategory
  event: string
  message?: string
  /**
   * Structured fields. `message` is redacted on record; `data` is stored verbatim, so it
   * must only carry scalars and internal enums — never URLs, ids or page content.
   */
  data?: Record<string, unknown>
}

export type DiagnosticsEntryInput = Omit<DiagnosticsEntry, 'seq' | 't' | 'uptimeMs'>

export interface DiagnosticsGpuDeviceInfo {
  vendorId?: number
  deviceId?: number
  active?: boolean
  driverVersion?: string
}

export interface DiagnosticsRuntimeFeatures {
  profileCount: number
  companionWindowCount: number
  tarouEnabled: boolean
  tarouLoaded: boolean
  tarouSoundEnabled: boolean
  customExtensionsMasterEnabled: boolean
  customExtensionsLoadedCount: number
  userscriptsMasterEnabled: boolean
  userscriptsEnabledCount: number
  keepRunningInBackground: boolean
  skipRaidAnimCss: boolean
  windowOpacity: number
  overlayPersistentWhenUnfocused: boolean
  floatingBallOverlayCount: number
  bookmarkOverlayEnabled: boolean
  gestureEnabled: boolean
}

export interface DiagnosticsStallReport {
  stallMs: number
  probeIntervalMs: number
}

export interface DiagnosticsEnvironment {
  appVersion: string
  platform: string
  arch: string
  osRelease: string
  electronVersion: string
  chromiumVersion: string
  isPackaged: boolean
  debugMarker: boolean
  userDataPath: string | null
  gameEntry: string | null
  profileId: string | null
  engineMode: string | null
  engineError: string | null
  engineBinary: string | null
  proxyPort: number | null
  controlPort: number | null
  caFingerprint256: string | null
  managedProxyMode: string | null
  upstreamProxy: string | null
  followSystemProxy: boolean | null
  theme: string | null
  language: string | null
  /** Hardware & GPU state sampled on demand for freeze/compositor diagnosis. */
  cpuCount?: number | null
  totalMemoryMB?: number | null
  gpuFeatureStatus?: Record<string, string> | null
  gpuDevices?: DiagnosticsGpuDeviceInfo[] | null
  /** Active feature/extension counters (booleans & counts only, no paths or secrets). */
  runtimeFeatures?: DiagnosticsRuntimeFeatures | null
  /** Snapshot of the macOS trackpad-swipe feature, so a report shows its real state. */
  trackpadSwipeEnabled?: boolean | null
  trackpadSwipeBackDirection?: string | null
  /** Whether the native NSEvent monitor actually registered. */
  swipeMonitorActive?: boolean | null
  /** System "swipe between pages" preference; the feature is inert when it is off. */
  systemSwipeBetweenPages?: boolean | null
  /** Whether `--disable-direct-composition` was passed via launch flags. */
  directCompositionDisabled?: boolean | null
  /** Active Windows ANGLE OpenGL backend (`--use-angle=gl`) switch state and persisted preference. */
  angleOpenGLEnabled?: boolean | null
  angleOpenGLSetting?: boolean | null
  angleCliBackend?: string | null
  /** Local-only Crashpad minidump capture status (never uploaded; dump contents are never read). */
  crashReporterEnabled?: boolean
  crashDumpsPath?: string | null
  crashDumpCount?: number | null
  crashReporterError?: string | null
}

export interface DiagnosticsProcessMetric {
  /** Chromium process type: `Browser`, `Tab`, `GPU`, `Utility`, ... */
  type: string
  /** Utility processes carry a name (the Go engine shows up here); others leave it empty. */
  name: string | null
  pid: number
  /** Percent of one core, already rounded for display. */
  cpuPercent: number
  /** Resident working set in MB. */
  memoryMB: number
  /**
   * Timers and polling surface here as a steady rate, which is what makes a resident loop
   * visible in a report without reading the source.
   */
  idleWakeupsPerSecond: number
  /** Optional role tags mapped via `webContents.getOSProcessId()` (e.g. `main:game`, `companion:game`). */
  roles?: string[]
}

export interface DiagnosticsSnapshot {
  enabled: boolean
  startedAt: string
  /** Milliseconds since process start when the snapshot was taken. */
  uptimeMs: number
  entries: DiagnosticsEntry[]
  /** Dedicated ring buffer of recent freeze/crash/GPU events preserved against normal log eviction. */
  freezeEvents?: DiagnosticsEntry[]
  /**
   * Event-driven, zero-timer passive ring buffer capturing rare catastrophic crash/disconnect
   * events even while debug mode was off, so post-mortem exports still preserve root-cause context.
   */
  recentCrashEvents?: DiagnosticsEntry[]
  environment: DiagnosticsEnvironment
  /** Per-process resource usage sampled at snapshot time; empty when unavailable. */
  processMetrics: DiagnosticsProcessMetric[]
}

export interface DiagnosticsSaveResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

export interface DiagnosticsApi {
  getSnapshot(): Promise<DiagnosticsSnapshot | null>
  onEntry(cb: (entry: DiagnosticsEntry) => void): () => void
  onLanguageChanged?(cb: (language: AppLanguage) => void): () => void
  saveReport(): Promise<DiagnosticsSaveResult>
  copyReport(): Promise<boolean>
  openGameDevTools(): Promise<boolean>
  openBugReport?(): Promise<{ ok: boolean; error?: string }>
  reportCompositorStall?(payload: DiagnosticsStallReport): void
}

const SENSITIVE_QUERY_KEYS = /(code|state|token|sid|access_token|refresh_token|id_token|sig|key|secret)/i

/**
 * Keeps enough information to reconstruct login redirects while dropping
 * OAuth codes, tokens and other query-string credentials.
 */
export function redactUrlForDiagnostics(rawUrl: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return ''
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return `${parsed.protocol}//<opaque>`
    }
    let hash = ''
    if (parsed.hash) {
      const value = parsed.hash.slice(1)
      hash = value.length <= 48 && !/[=&?/]/.test(value) ? `#${value}` : '#<redacted>'
    }
    return `${parsed.protocol}//${parsed.host}${parsed.pathname || '/'}${hash}`
  } catch {
    return '<invalid-url>'
  }
}

/**
 * Best-effort redaction for engine/console text that may embed URLs with tokens.
 */
export function redactDiagnosticsText(raw: string, maxLength = 1200): string {
  if (typeof raw !== 'string') return ''
  let text = raw.replace(/\r?\n/g, ' ').trim()
  text = text.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => {
    try {
      const parsed = new URL(match)
      const queryKeys = Array.from(parsed.searchParams.keys())
      const hasSensitive = queryKeys.some((key) => SENSITIVE_QUERY_KEYS.test(key))
      if (!hasSensitive) {
        return `${parsed.protocol}//${parsed.host}${parsed.pathname || '/'}`
      }
      return `${parsed.protocol}//${parsed.host}${parsed.pathname || '/'}?<redacted>`
    } catch {
      return '<redacted-url>'
    }
  })
  text = text.replace(
    /(code|state|token|sid|access_token|refresh_token|id_token|sig|key|secret)=([^\s&;,"']+)/gi,
    '$1=<redacted>',
  )
  // Proxy credentials (socks4/5 user:pass@).
  text = text.replace(/\b(socks4a?|socks5h?):\/\/([^\s/@]+)@/gi, '$1://<redacted>@')
  // Authorization / Cookie headers pasted from engine or network logs.
  text = text.replace(/\b(Authorization:\s*Bearer)\s+[^\s"',;]+/gi, '$1 <redacted>')
  text = text.replace(/\b(Set-Cookie|Cookie):\s*[^\r\n]+/gi, '$1: <redacted>')
  // JSON-shaped secrets.
  text = text.replace(
    /("(?:token|cookie|password|secret|authorization)"\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    '$1"<redacted>"',
  )
  if (text.length > maxLength) {
    return `${text.slice(0, maxLength)}…`
  }
  return text
}

export function isSensitiveDiagnosticsKey(key: string): boolean {
  return SENSITIVE_QUERY_KEYS.test(key)
}

export interface DiagnosticsSinkLike {
  (input: DiagnosticsEntryInput): void
  isEnabled?: () => boolean
}

export function isDiagnosticsSinkEnabled(sink: DiagnosticsSinkLike | undefined): boolean {
  if (!sink) return false
  return typeof sink.isEnabled !== 'function' || sink.isEnabled()
}

export function emitDiagnosticsIfEnabled(
  sink: DiagnosticsSinkLike | undefined,
  input: DiagnosticsEntryInput,
): void {
  if (!isDiagnosticsSinkEnabled(sink)) return
  sink?.(input)
}
