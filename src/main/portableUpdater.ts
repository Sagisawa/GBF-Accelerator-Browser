import crypto from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  PortableLayerKey,
  PortableManifestArch,
  PortableManifestExtraResource,
  PortableManifestLayerInfo,
  PortableManifestPlatform,
  PortableUpdateManifest,
  UpdateInstallMode,
  UpdateProgressInfo,
  UpdateReleaseAssetInfo,
  UpdateReleaseAssetKind,
} from '@shared/types'
import {
  EMPTY_SHA256,
  MAX_ASAR_HEADER_BYTES,
  WINDOWS_PORTABLE_ENGINE_BINARIES,
  decodeStrictBase64,
  isEngineBinaryFileName,
  parseAsarHeaderJson,
  type DecodedManifestAsar,
} from './asarArchive'
import {
  MAC_PORTABLE_ENGINE_BINARIES,
  inspectZipCentralDirectory,
  isPlainObject,
} from '../../scripts/lib/portable-archive-core.mjs'
import { getRawFs } from './rawFs'

export { MAC_PORTABLE_ENGINE_BINARIES, WINDOWS_PORTABLE_ENGINE_BINARIES }

export type WindowsPortablePatchMode = 'full' | 'resources-only'

const PORTABLE_MANIFEST_WIN_RE =
  /^portable-manifest-electron(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)\.json$/i
const PORTABLE_MANIFEST_MAC_RE =
  /^portable-manifest-darwin-universal-electron(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)\.json$/i
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const SINGLE_SEGMENT_ZIP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.zip$/i
const VALID_LAYER_KEYS = new Set<PortableLayerKey>([
  'code',
  'fonts',
  'deps',
  'engine',
  'static',
])
const REQUIRED_ELECTRON_RUNTIME_FILES = [
  'resources.pak',
  'chrome_100_percent.pak',
  'v8_context_snapshot.bin',
  'icudtl.dat',
  'ffmpeg.dll',
  path.join('locales', 'en-US.pak'),
] as const

const execFileAsync = promisify(execFile)

const TRUSTED_GITHUB_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
])

const IGNORED_ASSET_SUFFIXES = ['.blockmap', '.yml', '.yaml', '.txt', '.sha256', '.sig', '.asc']

export interface ExecFileFn {
  (
    file: string,
    args: readonly string[],
    options?: {
      windowsHide?: boolean
      timeout?: number
      signal?: AbortSignal
      env?: NodeJS.ProcessEnv
    },
  ): Promise<{ stdout: string; stderr: string }>
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options?: {
    windowsHide?: boolean
    timeout?: number
    signal?: AbortSignal
    env?: NodeJS.ProcessEnv
  },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(file, [...args], {
    windowsHide: options?.windowsHide ?? true,
    timeout: options?.timeout ?? 120_000,
    encoding: 'utf8',
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(options?.env ? { env: options.env } : {}),
  })
}

export function isLocalLoopbackHttpUrl(parsed: URL): boolean {
  return (
    parsed.protocol === 'http:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
  )
}

/**
 * Parses an explicitly configured update feed (e.g. `GBF_UPDATE_FEED_URL`) into a URL that may be
 * trusted as an extra download origin. Only http/https feeds qualify; anything else (file:, data:,
 * app:, ...) never widens the trusted origin set.
 */
function parseTrustedExtraOrigin(raw: string | null | undefined): URL | null {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    return parsed
  } catch {
    return null
  }
}

export function isTrustedGithubDownloadUrl(
  rawUrl: string,
  extraAllowedOrigin?: string | null,
): boolean {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false
  try {
    const parsed = new URL(rawUrl.trim())
    const extraOrigin = parseTrustedExtraOrigin(extraAllowedOrigin)
    if (extraOrigin) {
      if (parsed.origin === extraOrigin.origin) return true
      // Loopback http assets are only trusted while a loopback feed is configured, so a local test
      // server may still host the release JSON and the archive on different ports. Without an
      // explicit feed (production GitHub users) loopback URLs are always rejected.
      if (isLocalLoopbackHttpUrl(extraOrigin) && isLocalLoopbackHttpUrl(parsed)) return true
    }
    return (
      parsed.protocol === 'https:' &&
      TRUSTED_GITHUB_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase())
    )
  } catch {
    return false
  }
}

export function isPortableManifestAssetKind(
  kind: UpdateReleaseAssetKind | null | undefined,
): kind is 'win-portable-manifest' | 'mac-portable-manifest' {
  return kind === 'win-portable-manifest' || kind === 'mac-portable-manifest'
}

export interface ParsedPortableManifestMeta {
  platform: PortableManifestPlatform
  arch: PortableManifestArch
  electronVersion: string
  kind: 'win-portable-manifest' | 'mac-portable-manifest'
}

/** Parses platform, architecture, and Electron version from a portable manifest filename. */
export function parsePortableManifestMeta(name: string): ParsedPortableManifestMeta | null {
  const trimmed = name.trim()
  const winMatch = PORTABLE_MANIFEST_WIN_RE.exec(trimmed)
  if (winMatch) {
    return {
      platform: 'win32',
      arch: 'x64',
      electronVersion: winMatch[1],
      kind: 'win-portable-manifest',
    }
  }
  const macMatch = PORTABLE_MANIFEST_MAC_RE.exec(trimmed)
  if (macMatch) {
    return {
      platform: 'darwin',
      arch: 'universal',
      electronVersion: macMatch[1],
      kind: 'mac-portable-manifest',
    }
  }
  return null
}

/** Extracts the Electron version encoded in a portable manifest filename, if valid. */
export function parsePortableManifestElectronVersion(name: string): string | null {
  return parsePortableManifestMeta(name)?.electronVersion ?? null
}

