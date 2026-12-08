import crypto from 'node:crypto'
import { execFile, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type {
  UpdateInstallMode,
  UpdateProgressInfo,
  UpdateReleaseAssetInfo,
  UpdateReleaseAssetKind,
} from '@shared/types'

const execFileAsync = promisify(execFile)

function getRawFs(): typeof fs {
  if (process.versions?.electron) {
    try {
      // Electron's patched `fs` virtualizes `.asar` archives and keeps handles cached;
      // use `original-fs` so staging & cleanup of `unpacked/resources/app.asar` never hits EBUSY.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('original-fs') as typeof fs
    } catch {
      return fs
    }
  }
  return fs
}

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
    options?: { windowsHide?: boolean; timeout?: number },
  ): Promise<{ stdout: string; stderr: string }>
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options?: { windowsHide?: boolean; timeout?: number },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(file, [...args], {
    windowsHide: options?.windowsHide ?? true,
    timeout: options?.timeout ?? 120_000,
    encoding: 'utf8',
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

function classifyAssetKind(name: string): UpdateReleaseAssetKind | null {
  const lower = name.toLowerCase()
  if (IGNORED_ASSET_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
    return null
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
    result.push({
      name,
      url,
      size,
      sha256: parseSha256Digest(record.digest),
      kind,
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
  },
): UpdateReleaseAssetInfo | null {
  if (assets.length === 0 || options.installMode === 'none') {
    return null
  }
  if (options.platform === 'win32') {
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

export async function downloadAssetToFile(
  options: DownloadAssetOptions,
): Promise<{ filePath: string; size: number; sha256: string }> {
  const destDir = path.dirname(options.destPath)
  await fs.promises.mkdir(destDir, { recursive: true })
  const partPath = `${options.destPath}.${Date.now()}-${crypto.randomBytes(4).toString('hex')}.part`

  if (options.signal?.aborted) {
    throw new DOMException('Download aborted', 'AbortError')
  }

  const resp = await options.fetchFn(options.url, {
    headers: {
      Accept: 'application/octet-stream',
      'User-Agent': 'gbf-accelerator-browser-updater',
    },
    signal: options.signal,
  })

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

export async function stageWindowsPortableZip(options: {
  zipPath: string
  stagingDir: string
  expectedExeName: string
  execFileFn?: ExecFileFn
}): Promise<{ unpackedRootDir: string; exeName: string }> {
  const execFn = options.execFileFn ?? defaultExecFile
  const rawFs = getRawFs()
  const unpackedDir = path.join(options.stagingDir, 'unpacked')
  await rawFs.promises.rm(unpackedDir, { recursive: true, force: true })
  await rawFs.promises.mkdir(unpackedDir, { recursive: true })

  try {
    await execFn('tar.exe', ['-xf', options.zipPath, '-C', unpackedDir], {
      windowsHide: true,
      timeout: 180_000,
    })
  } catch {
    const psQuote = (p: string) => `'${p.replace(/'/g, "''")}'`
    const psCmd = `Expand-Archive -LiteralPath ${psQuote(options.zipPath)} -DestinationPath ${psQuote(unpackedDir)} -Force`
    await execFn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psCmd],
      { windowsHide: true, timeout: 180_000 },
    )
  }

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
  return value.replace(/'/g, "''")
}

export function buildWindowsPortableSwapScript(options: {
  pid: number
  targetDir: string
  unpackedDir: string
  stagingDir: string
  exeName: string
}): string {
  if (!Number.isInteger(options.pid) || options.pid <= 0) {
    throw new Error('Invalid process PID')
  }
  const targetDir = escapePowerShellSingleQuoted(
    assertSafeScriptPath(options.targetDir, 'targetDir'),
  )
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

  return [
    "$ErrorActionPreference = 'Stop'",
    `$TargetPid = ${options.pid}`,
    `$TargetDir = '${targetDir}'`,
    `$UnpackedDir = '${unpackedDir}'`,
    `$StagingDir = '${stagingDir}'`,
    `$ExeName = '${exeName}'`,
    "$TargetDirPrefix = $TargetDir.TrimEnd('\\') + '\\'",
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
    '  & robocopy.exe $UnpackedDir $TargetDir /E /R:8 /W:1 /XD data resources locales /NFL /NDL /NJH /NJS /NP | Out-Null',
    '  if ($LASTEXITCODE -ge 8) { throw "robocopy root failed: $LASTEXITCODE" }',
    '  if (Test-Path -LiteralPath $StagingDir) {',
    '    Remove-Item -LiteralPath $StagingDir -Recurse -Force -ErrorAction SilentlyContinue',
    '  }',
    '  $exePath = Join-Path $TargetDir $ExeName',
    '  Start-Process -FilePath $exePath -WorkingDirectory $TargetDir',
    '} catch {',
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
  if (launchRes.error) {
    throw launchRes.error
  }
  if (typeof launchRes.status === 'number' && launchRes.status !== 0) {
    throw new Error(`Failed to launch portable updater (exit ${launchRes.status})`)
  }
  return scriptPath
}
