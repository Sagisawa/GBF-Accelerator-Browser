import { nativeImage } from 'electron'
import {
  FLOATING_BALL_GIF_MAX_BYTES,
  FLOATING_BALL_GIF_MAX_CHARS,
  FLOATING_BALL_GIF_MAX_DIMENSION_PX,
  FLOATING_BALL_GIF_MAX_FRAMES,
  FLOATING_BALL_ICON_IMAGE_MAX_BYTES,
  FLOATING_BALL_ICON_IMAGE_MAX_CHARS,
  FLOATING_BALL_ICON_IMAGE_SIZE_PX,
  FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES,
  type FloatingBallIconImageErrorCode,
  type FloatingBallItem,
  type FloatingBallSetIconImageOptions,
  type FloatingBallState,
} from '@shared/floatingBall'
import { hasGifSignature } from '@shared/imageHeaderBytes'
import {
  parseFloatingBallIconDataUrl,
  stripNonEssentialGifBlocks,
  stripNonEssentialPngChunks,
} from './floatingBallImageBytes'
import {
  isSafeFaviconDimensions,
  readJpegDimensions,
  readPngDimensions,
  sniffFaviconFormat,
} from './quickSiteFaviconIco'

export {
  hashFloatingBallIconImage,
  parseFloatingBallIconDataUrl,
  stripNonEssentialGifBlocks,
  stripNonEssentialPngChunks,
} from './floatingBallImageBytes'

export type NormalizeFloatingBallImageResult =
  | { ok: true; dataUrl: string }
  | { ok: false; reason: Exclude<FloatingBallIconImageErrorCode, 'notFound'> }

const TRANSPARENT_PNG_FALLBACK_SIZES = [192, 144, 96, 64] as const
const OPAQUE_JPEG_QUALITIES = [86, 75] as const
const OPAQUE_JPEG_FALLBACK_SIZE = 160

function toDataUrl(mime: 'image/png' | 'image/jpeg', buf: Buffer): string | null {
  if (!buf || buf.length === 0 || buf.length > FLOATING_BALL_ICON_IMAGE_MAX_BYTES) {
    return null
  }
  const dataUrl = `data:${mime};base64,${buf.toString('base64')}`
  return dataUrl.length <= FLOATING_BALL_ICON_IMAGE_MAX_CHARS ? dataUrl : null
}

function toGifDataUrl(buf: Buffer): string | null {
  if (!buf || buf.length === 0 || buf.length > FLOATING_BALL_GIF_MAX_BYTES) {
    return null
  }
  const dataUrl = `data:image/gif;base64,${buf.toString('base64')}`
  return dataUrl.length <= FLOATING_BALL_GIF_MAX_CHARS ? dataUrl : null
}

/**
 * Checks whether an Electron `NativeImage` contains any non-opaque pixel (`alpha < 255`).
 *
 * `NativeImage.toBitmap()` returns premultiplied BGRA (4 bytes/pixel, alpha at byte 3).
 * When `toBitmap` is unavailable or returns an unexpected buffer length, returns `true`
 * conservatively so transparent artwork is never flattened onto a black JPEG background.
 */
function imageHasTransparency(image: Electron.NativeImage): boolean {
  if (typeof image.toBitmap !== 'function') return true
  const { width, height } = image.getSize()
  if (width <= 0 || height <= 0) return true
  const expectedLength = width * height * 4
  const bitmap = image.toBitmap()
  if (!bitmap || bitmap.length !== expectedLength) return true
  for (let i = 3; i < bitmap.length; i += 4) {
    if (bitmap[i]! < 255) {
      return true
    }
  }
  return false
}

