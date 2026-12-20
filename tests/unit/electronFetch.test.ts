import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ClientRequestConstructorOptions } from 'electron'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createElectronManualRedirectFetch,
  createElectronSessionFetch,
  type ElectronClientRequestLike,
  type ElectronIncomingMessageLike,
} from '../../src/main/electronFetch'
import {
  downloadAssetToFile,
  fetchTrustedWithManualRedirects,
  isTrustedGithubDownloadUrl,
} from '../../src/main/portableUpdater'
import { fetchWithSafeRedirects } from '../../src/main/userscripts/remoteFetch'

class FakeIncomingMessage extends EventEmitter implements ElectronIncomingMessageLike {
  statusCode: number
  statusMessage?: string
  headers: Record<string, string | string[]>
  paused = 0
  resumed = 0

  constructor(options: {
    statusCode: number
    statusMessage?: string
    headers?: Record<string, string | string[]>
  }) {
    super()
    this.statusCode = options.statusCode
    this.statusMessage = options.statusMessage
    this.headers = options.headers ?? {}
  }

  pause(): void {
    this.paused += 1
  }

  resume(): void {
    this.resumed += 1
  }
}

class FakeClientRequest extends EventEmitter implements ElectronClientRequestLike {
  readonly options: ClientRequestConstructorOptions
  readonly sentHeaders: Record<string, string> = {}
  readonly writtenChunks: Buffer[] = []
  ended = false
  aborted = 0
  private readonly onEnd: (req: FakeClientRequest) => void

  constructor(options: ClientRequestConstructorOptions, onEnd: (req: FakeClientRequest) => void) {
    super()
    this.options = options
    this.onEnd = onEnd
  }

  setHeader(name: string, value: string): void {
    this.sentHeaders[name.toLowerCase()] = value
  }

