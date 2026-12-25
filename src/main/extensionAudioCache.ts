import type { Session } from 'electron'
import { createElectronSessionFetch, type ElectronSessionFetchLike } from './electronFetch'
import {
  fetchWithSafeRedirects,
  readResponseBytesLimited,
  type SafeRedirectLookup,
} from './userscripts/remoteFetch'

export const MAX_EXTENSION_AUDIO_BYTES = 2 * 1024 * 1024
export const MAX_EXTENSION_AUDIO_CACHE = 32
export const EXTENSION_AUDIO_FETCH_TIMEOUT_MS = 5000

const MAX_DATA_AUDIO_URL_LENGTH = Math.ceil((MAX_EXTENSION_AUDIO_BYTES * 4) / 3) + 128

const ALLOWED_AUDIO_MIME_MAP: Readonly<Record<string, string>> = {
  'audio/mpeg': 'audio/mpeg',
  'audio/mp3': 'audio/mpeg',
  'audio/ogg': 'audio/ogg',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp4': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/webm': 'audio/webm',
  'audio/flac': 'audio/flac',
}

export interface ExtensionAudioSessionLike extends ElectronSessionFetchLike {
  resolveProxy?: (url: string) => Promise<string>
}

export interface ExtensionAudioCacheOptions {
  maxEntries?: number
  maxBytes?: number
  timeoutMs?: number
  lookup?: SafeRedirectLookup
}

export function isSafeDataAudioUrl(raw: string): boolean {
  if (typeof raw !== 'string') return false
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_DATA_AUDIO_URL_LENGTH) return false
  return /^data:audio\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed)
}

export function sniffAudioMimeFromBytes(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return 'audio/mpeg'
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0 &&
    (bytes[1] & 0x18) !== 0x08 &&
    (bytes[1] & 0x06) !== 0x00 &&
    (bytes[2] & 0xf0) !== 0xf0 &&
    (bytes[2] & 0x0c) !== 0x0c
  ) {
    return 'audio/mpeg'
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x4f &&
    bytes[1] === 0x67 &&
    bytes[2] === 0x67 &&
    bytes[3] === 0x53
  ) {
    return 'audio/ogg'
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return 'audio/wav'
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x66 &&
    bytes[1] === 0x4c &&
    bytes[2] === 0x61 &&
    bytes[3] === 0x43
  ) {
    return 'audio/flac'
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return 'audio/mp4'
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    return 'audio/webm'
  }
  return null
}

function isSniffableContentType(baseMime: string): boolean {
  return !baseMime || baseMime === 'application/octet-stream' || baseMime === 'binary/octet-stream'
}

export function resolveValidatedAudioMime(
  contentTypeHeader: string | null | undefined,
  bytes: Uint8Array,
): string | null {
  const base = contentTypeHeader?.split(';')[0].trim().toLowerCase() ?? ''
  if (base && Object.prototype.hasOwnProperty.call(ALLOWED_AUDIO_MIME_MAP, base)) {
    return ALLOWED_AUDIO_MIME_MAP[base]
  }
  if (isSniffableContentType(base)) {
    return sniffAudioMimeFromBytes(bytes)
  }
  return null
}

export {
  buildPlayAudioScript,
  EXTENSION_AUDIO_COLD_PREROLL_SEC,
  EXTENSION_AUDIO_IDLE_SUSPEND_MS,
  EXTENSION_AUDIO_MAX_DECODED_BUFFERS,
} from './extensionAudioPlayer'

/**
 * Fetches remote HTTPS extension audio clips through the game Session (honoring its
 * proxy, cache, and pinned CA) and caches them as bounded `data:audio/...` URLs so
 * strict-CSP shell windows can play extension sound alerts even when no extension
 * side panel WebContents is currently mounted.
 */
export class ExtensionAudioCache {
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly timeoutMs: number
  private readonly lookup?: SafeRedirectLookup
  private readonly cache = new Map<string, string>()
  private readonly inFlight = new Map<string, Promise<string | null>>()
  private disposed = false