function computeBoundedAspectSize(
  width: number,
  height: number,
  maxEdge: number,
): { width: number; height: number } {
  const longest = Math.max(width, height)
  if (longest <= maxEdge) {
    return { width, height }
  }
  const scale = maxEdge / longest
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function resizeToDimensions(
  image: Electron.NativeImage,
  currentSize: { width: number; height: number },
  targetSize: { width: number; height: number },
): Electron.NativeImage | null {
  if (currentSize.width === targetSize.width && currentSize.height === targetSize.height) {
    return image
  }
  if (typeof image.resize !== 'function') return null
  const resized = image.resize({
    width: targetSize.width,
    height: targetSize.height,
    quality: 'best',
  })
  if (!resized || (typeof resized.isEmpty === 'function' && resized.isEmpty())) return null
  return resized
}

function tryLosslessDirectPngPassThrough(
  buf: Buffer,
  decodedSize: { width: number; height: number },
): string | null {
  if (
    decodedSize.width > FLOATING_BALL_ICON_IMAGE_SIZE_PX ||
    decodedSize.height > FLOATING_BALL_ICON_IMAGE_SIZE_PX
  ) {
    return null
  }
  const stripped = stripNonEssentialPngChunks(buf)
  if (!stripped.ok || stripped.isAnimated) {
    return null
  }
  const candidateUrl = toDataUrl('image/png', stripped.buffer)
  if (!candidateUrl) {
    return null
  }
  if (stripped.buffer.length !== buf.length || !stripped.buffer.equals(buf)) {
    try {
      const verified = nativeImage.createFromBuffer(stripped.buffer)
      if (!verified || typeof verified.isEmpty !== 'function' || verified.isEmpty()) {
        return null
      }
      const verifiedSize = verified.getSize()
      if (
        verifiedSize.width !== decodedSize.width ||
        verifiedSize.height !== decodedSize.height
      ) {
        return null
      }
    } catch {
      return null
    }
  }
  return candidateUrl
}

/**
 * Authoritative main-process validation, optional 1:1 centered crop (or aspect-preserving
 * scaling when `options.preserveAspect` is true), size bounding (`<= 256px` for static
 * images, `<= 512px / <= 512 KB / <= 120 frames` for animated GIFs), and `<= 96 KB`
 * convergence for static custom floating-ball images.
 *
 * Accepts PNG, JPEG, and multi-frame animated GIF payloads. Static PNGs already within
 * `<= 256px` and `<= 96 KB` after stripping ancillary chunks pass through losslessly when
 * `options.preserveAspect` is enabled; animated GIFs pass through after strict block-level
 * validation and metadata stripping.
 */
export function normalizeFloatingBallImageBuffer(
  raw: Uint8Array | Buffer | null | undefined,
  options?: FloatingBallSetIconImageOptions,
): NormalizeFloatingBallImageResult {
  if (!(raw instanceof Uint8Array)) {
    return { ok: false, reason: 'invalidImage' }
  }
  if (raw.byteLength === 0) {
    return { ok: false, reason: 'invalidImage' }
  }
  if (raw.byteLength > FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES) {
    return { ok: false, reason: hasGifSignature(raw) ? 'gifLimitExceeded' : 'tooLarge' }
  }

  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength)
  const format = sniffFaviconFormat(buf)
  if (format === 'gif') {
    const stripped = stripNonEssentialGifBlocks(buf, {
      maxDimension: FLOATING_BALL_GIF_MAX_DIMENSION_PX,
      maxFrames: FLOATING_BALL_GIF_MAX_FRAMES,
    })
    if (!stripped.ok) {
      return {
        ok: false,
        reason: stripped.reason === 'invalid' ? 'invalidImage' : 'gifLimitExceeded',
      }
    }
    if (!stripped.isAnimated) {
      return { ok: false, reason: 'unsupportedFormat' }
    }
    const gifDataUrl = toGifDataUrl(stripped.buffer)
    if (!gifDataUrl) {
      return { ok: false, reason: 'gifLimitExceeded' }
    }
    return { ok: true, dataUrl: gifDataUrl }
  }
  if (format !== 'png' && format !== 'jpeg') {
    return { ok: false, reason: 'unsupportedFormat' }
  }

  const headerDims = format === 'png' ? readPngDimensions(buf) : readJpegDimensions(buf)
  if (!isSafeFaviconDimensions(headerDims)) {
    return { ok: false, reason: 'invalidImage' }
  }

  if (!nativeImage || typeof nativeImage.createFromBuffer !== 'function') {
    return { ok: false, reason: 'encodeFailed' }
  }

  let decoded: Electron.NativeImage
  try {
    decoded = nativeImage.createFromBuffer(buf)
  } catch {
    return { ok: false, reason: 'invalidImage' }
  }
  if (!decoded || typeof decoded.isEmpty !== 'function' || decoded.isEmpty()) {
    return { ok: false, reason: 'invalidImage' }
  }

  const size = decoded.getSize()
  if (!isSafeFaviconDimensions(size)) {
    return { ok: false, reason: 'invalidImage' }
  }

  const preserveAspect = options?.preserveAspect === true

  if (preserveAspect && format === 'png') {
    const directDataUrl = tryLosslessDirectPngPassThrough(buf, size)
    if (directDataUrl) {
      return { ok: true, dataUrl: directDataUrl }
    }
  }

  let working = decoded
  let workingSize = size
  if (!preserveAspect && size.width !== size.height) {
    const side = Math.min(size.width, size.height)
    if (typeof decoded.crop !== 'function') {
      return { ok: false, reason: 'encodeFailed' }
    }
    working = decoded.crop({
      x: Math.floor((size.width - side) / 2),
      y: Math.floor((size.height - side) / 2),
      width: side,
      height: side,
    })
    if (!working || (typeof working.isEmpty === 'function' && working.isEmpty())) {
      return { ok: false, reason: 'invalidImage' }
    }
    workingSize = { width: side, height: side }
  }

  const targetDims = computeBoundedAspectSize(
    workingSize.width,
    workingSize.height,
    FLOATING_BALL_ICON_IMAGE_SIZE_PX,
  )
  const targetLongestEdge = Math.max(targetDims.width, targetDims.height)
  const candidate = resizeToDimensions(working, workingSize, targetDims)
  if (!candidate) {
    return { ok: false, reason: 'encodeFailed' }
  }

  if (typeof candidate.toPNG === 'function') {
    const pngDataUrl = toDataUrl('image/png', candidate.toPNG())
    if (pngDataUrl) {
      return { ok: true, dataUrl: pngDataUrl }
    }
  }

  const hasAlpha = imageHasTransparency(candidate)
  if (!hasAlpha && typeof candidate.toJPEG === 'function') {
    for (const quality of OPAQUE_JPEG_QUALITIES) {
      const jpegDataUrl = toDataUrl('image/jpeg', candidate.toJPEG(quality))
      if (jpegDataUrl) {
        return { ok: true, dataUrl: jpegDataUrl }
      }
    }
    if (targetLongestEdge > OPAQUE_JPEG_FALLBACK_SIZE) {
      const smallerDims = computeBoundedAspectSize(
        workingSize.width,
        workingSize.height,
        OPAQUE_JPEG_FALLBACK_SIZE,
      )
      const smaller = resizeToDimensions(working, workingSize, smallerDims)
      if (smaller && typeof smaller.toJPEG === 'function') {
        const jpegDataUrl = toDataUrl('image/jpeg', smaller.toJPEG(75))
        if (jpegDataUrl) {
          return { ok: true, dataUrl: jpegDataUrl }
        }
      }
    }
  }

  for (const fallbackEdge of TRANSPARENT_PNG_FALLBACK_SIZES) {
    if (fallbackEdge >= targetLongestEdge) continue
    const smallerDims = computeBoundedAspectSize(
      workingSize.width,
      workingSize.height,
      fallbackEdge,
    )
    const smaller = resizeToDimensions(working, workingSize, smallerDims)
    if (!smaller || typeof smaller.toPNG !== 'function') continue
    const pngDataUrl = toDataUrl('image/png', smaller.toPNG())
    if (pngDataUrl) {
      return { ok: true, dataUrl: pngDataUrl }
    }
  }

  return { ok: false, reason: 'encodeFailed' }
}