/**
 * Validates the initial URL of a cross-repo patch asset (manifest or layer `.zip`).
 * HTTP redirect hops are still checked separately by `isTrustedGithubDownloadUrl()`.
 */
export function isAllowedPatchAssetUrl(
  rawUrl: string,
  patchRepoUrl: string,
  patchTagName: string,
  extraAllowedOrigin?: string | null,
): boolean {
  if (!patchRepoUrl || !patchTagName) return false
  if (!isTrustedGithubDownloadUrl(rawUrl, extraAllowedOrigin)) return false
  let parsed: URL
  let repoParsed: URL
  try {
    parsed = new URL(rawUrl.trim())
    repoParsed = new URL(patchRepoUrl.trim())
  } catch {
    return false
  }
  if (parsed.origin.toLowerCase() !== repoParsed.origin.toLowerCase()) return false
  if (parsed.search || parsed.hash) return false
  const repoBasePath = repoParsed.pathname.replace(/\/+$/, '').toLowerCase()
  const downloadPrefix = `${repoBasePath}/releases/download/`
  if (!parsed.pathname.toLowerCase().startsWith(downloadPrefix)) return false
  const remainder = parsed.pathname.slice(downloadPrefix.length)
  const segments = remainder.split('/')
  if (segments.length !== 2 || !segments[0] || !segments[1]) return false
  let decodedTag: string
  let decodedFile: string
  try {
    decodedTag = decodeURIComponent(segments[0])
    decodedFile = decodeURIComponent(segments[1]).trim()
  } catch {
    return false
  }
  if (decodedTag !== patchTagName) return false
  if (
    !decodedFile ||
    decodedFile === '.' ||
    decodedFile === '..' ||
    decodedFile.includes('/') ||
    decodedFile.includes('\\') ||
    /[\0\r\n]/.test(decodedFile)
  ) {
    return false
  }
  return true
}

/** Verifies the local portable installation has the core Electron runtime files before patching. */
export function hasCompleteElectronRuntime(
  targetDir: string,
  exeName: string,
  existsSyncFn: (p: string) => boolean = fs.existsSync,
): boolean {
  if (!targetDir || !exeName) return false
  if (!existsSyncFn(path.join(targetDir, exeName))) return false
  return REQUIRED_ELECTRON_RUNTIME_FILES.every((rel) => existsSyncFn(path.join(targetDir, rel)))
}

function isSafePosixRelativePath(relPath: string): boolean {
  if (!relPath || relPath.startsWith('/') || /[\0\r\n\\]/.test(relPath)) return false
  if (/^[A-Za-z]:/.test(relPath)) return false
  const segments = relPath.split('/')
  return segments.every((seg) => seg.length > 0 && seg !== '.' && seg !== '..')
}

function isReservedExtraResourcePath(
  posixRelPath: string,
  platform: PortableManifestPlatform = 'win32',
): boolean {
  const lower = posixRelPath.toLowerCase()
  const base = path.posix.basename(lower)
  if (
    lower === 'app.asar' ||
    lower === 'app-update.yml' ||
    lower.startsWith('app.asar.unpacked/') ||
    base === 'elevate.exe' ||
    base === '.engine-meta.json'
  ) {
    return true
  }
  if (platform === 'darwin') {
    if (base === '.ds_store') return true
    if (
      lower
        .split('/')
        .some(
          (seg) =>
            seg.endsWith('.app') || seg.endsWith('.framework') || seg.endsWith('.lproj'),
        )
    ) {
      return true
    }
  }
  return false
}

/**
 * Validates a downloaded portable update manifest and returns both the normalized manifest
 * and its pre-parsed ASAR header so downstream planning/rebuilding avoid redundant Base64
 * decoding and JSON parsing. Throws on any anomaly (fail-closed).
 */
