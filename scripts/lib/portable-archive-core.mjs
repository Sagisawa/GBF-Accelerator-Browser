import fs from 'node:fs'
import path from 'node:path'

export const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
export const EMPTY_ZIP_BUFFER = Buffer.from(
  '504b0506000000000000000000000000000000000000',
  'hex',
)
export const MAX_ASAR_HEADER_BYTES = 16 * 1024 * 1024

export const WINDOWS_PORTABLE_ENGINE_BINARIES = [
  'Chrome.exe',
  'chrome.exe',
  'Google Chrome.exe',
  'GBF_Accelerator.exe',
]

export const MAC_PORTABLE_ENGINE_BINARIES = [
  'Chrome',
  'chrome',
  'Google Chrome',
  'GBF_Accelerator',
]

export const PORTABLE_LAYER_ORDER = ['code', 'fonts', 'deps', 'engine', 'static']

const WINDOWS_ENGINE_BINARY_NAMES_LOWER = new Set(
  WINDOWS_PORTABLE_ENGINE_BINARIES.map((name) => name.toLowerCase()),
)
const MAC_ENGINE_BINARY_NAMES_LOWER = new Set(
  MAC_PORTABLE_ENGINE_BINARIES.map((name) => name.toLowerCase()),
)
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i
const NON_NEGATIVE_INT_RE = /^(0|[1-9]\d*)$/
const FONT_EXT_RE = /\.(woff2?|ttf|otf)$/i
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/
const PORTABLE_MANIFEST_WIN_RE =
  /^portable-manifest-electron(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)\.json$/i
const PORTABLE_MANIFEST_MAC_RE =
  /^portable-manifest-darwin-universal-electron(\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?)\.json$/i
const STALE_MANIFEST_WIN_RE = /^portable-manifest-electron.*\.json$/i
const STALE_MANIFEST_MAC_RE = /^portable-manifest-darwin-universal-electron.*\.json$/i

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIRECTORY_SIGNATURE = 0x02014b50
const EOCD_MIN_SIZE = 22
const MAX_EOCD_SEARCH = 65_557
const DEFAULT_MAX_ZIP_ENTRIES = 20_000
const DEFAULT_MAX_ZIP_TOTAL_UNCOMPRESSED = 1.5 * 1024 * 1024 * 1024
const DEFAULT_MAX_CENTRAL_DIRECTORY_BYTES = 32 * 1024 * 1024

export function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function isEngineBinaryFileName(fileName, platform = 'win32') {
  const lower = String(fileName).toLowerCase()
  if (platform === 'darwin') {
    return MAC_ENGINE_BINARY_NAMES_LOWER.has(lower)
  }
  if (platform === 'win32') {
    return WINDOWS_ENGINE_BINARY_NAMES_LOWER.has(lower)
  }
  return false
}

export function getPortableManifestFileName(platform, arch, electronVersion) {
  const ver = String(electronVersion ?? '').trim()
  if (!ver) {
    throw new Error('electronVersion must be non-empty')
  }
  if (platform === 'win32' && arch === 'x64') {
    return `portable-manifest-electron${ver}.json`
  }
  if (platform === 'darwin' && arch === 'universal') {
    return `portable-manifest-darwin-universal-electron${ver}.json`
  }
  throw new Error(`Unsupported portable manifest target: ${String(platform)}/${String(arch)}`)
}

export function getPortableLayerFileNames(platform, arch) {
  if (platform === 'win32' && arch === 'x64') {
    return {
      code: 'app-code.zip',
      fonts: 'app-fonts.zip',
      deps: 'app-deps.zip',
      engine: 'engine-win-x64.zip',
      static: 'extra-static.zip',
    }
  }
  if (platform === 'darwin' && arch === 'universal') {
    return {
      code: 'darwin-universal-app-code.zip',
      fonts: 'darwin-universal-app-fonts.zip',
      deps: 'darwin-universal-app-deps.zip',
      engine: 'darwin-universal-engine.zip',
      static: 'darwin-universal-static.zip',
    }
  }
  throw new Error(`Unsupported portable layer target: ${String(platform)}/${String(arch)}`)
}

