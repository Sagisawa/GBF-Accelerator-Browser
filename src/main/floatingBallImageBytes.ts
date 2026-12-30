import crypto from 'node:crypto'
import {
  FLOATING_BALL_GIF_MAX_BYTES,
  FLOATING_BALL_GIF_MAX_DIMENSION_PX,
  FLOATING_BALL_GIF_MAX_FRAMES,
  FLOATING_BALL_ICON_IMAGE_MAX_BYTES,
  FLOATING_BALL_ICON_IMAGE_SIZE_PX,
  sanitizeFloatingBallIconImage,
  type FloatingBallItem,
  type FloatingBallState,
} from '@shared/floatingBall'
import {
  PNG_SIGNATURE_BYTES,
  scanGifStructure,
  scanStaticPngChunks,
  type ImageDimensions,
  type ScanGifOptions,
} from '@shared/imageHeaderBytes'
import {
  isSafeFaviconDimensions,
  readJpegDimensions,
  readPngDimensions,
  sniffFaviconFormat,
} from './quickSiteFaviconIco'

/**
 * Pure (Electron-free) floating-ball custom image byte inspection and content hashing.
 *
 * Kept separate from `floatingBallImageNormalizer.ts` so `GameSurfaceOverlay` and cold-start
 * disk loading (`FloatingBallManager.loadState`) never pull Electron `nativeImage` into hot
 * paths or plain-Node unit tests.
 */

export interface ParsedFloatingBallIconDataUrl {
  mime: 'image/png' | 'image/jpeg' | 'image/gif'
  buffer: Buffer
  dataUrl: string
}

export type StripPngChunksResult =
  | { ok: true; buffer: Buffer; isAnimated: boolean }
  | { ok: false }

export type StripGifBlocksResult =
  | { ok: true; buffer: Buffer; dims: ImageDimensions; frameCount: number; isAnimated: boolean }
  | { ok: false; reason: 'invalid' | 'dimensionsExceeded' | 'tooManyFrames' }

const PNG_SIGNATURE = Buffer.from(PNG_SIGNATURE_BYTES)

/**
 * Strictly walks PNG chunk boundaries and keeps only essential static-image chunks
 * (`IHDR`, `PLTE`, `tRNS`, `IDAT`, `IEND`), stripping ancillary metadata (`tEXt`/`zTXt`/
 * `iTXt`/`eXIf`/`iCCP`/etc.) and any bytes trailing after `IEND`.
 *
 * Preserves exact palette/pixel bytes and CRCs so lossless PNG-8/RGBA pass-through never
 * inflates file size, while flagging APNG chunks (`acTL`/`fcTL`/`fdAT`) so animated PNGs
 * are flattened to a static first frame instead of passing through raw.
 */
export function stripNonEssentialPngChunks(buf: Buffer): StripPngChunksResult {
  if (!buf) return { ok: false }
  const scanned = scanStaticPngChunks(buf)
  if (!scanned.ok) return { ok: false }

  const parts: Buffer[] = [PNG_SIGNATURE]
  for (const range of scanned.essentialChunkRanges) {
    parts.push(buf.subarray(range.start, range.end))
  }
  return {
    ok: true,
    buffer: Buffer.concat(parts),
    isAnimated: scanned.isAnimated,
  }
}

/**
 * Strictly walks GIF87a/GIF89a block boundaries and keeps only essential rendering/loop blocks
 * (header + LSD + GCT, image descriptors + LZW data, Graphic Control Extensions bound to image
 * frames, `NETSCAPE2.0`/`ANIMEXTS1.0` loop extensions, and the `0x3B` trailer), stripping
 * comments, plain-text extensions, unknown application metadata, and trailing bytes.
 */
export function stripNonEssentialGifBlocks(
  buf: Buffer,
  options?: ScanGifOptions,
): StripGifBlocksResult {
  if (!buf) return { ok: false, reason: 'invalid' }
  const scanned = scanGifStructure(buf, options)
  if (!scanned.ok) return { ok: false, reason: scanned.reason }

  const ranges = scanned.essentialBlockRanges
  const buffer =
    ranges.length === 1 && ranges[0]!.start === 0 && ranges[0]!.end === buf.length
      ? buf
      : Buffer.concat(ranges.map((range) => buf.subarray(range.start, range.end)))

  return {
    ok: true,
    buffer,
    dims: scanned.dims,
    frameCount: scanned.frameCount,
    isAnimated: scanned.isAnimated,
  }
}

