import crypto from 'node:crypto'
import type fs from 'node:fs'
import path from 'node:path'
import type {
  PortableLayerKey,
  PortableUpdateManifest,
} from '@shared/types'
import {
  EMPTY_SHA256,
  MAX_ASAR_HEADER_BYTES,
  PORTABLE_LAYER_ORDER,
  WINDOWS_PORTABLE_ENGINE_BINARIES,
  classifyAsarEntryLayer,
  decodeStrictBase64,
  isEngineBinaryFileName,
  parseAsarArchiveWithFs,
  parseAsarHeaderJson,
  serializeAsarPickleHeader,
  type AsarEntryLayer,
  type AsarFileEntry,
  type ParsedAsarArchive,
  type ParsedAsarHeader,
} from '../../scripts/lib/portable-archive-core.mjs'
import { getRawFs } from './rawFs'

export {
  EMPTY_SHA256,
  MAX_ASAR_HEADER_BYTES,
  PORTABLE_LAYER_ORDER,
  WINDOWS_PORTABLE_ENGINE_BINARIES,
  classifyAsarEntryLayer,
  decodeStrictBase64,
  isEngineBinaryFileName,
  parseAsarHeaderJson,
  serializeAsarPickleHeader,
  type AsarEntryLayer,
  type AsarFileEntry,
  type ParsedAsarArchive,
  type ParsedAsarHeader,
}

const IO_CHUNK_BYTES = 64 * 1024

export interface LocalAsarIndexEntry {
  absOffset: number
  size: number
}

export interface DecodedManifestAsar {
  headerJsonBytes: Buffer
  parsed: ParsedAsarHeader
}

export interface PortableLayerPlan {
  neededLayers: PortableLayerKey[]
  totalDownloadBytes: number
}

export class LocalAsarCorruptError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalAsarCorruptError'
  }
}

function createAbortError(message: string): DOMException {
  return new DOMException(message, 'AbortError')
}

