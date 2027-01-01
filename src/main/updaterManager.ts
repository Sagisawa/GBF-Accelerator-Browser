import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app, BaseWindow, clipboard, dialog, shell } from 'electron'
import { translate } from '@shared/i18n'
import { compareSemver, normalizeVersionString } from '@shared/semver'
import {
  APP_PATCH_REPO_SLUG,
  APP_PATCH_REPO_URL,
  APP_PATCH_TAG_PREFIX,
  APP_REPO_SLUG,
  APP_REPO_URL,
  type AppLanguage,
  type CacheDirRiskInfo,
  type UpdateInstallMode,
  type UpdateReleaseAssetInfo,
  type UpdateStatusState,
} from '@shared/types'
import {
  isMacAppBundlePatchable,
  launchMacPortableSwapper,
  REQUIRED_MAC_HOST_TOOLS,
  resolveMacAppBundleDir,
  validateMacSwapperOptions,
} from './macPatchSwapper'
import {
  allocateUniqueFilePath,
  buildWindowsPortableSwapScript,
  classifyReleaseAssets,
  fetchTrustedWithManualRedirects,
  hasCompleteElectronRuntime,
  isAllowedPatchAssetUrl,
  isPortableManifestAssetKind,
  isTrustedGithubDownloadUrl,
  launchWindowsPortableSwapper,
  parseSha256SumsFile,
  pickPreferredAsset,
  stageWindowsPortableZip,
} from './portableUpdater'
import {
  readBoundedResponseBytes,
  runPortableFullZipUpdate,
  runPortableLayeredUpdate,
  type StagedPortableUpdate,
} from './portableUpdateRunner'
import {
  hasWindowsNsisUninstaller,
  isDirectoryWritable,
} from './portableUserData'
import { getRawFs } from './rawFs'
import { getPortableManifestFileName } from '../../scripts/lib/portable-archive-core.mjs'

export interface AutoUpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  autoRunAppAfterInstall: boolean
  forceDevUpdateConfig: boolean
  setFeedURL(options: string | { provider: 'generic'; url: string }): void
  checkForUpdates(): Promise<unknown>
  downloadUpdate(cancellationToken?: unknown): Promise<unknown>
  createCancellationToken?(): unknown
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: string, listener: (...args: unknown[]) => void): unknown
  removeListener?(event: string, listener: (...args: unknown[]) => void): unknown
}

export interface UpdaterManagerOptions {
  currentVersion: string
  isPackaged?: boolean
  platform?: NodeJS.Platform
  arch?: string
  resourcesPath?: string
  execPath?: string
  downloadsPath?: string
  userDataPath?: string
  customFeedUrl?: string | null
  repoSlug?: string
  repoUrl?: string
  electronVersion?: string | null
  patchRepoSlug?: string | null
  patchRepoUrl?: string | null
  patchTagPrefix?: string
  /** Loopback test hook for overriding `https://api.github.com` (never set in production). */
  githubApiBaseUrl?: string
  /** Loopback test hook for trusting a local portable patch server (never set in production). */
  extraAllowedDownloadOrigin?: string | null
  getAutoCheckUpdates: () => boolean
  getIgnoredVersion: () => string | null
  setIgnoredVersion: (version: string | null) => void
  getLanguage: () => AppLanguage
  getParentWindow?: () => BaseWindow | null
  onStateChanged?: (state: UpdateStatusState) => void
  onBeforeInstallShutdown?: () => Promise<void>
  onAfterDetachedLaunch?: () => void
  openExternalFn?: (url: string) => Promise<void>
  openPathFn?: (targetPath: string) => Promise<string>
  showItemInFolderFn?: (targetPath: string) => void
  copyTextFn?: (text: string) => void
  showPromptDialogFn?: (options: {
    parentWindow: BaseWindow | null
    version: string
    currentVersion: string
    releaseNotes: string | null
    canAutoInstall: boolean
    installMode: UpdateInstallMode
    language: AppLanguage
  }) => Promise<'update' | 'not-now' | 'skip' | 'handled'>
  fetchFn?: typeof fetch
  updaterAdapter?: AutoUpdaterLike
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
  isDirWritableFn?: (dirPath: string) => boolean
  isMacBundlePatchableFn?: (appBundleDir: string, exeName: string) => boolean
  stagePortableZipFn?: typeof stageWindowsPortableZip
  runPortableLayeredUpdateFn?: typeof runPortableLayeredUpdate
  launchPortableSwapperFn?: typeof launchWindowsPortableSwapper
  launchMacPortableSwapperFn?: typeof launchMacPortableSwapper
  getCacheDirRisk?: () => CacheDirRiskInfo | null
  confirmInstallWithCacheRiskFn?: (options: {
    parentWindow: BaseWindow | null
    risk: CacheDirRiskInfo
    language: AppLanguage
  }) => Promise<boolean>
}

export { compareSemver, normalizeVersionString }

const MAX_WEB_METADATA_BYTES = 2 * 1024 * 1024
const MAX_SHA256_SUMS_BYTES = 256 * 1024

export interface GithubWebReleaseAssetRecord {
  name: string
  browser_download_url: string
  size: number
  digest?: string
}

function decodeXmlEntities(raw: string): string {
  return raw.replace(
    /&(lt|gt|quot|apos|amp|#39|#x[0-9a-fA-F]+|#[0-9]+);/g,
    (full, entity: string) => {
      switch (entity) {
        case 'lt':
          return '<'
        case 'gt':
          return '>'
        case 'quot':
          return '"'
        case 'apos':
        case '#39':
          return "'"
        case 'amp':
          return '&'
        default: {
          const isHex = entity.startsWith('#x') || entity.startsWith('#X')
          const code = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10)
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff
            ? String.fromCodePoint(code)
            : full
        }
      }
    },
  )
}

function isAllowedGithubRepoUrl(
  candidateUrl: string,
  repoUrl: string,
  extraAllowedOrigin?: string | null,
): boolean {
  try {
    const parsedUrl = new URL(candidateUrl)
    if (extraAllowedOrigin) {
      const extraOrigin = new URL(extraAllowedOrigin).origin.toLowerCase()
      if (parsedUrl.origin.toLowerCase() === extraOrigin) {
        return candidateUrl.startsWith(`${repoUrl}/`) || candidateUrl === repoUrl
      }
    }
    return (
      parsedUrl.protocol === 'https:' &&
      (parsedUrl.hostname.toLowerCase() === 'github.com' ||
        candidateUrl.startsWith(`${repoUrl}/`))
    )
  } catch {
    return false
  }
}

