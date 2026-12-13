import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')
const DEFAULT_OUT_DIR = path.join(REPO_ROOT, 'resources', 'engine')
const GITHUB_REPO = 'Sagisawa/GBF-Accelerator'

function loadLocalEnvFiles() {
  for (const fileName of ['.env', '.env.local']) {
    const envPath = path.join(REPO_ROOT, fileName)
    if (!fs.existsSync(envPath)) continue
    let content = ''
    try {
      content = fs.readFileSync(envPath, 'utf8')
    } catch {
      continue
    }
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eqIdx = line.indexOf('=')
      if (eqIdx <= 0) continue
      const key = line.slice(0, eqIdx).trim()
      let val = line.slice(eqIdx + 1).trim()
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1)
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val
      }
    }
  }
}

loadLocalEnvFiles()

function printHelp() {
  console.log(`Usage: node scripts/sync-engine.mjs [options]

Synchronizes the GBF_Accelerator native Go binary into resources/engine/
for local development and electron-builder packaging.

Options:
  --source <auto|local|release>  Sync source (default: auto)
  --local-path <path>            Explicit local engine binary path (or set GBF_ACCELERATOR_BIN)
  --tag <tag>                    GitHub Release tag when using release source (default: latest)
  --platform <win32|darwin>      Target platform binary (default: current process.platform)
  --out <dir>                    Destination directory (default: resources/engine)
  --force                        Overwrite existing binary even if hash matches
  -h, --help                     Show this help message
`)
}

function parseArgs(argv) {
  const opts = {
    source: (process.env.GBF_ENGINE_SOURCE || 'auto').toLowerCase(),
    localPath: process.env.GBF_ACCELERATOR_BIN || '',
    tag: process.env.GBF_ACCELERATOR_TAG || 'latest',
    platform: process.platform,
    outDir: DEFAULT_OUT_DIR,
    force: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      printHelp()
      process.exit(0)
    } else if (arg === '--force') {
      opts.force = true
    } else if (arg === '--source') {
      opts.source = (argv[++i] || '').toLowerCase()
    } else if (arg === '--local-path') {
      opts.localPath = argv[++i] || ''
    } else if (arg === '--tag') {
      opts.tag = argv[++i] || 'latest'
    } else if (arg === '--platform') {
      opts.platform = argv[++i] || process.platform
    } else if (arg === '--out') {
      opts.outDir = path.resolve(argv[++i] || DEFAULT_OUT_DIR)
    } else {
      throw new Error(`Unknown argument: ${arg}`)
    }
  }

  if (!['auto', 'local', 'release'].includes(opts.source)) {
    throw new Error(`Invalid --source "${opts.source}". Expected auto, local, or release.`)
  }
  if (!['win32', 'darwin', 'linux'].includes(opts.platform)) {
    throw new Error(`Unsupported --platform "${opts.platform}".`)
  }

  return opts
}

function getBinaryName(platform) {
  return platform === 'win32' ? 'GBF_Accelerator.exe' : 'GBF_Accelerator'
}

function getTargetBinaryName(platform) {
  return platform === 'win32' ? 'Chrome.exe' : 'Chrome'
}

function cleanupLegacyBinaries(outDir, keepFileName) {
  const legacyNames = [
    'GBF_Accelerator',
    'GBF_Accelerator.exe',
    'Google Chrome',
    'Google Chrome.exe',
    'chrome',
    'chrome.exe',
    'Chrome',
    'Chrome.exe',
  ]
  const keepLower = keepFileName.toLowerCase()
  for (const name of legacyNames) {
    if (name.toLowerCase() === keepLower) continue
    const target = path.join(outDir, name)
    if (isFile(target)) {
      fs.rmSync(target, { force: true })
    }
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256')
  hash.update(fs.readFileSync(filePath))
  return hash.digest('hex').toLowerCase()
}

function isFile(targetPath) {
  try {
    return fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()
  } catch {
    return false
  }
}

function copyAtomic(srcPath, destPath, platform) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const tmpPath = `${destPath}.tmp-${process.pid}`
  fs.copyFileSync(srcPath, tmpPath)
  if (platform !== 'win32' && process.platform !== 'win32') {
    fs.chmodSync(tmpPath, 0o755)
  }
  fs.renameSync(tmpPath, destPath)
  if (platform !== 'win32' && process.platform !== 'win32') {
    fs.chmodSync(destPath, 0o755)
  }
  if (platform === 'darwin' && process.platform === 'darwin') {
    try {
      execFileSync('xattr', ['-d', 'com.apple.quarantine', destPath], { stdio: 'ignore' })
    } catch {
      // Attribute absent or xattr unavailable
    }
    try {
      execFileSync('codesign', ['--verify', '--strict', destPath], { stdio: 'ignore' })
    } catch {
      try {
        execFileSync('codesign', ['--force', '--sign', '-', destPath], { stdio: 'ignore' })
      } catch {
        // Ignore codesign errors when Command Line Tools are unavailable
      }
    }
  }
}

