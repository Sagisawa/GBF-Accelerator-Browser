import type { ClientRequestConstructorOptions, Session } from 'electron'

export type ElectronFetchFn = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>

export type ElectronFallbackFetchFn = (url: string, init?: RequestInit) => Promise<Response>

export interface ElectronIncomingMessageLike {
  statusCode: number
  statusMessage?: string
  headers: Record<string, string | string[]>
  pause?(): void
  resume?(): void
  on(event: 'data', listener: (chunk: Buffer | Uint8Array) => void): unknown
  on(event: 'end', listener: () => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'aborted', listener: () => void): unknown
}

export interface ElectronClientRequestLike {
  setHeader(name: string, value: string): void
  write(chunk: Buffer | string): void
  end(): void
  abort(): void
  on(
    event: 'redirect',
    listener: (
      statusCode: number,
      method: string,
      redirectUrl: string,
      responseHeaders: Record<string, string | string[]>,
    ) => void,
  ): unknown
  on(event: 'response', listener: (response: ElectronIncomingMessageLike) => void): unknown
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'abort', listener: () => void): unknown
}

export type ElectronNetRequestFactory = (
  options: ClientRequestConstructorOptions,
) => ElectronClientRequestLike

export interface ElectronSessionFetchLike {
  fetch?: ElectronFallbackFetchFn
}

export interface CreateElectronManualRedirectFetchOptions {
  session?: Session | ElectronSessionFetchLike | null
  fallbackFetch?: ElectronFallbackFetchFn | null
  netRequest?: ElectronNetRequestFactory | null
}

interface NormalizedFetchRequest {
  url: string
  method: string
  headers: Headers
  body: BodyInit | null | undefined
  signal: AbortSignal | null | undefined
  credentials: RequestCredentials | undefined
  cache: RequestCache | undefined
  redirect: RequestRedirect | undefined
  fromRequestObject: boolean
}

const STREAM_HIGH_WATER_MARK_BYTES = 256 * 1024
const NULL_BODY_STATUSES = new Set([101, 204, 205, 304])
const ALLOWED_CACHE_MODES = new Set<NonNullable<ClientRequestConstructorOptions['cache']>>([
  'default',
  'no-store',
  'reload',
  'no-cache',
  'force-cache',
  'only-if-cached',
])
const ALLOWED_CREDENTIALS = new Set<NonNullable<ClientRequestConstructorOptions['credentials']>>([
  'include',
  'omit',
  'same-origin',
])

function getRuntimeElectronNet(): {
  fetch?: ElectronFallbackFetchFn
  request?: ElectronNetRequestFactory
} | null {
  if (!process.versions?.electron) return null
  try {
    // Lazy-load so pure Node unit tests never trigger Electron runtime bindings.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      net?: {
        fetch?: ElectronFallbackFetchFn
        request?: ElectronNetRequestFactory
      }
    }
    return electron?.net ?? null
  } catch {
    return null
  }
}

function createAbortError(reason?: unknown): Error {
  if (reason instanceof Error) {
    return reason
  }
  return new DOMException('The operation was aborted', 'AbortError')
}

function toWebHeaders(raw: Record<string, string | string[]> | undefined): Headers {
  const headers = new Headers()
  if (!raw) return headers
  for (const [name, value] of Object.entries(raw)) {
    if (!name) continue
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string') {
          try {
            headers.append(name, entry)
          } catch {
            // Skip malformed wire headers
          }
        }
      }
    } else if (typeof value === 'string') {
      try {
        headers.set(name, value)
      } catch {
        // Skip malformed wire headers
      }
    }
  }
  return headers
}

function attachResponseUrl(response: Response, url: string): Response {
  try {
    Object.defineProperty(response, 'url', {
      value: url,
      enumerable: true,
      configurable: true,
    })
  } catch {
    // Non-configurable url property on custom Response implementations
  }
  return response
}

function sanitizeStatusText(raw: string | undefined): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/[^\t\x20-\x7e\x80-\xff]/g, '')
}