function extractReleaseTagFromRepoUrl(rawUrl: string, repoUrl: string): string | null {
  const trimmed = rawUrl.trim()
  if (!trimmed || !isAllowedGithubRepoUrl(trimmed, repoUrl)) {
    return null
  }
  let parsedUrl: URL
  let repoParsed: URL
  try {
    parsedUrl = new URL(trimmed)
    repoParsed = new URL(repoUrl)
  } catch {
    return null
  }
  if (parsedUrl.origin.toLowerCase() !== repoParsed.origin.toLowerCase()) {
    return null
  }
  const repoBasePath = repoParsed.pathname.replace(/\/+$/, '').toLowerCase()
  const tagPrefix = `${repoBasePath}/releases/tag/`
  if (!parsedUrl.pathname.toLowerCase().startsWith(tagPrefix)) {
    return null
  }
  const segmentMatch = /^([^/?#]+)/.exec(parsedUrl.pathname.slice(tagPrefix.length))
  if (!segmentMatch?.[1]) return null
  try {
    const decoded = decodeURIComponent(segmentMatch[1])
    return normalizeVersionString(decoded) ? decoded : null
  } catch {
    return normalizeVersionString(segmentMatch[1]) ? segmentMatch[1] : null
  }
}

function extractAtomEntryTag(entryXml: string, repoUrl: string): string | null {
  let sawForeignLink = false
  const linkPattern = /<link\b[^>]*>/gi
  let linkMatch: RegExpExecArray | null
  while ((linkMatch = linkPattern.exec(entryXml)) !== null) {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(linkMatch[0])
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2]
    if (!rawHref) continue
    const href = decodeXmlEntities(rawHref).trim()
    const tagFromLink = extractReleaseTagFromRepoUrl(href, repoUrl)
    if (tagFromLink) {
      return tagFromLink
    }
    if (href.toLowerCase().includes('/releases/tag/')) {
      sawForeignLink = true
    }
  }
  if (sawForeignLink) {
    return null
  }
  const idMatch = /<id>([\s\S]*?)<\/id>/i.exec(entryXml)
  if (!idMatch?.[1]) return null
  const idText = decodeXmlEntities(idMatch[1]).trim()
  const repoIdMatch = /^tag:github\.com,\d+:Repository\/\d+\/([^/\s]+)$/i.exec(idText)
  if (!repoIdMatch?.[1]) return null
  try {
    const decoded = decodeURIComponent(repoIdMatch[1])
    return normalizeVersionString(decoded) ? decoded : null
  } catch {
    return normalizeVersionString(repoIdMatch[1]) ? repoIdMatch[1] : null
  }
}

/**
 * Extracts release timestamp and HTML release notes for a specific tag from GitHub's
 * public `releases.atom` feed so rate-limited web fallback keeps full release notes parity.
 */
export function parseGithubReleaseAtomEntry(
  xml: string,
  tagName: string,
  repoUrl: string,
): { publishedAt: string | null; bodyHtml: string | null } | null {
  if (!xml || xml.length > MAX_WEB_METADATA_BYTES) return null
  const wantedTag = tagName.trim()
  const wantedVersion = normalizeVersionString(wantedTag)
  if (!wantedTag || !wantedVersion) return null

  let matchedEntry: string | null = null
  let fallbackEntry: string | null = null
  const entryPattern = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
  let entryMatch: RegExpExecArray | null
  while ((entryMatch = entryPattern.exec(xml)) !== null) {
    const entryXml = entryMatch[1]
    const entryTag = extractAtomEntryTag(entryXml, repoUrl)
    if (!entryTag) continue
    if (entryTag === wantedTag) {
      matchedEntry = entryXml
      break
    }
    if (!fallbackEntry && normalizeVersionString(entryTag) === wantedVersion) {
      fallbackEntry = entryXml
    }
  }

  const targetEntry = matchedEntry ?? fallbackEntry
  if (!targetEntry) return null

  let publishedAt: string | null = null
  const dateMatch =
    /<updated>([\s\S]*?)<\/updated>/i.exec(targetEntry) ??
    /<published>([\s\S]*?)<\/published>/i.exec(targetEntry)
  if (dateMatch?.[1]) {
    const candidate = decodeXmlEntities(dateMatch[1]).trim()
    if (candidate && Number.isFinite(Date.parse(candidate))) {
      publishedAt = candidate
    }
  }

  let bodyHtml: string | null = null
  const contentMatch = /<content(?:\s+[^>]*)?>([\s\S]*?)<\/content>/i.exec(targetEntry)
  if (contentMatch?.[1]) {
    const rawContent = contentMatch[1]
    const cdataMatch = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(rawContent)
    const decoded = (cdataMatch ? cdataMatch[1] : decodeXmlEntities(rawContent)).trim()
    if (decoded) {
      bodyHtml = decoded
    }
  }

  if (!publishedAt && !bodyHtml) return null
  return { publishedAt, bodyHtml }
}

/**
 * Parses GitHub's `releases/expanded_assets/<tag>` HTML fragment into raw asset records
 * strictly scoped to `<repoUrl>/releases/download/<tag>/<file>`.
 *
 * Asset `size` is intentionally kept at `0` because the HTML fragment only displays
 * rounded human-readable sizes (e.g. "224 MB"), while `downloadAssetToFile()` enforces
 * exact byte counts when `expectedSize > 0`. Real total size still comes from HTTP
 * `Content-Length` during download, and per-row 64-hex `sha256:` digests are preserved.
 */
export function parseGithubExpandedAssetsHtml(
  html: string,
  repoUrl: string,
  tagName: string,
): GithubWebReleaseAssetRecord[] {
  if (!html || html.length > MAX_WEB_METADATA_BYTES) return []
  const wantedTag = tagName.trim()
  if (!wantedTag) return []

  let repoParsed: URL
  try {
    repoParsed = new URL(repoUrl)
  } catch {
    return []
  }
  if (repoParsed.protocol !== 'https:' && repoParsed.protocol !== 'http:') {
    return []
  }
  const repoOriginLower = repoParsed.origin.toLowerCase()
  const repoBasePath = repoParsed.pathname.replace(/\/+$/, '').toLowerCase()
  const downloadPrefix = `${repoBasePath}/releases/download/`

  const assets: GithubWebReleaseAssetRecord[] = []
  const seenUrls = new Set<string>()
  const rowPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
  let rowMatch: RegExpExecArray | null

  while ((rowMatch = rowPattern.exec(html)) !== null) {
    const rowHtml = rowMatch[1]
    const rowLinks = new Map<string, { name: string; url: string }>()
    const linkPattern = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/gi
    let linkMatch: RegExpExecArray | null

    while ((linkMatch = linkPattern.exec(rowHtml)) !== null) {
      const rawHref = linkMatch[1] ?? linkMatch[2]
      if (!rawHref) continue
      const href = decodeXmlEntities(rawHref).trim()
      if (!href) continue

      let parsed: URL
      try {
        parsed = new URL(href, repoParsed.origin)
      } catch {
        continue
      }
      if (parsed.origin.toLowerCase() !== repoOriginLower) continue
      if (parsed.search || parsed.hash) continue
      if (!parsed.pathname.toLowerCase().startsWith(downloadPrefix)) continue

      const remainder = parsed.pathname.slice(downloadPrefix.length)
      const segments = remainder.split('/')
      if (segments.length !== 2 || !segments[0] || !segments[1]) continue

      let decodedTag: string
      let decodedFile: string
      try {
        decodedTag = decodeURIComponent(segments[0])
        decodedFile = decodeURIComponent(segments[1]).trim()
      } catch {
        continue
      }
      if (decodedTag !== wantedTag) continue
      if (
        !decodedFile ||
        decodedFile === '.' ||
        decodedFile === '..' ||
        decodedFile.includes('/') ||
        decodedFile.includes('\\')
      ) {
        continue
      }

      const canonicalUrl = parsed.toString()
      if (!rowLinks.has(canonicalUrl)) {
        rowLinks.set(canonicalUrl, { name: decodedFile, url: canonicalUrl })
      }
    }

    if (rowLinks.size === 0) continue

    // Only attach a digest when the row unambiguously maps to one asset and one unique SHA-256.
    let digest: string | undefined
    if (rowLinks.size === 1) {
      const rowDigests = new Set<string>()
      const digestPattern = /\bsha256:([0-9a-f]{64})\b/gi
      let digestMatch: RegExpExecArray | null
      while ((digestMatch = digestPattern.exec(rowHtml)) !== null) {
        rowDigests.add(digestMatch[1].toLowerCase())
      }
      if (rowDigests.size === 1) {
        digest = `sha256:${[...rowDigests][0]}`
      }
    }

    for (const link of rowLinks.values()) {
      if (seenUrls.has(link.url)) continue
      seenUrls.add(link.url)
      assets.push({
        name: link.name,
        browser_download_url: link.url,
        size: 0,
        ...(digest ? { digest } : {}),
      })
    }
  }

  return assets
}

export function normalizeReleaseNotes(raw: unknown): string | null {
  if (!raw) return null
  let text = ''
  if (typeof raw === 'string') {
    text = raw
  } else if (Array.isArray(raw)) {
    text = raw
      .map((item) => {
        if (!item || typeof item !== 'object') return ''
        const note =
          typeof (item as { note?: unknown }).note === 'string'
            ? (item as { note: string }).note
            : ''
        return note.trim()
      })
      .filter(Boolean)
      .join('\n')
  }
  if (!text) return null
  const plain = text
    .replace(/\r\n?/g, '\n')
    .replace(/<pre(?=\s|>)[^>]*>\s*<code(?=\s|>)[^>]*>([\s\S]*?)<\/code>\s*<\/pre>/gi, '\n$1\n')
    .replace(/<code(?=\s|>)[^>]*>([\s\S]*?)<\/code>/gi, (_, inner: string) => {
      const cleaned = inner.replace(/<[^>]+>/g, '').trim()
      if (!cleaned) return ''
      if (!cleaned.includes('\n') && !cleaned.includes('`')) {
        return `\`${cleaned}\``
      }
      return cleaned
    })
    .replace(/<(strong|b)(?=\s|>)[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag: string, inner: string) => {
      const stripped = inner.replace(/<[^>]+>/g, '')
      const edgeMatch = /^(\s*)([\s\S]*?)(\s*)$/.exec(stripped)
      const lead = edgeMatch?.[1] ?? ''
      const content = (edgeMatch?.[2] ?? '').replace(/\n+/g, ' ')
      const trail = edgeMatch?.[3] ?? ''
      if (!content) return `${lead}${trail}`
      if (!content.includes('**')) {
        return `${lead}**${content}**${trail}`
      }
      return `${lead}${content}${trail}`
    })
    .replace(/<h([1-6])(?=\s|>)[^>]*>([\s\S]*?)<\/h\1>/gi, (_, levelRaw: string, inner: string) => {
      const level = Math.min(3, Math.max(1, Number.parseInt(levelRaw, 10) || 1))
      const headingText = inner
        .replace(/<[^>]+>/g, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\s+/g, ' ')
        .trim()
      return headingText ? `\n\n${'#'.repeat(level)} ${headingText}\n\n` : '\n'
    })
    .replace(/\s*(?:<\/p>\s*)?<\/li>\s*<li(?=\s|>)[^>]*>(?:\s*<p(?=\s|>)[^>]*>)?\s*/gi, '\n- ')
    .replace(/<li(?=\s|>)[^>]*>(?:\s*<p(?=\s|>)[^>]*>)?\s*/gi, '\n- ')
    .replace(/\s*(?:<\/p>\s*)?<\/li>/gi, '\n')
    .replace(/<\/?(?:ul|ol)(?=\s|>)[^>]*>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|summary)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&#([0-9]+);/gi, (_, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ''
    })
    .replace(/&amp;/gi, '&')
    .replace(/^[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!plain) return null
  return plain.length > 4000 ? `${plain.slice(0, 3997)}...` : plain
}

export function detectCanAutoInstall(params: {
  isPackaged: boolean
  platform: NodeJS.Platform
  resourcesPath?: string
  execPath?: string
  customFeedUrl?: string | null
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
}): boolean {
  if (params.customFeedUrl && params.customFeedUrl.trim()) {
    return true
  }
  if (!params.isPackaged) {
    return false
  }
  if (params.platform !== 'win32') {
    // macOS Squirrel.Mac requires valid Apple Developer signing + notarization;
    // fall back to in-app download + manual drag/replace when unsigned.
    return false
  }
  const existsFn = params.fsExistsSync ?? fs.existsSync
  const readdirFn = params.fsReaddirSync ?? fs.readdirSync
  if (!params.resourcesPath || !existsFn(path.join(params.resourcesPath, 'app-update.yml'))) {
    return false
  }
  if (!params.execPath) return false
  return hasWindowsNsisUninstaller(path.dirname(params.execPath), readdirFn)
}