function readMeta(metaPath) {
  if (!isFile(metaPath)) return null
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  } catch {
    return null
  }
}

function writeMeta(metaPath, meta) {
  fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8')
}

/**
 * Records the engine ref the browser build should be paired with, in a file CI can read.
 *
 * The workflow used to hard-code this, which silently drifted: the pin said v2.6.0 while the
 * local engine had already moved to v2.6.1, so a tagged release would have shipped an older
 * engine than the build that was tested. Writing it here keeps the pin in the repository (so a
 * tag stays reproducible) without anyone having to remember to bump it by hand.
 */
const ENGINE_REF_FILE = path.join(REPO_ROOT, 'engine-ref.txt')

function writeEngineRef(tag) {
  const next = `${tag}\n`
  try {
    if (fs.readFileSync(ENGINE_REF_FILE, 'utf8') === next) return
  } catch {
    // Missing or unreadable; rewrite below.
  }
  fs.writeFileSync(ENGINE_REF_FILE, next, 'utf8')
  console.log(`[sync-engine] Recorded engine ref ${tag} -> engine-ref.txt`)
}

function findLocalCandidate(platform, explicitLocalPath) {
  const exeName = getBinaryName(platform)
  if (explicitLocalPath) {
    const resolved = path.resolve(explicitLocalPath)
    if (!isFile(resolved)) {
      throw new Error(`Configured local engine binary not found: ${resolved}`)
    }
    return resolved
  }

  const candidates = []
  if (platform === 'win32') {
    candidates.push(path.resolve(REPO_ROOT, '..', 'go-Accelerator', 'bin', 'GBF_Accelerator.exe'))
  } else if (platform === 'darwin') {
    candidates.push(
      path.resolve(REPO_ROOT, '..', 'go-Accelerator', 'bin', 'GBF_Accelerator_darwin_universal'),
      path.resolve(REPO_ROOT, '..', 'go-Accelerator', 'bin', 'GBF_Accelerator'),
      '/Applications/GBF_Accelerator.app/Contents/MacOS/GBF_Accelerator',
    )
  } else {
    candidates.push(path.resolve(REPO_ROOT, '..', 'go-Accelerator', 'bin', exeName))
  }

  for (const candidate of candidates) {
    if (candidate && isFile(candidate)) {
      return path.resolve(candidate)
    }
  }
  return null
}

function syncFromLocal(candidatePath, destPath, metaPath, opts) {
  const srcHash = sha256File(candidatePath)
  if (!opts.force && isFile(destPath)) {
    const destHash = sha256File(destPath)
    if (destHash === srcHash) {
      console.log(`[sync-engine] Up to date (local): ${destPath} (${srcHash.slice(0, 12)})`)
      return
    }
  }

  copyAtomic(candidatePath, destPath, opts.platform)
  writeMeta(metaPath, {
    source: 'local',
    originPath: candidatePath,
    platform: opts.platform,
    binarySha256: srcHash,
    syncedAt: new Date().toISOString(),
  })
  console.log(`[sync-engine] Copied local engine: ${candidatePath} -> ${destPath}`)
}

const TRUSTED_GITHUB_HOSTS = new Set([
  'github.com',
  'api.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
  'codeload.github.com',
])

/** Only GitHub-owned HTTPS hosts may receive the Authorization header. */
function isTrustedGithubUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl))
    return parsed.protocol === 'https:' && TRUSTED_GITHUB_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