/** Parses platform, architecture, and Electron version from a portable manifest filename. */
export function parsePortableManifestFileName(name) {
  const trimmed = String(name ?? '').trim()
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

/** Returns the regex matching stale manifest filenames for a single platform only. */
export function getStaleManifestRegex(platform) {
  if (platform === 'darwin') return STALE_MANIFEST_MAC_RE
  if (platform === 'win32') return STALE_MANIFEST_WIN_RE
  throw new Error(`Unsupported portable manifest platform: ${String(platform)}`)
}

/**
 * Returns true if a normalized POSIX relative path under macOS `Contents/Resources/`
 * touches a `.app`, `.framework`, or `.lproj` bundle segment (forbidden in layer ZIPs).
 */
export function isForbiddenMacExtraResourcePath(posixRelPath) {
  return String(posixRelPath ?? '')
    .toLowerCase()
    .split('/')
    .some((seg) => seg.endsWith('.app') || seg.endsWith('.framework') || seg.endsWith('.lproj'))
}

/** Classifies one normalized POSIX path inside `app.asar` into its update layer. */
export function classifyAsarEntryLayer(relPath) {
  if (FONT_EXT_RE.test(relPath)) return 'fonts'
  if (relPath.startsWith('node_modules/')) return 'deps'
  return 'code'
}

/** Decodes a Base64 string strictly, rejecting whitespace/invalid characters and oversized payloads. */
export function decodeStrictBase64(raw, maxDecodedBytes) {
  if (typeof raw !== 'string' || raw.length === 0) {
    throw new Error('Base64 payload must be a non-empty string')
  }
  if (raw.length % 4 !== 0 || !STRICT_BASE64_RE.test(raw)) {
    throw new Error('Base64 payload contains invalid encoding')
  }
  const padding = raw.endsWith('==') ? 2 : raw.endsWith('=') ? 1 : 0
  const decodedLength = (raw.length / 4) * 3 - padding
  if (decodedLength < 0 || decodedLength > maxDecodedBytes) {
    throw new Error(`Base64 payload size (${decodedLength}) exceeds limit`)
  }
  const buf = Buffer.from(raw, 'base64')
  if (buf.length !== decodedLength) {
    throw new Error('Base64 payload decoded length mismatch')
  }
  return buf
}

/** Encodes raw UTF-8 ASAR header JSON bytes into the Chromium Pickle header layout. */
export function serializeAsarPickleHeader(headerJsonBytes) {
  if (!Buffer.isBuffer(headerJsonBytes) || headerJsonBytes.length === 0) {
    throw new Error('ASAR header JSON bytes must be non-empty')
  }
  if (headerJsonBytes.length > MAX_ASAR_HEADER_BYTES) {
    throw new Error('ASAR header JSON exceeds maximum allowed size')
  }
  const jsonLen = headerJsonBytes.length
  const alignedLen = (jsonLen + 3) & ~3
  const headerDataSize = 4 + alignedLen
  const header = Buffer.alloc(16 + alignedLen)
  header.writeUInt32LE(4, 0)
  header.writeUInt32LE(4 + headerDataSize, 4)
  header.writeUInt32LE(headerDataSize, 8)
  header.writeUInt32LE(jsonLen, 12)
  headerJsonBytes.copy(header, 16)
  return header
}

function assertValidSegment(segment) {
  if (
    !segment ||
    segment === '.' ||
    segment === '..' ||
    segment.includes('/') ||
    segment.includes('\\') ||
    segment.includes('\0') ||
    /[\r\n]/.test(segment)
  ) {
    throw new Error(`Invalid ASAR entry segment: ${JSON.stringify(segment)}`)
  }
}

/**
 * Validates and flattens an ASAR JSON header into a contiguous payload map.
 * Rejects symlinks, unpacked entries, unsafe/colliding paths, missing SHA-256 integrity,
 * overlapping/gapped offsets, and (when provided) file size mismatches.
 */
export function parseAsarHeaderJson(headerJsonBytes, expectedFileSize) {
  if (!Buffer.isBuffer(headerJsonBytes) || headerJsonBytes.length === 0) {
    throw new Error('ASAR header JSON is empty')
  }
  if (headerJsonBytes.length > MAX_ASAR_HEADER_BYTES) {
    throw new Error('ASAR header JSON exceeds maximum allowed size')
  }

  let parsed
  try {
    parsed = JSON.parse(headerJsonBytes.toString('utf8'))
  } catch {
    throw new Error('ASAR header JSON is malformed')
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.files)) {
    throw new Error('ASAR header JSON is missing root files object')
  }

  const files = []
  const seenLowerPaths = new Set()

  const walk = (nodeFiles, prefix) => {
    for (const [name, entry] of Object.entries(nodeFiles)) {
      assertValidSegment(name)
      const relPath = prefix ? `${prefix}/${name}` : name
      const lower = relPath.toLowerCase()
      if (seenLowerPaths.has(lower)) {
        throw new Error(`ASAR header contains case-colliding path: ${relPath}`)
      }
      seenLowerPaths.add(lower)

      if (!isPlainObject(entry)) {
        throw new Error(`ASAR entry is not an object: ${relPath}`)
      }
      if ('link' in entry && entry.link !== undefined) {
        throw new Error(`ASAR symlink entries are not supported: ${relPath}`)
      }
      if (entry.unpacked === true) {
        throw new Error(`ASAR unpacked entries are not supported: ${relPath}`)
      }

      if ('files' in entry && entry.files !== undefined) {
        if (!isPlainObject(entry.files)) {
          throw new Error(`ASAR directory entry has invalid files map: ${relPath}`)
        }
        walk(entry.files, relPath)
        continue
      }

      const size = entry.size
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
        throw new Error(`ASAR entry has invalid size: ${relPath}`)
      }

      const rawOffset = entry.offset
      if (typeof rawOffset !== 'string' || !NON_NEGATIVE_INT_RE.test(rawOffset)) {
        throw new Error(`ASAR entry has invalid offset: ${relPath}`)
      }
      const offset = Number(rawOffset)
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new Error(`ASAR entry offset exceeds safe integer range: ${relPath}`)
      }

      const integrity = entry.integrity
      if (
        !isPlainObject(integrity) ||
        integrity.algorithm !== 'SHA256' ||
        typeof integrity.hash !== 'string' ||
        !SHA256_HEX_RE.test(integrity.hash)
      ) {
        throw new Error(`ASAR entry is missing valid SHA-256 integrity: ${relPath}`)
      }
      const sha256 = integrity.hash.toLowerCase()
      if (size === 0 && sha256 !== EMPTY_SHA256) {
        throw new Error(`Zero-byte ASAR entry has non-empty SHA-256: ${relPath}`)
      }

      files.push({
        path: relPath,
        size,
        offset,
        sha256,
        layer: classifyAsarEntryLayer(relPath),
      })
    }
  }

  walk(parsed.files, '')

  const nonEmptyEntries = files.filter((entry) => entry.size > 0).sort((a, b) => a.offset - b.offset)

  let cursor = 0
  for (const entry of nonEmptyEntries) {
    if (entry.offset !== cursor) {
      throw new Error(
        `ASAR payload is not contiguous at ${entry.path}: expected offset ${cursor}, got ${entry.offset}`,
      )
    }
    const nextCursor = cursor + entry.size
    if (!Number.isSafeInteger(nextCursor)) {
      throw new Error('ASAR payload exceeds safe integer range')
    }
    cursor = nextCursor
  }

  if (expectedFileSize !== undefined) {
    const alignedLen = (headerJsonBytes.length + 3) & ~3
    const expectedTotal = 16 + alignedLen + cursor
    if (expectedTotal !== expectedFileSize) {
      throw new Error(
        `ASAR size mismatch: header + payload is ${expectedTotal} bytes, expected ${expectedFileSize}`,
      )
    }
  }

  return { files, totalPayloadBytes: cursor }
}