export function detectUpdateInstallMode(params: {
  isPackaged: boolean
  platform: NodeJS.Platform
  resourcesPath?: string
  execPath?: string
  customFeedUrl?: string | null
  fsExistsSync?: (p: string) => boolean
  fsReaddirSync?: (p: string) => string[]
  isDirWritableFn?: (dirPath: string) => boolean
}): UpdateInstallMode {
  if (detectCanAutoInstall(params)) {
    return 'nsis'
  }
  if (!params.isPackaged) {
    return 'none'
  }
  if (params.platform === 'win32') {
    const execDir = params.execPath ? path.dirname(params.execPath) : ''
    const checkWritable = params.isDirWritableFn ?? isDirectoryWritable
    if (execDir && checkWritable(execDir)) {
      return 'portable'
    }
    return 'download-only'
  }
  if (params.platform === 'darwin') {
    return 'download-only'
  }
  return 'none'
}

function loadDefaultAutoUpdater(): AutoUpdaterLike {
  // Lazy-require so unit tests in pure Node don't touch Electron internals unless needed
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('electron-updater') as { autoUpdater: AutoUpdaterLike }
  return mod.autoUpdater
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  return (err as { name?: unknown }).name === 'AbortError'
}

async function defaultPromptDialog(options: {
  parentWindow: BaseWindow | null
  version: string
  currentVersion: string
  releaseNotes: string | null
  canAutoInstall: boolean
  installMode: UpdateInstallMode
  language: AppLanguage
}): Promise<'update' | 'not-now' | 'skip'> {
  const t = (key: string, params?: Record<string, string | number>) =>
    translate(options.language, key, params)
  const canDownload = options.installMode !== 'none'
  const detailLines = [
    canDownload ? t('settings.update.promptDetailInstaller') : t('settings.update.promptDetailPortable'),
  ]
  if (options.releaseNotes) {
    detailLines.push('', t('settings.update.promptNotesPrefix'), options.releaseNotes)
  }

  const primaryLabel = canDownload
    ? t('settings.update.promptUpdateBtn')
    : t('settings.update.promptOpenPageBtn')
  const notNowLabel = t('settings.update.promptNotNowBtn')
  const skipLabel = t('settings.update.promptSkipBtn')

  const dialogOpts: Electron.MessageBoxOptions = {
    type: 'info',
    title: t('settings.update.promptTitle', { version: options.version }),
    message: t('settings.update.promptMessage', {
      nextVersion: options.version,
      currentVersion: options.currentVersion,
    }),
    detail: detailLines.join('\n'),
    buttons: [primaryLabel, notNowLabel, skipLabel],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  }

  const res =
    options.parentWindow && !options.parentWindow.isDestroyed()
      ? await dialog.showMessageBox(options.parentWindow, dialogOpts)
      : await dialog.showMessageBox(dialogOpts)

  if (res.response === 0) return 'update'
  if (res.response === 2) return 'skip'
  return 'not-now'
}

async function defaultConfirmInstallWithCacheRiskDialog(options: {
  parentWindow: BaseWindow | null
  risk: CacheDirRiskInfo
  language: AppLanguage
}): Promise<boolean> {
  const t = (key: string, params?: Record<string, string | number>) =>
    translate(options.language, key, params)
  const isPortableManaged = options.risk.kind === 'inside-portable-managed-dir'
  const dialogOpts: Electron.MessageBoxOptions = {
    type: 'warning',
    title: t(
      isPortableManaged
        ? 'settings.update.cacheRiskConfirmPortableTitle'
        : 'settings.update.cacheRiskConfirmTitle',
    ),
    message: t(
      isPortableManaged
        ? 'settings.update.cacheRiskConfirmPortableMessage'
        : 'settings.update.cacheRiskConfirmMessage',
    ),
    detail: t('settings.update.cacheRiskConfirmDetail', {
      installDir: options.risk.installDir,
      recommendedDir: options.risk.recommendedDir,
    }),
    buttons: [
      t('settings.update.cacheRiskConfirmCancelBtn'),
      t('settings.update.cacheRiskConfirmProceedBtn'),
    ],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  }
  const res =
    options.parentWindow && !options.parentWindow.isDestroyed()
      ? await dialog.showMessageBox(options.parentWindow, dialogOpts)
      : await dialog.showMessageBox(dialogOpts)
  return res.response === 1
}

export class UpdaterManager {
  private readonly currentVersion: string
  private readonly isPackaged: boolean
  private readonly platform: NodeJS.Platform
  private readonly arch: string
  private readonly execPath: string
  private readonly downloadsPath: string
  private readonly userDataPath: string
  private readonly customFeedUrl: string | null
  private readonly repoSlug: string
  private readonly repoUrl: string
  private readonly electronVersion: string | null
  private readonly patchRepoSlug: string | null
  private readonly patchRepoUrl: string | null
  private readonly patchTagPrefix: string
  private readonly githubApiBaseUrl: string
  private readonly extraAllowedDownloadOrigin: string | null
  private readonly canAutoInstall: boolean
  private readonly baseInstallMode: UpdateInstallMode
  private readonly getAutoCheckUpdates: () => boolean
  private readonly getIgnoredVersion: () => string | null
  private readonly setIgnoredVersion: (version: string | null) => void
  private readonly getLanguage: () => AppLanguage
  private readonly getParentWindow?: () => BaseWindow | null
  private readonly onStateChanged?: (state: UpdateStatusState) => void
  private readonly onBeforeInstallShutdown?: () => Promise<void>
  private readonly onAfterDetachedLaunch?: () => void
  private readonly openExternalFn: (url: string) => Promise<void>
  private readonly openPathFn: (targetPath: string) => Promise<string>
  private readonly showItemInFolderFn: (targetPath: string) => void
  private readonly copyTextFn: (text: string) => void
  private readonly showPromptDialogFn: NonNullable<UpdaterManagerOptions['showPromptDialogFn']>
  private readonly fetchFn: typeof fetch
  private readonly updaterAdapterFactory: () => AutoUpdaterLike
  private readonly fsExistsSyncFn: (p: string) => boolean
  private readonly isMacBundlePatchableFn: (appBundleDir: string, exeName: string) => boolean
  private readonly stagePortableZipFn: typeof stageWindowsPortableZip
  private readonly runPortableLayeredUpdateFn: typeof runPortableLayeredUpdate
  private readonly launchPortableSwapperFn: typeof launchWindowsPortableSwapper
  private readonly launchMacPortableSwapperFn: typeof launchMacPortableSwapper
  private readonly getCacheDirRisk?: () => CacheDirRiskInfo | null
  private readonly confirmInstallWithCacheRiskFn: NonNullable<
    UpdaterManagerOptions['confirmInstallWithCacheRiskFn']
  >

  private updater: AutoUpdaterLike | null = null
  private listenersBound = false
  private boundHandlers: Array<[string, (...args: unknown[]) => void]> = []
  private startupTimer: NodeJS.Timeout | null = null
  private disposed = false
  private lastCheckManual = false
  private promptInFlight = false
  private confirmingInstallRisk = false
  private installInProgress = false
  private releasePageUrl: string
  private downloadAbortController: AbortController | null = null
  /** Monotonic id of the active download; late events from older runs are ignored. */
  private downloadRun = 0
  private cancelledRun: number | null = null
  private activeDownloadCancel: (() => void) | null = null
  private stagedPortable: StagedPortableUpdate | null = null
  private portableFallbackAsset: UpdateReleaseAssetInfo | null = null
  private state: UpdateStatusState