function buildGithubHeaders(accept = 'application/vnd.github+json', requestUrl = '') {
  const headers = {
    'User-Agent': 'gbf-accelerator-browser-sync-engine',
    Accept: accept,
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (token && isTrustedGithubUrl(requestUrl)) {
    headers.Authorization = `Bearer ${token}`
  }
  return headers
}

function psQuote(value) {
  // PowerShell 5.1 treats the Unicode single-quote variants as string delimiters too.
  return `'${String(value).replace(/['\u2018\u2019\u201a\u201b]/g, (m) => m + m)}'`
}

const ZIP_EOCD_SIGNATURE = 0x06054b50
const ZIP_CENTRAL_SIGNATURE = 0x02014b50
const MAX_ZIP_ENTRIES = 20000
const MAX_ZIP_TOTAL_UNCOMPRESSED = 1.5 * 1024 * 1024 * 1024

function isUnsafeZipEntryName(name) {
  if (!name || /[\0\r\n]/.test(name)) return true
  const normalized = name.replace(/\\/g, '/')
  if (normalized.startsWith('/')) return true
  if (/^[A-Za-z]:/.test(normalized)) return true
  return normalized.split('/').some((segment) => segment === '..')
}

/**
 * Validates the ZIP central directory before any extraction tool sees the archive.
 * Mirrors `validatePortableZipArchive` in the Electron updater.
 */
function validateZipEntries(zipPath) {
  const stat = fs.statSync(zipPath)
  if (!stat.isFile() || stat.size < 22) {
    throw new Error('Engine archive is not a valid ZIP file')
  }
  const tailSize = Math.min(stat.size, 65557)
  const tail = Buffer.alloc(tailSize)
  const fd = fs.openSync(zipPath, 'r')
  try {
    fs.readSync(fd, tail, 0, tailSize, stat.size - tailSize)
  } finally {
    fs.closeSync(fd)
  }
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === ZIP_EOCD_SIGNATURE) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Engine archive is missing its ZIP central directory')
  const entryCount = tail.readUInt16LE(eocd + 10)
  const centralSize = tail.readUInt32LE(eocd + 12)
  const centralOffset = tail.readUInt32LE(eocd + 16)
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new Error('ZIP64 engine archives are not supported')
  }
  if (entryCount > MAX_ZIP_ENTRIES) throw new Error('Engine archive contains too many entries')
  if (centralSize > 32 * 1024 * 1024 || centralOffset + centralSize > stat.size) {
    throw new Error('Engine archive central directory is out of bounds')
  }
  const dir = Buffer.alloc(centralSize)
  if (centralSize > 0) {
    const dirFd = fs.openSync(zipPath, 'r')
    try {
      fs.readSync(dirFd, dir, 0, centralSize, centralOffset)
    } finally {
      fs.closeSync(dirFd)
    }
  }
  let offset = 0
  let totalUncompressed = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > dir.length) throw new Error('Engine archive central directory is truncated')
    if (dir.readUInt32LE(offset) !== ZIP_CENTRAL_SIGNATURE) {
      throw new Error('Engine archive central directory is malformed')
    }
    const uncompressedSize = dir.readUInt32LE(offset + 24)
    const nameLength = dir.readUInt16LE(offset + 28)
    const extraLength = dir.readUInt16LE(offset + 30)
    const commentLength = dir.readUInt16LE(offset + 32)
    const externalAttributes = dir.readUInt32LE(offset + 38)
    const nameStart = offset + 46
    const nameEnd = nameStart + nameLength
    if (nameEnd > dir.length) throw new Error('Engine archive central directory is truncated')
    const name = dir.subarray(nameStart, nameEnd).toString('utf8')
    if (isUnsafeZipEntryName(name)) {
      throw new Error('Engine archive contains an unsafe entry path')
    }
    if (((externalAttributes >>> 16) & 0o170000) === 0o120000) {
      throw new Error('Engine archive contains a symbolic link entry')
    }
    totalUncompressed += uncompressedSize
    if (totalUncompressed > MAX_ZIP_TOTAL_UNCOMPRESSED) {
      throw new Error('Engine archive expands beyond the allowed size')
    }
    offset = nameEnd + extraLength + commentLength
  }
}

async function fetchJsonWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs)
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal })
    if (!resp.ok) {
      const body = await resp.text().catch(() => '')
      throw new Error(`HTTP ${resp.status} for ${url}: ${body.slice(0, 300)}`)
    }
    return await resp.json()
  } catch (err) {
    if (process.platform === 'win32') {
      const psCmd = `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $r = Invoke-RestMethod -Uri ${psQuote(url)} -Headers @{ 'User-Agent' = 'gbf-accelerator-browser-sync-engine'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 20; $r | ConvertTo-Json -Depth 10 -Compress`
      const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
        encoding: 'utf8',
      })
      return JSON.parse(out)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