export function parseAndValidatePortableManifest(
  raw: unknown,
  expected: {
    appVersion: string
    electronVersion: string
    platform?: PortableManifestPlatform
    arch?: PortableManifestArch
  },
): { manifest: PortableUpdateManifest; decodedAsar: DecodedManifestAsar } {
  const expectedPlatform: PortableManifestPlatform = expected.platform ?? 'win32'
  const expectedArch: PortableManifestArch =
    expected.arch ?? (expectedPlatform === 'darwin' ? 'universal' : 'x64')
  if (!isPlainObject(raw)) {
    throw new Error('Portable manifest must be a JSON object')
  }
  if (raw.schemaVersion !== 1) {
    throw new Error(`Unsupported portable manifest schemaVersion: ${String(raw.schemaVersion)}`)
  }
  if (raw.platform !== expectedPlatform || raw.arch !== expectedArch) {
    throw new Error('Portable manifest target platform/arch mismatch')
  }
  if (typeof raw.appVersion !== 'string' || raw.appVersion !== expected.appVersion) {
    throw new Error('Portable manifest appVersion mismatch')
  }
  if (
    typeof raw.electronVersion !== 'string' ||
    raw.electronVersion !== expected.electronVersion
  ) {
    throw new Error('Portable manifest electronVersion mismatch')
  }

  if (!isPlainObject(raw.asar)) {
    throw new Error('Portable manifest is missing asar descriptor')
  }
  const asarSha =
    typeof raw.asar.sha256 === 'string' && SHA256_HEX_RE.test(raw.asar.sha256)
      ? raw.asar.sha256.toLowerCase()
      : ''
  if (!asarSha) {
    throw new Error('Portable manifest asar.sha256 is invalid')
  }
  const asarSize = raw.asar.size
  if (typeof asarSize !== 'number' || !Number.isSafeInteger(asarSize) || asarSize <= 0) {
    throw new Error('Portable manifest asar.size is invalid')
  }
  const headerJsonBase64 = raw.asar.headerJsonBase64
  if (typeof headerJsonBase64 !== 'string' || !headerJsonBase64) {
    throw new Error('Portable manifest asar.headerJsonBase64 is missing')
  }
  const headerJsonBytes = decodeStrictBase64(headerJsonBase64, MAX_ASAR_HEADER_BYTES)
  const parsedAsar = parseAsarHeaderJson(headerJsonBytes, asarSize)

  const requiredLayers = new Set<PortableLayerKey>()
  for (const entry of parsedAsar.files) {
    if (entry.size > 0) {
      requiredLayers.add(entry.layer)
    }
  }

  if (!Array.isArray(raw.extraResources)) {
    throw new Error('Portable manifest extraResources must be an array')
  }
  const extraResources: PortableManifestExtraResource[] = []
  const seenLower = new Set<string>()
  let hasEngineBinary = false
  for (const item of raw.extraResources) {
    if (!isPlainObject(item)) {
      throw new Error('Portable manifest extraResource entry must be an object')
    }
    const relPath = typeof item.path === 'string' ? item.path : ''
    if (
      !isSafePosixRelativePath(relPath) ||
      isReservedExtraResourcePath(relPath, expectedPlatform)
    ) {
      throw new Error(`Portable manifest contains invalid extraResource path: ${relPath}`)
    }
    const lower = relPath.toLowerCase()
    if (seenLower.has(lower)) {
      throw new Error(`Portable manifest contains duplicate extraResource path: ${relPath}`)
    }
    seenLower.add(lower)

    const size = item.size
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new Error(`Portable manifest extraResource has invalid size: ${relPath}`)
    }
    const sha256 =
      typeof item.sha256 === 'string' && SHA256_HEX_RE.test(item.sha256)
        ? item.sha256.toLowerCase()
        : ''
    if (!sha256) {
      throw new Error(`Portable manifest extraResource has invalid sha256: ${relPath}`)
    }
    if (size === 0 && sha256 !== EMPTY_SHA256) {
      throw new Error(`Zero-byte portable manifest extraResource has non-empty sha256: ${relPath}`)
    }
    const layer = item.layer
    if (layer !== 'engine' && layer !== 'static') {
      throw new Error(`Portable manifest extraResource has invalid layer: ${relPath}`)
    }
    const isUnderEngine = lower.startsWith('engine/')
    if ((layer === 'engine') !== isUnderEngine) {
      throw new Error(`Portable manifest extraResource layer mismatch: ${relPath}`)
    }
    if (
      layer === 'engine' &&
      isEngineBinaryFileName(path.posix.basename(relPath), expectedPlatform)
    ) {
      hasEngineBinary = true
    }
    requiredLayers.add(layer)
    extraResources.push({ path: relPath, size, sha256, layer })
  }
  if (!hasEngineBinary) {
    throw new Error('Portable manifest extraResources is missing an engine binary')
  }

  if (!isPlainObject(raw.layers)) {
    throw new Error('Portable manifest layers must be an object')
  }
  const layers: Partial<Record<PortableLayerKey, PortableManifestLayerInfo>> = {}
  for (const [key, value] of Object.entries(raw.layers)) {
    if (!VALID_LAYER_KEYS.has(key as PortableLayerKey)) {
      throw new Error(`Portable manifest declares unknown layer: ${key}`)
    }
    if (!isPlainObject(value)) {
      throw new Error(`Portable manifest layer descriptor must be an object: ${key}`)
    }
    const file = typeof value.file === 'string' ? value.file : ''
    if (!SINGLE_SEGMENT_ZIP_RE.test(file) || file.includes('..')) {
      throw new Error(`Portable manifest layer has unsafe archive filename: ${file}`)
    }
    const size = value.size
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size <= 0) {
      throw new Error(`Portable manifest layer has invalid size: ${key}`)
    }
    const sha256 =
      typeof value.sha256 === 'string' && SHA256_HEX_RE.test(value.sha256)
        ? value.sha256.toLowerCase()
        : ''
    if (!sha256) {
      throw new Error(`Portable manifest layer has invalid sha256: ${key}`)
    }
    layers[key as PortableLayerKey] = { file, size, sha256 }
  }

  for (const layerKey of requiredLayers) {
    if (!layers[layerKey]) {
      throw new Error(`Portable manifest is missing required layer: ${layerKey}`)
    }
  }

  return {
    manifest: {
      schemaVersion: 1,
      appVersion: raw.appVersion,
      platform: expectedPlatform,
      arch: expectedArch,
      electronVersion: raw.electronVersion,
      asar: {
        sha256: asarSha,
        size: asarSize,
        headerJsonBase64,
      },
      extraResources,
      layers,
    },
    decodedAsar: {
      headerJsonBytes,
      parsed: parsedAsar,
    },
  }
}

/**
 * Strictly validates a downloaded portable update manifest against the expected app/Electron
 * versions and ASAR structural invariants. Throws on any anomaly (fail-closed).
 */
export function validatePortableManifest(
  raw: unknown,
  expected: {
    appVersion: string
    electronVersion: string
    platform?: PortableManifestPlatform
    arch?: PortableManifestArch
  },
): PortableUpdateManifest {
  return parseAndValidatePortableManifest(raw, expected).manifest
}

function classifyAssetKind(name: string): UpdateReleaseAssetKind | null {
  const lower = name.toLowerCase()
  if (IGNORED_ASSET_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return null
  }
  const manifestMeta = parsePortableManifestMeta(name)
  if (manifestMeta) {
    return manifestMeta.kind
  }
  if (/setup.*\.exe$/i.test(lower)) {
    return 'nsis'
  }
  if (lower.endsWith('-win.zip')) {
    return 'win-zip'
  }
  if (lower.endsWith('.dmg')) {
    return 'mac-dmg'
  }
  if (lower.endsWith('-mac.zip') || (lower.endsWith('.zip') && /(mac|darwin|universal|arm64)/i.test(lower))) {
    return 'mac-zip'
  }
  return null
}

