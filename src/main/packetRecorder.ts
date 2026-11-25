import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  CapturedPacketEvent,
  RawHttpCaptureEvent,
  RawWsCaptureEvent,
  RecorderStatus,
} from '@shared/types'

const SENSITIVE_KEYS = new Set([
  'uid',
  'user_id',
  'userid',
  'viewer_id',
  'viewerid',
  'owner_id',
  'access_token',
  'token',
  'cookie',
  'set-cookie',
  'authorization',
  'csrf',
  'csrf_token',
  'session_id',
  'mobage_id',
  'mobage_token',
  'auth',
])

const SENSITIVE_QUERY_PARAMS = new Set([
  'uid',
  'user_id',
  'userid',
  'viewer_id',
  'viewerid',
  'access_token',
  'token',
  'session_id',
  'mobage_id',
  'auth',
])

export function sanitizeUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    for (const key of Array.from(u.searchParams.keys())) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        u.searchParams.set(key, 'REDACTED')
      }
    }
    return u.toString()
  } catch {
    return rawUrl
  }
}

function sanitizeQueryEncodedString(input: string): string {
  if (!input.includes('=')) return input
  try {
    const params = new URLSearchParams(input)
    let modified = false
    for (const key of Array.from(params.keys())) {
      if (SENSITIVE_KEYS.has(key.toLowerCase())) {
        params.set(key, 'REDACTED')
        modified = true
      }
    }
    return modified ? params.toString() : input
  } catch {
    return input
  }
}

export function sanitizePayload<T>(value: T): T {
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return sanitizeQueryEncodedString(value) as T
  }
  if (typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePayload(item)) as T
  }
  const obj = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]'
    } else {
      out[k] = sanitizePayload(v)
    }
  }
  return out as T
}

function buildFileSlug(evt: CapturedPacketEvent): string {
  if (evt.kind === 'ws') {
    return `ws_${evt.eventName.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  }
  try {
    const u = new URL(evt.url)
    const parts = u.pathname
      .split('/')
      .filter(Boolean)
      .slice(0, 4)
      .join('_')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
    return `http_${parts || 'root'}`
  } catch {
    return 'http_unknown'
  }
}

export class PacketRecorder {
  private readonly captureRootDir: string
  private recording = false
  private sessionDir: string | null = null
  private seq = 0
  private httpCount = 0
  private wsCount = 0
  private recentEvents: CapturedPacketEvent[] = []
  private snifferAttached = false
  private snifferError: string | null = null
  private readonly maxRecent = 120

  constructor(captureRootDir: string) {
    this.captureRootDir = captureRootDir
  }

  getCaptureRootDir(): string {
    return this.captureRootDir
  }

  setSnifferState(attached: boolean, error: string | null): void {
    this.snifferAttached = attached
    this.snifferError = error
  }

  start(): RecorderStatus {
    if (!this.recording) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      this.sessionDir = path.join(this.captureRootDir, `session-${stamp}`)
      fs.mkdirSync(this.sessionDir, { recursive: true })
      this.seq = 0
      this.httpCount = 0
      this.wsCount = 0
      this.recording = true
    }
    return this.getStatus()
  }

  stop(): RecorderStatus {
    this.recording = false
    return this.getStatus()
  }

  clear(): RecorderStatus {
    this.recentEvents = []
    this.httpCount = 0
    this.wsCount = 0
    return this.getStatus()
  }

  getStatus(): RecorderStatus {
    return {
      recording: this.recording,
      sessionDir: this.sessionDir,
      httpCount: this.httpCount,
      wsCount: this.wsCount,
      recentEvents: [...this.recentEvents],
      snifferAttached: this.snifferAttached,
      snifferError: this.snifferError,
    }
  }

  ingestHttp(raw: Omit<RawHttpCaptureEvent, 'id'>): CapturedPacketEvent {
    const sanitized: RawHttpCaptureEvent = {
      ...raw,
      id: crypto.randomUUID(),
      url: sanitizeUrl(raw.url),
      requestData: sanitizePayload(raw.requestData),
      responseData: sanitizePayload(raw.responseData),
    }
    return this.recordEvent(sanitized)
  }

  ingestWs(raw: Omit<RawWsCaptureEvent, 'id'>): CapturedPacketEvent {
    const sanitized: RawWsCaptureEvent = {
      ...raw,
      id: crypto.randomUUID(),
      url: sanitizeUrl(raw.url),
      payload: sanitizePayload(raw.payload),
    }
    return this.recordEvent(sanitized)
  }

  private recordEvent(evt: CapturedPacketEvent): CapturedPacketEvent {
    this.recentEvents.unshift(evt)
    if (this.recentEvents.length > this.maxRecent) {
      this.recentEvents.length = this.maxRecent
    }
    if (this.recording && this.sessionDir) {
      this.seq += 1
      if (evt.kind === 'http') this.httpCount += 1
      else this.wsCount += 1

      const prefix = String(this.seq).padStart(5, '0')
      const fileName = `${prefix}_${buildFileSlug(evt)}.json`
      const fullPath = path.join(this.sessionDir, fileName)
      try {
        fs.writeFileSync(fullPath, JSON.stringify(evt, null, 2), 'utf8')
      } catch {
        // Non-fatal capture write failure
      }
    }
    return evt
  }
}