async function fetchBufferWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`Download timed out after ${timeoutMs}ms`)), timeoutMs)
  try {
    const resp = await fetch(url, { ...options, signal: controller.signal })
    if (!resp.ok) {
      throw new Error(`Failed to download ${url}: HTTP ${resp.status}`)
    }
    return Buffer.from(await resp.arrayBuffer())
  } finally {
    clearTimeout(timer)
  }
}

async function downloadFile(url, destPath) {
  let lastErr = null
  try {
    const buffer = await fetchBufferWithTimeout(
      url,
      { headers: buildGithubHeaders('application/octet-stream', url) },
      25_000,
    )
    fs.writeFileSync(destPath, buffer)
    return
  } catch (err) {
    lastErr = err
  }

  if (process.platform === 'win32') {
    console.warn(
      `[sync-engine] Direct fetch failed (${lastErr instanceof Error ? lastErr.message : String(lastErr)}), retrying via Windows system proxy...`,
    )
    const psCmd = `[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; $ProgressPreference = 'SilentlyContinue'; Invoke-WebRequest -Uri ${psQuote(url)} -OutFile ${psQuote(destPath)} -Headers @{ 'User-Agent' = 'gbf-accelerator-browser-sync-engine' } -TimeoutSec 60 -UseBasicParsing`
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      stdio: 'inherit',
    })
    return
  }

  console.warn(
    `[sync-engine] Download attempt 1 failed (${lastErr instanceof Error ? lastErr.message : String(lastErr)}), retrying...`,
  )
  const buffer = await fetchBufferWithTimeout(
    url,
    { headers: buildGithubHeaders('application/octet-stream', url) },
    60_000,
  )
  fs.writeFileSync(destPath, buffer)
}

async function fetchReleaseMetadata(tag) {
  const endpoint =
    tag === 'latest'
      ? `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`
      : `https://api.github.com/repos/${GITHUB_REPO}/releases/tags/${encodeURIComponent(tag)}`

  return fetchJsonWithTimeout(endpoint, { headers: buildGithubHeaders('application/vnd.github+json', endpoint) }, 20_000)
}

function selectReleaseAsset(release, platform) {
  const assets = Array.isArray(release.assets) ? release.assets : []
  if (platform === 'win32') {
    return assets.find((a) => /^GBF_Accelerator_.*_GUI\.zip$/i.test(a.name || ''))
  }
  if (platform === 'darwin') {
    return (
      assets.find((a) => /^GBF_Accelerator_.*_macOS_universal2\.zip$/i.test(a.name || '')) ??
      assets.find((a) => /^GBF_Accelerator_.*_(?:macOS|darwin).*\.zip$/i.test(a.name || ''))
    )
  }
  return null
}

function extractZip(zipPath, extractDir) {
  validateZipEntries(zipPath)
  fs.mkdirSync(extractDir, { recursive: true })
  if (process.platform === 'win32') {
    const psCmd =
      '$ErrorActionPreference = \'Stop\'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:GBF_ENGINE_ZIP, $env:GBF_ENGINE_DEST)'
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      stdio: 'inherit',
      env: { ...process.env, GBF_ENGINE_ZIP: zipPath, GBF_ENGINE_DEST: extractDir },
    })
  } else {
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', extractDir], { stdio: 'inherit' })
  }
}

function findFileRecursive(rootDir, targetFileName) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name)
    if (entry.isFile() && entry.name.toLowerCase() === targetFileName.toLowerCase()) {
      return fullPath
    }
    if (entry.isDirectory()) {
      const found = findFileRecursive(fullPath, targetFileName)
      if (found) return found
    }
  }
  return null
}

function findExtractedBinary(extractDir, platform) {
  const exeName = getBinaryName(platform)
  if (platform === 'darwin') {
    const appBin = path.join(extractDir, 'GBF_Accelerator.app', 'Contents', 'MacOS', exeName)
    if (isFile(appBin)) return appBin
  }
  return findFileRecursive(extractDir, exeName)
}

