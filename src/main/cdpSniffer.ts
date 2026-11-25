import type { WebContents } from 'electron'
import type { RawHttpCaptureEvent, RawWsCaptureEvent } from '@shared/types'
import { isGBFGameApiHost } from './gbfDomains'

export interface PendingHttpEntry {
  requestId: string
  url: string
  method: string
  postData: string | null
  status: number
  mimeType: string
  timestamp: number
}

const STATIC_EXT_RE =
  /\.(?:png|jpe?g|webp|gif|svg|ico|woff2?|ttf|otf|eot|mp3|ogg|m4a|wav|mp4|webm|css|js|mjs|map)(?:$|\?)/i

function isAcceptedMimeType(mimeType: string): boolean {
  const m = mimeType.toLowerCase().trim()
  if (!m) return true
  return (
    m.includes('application/json') ||
    m.includes('+json') ||
    m.includes('text/html') ||
    m.includes('text/plain')
  )
}

export class CdpNetworkTracker {
  private readonly pending = new Map<string, PendingHttpEntry>()
  private readonly ttlMs: number
  private readonly maxEntries: number

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? 30_000
    this.maxEntries = options?.maxEntries ?? 512
  }

  get pendingCount(): number {
    return this.pending.size
  }

  isCandidateRequest(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false
      }
      if (!isGBFGameApiHost(parsed.hostname)) {
        return false
      }
      if (STATIC_EXT_RE.test(parsed.pathname + parsed.search)) {
        return false
      }
      return true
    } catch {
      return false
    }
  }

  pruneExpired(nowMs: number = Date.now()): void {
    for (const [id, entry] of this.pending.entries()) {
      if (nowMs - entry.timestamp > this.ttlMs) {
        this.pending.delete(id)
      }
    }
  }

  onRequestWillBeSent(
    params: {
      requestId: string
      request: { url: string; method?: string; postData?: string }
    },
    nowMs: number = Date.now(),
  ): boolean {
    this.pruneExpired(nowMs)
    if (!this.isCandidateRequest(params.request.url)) {
      return false
    }
    while (this.pending.size >= this.maxEntries) {
      const oldestKey = this.pending.keys().next().value
      if (!oldestKey) break
      this.pending.delete(oldestKey)
    }
    this.pending.set(params.requestId, {
      requestId: params.requestId,
      url: params.request.url,
      method: (params.request.method ?? 'GET').toUpperCase(),
      postData: params.request.postData ?? null,
      status: 0,
      mimeType: '',
      timestamp: nowMs,
    })
    return true
  }

  onResponseReceived(params: {
    requestId: string
    response: { url?: string; status?: number; mimeType?: string }
  }): boolean {
    const entry = this.pending.get(params.requestId)
    if (!entry) return false
    const mimeType = params.response.mimeType ?? ''
    if (!isAcceptedMimeType(mimeType)) {
      this.pending.delete(params.requestId)
      return false
    }
    entry.status = params.response.status ?? 200
    entry.mimeType = mimeType
    return true
  }

  onLoadingFinished(requestId: string): PendingHttpEntry | null {
    const entry = this.pending.get(requestId) ?? null
    if (entry) {
      this.pending.delete(requestId)
    }
    return entry
  }

  onLoadingFailed(requestId: string): void {
    this.pending.delete(requestId)
  }

  clear(): void {
    this.pending.clear()
  }

  parseWsFrame(
    url: string,
    payloadData: string,
    nowMs: number = Date.now(),
  ): Omit<RawWsCaptureEvent, 'id'> | null {
    if (!payloadData || !payloadData.startsWith('42')) {
      return null
    }
    let jsonPart = payloadData.slice(2)
    if (!jsonPart.startsWith('[')) {
      const bracketIdx = jsonPart.indexOf('[')
      if (bracketIdx === -1) return null
      jsonPart = jsonPart.slice(bracketIdx)
    }
    try {
      const parsed = JSON.parse(jsonPart) as unknown
      if (!Array.isArray(parsed) || parsed.length === 0 || typeof parsed[0] !== 'string') {
        return null
      }
      return {
        kind: 'ws',
        timestamp: nowMs,
        url,
        eventName: parsed[0],
        payload: parsed.length > 1 ? parsed[1] : null,
      }
    } catch {
      return null
    }
  }
}

function parseBodyText(raw: string, mimeType: string): unknown {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (mimeType.toLowerCase().includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return raw
    }
  }
  return raw
}

function parsePostData(postData: string | null): unknown {
  if (!postData) return null
  const trimmed = postData.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return postData
    }
  }
  return postData
}

export class CdpSniffer {
  private readonly webContents: WebContents
  private readonly tracker = new CdpNetworkTracker()
  private readonly wsUrls = new Map<string, string>()
  private readonly onHttp: (event: Omit<RawHttpCaptureEvent, 'id'>) => void
  private readonly onWs: (event: Omit<RawWsCaptureEvent, 'id'>) => void
  private readonly onStateChange: (attached: boolean, error: string | null) => void

  private attached = false
  private lastError: string | null = null
  private disposed = false
  private reattachTimer: NodeJS.Timeout | null = null
  private listenersWired = false