function resolveOriginSafe(rawUrl: string): string | undefined {
  try {
    const parsed = new URL(rawUrl)
    return parsed.origin && parsed.origin !== 'null' ? parsed.origin : undefined
  } catch {
    return undefined
  }
}

async function normalizeFetchRequest(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<NormalizedFetchRequest> {
  const isRequestObj = typeof Request !== 'undefined' && input instanceof Request
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url
  const method = (init?.method ?? (isRequestObj ? input.method : 'GET')).toUpperCase()
  const headers = new Headers(
    init?.headers !== undefined ? init.headers : isRequestObj ? input.headers : undefined,
  )
  const body =
    init?.body !== undefined
      ? init.body
      : isRequestObj && method !== 'GET' && method !== 'HEAD'
        ? await input.clone().arrayBuffer()
        : undefined
  const signal = init?.signal ?? (isRequestObj ? input.signal : undefined)
  const credentials = init?.credentials ?? (isRequestObj ? input.credentials : undefined)
  const cache = init?.cache ?? (isRequestObj ? input.cache : undefined)
  const redirect = init?.redirect ?? (isRequestObj ? input.redirect : undefined)

  return {
    url,
    method,
    headers,
    body,
    signal,
    credentials,
    cache,
    redirect,
    fromRequestObject: isRequestObj,
  }
}

async function serializeRequestBody(
  body: BodyInit | null | undefined,
  headers: Headers,
): Promise<Buffer | null> {
  if (body == null) return null
  if (typeof body === 'string') {
    return Buffer.from(body, 'utf8')
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body)
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  }
  if (body instanceof URLSearchParams) {
    if (!headers.has('content-type')) {
      headers.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8')
    }
    return Buffer.from(body.toString(), 'utf8')
  }
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    if (body.type && !headers.has('content-type')) {
      headers.set('content-type', body.type)
    }
    return Buffer.from(await body.arrayBuffer())
  }
  const tmp = new Response(body)
  const inferredContentType = tmp.headers.get('content-type')
  if (inferredContentType && !headers.has('content-type')) {
    headers.set('content-type', inferredContentType)
  }
  return Buffer.from(await tmp.arrayBuffer())
}

interface IncomingBodyStreamBridge {
  stream: ReadableStream<Uint8Array>
  finish: (err?: unknown) => void
}

function createIncomingMessageBodyStream(params: {
  incoming: ElectronIncomingMessageLike
  signal: AbortSignal | null | undefined
  onClose: () => void
  onCancel: () => void
}): IncomingBodyStreamBridge {
  const { incoming, signal, onClose, onCancel } = params
  let closed = false
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null

  const finish = (err?: unknown): void => {
    if (closed) return
    closed = true
    onClose()
    const ctrl = controllerRef
    controllerRef = null
    if (!ctrl) return
    if (err !== undefined) {
      try {
        ctrl.error(err)
      } catch {
        // Stream already closed or errored
      }
    } else {
      try {
        ctrl.close()
      } catch {
        // Stream already closed or errored
      }
    }
  }

  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controllerRef = controller
        incoming.on('data', (chunk) => {
          if (closed) return
          const bytes =
            chunk instanceof Uint8Array
              ? chunk
              : new Uint8Array(Buffer.from(chunk as unknown as ArrayBufferLike))
          if (bytes.byteLength === 0) return
          try {
            controller.enqueue(bytes)
          } catch {
            finish()
            onCancel()
            return
          }
          if (controller.desiredSize !== null && controller.desiredSize <= 0) {
            incoming.pause?.()
          }
        })
        incoming.on('end', () => finish())
        incoming.on('error', (err) => finish(err))
        incoming.on('aborted', () => {
          finish(
            signal?.aborted
              ? createAbortError(signal.reason)
              : new Error('Response stream aborted'),
          )
        })
      },
      pull() {
        if (!closed) {
          incoming.resume?.()
        }
      },
      cancel() {
        if (closed) return
        closed = true
        controllerRef = null
        onClose()
        onCancel()
      },
    },
    {
      highWaterMark: STREAM_HIGH_WATER_MARK_BYTES,
      size: (chunk) => chunk.byteLength,
    },
  )

  return { stream, finish }
}

