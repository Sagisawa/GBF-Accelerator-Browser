import {
  APP_FEEDBACK_EMAIL,
  APP_FULL_NAME,
  APP_NGA_THREAD_URL,
  APP_QQ_GROUP_NUMBER,
  APP_REPO_URL,
  APP_SHORT_NAME,
  type EngineMode,
  type GameEntryId,
  type ManagedProxyAppliedMode,
} from './types'

export type FeedbackDistribution =
  | 'win-installer'
  | 'win-portable'
  | 'mac-arm64'
  | 'mac-x64'
  | 'dev'

export type FeedbackContactKind = 'email' | 'qq-group' | 'nga-thread'

export type FeedbackOpenTarget = 'github-bug' | 'github-feature' | 'email' | 'nga-thread'

export interface FeedbackRuntimeSummary {
  gameEntry: GameEntryId | null
  tarouLoaded: boolean
  customExtensionsLoadedCount: number
  userscriptsEnabledCount: number
}

export interface FeedbackEnvironmentInput {
  appVersion: string
  distribution: FeedbackDistribution
  platform: NodeJS.Platform | string
  arch: string
  osRelease: string
  /** Optional OS marketing version (e.g. `process.getSystemVersion()` -> `15.3.1` on macOS). */
  osVersion?: string | null
  displayScaleFactor?: number | null
  electronVersion: string
  chromiumVersion: string
  gameEntry?: GameEntryId | string | null
  engineMode?: EngineMode | string | null
  managedProxyMode?: ManagedProxyAppliedMode | string | null
  tarouLoaded?: boolean
  customExtensionsLoadedCount?: number
  userscriptsEnabledCount?: number
  recentCrashCount?: number
  debugModeEnabled?: boolean
}

export interface FeedbackOpenResult {
  ok: boolean
  error?: string
}

export interface FeedbackCopyResult {
  ok: boolean
  text?: string
  error?: string
}

export interface FeedbackExportDiagnosticsResult {
  ok: boolean
  canceled?: boolean
  path?: string
  error?: string
}

/**
 * Exact option strings matching `.github/ISSUE_TEMPLATE/bug_report.yml` dropdowns.
 * GitHub Issue Forms prefill requires verbatim matches.
 */
export const GITHUB_BUG_PLATFORM_OPTIONS: Readonly<Record<FeedbackDistribution, string>> = {
  'win-installer': 'Windows x64 — 安装版 (NSIS Setup.exe)',
  'win-portable': 'Windows x64 — 便携版 (.zip)',
  'mac-arm64': 'macOS — Apple Silicon (M 系列 .dmg)',
  'mac-x64': 'macOS — Intel (.dmg)',
  dev: '源码构建 / Dev build',
}

export const GITHUB_BUG_GAME_ENTRY_OPTIONS = {
  web: '网页端 (Mobage / DMM)',
  steam: 'Steam 端',
  gree: 'GREE 移动 SP 端',
  na: '多入口 / 与入口无关 (N/A)',
} as const

export const GITHUB_BUG_ENGINE_MODE_OPTIONS = {
  spawned: 'spawned（内置自动启动）',
  attached: 'attached（复用本地独立版 GBF-Accelerator）',
  unavailable: 'unavailable / 直连模式',
  unknown: '不确定 / Not sure',
} as const

/**
 * Exact option strings matching `.github/ISSUE_TEMPLATE/feature_request.yml` dropdowns.
 */
export const GITHUB_FEATURE_PLATFORM_OPTIONS = {
  both: 'Windows & macOS 双平台',
  win32: '仅 Windows',
  darwin: '仅 macOS',
} as const

const DISTRIBUTION_SUMMARY_LABELS: Readonly<Record<FeedbackDistribution, string>> = {
  'win-installer': 'Windows Installer',
  'win-portable': 'Windows Portable',
  'mac-arm64': 'macOS Apple Silicon',
  'mac-x64': 'macOS Intel',
  dev: 'Dev Build',
}

