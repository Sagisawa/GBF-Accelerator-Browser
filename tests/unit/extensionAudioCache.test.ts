import { describe, expect, it, vi } from 'vitest'
import {
  buildPlayAudioScript,
  ExtensionAudioCache,
  isSafeDataAudioUrl,
  resolveValidatedAudioMime,
  sniffAudioMimeFromBytes,
  type ExtensionAudioSessionLike,
} from '../../src/main/extensionAudioCache'

const PUBLIC_LOOKUP = async () => [{ address: '203.0.113.10', family: 4 as const }]
const FAKE_MP3_BYTES = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
const FAKE_MPEG_FRAME_BYTES = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00])
const FAKE_OGG_BYTES = Buffer.from([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02])
const FAKE_WAV_BYTES = Buffer.from('RIFF\x24\x00\x00\x00WAVEfmt ', 'binary')
const FAKE_M4A_BYTES = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41])

function createMockSession(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  resolveProxy?: (url: string) => Promise<string>,
): ExtensionAudioSessionLike {
  return {
    fetch: fetcher,
    ...(resolveProxy ? { resolveProxy } : {}),
  }
}

describe('extensionAudioCache', () => {
  it('validates audio MIME headers and sniffs magic bytes for octet-stream fallback', () => {
    expect(resolveValidatedAudioMime('audio/mpeg; charset=binary', FAKE_MP3_BYTES)).toBe('audio/mpeg')
    expect(resolveValidatedAudioMime('audio/mp3', FAKE_MP3_BYTES)).toBe('audio/mpeg')
    expect(resolveValidatedAudioMime('audio/x-wav', FAKE_WAV_BYTES)).toBe('audio/wav')
    expect(resolveValidatedAudioMime('audio/x-m4a', FAKE_M4A_BYTES)).toBe('audio/mp4')
    expect(resolveValidatedAudioMime('application/octet-stream', FAKE_MP3_BYTES)).toBe('audio/mpeg')
    expect(resolveValidatedAudioMime('', FAKE_MPEG_FRAME_BYTES)).toBe('audio/mpeg')
    expect(resolveValidatedAudioMime('application/octet-stream', FAKE_OGG_BYTES)).toBe('audio/ogg')
    expect(resolveValidatedAudioMime('application/octet-stream', FAKE_WAV_BYTES)).toBe('audio/wav')
    expect(resolveValidatedAudioMime('application/octet-stream', FAKE_M4A_BYTES)).toBe('audio/mp4')

    // Reject HTML/JSON/text/images and unknown binary blobs
    expect(resolveValidatedAudioMime('text/html', Buffer.from('<html>error</html>'))).toBeNull()
    expect(resolveValidatedAudioMime('application/json', Buffer.from('{}'))).toBeNull()
    expect(resolveValidatedAudioMime('image/png', FAKE_MP3_BYTES)).toBeNull()
    expect(
      resolveValidatedAudioMime('application/octet-stream', Buffer.from('<html>not audio</html>')),
    ).toBeNull()
    expect(sniffAudioMimeFromBytes(Buffer.from([0xff, 0xe8, 0x00, 0x00]))).toBeNull()
    expect(sniffAudioMimeFromBytes(Buffer.from([0xff, 0xff, 0xff, 0xff]))).toBeNull()
  })

  it('fetches HTTPS audio through the game session, converts to data URL, and serves from LRU cache', async () => {
    const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit')
      return new Response(FAKE_MP3_BYTES, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      })
    })
    const session = createMockSession(fetchSpy)
    const cache = new ExtensionAudioCache({ lookup: PUBLIC_LOOKUP })
    const url = 'https://prd-game-a-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3'

    const first = await cache.resolveDataUrl(url, session)
    expect(first).toBe(`data:audio/mpeg;base64,${FAKE_MP3_BYTES.toString('base64')}`)
    expect(fetchSpy).toHaveBeenCalledTimes(1)

    // Cache hit (both sync getter and async resolver) does not re-fetch
    expect(cache.getCached(url)).toBe(first)
    const second = await cache.resolveDataUrl(url, session)
    expect(second).toBe(first)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('deduplicates concurrent in-flight fetches and does not cache transient failures', async () => {
    let releaseFirst!: () => void
    const gate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let callCount = 0
    const fetchSpy = vi.fn(async () => {
      callCount += 1
      if (callCount === 1) {
        await gate
        return new Response('unavailable', { status: 503, headers: { 'content-type': 'text/plain' } })
      }
      return new Response(FAKE_MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    })
    const session = createMockSession(fetchSpy)
    const cache = new ExtensionAudioCache({ lookup: PUBLIC_LOOKUP })
    const url = 'https://cdn.example.com/se/drop.mp3'

    const p1 = cache.resolveDataUrl(url, session)
    const p2 = cache.resolveDataUrl(url, session)
    releaseFirst()
    expect(await Promise.all([p1, p2])).toEqual([null, null])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(cache.getCached(url)).toBeNull()

    // Subsequent call retries and succeeds
    const recovered = await cache.resolveDataUrl(url, session)
    expect(recovered).toBe(`data:audio/mpeg;base64,${FAKE_MP3_BYTES.toString('base64')}`)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('rejects non-HTTPS URLs, SSRF targets, oversized payloads, and non-audio responses', async () => {
    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes('oversize')) {
        return new Response(Buffer.alloc(256, 0x49), {
          status: 200,
          headers: { 'content-type': 'audio/mpeg' },
        })
      }
      if (url.includes('html')) {
        return new Response('<html>404</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        })
      }
      return new Response(FAKE_MP3_BYTES, {
        status: 200,
        headers: { 'content-type': 'audio/mpeg' },
      })
    })
    const session = createMockSession(fetchSpy)
    const cache = new ExtensionAudioCache({
      lookup: PUBLIC_LOOKUP,
      maxBytes: 64,
    })

    expect(await cache.resolveDataUrl('http://cdn.example.com/a.mp3', session)).toBeNull()
    expect(await cache.resolveDataUrl('file:///C:/Windows/Media/ding.wav', session)).toBeNull()
    expect(await cache.resolveDataUrl('https://127.0.0.1/a.mp3', session)).toBeNull()
    expect(await cache.resolveDataUrl('https://localhost/a.mp3', session)).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()

    expect(await cache.resolveDataUrl('https://cdn.example.com/oversize.mp3', session)).toBeNull()
    expect(await cache.resolveDataUrl('https://cdn.example.com/html.mp3', session)).toBeNull()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it('cancels unread response bodies on non-2xx or non-audio MIME and isolates in-flight state across clear()', async () => {
    const cancelSpy = vi.fn(async () => {})
    const htmlResp = {
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'text/html' }),
      body: { cancel: cancelSpy },
    } as unknown as Response
    const errResp = {
      ok: false,
      status: 404,
      headers: new Headers({ 'content-type': 'audio/mpeg' }),
      body: { cancel: cancelSpy },
    } as unknown as Response

    let reqIndex = 0
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let releaseSecond!: () => void
    const secondGate = new Promise<void>((resolve) => {
      releaseSecond = resolve
    })

    const fetchSpy = vi.fn(async (url: string) => {
      if (url.includes('html')) return htmlResp
      if (url.includes('missing')) return errResp
      reqIndex += 1
      if (reqIndex === 1) {
        await firstGate
        return new Response('err', { status: 503, headers: { 'content-type': 'text/plain' } })
      }
      await secondGate
      return new Response(FAKE_MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    })
    const session = createMockSession(fetchSpy)
    const cache = new ExtensionAudioCache({ lookup: PUBLIC_LOOKUP })

    expect(await cache.resolveDataUrl('https://cdn.example.com/html.mp3', session)).toBeNull()
    expect(await cache.resolveDataUrl('https://cdn.example.com/missing.mp3', session)).toBeNull()
    expect(cancelSpy).toHaveBeenCalledTimes(2)

    // Starting a second request after clear() must stay deduplicated even when the cleared first request finishes
    const url = 'https://cdn.example.com/race.mp3'
    const p1 = cache.resolveDataUrl(url, session)
    cache.clear()
    const p2 = cache.resolveDataUrl(url, session)
    const p3 = cache.resolveDataUrl(url, session)
    releaseFirst()
    await p1
    // p2 and p3 must still share the single second fetch
    const p4 = cache.resolveDataUrl(url, session)
    releaseSecond()
    const results = await Promise.all([p2, p3, p4])
    expect(results.every((r) => r?.startsWith('data:audio/mpeg;base64,'))).toBe(true)
    expect(reqIndex).toBe(2)
  })

  it('honors proxied game sessions without requiring local DNS resolution while still blocking localhost', async () => {
    const failingLookup = vi.fn(async () => {
      throw new Error('ENOTFOUND')
    })
    const fetchSpy = vi.fn(async () =>
      new Response(FAKE_MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    )
    const session = createMockSession(fetchSpy, async () => 'PROXY 127.0.0.1:8080')
    const cache = new ExtensionAudioCache({ lookup: failingLookup })

    const res = await cache.resolveDataUrl(
      'https://prd-game-a-granbluefantasy.akamaized.net/assets/sound/se/treasure_se_6.mp3',
      session,
    )
    expect(res).toBe(`data:audio/mpeg;base64,${FAKE_MP3_BYTES.toString('base64')}`)
    expect(failingLookup).not.toHaveBeenCalled()
    expect(await cache.resolveDataUrl('https://127.0.0.1/secret.mp3', session)).toBeNull()
  })

  it('enforces LRU eviction and prevents late responses from repopulating after dispose()', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(FAKE_MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    )
    const session = createMockSession(fetchSpy)
    const cache = new ExtensionAudioCache({ lookup: PUBLIC_LOOKUP, maxEntries: 2 })

    await cache.resolveDataUrl('https://cdn.example.com/1.mp3', session)
    await cache.resolveDataUrl('https://cdn.example.com/2.mp3', session)
    // Touch 1.mp3 so 2.mp3 becomes least recently used
    expect(cache.getCached('https://cdn.example.com/1.mp3')).not.toBeNull()
    await cache.resolveDataUrl('https://cdn.example.com/3.mp3', session)

    expect(cache.getCached('https://cdn.example.com/1.mp3')).not.toBeNull()
    expect(cache.getCached('https://cdn.example.com/2.mp3')).toBeNull()
    expect(cache.getCached('https://cdn.example.com/3.mp3')).not.toBeNull()

    // Disposing while a fetch is in flight drops the late result
    let release!: () => void
    const pendingGate = new Promise<void>((resolve) => {
      release = resolve
    })
    const slowSession = createMockSession(async () => {
      await pendingGate
      return new Response(FAKE_MP3_BYTES, { status: 200, headers: { 'content-type': 'audio/mpeg' } })
    })
    const pending = cache.resolveDataUrl('https://cdn.example.com/4.mp3', slowSession)
    cache.dispose()
    release()
    expect(await pending).toBeNull()
    expect(cache.getCached('https://cdn.example.com/1.mp3')).toBeNull()
    expect(cache.getCached('https://cdn.example.com/4.mp3')).toBeNull()
  })

  it('passes through safe data:audio URLs and clamps volume in buildPlayAudioScript', () => {
    const validData = `data:audio/mpeg;base64,${FAKE_MP3_BYTES.toString('base64')}`
    expect(isSafeDataAudioUrl(validData)).toBe(true)
    expect(isSafeDataAudioUrl('data:text/html;base64,PGh0bWw+')).toBe(false)
    expect(isSafeDataAudioUrl('https://cdn.example.com/a.mp3')).toBe(false)

    const cache = new ExtensionAudioCache()
    expect(cache.getCached(validData)).toBe(validData)

    expect(buildPlayAudioScript(validData, 2)).toContain('const VOL = 1;')
    expect(buildPlayAudioScript(validData, -0.5)).toContain('const VOL = 0;')
    expect(buildPlayAudioScript(validData, 0.35)).toContain('const VOL = 0.35;')
  })
})
