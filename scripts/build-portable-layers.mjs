import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  EMPTY_SHA256,
  EMPTY_ZIP_BUFFER,
  MAC_PORTABLE_ENGINE_BINARIES,
  MAX_ASAR_HEADER_BYTES,
  PORTABLE_LAYER_ORDER,
  WINDOWS_PORTABLE_ENGINE_BINARIES,
  classifyAsarEntryLayer,
  getPortableLayerFileNames,
  getPortableManifestFileName,
  inspectZipCentralDirectory,
  isEngineBinaryFileName,
  parseAsarArchiveWithFs,
  parseAsarHeaderJson,
  readExactSync,
  serializeAsarPickleHeader,
} from './lib/portable-archive-core.mjs'

export {
  EMPTY_SHA256,
  EMPTY_ZIP_BUFFER,
  MAC_PORTABLE_ENGINE_BINARIES,
  MAX_ASAR_HEADER_BYTES,
  WINDOWS_PORTABLE_ENGINE_BINARIES,
  classifyAsarEntryLayer,
  getPortableLayerFileNames,
  getPortableManifestFileName,
  parseAsarHeaderJson,
  serializeAsarPickleHeader,
}

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')

export const LAYER_FILENAMES = getPortableLayerFileNames('win32', 'x64')

const FORBIDDEN_LAYER_BASENAMES = new Set(['elevate.exe'])

export function parseAsarArchive(asarPath) {
  return parseAsarArchiveWithFs(asarPath, fs)
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').toLowerCase()
}

function sha256File(filePath) {
  const fd = fs.openSync(filePath, 'r')
  try {
    const stat = fs.fstatSync(fd)
    const hash = crypto.createHash('sha256')
    const chunk = Buffer.allocUnsafe(Math.min(64 * 1024, Math.max(1, stat.size)))
    let offset = 0
    while (offset < stat.size) {
      const toRead = Math.min(chunk.length, stat.size - offset)
      const bytesRead = fs.readSync(fd, chunk, 0, toRead, offset)
      if (bytesRead <= 0) {
        throw new Error(`Unexpected EOF while hashing ${filePath}`)
      }
      hash.update(chunk.subarray(0, bytesRead))
      offset += bytesRead
    }
    return { size: stat.size, sha256: hash.digest('hex').toLowerCase() }
  } finally {
    fs.closeSync(fd)
  }
}

function writeAllSync(fd, buffer) {
  let pos = 0
  while (pos < buffer.length) {
    const written = fs.writeSync(fd, buffer, pos, buffer.length - pos)
    if (written <= 0) {
      throw new Error('Short write returned 0 bytes')
    }
    pos += written
  }
}

function collectSortedRelativeFiles(rootDir) {
  const relFiles = []
  const walk = (absDir, prefix) => {
    const entries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )
    for (const entry of entries) {
      const fullPath = path.join(absDir, entry.name)
      const relPosix = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        walk(fullPath, relPosix)
        continue
      }
      relFiles.push(relPosix)
    }
  }
  walk(rootDir, '')
  return relFiles
}

/**
 * Creates a ZIP archive with deterministic, sorted POSIX `/` entry names and no directory entries.
 * Uses `EMPTY_ZIP_BUFFER` for empty layers, `/usr/bin/zip -y -D -q -X -@` on macOS (preserving
 * mode bits and refusing symlink dereference), and .NET `ZipArchive` via env vars on Windows.
 */