  write(chunk: Buffer | string): void {
    this.writtenChunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk))
  }

  end(): void {
    this.ended = true
    queueMicrotask(() => this.onEnd(this))
  }

  abort(): void {
    this.aborted += 1
  }
}

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('createElectronManualRedirectFetch', () => {
  it('delegates non-manual requests and null-netRequest environments to fallbackFetch', async () => {
    const fallbackFetch = vi.fn(async () => new Response('from-fallback', { status: 200 }))
    const netRequest = vi.fn(() => {
      throw new Error('netRequest should not be called')
    })

    const wrapped = createElectronManualRedirectFetch({ fallbackFetch, netRequest })
    const r1 = await wrapped('https://example.com/a')
    expect(await r1.text()).toBe('from-fallback')
    expect(netRequest).not.toHaveBeenCalled()

    const r2 = await wrapped('https://example.com/b', { redirect: 'follow' })
    expect(await r2.text()).toBe('from-fallback')
    expect(netRequest).not.toHaveBeenCalled()

    const noNetReq = createElectronManualRedirectFetch({ fallbackFetch, netRequest: null })
    const r3 = await noNetReq('https://example.com/c', { redirect: 'manual' })
    expect(await r3.text()).toBe('from-fallback')
    expect(fallbackFetch).toHaveBeenCalledTimes(3)
  })

  it('returns a 3xx Response with Location header on redirect and ignores post-abort events', async () => {
    let createdReq: FakeClientRequest | null = null
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) => {
        createdReq = new FakeClientRequest(options, (req) => {
          req.emit('redirect', 302, 'GET', 'https://release-assets.githubusercontent.com/file.zip', {
            location: ['https://release-assets.githubusercontent.com/file.zip'],
            'x-request-id': 'abc',
          })
          // Electron may emit abort/error after req.abort(); both must be ignored cleanly.
          req.emit('abort')
          req.emit('error', new Error('Redirect was cancelled'))
        })
        return createdReq
      },
    })

    const resp = await wrapped('https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/app.zip', {
      redirect: 'manual',
      headers: { Accept: 'application/octet-stream' },
    })

    expect(resp.status).toBe(302)
    expect(resp.headers.get('location')).toBe('https://release-assets.githubusercontent.com/file.zip')
    expect(resp.headers.get('x-request-id')).toBe('abc')
    expect(resp.url).toBe('https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/app.zip')
    expect(createdReq!.aborted).toBe(1)
    expect(createdReq!.options.credentials).toBe('omit')
    expect(createdReq!.sentHeaders.accept).toBe('application/octet-stream')
  })

  it('falls back to redirectUrl when Location header is absent (e.g. HSTS 307)', async () => {
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          req.emit('redirect', 307, 'GET', 'https://example.com/secure', {})
        }),
    })

    const resp = await wrapped('http://example.com/secure', { redirect: 'manual' })
    expect(resp.status).toBe(307)
    expect(resp.headers.get('location')).toBe('https://example.com/secure')
  })

  it('downloads and verifies a redirected GitHub asset end-to-end via portableUpdater', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'electron-fetch-dl-'))
    tempDirs.push(dir)
    const payload = Buffer.from('portable-zip-binary-content-1234567890')
    const expectedSha256 = crypto.createHash('sha256').update(payload).digest('hex')
    const requestedUrls: string[] = []

    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          const url = String(options.url)
          requestedUrls.push(url)
          if (url.startsWith('https://github.com/')) {
            req.emit(
              'redirect',
              302,
              'GET',
              'https://release-assets.githubusercontent.com/archive.zip?sig=1',
              { location: ['https://release-assets.githubusercontent.com/archive.zip?sig=1'] },
            )
            return
          }
          const incoming = new FakeIncomingMessage({
            statusCode: 200,
            statusMessage: 'OK',
            headers: {
              'content-type': 'application/octet-stream',
              'content-length': String(payload.byteLength),
            },
          })
          req.emit('response', incoming)
          incoming.emit('data', payload.subarray(0, 12))
          incoming.emit('data', payload.subarray(12))
          incoming.emit('end')
        }),
    })

    const destPath = path.join(dir, 'GBF-Accelerator-Browser-1.5.0-win.zip')
    const result = await downloadAssetToFile({
      url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-win.zip',
      destPath,
      expectedSize: payload.byteLength,
      expectedSha256,
      fetchFn: wrapped as unknown as typeof fetch,
      validateFinalUrl: (u) => isTrustedGithubDownloadUrl(u),
    })

    expect(requestedUrls).toEqual([
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-win.zip',
      'https://release-assets.githubusercontent.com/archive.zip?sig=1',
    ])
    expect(result.size).toBe(payload.byteLength)
    expect(result.sha256).toBe(expectedSha256)
    expect(fs.readFileSync(destPath)).toEqual(payload)
  })

  it('rejects untrusted redirect targets before opening the second hop', async () => {
    const requestedUrls: string[] = []
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          requestedUrls.push(String(options.url))
          req.emit('redirect', 302, 'GET', 'https://evil.example/payload.zip', {
            location: ['https://evil.example/payload.zip'],
          })
        }),
    })

    await expect(
      fetchTrustedWithManualRedirects({
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/app.zip',
        fetchFn: wrapped as unknown as typeof fetch,
        accept: 'application/octet-stream',
        validateFinalUrl: (u) => isTrustedGithubDownloadUrl(u),
      }),
    ).rejects.toThrow(/untrusted host/)

    expect(requestedUrls).toHaveLength(1)
  })

  it('works with fetchWithSafeRedirects and preserves final hop URL', async () => {
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          if (options.url === 'https://bilibili.com/') {
            req.emit('redirect', 301, 'GET', 'https://www.bilibili.com/', {
              location: ['https://www.bilibili.com/'],
            })
            return
          }
          const incoming = new FakeIncomingMessage({
            statusCode: 200,
            headers: { 'content-type': 'text/html' },
          })
          req.emit('response', incoming)
          incoming.emit('data', Buffer.from('<html>ok</html>'))
          incoming.emit('end')
        }),
    })

    const resp = await fetchWithSafeRedirects(
      wrapped,
      'https://bilibili.com/',
      {},
      { allowHttp: false, lookup: async () => [{ address: '93.184.216.34', family: 4 }] },
    )
    expect(resp.status).toBe(200)
    expect(resp.url).toBe('https://www.bilibili.com/')
    expect(await resp.text()).toBe('<html>ok</html>')
  })

  it('applies backpressure on large streams and handles 204/HEAD null-body responses', async () => {
    let incoming204: FakeIncomingMessage | null = null
    let incomingRef: FakeIncomingMessage | null = null
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          if (options.url === 'https://example.com/204') {
            incoming204 = new FakeIncomingMessage({ statusCode: 204 })
            req.emit('response', incoming204)
            return
          }
          const incoming = new FakeIncomingMessage({ statusCode: 200 })
          incomingRef = incoming
          const origResume = incoming.resume.bind(incoming)
          let secondChunkSent = false
          incoming.resume = () => {
            origResume()
            if (!secondChunkSent) {
              secondChunkSent = true
              incoming.emit('data', Buffer.alloc(16 * 1024, 0x62))
              incoming.emit('end')
            }
          }
          req.emit('response', incoming)
          // Push > 256 KB so the ReadableStream highWaterMark pauses incoming before end.
          incoming.emit('data', Buffer.alloc(300 * 1024, 0x61))
        }),
    })

    const r204 = await wrapped('https://example.com/204', { redirect: 'manual' })
    expect(r204.status).toBe(204)
    expect(r204.body).toBeNull()
    expect(incoming204!.resumed).toBe(1)

    const rLarge = await wrapped('https://example.com/large', { redirect: 'manual' })
    expect(incomingRef!.paused).toBeGreaterThanOrEqual(1)
    const buf = Buffer.from(await rLarge.arrayBuffer())
    expect(buf.byteLength).toBe(316 * 1024)
    expect(incomingRef!.resumed).toBeGreaterThanOrEqual(1)
  })

  it('supports pre-abort, mid-connect abort, mid-stream abort, and body.cancel()', async () => {
    // 1. Pre-aborted signal
    const preAc = new AbortController()
    preAc.abort()
    const preNetReq = vi.fn()
    const wrappedPre = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: preNetReq,
    })
    await expect(
      wrappedPre('https://example.com/a', { redirect: 'manual', signal: preAc.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(preNetReq).not.toHaveBeenCalled()

    // 2. Mid-connect abort
    const connAc = new AbortController()
    let connReq: FakeClientRequest | null = null
    const wrappedConn = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) => {
        connReq = new FakeClientRequest(options, () => {
          connAc.abort()
        })
        return connReq
      },
    })
    await expect(
      wrappedConn('https://example.com/b', { redirect: 'manual', signal: connAc.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(connReq!.aborted).toBe(1)

    // 3. Mid-stream abort
    const streamAc = new AbortController()
    let streamReq: FakeClientRequest | null = null
    const wrappedStream = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) => {
        streamReq = new FakeClientRequest(options, (req) => {
          const incoming = new FakeIncomingMessage({ statusCode: 200 })
          req.emit('response', incoming)
          incoming.emit('data', Buffer.from('part1'))
          setTimeout(() => streamAc.abort(), 5)
        })
        return streamReq
      },
    })
    const resp = await wrappedStream('https://example.com/c', {
      redirect: 'manual',
      signal: streamAc.signal,
    })
    await expect(resp.text()).rejects.toMatchObject({ name: 'AbortError' })
    expect(streamReq!.aborted).toBe(1)

    // 4. Explicit body.cancel() aborts underlying ClientRequest
    let cancelReq: FakeClientRequest | null = null
    const wrappedCancel = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) => {
        cancelReq = new FakeClientRequest(options, (req) => {
          req.emit('response', new FakeIncomingMessage({ statusCode: 404 }))
        })
        return cancelReq
      },
    })
    const r404 = await wrappedCancel('https://example.com/404', { redirect: 'manual' })
    await r404.body?.cancel()
    expect(cancelReq!.aborted).toBe(1)
  })

  it('propagates mid-stream incoming errors instead of silently truncating', async () => {
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) =>
        new FakeClientRequest(options, (req) => {
          const incoming = new FakeIncomingMessage({ statusCode: 200 })
          req.emit('response', incoming)
          incoming.emit('data', Buffer.from('partial'))
          incoming.emit('aborted')
        }),
    })

    const resp = await wrapped('https://example.com/drop', { redirect: 'manual' })
    await expect(resp.text()).rejects.toThrow(/aborted/i)
  })

  it('attaches session credentials and serializes POST request bodies', async () => {
    const fakeSession = { fetch: vi.fn(async () => new Response('ok')) }
    let capturedReq: FakeClientRequest | null = null
    const sessionFetch = createElectronSessionFetch(fakeSession, {
      netRequest: (options) => {
        capturedReq = new FakeClientRequest(options, (req) => {
          const incoming = new FakeIncomingMessage({ statusCode: 200 })
          req.emit('response', incoming)
          incoming.emit('data', Buffer.from('posted'))
          incoming.emit('end')
        })
        return capturedReq
      },
    })

    expect(sessionFetch).not.toBeNull()
    const body = new URLSearchParams({ a: '1', b: 'two' })
    const resp = await sessionFetch!('https://example.com/submit', {
      method: 'POST',
      redirect: 'manual',
      body,
    })

    expect(await resp.text()).toBe('posted')
    expect(capturedReq!.options.session).toBe(fakeSession)
    expect(capturedReq!.options.credentials).toBe('include')
    expect(capturedReq!.options.method).toBe('POST')
    expect(capturedReq!.sentHeaders['content-type']).toBe(
      'application/x-www-form-urlencoded;charset=UTF-8',
    )
    expect(Buffer.concat(capturedReq!.writtenChunks).toString('utf8')).toBe('a=1&b=two')
  })

  it('supplies origin when Request defaults credentials to same-origin and forwards Request to fallback', async () => {
    let capturedReq: FakeClientRequest | null = null
    const fallbackFetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('fb', { status: 200 }))
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch,
      netRequest: (options) => {
        capturedReq = new FakeClientRequest(options, (req) => {
          const incoming = new FakeIncomingMessage({ statusCode: 200 })
          req.emit('response', incoming)
          incoming.emit('data', Buffer.from('same-origin-ok'))
          incoming.emit('end')
        })
        return capturedReq
      },
    })

    const manualReq = new Request('https://example.com/path?q=1', { redirect: 'manual' })
    const r1 = await wrapped(manualReq)
    expect(await r1.text()).toBe('same-origin-ok')
    expect(capturedReq!.options.credentials).toBe('same-origin')
    expect(capturedReq!.options.origin).toBe('https://example.com')

    const followReq = new Request('https://example.com/post', {
      method: 'POST',
      body: 'hello',
      headers: { 'x-test': '1' },
    })
    const r2 = await wrapped(followReq)
    expect(await r2.text()).toBe('fb')
    expect(fallbackFetch).toHaveBeenCalledTimes(1)
    expect(fallbackFetch.mock.calls[0][0]).toBe('https://example.com/post')
    expect(fallbackFetch.mock.calls[0][1]?.method).toBe('POST')
  })

  it('aborts ClientRequest cleanly if setHeader throws', async () => {
    let createdReq: FakeClientRequest | null = null
    const wrapped = createElectronManualRedirectFetch({
      fallbackFetch: vi.fn(),
      netRequest: (options) => {
        createdReq = new FakeClientRequest(options, () => {})
        createdReq.setHeader = () => {
          throw new Error('Forbidden header')
        }
        return createdReq
      },
    })

    await expect(
      wrapped('https://example.com/bad-hdr', {
        redirect: 'manual',
        headers: { 'x-bad': '1' },
      }),
    ).rejects.toThrow('Forbidden header')
    expect(createdReq!.aborted).toBe(1)
  })
})