const MAX_MAILTO_URL_LENGTH = 1800
const ALLOWED_FEEDBACK_EMAIL_LOWER = APP_FEEDBACK_EMAIL.toLowerCase()
const ALLOWED_GITHUB_ISSUES_URL = new URL(`${APP_REPO_URL}/issues/new`)
const ALLOWED_NGA_THREAD_URL = new URL(APP_NGA_THREAD_URL)

function normalizeScalar(value: string | null | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.replace(/[\r\n]+/g, ' ').trim()
  return trimmed || fallback
}

function normalizeVersionTag(rawVersion: string): string {
  const clean = normalizeScalar(rawVersion, 'unknown')
  if (clean === 'unknown') return 'unknown'
  return clean.startsWith('v') ? clean : `v${clean}`
}

export function resolveFeedbackDistribution(input: {
  isPackaged: boolean
  platform: NodeJS.Platform | string
  arch: string
  isWindowsPortable?: boolean
}): FeedbackDistribution {
  if (!input.isPackaged) return 'dev'
  if (input.platform === 'win32') {
    return input.isWindowsPortable ? 'win-portable' : 'win-installer'
  }
  if (input.platform === 'darwin') {
    return input.arch === 'arm64' ? 'mac-arm64' : 'mac-x64'
  }
  return 'dev'
}

export function resolveFeedbackPlatformOption(distribution: FeedbackDistribution): string {
  return GITHUB_BUG_PLATFORM_OPTIONS[distribution] ?? GITHUB_BUG_PLATFORM_OPTIONS.dev
}

export function resolveFeedbackGameEntryOption(gameEntry?: GameEntryId | string | null): string {
  if (gameEntry === 'web') return GITHUB_BUG_GAME_ENTRY_OPTIONS.web
  if (gameEntry === 'steam') return GITHUB_BUG_GAME_ENTRY_OPTIONS.steam
  if (gameEntry === 'gree') return GITHUB_BUG_GAME_ENTRY_OPTIONS.gree
  return GITHUB_BUG_GAME_ENTRY_OPTIONS.na
}

export function resolveFeedbackEngineModeOption(engineMode?: EngineMode | string | null): string {
  if (engineMode === 'spawned') return GITHUB_BUG_ENGINE_MODE_OPTIONS.spawned
  if (engineMode === 'attached') return GITHUB_BUG_ENGINE_MODE_OPTIONS.attached
  if (engineMode === 'unavailable') return GITHUB_BUG_ENGINE_MODE_OPTIONS.unavailable
  return GITHUB_BUG_ENGINE_MODE_OPTIONS.unknown
}

export function resolveFeatureTargetPlatformOption(platform?: NodeJS.Platform | string): string {
  if (platform === 'win32') return GITHUB_FEATURE_PLATFORM_OPTIONS.win32
  if (platform === 'darwin') return GITHUB_FEATURE_PLATFORM_OPTIONS.darwin
  return GITHUB_FEATURE_PLATFORM_OPTIONS.both
}