function parseSha256Digest(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const match = /^sha256:([0-9a-f]{64})$/i.exec(raw.trim())
  return match ? match[1].toLowerCase() : null
}

/** Parses a `SHA256SUMS.txt` payload (sha256sum format) for one file name. */
export function parseSha256SumsFile(raw: string, fileName: string): string | null {
  if (typeof raw !== 'string' || !fileName) return null
  const wanted = fileName.trim()
  for (const line of raw.split(/\r?\n/)) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
    if (!match) continue
    if (match[2].trim() === wanted) return match[1].toLowerCase()
  }
  return null
}

export function classifyReleaseAssets(
  rawAssets: unknown,
  extraAllowedOrigin?: string | null,
): UpdateReleaseAssetInfo[] {
  if (!Array.isArray(rawAssets)) return []
  const result: UpdateReleaseAssetInfo[] = []
  for (const item of rawAssets) {
    if (!item || typeof item !== 'object') continue
    const record = item as {
      name?: unknown
      browser_download_url?: unknown
      size?: unknown
      digest?: unknown
    }
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    const url = typeof record.browser_download_url === 'string' ? record.browser_download_url.trim() : ''
    if (!name || !url) continue
    const kind = classifyAssetKind(name)
    if (!kind) continue
    if (!isTrustedGithubDownloadUrl(url, extraAllowedOrigin)) continue
    const size = typeof record.size === 'number' && Number.isFinite(record.size) && record.size >= 0
      ? record.size
      : 0
    const electronVersion = isPortableManifestAssetKind(kind)
      ? parsePortableManifestElectronVersion(name)
      : undefined
    result.push({
      name,
      url,
      size,
      sha256: parseSha256Digest(record.digest),
      kind,
      ...(electronVersion ? { electronVersion } : {}),
    })
  }
  return result
}

function scoreMacAssetMatch(asset: UpdateReleaseAssetInfo, arch: string): number {
  const lower = asset.name.toLowerCase()
  if (lower.includes('universal')) return 3
  if (arch && lower.includes(arch.toLowerCase())) return 2
  return 1
}

export function pickPreferredAsset(
  assets: readonly UpdateReleaseAssetInfo[],
  options: {
    platform: NodeJS.Platform
    arch: string
    installMode: UpdateInstallMode
    currentElectronVersion?: string | null
    hasCompleteRuntime?: boolean
  },
): UpdateReleaseAssetInfo | null {
  if (assets.length === 0 || options.installMode === 'none') {
    return null
  }
  if (options.platform === 'win32') {
    if (
      options.installMode === 'portable' &&
      options.arch === 'x64' &&
      options.currentElectronVersion &&
      options.hasCompleteRuntime === true
    ) {
      const manifestAsset = assets.find(
        (a) =>
          a.kind === 'win-portable-manifest' &&
          a.electronVersion === options.currentElectronVersion,
      )
      if (manifestAsset) {
        return manifestAsset
      }
    }
    const targetKind: UpdateReleaseAssetKind =
      options.installMode === 'nsis' ? 'nsis' : 'win-zip'
    return assets.find((a) => a.kind === targetKind) ?? null
  }
  if (options.platform === 'darwin') {
    const pickBest = (kind: UpdateReleaseAssetKind): UpdateReleaseAssetInfo | null => {
      const candidates = assets.filter((a) => a.kind === kind)
      if (candidates.length === 0) return null
      return [...candidates].sort(
        (a, b) => scoreMacAssetMatch(b, options.arch) - scoreMacAssetMatch(a, options.arch),
      )[0]
    }
    return pickBest('mac-dmg') ?? pickBest('mac-zip')
  }
  return null
}

