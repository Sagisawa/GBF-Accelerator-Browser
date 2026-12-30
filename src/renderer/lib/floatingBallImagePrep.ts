import {
  FLOATING_BALL_GIF_MAX_BYTES,
  FLOATING_BALL_GIF_MAX_DIMENSION_PX,
  FLOATING_BALL_GIF_MAX_FRAMES,
  FLOATING_BALL_ICON_IMAGE_SIZE_PX,
  FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES,
  type FloatingBallIconImageErrorCode,
} from '@shared/floatingBall'
import {
  hasGifSignature,
  hasJpegSignature,
  hasPngSignature,
  hasWebpSignature,
  readGifHeaderDimensions,
  readJpegHeaderDimensions,
  readPngHeaderDimensions,
  readWebpHeaderDimensions,
  scanGifStructure,
  scanStaticPngChunks,
} from '@shared/imageHeaderBytes'
import {
  computeBoundedAspectSize,
  type FloatingBallCropRect,
} from './floatingBallCropGeometry'

/**
 * Renderer-side floating-ball image upload pre-flight, direct lossless PNG fast-path
 * inspection, `createImageBitmap` decoding, and Canvas PNG export.
 */

export const FLOATING_BALL_UPLOAD_MAX_FILE_BYTES = 8 * 1024 * 1024
export const FLOATING_BALL_UPLOAD_MAX_DIMENSION = 8192
export const FLOATING_BALL_UPLOAD_MAX_PIXELS = 16_777_216
export const FLOATING_BALL_UPLOAD_ACCEPT =
  'image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif'

const HEADER_SNIFF_BYTES = 64 * 1024

const SUPPORTED_MIME_TYPES = new Set([
  'image/png',
  'image/x-png',
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/webp',
  'image/gif',
])

const SUPPORTED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])

export type FloatingBallUploadErrorCode = Exclude<FloatingBallIconImageErrorCode, 'notFound'>

export type PrepareFloatingBallImageResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; errorCode: FloatingBallUploadErrorCode }

export type DecodeFloatingBallUploadResult =
  | { ok: true; bitmap: DecodedBitmapLike }
  | { ok: false; errorCode: FloatingBallUploadErrorCode }

export interface DecodedBitmapLike {
  width: number
  height: number
  close: () => void
}

export interface DecodeFloatingBallUploadDeps {
  readHeaderBytes?: (file: File, maxBytes: number) => Promise<Uint8Array>
  decodeBitmap?: (file: File) => Promise<DecodedBitmapLike>
}

export interface OriginalImageRect {
  width: number
  height: number
  targetWidth: number
  targetHeight: number
}

export interface ExportOriginalFloatingBallPngDeps {
  renderOriginalToPngBytes?: (
    bitmap: DecodedBitmapLike,
    rect: OriginalImageRect,
  ) => Promise<Uint8Array | null>
}

export interface DirectPngInspectDeps {
  readBytes?: (file: File) => Promise<Uint8Array>
}

export type DirectPngInspectResult =
  | { eligible: true; bytes: Uint8Array; dims: { width: number; height: number } }
  | { eligible: false }

export interface DirectGifInspectDeps {
  readHeaderBytes?: (file: File, maxBytes: number) => Promise<Uint8Array>
  readBytes?: (file: File) => Promise<Uint8Array>
}

export type DirectGifInspectResult =
  | { kind: 'notGif' }
  | { kind: 'staticGif' }
  | {
      kind: 'directGif'
      bytes: Uint8Array
      dims: { width: number; height: number }
      frameCount: number
    }
  | { kind: 'error'; errorCode: FloatingBallUploadErrorCode }

export interface ExportCropBoxFloatingBallPngDeps {
  renderRectToPngBytes?: (
    bitmap: DecodedBitmapLike,
    rect: FloatingBallCropRect,
  ) => Promise<Uint8Array | null>
}

export type SniffUploadHeaderResult =
  | { kind: 'png' | 'jpeg' | 'webp' | 'gif'; dims: { width: number; height: number } | null }
  | { kind: 'unsupported' }

export function isSupportedFloatingBallUploadFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : ''
  if (mime) {
    return SUPPORTED_MIME_TYPES.has(mime)
  }
  const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : ''
  const dotIdx = name.lastIndexOf('.')
  if (dotIdx < 0) return false
  return SUPPORTED_EXTENSIONS.has(name.slice(dotIdx))
}