function resolveContainedPath(rootDir: string, posixRelPath: string): string {
  const rootResolved = path.resolve(rootDir)
  const targetResolved = path.resolve(rootResolved, ...posixRelPath.split('/'))
  const rel = path.relative(rootResolved, targetResolved)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path escapes target directory: ${posixRelPath}`)
  }
  return targetResolved
}

function decodeManifestAsar(manifest: PortableUpdateManifest): DecodedManifestAsar {
  const headerJsonBytes = decodeStrictBase64(
    manifest.asar.headerJsonBase64,
    MAX_ASAR_HEADER_BYTES,
  )
  const parsed = parseAsarHeaderJson(headerJsonBytes, manifest.asar.size)
  return { headerJsonBytes, parsed }
}

async function writeAllAsync(handle: fs.promises.FileHandle, buffer: Buffer): Promise<void> {
  let pos = 0
  while (pos < buffer.length) {
    const { bytesWritten } = await handle.write(buffer, pos, buffer.length - pos)
    if (bytesWritten <= 0) {
      throw new Error('Short write returned 0 bytes')
    }
    pos += bytesWritten
  }
}

async function streamVerifiedSliceAsync(options: {
  inHandle: fs.promises.FileHandle
  inOffset: number
  size: number
  expectedSha256: string
  outHandle: fs.promises.FileHandle
  scratchBuffer: Buffer
  wholeHash?: crypto.Hash
  signal?: AbortSignal
  abortMessage: string
  eofErrorFactory: (msg: string) => Error
  mismatchErrorFactory: () => Error
}): Promise<void> {
  const {
    inHandle,
    inOffset,
    size,
    expectedSha256,
    outHandle,
    scratchBuffer,
    wholeHash,
    signal,
    abortMessage,
    eofErrorFactory,
    mismatchErrorFactory,
  } = options
  const entryHash = crypto.createHash('sha256')
  if (size > 0) {
    let remaining = size
    let offset = inOffset
    while (remaining > 0) {
      if (signal?.aborted) {
        throw createAbortError(abortMessage)
      }
      const toRead = Math.min(scratchBuffer.length, remaining)
      const { bytesRead } = await inHandle.read(scratchBuffer, 0, toRead, offset)
      if (bytesRead <= 0) {
        throw eofErrorFactory(`Unexpected EOF while reading ${size} bytes at offset ${inOffset}`)
      }
      const slice = scratchBuffer.subarray(0, bytesRead)
      entryHash.update(slice)
      wholeHash?.update(slice)
      await writeAllAsync(outHandle, slice)
      offset += bytesRead
      remaining -= bytesRead
    }
  }
  const actualSha = entryHash.digest('hex').toLowerCase()
  if (actualSha !== expectedSha256.toLowerCase()) {
    throw mismatchErrorFactory()
  }
}

/** Parses an ASAR archive header from disk without loading payload bytes. */
export function parseAsarArchive(asarPath: string): ParsedAsarArchive {
  return parseAsarArchiveWithFs(asarPath, getRawFs())
}

/**
 * Indexes a local `app.asar` by entry SHA-256 (reading only its header).
 * Returns `null` if the local archive is missing or unreadable/corrupt so the planner
 * falls back to downloading all ASAR layers.
 */
export function indexLocalAsarBySha256(
  asarPath: string,
): Map<string, LocalAsarIndexEntry> | null {
  try {
    const parsed = parseAsarArchive(asarPath)
    const index = new Map<string, LocalAsarIndexEntry>()
    for (const entry of parsed.files) {
      if (entry.size <= 0) continue
      if (!index.has(entry.sha256)) {
        index.set(entry.sha256, {
          absOffset: parsed.payloadStart + entry.offset,
          size: entry.size,
        })
      }
    }
    return index
  } catch {
    return null
  }
}

function sha256FileSync(
  rawFs: typeof fs,
  filePath: string,
  expectedSize: number,
  scratchBuffer: Buffer,
): string | null {
  let fd: number | null = null
  try {
    const stat = rawFs.lstatSync(filePath)
    if (!stat.isFile() || stat.size !== expectedSize) {
      return null
    }
    if (expectedSize === 0) {
      return EMPTY_SHA256
    }
    fd = rawFs.openSync(filePath, 'r')
    const hash = crypto.createHash('sha256')
    let remaining = expectedSize
    let offset = 0
    while (remaining > 0) {
      const toRead = Math.min(scratchBuffer.length, remaining)
      const bytesRead = rawFs.readSync(fd, scratchBuffer, 0, toRead, offset)
      if (bytesRead <= 0) return null
      hash.update(scratchBuffer.subarray(0, bytesRead))
      offset += bytesRead
      remaining -= bytesRead
    }
    return hash.digest('hex').toLowerCase()
  } catch {
    return null
  } finally {
    if (fd !== null) {
      try {
        rawFs.closeSync(fd)
      } catch {
        // Ignore close error
      }
    }
  }
}

async function sha256FileAsync(
  rawFs: typeof fs,
  filePath: string,
  expectedSize: number,
  scratchBuffer: Buffer,
  signal?: AbortSignal,
): Promise<string | null> {
  if (signal?.aborted) {
    throw createAbortError('Layer planning aborted')
  }
  let handle: fs.promises.FileHandle | null = null
  try {
    const stat = await rawFs.promises.lstat(filePath)
    if (!stat.isFile() || stat.size !== expectedSize) {
      return null
    }
    if (expectedSize === 0) {
      return EMPTY_SHA256
    }
    handle = await rawFs.promises.open(filePath, 'r')
    const hash = crypto.createHash('sha256')
    let remaining = expectedSize
    let offset = 0
    while (remaining > 0) {
      if (signal?.aborted) {
        throw createAbortError('Layer planning aborted')
      }
      const toRead = Math.min(scratchBuffer.length, remaining)
      const { bytesRead } = await handle.read(scratchBuffer, 0, toRead, offset)
      if (bytesRead <= 0) return null
      hash.update(scratchBuffer.subarray(0, bytesRead))
      offset += bytesRead
      remaining -= bytesRead
    }
    return hash.digest('hex').toLowerCase()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err
    }
    return null
  } finally {
    if (handle !== null) {
      await handle.close().catch(() => {})
    }
  }
}

function finalizeLayerPlan(
  manifest: PortableUpdateManifest,
  neededSet: ReadonlySet<PortableLayerKey>,
): PortableLayerPlan {
  const neededLayers = PORTABLE_LAYER_ORDER.filter((layer) => neededSet.has(layer))
  let totalDownloadBytes = 0
  for (const layer of neededLayers) {
    const info = manifest.layers[layer]
    if (!info) {
      throw new Error(`Manifest is missing required layer declaration: ${layer}`)
    }
    totalDownloadBytes += info.size
  }
  return { neededLayers, totalDownloadBytes }
}

function collectMissingAsarLayers(
  files: readonly AsarFileEntry[],
  oldIndex: Map<string, LocalAsarIndexEntry> | null,
  neededSet: Set<PortableLayerKey>,
): void {
  for (const entry of files) {
    if (entry.size <= 0) continue
    if (!oldIndex || !oldIndex.has(entry.sha256)) {
      neededSet.add(entry.layer)
    }
  }
}

/** Synchronous variant kept for direct callers/tests; prefers pre-parsed ASAR & oldIndex when passed. */
export function planNeededPortableLayers(options: {
  manifest: PortableUpdateManifest
  targetResourcesDir: string
  oldAsarPath: string
  decodedAsar?: DecodedManifestAsar
  oldIndex?: Map<string, LocalAsarIndexEntry> | null
}): PortableLayerPlan {
  const { manifest, targetResourcesDir, oldAsarPath } = options
  const decoded = options.decodedAsar ?? decodeManifestAsar(manifest)
  const oldIndex =
    options.oldIndex !== undefined ? options.oldIndex : indexLocalAsarBySha256(oldAsarPath)
  const neededSet = new Set<PortableLayerKey>()
  collectMissingAsarLayers(decoded.parsed.files, oldIndex, neededSet)

  const rawFs = getRawFs()
  const scratchBuffer = Buffer.allocUnsafe(IO_CHUNK_BYTES)
  for (const res of manifest.extraResources) {
    let localPath: string
    try {
      localPath = resolveContainedPath(targetResourcesDir, res.path)
    } catch {
      neededSet.add(res.layer)
      continue
    }
    const localSha = sha256FileSync(rawFs, localPath, res.size, scratchBuffer)
    if (localSha !== res.sha256.toLowerCase()) {
      neededSet.add(res.layer)
    }
  }

  return finalizeLayerPlan(manifest, neededSet)
}

/**
 * Non-blocking layer planner for the Electron main process: hashes `extraResources`
 * asynchronously with a single reusable scratch buffer and responds to `AbortSignal`.
 */
export async function planNeededPortableLayersAsync(options: {
  manifest: PortableUpdateManifest
  targetResourcesDir: string
  oldAsarPath: string
  decodedAsar?: DecodedManifestAsar
  oldIndex?: Map<string, LocalAsarIndexEntry> | null
  signal?: AbortSignal
}): Promise<PortableLayerPlan> {
  const { manifest, targetResourcesDir, oldAsarPath, signal } = options
  if (signal?.aborted) {
    throw createAbortError('Layer planning aborted')
  }
  const decoded = options.decodedAsar ?? decodeManifestAsar(manifest)
  const oldIndex =
    options.oldIndex !== undefined ? options.oldIndex : indexLocalAsarBySha256(oldAsarPath)
  const neededSet = new Set<PortableLayerKey>()
  collectMissingAsarLayers(decoded.parsed.files, oldIndex, neededSet)

  const rawFs = getRawFs()
  const scratchBuffer = Buffer.allocUnsafe(IO_CHUNK_BYTES)
  for (const res of manifest.extraResources) {
    if (signal?.aborted) {
      throw createAbortError('Layer planning aborted')
    }
    let localPath: string
    try {
      localPath = resolveContainedPath(targetResourcesDir, res.path)
    } catch {
      neededSet.add(res.layer)
      continue
    }
    const localSha = await sha256FileAsync(rawFs, localPath, res.size, scratchBuffer, signal)
    if (localSha !== res.sha256.toLowerCase()) {
      neededSet.add(res.layer)
    }
  }

  return finalizeLayerPlan(manifest, neededSet)
}

/**
 * Rebuilds the official `app.asar` byte-for-byte from downloaded layer directories and
 * verified SHA-256 reuse of the local previous `app.asar`.
 * Streams all entries asynchronously using a single reusable 64 KiB scratch buffer and
 * commits atomically only after exact size and whole-file SHA-256 match the manifest.
 */
export async function rebuildAsarFromManifest(options: {
  manifest: PortableUpdateManifest
  oldAsarPath: string
  layerDirs: Partial<Record<AsarEntryLayer, string>>
  outputAsarPath: string
  decodedAsar?: DecodedManifestAsar
  oldIndex?: Map<string, LocalAsarIndexEntry> | null
  signal?: AbortSignal
}): Promise<{ size: number; sha256: string }> {
  const { manifest, oldAsarPath, layerDirs, outputAsarPath, signal } = options
  if (path.resolve(oldAsarPath) === path.resolve(outputAsarPath)) {
    throw new Error('outputAsarPath must differ from oldAsarPath')
  }
  if (signal?.aborted) {
    throw createAbortError('ASAR rebuild aborted')
  }

  const rawFs = getRawFs()
  const decoded = options.decodedAsar ?? decodeManifestAsar(manifest)
  const headerBuf = serializeAsarPickleHeader(decoded.headerJsonBytes)
  const oldIndex =
    options.oldIndex !== undefined ? options.oldIndex : indexLocalAsarBySha256(oldAsarPath)

  const outputDir = path.dirname(outputAsarPath)
  await rawFs.promises.mkdir(outputDir, { recursive: true })
  const tmpPath = `${outputAsarPath}.tmp`

  const nonEmptyEntries = decoded.parsed.files
    .filter((entry) => entry.size > 0)
    .sort((a, b) => a.offset - b.offset)

  const scratchBuffer = Buffer.allocUnsafe(IO_CHUNK_BYTES)
  let outHandle: fs.promises.FileHandle | null = null
  let oldHandle: fs.promises.FileHandle | null = null
  let committed = false
  try {
    outHandle = await rawFs.promises.open(tmpPath, 'w')
    const wholeHash = crypto.createHash('sha256')
    wholeHash.update(headerBuf)
    await writeAllAsync(outHandle, headerBuf)
    let writtenBytes = headerBuf.length

    for (const entry of nonEmptyEntries) {
      if (signal?.aborted) {
        throw createAbortError('ASAR rebuild aborted')
      }

      let wroteFromLayer = false
      const layerDir = layerDirs[entry.layer]
      if (layerDir) {
        const layerFilePath = resolveContainedPath(layerDir, entry.path)
        let layerStat: fs.Stats | null = null
        try {
          layerStat = await rawFs.promises.lstat(layerFilePath)
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
            throw err
          }
        }
        if (layerStat) {
          if (!layerStat.isFile()) {
            throw new Error(`Layer entry is not a regular file: ${entry.path}`)
          }
          if (layerStat.size !== entry.size) {
            throw new Error(`Layer entry size mismatch: ${entry.path}`)
          }
          const layerHandle = await rawFs.promises.open(layerFilePath, 'r')
          try {
            await streamVerifiedSliceAsync({
              inHandle: layerHandle,
              inOffset: 0,
              size: entry.size,
              expectedSha256: entry.sha256,
              outHandle,
              scratchBuffer,
              wholeHash,
              signal,
              abortMessage: 'ASAR rebuild aborted',
              eofErrorFactory: (msg) => new Error(`Layer entry read error (${entry.path}): ${msg}`),
              mismatchErrorFactory: () => new Error(`Layer entry SHA-256 mismatch: ${entry.path}`),
            })
          } finally {
            await layerHandle.close().catch(() => {})
          }
          wroteFromLayer = true
        }
      }

      if (!wroteFromLayer) {
        const reused = oldIndex?.get(entry.sha256)
        if (!reused || reused.size !== entry.size) {
          throw new Error(`Missing ASAR entry source for ${entry.path} (${entry.layer})`)
        }
        if (oldHandle === null) {
          try {
            oldHandle = await rawFs.promises.open(oldAsarPath, 'r')
          } catch (err) {
            throw new LocalAsarCorruptError(
              `Failed to open previous app.asar: ${err instanceof Error ? err.message : String(err)}`,
            )
          }
        }
        await streamVerifiedSliceAsync({
          inHandle: oldHandle,
          inOffset: reused.absOffset,
          size: entry.size,
          expectedSha256: entry.sha256,
          outHandle,
          scratchBuffer,
          wholeHash,
          signal,
          abortMessage: 'ASAR rebuild aborted',
          eofErrorFactory: (msg) =>
            new LocalAsarCorruptError(`Previous app.asar read error (${entry.path}): ${msg}`),
          mismatchErrorFactory: () =>
            new LocalAsarCorruptError(`Previous app.asar content corrupted for ${entry.path}`),
        })
      }

      writtenBytes += entry.size
    }

    await outHandle.close()
    outHandle = null
    if (oldHandle !== null) {
      await oldHandle.close()
      oldHandle = null
    }

    const actualSha256 = wholeHash.digest('hex').toLowerCase()
    if (writtenBytes !== manifest.asar.size) {
      throw new Error(
        `Rebuilt app.asar size mismatch: expected ${manifest.asar.size} bytes, got ${writtenBytes}`,
      )
    }
    if (actualSha256 !== manifest.asar.sha256.toLowerCase()) {
      throw new Error('Rebuilt app.asar SHA-256 verification failed')
    }

    await rawFs.promises.rm(outputAsarPath, { force: true })
    await rawFs.promises.rename(tmpPath, outputAsarPath)
    committed = true
    return { size: writtenBytes, sha256: actualSha256 }
  } finally {
    if (outHandle !== null) {
      await outHandle.close().catch(() => {})
    }
    if (oldHandle !== null) {
      await oldHandle.close().catch(() => {})
    }
    if (!committed) {
      await rawFs.promises.rm(tmpPath, { force: true }).catch(() => {})
    }
  }
}

async function copyAndVerifyFileAsync(options: {
  rawFs: typeof fs
  srcPath: string
  dstPath: string
  expectedSize: number
  expectedSha256: string
  scratchBuffer: Buffer
  signal?: AbortSignal
  relPath: string
}): Promise<void> {
  const { rawFs, srcPath, dstPath, expectedSize, expectedSha256, scratchBuffer, signal, relPath } =
    options
  const stat = await rawFs.promises.lstat(srcPath)
  if (!stat.isFile()) {
    throw new Error(`Extra resource source is not a regular file: ${relPath}`)
  }
  if (stat.size !== expectedSize) {
    throw new Error(
      `Extra resource size mismatch for ${relPath}: expected ${expectedSize}, got ${stat.size}`,
    )
  }

  await rawFs.promises.mkdir(path.dirname(dstPath), { recursive: true })
  let inHandle: fs.promises.FileHandle | null = null
  let outHandle: fs.promises.FileHandle | null = null
  let verified = false
  try {
    inHandle = await rawFs.promises.open(srcPath, 'r')
    outHandle = await rawFs.promises.open(dstPath, 'w')
    await streamVerifiedSliceAsync({
      inHandle,
      inOffset: 0,
      size: expectedSize,
      expectedSha256,
      outHandle,
      scratchBuffer,
      signal,
      abortMessage: 'Resource assembly aborted',
      eofErrorFactory: () => new Error(`Unexpected EOF while copying extra resource: ${relPath}`),
      mismatchErrorFactory: () => new Error(`Extra resource SHA-256 verification failed: ${relPath}`),
    })
    verified = true
  } finally {
    if (inHandle !== null) {
      await inHandle.close().catch(() => {})
    }
    if (outHandle !== null) {
      await outHandle.close().catch(() => {})
    }
    if (!verified) {
      await rawFs.promises.rm(dstPath, { force: true }).catch(() => {})
    }
  }
}

/**
 * Populates `stagedResourcesDir` with every verified `extraResources` entry declared in the
 * manifest (without removing an already-rebuilt `app.asar` inside `stagedResourcesDir`).
 */
export async function assembleStagedResources(options: {
  manifest: PortableUpdateManifest
  targetResourcesDir: string
  layerDirs: Partial<Record<'engine' | 'static', string>>
  stagedResourcesDir: string
  targetPlatform?: 'win32' | 'darwin'
  signal?: AbortSignal
}): Promise<void> {
  const {
    manifest,
    targetResourcesDir,
    layerDirs,
    stagedResourcesDir,
    targetPlatform = 'win32',
    signal,
  } = options
  if (signal?.aborted) {
    throw createAbortError('Resource assembly aborted')
  }
  const rawFs = getRawFs()
  await rawFs.promises.mkdir(stagedResourcesDir, { recursive: true })
  const scratchBuffer = Buffer.allocUnsafe(IO_CHUNK_BYTES)

  let hasEngineBinary = false
  for (const entry of manifest.extraResources) {
    if (signal?.aborted) {
      throw createAbortError('Resource assembly aborted')
    }
    const srcRoot = layerDirs[entry.layer] ?? targetResourcesDir
    const srcPath = resolveContainedPath(srcRoot, entry.path)
    const dstPath = resolveContainedPath(stagedResourcesDir, entry.path)
    await copyAndVerifyFileAsync({
      rawFs,
      srcPath,
      dstPath,
      expectedSize: entry.size,
      expectedSha256: entry.sha256,
      scratchBuffer,
      signal,
      relPath: entry.path,
    })
    const lowerPath = entry.path.toLowerCase()
    if (
      targetPlatform === 'darwin' &&
      (entry.layer === 'engine' ||
        (lowerPath.startsWith('native/') && lowerPath.endsWith('.node')))
    ) {
      await rawFs.promises.chmod(dstPath, 0o755)
    }
    if (
      entry.layer === 'engine' &&
      isEngineBinaryFileName(path.posix.basename(entry.path), targetPlatform)
    ) {
      hasEngineBinary = true
    }
  }

  if (!hasEngineBinary) {
    throw new Error('Staged resources are missing a valid Go Accelerator engine binary')
  }
}