  constructor(options: ExtensionAudioCacheOptions = {}) {
    this.maxEntries =
      typeof options.maxEntries === 'number' && options.maxEntries > 0
        ? Math.floor(options.maxEntries)
        : MAX_EXTENSION_AUDIO_CACHE
    this.maxBytes =
      typeof options.maxBytes === 'number' && options.maxBytes > 0
        ? Math.floor(options.maxBytes)
        : MAX_EXTENSION_AUDIO_BYTES
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? Math.floor(options.timeoutMs)
        : EXTENSION_AUDIO_FETCH_TIMEOUT_MS
    this.lookup = options.lookup
  }

  getCached(audioUrl: string): string | null {
    if (this.disposed || typeof audioUrl !== 'string') return null
    const trimmed = audioUrl.trim()
    if (!trimmed) return null
    if (isSafeDataAudioUrl(trimmed)) return trimmed
    const cached = this.cache.get(trimmed)
    if (!cached) return null
    // Refresh LRU recency
    this.cache.delete(trimmed)
    this.cache.set(trimmed, cached)
    return cached
  }

  async resolveDataUrl(
    audioUrl: string,
    session: Session | ExtensionAudioSessionLike | null | undefined,
  ): Promise<string | null> {
    if (this.disposed || typeof audioUrl !== 'string') return null
    const trimmed = audioUrl.trim()
    if (!trimmed) return null
    if (isSafeDataAudioUrl(trimmed)) return trimmed
    if (!trimmed.startsWith('https://')) return null

    const cached = this.getCached(trimmed)
    if (cached) return cached

    const pending = this.inFlight.get(trimmed)
    if (pending) return pending

    const sessionFetch = createElectronSessionFetch(session)
    if (!sessionFetch) return null

    const resolveProxy =
      typeof session?.resolveProxy === 'function'
        ? (url: string) => session.resolveProxy!(url)
        : undefined

    let task: Promise<string | null> | null = null
    task = (async (): Promise<string | null> => {
      try {
        const resp = await fetchWithSafeRedirects(
          (url, init) => sessionFetch(url, init),
          trimmed,
          {
            credentials: 'omit',
            signal: AbortSignal.timeout(this.timeoutMs),
          },
          {
            allowHttp: false,
            ...(this.lookup ? { lookup: this.lookup } : {}),
            ...(resolveProxy ? { resolveProxy } : {}),
          },
        )
        if (!resp.ok || this.disposed) {
          await resp.body?.cancel?.().catch?.(() => {})
          return null
        }

        const headerMime = resp.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
        if (
          !Object.prototype.hasOwnProperty.call(ALLOWED_AUDIO_MIME_MAP, headerMime) &&
          !isSniffableContentType(headerMime)
        ) {
          await resp.body?.cancel?.().catch?.(() => {})
          return null
        }

        const bytes = await readResponseBytesLimited(resp, this.maxBytes)
        if (bytes.byteLength === 0 || this.disposed) return null

        const mime = resolveValidatedAudioMime(resp.headers.get('content-type'), bytes)
        if (!mime) return null

        const dataUrl = `data:${mime};base64,${bytes.toString('base64')}`
        if (!this.disposed) {
          if (this.cache.size >= this.maxEntries) {
            const oldestKey = this.cache.keys().next().value
            if (oldestKey !== undefined) {
              this.cache.delete(oldestKey)
            }
          }
          this.cache.set(trimmed, dataUrl)
        }
        return dataUrl
      } catch {
        return null
      } finally {
        if (this.inFlight.get(trimmed) === task) {
          this.inFlight.delete(trimmed)
        }
      }
    })()

    this.inFlight.set(trimmed, task)
    return task
  }

  clear(): void {
    this.cache.clear()
    this.inFlight.clear()
  }

  dispose(): void {
    this.disposed = true
    this.clear()
  }
}