function isSafeUploadDimensions(dims: { width: number; height: number } | null): boolean {
  if (!dims) return false
  const { width, height } = dims
  if (!Number.isInteger(width) || !Number.isInteger(height)) return false
  if (width <= 0 || height <= 0) return false
  if (width > FLOATING_BALL_UPLOAD_MAX_DIMENSION || height > FLOATING_BALL_UPLOAD_MAX_DIMENSION) {
    return false
  }
  return width * height <= FLOATING_BALL_UPLOAD_MAX_PIXELS
}

/**
 * Inspects leading bytes of a user-selected file before `createImageBitmap` allocates a full
 * decoded surface, rejecting spoofed/unsupported formats and decompression-bomb headers early.
 */
export function sniffUploadHeader(bytes: Uint8Array): SniffUploadHeaderResult {
  if (bytes.length < 4) return { kind: 'unsupported' }
  if (hasPngSignature(bytes)) {
    return { kind: 'png', dims: readPngHeaderDimensions(bytes) }
  }
  if (hasJpegSignature(bytes)) {
    return { kind: 'jpeg', dims: readJpegHeaderDimensions(bytes) }
  }
  if (hasWebpSignature(bytes)) {
    return { kind: 'webp', dims: readWebpHeaderDimensions(bytes) }
  }
  if (hasGifSignature(bytes)) {
    return { kind: 'gif', dims: readGifHeaderDimensions(bytes) }
  }
  return { kind: 'unsupported' }
}

async function defaultReadHeaderBytes(file: File, maxBytes: number): Promise<Uint8Array> {
  if (typeof file.slice !== 'function') return new Uint8Array(0)
  const ab = await file.slice(0, maxBytes).arrayBuffer()
  return new Uint8Array(ab)
}

async function defaultDecodeBitmap(file: File): Promise<DecodedBitmapLike> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('createImageBitmap unavailable')
  }
  return createImageBitmap(file)
}

function isPngUploadFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = typeof file.type === 'string' ? file.type.trim().toLowerCase() : ''
  if (mime) {
    return mime === 'image/png' || mime === 'image/x-png'
  }
  const name = typeof file.name === 'string' ? file.name.trim().toLowerCase() : ''
  return name.endsWith('.png')
}

async function defaultReadFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer !== 'function') return new Uint8Array(0)
  return new Uint8Array(await file.arrayBuffer())
}

/**
 * Inspects a user-selected file for GIF magic bytes before bitmap decoding:
 * - Multi-frame animated GIF within bounds (`<= 512px`, `<= 512 KB`, `<= 120` frames): returns
 *   `directGif` for direct pass-through to authoritative main-process block sanitization.
 * - Multi-frame animated GIF exceeding bounds: returns `error` (`gifLimitExceeded`).
 * - Single-frame static GIF: returns `staticGif` so callers route it into the regular static
 *   crop / PNG pipeline (avoiding animation overhead and enabling silhouette contour progress).
 * - Non-GIF files: returns `notGif` after reading only the first 16 bytes.
 */
