import type fs from 'node:fs'
import type { PortableLayerKey } from '../../src/shared/types'

export const EMPTY_SHA256: string
export const MAX_ASAR_HEADER_BYTES: number
export const WINDOWS_PORTABLE_ENGINE_BINARIES: readonly [
  'Chrome.exe',
  'chrome.exe',
  'Google Chrome.exe',
  'GBF_Accelerator.exe',
]
export const PORTABLE_LAYER_ORDER: readonly PortableLayerKey[]

export type AsarEntryLayer = 'code' | 'fonts' | 'deps'

export interface AsarFileEntry {
  path: string
  size: number
  offset: number
  sha256: string
  layer: AsarEntryLayer
}

export interface ParsedAsarHeader {
  files: AsarFileEntry[]
  totalPayloadBytes: number
}

export interface ParsedAsarArchive extends ParsedAsarHeader {
  payloadStart: number
  headerJsonBytes: Buffer
}

export function isPlainObject(value: unknown): value is Record<string, unknown>
export function isEngineBinaryFileName(fileName: string): boolean
export function classifyAsarEntryLayer(relPath: string): AsarEntryLayer
export function decodeStrictBase64(raw: string, maxDecodedBytes: number): Buffer
export function serializeAsarPickleHeader(headerJsonBytes: Buffer): Buffer
export function parseAsarHeaderJson(
  headerJsonBytes: Buffer,
  expectedFileSize?: number,
): ParsedAsarHeader
export function readExactSync(
  fsImpl: typeof fs,
  fd: number,
  target: Buffer,
  fileOffset: number,
  errorFactory?: (msg: string) => Error,
): void
export function parseAsarArchiveWithFs(asarPath: string, fsImpl?: typeof fs): ParsedAsarArchive

export interface InspectZipOptions {
  fsImpl?: typeof fs
  maxEntries?: number
  maxTotalUncompressed?: number
  maxCentralDirectoryBytes?: number
  requirePosixSeparators?: boolean
  forbidBaseNamesLower?: ReadonlySet<string>
}

export function inspectZipCentralDirectory(
  zipPath: string,
  options?: InspectZipOptions,
): { entryNames: string[]; totalUncompressed: number }