  constructor(options: {
    webContents: WebContents
    onHttp: (event: Omit<RawHttpCaptureEvent, 'id'>) => void
    onWs: (event: Omit<RawWsCaptureEvent, 'id'>) => void
    onStateChange?: (attached: boolean, error: string | null) => void
  }) {
    this.webContents = options.webContents
    this.onHttp = options.onHttp
    this.onWs = options.onWs
    this.onStateChange = options.onStateChange ?? (() => {})
  }

  isAttached(): boolean {
    return this.attached
  }

  getLastError(): string | null {
    return this.lastError
  }

  async attach(): Promise<void> {
    if (this.disposed || this.webContents.isDestroyed()) return
    const dbg = this.webContents.debugger

    if (!this.listenersWired) {
      this.listenersWired = true
      dbg.on('message', (_event, method, params) => {
        void this.handleCdpMessage(method, params)
      })
      dbg.on('detach', (_event, reason) => {
        this.attached = false
        this.tracker.clear()
        this.wsUrls.clear()
        this.lastError = `debugger detached: ${reason}`
        this.onStateChange(false, this.lastError)
        if (!this.disposed && !this.webContents.isDestroyed() && reason !== 'target_closed') {
          this.scheduleReattach()
        }
      })
    }

    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3')
      }
      await dbg.sendCommand('Network.enable', {
        maxTotalBufferSize: 16 * 1024 * 1024,
        maxResourceBufferSize: 4 * 1024 * 1024,
        maxPostDataSize: 65536,
      })
      this.attached = true
      this.lastError = null
      this.onStateChange(true, null)
    } catch (err) {
      this.attached = false
      this.lastError = err instanceof Error ? err.message : String(err)
      this.onStateChange(false, this.lastError)
    }
  }

  private scheduleReattach(): void {
    if (this.reattachTimer) {
      clearTimeout(this.reattachTimer)
    }
    this.reattachTimer = setTimeout(() => {
      this.reattachTimer = null
      if (!this.disposed && !this.webContents.isDestroyed() && !this.attached) {
        void this.attach()
      }
    }, 1200)
  }

  private async handleCdpMessage(method: string, params: Record<string, unknown>): Promise<void> {
    switch (method) {
      case 'Network.requestWillBeSent': {
        const requestId = params.requestId as string | undefined
        const request = params.request as { url?: string; method?: string; postData?: string } | undefined
        if (requestId && request?.url) {
          this.tracker.onRequestWillBeSent({
            requestId,
            request: {
              url: request.url,
              method: request.method,
              postData: request.postData,
            },
          })
        }
        break
      }
      case 'Network.responseReceived': {
        const requestId = params.requestId as string | undefined
        const response = params.response as { url?: string; status?: number; mimeType?: string } | undefined
        if (requestId && response) {
          this.tracker.onResponseReceived({ requestId, response })
        }
        break
      }
      case 'Network.loadingFinished': {
        const requestId = params.requestId as string | undefined
        if (!requestId) return
        const entry = this.tracker.onLoadingFinished(requestId)
        if (!entry || this.webContents.isDestroyed() || !this.webContents.debugger.isAttached()) {
          return
        }
        try {
          const res = (await this.webContents.debugger.sendCommand('Network.getResponseBody', {
            requestId,
          })) as { body?: string; base64Encoded?: boolean }
          const rawBody = res.base64Encoded && res.body
            ? Buffer.from(res.body, 'base64').toString('utf8')
            : (res.body ?? '')
          this.onHttp({
            kind: 'http',
            timestamp: entry.timestamp,
            method: entry.method,
            url: entry.url,
            status: entry.status,
            mimeType: entry.mimeType,
            requestData: parsePostData(entry.postData),
            responseData: parseBodyText(rawBody, entry.mimeType),
          })
        } catch {
          // Response body may be evicted if tab navigated mid-flight
        }
        break
      }
      case 'Network.loadingFailed': {
        const requestId = params.requestId as string | undefined
        if (requestId) {
          this.tracker.onLoadingFailed(requestId)
        }
        break
      }
      case 'Network.webSocketCreated': {
        const requestId = params.requestId as string | undefined
        const url = params.url as string | undefined
        if (requestId && url) {
          this.wsUrls.set(requestId, url)
        }
        break
      }
      case 'Network.webSocketClosed': {
        const requestId = params.requestId as string | undefined
        if (requestId) {
          this.wsUrls.delete(requestId)
        }
        break
      }
      case 'Network.webSocketFrameReceived': {
        const requestId = params.requestId as string | undefined
        const response = params.response as { payloadData?: string } | undefined
        if (!response?.payloadData) return
        const wsUrl = (requestId ? this.wsUrls.get(requestId) : undefined) ?? 'wss://ws.game.granbluefantasy.jp'
        const evt = this.tracker.parseWsFrame(wsUrl, response.payloadData)
        if (evt) {
          this.onWs(evt)
        }
        break
      }
    }
  }

  dispose(): void {
    this.disposed = true
    if (this.reattachTimer) {
      clearTimeout(this.reattachTimer)
      this.reattachTimer = null
    }
    this.tracker.clear()
    this.wsUrls.clear()
    try {
      if (!this.webContents.isDestroyed() && this.webContents.debugger.isAttached()) {
        this.webContents.debugger.detach()
      }
    } catch {
      // Ignore detach errors on teardown
    }
  }
}
