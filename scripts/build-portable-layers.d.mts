import type {
  PortableLayerKey,
  PortableManifestArch,
  PortableManifestPlatform,
  PortableUpdateManifest,
} from '../src/shared/types'

export const EMPTY_SHA256: string
export const EMPTY_ZIP_BUFFER: Buffer
export const MAX_ASAR_HEADER_BYTES: number
export const WINDOWS_PORTABLE_ENGINE_BINARIES: readonly string[]
export const MAC_PORTABLE_ENGINE_BINARIES: readonly string[]
export const LAYER_FILENAMES: Record<PortableLayerKey, string>

export function getPortableManifestFileName(
  platform: PortableManifestPlatform,
  arch: PortableManifestArch,
  electronVersion: string,
): string
export function getPortableLayerFileNames(
  platform: PortableManifestPlatform,
  arch: PortableManifestArch,
): Record<PortableLayerKey, string>
export function classifyAsarEntryLayer(relPath: string): 'code' | 'fonts' | 'deps'
export function serializeAsarPickleHeader(headerJsonBytes: Buffer): Buffer
export function parseAsarHeaderJson(
  headerJsonBytes: Buffer,
  expectedFileSize?: number,
): {
  files: Array<{
    path: string
    size: number
    offset: number
    sha256: string
    layer: 'code' | 'fonts' | 'deps'
  }>
  totalPayloadBytes: number
}
export function parseAsarArchive(asarPath: string): {
  payloadStart: number
  headerJsonBytes: Buffer
  files: Array<{
    path: string
    size: number
    offset: number
    sha256: string
    layer: 'code' | 'fonts' | 'deps'
  }>
  totalPayloadBytes: number
}
export function writeZipWithPosixPaths(
  srcDir: string,
  zipPath: string,
  platform?: NodeJS.Platform,
): void
export function verifyLayerZipEntries(zipPath: string): string[]
export function buildPortableLayers(options?: {
  platform?: PortableManifestPlatform
  arch?: PortableManifestArch
  unpackedDir?: string
  outDir?: string
  appVersion?: string
  electronVersion?: string
}): {
  manifestPath: string
  manifestFileName: string
  manifest: PortableUpdateManifest
  outDir: string
  roundtripVerified: boolean
}
