import crypto from 'node:crypto'
import {
  FLOATING_BALL_ICON_IMAGE_MAX_BYTES,
  FLOATING_BALL_ICON_IMAGE_SIZE_PX,
  sanitizeFloatingBallIconImage,
  type FloatingBallItem,
  type FloatingBallState,
} from '@shared/floatingBall'
import { PNG_SIGNATURE_BYTES, scanStaticPngChunks } from '@shared/imageHeaderBytes'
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
  mime: 'image/png' | 'image/jpeg'
  buffer: Buffer
  dataUrl: string
}

export type StripPngChunksResult =
  | { ok: true; buffer: Buffer; isAnimated: boolean }
  | { ok: false }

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

export function hashFloatingBallIconImage(dataUrl: string): string {
  return crypto.createHash('sha256').update(dataUrl).digest('hex').slice(0, 16)
}

/**
 * Parses and structurally verifies a persisted `data:image/(png|jpeg);base64,...` string without
 * invoking any native image decoder. Rejects mismatched MIME/magic bytes, oversized buffers, and
 * malformed or bomb-sized `IHDR`/`SOFn` headers.
 */
export function parseFloatingBallIconDataUrl(
  raw: unknown,
  options?: { maxBytes?: number; maxDimension?: number },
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
        : null
  if (!mime) return null

  const buffer = Buffer.from(cleaned.slice(commaIdx + 1), 'base64')
  const maxBytes = options?.maxBytes ?? FLOATING_BALL_ICON_IMAGE_MAX_BYTES
  if (buffer.length === 0 || buffer.length > maxBytes) return null

  const dimLimits =
    options?.maxDimension !== undefined ? { maxDimension: options.maxDimension } : undefined
  const format = sniffFaviconFormat(buffer)
  if (mime === 'image/png') {
    if (format !== 'png') return null
    if (!isSafeFaviconDimensions(readPngDimensions(buffer), dimLimits)) return null
  } else {
    if (format !== 'jpeg') return null
    if (!isSafeFaviconDimensions(readJpegDimensions(buffer), dimLimits)) return null
  }

  return { mime, buffer, dataUrl: cleaned }
}

export function isValidFloatingBallIconDataUrlBytes(raw: unknown): boolean {
  const parsed = parseFloatingBallIconDataUrl(raw, {
    maxDimension: FLOATING_BALL_ICON_IMAGE_SIZE_PX,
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