async function syncFromRelease(destPath, metaPath, opts) {
  console.log(`[sync-engine] Querying ${GITHUB_REPO} release (${opts.tag}) for ${opts.platform}...`)
  const release = await fetchReleaseMetadata(opts.tag)
  const asset = selectReleaseAsset(release, opts.platform)
  if (!asset || !asset.browser_download_url) {
    throw new Error(
      `No matching release asset for platform "${opts.platform}" in release "${release.tag_name}"`,
    )
  }

  if (!isTrustedGithubUrl(asset.browser_download_url)) {
    throw new Error('Release asset download URL is not a trusted GitHub host')
  }
  const assetDigest = typeof asset.digest === 'string' ? asset.digest.toLowerCase() : null
  const existingMeta = readMeta(metaPath)
  const metaMatchesRelease =
    !opts.force &&
    existingMeta &&
    existingMeta.source === 'release' &&
    existingMeta.tag === release.tag_name &&
    existingMeta.assetName === asset.name &&
    (!assetDigest || existingMeta.assetDigest === assetDigest) &&
    Boolean(existingMeta.binarySha256)

  if (metaMatchesRelease && isFile(destPath) && sha256File(destPath) === existingMeta.binarySha256) {
    console.log(
      `[sync-engine] Up to date (release ${release.tag_name}): ${destPath} (${existingMeta.binarySha256.slice(0, 12)})`,
    )
    return
  }

  if (metaMatchesRelease) {
    for (const legacyName of [
      'GBF_Accelerator.exe',
      'GBF_Accelerator',
      'Google Chrome.exe',
      'Google Chrome',
      'chrome.exe',
      'chrome',
      'Chrome.exe',
      'Chrome',
    ]) {
      const legacyPath = path.join(opts.outDir, legacyName)
      if (isFile(legacyPath) && sha256File(legacyPath) === existingMeta.binarySha256) {
        copyAtomic(legacyPath, destPath, opts.platform)
        console.log(
          `[sync-engine] Promoted ${legacyName} -> ${path.basename(destPath)} (${existingMeta.binarySha256.slice(0, 12)})`,
        )
        return
      }
    }
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-engine-sync-'))
  try {
    const zipPath = path.join(tempDir, path.basename(asset.name))
    const extractDir = path.join(tempDir, 'extracted')

    console.log(`[sync-engine] Downloading ${asset.name} (${asset.size ?? '?'} bytes)...`)
    await downloadFile(asset.browser_download_url, zipPath)

    if (assetDigest && assetDigest.startsWith('sha256:')) {
      const expected = assetDigest.slice('sha256:'.length)
      const actual = sha256File(zipPath)
      if (actual !== expected) {
        throw new Error(`Zip SHA-256 mismatch: expected ${expected}, got ${actual}`)
      }
    }

    extractZip(zipPath, extractDir)
    const extractedBin = findExtractedBinary(extractDir, opts.platform)
    if (!extractedBin) {
      throw new Error(`Could not find ${getBinaryName(opts.platform)} inside ${asset.name}`)
    }

    const binHash = sha256File(extractedBin)
    copyAtomic(extractedBin, destPath, opts.platform)
    writeMeta(metaPath, {
      source: 'release',
      repo: GITHUB_REPO,
      tag: release.tag_name,
      assetName: asset.name,
      assetDigest,
      platform: opts.platform,
      binarySha256: binHash,
      syncedAt: new Date().toISOString(),
    })
    writeEngineRef(release.tag_name)
    console.log(`[sync-engine] Installed ${release.tag_name} -> ${destPath} (${binHash.slice(0, 12)})`)
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const sourceExeName = getBinaryName(opts.platform)
  const targetExeName = getTargetBinaryName(opts.platform)
  const destPath = path.join(opts.outDir, targetExeName)
  const metaPath = path.join(opts.outDir, '.engine-meta.json')

  if (opts.source === 'local' || opts.source === 'auto') {
    const candidate = findLocalCandidate(opts.platform, opts.localPath)
    if (candidate) {
      syncFromLocal(candidate, destPath, metaPath, opts)
      cleanupLegacyBinaries(opts.outDir, targetExeName)
      return
    }
    if (opts.source === 'local') {
      throw new Error(
        `No local ${sourceExeName} binary found (checked --local-path, GBF_ACCELERATOR_BIN, and ../go-Accelerator/bin).`,
      )
    }
  }

  await syncFromRelease(destPath, metaPath, opts)
  cleanupLegacyBinaries(opts.outDir, targetExeName)
}

main().catch((err) => {
  console.error(`[sync-engine] Error: ${err instanceof Error ? err.message : String(err)}`)
  process.exit(1)
})