export function writeZipWithPosixPaths(srcDir, zipPath, platform = process.platform) {
  const resolvedSrc = path.resolve(srcDir)
  const resolvedZip = path.resolve(zipPath)
  fs.rmSync(resolvedZip, { force: true })
  fs.mkdirSync(path.dirname(resolvedZip), { recursive: true })

  const relFiles = collectSortedRelativeFiles(resolvedSrc)
  if (relFiles.length === 0) {
    fs.writeFileSync(resolvedZip, EMPTY_ZIP_BUFFER)
    return
  }

  if (platform === 'darwin') {
    execFileSync('/usr/bin/zip', ['-y', '-D', '-q', '-X', '-@', resolvedZip], {
      cwd: resolvedSrc,
      input: `${relFiles.join('\n')}\n`,
      timeout: 180_000,
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return
  }

  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.IO.Compression',
    'Add-Type -AssemblyName System.IO.Compression.FileSystem',
    '$srcDir = [System.IO.Path]::GetFullPath($env:GBF_LAYER_SRC_DIR)',
    '$zipPath = [System.IO.Path]::GetFullPath($env:GBF_LAYER_ZIP_PATH)',
    "$srcPrefix = $srcDir.TrimEnd('\\', '/') + [System.IO.Path]::DirectorySeparatorChar",
    'if (Test-Path -LiteralPath $zipPath) { Remove-Item -LiteralPath $zipPath -Force }',
    '$zipDir = [System.IO.Path]::GetDirectoryName($zipPath)',
    'if ($zipDir -and -not (Test-Path -LiteralPath $zipDir)) { New-Item -ItemType Directory -Path $zipDir -Force | Out-Null }',
    '$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)',
    'try {',
    '  $files = Get-ChildItem -LiteralPath $srcDir -Recurse -File -Force | Sort-Object FullName',
    '  foreach ($f in $files) {',
    "    $rel = $f.FullName.Substring($srcPrefix.Length).Replace('\\', '/')",
    '    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $f.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal)',
    '  }',
    '} finally {',
    '  $archive.Dispose()',
    '}',
  ].join('; ')

  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
    windowsHide: true,
    timeout: 180_000,
    env: {
      ...process.env,
      GBF_LAYER_SRC_DIR: resolvedSrc,
      GBF_LAYER_ZIP_PATH: resolvedZip,
    },
    stdio: 'pipe',
  })
}

function extractZipForVerification(zipPath, destDir, platform = process.platform) {
  const { entryNames } = inspectZipCentralDirectory(zipPath, { fsImpl: fs })
  fs.rmSync(destDir, { recursive: true, force: true })
  fs.mkdirSync(destDir, { recursive: true })
  if (entryNames.length === 0) {
    return
  }
  if (platform === 'darwin') {
    execFileSync('/usr/bin/unzip', ['-q', '-o', path.resolve(zipPath), '-d', path.resolve(destDir)], {
      timeout: 180_000,
      stdio: 'pipe',
    })
    return
  }
  try {
    execFileSync('tar.exe', ['-xf', zipPath, '-C', destDir], {
      windowsHide: true,
      timeout: 180_000,
      stdio: 'pipe',
    })
  } catch {
    fs.rmSync(destDir, { recursive: true, force: true })
    fs.mkdirSync(destDir, { recursive: true })
    const psCmd =
      "$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath $env:GBF_ZIP_PATH -DestinationPath $env:GBF_DEST_DIR -Force"
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      windowsHide: true,
      timeout: 180_000,
      env: {
        ...process.env,
        GBF_ZIP_PATH: path.resolve(zipPath),
        GBF_DEST_DIR: path.resolve(destDir),
      },
      stdio: 'pipe',
    })
  }
}

/** Validates every Central Directory entry in a generated layer ZIP via the shared core inspector. */
export function verifyLayerZipEntries(zipPath) {
  return inspectZipCentralDirectory(zipPath, {
    fsImpl: fs,
    requirePosixSeparators: true,
    forbidBaseNamesLower: FORBIDDEN_LAYER_BASENAMES,
  }).entryNames
}

function resolveResourcesDir(unpackedDir, platform) {
  if (platform === 'win32') {
    return path.join(unpackedDir, 'resources')
  }
  if (unpackedDir.toLowerCase().endsWith('.app')) {
    return path.join(unpackedDir, 'Contents', 'Resources')
  }
  const bundles = fs
    .readdirSync(unpackedDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.toLowerCase().endsWith('.app'))
    .sort((a, b) => a.name.localeCompare(b.name))
  if (bundles.length !== 1) {
    throw new Error(
      `Expected exactly one .app bundle under ${unpackedDir}, found ${bundles.length}`,
    )
  }
  return path.join(unpackedDir, bundles[0].name, 'Contents', 'Resources')
}