export function readExactSync(
  fsImpl,
  fd,
  target,
  fileOffset,
  errorFactory = (msg) => new Error(msg),
) {
  let pos = 0
  while (pos < target.length) {
    const bytesRead = fsImpl.readSync(fd, target, pos, target.length - pos, fileOffset + pos)
    if (bytesRead <= 0) {
      throw errorFactory(`Unexpected EOF while reading ${target.length} bytes at offset ${fileOffset}`)
    }
    pos += bytesRead
  }
}

/** Parses an ASAR archive header from disk without loading payload bytes. */
export function parseAsarArchiveWithFs(asarPath, fsImpl = fs) {
  const fd = fsImpl.openSync(asarPath, 'r')
  try {
    const stat = fsImpl.fstatSync(fd)
    if (!stat.isFile() || stat.size < 16) {
      throw new Error('ASAR file is too small or not a regular file')
    }
    const prefix = Buffer.alloc(16)
    readExactSync(fsImpl, fd, prefix, 0)

    const u0 = prefix.readUInt32LE(0)
    const u1 = prefix.readUInt32LE(4)
    const u2 = prefix.readUInt32LE(8)
    const u3 = prefix.readUInt32LE(12)
    const alignedLen = (u3 + 3) & ~3

    if (
      u0 !== 4 ||
      u3 === 0 ||
      u3 > MAX_ASAR_HEADER_BYTES ||
      u2 !== 4 + alignedLen ||
      u1 !== 4 + u2 ||
      8 + u1 > stat.size
    ) {
      throw new Error('ASAR Pickle header is malformed or out of bounds')
    }

    const headerJsonBytes = Buffer.alloc(u3)
    readExactSync(fsImpl, fd, headerJsonBytes, 16)
    const parsed = parseAsarHeaderJson(headerJsonBytes, stat.size)
    return {
      payloadStart: 16 + alignedLen,
      headerJsonBytes,
      files: parsed.files,
      totalPayloadBytes: parsed.totalPayloadBytes,
    }
  } finally {
    fsImpl.closeSync(fd)
  }
}

function isUnsafeZipEntryName(name, requirePosixSeparators) {
  if (!name || /[\0\r\n]/.test(name)) return true
  if (requirePosixSeparators && name.includes('\\')) return true
  const normalized = name.replace(/\\/g, '/')
  if (normalized.startsWith('/')) return true
  if (/^[A-Za-z]:/.test(normalized)) return true
  return normalized.split('/').some((seg) => seg === '..' || (requirePosixSeparators && seg === '.'))
}