export async function inspectDirectGifUpload(
  file: File,
  deps?: DirectGifInspectDeps,
): Promise<DirectGifInspectResult> {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { kind: 'notGif' }
  }

  const readHeaderBytes = deps?.readHeaderBytes ?? defaultReadHeaderBytes
  let header: Uint8Array
  try {
    header = await readHeaderBytes(file, 16)
  } catch {
    return { kind: 'notGif' }
  }
  if (!hasGifSignature(header)) {
    return { kind: 'notGif' }
  }

  if (file.size > FLOATING_BALL_UPLOAD_MAX_FILE_BYTES) {
    return { kind: 'error', errorCode: 'gifLimitExceeded' }
  }

  const headerDims = readGifHeaderDimensions(header)
  if (!isSafeUploadDimensions(headerDims)) {
    return { kind: 'error', errorCode: 'invalidImage' }
  }

  const readBytes = deps?.readBytes ?? defaultReadFileBytes
  let bytes: Uint8Array
  try {
    bytes = await readBytes(file)
  } catch {
    return { kind: 'error', errorCode: 'invalidImage' }
  }
  if (bytes.byteLength === 0) {
    return { kind: 'error', errorCode: 'invalidImage' }
  }

  if (bytes.byteLength > FLOATING_BALL_GIF_MAX_BYTES) {
    const probe = scanGifStructure(bytes, {
      maxDimension: FLOATING_BALL_UPLOAD_MAX_DIMENSION,
      maxFrames: 1,
    })
    if (!probe.ok) {
      return {
        kind: 'error',
        errorCode: probe.reason === 'tooManyFrames' ? 'gifLimitExceeded' : 'invalidImage',
      }
    }
    return { kind: 'staticGif' }
  }

  const scanned = scanGifStructure(bytes, {
    maxDimension: FLOATING_BALL_UPLOAD_MAX_DIMENSION,
    maxFrames: FLOATING_BALL_GIF_MAX_FRAMES,
  })
  if (!scanned.ok) {
    return {
      kind: 'error',
      errorCode: scanned.reason === 'tooManyFrames' ? 'gifLimitExceeded' : 'invalidImage',
    }
  }
  if (!scanned.isAnimated) {
    return { kind: 'staticGif' }
  }
  if (
    scanned.maxExtentWidth > FLOATING_BALL_GIF_MAX_DIMENSION_PX ||
    scanned.maxExtentHeight > FLOATING_BALL_GIF_MAX_DIMENSION_PX
  ) {
    return { kind: 'error', errorCode: 'gifLimitExceeded' }
  }

  return {
    kind: 'directGif',
    bytes,
    dims: scanned.dims,
    frameCount: scanned.frameCount,
  }
}

/**
 * Checks whether a user-selected file is a ready-to-use static PNG (`<= 256px` on both edges,
 * `<= 512 KB`, valid `IHDR`/`IDAT`/`IEND` structure, and not an APNG) that can bypass the
 * interactive crop modal and `<canvas>` re-encoding for direct lossless pass-through to main.
 */
export async function inspectDirectPngUpload(
  file: File,
  deps?: DirectPngInspectDeps,
): Promise<DirectPngInspectResult> {
  if (
    !file ||
    typeof file.size !== 'number' ||
    file.size <= 0 ||
    file.size > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES ||
    !isPngUploadFile(file)
  ) {
    return { eligible: false }
  }

  const readBytes = deps?.readBytes ?? defaultReadFileBytes
  let bytes: Uint8Array
  try {
    bytes = await readBytes(file)
  } catch {
    return { eligible: false }
  }
  if (bytes.byteLength === 0 || bytes.byteLength > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES) {
    return { eligible: false }
  }

  const scanned = scanStaticPngChunks(bytes)
  if (
    !scanned.ok ||
    scanned.isAnimated ||
    scanned.dims.width > FLOATING_BALL_ICON_IMAGE_SIZE_PX ||
    scanned.dims.height > FLOATING_BALL_ICON_IMAGE_SIZE_PX
  ) {
    return { eligible: false }
  }

  return {
    eligible: true,
    bytes,
    dims: scanned.dims,
  }
}

async function defaultRenderRectToPngBytes(
  bitmap: DecodedBitmapLike,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Promise<Uint8Array | null> {
  const canvas = document.createElement('canvas')
  canvas.width = dw
  canvas.height = dh
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.clearRect(0, 0, dw, dh)
  ctx.drawImage(bitmap as unknown as CanvasImageSource, sx, sy, sw, sh, 0, 0, dw, dh)

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((out) => resolve(out), 'image/png')
  })
  if (!blob || blob.size === 0) return null
  const buf = await blob.arrayBuffer()
  return new Uint8Array(buf)
}

async function defaultRenderOriginalToPngBytes(
  bitmap: DecodedBitmapLike,
  rect: OriginalImageRect,
): Promise<Uint8Array | null> {
  return defaultRenderRectToPngBytes(
    bitmap,
    0,
    0,
    rect.width,
    rect.height,
    rect.targetWidth,
    rect.targetHeight,
  )
}

/**
 * Validates and decodes a user-selected local static image (PNG / JPEG / WebP) into an
 * `ImageBitmap` without triggering `img-src blob:`. Callers own the returned bitmap and
 * MUST call `bitmap.close()` once cropping finishes or is cancelled.
 */