function walkExtraResources(resourcesDir, platform = 'win32') {
  const entries = []
  const walk = (absDir, prefix) => {
    const dirEntries = fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )
    for (const dirEntry of dirEntries) {
      const absPath = path.join(absDir, dirEntry.name)
      const relPosix = prefix ? `${prefix}/${dirEntry.name}` : dirEntry.name
      const lower = relPosix.toLowerCase()
      const baseLower = dirEntry.name.toLowerCase()

      if (lower === 'app.asar.unpacked') {
        throw new Error('resources/app.asar.unpacked is not supported for layered portable updates')
      }
      if (lower === 'app.asar' || lower === 'app-update.yml') {
        continue
      }
      if (baseLower === 'elevate.exe' || baseLower === '.engine-meta.json') {
        continue
      }
      if (platform === 'darwin' && baseLower === '.ds_store') {
        continue
      }

      const stat = fs.lstatSync(absPath)
      if (stat.isSymbolicLink()) {
        throw new Error(`Symlink in resources/ is not supported: ${relPosix}`)
      }
      if (stat.isDirectory()) {
        if (platform === 'darwin') {
          if (baseLower.endsWith('.lproj')) {
            continue
          }
          if (baseLower.endsWith('.app') || baseLower.endsWith('.framework')) {
            throw new Error(`Nested bundle in Contents/Resources/ is not supported: ${relPosix}`)
          }
        }
        walk(absPath, relPosix)
        continue
      }
      if (!stat.isFile()) {
        throw new Error(`Unsupported special file in resources/: ${relPosix}`)
      }
      if (
        platform === 'darwin' &&
        (baseLower.endsWith('.app') ||
          baseLower.endsWith('.framework') ||
          baseLower.endsWith('.lproj'))
      ) {
        throw new Error(`macOS extraResource must not contain bundle/lproj path: ${relPosix}`)
      }
      const layer = lower.startsWith('engine/') ? 'engine' : 'static'
      entries.push({ absPath, relPosix, layer })
    }
  }
  walk(resourcesDir, '')
  return entries
}

function rebuildAsarFromLayerDirs({ headerJsonBytes, layerDirs, outputAsarPath }) {
  const parsed = parseAsarHeaderJson(headerJsonBytes)
  const headerBuf = serializeAsarPickleHeader(headerJsonBytes)
  const nonEmpty = parsed.files.filter((e) => e.size > 0).sort((a, b) => a.offset - b.offset)

  fs.mkdirSync(path.dirname(outputAsarPath), { recursive: true })
  const outFd = fs.openSync(outputAsarPath, 'w')
  try {
    const hash = crypto.createHash('sha256')
    hash.update(headerBuf)
    writeAllSync(outFd, headerBuf)
    let written = headerBuf.length
    for (const entry of nonEmpty) {
      const layerDir = layerDirs[entry.layer]
      if (!layerDir) {
        throw new Error(`Roundtrip self-check missing layer directory: ${entry.layer}`)
      }
      const filePath = path.join(layerDir, ...entry.path.split('/'))
      const data = fs.readFileSync(filePath)
      if (data.length !== entry.size || sha256Buffer(data) !== entry.sha256) {
        throw new Error(`Roundtrip self-check mismatch for ASAR entry: ${entry.path}`)
      }
      hash.update(data)
      writeAllSync(outFd, data)
      written += data.length
    }
    return { size: written, sha256: hash.digest('hex').toLowerCase() }
  } finally {
    fs.closeSync(outFd)
  }
}