/**
 * Pure-Node ZIP Central Directory inspection & security validation run before extraction.
 * Shared by both the Electron portable updater and the CI layer-packaging script.
 */
export function inspectZipCentralDirectory(zipPath, options = {}) {
  const fsImpl = options.fsImpl ?? fs
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES
  const maxTotalUncompressed = options.maxTotalUncompressed ?? DEFAULT_MAX_ZIP_TOTAL_UNCOMPRESSED
  const maxCentralDirectoryBytes =
    options.maxCentralDirectoryBytes ?? DEFAULT_MAX_CENTRAL_DIRECTORY_BYTES
  const requirePosixSeparators = Boolean(options.requirePosixSeparators)
  const forbidBaseNamesLower = options.forbidBaseNamesLower ?? null

  const stat = fsImpl.statSync(zipPath)
  if (!stat.isFile() || stat.size < EOCD_MIN_SIZE) {
    throw new Error('Update archive is not a valid ZIP file')
  }
  const tailSize = Math.min(stat.size, MAX_EOCD_SEARCH)
  const tail = Buffer.alloc(tailSize)
  const fd = fsImpl.openSync(zipPath, 'r')
  let eocdOffset = -1
  let entryCount = 0
  let centralDirSize = 0
  let centralDirOffset = 0
  let directory
  try {
    readExactSync(
      fsImpl,
      fd,
      tail,
      stat.size - tailSize,
      () => new Error('Update archive is not a valid ZIP file'),
    )
    for (let i = tail.length - EOCD_MIN_SIZE; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
        eocdOffset = i
        break
      }
    }
    if (eocdOffset < 0) {
      throw new Error('Update archive is missing its ZIP central directory')
    }
    entryCount = tail.readUInt16LE(eocdOffset + 10)
    centralDirSize = tail.readUInt32LE(eocdOffset + 12)
    centralDirOffset = tail.readUInt32LE(eocdOffset + 16)
    if (entryCount === 0xffff || centralDirSize === 0xffffffff || centralDirOffset === 0xffffffff) {
      throw new Error('ZIP64 update archives are not supported')
    }
    if (entryCount > maxEntries) {
      throw new Error(`Update archive contains too many entries (${entryCount})`)
    }
    if (
      centralDirSize > maxCentralDirectoryBytes ||
      centralDirOffset + centralDirSize > stat.size
    ) {
      throw new Error('Update archive central directory is out of bounds')
    }
    directory = Buffer.alloc(centralDirSize)
    if (centralDirSize > 0) {
      readExactSync(
        fsImpl,
        fd,
        directory,
        centralDirOffset,
        () => new Error('Update archive central directory is truncated'),
      )
    }
  } finally {
    fsImpl.closeSync(fd)
  }

  const entryNames = []
  let offset = 0
  let totalUncompressed = 0
  for (let index = 0; index < entryCount; index += 1) {
    if (offset + 46 > directory.length) {
      throw new Error('Update archive central directory is truncated')
    }
    if (directory.readUInt32LE(offset) !== CENTRAL_DIRECTORY_SIGNATURE) {
      throw new Error('Update archive central directory is malformed')
    }
    const uncompressedSize = directory.readUInt32LE(offset + 24)
    const fileNameLength = directory.readUInt16LE(offset + 28)
    const extraLength = directory.readUInt16LE(offset + 30)
    const commentLength = directory.readUInt16LE(offset + 32)
    const externalAttributes = directory.readUInt32LE(offset + 38)
    const nameStart = offset + 46
    const nameEnd = nameStart + fileNameLength
    if (nameEnd > directory.length) {
      throw new Error('Update archive central directory is truncated')
    }
    const name = directory.subarray(nameStart, nameEnd).toString('utf8')
    if (isUnsafeZipEntryName(name, requirePosixSeparators)) {
      throw new Error('Update archive contains an unsafe entry path')
    }
    const unixMode = (externalAttributes >>> 16) & 0o170000
    if (unixMode === 0o120000) {
      throw new Error('Update archive contains a symbolic link entry')
    }
    if (forbidBaseNamesLower) {
      const normalized = name.replace(/\\/g, '/')
      const base = path.posix.basename(normalized).toLowerCase()
      if (forbidBaseNamesLower.has(base)) {
        throw new Error(`Update archive contains a forbidden entry: ${name}`)
      }
    }
    totalUncompressed += uncompressedSize
    if (totalUncompressed > maxTotalUncompressed) {
      throw new Error('Update archive expands beyond the allowed size')
    }
    entryNames.push(name)
    offset = nameEnd + extraLength + commentLength
  }

  return { entryNames, totalUncompressed }
}