export function formatFeedbackOsDescription(
  input: Pick<FeedbackEnvironmentInput, 'platform' | 'arch' | 'osRelease' | 'osVersion' | 'displayScaleFactor'>,
): string {
  const scaleSuffix =
    typeof input.displayScaleFactor === 'number' &&
    Number.isFinite(input.displayScaleFactor) &&
    input.displayScaleFactor > 0
      ? `${Math.round(input.displayScaleFactor * 100)}% DPI`
      : null

  const archLabel = normalizeScalar(input.arch, 'unknown')
  const rawRelease = normalizeScalar(input.osRelease, 'unknown')
  const rawVersion = normalizeScalar(input.osVersion, '')

  if (input.platform === 'win32') {
    const versionSource = rawVersion || rawRelease
    const match = /^(\d+)\.(\d+)\.(\d+)/.exec(versionSource)
    if (match) {
      const major = Number(match[1])
      const build = Number(match[3])
      const details = [versionSource, ...(scaleSuffix ? [scaleSuffix] : [])].join(', ')
      if (major === 10 && build >= 22000) {
        return `Windows 11 (${details})`
      }
      if (major === 10) {
        return `Windows 10 (${details})`
      }
    }
    return scaleSuffix ? `Windows ${versionSource} (${scaleSuffix})` : `Windows ${versionSource}`
  }

  if (input.platform === 'darwin') {
    if (rawVersion) {
      const detailParts = [archLabel, ...(scaleSuffix ? [scaleSuffix] : [])]
      return `macOS ${rawVersion} (${detailParts.join(', ')})`
    }
    const detailParts = [`Darwin ${rawRelease}`, archLabel, ...(scaleSuffix ? [scaleSuffix] : [])]
    return `macOS (${detailParts.join(', ')})`
  }

  const base = `${normalizeScalar(input.platform, 'unknown')} ${rawVersion || rawRelease}`
  const detailParts = [archLabel, ...(scaleSuffix ? [scaleSuffix] : [])]
  return `${base} (${detailParts.join(', ')})`
}

export function formatFeedbackVersionLine(input: FeedbackEnvironmentInput): string {
  return `${normalizeVersionTag(input.appVersion)} / ${formatFeedbackOsDescription(input)}`
}

export function buildFeedbackEnvironmentSummary(input: FeedbackEnvironmentInput): string {
  const versionTag = normalizeVersionTag(input.appVersion)
  const distLabel = DISTRIBUTION_SUMMARY_LABELS[input.distribution] ?? DISTRIBUTION_SUMMARY_LABELS.dev
  const osDesc = formatFeedbackOsDescription(input)
  const electronVer = normalizeScalar(input.electronVersion, 'unknown')
  const chromiumVer = normalizeScalar(input.chromiumVersion, 'unknown')
  const entry = normalizeScalar(input.gameEntry, 'unknown')
  const engine = normalizeScalar(input.engineMode, 'unknown')
  const proxy = normalizeScalar(input.managedProxyMode, 'none')

  const addonParts: string[] = []
  addonParts.push(`Tarou=${input.tarouLoaded ? 'on' : 'off'}`)
  if (typeof input.customExtensionsLoadedCount === 'number' && input.customExtensionsLoadedCount > 0) {
    addonParts.push(`CustomExt=${input.customExtensionsLoadedCount}`)
  }
  if (typeof input.userscriptsEnabledCount === 'number' && input.userscriptsEnabledCount > 0) {
    addonParts.push(`Userscripts=${input.userscriptsEnabledCount}`)
  }

  const lines = [
    `App: ${APP_FULL_NAME} ${versionTag} (${distLabel})`,
    `OS: ${osDesc}`,
    `Runtime: Electron ${electronVer} / Chromium ${chromiumVer}`,
    `Session: entry=${entry} | engine=${engine} | proxy=${proxy}`,
    `Add-ons: ${addonParts.join(', ')}`,
  ]

  const crashCount =
    typeof input.recentCrashCount === 'number' && input.recentCrashCount > 0
      ? Math.floor(input.recentCrashCount)
      : 0
  if (crashCount > 0 || input.debugModeEnabled) {
    const diagParts: string[] = []
    if (crashCount > 0) diagParts.push(`recentCrashes=${crashCount}`)
    if (input.debugModeEnabled) diagParts.push('debugMode=on')
    lines.push(`Diagnostics: ${diagParts.join(' | ')}`)
  }

  return lines.join('\n')
}

export function buildGitHubBugReportUrl(input: FeedbackEnvironmentInput): string {
  const params = new URLSearchParams({
    template: 'bug_report.yml',
    platform: resolveFeedbackPlatformOption(input.distribution),
    version: formatFeedbackVersionLine(input),
    game_entry: resolveFeedbackGameEntryOption(input.gameEntry),
    engine_mode: resolveFeedbackEngineModeOption(input.engineMode),
  })
  return `${APP_REPO_URL}/issues/new?${params.toString()}`
}