  constructor(options: UpdaterManagerOptions) {
    this.currentVersion = normalizeVersionString(options.currentVersion) ?? '0.0.0'
    this.isPackaged = options.isPackaged ?? app?.isPackaged ?? false
    this.platform = options.platform ?? process.platform
    this.arch = options.arch ?? process.arch
    this.execPath = options.execPath ?? process.execPath ?? ''
    this.downloadsPath = options.downloadsPath ?? os.tmpdir()
    this.userDataPath = options.userDataPath ?? os.tmpdir()
    const rawCustomUrl = options.customFeedUrl ?? process.env.GBF_UPDATE_FEED_URL ?? null
    this.customFeedUrl = rawCustomUrl && rawCustomUrl.trim() ? rawCustomUrl.trim() : null
    this.repoSlug = options.repoSlug ?? APP_REPO_SLUG
    this.repoUrl = (options.repoUrl ?? APP_REPO_URL).replace(/\/+$/, '')
    this.electronVersion =
      options.electronVersion !== undefined
        ? options.electronVersion?.trim() || null
        : (process.versions?.electron ?? null)
    this.patchRepoSlug =
      options.patchRepoSlug === undefined
        ? APP_PATCH_REPO_SLUG
        : options.patchRepoSlug?.trim() || null
    if (options.patchRepoUrl !== undefined) {
      this.patchRepoUrl = options.patchRepoUrl?.trim().replace(/\/+$/, '') || null
    } else if (options.patchRepoSlug === undefined) {
      this.patchRepoUrl = APP_PATCH_REPO_URL
    } else {
      this.patchRepoUrl = this.patchRepoSlug ? `https://github.com/${this.patchRepoSlug}` : null
    }
    this.patchTagPrefix = options.patchTagPrefix ?? APP_PATCH_TAG_PREFIX
    this.githubApiBaseUrl = (options.githubApiBaseUrl ?? 'https://api.github.com').replace(
      /\/+$/,
      '',
    )
    this.extraAllowedDownloadOrigin = options.extraAllowedDownloadOrigin?.trim() || null
    this.releasePageUrl = `${this.repoUrl}/releases`

    this.fsExistsSyncFn = options.fsExistsSync ?? fs.existsSync
    this.canAutoInstall = detectCanAutoInstall({
      isPackaged: this.isPackaged,
      platform: this.platform,
      resourcesPath: options.resourcesPath ?? process.resourcesPath,
      execPath: this.execPath,
      customFeedUrl: this.customFeedUrl,
      fsExistsSync: this.fsExistsSyncFn,
      fsReaddirSync: options.fsReaddirSync,
    })
    this.baseInstallMode = detectUpdateInstallMode({
      isPackaged: this.isPackaged,
      platform: this.platform,
      resourcesPath: options.resourcesPath ?? process.resourcesPath,
      execPath: this.execPath,
      customFeedUrl: this.customFeedUrl,
      fsExistsSync: this.fsExistsSyncFn,
      fsReaddirSync: options.fsReaddirSync,
      isDirWritableFn: options.isDirWritableFn,
    })
    this.isMacBundlePatchableFn =
      options.isMacBundlePatchableFn ??
      ((appBundleDir, exeName) =>
        isMacAppBundlePatchable(appBundleDir, exeName, {
          ...(options.fsExistsSync ? { existsSyncFn: options.fsExistsSync } : {}),
          ...(options.isDirWritableFn ? { accessWritableFn: options.isDirWritableFn } : {}),
        }))

    this.getAutoCheckUpdates = options.getAutoCheckUpdates
    this.getIgnoredVersion = options.getIgnoredVersion
    this.setIgnoredVersion = options.setIgnoredVersion
    this.getLanguage = options.getLanguage
    this.getParentWindow = options.getParentWindow
    this.onStateChanged = options.onStateChanged
    this.onBeforeInstallShutdown = options.onBeforeInstallShutdown
    this.onAfterDetachedLaunch = options.onAfterDetachedLaunch
    this.openExternalFn = options.openExternalFn ?? ((url) => shell.openExternal(url))
    this.openPathFn = options.openPathFn ?? ((targetPath) => shell.openPath(targetPath))
    this.showItemInFolderFn =
      options.showItemInFolderFn ?? ((targetPath) => shell.showItemInFolder(targetPath))
    this.copyTextFn = options.copyTextFn ?? ((text) => clipboard.writeText(text))
    this.showPromptDialogFn = options.showPromptDialogFn ?? defaultPromptDialog
    this.fetchFn = options.fetchFn ?? fetch
    this.updaterAdapterFactory = options.updaterAdapter
      ? () => options.updaterAdapter!
      : loadDefaultAutoUpdater
    this.stagePortableZipFn = options.stagePortableZipFn ?? stageWindowsPortableZip
    this.runPortableLayeredUpdateFn =
      options.runPortableLayeredUpdateFn ?? runPortableLayeredUpdate
    this.launchPortableSwapperFn = options.launchPortableSwapperFn ?? launchWindowsPortableSwapper
    this.launchMacPortableSwapperFn = options.launchMacPortableSwapperFn ?? launchMacPortableSwapper
    this.getCacheDirRisk = options.getCacheDirRisk
    this.confirmInstallWithCacheRiskFn =
      options.confirmInstallWithCacheRiskFn ?? defaultConfirmInstallWithCacheRiskDialog

    this.state = {
      phase: 'idle',
      currentVersion: this.currentVersion,
      availableVersion: null,
      releaseDate: null,
      releaseNotes: null,
      progress: null,
      canAutoInstall: this.canAutoInstall,
      installMode: this.baseInstallMode,
      selectedAsset: null,
      availableAssets: [],
      platform: this.platform,
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      isPackaged: this.isPackaged,
      dismissed: false,
      lastCheckedAt: null,
      error: null,
    }

    this.clearStaleIgnoredVersion()
  }

  /**
   * Clears any persisted skipped version that is already reached or surpassed by currentVersion.
   */
  private clearStaleIgnoredVersion(): void {
    const ignored = normalizeVersionString(this.getIgnoredVersion())
    if (!ignored) return
    if (compareSemver(this.currentVersion, ignored) >= 0) {
      try {
        this.setIgnoredVersion(null)
      } catch {
        // Ignore persistence failures when settings storage is read-only
      }
    }
  }

  getState(): UpdateStatusState {
    return {
      ...this.state,
      progress: this.state.progress ? { ...this.state.progress } : null,
      selectedAsset: this.state.selectedAsset ? { ...this.state.selectedAsset } : null,
      availableAssets: this.state.availableAssets.map((a) => ({ ...a })),
    }
  }

  private setState(patch: Partial<UpdateStatusState>): UpdateStatusState {
    this.state = {
      ...this.state,
      ...patch,
    }
    const snapshot = this.getState()
    this.onStateChanged?.(snapshot)
    return snapshot
  }

  private effectiveExtraAllowedOrigin(): string | null {
    return this.customFeedUrl ?? this.extraAllowedDownloadOrigin
  }

  private hasLocalCompleteRuntime(): boolean {
    if (!this.execPath) return false
    const targetDir = path.dirname(this.execPath)
    const exeName = path.basename(this.execPath) || 'GBF Accelerator Browser.exe'
    return hasCompleteElectronRuntime(targetDir, exeName, this.fsExistsSyncFn)
  }

  private canPatchMacBundle(): boolean {
    if (
      !this.isPackaged ||
      this.platform !== 'darwin' ||
      (this.arch !== 'arm64' && this.arch !== 'x64' && this.arch !== 'universal') ||
      !this.execPath
    ) {
      return false
    }
    const bundleDir = resolveMacAppBundleDir(this.execPath)
    if (!bundleDir) return false
    const exeName = path.basename(this.execPath)
    return this.isMacBundlePatchableFn(bundleDir, exeName)
  }

  private pickSelectedAsset(assets: readonly UpdateReleaseAssetInfo[]): UpdateReleaseAssetInfo | null {
    return pickPreferredAsset(assets, {
      platform: this.platform,
      arch: this.arch,
      installMode: this.baseInstallMode,
      currentElectronVersion: this.electronVersion,
      hasCompleteRuntime: this.hasLocalCompleteRuntime(),
    })
  }

  /**
   * Resolves the archive SHA-256 from the release asset `digest` or the sibling
   * `SHA256SUMS.txt` asset. Returns null when neither is available or verifiable.
   */
  private async resolveAssetSha256(
    asset: UpdateReleaseAssetInfo,
    parentSignal?: AbortSignal,
  ): Promise<string | null> {
    if (asset.sha256) return asset.sha256
    if (parentSignal?.aborted) return null
    let sumsUrl: string
    try {
      sumsUrl = new URL('SHA256SUMS.txt', asset.url).toString()
    } catch {
      return null
    }
    const extraOrigin = this.effectiveExtraAllowedOrigin()
    if (!isTrustedGithubDownloadUrl(sumsUrl, extraOrigin)) return null
    const timeoutSignal = AbortSignal.timeout(10_000)
    const signal =
      parentSignal && typeof AbortSignal.any === 'function'
        ? AbortSignal.any([parentSignal, timeoutSignal])
        : (parentSignal ?? timeoutSignal)
    try {
      const resp = await fetchTrustedWithManualRedirects({
        url: sumsUrl,
        fetchFn: this.fetchFn,
        accept: 'text/plain',
        signal,
        validateFinalUrl: (hopUrl) => isTrustedGithubDownloadUrl(hopUrl, extraOrigin),
      })
      if (!resp.ok) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      const bytes = await readBoundedResponseBytes(resp, MAX_SHA256_SUMS_BYTES, signal)
      const text = bytes.toString('utf8')
      if (!text) return null
      return parseSha256SumsFile(text, path.basename(asset.name))
    } catch {
      return null
    }
  }

  private removePortableStaging(stagingDir: string): void {
    try {
      getRawFs().rmSync(stagingDir, { recursive: true, force: true })
    } catch {
      // Staging cleanup is best effort; a leftover directory is removed on the next update.
    }
  }

  private ensureAutoUpdater(): AutoUpdaterLike {
    if (!this.updater) {
      this.updater = this.updaterAdapterFactory()
      this.updater.autoDownload = false
      this.updater.autoInstallOnAppQuit = false
      this.updater.autoRunAppAfterInstall = true
      if (this.customFeedUrl) {
        this.updater.forceDevUpdateConfig = true
        this.updater.setFeedURL({ provider: 'generic', url: this.customFeedUrl })
      }
    }
    if (!this.listenersBound) {
      this.bindUpdaterEvents(this.updater)
      this.listenersBound = true
    }
    return this.updater
  }

  /** Whether the currently finishing run was explicitly cancelled by the user. */
  private isCancelledRun(): boolean {
    return this.cancelledRun !== null && this.cancelledRun === this.downloadRun
  }

  private clearCancelledRun(): void {
    this.cancelledRun = null
  }