export function hashFloatingBallIconImage(dataUrl: string): string {
  return crypto.createHash('sha256').update(dataUrl).digest('hex').slice(0, 16)
}

/**
 * Parses and structurally verifies a persisted `data:image/(png|jpeg|gif);base64,...` string
 * without invoking any native image decoder. Rejects mismatched MIME/magic bytes, oversized
 * buffers, and malformed or bomb-sized headers/frames.
 */
export function parseFloatingBallIconDataUrl(
  raw: unknown,
  options?: { maxBytes?: number; maxDimension?: number; maxGifDimension?: number },
): ParsedFloatingBallIconDataUrl | null {
  const cleaned = sanitizeFloatingBallIconImage(raw)
  if (!cleaned) return null

  const commaIdx = cleaned.indexOf(',')
  if (commaIdx <= 0) return null
  const header = cleaned.slice(0, commaIdx)
  const mime =
    header === 'data:image/png;base64'
      ? 'image/png'
      : header === 'data:image/jpeg;base64'
        ? 'image/jpeg'
        : header === 'data:image/gif;base64'
          ? 'image/gif'
          : null
  if (!mime) return null

  const buffer = Buffer.from(cleaned.slice(commaIdx + 1), 'base64')
  const maxBytes =
    options?.maxBytes ??
    (mime === 'image/gif' ? FLOATING_BALL_GIF_MAX_BYTES : FLOATING_BALL_ICON_IMAGE_MAX_BYTES)
  if (buffer.length === 0 || buffer.length > maxBytes) return null

  const dimLimits =
    options?.maxDimension !== undefined ? { maxDimension: options.maxDimension } : undefined
  const format = sniffFaviconFormat(buffer)
  if (mime === 'image/png') {
    if (format !== 'png') return null
    if (!isSafeFaviconDimensions(readPngDimensions(buffer), dimLimits)) return null
  } else if (mime === 'image/jpeg') {
    if (format !== 'jpeg') return null
    if (!isSafeFaviconDimensions(readJpegDimensions(buffer), dimLimits)) return null
  } else {
    if (format !== 'gif') return null
    const gifScan = scanGifStructure(buffer, {
      maxDimension: options?.maxGifDimension ?? FLOATING_BALL_GIF_MAX_DIMENSION_PX,
      maxFrames: FLOATING_BALL_GIF_MAX_FRAMES,
    })
    if (!gifScan.ok || !gifScan.isAnimated) return null
  }

  return { mime, buffer, dataUrl: cleaned }
}

export function isValidFloatingBallIconDataUrlBytes(raw: unknown): boolean {
  const parsed = parseFloatingBallIconDataUrl(raw, {
    maxDimension: FLOATING_BALL_ICON_IMAGE_SIZE_PX,
    maxGifDimension: FLOATING_BALL_GIF_MAX_DIMENSION_PX,
  })
  if (!parsed) return false
  if (parsed.mime === 'image/png') {
    const stripped = stripNonEssentialPngChunks(parsed.buffer)
    if (stripped.ok && stripped.isAnimated) return false
  }
  return true
}

/**
 * Fast, decoder-free byte verification applied during cold-start `loadState()`: drops any
 * `iconImage` whose base64 bytes do not match a valid bounded PNG/JPEG header.
 */
export function sanitizeFloatingBallStateIconBytes(state: FloatingBallState): FloatingBallState {
  let changed = false
  const balls: FloatingBallItem[] = state.balls.map((ball) => {
    if (!ball.iconImage) return ball
    if (isValidFloatingBallIconDataUrlBytes(ball.iconImage)) return ball
    changed = true
    const { iconImage: _dropped, ...rest } = ball
    return {
      ...rest,
      position: { ...ball.position },
    }
  })
  return changed ? { ...state, balls } : state
}