export function buildPortableLayers(options = {}) {
  const platform = String(options.platform ?? process.platform)
  if (platform !== 'win32' && platform !== 'darwin') {
    throw new Error(`Unsupported portable layer platform: ${platform}`)
  }
  const arch = String(options.arch ?? (platform === 'darwin' ? 'universal' : 'x64'))
  const layerFileNames = getPortableLayerFileNames(platform, arch)
  const manifestFileNameBase = platform === 'darwin'
    ? /^portable-manifest-darwin-universal-electron.*\.json$/i
    : /^portable-manifest-electron.*\.json$/i
  const defaultUnpackedDir =
    platform === 'darwin'
      ? path.join(ROOT_DIR, 'release', 'mac-universal')
      : path.join(ROOT_DIR, 'release', 'win-unpacked')
  const unpackedDir = path.resolve(options.unpackedDir ?? defaultUnpackedDir)
  const outDir = path.resolve(options.outDir ?? path.join(ROOT_DIR, 'release-patch'))
  const pkgJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'))
  const appVersion = String(options.appVersion ?? pkgJson.version ?? '').trim().replace(/^v/i, '')
  let electronVersion = String(options.electronVersion ?? '').trim().replace(/^v/i, '')
  if (!electronVersion) {
    const electronPkg = JSON.parse(
      fs.readFileSync(path.join(ROOT_DIR, 'node_modules', 'electron', 'package.json'), 'utf8'),
    )
    electronVersion = String(electronPkg.version ?? '').trim().replace(/^v/i, '')
  }
  if (!appVersion || !electronVersion) {
    throw new Error('appVersion and electronVersion must be non-empty')
  }

  const resourcesDir = resolveResourcesDir(unpackedDir, platform)
  const asarPath = path.join(resourcesDir, 'app.asar')
  if (!fs.existsSync(asarPath)) {
    throw new Error(`Missing app.asar at ${asarPath}`)
  }

  const officialAsar = sha256File(asarPath)
  const parsedAsar = parseAsarArchive(asarPath)

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-portable-layers-'))
  try {
    const layerStageDirs = {}
    for (const layer of PORTABLE_LAYER_ORDER) {
      const dir = path.join(tempRoot, 'layers', layer)
      fs.mkdirSync(dir, { recursive: true })
      layerStageDirs[layer] = dir
    }

    // Export ASAR entries into code / fonts / deps staging directories.
    const asarFd = fs.openSync(asarPath, 'r')
    try {
      for (const entry of parsedAsar.files) {
        const destPath = path.join(layerStageDirs[entry.layer], ...entry.path.split('/'))
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        if (entry.size === 0) {
          fs.writeFileSync(destPath, Buffer.alloc(0))
          continue
        }
        const buf = Buffer.allocUnsafe(entry.size)
        readExactSync(fs, asarFd, buf, parsedAsar.payloadStart + entry.offset)
        if (sha256Buffer(buf) !== entry.sha256) {
          throw new Error(`Source app.asar entry failed SHA-256 integrity check: ${entry.path}`)
        }
        fs.writeFileSync(destPath, buf)
      }
    } finally {
      fs.closeSync(asarFd)
    }

    // Scan and export extraResources into engine / static staging directories.
    const rawExtraEntries = walkExtraResources(resourcesDir, platform)
    const extraResources = []
    let hasEngineBinary = false
    for (const item of rawExtraEntries) {
      const { size, sha256 } = sha256File(item.absPath)
      const destPath = path.join(layerStageDirs[item.layer], ...item.relPosix.split('/'))
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      fs.copyFileSync(item.absPath, destPath)
      if (platform === 'darwin') {
        const srcMode = fs.statSync(item.absPath).mode & 0o777
        fs.chmodSync(destPath, srcMode)
      }
      if (
        item.layer === 'engine' &&
        isEngineBinaryFileName(path.posix.basename(item.relPosix), platform)
      ) {
        hasEngineBinary = true
      }
      extraResources.push({
        path: item.relPosix,
        size,
        sha256,
        layer: item.layer,
      })
    }
    if (!hasEngineBinary) {
      throw new Error('No Go Accelerator engine binary found under resources/engine/')
    }

    fs.mkdirSync(outDir, { recursive: true })
    // Remove stale manifests only for the target platform so cross-platform folders stay intact.
    for (const existing of fs.readdirSync(outDir)) {
      if (manifestFileNameBase.test(existing)) {
        fs.rmSync(path.join(outDir, existing), { force: true })
      }
    }
    const manifestFileName = getPortableManifestFileName(platform, arch, electronVersion)
    const layers = {}
    for (const layer of PORTABLE_LAYER_ORDER) {
      const zipFileName = layerFileNames[layer]
      const zipPath = path.join(outDir, zipFileName)
      writeZipWithPosixPaths(layerStageDirs[layer], zipPath, platform)
      verifyLayerZipEntries(zipPath)
      const zipDigest = sha256File(zipPath)
      layers[layer] = {
        file: zipFileName,
        size: zipDigest.size,
        sha256: zipDigest.sha256,
      }
    }

    const manifest = {
      schemaVersion: 1,
      appVersion,
      platform,
      arch,
      electronVersion,
      asar: {
        sha256: officialAsar.sha256,
        size: officialAsar.size,
        headerJsonBase64: parsedAsar.headerJsonBytes.toString('base64'),
      },
      extraResources,
      layers,
    }

    const manifestPath = path.join(outDir, manifestFileName)
    fs.writeFileSync(manifestPath, `${JSON.stringify(manifest)}\n`, 'utf8')

    // Hard gate: roundtrip extract all 5 layer ZIPs, rebuild app.asar, and verify every extraResource.
    const verifyLayerDirs = {}
    for (const layer of PORTABLE_LAYER_ORDER) {
      const extractDir = path.join(tempRoot, 'verify', layer)
      extractZipForVerification(path.join(outDir, layerFileNames[layer]), extractDir, platform)
      verifyLayerDirs[layer] = extractDir
    }
    const rebuiltPath = path.join(tempRoot, 'verify', 'app.asar')
    const rebuilt = rebuildAsarFromLayerDirs({
      headerJsonBytes: Buffer.from(manifest.asar.headerJsonBase64, 'base64'),
      layerDirs: verifyLayerDirs,
      outputAsarPath: rebuiltPath,
    })
    if (rebuilt.size !== officialAsar.size || rebuilt.sha256 !== officialAsar.sha256) {
      throw new Error(
        `Roundtrip app.asar verification failed: expected ${officialAsar.size}/${officialAsar.sha256}, got ${rebuilt.size}/${rebuilt.sha256}`,
      )
    }
    for (const resEntry of extraResources) {
      if (platform === 'darwin') {
        const lowerSegs = resEntry.path.toLowerCase().split('/')
        if (
          lowerSegs.some(
            (seg) => seg.endsWith('.app') || seg.endsWith('.framework') || seg.endsWith('.lproj'),
          )
        ) {
          throw new Error(`macOS extraResource must not contain bundle/lproj path: ${resEntry.path}`)
        }
      }
      const extractedPath = path.join(verifyLayerDirs[resEntry.layer], ...resEntry.path.split('/'))
      if (!fs.existsSync(extractedPath)) {
        throw new Error(`Roundtrip extraResource missing from ${resEntry.layer} ZIP: ${resEntry.path}`)
      }
      const actual = sha256File(extractedPath)
      if (actual.size !== resEntry.size || actual.sha256 !== resEntry.sha256) {
        throw new Error(`Roundtrip extraResource mismatch in ${resEntry.layer} ZIP: ${resEntry.path}`)
      }
      if (
        platform === 'darwin' &&
        resEntry.layer === 'engine' &&
        isEngineBinaryFileName(path.posix.basename(resEntry.path), platform)
      ) {
        const mode = fs.statSync(extractedPath).mode
        if ((mode & 0o111) === 0) {
          throw new Error(`Roundtrip macOS engine binary lost executable bit: ${resEntry.path}`)
        }
      }
    }

    return {
      manifestPath,
      manifestFileName,
      manifest,
      outDir,
      roundtripVerified: true,
    }
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  }
}