  private bindUpdaterEvents(updater: AutoUpdaterLike): void {
    const onChecking = () => {
      if (this.disposed) return
      this.setState({
        phase: 'checking',
        error: null,
      })
    }
    const onAvailable = (info: { version?: unknown; releaseDate?: unknown; releaseNotes?: unknown }) => {
      if (this.disposed) return
      const nextVersion = normalizeVersionString(info?.version) ?? String(info?.version ?? '')
      const notes = normalizeReleaseNotes(info?.releaseNotes)
      const releaseDate = typeof info?.releaseDate === 'string' ? info.releaseDate : null
      this.releasePageUrl = nextVersion
        ? `${this.repoUrl}/releases/tag/v${nextVersion}`
        : `${this.repoUrl}/releases`

      void this.handleAvailableVersion({
        version: nextVersion,
        releaseDate,
        releaseNotes: notes,
        assets: [],
        manual: this.lastCheckManual,
      })
      if (!this.customFeedUrl && nextVersion) {
        void this.populateReleaseAssetsBestEffort(nextVersion)
      }
    }
    const onNotAvailable = () => {
      if (this.disposed) return
      this.resetReleaseAssetsState()
      this.portableFallbackAsset = null
      this.setState({
        phase: 'not-available',
        installMode: this.baseInstallMode,
        availableVersion: null,
        releaseDate: null,
        releaseNotes: null,
        progress: null,
        selectedAsset: null,
        availableAssets: [],
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        dismissed: false,
        lastCheckedAt: Date.now(),
        error: null,
      })
    }
    const onProgress = (info: {
      percent?: number
      transferred?: number
      total?: number
      bytesPerSecond?: number
    }) => {
      if (this.disposed || this.isCancelledRun()) return
      this.setState({
        phase: 'downloading',
        progress: {
          percent: Math.max(0, Math.min(100, Number(info?.percent ?? 0))),
          transferred: Number(info?.transferred ?? 0),
          total: Number(info?.total ?? 0),
          bytesPerSecond: Number(info?.bytesPerSecond ?? 0),
        },
        stageNote: null,
        error: null,
      })
    }
    const onDownloaded = (info: { version?: unknown }) => {
      if (this.disposed || this.isCancelledRun()) return
      const downloadedVer =
        normalizeVersionString(info?.version) ?? this.state.availableVersion ?? this.currentVersion
      this.setState({
        phase: 'downloaded',
        availableVersion: downloadedVer,
        progress: {
          percent: 100,
          transferred: this.state.progress?.total ?? 0,
          total: this.state.progress?.total ?? 0,
          bytesPerSecond: 0,
        },
        downloadedFilePath: null,
        canOpenDownloadedFile: false,
        stageNote: null,
        dismissed: false,
        error: null,
      })
    }
    const onError = (err: unknown) => {
      if (this.disposed || this.isCancelledRun()) return
      const msg = err instanceof Error ? err.message : String(err)
      this.setState({
        phase: 'error',
        stageNote: null,
        lastCheckedAt: Date.now(),
        error: msg,
      })
    }

    const pairs: Array<[string, (...args: unknown[]) => void]> = [
      ['checking-for-update', () => onChecking()],
      [
        'update-available',
        (info: unknown) =>
          onAvailable(
            (info && typeof info === 'object' ? info : {}) as {
              version?: unknown
              releaseDate?: unknown
              releaseNotes?: unknown
            },
          ),
      ],
      ['update-not-available', () => onNotAvailable()],
      [
        'download-progress',
        (info: unknown) =>
          onProgress(
            (info && typeof info === 'object' ? info : {}) as {
              percent?: number
              transferred?: number
              total?: number
              bytesPerSecond?: number
            },
          ),
      ],
      [
        'update-downloaded',
        (info: unknown) =>
          onDownloaded(
            (info && typeof info === 'object' ? info : {}) as {
              version?: unknown
            },
          ),
      ],
      ['error', (err: unknown) => onError(err)],
    ]
    for (const [event, handler] of pairs) {
      updater.on(event, handler)
      this.boundHandlers.push([event, handler])
    }
  }

  private resetReleaseAssetsState(): void {
    this.stagedPortable = null
  }

  private async populateReleaseAssetsBestEffort(version: string): Promise<void> {
    try {
      const tagName = `v${version}`
      const resp = await this.fetchFn(
        `${this.githubApiBaseUrl}/repos/${this.repoSlug}/releases/tags/${encodeURIComponent(tagName)}`,
        {
          cache: 'no-cache',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (this.disposed) return
      let rawAssets: unknown = null
      if (resp.ok) {
        const data = (await resp.json()) as { assets?: unknown }
        rawAssets = data.assets
      } else if (resp.status === 403 || resp.status === 429) {
        void resp.body?.cancel().catch(() => {})
        rawAssets = await this.fetchExpandedReleaseAssetsBestEffort(tagName)
      } else {
        void resp.body?.cancel().catch(() => {})
        return
      }
      if (this.disposed) return
      const assets = classifyReleaseAssets(rawAssets, this.effectiveExtraAllowedOrigin()).filter(
        (a) => !isPortableManifestAssetKind(a.kind),
      )
      if (assets.length === 0) return
      if (this.state.availableVersion !== version) return
      this.setState({
        availableAssets: assets,
        selectedAsset: this.pickSelectedAsset(assets),
      })
    } catch {
      // Best-effort metadata enrichment for NSIS direct link drawer
    }
  }

  /**
   * Probes the sibling assets repo directly via its deterministic `SHA256SUMS.txt` URL
   * (zero GitHub API quota, zero HTML parsing). Simultaneously confirms patch availability,
   * exact Electron version match, and locks the manifest SHA-256 digest.
   */
  private async fetchPortableManifestAssetBestEffort(
    latestVersion: string,
  ): Promise<UpdateReleaseAssetInfo | null> {
    if (
      this.disposed ||
      this.customFeedUrl ||
      !this.electronVersion ||
      !this.patchRepoSlug ||
      !this.patchRepoUrl
    ) {
      return null
    }

    let targetPlatform: 'win32' | 'darwin'
    let targetArch: 'x64' | 'universal'
    let manifestKind: 'win-portable-manifest' | 'mac-portable-manifest'
    if (
      this.platform === 'win32' &&
      this.baseInstallMode === 'portable' &&
      this.arch === 'x64'
    ) {
      if (!this.hasLocalCompleteRuntime()) {
        return null
      }
      targetPlatform = 'win32'
      targetArch = 'x64'
      manifestKind = 'win-portable-manifest'
    } else if (this.platform === 'darwin' && this.canPatchMacBundle()) {
      targetPlatform = 'darwin'
      targetArch = 'universal'
      manifestKind = 'mac-portable-manifest'
    } else {
      return null
    }

    const patchTagName = `${this.patchTagPrefix}${latestVersion}`
    const manifestFileName = getPortableManifestFileName(
      targetPlatform,
      targetArch,
      this.electronVersion,
    )
    const sumsUrl = `${this.patchRepoUrl}/releases/download/${encodeURIComponent(patchTagName)}/SHA256SUMS.txt`
    const manifestUrl = `${this.patchRepoUrl}/releases/download/${encodeURIComponent(patchTagName)}/${encodeURIComponent(manifestFileName)}`
    const extraOrigin = this.effectiveExtraAllowedOrigin()
    if (
      !isAllowedPatchAssetUrl(sumsUrl, this.patchRepoUrl, patchTagName, extraOrigin) ||
      !isAllowedPatchAssetUrl(manifestUrl, this.patchRepoUrl, patchTagName, extraOrigin)
    ) {
      return null
    }

    try {
      const signal = AbortSignal.timeout(8_000)
      const resp = await fetchTrustedWithManualRedirects({
        url: sumsUrl,
        fetchFn: this.fetchFn,
        accept: 'text/plain',
        signal,
        validateFinalUrl: (hopUrl) => isTrustedGithubDownloadUrl(hopUrl, extraOrigin),
      })
      if (this.disposed || !resp.ok) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      const bytes = await readBoundedResponseBytes(resp, MAX_SHA256_SUMS_BYTES, signal)
      if (this.disposed) return null
      const sha256 = parseSha256SumsFile(bytes.toString('utf8'), manifestFileName)
      if (!sha256) return null
      return {
        name: manifestFileName,
        url: manifestUrl,
        size: 0,
        sha256,
        kind: manifestKind,
        electronVersion: this.electronVersion,
      }
    } catch {
      return null
    }
  }

  private async handleAvailableVersion(params: {
    version: string
    releaseDate: string | null
    releaseNotes: string | null
    assets: UpdateReleaseAssetInfo[]
    manual: boolean
    preferredAssetOverride?: UpdateReleaseAssetInfo | null
    fallbackAsset?: UpdateReleaseAssetInfo | null
  }): Promise<void> {
    const ignored = normalizeVersionString(this.getIgnoredVersion())
    const shouldSuppressPrompt = !params.manual && Boolean(ignored && ignored === params.version)
    const selectedAsset = params.preferredAssetOverride ?? this.pickSelectedAsset(params.assets)
    const effectiveInstallMode: UpdateInstallMode = isPortableManifestAssetKind(selectedAsset?.kind)
      ? 'portable'
      : this.baseInstallMode
    this.resetReleaseAssetsState()
    this.portableFallbackAsset = params.fallbackAsset ?? null

    this.setState({
      phase: 'available',
      installMode: effectiveInstallMode,
      availableVersion: params.version,
      releaseDate: params.releaseDate,
      releaseNotes: params.releaseNotes,
      progress: null,
      selectedAsset,
      availableAssets: [...params.assets],
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      dismissed: shouldSuppressPrompt,
      lastCheckedAt: Date.now(),
      error: null,
    })

    if (shouldSuppressPrompt) {
      return
    }
    await this.promptUserForAvailableUpdate()
  }

  private async promptUserForAvailableUpdate(): Promise<void> {
    if (this.disposed || this.promptInFlight || this.state.phase !== 'available') return
    const version = this.state.availableVersion
    if (!version) return

    this.promptInFlight = true
    try {
      const choice = await this.showPromptDialogFn({
        parentWindow: this.getParentWindow?.() ?? null,
        version,
        currentVersion: this.currentVersion,
        releaseNotes: this.state.releaseNotes,
        canAutoInstall: this.canAutoInstall,
        installMode: this.state.installMode,
        language: this.getLanguage(),
      })
      if (this.disposed) return
      if (choice === 'handled') {
        return
      }
      if (choice === 'update') {
        if (this.canAutoInstall || this.state.selectedAsset) {
          await this.downloadUpdate()
        } else {
          await this.openDownloadPage()
        }
      } else if (choice === 'skip') {
        this.skipVersion(version)
      } else {
        this.dismissUpdate()
      }
    } finally {
      this.promptInFlight = false
    }
  }

  scheduleStartupCheck(delayMs = 5000): void {
    if (this.disposed || this.startupTimer) return
    if (!this.getAutoCheckUpdates()) return
    if (!this.isPackaged && !this.customFeedUrl) return

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null
      if (this.disposed || !this.getAutoCheckUpdates()) return
      void this.checkForUpdates({ manual: false })
    }, delayMs)
    this.startupTimer.unref?.()
  }