export function allocateUniqueFilePath(
  dir: string,
  fileName: string,
  existsSyncFn: (p: string) => boolean = fs.existsSync,
): string {
  const baseName = path.basename(fileName || '').trim()
  if (!baseName || baseName === '.' || baseName === '..') {
    throw new Error('Invalid download file name')
  }
  const initial = path.join(dir, baseName)
  if (!existsSyncFn(initial)) {
    return initial
  }
  const ext = path.extname(baseName)
  const stem = ext ? baseName.slice(0, -ext.length) : baseName
  for (let idx = 1; idx <= 200; idx += 1) {
    const candidate = path.join(dir, `${stem} (${idx})${ext}`)
    if (!existsSyncFn(candidate)) {
      return candidate
    }
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`)
}

/**
 * Pure-Node ZIP Central Directory validation run before any extraction tool sees the file.
 *
 * Rejects path traversal / absolute entries, Unix symlinks, more than 20k entries, more than
 * 1.5 GiB of declared uncompressed data, and archives whose directory cannot be parsed
 * (fail closed instead of guessing).
 */
export function validatePortableZipArchive(zipPath: string): void {
  inspectZipCentralDirectory(zipPath, { fsImpl: fs })
}

export interface DownloadAssetOptions {
  url: string
  destPath: string
  expectedSize?: number
  expectedSha256?: string | null
  fetchFn: typeof fetch
  signal?: AbortSignal
  onProgress?: (progress: UpdateProgressInfo) => void
  validateFinalUrl?: (finalUrl: string) => boolean
}

const MAX_DOWNLOAD_REDIRECTS = 5

/**
 * Fetches a GitHub/release asset URL with manual redirects so every hop can be validated
 * against the trusted download hosts before it is followed. Intermediate hop bodies are cancelled.
 */
export async function fetchTrustedWithManualRedirects(options: {
  url: string
  fetchFn: typeof fetch
  accept: string
  signal?: AbortSignal
  validateFinalUrl?: (finalUrl: string) => boolean
}): Promise<Response> {
  if (options.validateFinalUrl && !options.validateFinalUrl(options.url)) {
    throw new Error('Untrusted release asset download URL')
  }
  let currentUrl = options.url
  for (let hop = 0; hop <= MAX_DOWNLOAD_REDIRECTS; hop += 1) {
    const resp = await options.fetchFn(currentUrl, {
      headers: {
        Accept: options.accept,
        'User-Agent': 'gbf-accelerator-browser-updater',
      },
      redirect: 'manual',
      signal: options.signal,
    })
    if (resp.status < 300 || resp.status >= 400) {
      if (resp.url && options.validateFinalUrl && !options.validateFinalUrl(resp.url)) {
        void resp.body?.cancel().catch(() => {})
        throw new Error('Download redirected to an untrusted host')
      }
      return resp
    }
    const location = resp.headers.get('location')
    void resp.body?.cancel().catch(() => {})
    if (!location) {
      throw new Error('Download redirect is missing its Location header')
    }
    if (hop === MAX_DOWNLOAD_REDIRECTS) {
      throw new Error('Too many download redirects')
    }
    const nextUrl = new URL(location, currentUrl).toString()
    if (options.validateFinalUrl && !options.validateFinalUrl(nextUrl)) {
      throw new Error('Download redirected to an untrusted host')
    }
    currentUrl = nextUrl
  }
  throw new Error('Too many download redirects')
}

async function fetchDownloadResponse(options: DownloadAssetOptions): Promise<Response> {
  return fetchTrustedWithManualRedirects({
    url: options.url,
    fetchFn: options.fetchFn,
    accept: 'application/octet-stream',
    signal: options.signal,
    validateFinalUrl: options.validateFinalUrl,
  })
}

export async function downloadAssetToFile(
  options: DownloadAssetOptions,
): Promise<{ filePath: string; size: number; sha256: string }> {
  const destDir = path.dirname(options.destPath)
  await fs.promises.mkdir(destDir, { recursive: true })
  const partPath = `${options.destPath}.${Date.now()}-${crypto.randomBytes(4).toString('hex')}.part`

  if (options.signal?.aborted) {
    throw new DOMException('Download aborted', 'AbortError')
  }

  const resp = await fetchDownloadResponse(options)

  if (!resp.ok) {
    // The body is never read on this path; release the connection instead of leaking it.
    void resp.body?.cancel().catch(() => {})
    throw new Error(`Download failed with HTTP ${resp.status}`)
  }

  if (resp.url && options.validateFinalUrl && !options.validateFinalUrl(resp.url)) {
    void resp.body?.cancel().catch(() => {})
    throw new Error('Download redirected to an untrusted host')
  }

  const headerLen = Number.parseInt(resp.headers.get('content-length') ?? '', 10)
  const totalBytes =
    Number.isFinite(headerLen) && headerLen > 0
      ? headerLen
      : options.expectedSize && options.expectedSize > 0
        ? options.expectedSize
        : 0

  if (!resp.body) {
    throw new Error('Empty response body while downloading update')
  }

  const hash = crypto.createHash('sha256')
  const writeStream = fs.createWriteStream(partPath)
  const reader = resp.body.getReader()

  // A disk-full / permission failure surfaces as a stream `error` event. Without a
  // persistent listener that becomes an uncaught exception and takes the main process
  // down mid-update, so keep one attached for the whole download and record the failure.
  let writeError: Error | null = null
  const onWriteError = (err: Error): void => {
    writeError = err
  }
  writeStream.on('error', onWriteError)

  let transferred = 0
  let windowBytes = 0
  let lastTickAt = Date.now()
  let lastEmitAt = 0
  let currentSpeed = 0
  let finished = false

  const emitProgress = (force: boolean) => {
    if (!options.onProgress) return
    const now = Date.now()
    if (!force && now - lastEmitAt < 120) return
    const elapsedMs = Math.max(1, now - lastTickAt)
    if (elapsedMs >= 250) {
      currentSpeed = Math.round((windowBytes * 1000) / elapsedMs)
      windowBytes = 0
      lastTickAt = now
    } else if (transferred > 0 && currentSpeed === 0) {
      currentSpeed = Math.round((transferred * 1000) / Math.max(1, now - lastTickAt))
    }
    lastEmitAt = now
    const percent =
      totalBytes > 0 ? Math.max(0, Math.min(100, (transferred / totalBytes) * 100)) : 0
    options.onProgress({
      percent,
      transferred,
      total: totalBytes,
      bytesPerSecond: currentSpeed,
    })
  }

  const writeChunk = (chunk: Uint8Array): Promise<void> => {
    if (writeError) return Promise.reject(writeError)
    return new Promise((resolve, reject) => {
      if (writeStream.write(chunk)) {
        resolve()
        return
      }
      // `drain` / `error` are per-wait listeners: detach both once either fires, otherwise
      // every backpressure pause leaks a listener and trips the max-listeners warning.
      const onDrain = (): void => {
        detach()
        resolve()
      }
      const onError = (err: Error): void => {
        detach()
        reject(err)
      }
      const detach = (): void => {
        writeStream.off('drain', onDrain)
        writeStream.off('error', onError)
      }
      writeStream.once('drain', onDrain)
      writeStream.once('error', onError)
    })
  }

  const onAbort = () => {
    void reader.cancel().catch(() => {})
  }
  options.signal?.addEventListener('abort', onAbort, { once: true })

  try {
    while (true) {
      if (options.signal?.aborted) {
        throw new DOMException('Download aborted', 'AbortError')
      }
      const { done, value } = await reader.read()
      if (options.signal?.aborted) {
        throw new DOMException('Download aborted', 'AbortError')
      }
      if (done) break
      if (!value || value.byteLength === 0) continue
      hash.update(value)
      await writeChunk(value)
      transferred += value.byteLength
      windowBytes += value.byteLength
      emitProgress(false)
    }

    await new Promise<void>((resolve, reject) => {
      if (writeError) {
        reject(writeError)
        return
      }
      const onError = (err: Error): void => {
        writeStream.off('error', onError)
        reject(err)
      }
      writeStream.once('error', onError)
      writeStream.end(() => {
        writeStream.off('error', onError)
        // An `error` recorded asynchronously by the persistent listener still wins.
        if (writeError) {
          reject(writeError)
          return
        }
        resolve()
      })
    })

    if (transferred <= 0) {
      throw new Error('Downloaded update archive is empty')
    }
    if (options.expectedSize && options.expectedSize > 0 && transferred !== options.expectedSize) {
      throw new Error(
        `Downloaded size mismatch: expected ${options.expectedSize} bytes, got ${transferred}`,
      )
    }
    const sha256 = hash.digest('hex').toLowerCase()
    if (options.expectedSha256 && sha256 !== options.expectedSha256.toLowerCase()) {
      throw new Error('Downloaded file SHA-256 verification failed')
    }

    emitProgress(true)
    await fs.promises.rm(options.destPath, { force: true })
    await fs.promises.rename(partPath, options.destPath)
    finished = true
    return { filePath: options.destPath, size: transferred, sha256 }
  } catch (err) {
    try {
      await reader.cancel()
    } catch {
      // Ignore reader cancel error
    }
    try {
      writeStream.destroy()
    } catch {
      // Ignore stream destroy error
    }
    try {
      await fs.promises.rm(partPath, { force: true })
    } catch {
      // Ignore temp cleanup error
    }
    throw err
  } finally {
    writeStream.off('error', onWriteError)
    if (!finished) {
      // The stream was destroyed on the failure path and can still emit its `error` on a
      // later tick. Detaching every listener here would turn that into an uncaught
      // exception, so leave a silent sink behind for the already-dead stream.
      writeStream.on('error', () => {})
    }
    options.signal?.removeEventListener('abort', onAbort)
  }
}

function assertSafePosixScriptPath(p: string, label: string): string {
  const trimmed = p.trim()
  if (!trimmed || !path.posix.isAbsolute(trimmed)) {
    throw new Error(`${label} must be a non-empty absolute POSIX path`)
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error(`${label} contains unsafe characters`)
  }
  return trimmed
}

async function extractZipWithFallback(options: {
  zipPath: string
  destDir: string
  platform?: NodeJS.Platform
  skipEmptyZip?: boolean
  execFileFn?: ExecFileFn
  signal?: AbortSignal
}): Promise<void> {
  const execFn = options.execFileFn ?? defaultExecFile
  const targetPlatform = options.platform ?? process.platform
  const rawFs = getRawFs()
  if (options.signal?.aborted) {
    throw new DOMException('Update staging aborted', 'AbortError')
  }
  // Never hand an unparsed archive to an extraction tool: reject traversal, symlinks,
  // oversized expansions and malformed directories first.
  const { entryNames } = inspectZipCentralDirectory(options.zipPath, { fsImpl: rawFs })
  await rawFs.promises.rm(options.destDir, { recursive: true, force: true })
  await rawFs.promises.mkdir(options.destDir, { recursive: true })

  if (options.skipEmptyZip && entryNames.length === 0) {
    return
  }

  if (targetPlatform === 'darwin') {
    const safeZipPath = assertSafePosixScriptPath(options.zipPath, 'zipPath')
    const safeDestination = assertSafePosixScriptPath(options.destDir, 'destDir')
    await execFn('/usr/bin/unzip', ['-q', '-o', safeZipPath, '-d', safeDestination], {
      timeout: 180_000,
      ...(options.signal ? { signal: options.signal } : {}),
    })
    return
  }

  try {
    await execFn('tar.exe', ['-xf', options.zipPath, '-C', options.destDir], {
      windowsHide: true,
      timeout: 180_000,
      ...(options.signal ? { signal: options.signal } : {}),
    })
  } catch {
    if (options.signal?.aborted) {
      throw new DOMException('Update staging aborted', 'AbortError')
    }
    // A partially extracted tar.exe run must not survive into the PowerShell fallback.
    await rawFs.promises.rm(options.destDir, { recursive: true, force: true })
    await rawFs.promises.mkdir(options.destDir, { recursive: true })
    const safeZipPath = assertSafeScriptPath(options.zipPath, 'zipPath')
    const safeDestination = assertSafeScriptPath(options.destDir, 'stagingDir')
    // Paths travel through the environment so no value is ever interpolated into
    // PowerShell source (PowerShell 5.1 also treats Unicode quotes as delimiters).
    const psCmd =
      "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:GBF_ZIP_PATH -DestinationPath $env:GBF_DEST_DIR -Force"
    await execFn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      {
        windowsHide: true,
        timeout: 180_000,
        env: { ...process.env, GBF_ZIP_PATH: safeZipPath, GBF_DEST_DIR: safeDestination },
        ...(options.signal ? { signal: options.signal } : {}),
      },
    )
  }
}

/** Validates and extracts a single portable layer archive into an isolated directory. */
export async function extractValidatedLayerZip(options: {
  zipPath: string
  destDir: string
  platform?: NodeJS.Platform
  execFileFn?: ExecFileFn
  signal?: AbortSignal
}): Promise<void> {
  await extractZipWithFallback({ ...options, skipEmptyZip: true })
}

export async function stageWindowsPortableZip(options: {
  zipPath: string
  stagingDir: string
  expectedExeName: string
  execFileFn?: ExecFileFn
  signal?: AbortSignal
}): Promise<{ unpackedRootDir: string; exeName: string }> {
  const rawFs = getRawFs()
  const unpackedDir = path.join(options.stagingDir, 'unpacked')
  await extractZipWithFallback({
    zipPath: options.zipPath,
    destDir: unpackedDir,
    platform: 'win32',
    skipEmptyZip: false,
    execFileFn: options.execFileFn,
    signal: options.signal,
  })

  let rootDir = unpackedDir
  const topEntries = await rawFs.promises.readdir(unpackedDir, { withFileTypes: true })
  if (topEntries.length === 1 && topEntries[0].isDirectory()) {
    const nested = path.join(unpackedDir, topEntries[0].name)
    if (rawFs.existsSync(path.join(nested, 'resources', 'app.asar'))) {
      rootDir = nested
    }
  }

  if (!rawFs.existsSync(path.join(rootDir, 'resources', 'app.asar'))) {
    throw new Error('Extracted archive is missing resources/app.asar')
  }

  let resolvedExeName = options.expectedExeName
  if (!rawFs.existsSync(path.join(rootDir, resolvedExeName))) {
    const rootEntries = await rawFs.promises.readdir(rootDir, { withFileTypes: true })
    const fallbackExe = rootEntries.find(
      (e) =>
        e.isFile() &&
        e.name.toLowerCase().endsWith('.exe') &&
        !/^uninstall/i.test(e.name),
    )
    if (!fallbackExe) {
      throw new Error(`Extracted archive is missing executable (${options.expectedExeName})`)
    }
    resolvedExeName = fallbackExe.name
  }

  return { unpackedRootDir: rootDir, exeName: resolvedExeName }
}

function assertSafeScriptPath(p: string, label: string): string {
  const trimmed = p.trim()
  if (!trimmed || !path.win32.isAbsolute(trimmed)) {
    throw new Error(`${label} must be a non-empty absolute path`)
  }
  if (/[\r\n\0]/.test(trimmed)) {
    throw new Error(`${label} contains unsafe characters`)
  }
  return trimmed
}

function escapePowerShellSingleQuoted(value: string): string {
  // PowerShell 5.1 treats the Unicode single-quote variants as string delimiters too.
  return value.replace(/['\u2018\u2019\u201a\u201b]/g, (m) => m + m)
}

export function buildWindowsPortableSwapScript(options: {
  pid: number
  targetDir: string
  unpackedDir: string
  stagingDir: string
  exeName: string
  patchMode?: WindowsPortablePatchMode
}): string {
  if (!Number.isInteger(options.pid) || options.pid <= 0) {
    throw new Error('Invalid process PID')
  }
  const rawTargetDir = assertSafeScriptPath(options.targetDir, 'targetDir')
  if (/^[A-Za-z]:[\\/]?$/.test(rawTargetDir)) {
    throw new Error('targetDir must not be a drive root')
  }
  // Trailing separators would make robocopy treat the destination as a child of itself.
  const targetDir = escapePowerShellSingleQuoted(rawTargetDir.replace(/[\\/]+$/, ''))
  const unpackedDir = escapePowerShellSingleQuoted(
    assertSafeScriptPath(options.unpackedDir, 'unpackedDir'),
  )
  const stagingDir = escapePowerShellSingleQuoted(
    assertSafeScriptPath(options.stagingDir, 'stagingDir'),
  )
  const exeNameRaw = path.win32.basename(options.exeName.trim())
  if (!exeNameRaw || /[\r\n\0/\\]/.test(exeNameRaw)) {
    throw new Error('Invalid executable name')
  }
  const exeName = escapePowerShellSingleQuoted(exeNameRaw)
  const patchMode: WindowsPortablePatchMode = options.patchMode ?? 'full'

  const headerLines = [
    "$ErrorActionPreference = 'Stop'",
    `$TargetPid = ${options.pid}`,
    `$TargetDir = '${targetDir}'`,
    `$UnpackedDir = '${unpackedDir}'`,
    `$StagingDir = '${stagingDir}'`,
    `$ExeName = '${exeName}'`,
    "$TargetDirPrefix = $TargetDir.TrimEnd('\\') + '\\'",
    "$BackupDir = Join-Path $TargetDir '_update_backup'",
    '$SwapStarted = $false',
    'try {',
    '  $proc = Get-Process -Id $TargetPid -ErrorAction SilentlyContinue',
    '  if ($proc) {',
    '    try { [void]$proc.WaitForExit(30000) } catch {}',
    '  }',
    '  $deadline = [DateTime]::UtcNow.AddSeconds(15)',
    '  while ([DateTime]::UtcNow -lt $deadline) {',
    '    $stillRunning = Get-Process -ErrorAction SilentlyContinue | Where-Object {',
    '      $_.Id -ne $PID -and $_.Path -and $_.Path.StartsWith($TargetDirPrefix, [System.StringComparison]::OrdinalIgnoreCase)',
    '    }',
    '    if (-not $stillRunning) { break }',
    '    Start-Sleep -Milliseconds 250',
    '  }',
    '  Start-Sleep -Milliseconds 400',
  ]

  const swapBodyLines =
    patchMode === 'resources-only'
      ? [
          "  $resSrc = Join-Path $UnpackedDir 'resources'",
          "  $resDst = Join-Path $TargetDir 'resources'",
          "  if (-not (Test-Path -LiteralPath $resSrc) -or -not (Test-Path -LiteralPath (Join-Path $resSrc 'app.asar'))) {",
          "    throw 'Staged resources/app.asar is missing'",
          '  }',
          "  if (Test-Path -LiteralPath $BackupDir) { Remove-Item -LiteralPath $BackupDir -Recurse -Force }",
          '  New-Item -ItemType Directory -Path $BackupDir | Out-Null',
          '  if (Test-Path -LiteralPath $resDst) {',
          "    & robocopy.exe $resDst (Join-Path $BackupDir 'resources') /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null",
          '    if ($LASTEXITCODE -ge 8) { throw "backup resources failed: $LASTEXITCODE" }',
          '  }',
          '  $SwapStarted = $true',
          '  & robocopy.exe $resSrc $resDst /MIR /XF app-update.yml /R:8 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
          '  if ($LASTEXITCODE -ge 8) { throw "robocopy resources failed: $LASTEXITCODE" }',
        ]
      : [
          "  if (Test-Path -LiteralPath $BackupDir) { Remove-Item -LiteralPath $BackupDir -Recurse -Force }",
          '  New-Item -ItemType Directory -Path $BackupDir | Out-Null',
          "  foreach ($sub in @('resources', 'locales')) {",
          '    $src = Join-Path $TargetDir $sub',
          '    if (Test-Path -LiteralPath $src) {',
          '      & robocopy.exe $src (Join-Path $BackupDir $sub) /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
          '      if ($LASTEXITCODE -ge 8) { throw "backup $sub failed: $LASTEXITCODE" }',
          '    }',
          '  }',
          '  Get-ChildItem -LiteralPath $TargetDir -File | Where-Object { $_.Name -notlike \'_update_*\' } | ForEach-Object {',
          '    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $BackupDir $_.Name) -Force',
          '  }',
          '  $SwapStarted = $true',
          "  $resSrc = Join-Path $UnpackedDir 'resources'",
          "  $resDst = Join-Path $TargetDir 'resources'",
          '  if (Test-Path -LiteralPath $resSrc) {',
          '    & robocopy.exe $resSrc $resDst /MIR /R:8 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
          '    if ($LASTEXITCODE -ge 8) { throw "robocopy resources failed: $LASTEXITCODE" }',
          '  }',
          "  $locSrc = Join-Path $UnpackedDir 'locales'",
          "  $locDst = Join-Path $TargetDir 'locales'",
          '  if (Test-Path -LiteralPath $locSrc) {',
          '    & robocopy.exe $locSrc $locDst /MIR /R:8 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
          '    if ($LASTEXITCODE -ge 8) { throw "robocopy locales failed: $LASTEXITCODE" }',
          '  }',
          '  & robocopy.exe $UnpackedDir $TargetDir /E /R:8 /W:1 /XD data resources locales _update_backup /NFL /NDL /NJH /NJS /NP | Out-Null',
          '  if ($LASTEXITCODE -ge 8) { throw "robocopy root failed: $LASTEXITCODE" }',
        ]

  const rollbackLines =
    patchMode === 'resources-only'
      ? [
          "      $backupSub = Join-Path $BackupDir 'resources'",
          '      if (Test-Path -LiteralPath $backupSub) {',
          "        & robocopy.exe $backupSub (Join-Path $TargetDir 'resources') /MIR /R:8 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null",
          '      }',
        ]
      : [
          "      foreach ($sub in @('resources', 'locales')) {",
          '        $backupSub = Join-Path $BackupDir $sub',
          '        if (Test-Path -LiteralPath $backupSub) {',
          '          & robocopy.exe $backupSub (Join-Path $TargetDir $sub) /MIR /R:8 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null',
          '        }',
          '      }',
          '      Get-ChildItem -LiteralPath $BackupDir -File | ForEach-Object {',
          '        Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $TargetDir $_.Name) -Force',
          '      }',
        ]

  return [
    ...headerLines,
    ...swapBodyLines,
    '  if (Test-Path -LiteralPath $StagingDir) {',
    '    Remove-Item -LiteralPath $StagingDir -Recurse -Force -ErrorAction SilentlyContinue',
    '  }',
    '  if (Test-Path -LiteralPath $BackupDir) { Remove-Item -LiteralPath $BackupDir -Recurse -Force -ErrorAction SilentlyContinue }',
    '  $exePath = Join-Path $TargetDir $ExeName',
    '  Start-Process -FilePath $exePath -WorkingDirectory $TargetDir',
    '} catch {',
    '  try {',
    '    if ($SwapStarted -and (Test-Path -LiteralPath $BackupDir)) {',
    ...rollbackLines,
    '    } elseif (Test-Path -LiteralPath $BackupDir) {',
    '      Remove-Item -LiteralPath $BackupDir -Recurse -Force -ErrorAction SilentlyContinue',
    '    }',
    '  } catch {}',
    '  try {',
    "    $logPath = Join-Path $env:TEMP 'gbf-portable-update-error.log'",
    '    $_ | Out-String | Set-Content -LiteralPath $logPath -Encoding UTF8',
    '  } catch {}',
    '  exit 1',
    '} finally {',
    '  if ($PSCommandPath) {',
    '    Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    '  }',
    '}',
    '',
  ].join('\r\n')
}

export function launchWindowsPortableSwapper(options: {
  pid: number
  targetDir: string
  unpackedDir: string
  stagingDir: string
  exeName: string
  patchMode?: WindowsPortablePatchMode
}): string {
  const scriptContent = buildWindowsPortableSwapScript(options)
  const scriptPath = path.join(
    os.tmpdir(),
    `gbf-portable-update-${options.pid}-${Date.now()}.ps1`,
  )
  fs.writeFileSync(scriptPath, `\uFEFF${scriptContent}`, 'utf8')
  const escapedScript = escapePowerShellSingleQuoted(scriptPath)
  const launcherCmd = [
    `$s = '${escapedScript}'`,
    "Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',('\"' + $s + '\"'))",
  ].join('; ')
  const launchRes = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', launcherCmd],
    {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 15_000,
    },
  )
  const cleanupScript = (): void => {
    try {
      fs.rmSync(scriptPath, { force: true })
    } catch {
      // The swapper itself removes the script on its success path.
    }
  }
  if (launchRes.error) {
    cleanupScript()
    throw launchRes.error
  }
  if (typeof launchRes.status === 'number' && launchRes.status !== 0) {
    cleanupScript()
    throw new Error(`Failed to launch portable updater (exit ${launchRes.status})`)
  }
  return scriptPath
}