function parseCliArgs(argv) {
  const opts = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = argv[i + 1]
    if (arg === '--unpacked-dir' && next) {
      opts.unpackedDir = next
      i += 1
    } else if (arg === '--out-dir' && next) {
      opts.outDir = next
      i += 1
    } else if (arg === '--version' && next) {
      opts.appVersion = next
      i += 1
    } else if (arg === '--electron-version' && next) {
      opts.electronVersion = next
      i += 1
    } else if (arg === '--platform' && next) {
      opts.platform = next
      i += 1
    } else if (arg === '--arch' && next) {
      opts.arch = next
      i += 1
    } else {
      throw new Error(`Unknown or incomplete argument: ${arg}`)
    }
  }
  return opts
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseCliArgs(process.argv.slice(2))
  const result = buildPortableLayers(opts)
  console.log(`Built portable layers in ${result.outDir}`)
  console.log(`Manifest: ${result.manifestFileName} (${fs.statSync(result.manifestPath).size} bytes)`)
  for (const layer of PORTABLE_LAYER_ORDER) {
    const info = result.manifest.layers[layer]
    console.log(`  ${layer.padEnd(6)} ${info.file.padEnd(32)} ${info.size} bytes  ${info.sha256}`)
  }
  console.log(`Roundtrip ASAR verified: ${result.manifest.asar.size} bytes  ${result.manifest.asar.sha256}`)
}