export async function decodeFloatingBallUploadBitmap(
  file: File,
  deps?: DecodeFloatingBallUploadDeps,
): Promise<DecodeFloatingBallUploadResult> {
  if (!file || typeof file.size !== 'number' || file.size <= 0) {
    return { ok: false, errorCode: 'invalidImage' }
  }
  if (file.size > FLOATING_BALL_UPLOAD_MAX_FILE_BYTES) {
    return { ok: false, errorCode: 'tooLarge' }
  }
  if (!isSupportedFloatingBallUploadFile(file)) {
    return { ok: false, errorCode: 'unsupportedFormat' }
  }

  const readHeaderBytes = deps?.readHeaderBytes ?? defaultReadHeaderBytes
  try {
    const header = await readHeaderBytes(file, HEADER_SNIFF_BYTES)
    if (header.byteLength > 0) {
      const sniffed = sniffUploadHeader(header)
      if (sniffed.kind === 'unsupported') {
        return { ok: false, errorCode: 'unsupportedFormat' }
      }
      if (sniffed.dims && !isSafeUploadDimensions(sniffed.dims)) {
        return { ok: false, errorCode: 'invalidImage' }
      }
    }
  } catch {
    return { ok: false, errorCode: 'invalidImage' }
  }

  const decodeBitmap = deps?.decodeBitmap ?? defaultDecodeBitmap
  let bitmap: DecodedBitmapLike | null = null
  try {
    bitmap = await decodeBitmap(file)
    if (!isSafeUploadDimensions({ width: bitmap.width, height: bitmap.height })) {
      bitmap.close()
      return { ok: false, errorCode: 'invalidImage' }
    }
    return { ok: true, bitmap }
  } catch {
    try {
      bitmap?.close()
    } catch {
      // Ignore bitmap close errors
    }
    return { ok: false, errorCode: 'invalidImage' }
  }
}

/**
 * Exports an arbitrary rectangular crop selection of a decoded bitmap to a clean PNG
 * `Uint8Array` bounded to `<= 256px` on its longest edge (preserving the crop's aspect ratio),
 * ready for authoritative main-process validation with `{ preserveAspect: true }`.
 */
export async function exportCropBoxFloatingBallPng(
  bitmap: DecodedBitmapLike,
  rect: FloatingBallCropRect,
  deps?: ExportCropBoxFloatingBallPngDeps,
): Promise<PrepareFloatingBallImageResult> {
  const renderRectToPngBytes =
    deps?.renderRectToPngBytes ??
    ((bm: DecodedBitmapLike, r: FloatingBallCropRect) =>
      defaultRenderRectToPngBytes(
        bm,
        r.sx,
        r.sy,
        r.sWidth,
        r.sHeight,
        r.targetWidth,
        r.targetHeight,
      ))
  try {
    const bytes = await renderRectToPngBytes(bitmap, rect)
    if (!bytes || bytes.byteLength === 0) {
      return { ok: false, errorCode: 'encodeFailed' }
    }
    if (bytes.byteLength > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES) {
      return { ok: false, errorCode: 'tooLarge' }
    }
    return { ok: true, bytes }
  } catch {
    return { ok: false, errorCode: 'invalidImage' }
  }
}

/**
 * Exports the full decoded bitmap bounded to `<= 256px` on its longest edge while preserving
 * its original aspect ratio (no 1:1 crop), ready for main-process validation with
 * `{ preserveAspect: true }`.
 */
export async function exportOriginalFloatingBallPng(
  bitmap: DecodedBitmapLike,
  deps?: ExportOriginalFloatingBallPngDeps,
): Promise<PrepareFloatingBallImageResult> {
  const renderOriginalToPngBytes = deps?.renderOriginalToPngBytes ?? defaultRenderOriginalToPngBytes
  try {
    const target = computeBoundedAspectSize(
      bitmap.width,
      bitmap.height,
      FLOATING_BALL_ICON_IMAGE_SIZE_PX,
    )
    const bytes = await renderOriginalToPngBytes(bitmap, {
      width: bitmap.width,
      height: bitmap.height,
      targetWidth: target.width,
      targetHeight: target.height,
    })
    if (!bytes || bytes.byteLength === 0) {
      return { ok: false, errorCode: 'encodeFailed' }
    }
    if (bytes.byteLength > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES) {
      return { ok: false, errorCode: 'tooLarge' }
    }
    return { ok: true, bytes }
  } catch {
    return { ok: false, errorCode: 'invalidImage' }
  }
}