  async checkForUpdates(options?: { manual?: boolean }): Promise<UpdateStatusState> {
    if (this.disposed) return this.getState()
    this.clearStaleIgnoredVersion()
    const manual = options?.manual !== false
    if (
      this.state.phase === 'checking' ||
      this.state.phase === 'downloading' ||
      this.state.phase === 'downloaded'
    ) {
      return this.getState()
    }

    this.lastCheckManual = manual

    if (this.canAutoInstall) {
      const updater = this.ensureAutoUpdater()
      this.setState({
        phase: 'checking',
        error: null,
      })
      try {
        await updater.checkForUpdates()
      } catch (err) {
        if (this.getState().phase === 'checking') {
          this.setState({
            phase: 'error',
            lastCheckedAt: Date.now(),
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
      return this.getState()
    }

    return this.checkGithubReleaseFallback(manual)
  }

  private isAllowedGithubReleaseUrl(candidateUrl: string): boolean {
    return isAllowedGithubRepoUrl(candidateUrl, this.repoUrl, this.extraAllowedDownloadOrigin)
  }

  private isAllowedRepoOriginUrl(candidateUrl: string): boolean {
    if (!this.isAllowedGithubReleaseUrl(candidateUrl)) return false
    try {
      const parsed = new URL(candidateUrl)
      const repoParsed = new URL(this.repoUrl)
      return parsed.origin.toLowerCase() === repoParsed.origin.toLowerCase()
    } catch {
      return false
    }
  }

  private extractReleaseTagFromUrl(rawUrl: string): string | null {
    return extractReleaseTagFromRepoUrl(rawUrl, this.repoUrl)
  }

  private async fetchReleaseAtomMetadataBestEffort(
    tagName: string,
  ): Promise<{ publishedAt: string | null; bodyHtml: string | null } | null> {
    if (this.disposed || !tagName.trim()) return null
    try {
      const resp = await this.fetchFn(`${this.repoUrl}/releases.atom`, {
        cache: 'no-cache',
        headers: {
          Accept: 'application/atom+xml, application/xml, text/xml;q=0.9',
          'User-Agent': 'gbf-accelerator-browser-updater',
        },
        signal: AbortSignal.timeout(10_000),
      })
      if (this.disposed || !resp.ok) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      if (resp.url && !this.isAllowedRepoOriginUrl(resp.url)) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      const declaredLen = Number.parseInt(resp.headers.get('content-length') ?? '', 10)
      if (Number.isFinite(declaredLen) && declaredLen > MAX_WEB_METADATA_BYTES) {
        void resp.body?.cancel().catch(() => {})
        return null
      }
      const xml = await resp.text()
      if (this.disposed || !xml || xml.length > MAX_WEB_METADATA_BYTES) return null
      return parseGithubReleaseAtomEntry(xml, tagName, this.repoUrl)
    } catch {
      return null
    }
  }

  private async fetchExpandedReleaseAssetsBestEffort(
    tagName: string,
  ): Promise<GithubWebReleaseAssetRecord[]> {
    if (this.disposed || !tagName.trim()) return []
    try {
      const resp = await this.fetchFn(
        `${this.repoUrl}/releases/expanded_assets/${encodeURIComponent(tagName)}`,
        {
          cache: 'no-cache',
          headers: {
            Accept: 'text/html',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(10_000),
        },
      )
      if (this.disposed || !resp.ok) {
        void resp.body?.cancel().catch(() => {})
        return []
      }
      if (resp.url && !this.isAllowedRepoOriginUrl(resp.url)) {
        void resp.body?.cancel().catch(() => {})
        return []
      }
      const declaredLen = Number.parseInt(resp.headers.get('content-length') ?? '', 10)
      if (Number.isFinite(declaredLen) && declaredLen > MAX_WEB_METADATA_BYTES) {
        void resp.body?.cancel().catch(() => {})
        return []
      }
      const html = await resp.text()
      if (this.disposed || !html || html.length > MAX_WEB_METADATA_BYTES) return []
      return parseGithubExpandedAssetsHtml(html, this.repoUrl, tagName)
    } catch {
      return []
    }
  }

  private formatGithubHttpError(resp: Response): string {
    const remaining = resp.headers.get('x-ratelimit-remaining')?.trim()
    const retryAfterRaw = resp.headers.get('retry-after')?.trim() ?? ''
    const isRateLimited =
      resp.status === 429 || (resp.status === 403 && (remaining === '0' || Boolean(retryAfterRaw)))
    if (!isRateLimited) {
      return `HTTP ${resp.status}`
    }

    let resetDate: Date | null = null
    const resetHeader = resp.headers.get('x-ratelimit-reset')?.trim() ?? ''
    if (/^\d+$/.test(resetHeader)) {
      const epochSec = Number(resetHeader)
      if (Number.isSafeInteger(epochSec) && epochSec > 0) {
        const candidate = new Date(epochSec * 1000)
        if (Number.isFinite(candidate.getTime())) {
          resetDate = candidate
        }
      }
    }
    if (!resetDate && /^\d+$/.test(retryAfterRaw)) {
      const delaySec = Number(retryAfterRaw)
      if (Number.isSafeInteger(delaySec) && delaySec > 0) {
        const candidate = new Date(Date.now() + delaySec * 1000)
        if (Number.isFinite(candidate.getTime())) {
          resetDate = candidate
        }
      }
    }

    if (resetDate) {
      const resetAt = resetDate.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      return translate(this.getLanguage(), 'settings.update.rateLimitErrorWithReset', {
        status: resp.status,
        resetAt,
      })
    }
    return translate(this.getLanguage(), 'settings.update.rateLimitError', {
      status: resp.status,
    })
  }

  private async fetchLatestReleaseFromWebFallback(): Promise<{
    tag_name?: unknown
    published_at?: unknown
    body?: unknown
    html_url?: unknown
    assets?: unknown
  } | null> {
    if (this.disposed) return null
    try {
      const webResp = await this.fetchFn(`${this.repoUrl}/releases/latest`, {
        cache: 'no-cache',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'gbf-accelerator-browser-updater',
        },
        signal: AbortSignal.timeout(15_000),
      })
      if (this.disposed || !webResp.ok) {
        return null
      }

      try {
        const parsed = (await webResp.json()) as {
          tag_name?: unknown
          published_at?: unknown
          body?: unknown
          html_url?: unknown
        }
        if (this.disposed) return null
        if (parsed && typeof parsed === 'object' && normalizeVersionString(parsed.tag_name)) {
          return {
            tag_name: parsed.tag_name,
            published_at: parsed.published_at,
            body: parsed.body,
            html_url: parsed.html_url,
            assets: [],
          }
        }
      } catch {
        // Intermediary proxy may strip Accept header and return HTML; fall back to final URL tag.
      }

      const tagFromUrl = webResp.url ? this.extractReleaseTagFromUrl(webResp.url) : null
      if (!tagFromUrl) {
        return null
      }
      return {
        tag_name: tagFromUrl,
        html_url: webResp.url,
        assets: [],
      }
    } catch {
      return null
    }
  }

  private async checkGithubReleaseFallback(manual: boolean): Promise<UpdateStatusState> {
    this.setState({
      phase: 'checking',
      error: null,
    })

    try {
      const resp = await this.fetchFn(
        `${this.githubApiBaseUrl}/repos/${this.repoSlug}/releases/latest`,
        {
          cache: 'no-cache',
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'gbf-accelerator-browser-updater',
          },
          signal: AbortSignal.timeout(15_000),
        },
      )
      if (this.disposed) return this.getState()
      let data: {
        tag_name?: unknown
        published_at?: unknown
        body?: unknown
        html_url?: unknown
        assets?: unknown
      }
      let fromWebFallback = false
      if (resp.ok) {
        data = (await resp.json()) as typeof data
        if (this.disposed) return this.getState()
      } else if (resp.status === 403 || resp.status === 429) {
        void resp.body?.cancel().catch(() => {})
        const webData = await this.fetchLatestReleaseFromWebFallback()
        if (this.disposed) return this.getState()
        if (!webData) {
          throw new Error(this.formatGithubHttpError(resp))
        }
        data = webData
        fromWebFallback = true
      } else {
        throw new Error(`HTTP ${resp.status}`)
      }
      const rawTagName =
        typeof data.tag_name === 'string' && data.tag_name.trim() ? data.tag_name.trim() : ''
      const latestVersion = normalizeVersionString(rawTagName || data.tag_name)
      if (!latestVersion) {
        throw new Error('Release tag_name missing')
      }
      const effectiveTagName = rawTagName || `v${latestVersion}`
      const fallbackPageUrl = `${this.repoUrl}/releases/tag/v${latestVersion}`
      if (typeof data.html_url === 'string' && data.html_url.trim()) {
        const candidateUrl = data.html_url.trim()
        this.releasePageUrl = this.isAllowedGithubReleaseUrl(candidateUrl)
          ? new URL(candidateUrl).toString()
          : fallbackPageUrl
      } else {
        this.releasePageUrl = fallbackPageUrl
      }

      if (compareSemver(latestVersion, this.currentVersion) > 0) {
        if (fromWebFallback) {
          const hasPublishedAt = typeof data.published_at === 'string' && Boolean(data.published_at.trim())
          const hasBody = typeof data.body === 'string' && Boolean(data.body.trim())
          const hasAssets = Array.isArray(data.assets) && data.assets.length > 0
          const [atomMeta, expandedAssets] = await Promise.all([
            !hasPublishedAt || !hasBody
              ? this.fetchReleaseAtomMetadataBestEffort(effectiveTagName)
              : Promise.resolve(null),
            !hasAssets
              ? this.fetchExpandedReleaseAssetsBestEffort(effectiveTagName)
              : Promise.resolve([]),
          ])
          if (this.disposed) return this.getState()
          if (!hasPublishedAt && atomMeta?.publishedAt) {
            data.published_at = atomMeta.publishedAt
          }
          if (!hasBody && atomMeta?.bodyHtml) {
            data.body = atomMeta.bodyHtml
          }
          if (!hasAssets && expandedAssets.length > 0) {
            data.assets = expandedAssets
          }
        }
        const fullAssets = classifyReleaseAssets(
          data.assets,
          this.effectiveExtraAllowedOrigin(),
        ).filter((a) => !isPortableManifestAssetKind(a.kind))
        const manifestAsset = await this.fetchPortableManifestAssetBestEffort(latestVersion)
        if (this.disposed) return this.getState()
        const fallbackAsset = manifestAsset
          ? this.platform === 'darwin'
            ? pickPreferredAsset(fullAssets, {
                platform: 'darwin',
                arch: this.arch,
                installMode: 'download-only',
              })
            : (fullAssets.find((a) => a.kind === 'win-zip') ?? null)
          : null
        await this.handleAvailableVersion({
          version: latestVersion,
          releaseDate: typeof data.published_at === 'string' ? data.published_at : null,
          releaseNotes: normalizeReleaseNotes(data.body),
          assets: fullAssets,
          manual,
          preferredAssetOverride: manifestAsset,
          fallbackAsset,
        })
      } else {
        this.resetReleaseAssetsState()
        this.portableFallbackAsset = null
        this.setState({
          phase: 'not-available',
          installMode: this.baseInstallMode,
          availableVersion: null,
          releaseDate: null,
          releaseNotes: null,
          progress: null,
          selectedAsset: null,
          availableAssets: [],
          downloadedFilePath: null,
          canOpenDownloadedFile: false,
          stageNote: null,
          dismissed: false,
          lastCheckedAt: Date.now(),
          error: null,
        })
      }
    } catch (err) {
      if (this.disposed) return this.getState()
      this.setState({
        phase: 'error',
        stageNote: null,
        lastCheckedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      })
    }

    return this.getState()
  }

  private async downloadAndStagePortableLayers(
    manifestAsset: UpdateReleaseAssetInfo,
    controller: AbortController,
    stagingDir: string,
  ): Promise<void> {
    const version = this.state.availableVersion
    if (!version || !this.electronVersion || !this.patchRepoUrl) {
      throw new Error('Portable patch metadata is unavailable')
    }
    const isAborted = () =>
      this.disposed || this.downloadAbortController !== controller || controller.signal.aborted
    const res = await this.runPortableLayeredUpdateFn({
      manifestAsset,
      availableVersion: version,
      electronVersion: this.electronVersion,
      targetPlatform: this.platform === 'darwin' ? 'darwin' : 'win32',
      patchRepoUrl: this.patchRepoUrl,
      patchTagPrefix: this.patchTagPrefix,
      extraAllowedOrigin: this.effectiveExtraAllowedOrigin(),
      execPath: this.execPath,
      stagingDir,
      maxManifestBytes: MAX_WEB_METADATA_BYTES,
      fetchFn: this.fetchFn,
      signal: controller.signal,
      resolveAssetSha256: (asset, signal) => this.resolveAssetSha256(asset, signal),
      isAborted,
      onStage: (stageNote, progress) => {
        if (isAborted()) return
        this.setState({ phase: 'downloading', stageNote, progress, error: null })
      },
      onProgress: (progress) => {
        if (isAborted()) return
        this.setState({ phase: 'downloading', stageNote: null, progress, error: null })
      },
    })
    this.stagedPortable = res.staged
    this.setState({
      phase: 'downloaded',
      progress: {
        percent: 100,
        transferred: res.totalBytes,
        total: res.totalBytes,
        bytesPerSecond: 0,
      },
      downloadedFilePath: res.downloadedFilePath,
      canOpenDownloadedFile: false,
      stageNote: null,
      dismissed: false,
      error: null,
    })
  }

  private async downloadAndStagePortableFullZip(
    asset: UpdateReleaseAssetInfo,
    controller: AbortController,
    stagingDir: string,
    isPortableSelfUpdate: boolean,
    destPath: string,
  ): Promise<void> {
    const isAborted = () =>
      this.disposed || this.downloadAbortController !== controller || controller.signal.aborted
    const res = await runPortableFullZipUpdate({
      asset,
      extraAllowedOrigin: this.effectiveExtraAllowedOrigin(),
      execPath: this.execPath,
      stagingDir,
      destPath,
      isPortableSelfUpdate,
      fetchFn: this.fetchFn,
      signal: controller.signal,
      stagePortableZipFn: this.stagePortableZipFn,
      resolveAssetSha256: (targetAsset, signal) => this.resolveAssetSha256(targetAsset, signal),
      isAborted,
      onStage: (stageNote, progress) => {
        if (isAborted()) return
        this.setState({ phase: 'downloading', stageNote, progress, error: null })
      },
      onProgress: (progress) => {
        if (isAborted()) return
        this.setState({ phase: 'downloading', progress, error: null })
      },
    })
    if (res.staged) {
      this.stagedPortable = res.staged
    }
    this.setState({
      phase: 'downloaded',
      progress: {
        percent: 100,
        transferred: res.totalBytes,
        total: res.totalBytes,
        bytesPerSecond: 0,
      },
      downloadedFilePath: res.downloadedFilePath,
      canOpenDownloadedFile: this.state.installMode === 'download-only',
      stageNote: null,
      dismissed: false,
      error: null,
    })
  }

  async downloadUpdate(): Promise<UpdateStatusState> {
    if (this.disposed) return this.getState()
    if (this.state.phase === 'downloading' || this.state.phase === 'downloaded') {
      return this.getState()
    }
    if (!this.state.availableVersion) {
      return this.getState()
    }

    if (this.canAutoInstall) {
      const updater = this.ensureAutoUpdater()
      this.setState({
        phase: 'downloading',
        dismissed: false,
        stageNote: null,
        progress: this.state.progress ?? {
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
        },
        error: null,
      })

      this.downloadRun += 1
      this.clearCancelledRun()
      const token = updater.createCancellationToken?.()
      let cancelledLocally = false
      this.activeDownloadCancel = () => {
        cancelledLocally = true
        // electron-updater's CancellationToken exposes `cancel()`; anything else is ignored.
        const maybeCancel = token as { cancel?: () => void } | undefined
        try {
          maybeCancel?.cancel?.()
        } catch {
          // Ignore cancellation errors from the adapter
        }
      }
      try {
        await updater.downloadUpdate(token)
      } catch (err) {
        if (!cancelledLocally && !this.isCancelledRun()) {
          this.setState({
            phase: 'error',
            stageNote: null,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      } finally {
        if (this.activeDownloadCancel) this.activeDownloadCancel = null
      }
      return this.getState()
    }

    const asset = this.state.selectedAsset
    if (!asset) {
      await this.openDownloadPage()
      return this.getState()
    }

    const isPortableSelfUpdate = this.state.installMode === 'portable'
    const isManifestAsset = isPortableManifestAssetKind(asset.kind)
    const extraOrigin = this.effectiveExtraAllowedOrigin()
    if (!isManifestAsset && !isTrustedGithubDownloadUrl(asset.url, extraOrigin)) {
      return this.setState({
        phase: 'error',
        stageNote: null,
        error: 'Untrusted release asset download URL',
      })
    }

    const stagingDir = path.join(this.userDataPath || os.tmpdir(), '_update_staging')
    const destPath = isPortableSelfUpdate
      ? path.join(stagingDir, path.basename(asset.name))
      : allocateUniqueFilePath(
          this.downloadsPath || os.tmpdir(),
          path.basename(asset.name),
          this.fsExistsSyncFn,
        )

    // Advance the run generation and move to `downloading` before any async work (including
    // SHA256SUMS.txt resolution) so duplicate clicks cannot re-enter and a prior cancel never
    // masks a real error on a retry.
    this.downloadRun += 1
    this.clearCancelledRun()
    const controller = new AbortController()
    this.downloadAbortController = controller
    this.resetReleaseAssetsState()

    this.setState({
      phase: 'downloading',
      dismissed: false,
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      progress: {
        percent: 0,
        transferred: 0,
        total: asset.size,
        bytesPerSecond: 0,
      },
      error: null,
    })

    try {
      if (isPortableSelfUpdate && isManifestAsset) {
        try {
          await this.downloadAndStagePortableLayers(asset, controller, stagingDir)
          return this.getState()
        } catch (patchErr) {
          this.stagedPortable = null
          this.removePortableStaging(stagingDir)
          if (this.disposed || this.downloadAbortController !== controller) {
            return this.getState()
          }
          if (
            isAbortError(patchErr) ||
            controller.signal.aborted ||
            this.isCancelledRun() ||
            !this.portableFallbackAsset
          ) {
            throw patchErr
          }
          const fallbackAsset = this.portableFallbackAsset
          this.portableFallbackAsset = null
          if (this.platform === 'darwin') {
            const fallbackDestPath = allocateUniqueFilePath(
              this.downloadsPath || os.tmpdir(),
              path.basename(fallbackAsset.name),
              this.fsExistsSyncFn,
            )
            this.setState({
              phase: 'downloading',
              installMode: 'download-only',
              selectedAsset: fallbackAsset,
              dismissed: false,
              downloadedFilePath: null,
              canOpenDownloadedFile: false,
              stageNote: null,
              progress: {
                percent: 0,
                transferred: 0,
                total: fallbackAsset.size,
                bytesPerSecond: 0,
              },
              error: null,
            })
            await this.downloadAndStagePortableFullZip(
              fallbackAsset,
              controller,
              stagingDir,
              false,
              fallbackDestPath,
            )
            return this.getState()
          }
          this.setState({
            phase: 'downloading',
            selectedAsset: fallbackAsset,
            dismissed: false,
            downloadedFilePath: null,
            canOpenDownloadedFile: false,
            stageNote: null,
            progress: {
              percent: 0,
              transferred: 0,
              total: fallbackAsset.size,
              bytesPerSecond: 0,
            },
            error: null,
          })
          await this.downloadAndStagePortableFullZip(
            fallbackAsset,
            controller,
            stagingDir,
            true,
            path.join(stagingDir, path.basename(fallbackAsset.name)),
          )
          return this.getState()
        }
      }

      await this.downloadAndStagePortableFullZip(
        asset,
        controller,
        stagingDir,
        isPortableSelfUpdate,
        destPath,
      )
    } catch (err) {
      if (isPortableSelfUpdate) {
        this.stagedPortable = null
        this.removePortableStaging(stagingDir)
      }
      if (this.disposed || this.downloadAbortController !== controller) return this.getState()
      if (isAbortError(err) || controller.signal.aborted || this.isCancelledRun()) {
        this.setState({
          phase: 'available',
          progress: null,
          stageNote: null,
          error: null,
        })
      } else {
        this.setState({
          phase: 'error',
          stageNote: null,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    } finally {
      if (this.downloadAbortController === controller) {
        this.downloadAbortController = null
      }
    }

    return this.getState()
  }

  cancelDownload(): UpdateStatusState {
    if (this.disposed || this.state.phase !== 'downloading') {
      return this.getState()
    }
    // Invalidate the current run so late `download-progress` / `update-downloaded` events from
    // electron-updater cannot resurrect a cancelled download.
    this.cancelledRun = this.downloadRun
    const activeCancel = this.activeDownloadCancel
    this.activeDownloadCancel = null
    try {
      activeCancel?.()
    } catch {
      // Cancellation is best effort; the generation guard above is authoritative.
    }
    if (this.downloadAbortController) {
      this.downloadAbortController.abort()
      this.downloadAbortController = null
    }
    if (this.state.installMode === 'portable') {
      this.stagedPortable = null
      this.removePortableStaging(path.join(this.userDataPath || os.tmpdir(), '_update_staging'))
    }
    return this.setState({
      phase: 'available',
      progress: null,
      stageNote: null,
      error: null,
    })
  }

  private async confirmCacheDirRiskBeforeInstall(
    expectedKind: CacheDirRiskInfo['kind'],
  ): Promise<boolean> {
    if (this.confirmingInstallRisk) {
      return false
    }
    const cacheRisk = this.getCacheDirRisk?.() ?? null
    if (cacheRisk?.kind !== expectedKind) {
      return true
    }
    this.confirmingInstallRisk = true
    let proceed = false
    try {
      proceed = await this.confirmInstallWithCacheRiskFn({
        parentWindow: this.getParentWindow?.() ?? null,
        risk: cacheRisk,
        language: this.getLanguage(),
      })
    } finally {
      this.confirmingInstallRisk = false
    }
    return proceed && !this.disposed
  }

  async installUpdate(): Promise<{ ok: boolean; error?: string }> {
    if (this.disposed) return { ok: false, error: 'Updater disposed' }
    if (this.installInProgress) return { ok: false, error: 'Install already in progress' }
    if (this.state.phase !== 'downloaded') {
      return { ok: false, error: 'Update has not finished downloading' }
    }

    if (this.state.installMode === 'download-only') {
      return this.openDownloadedFile()
    }

    if (this.state.installMode === 'portable') {
      const staged = this.stagedPortable
      if (!staged) {
        return { ok: false, error: 'Portable staging directory unavailable' }
      }
      if (!(await this.confirmCacheDirRiskBeforeInstall('inside-portable-managed-dir'))) {
        return { ok: false }
      }
      this.installInProgress = true
      let tornDown = false
      try {
        if (staged.platform === 'darwin') {
          if (!staged.appVersion || !staged.engineRelPath || !staged.asarHeaderSha256) {
            throw new Error('macOS portable update metadata is incomplete')
          }
          if (!REQUIRED_MAC_HOST_TOOLS.every((toolPath) => this.fsExistsSyncFn(toolPath))) {
            throw new Error('Required macOS system tools for in-place update are missing')
          }
          const macSwapperOpts = {
            pid: process.pid,
            appBundleDir: staged.targetDir,
            stagedResourcesDir: path.posix.join(staged.unpackedDir, 'resources'),
            stagingDir: staged.stagingDir,
            exeName: staged.exeName,
            engineRelPath: staged.engineRelPath,
            appVersion: staged.appVersion,
            asarHeaderSha256: staged.asarHeaderSha256,
          }
          validateMacSwapperOptions(macSwapperOpts)
          await this.onBeforeInstallShutdown?.()
          tornDown = true
          this.launchMacPortableSwapperFn(macSwapperOpts)
          this.onAfterDetachedLaunch?.()
          return { ok: true }
        }
        // Validate every swapper input while the app is still alive: a bad path must not
        // surface only after windows have been torn down.
        buildWindowsPortableSwapScript({
          pid: process.pid,
          targetDir: staged.targetDir,
          unpackedDir: staged.unpackedDir,
          stagingDir: staged.stagingDir,
          exeName: staged.exeName,
          patchMode: staged.patchMode,
        })
        await this.onBeforeInstallShutdown?.()
        tornDown = true
        this.launchPortableSwapperFn({
          pid: process.pid,
          targetDir: staged.targetDir,
          unpackedDir: staged.unpackedDir,
          stagingDir: staged.stagingDir,
          exeName: staged.exeName,
          patchMode: staged.patchMode,
        })
        this.onAfterDetachedLaunch?.()
        return { ok: true }
      } catch (err) {
        this.installInProgress = false
        const msg = err instanceof Error ? err.message : String(err)
        this.setState({ phase: 'error', error: msg })
        if (tornDown) this.showPostShutdownError(msg)
        return { ok: false, error: msg }
      }
    }

    if (!this.canAutoInstall) {
      return this.openDownloadPage()
    }

    if (!(await this.confirmCacheDirRiskBeforeInstall('inside-nsis-install-dir'))) {
      return { ok: false }
    }

    this.installInProgress = true
    let tornDown = false
    try {
      await this.onBeforeInstallShutdown?.()
      tornDown = true
      const updater = this.ensureAutoUpdater()
      updater.quitAndInstall(false, true)
      return { ok: true }
    } catch (err) {
      this.installInProgress = false
      const msg = err instanceof Error ? err.message : String(err)
      this.setState({
        phase: 'error',
        error: msg,
      })
      // Windows are gone at this point, so a dialog is the only way to surface the failure.
      if (tornDown) this.showPostShutdownError(msg)
      return { ok: false, error: msg }
    }
  }

  private showPostShutdownError(message: string): void {
    try {
      dialog.showErrorBox('GBF Accelerator Browser', message)
    } catch {
      // Dialog availability differs in headless/unit environments.
    }
  }

  async openDownloadedFile(): Promise<{ ok: boolean; error?: string }> {
    const target = this.state.downloadedFilePath
    if (!target || !this.fsExistsSyncFn(target)) {
      return { ok: false, error: 'Downloaded file not found' }
    }
    try {
      const errMsg = await this.openPathFn(target)
      if (errMsg) {
        return { ok: false, error: errMsg }
      }
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  revealDownloadedFile(): { ok: boolean; error?: string } {
    const target = this.state.downloadedFilePath
    if (!target || !this.fsExistsSyncFn(target)) {
      return { ok: false, error: 'Downloaded file not found' }
    }
    try {
      this.showItemInFolderFn(target)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  getAssetDownloadUrl(rawAssetUrl?: string): { ok: boolean; url?: string; error?: string } {
    const explicitUrl = rawAssetUrl?.trim() || ''
    const defaultAssetUrl = isPortableManifestAssetKind(this.state.selectedAsset?.kind)
      ? this.portableFallbackAsset?.url || ''
      : this.state.selectedAsset?.url || ''
    const candidate = explicitUrl || defaultAssetUrl
    if (!candidate) {
      return { ok: true, url: this.releasePageUrl }
    }
    if (!isTrustedGithubDownloadUrl(candidate, this.effectiveExtraAllowedOrigin())) {
      return { ok: false, error: 'Untrusted release asset download URL' }
    }
    return { ok: true, url: candidate }
  }

  copyAssetDownloadUrl(rawAssetUrl?: string): { ok: boolean; url?: string; error?: string } {
    const resolved = this.getAssetDownloadUrl(rawAssetUrl)
    if (!resolved.ok || !resolved.url) {
      return resolved
    }
    try {
      this.copyTextFn(resolved.url)
      return { ok: true, url: resolved.url }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async openAssetDownloadUrl(rawAssetUrl?: string): Promise<{ ok: boolean; error?: string }> {
    const resolved = this.getAssetDownloadUrl(rawAssetUrl)
    if (!resolved.ok || !resolved.url) {
      return { ok: false, error: resolved.error }
    }
    try {
      await this.openExternalFn(resolved.url)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  dismissUpdate(): UpdateStatusState {
    return this.setState({
      dismissed: true,
    })
  }

  skipVersion(version?: string | null): UpdateStatusState {
    const target = normalizeVersionString(version ?? this.state.availableVersion)
    if (target && compareSemver(target, this.currentVersion) > 0) {
      this.setIgnoredVersion(target)
    } else {
      this.clearStaleIgnoredVersion()
    }
    return this.setState({
      dismissed: true,
    })
  }

  async openDownloadPage(): Promise<{ ok: boolean; error?: string }> {
    try {
      await this.openExternalFn(this.releasePageUrl)
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.downloadAbortController) {
      this.downloadAbortController.abort()
      this.downloadAbortController = null
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer)
      this.startupTimer = null
    }
    if (this.updater?.removeListener) {
      for (const [event, handler] of this.boundHandlers) {
        this.updater.removeListener(event, handler)
      }
    }
    this.boundHandlers = []
    this.activeDownloadCancel = null
    this.stagedPortable = null
    this.portableFallbackAsset = null
    this.removePortableStaging(path.join(this.userDataPath || os.tmpdir(), '_update_staging'))
  }
}