async function executeManualRedirectViaNetRequest(params: {
  netRequest: ElectronNetRequestFactory
  request: NormalizedFetchRequest
  session: Session | ElectronSessionFetchLike | null | undefined
}): Promise<Response> {
  const { netRequest, request, session } = params
  const { url, method, headers, body, signal, credentials, cache } = request

  if (signal?.aborted) {
    throw createAbortError(signal.reason)
  }

  const bodyBuffer =
    method === 'GET' || method === 'HEAD'
      ? null
      : await serializeRequestBody(body, headers)

  if (signal?.aborted) {
    throw createAbortError(signal.reason)
  }

  const effectiveCredentials =
    credentials && ALLOWED_CREDENTIALS.has(credentials)
      ? credentials
      : session
        ? 'include'
        : 'omit'

  // Electron's ClientRequest rejects `credentials: 'same-origin'` unless `origin` is supplied.
  const sameOrigin = effectiveCredentials === 'same-origin' ? resolveOriginSafe(url) : undefined

  const reqOptions: ClientRequestConstructorOptions = {
    url,
    method,
    redirect: 'manual',
    credentials: effectiveCredentials,
    ...(sameOrigin ? { origin: sameOrigin } : {}),
    ...(session ? { session: session as Session } : {}),
    ...(cache && ALLOWED_CACHE_MODES.has(cache) ? { cache } : {}),
  }

  return new Promise<Response>((resolve, reject) => {
    let phase: 'pending' | 'streaming' | 'closed' = 'pending'
    let streamBridge: IncomingBodyStreamBridge | null = null
    let req: ElectronClientRequestLike | null = null

    const cleanupSignal = (): void => {
      signal?.removeEventListener('abort', onAbort)
    }

    const abortRequestQuietly = (): void => {
      try {
        req?.abort()
      } catch {
        // Ignore late abort errors
      }
    }

    const onAbort = (): void => {
      const abortErr = createAbortError(signal?.reason)
      if (phase === 'pending') {
        phase = 'closed'
        cleanupSignal()
        abortRequestQuietly()
        reject(abortErr)
        return
      }
      if (phase === 'streaming') {
        streamBridge?.finish(abortErr)
        abortRequestQuietly()
      }
    }

    try {
      req = netRequest(reqOptions)
      headers.forEach((value, name) => {
        req!.setHeader(name, value)
      })
    } catch (err) {
      phase = 'closed'
      abortRequestQuietly()
      reject(err)
      return
    }

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true })
    }

    req.on('redirect', (statusCode, _redirectMethod, redirectUrl, responseHeaders) => {
      if (phase !== 'pending') return
      phase = 'closed'
      cleanupSignal()
      const respHeaders = toWebHeaders(responseHeaders)
      if (!respHeaders.has('location') && typeof redirectUrl === 'string' && redirectUrl) {
        respHeaders.set('location', redirectUrl)
      }
      abortRequestQuietly()
      const status = statusCode >= 300 && statusCode < 400 ? statusCode : 302
      const response = new Response(null, { status, headers: respHeaders })
      resolve(attachResponseUrl(response, url))
    })

    req.on('response', (incoming) => {
      if (phase !== 'pending') return
      const status = incoming.statusCode
      if (!Number.isInteger(status) || status < 200 || status > 599) {
        phase = 'closed'
        cleanupSignal()
        abortRequestQuietly()
        reject(new Error(`Invalid HTTP status code: ${String(status)}`))
        return
      }
      const respHeaders = toWebHeaders(incoming.headers)
      const statusText = sanitizeStatusText(incoming.statusMessage)

      if (NULL_BODY_STATUSES.has(status) || method === 'HEAD') {
        phase = 'closed'
        cleanupSignal()
        // Drain any unexpected payload so the underlying keep-alive / HTTP2 connection can be reused.
        incoming.resume?.()
        const response = new Response(null, { status, statusText, headers: respHeaders })
        resolve(attachResponseUrl(response, url))
        return
      }

      phase = 'streaming'
      streamBridge = createIncomingMessageBodyStream({
        incoming,
        signal,
        onClose: () => {
          phase = 'closed'
          streamBridge = null
          cleanupSignal()
        },
        onCancel: abortRequestQuietly,
      })

      const response = new Response(streamBridge.stream, {
        status,
        statusText,
        headers: respHeaders,
      })
      resolve(attachResponseUrl(response, url))
    })

    req.on('error', (err) => {
      if (phase === 'pending') {
        phase = 'closed'
        cleanupSignal()
        reject(err)
      } else if (phase === 'streaming') {
        streamBridge?.finish(err)
      }
    })

    req.on('abort', () => {
      const abortErr = signal?.aborted
        ? createAbortError(signal.reason)
        : new Error('Request aborted')
      if (phase === 'pending') {
        phase = 'closed'
        cleanupSignal()
        reject(abortErr)
      } else if (phase === 'streaming') {
        streamBridge?.finish(abortErr)
      }
    })

    try {
      if (bodyBuffer && bodyBuffer.byteLength > 0) {
        req.write(bodyBuffer)
      }
      req.end()
    } catch (err) {
      if (phase === 'pending') {
        phase = 'closed'
        cleanupSignal()
        abortRequestQuietly()
        reject(err)
      }
    }
  })
}