export function buildGitHubFeatureRequestUrl(
  input: Pick<FeedbackEnvironmentInput, 'platform'>,
): string {
  const params = new URLSearchParams({
    template: 'feature_request.yml',
    target_platform: resolveFeatureTargetPlatformOption(input.platform),
  })
  return `${APP_REPO_URL}/issues/new?${params.toString()}`
}

function sliceSafeUtf16(text: string, end: number): string {
  if (end <= 0) return ''
  if (end >= text.length) return text
  const code = text.charCodeAt(end - 1)
  // Avoid splitting a UTF-16 surrogate pair before passing to encodeURIComponent.
  if (code >= 0xd800 && code <= 0xdbff) {
    return text.slice(0, end - 1)
  }
  return text.slice(0, end)
}

export function buildFeedbackMailtoUrl(input: FeedbackEnvironmentInput): string {
  const versionTag = normalizeVersionTag(input.appVersion)
  const subject = `[${APP_SHORT_NAME} ${versionTag}] Feedback / Bug Report`
  const summary = buildFeedbackEnvironmentSummary(input)
  const body = [
    '<!-- Please describe the issue or suggestion below / 请在下方描述问题或建议 -->',
    '',
    '',
    '--- Environment Summary ---',
    summary,
  ].join('\n')

  const base = `mailto:${APP_FEEDBACK_EMAIL}`
  const encodedSubject = encodeURIComponent(subject)
  const prefix = `${base}?subject=${encodedSubject}&body=`
  let encodedBody = encodeURIComponent(body)
  if (prefix.length + encodedBody.length > MAX_MAILTO_URL_LENGTH) {
    const maxEncodedBodyLen = Math.max(0, MAX_MAILTO_URL_LENGTH - prefix.length)
    let low = 0
    let high = body.length
    while (low < high) {
      const mid = Math.ceil((low + high) / 2)
      const candidate = encodeURIComponent(`${sliceSafeUtf16(body, mid)}...`)
      if (candidate.length <= maxEncodedBodyLen) {
        low = mid
      } else {
        high = mid - 1
      }
    }
    const truncated = sliceSafeUtf16(body, low)
    encodedBody = truncated.length > 0 ? encodeURIComponent(`${truncated}...`) : ''
  }
  return `${prefix}${encodedBody}`
}

export function buildFeedbackNgaThreadUrl(): string {
  return APP_NGA_THREAD_URL
}

export function getFeedbackContactValue(kind: FeedbackContactKind): string {
  if (kind === 'email') return APP_FEEDBACK_EMAIL
  if (kind === 'nga-thread') return APP_NGA_THREAD_URL
  return APP_QQ_GROUP_NUMBER
}

export function isFeedbackContactKind(value: unknown): value is FeedbackContactKind {
  return value === 'email' || value === 'qq-group' || value === 'nga-thread'
}

export function isFeedbackOpenTarget(value: unknown): value is FeedbackOpenTarget {
  return (
    value === 'github-bug' ||
    value === 'github-feature' ||
    value === 'email' ||
    value === 'nga-thread'
  )
}

/**
 * Strict whitelist validator for external feedback links opened via `shell.openExternal`.
 */
export function isAllowedFeedbackExternalUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.hash !== '') return false
    if (parsed.protocol === 'mailto:') {
      return parsed.pathname.toLowerCase() === ALLOWED_FEEDBACK_EMAIL_LOWER
    }
    if (parsed.protocol === 'https:') {
      if (
        parsed.origin === ALLOWED_GITHUB_ISSUES_URL.origin &&
        parsed.pathname === ALLOWED_GITHUB_ISSUES_URL.pathname
      ) {
        return true
      }
      return (
        parsed.origin === ALLOWED_NGA_THREAD_URL.origin &&
        parsed.pathname === ALLOWED_NGA_THREAD_URL.pathname &&
        parsed.search === ALLOWED_NGA_THREAD_URL.search
      )
    }
    return false
  } catch {
    return false
  }
}