/**
 * Re-validates an imported `data:image/(png|jpeg|gif);base64,...` icon while preserving
 * aspect ratio, lossless static PNG bytes, and sanitized animated GIF frames. Returns `''`
 * if the payload is malformed, oversized, or fails validation.
 */
export function normalizeFloatingBallIconDataUrl(raw: unknown): string {
  const parsed = parseFloatingBallIconDataUrl(raw, {
    maxBytes: FLOATING_BALL_ICON_IMAGE_UPLOAD_MAX_BYTES,
  })
  if (!parsed) return ''
  const result = normalizeFloatingBallImageBuffer(parsed.buffer, { preserveAspect: true })
  return result.ok ? result.dataUrl : ''
}

/**
 * Normalizes every ball's `iconImage` inside a sanitized `FloatingBallState` (used on
 * explicit config import / `replaceState`, covering both running and offline profiles).
 * Leaves states without any `iconImage` completely untouched (zero `nativeImage` calls).
 */
export function normalizeFloatingBallStateImages(state: FloatingBallState): FloatingBallState {
  let changed = false
  const balls: FloatingBallItem[] = state.balls.map((ball) => {
    if (!ball.iconImage) return ball
    const normalized = normalizeFloatingBallIconDataUrl(ball.iconImage)
    if (normalized) {
      if (normalized === ball.iconImage && !ball.icon && !ball.iconText) {
        return ball
      }
      changed = true
      const { icon: _dropIcon, iconText: _dropText, ...rest } = ball
      return {
        ...rest,
        iconImage: normalized,
        position: { ...ball.position },
      }
    }
    changed = true
    const { iconImage: _dropImage, ...rest } = ball
    return {
      ...rest,
      position: { ...ball.position },
    }
  })
  return changed ? { ...state, balls } : state
}