/**
 * Returns a `fetch`-compatible transport for Electron main-process code that properly implements
 * `redirect: 'manual'`.
 *
 * Electron's `net.fetch` and `session.fetch` cancel 3xx hops with `Error: Redirect was cancelled`
 * instead of returning a 3xx `Response` with a `Location` header, breaking callers that validate
 * every redirect hop (`fetchTrustedWithManualRedirects`, `fetchWithSafeRedirects`). Routing
 * `redirect: 'manual'` through `net.request` captures the `redirect` event cleanly while keeping
 * Chromium's proxy rules, session cookies, and `webRequest` hooks intact.
 */
export function createElectronManualRedirectFetch(
  options: CreateElectronManualRedirectFetchOptions = {},
): ElectronFetchFn {
  const runtimeNet = options.netRequest !== undefined ? null : getRuntimeElectronNet()
  const netRequest =
    options.netRequest !== undefined
      ? options.netRequest
      : typeof runtimeNet?.request === 'function'
        ? runtimeNet.request.bind(runtimeNet)
        : null
  const session = options.session ?? null

  const fallbackFetch: ElectronFallbackFetchFn =
    options.fallbackFetch ??
    (session && typeof session.fetch === 'function'
      ? (url, init) => session.fetch!(url, init)
      : runtimeNet && typeof runtimeNet.fetch === 'function'
        ? (url, init) => runtimeNet.fetch!(url, init)
        : (url, init) => fetch(url, init))

  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const normalized = await normalizeFetchRequest(input, init)
    if (normalized.redirect !== 'manual' || !netRequest) {
      if (!normalized.fromRequestObject) {
        return fallbackFetch(normalized.url, init)
      }
      return fallbackFetch(normalized.url, {
        method: normalized.method,
        headers: normalized.headers,
        body: normalized.body,
        signal: normalized.signal,
        credentials: normalized.credentials,
        cache: normalized.cache,
        redirect: normalized.redirect,
      })
    }

    return executeManualRedirectViaNetRequest({
      netRequest,
      request: normalized,
      session,
    })
  }
}

export function createElectronSessionFetch(
  session: Session | ElectronSessionFetchLike | null | undefined,
  options?: Omit<CreateElectronManualRedirectFetchOptions, 'session'>,
): ((url: string, init?: RequestInit) => Promise<Response>) | null {
  if (!session || typeof session.fetch !== 'function') {
    return null
  }
  const wrapped = createElectronManualRedirectFetch({
    ...options,
    session,
    fallbackFetch: (url, init) => session.fetch!(url, init),
  })
  return (url, init) => wrapped(url, init)
}
