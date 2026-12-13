import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { nativeImage, net, session } from 'electron'
import { isExternalBrowsingUrl, resolveQuickSiteFaviconKey } from '@shared/addressBar'
import type { QuickSiteFaviconMap, QuickSiteItem } from '@shared/types'
import { createMenuIconFromDataUrl, resolveAppNotificationIconPath } from './appIcon'
import {
  AtomicJsonWriter,
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeFileAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { normalizeFaviconToPngBuffer, toFaviconDataUrl } from './quickSiteFaviconDecoder'
import { MAX_FAVICON_SOURCE_BYTES } from './quickSiteFaviconIco'
import {
  classifyFaviconUrl,
  extractFaviconLinkCandidates,
  isDecodableDataUrl,
} from './quickSiteFaviconLinks'
import {
  fetchWithSafeRedirects,
  isBlockedRemoteHostname,
  readResponseBytesLimited,
} from './userscripts/remoteFetch'

/** Directory (under `userData`) holding the normalized PNGs plus `index.json`. */
export const QUICK_SITE_FAVICON_DIR_NAME = 'quick-site-favicons'

/** Dedicated non-persistent partition: never touches the Go accelerator proxy or game cookies. */
export const QUICK_SITE_FAVICON_FETCH_PARTITION = 'gbf-favicon-fetch'

const INDEX_FILE_NAME = 'index.json'
const INDEX_VERSION = 1
const MAX_CACHED_FAVICONS = 64
const MAX_OBSERVED_ORIGINS = 32
const MAX_OBSERVED_URLS_PER_ORIGIN = 8
/** Inline icons are kept as raw strings in the pool, so they need their own tighter cap. */
const MAX_OBSERVED_INLINE_URL_CHARS = 64 * 1024
const MAX_OBSERVED_INLINE_PER_ORIGIN = 2
const MAX_CANDIDATES_PER_SITE = 3
const SUCCESS_TTL_MS = 30 * 24 * 60 * 60 * 1000
const FAILURE_COOLDOWN_MS = 6 * 60 * 60 * 1000
/**
 * Bot-challenge interstitials are transient: the very next real visit usually clears them.
 * A six hour cooldown would keep the icon missing long after the site became reachable, so
 * shield-page failures expire in minutes instead.
 */
const CHALLENGE_COOLDOWN_MS = 2 * 60 * 1000
/**
 * Cap on how many times subsequent `page-favicon-updated` events may lift a live cooldown for an
 * uncached origin (e.g. a Cloudflare interstitial redirecting to the real page after clearance,
 * or navigating from an icon-less page to one advertising a real icon). Bounded so a reload loop
 * or a page churning icon URLs cannot bypass cooldowns indefinitely.
 */
const MAX_OBSERVED_COOLDOWN_RESETS = 2
const FETCH_TIMEOUT_MS = 6000
const HTML_MAX_BYTES = 128 * 1024
const MAX_CONCURRENT_FETCHES = 2
const CHANGE_DEBOUNCE_MS = 250

type FaviconFetchFn = (url: string, init?: RequestInit) => Promise<Response>

interface IndexEntry {
  origin: string
  /** Normalized PNG file name; empty when the entry only records a failure. */
  file: string
  fetchedAt: number
  failedAt: number
  /** Absolute expiry of the retry cooldown; absent on entries written before it existed. */
  cooldownUntil?: number
}

interface IndexPayload {
  version: number
  items: IndexEntry[]
}

interface ObservedOrigin {
  urls: string[]
  at: number
}

export interface QuickSiteFaviconServiceOptions {
  userDataDir: string
  /** Current saved list; used for LRU pinning and the settings-page snapshot. */
  getQuickSites?: () => readonly QuickSiteItem[]
  onChanged?: (map: QuickSiteFaviconMap) => void
  onCorruptStorage?: (report: CorruptJsonFileReport) => void
  /** Injectable transport for tests; production resolves the dedicated fetch session. */
  fetchFn?: FaviconFetchFn
  /** Injectable local app icon reader for tests; defaults to `resources/icon.png`. */
  readLocalAppIconPng?: () => Buffer | null
  now?: () => number
  changeDebounceMs?: number
}

function defaultLocalAppIconPng(): Buffer | null {
  const iconPath = resolveAppNotificationIconPath()
  if (!iconPath) return null
  try {
    const image = nativeImage.createFromPath(iconPath)
    if (!image || image.isEmpty()) return null
    const { width, height } = image.getSize()
    if (!width || !height) return null
    const resized = image.resize(
      width === height
        ? { width: 32, height: 32, quality: 'best' }
        : width > height
          ? { width: 32, quality: 'best' }
          : { height: 32, quality: 'best' },
    )
    const png = resized && !resized.isEmpty() ? resized.toPNG() : null
    return png && png.length > 0 ? png : null
  } catch {
    return null
  }
}

/**
 * A WAF/bot interstitial answers an icon request with HTML instead of an image. Retrying those
 * six hours later is wrong: the user can clear the challenge in seconds by opening the site.
 */
function isChallengeResponse(resp: Response): boolean {
  if (resp.status !== 403 && resp.status !== 503) return false
  const mitigated = (resp.headers?.get?.('cf-mitigated') ?? '').toLowerCase()
  if (mitigated.includes('challenge')) return true
  const contentType = (resp.headers?.get?.('content-type') ?? '').toLowerCase()
  return contentType.includes('html')
}

function isHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:'
  } catch {
    return false
  }
}

/**
 * Reads at most `maxBytes` of a response body and cancels the rest.
 *
 * `readResponseBytesLimited` *rejects* oversized payloads, which is right for icon bytes but
 * wrong for HTML sniffing: wiki and guide home pages routinely exceed 128 KB while their
 * `<link rel="icon">` sits in the first few KB. Truncating keeps those sites discoverable.
 */
async function readResponsePrefix(resp: Response, maxBytes: number): Promise<Buffer> {
  const body = resp.body as ReadableStream<Uint8Array> | null | undefined
  if (!body || typeof body.getReader !== 'function') {
    const buf = Buffer.from(await resp.arrayBuffer())
    return buf.subarray(0, maxBytes)
  }
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
        total += value.byteLength
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock?.()
  }
  return Buffer.concat(chunks, total).subarray(0, maxBytes)
}

function fileForOrigin(origin: string): string {
  return `${crypto.createHash('sha1').update(origin).digest('hex').slice(0, 16)}.png`
}

/** Recency key for LRU eviction, covering both cached icons and failure-only records. */
function lastTouchedAt(entry: IndexEntry): number {
  return Math.max(entry.fetchedAt, entry.failedAt)
}

/**
 * Owns the quick-site favicon cache: on-demand fetching, on-disk PNG storage, the in-memory
 * projection consumed by native menus, and the passive `page-favicon-updated` observation pool.
 *
 * Startup contract: constructing this service performs no disk or network I/O. The index is
 * read on the first cache access, and fetches only ever happen for sites the user actually
 * saved (or explicitly opened).
 */
export class QuickSiteFaviconService {
  private readonly dir: string
  private readonly indexPath: string
  private readonly writer: AtomicJsonWriter<IndexPayload>
  private readonly getQuickSites: () => readonly QuickSiteItem[]
  private readonly onChanged?: (map: QuickSiteFaviconMap) => void
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private readonly injectedFetchFn?: FaviconFetchFn
  private readonly readLocalAppIconPng: () => Buffer | null
  private readonly now: () => number
  private readonly changeDebounceMs: number

  private readonly entries = new Map<string, IndexEntry>()
  private readonly dataUrls = new Map<string, string>()
  private readonly menuIcons = new Map<string, Electron.NativeImage | null>()
  private readonly observed = new Map<string, ObservedOrigin>()
  /** Reporting session per origin, used only as a fallback transport. */
  private readonly browsingSessions = new Map<string, Electron.Session>()
  /** Bounded counter of cooldown lifts triggered by follow-up `page-favicon-updated` events. */
  private readonly observedCooldownResets = new Map<string, number>()
  private readonly inFlight = new Map<string, Promise<void>>()
  private activeOrigins = new Set<string>()

  private loaded = false
  private disposed = false
  /**
   * Bumped by `clearCache()`. In-flight fetches capture it and drop their result when it moved,
   * so a reset can never be undone by a request that was already on the wire.
   */
  private cacheGeneration = 0
  private changeTimer: NodeJS.Timeout | null = null
  private resolvedFetchFn: FaviconFetchFn | null = null
  private activeFetches = 0
  private readonly slotWaiters: Array<() => void> = []

  constructor(options: QuickSiteFaviconServiceOptions) {
    this.dir = path.join(options.userDataDir, QUICK_SITE_FAVICON_DIR_NAME)
    this.indexPath = path.join(this.dir, INDEX_FILE_NAME)
    this.getQuickSites = options.getQuickSites ?? (() => [])
    this.onChanged = options.onChanged
    this.onCorruptStorage = options.onCorruptStorage
    this.injectedFetchFn = options.fetchFn
    this.readLocalAppIconPng = options.readLocalAppIconPng ?? defaultLocalAppIconPng
    this.now = options.now ?? (() => Date.now())
    this.changeDebounceMs = Math.max(0, options.changeDebounceMs ?? CHANGE_DEBOUNCE_MS)
    this.writer = new AtomicJsonWriter<IndexPayload>(this.indexPath, {
      debounceMs: 200,
      onError: () => {
        // A failed index write must never break menu rendering; the PNG files stay valid.
      },
    })
  }

  // ---------------------------------------------------------------- cache reads

  /**
   * Loads `index.json` plus the cached PNGs on first use.
   *
   * `getMenuIcon()` deliberately never calls this, so a menu build can only ever read what is
   * already in memory. The very first popup does pay one synchronous load — triggered by
   * `ensureMissingForSites()` before the template is built — which is a one-time read of a
   * small index plus a handful of 32x32 PNGs, and means the first menu already shows icons.
   */
  ensureLoaded(): void {
    if (this.loaded || this.disposed) return
    this.loaded = true
    const result = readJsonFileWithQuarantine<IndexPayload>(this.indexPath, {
      isValid: (raw) =>
        isPlainJsonObject(raw) && Array.isArray((raw as { items?: unknown }).items),
    })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      return
    }
    if (result.status !== 'ok') return

    const items = Array.isArray(result.value.items) ? result.value.items : []
    for (const raw of items) {
      if (!isPlainJsonObject(raw)) continue
      const origin = typeof raw.origin === 'string' ? raw.origin : ''
      if (!origin || !isHttpUrl(origin)) continue
      const file = typeof raw.file === 'string' ? raw.file : ''
      const fetchedAt = Number(raw.fetchedAt) || 0
      const failedAt = Number(raw.failedAt) || 0
      const cooldownUntil = Number(raw.cooldownUntil) || 0
      if (!file && !failedAt) continue
      const entry: IndexEntry =
        cooldownUntil > 0
          ? { origin, file, fetchedAt, failedAt, cooldownUntil }
          : { origin, file, fetchedAt, failedAt }
      this.entries.set(origin, entry)
      if (entry.file) this.hydrateFromDisk(entry)
    }
  }

  private hydrateFromDisk(entry: IndexEntry): void {
    try {
      const png = fs.readFileSync(path.join(this.dir, entry.file))
      if (!png || png.length === 0) return
      this.prewarm(entry.origin, toFaviconDataUrl(png))
    } catch {
      // Missing/unreadable PNG: drop the reference so the next visit refetches it.
      entry.file = ''
      entry.fetchedAt = 0
    }
  }

  private prewarm(origin: string, dataUrl: string): void {
    this.dataUrls.set(origin, dataUrl)
    this.menuIcons.set(origin, createMenuIconFromDataUrl(dataUrl, 16) ?? null)
  }

  /** Snapshot for the renderer. Origin-keyed, `data:image/png;base64,...` values only. */
  getFaviconDataUrlMap(): QuickSiteFaviconMap {
    this.ensureLoaded()
    const map: QuickSiteFaviconMap = {}
    for (const [origin, dataUrl] of this.dataUrls) {
      map[origin] = dataUrl
    }
    return map
  }

  /**
   * Synchronous, memory-only lookup used while building native menus.
   * Returns `undefined` for anything not already prewarmed.
   */
  getMenuIcon(rawUrl: string): Electron.NativeImage | undefined {
    const origin = resolveQuickSiteFaviconKey(rawUrl)
    if (!origin) return undefined
    const cached = this.menuIcons.get(origin)
    if (cached !== undefined) return cached ?? undefined
    const dataUrl = this.dataUrls.get(origin)
    if (!dataUrl) return undefined
    const icon = createMenuIconFromDataUrl(dataUrl, 16)
    this.menuIcons.set(origin, icon ?? null)
    return icon
  }

  // ------------------------------------------------------------ passive capture

  /**
   * Records the icon URLs a page reported through `page-favicon-updated`.
   *
   * For non-saved origins this only keeps the URLs in a bounded in-memory pool: no network,
   * no disk. Saved origins are refreshed in the background.
   *
   * `browsingSession` is the session of the window that reported the icons. It is only used as
   * a fallback transport (see `fetchAndStore`) because it carries the user's cookies — which is
   * exactly what lets challenge-protected sites (Cloudflare `cf_clearance`) serve their icon to
   * a client that has already cleared the challenge.
   */
  observePageFavicons(
    pageUrl: string,
    favicons: readonly string[],
    browsingSession?: Electron.Session | null,
  ): void {
    if (this.disposed) return
    // Cheapest rejection first: this runs on every game-page load, and GBF / Mobage pages are
    // the common case that must cost as little as possible.
    if (!isExternalBrowsingUrl(pageUrl)) return
    const origin = resolveQuickSiteFaviconKey(pageUrl)
    if (!origin) return

    const accepted: string[] = []
    let inlineCount = 0
    for (const candidate of favicons) {
      if (typeof candidate !== 'string' || candidate.length === 0) continue
      if (candidate.startsWith('data:')) {
        // Inline icons are held as raw strings for the whole app lifetime, so they are capped
        // well below the on-disk payload limit to keep a hostile page from pinning memory.
        // The MIME check is the same one the HTML parser applies: an inline SVG or WebP is
        // undecodable and would only occupy one of the three attempt slots.
        if (
          isDecodableDataUrl(candidate) &&
          candidate.length <= MAX_OBSERVED_INLINE_URL_CHARS &&
          inlineCount < MAX_OBSERVED_INLINE_PER_ORIGIN
        ) {
          inlineCount += 1
          accepted.push(candidate)
        }
        continue
      }
      if (!isHttpUrl(candidate)) continue
      try {
        const parsed = new URL(candidate)
        if (isBlockedRemoteHostname(parsed.hostname)) continue
      } catch {
        continue
      }
      // Same decodability filter the HTML parser applies. Without it a page reporting only
      // SVG/WebP/GIF icons would fill all three candidate slots and squeeze out `/favicon.ico`.
      if (classifyFaviconUrl(candidate) === null) continue
      accepted.push(candidate)
    }
    // Best-decoding candidates first so the three attempted slots go to the likeliest winners.
    // Inline `data:` icons rank with raster images (tier 0): they cost no request at all.
    const tierOf = (url: string): number =>
      url.startsWith('data:') ? 0 : (classifyFaviconUrl(url) ?? 3)
    accepted.sort(
      (a, b) =>
        tierOf(a) - tierOf(b) ||
        (a.startsWith('data:') ? 0 : 1) - (b.startsWith('data:') ? 0 : 1),
    )
    const isSaved = this.getQuickSites().some(
      (site) => resolveQuickSiteFaviconKey(site.url) === origin,
    )
    const prevObservedUrls = new Set(this.observed.get(origin)?.urls ?? [])
    const hasNewCandidate = accepted.some((url) => !prevObservedUrls.has(url))

    // Remember the reporting session per origin; it is the only client that already holds any
    // challenge clearance the site handed out. Bounded like the URL pool.
    //
    // Registered before the empty-candidate bail-out: a page whose icon links all failed to load
    // reports nothing, but its session is still the only way `/favicon.ico` can be retried past
    // a challenge.
    let hasReportingSession = false
    let sessionGained = false
    if (browsingSession && typeof browsingSession.fetch === 'function') {
      hasReportingSession = true
      const hadSession = this.browsingSessions.has(origin)
      sessionGained = !hadSession
      this.browsingSessions.delete(origin)
      this.browsingSessions.set(origin, browsingSession)
      while (this.browsingSessions.size > MAX_OBSERVED_ORIGINS) {
        const oldestSessionOrigin = this.browsingSessions.keys().next().value
        if (oldestSessionOrigin === undefined) break
        this.browsingSessions.delete(oldestSessionOrigin)
      }
    }

    if (accepted.length > 0) {
      this.observed.delete(origin)
      this.observed.set(origin, {
        urls: accepted.slice(0, MAX_OBSERVED_URLS_PER_ORIGIN),
        at: this.now(),
      })
      while (this.observed.size > MAX_OBSERVED_ORIGINS) {
        const oldest = this.observed.keys().next().value
        if (oldest === undefined) break
        this.observed.delete(oldest)
      }
    }

    if (!isSaved) return
    // Saved origin: consult the on-disk cache before spending a request on a refresh.
    //
    // Reached even when the page reported nothing usable: a session was just registered and the
    // cooldown cleared, so `/favicon.ico` deserves its immediate authenticated attempt instead
    // of waiting for the next menu popup.
    this.ensureLoaded()
    if (sessionGained) {
      // A previous failure most likely happened *because* no clearance was available. Now that
      // this origin has an authenticated transport, that reason is gone — drop the cooldown so
      // the retry can happen on this visit instead of hours later.
      this.clearFailureForOrigin(origin)
    } else if (!this.dataUrls.has(origin)) {
      const entry = this.entries.get(origin)
      if (
        entry &&
        this.cooldownEnd(entry) > this.now() &&
        (hasNewCandidate || (hasReportingSession && this.isChallengeCooldown(entry))) &&
        this.consumeObservedCooldownReset(origin)
      ) {
        this.clearFailureForOrigin(origin)
      }
    }
    if (this.needsFetch(origin)) {
      void this.ensureForOrigin(origin)
    }
  }

  private isChallengeCooldown(entry: IndexEntry): boolean {
    return (
      entry.failedAt > 0 &&
      typeof entry.cooldownUntil === 'number' &&
      entry.cooldownUntil > entry.failedAt &&
      entry.cooldownUntil - entry.failedAt <= CHALLENGE_COOLDOWN_MS
    )
  }

  private consumeObservedCooldownReset(origin: string): boolean {
    const used = this.observedCooldownResets.get(origin) ?? 0
    if (used >= MAX_OBSERVED_COOLDOWN_RESETS) return false
    this.observedCooldownResets.delete(origin)
    this.observedCooldownResets.set(origin, used + 1)
    while (this.observedCooldownResets.size > MAX_OBSERVED_ORIGINS) {
      const oldest = this.observedCooldownResets.keys().next().value
      if (oldest === undefined) break
      this.observedCooldownResets.delete(oldest)
    }
    return true
  }

  /** Drops the failure cooldown for one origin, if it has one. */
  private clearFailureForOrigin(origin: string): void {
    const entry = this.entries.get(origin)
    if (!entry || (!entry.failedAt && !entry.cooldownUntil)) return
    entry.failedAt = 0
    entry.cooldownUntil = 0
    this.persist()
  }

  // ------------------------------------------------------------------ fetching

  /** Background fill for any saved site that has no fresh icon yet. */
  async ensureMissingForSites(sites: readonly QuickSiteItem[]): Promise<void> {
    if (this.disposed) return
    this.ensureLoaded()
    this.activeOrigins = new Set(
      sites
        .map((site) => resolveQuickSiteFaviconKey(site.url))
        .filter((origin): origin is string => Boolean(origin)),
    )
    const tasks: Promise<void>[] = []
    for (const origin of this.activeOrigins) {
      if (this.needsFetch(origin)) tasks.push(this.ensureForOrigin(origin))
    }
    if (tasks.length === 0) return
    await Promise.allSettled(tasks)
  }

  /** Clears the failure cooldown for the given URLs (settings-page edit/save). */
  clearFailureForUrls(urls: readonly string[]): void {
    if (this.disposed) return
    this.ensureLoaded()
    let touched = false
    for (const raw of urls.slice(0, 2)) {
      const origin = resolveQuickSiteFaviconKey(raw)
      if (!origin) continue
      this.observedCooldownResets.delete(origin)
      const entry = this.entries.get(origin)
      if (!entry || (!entry.failedAt && !entry.cooldownUntil)) continue
      entry.failedAt = 0
      entry.cooldownUntil = 0
      touched = true
    }
    if (touched) this.persist()
  }

  /** Called when the saved list itself changed; never fetches for unrelated settings edits. */
  handleQuickSitesChanged(sites: readonly QuickSiteItem[]): void {
    if (this.disposed) return
    void this.ensureMissingForSites(sites)
  }

  /** Absolute expiry of an entry's retry cooldown; shared by `needsFetch` and eviction. */
  private cooldownEnd(entry: IndexEntry): number {
    return entry.cooldownUntil ?? (entry.failedAt ? entry.failedAt + FAILURE_COOLDOWN_MS : 0)
  }

  private needsFetch(origin: string): boolean {
    const entry = this.entries.get(origin)
    if (!entry) return true
    // A live cooldown always wins, even when the cached icon has aged out.
    if (this.cooldownEnd(entry) > this.now()) return false
    if (entry.file && this.dataUrls.has(origin)) {
      return this.now() - entry.fetchedAt >= SUCCESS_TTL_MS
    }
    return true
  }

  private ensureForOrigin(origin: string): Promise<void> {
    const existing = this.inFlight.get(origin)
    if (existing) return existing
    const task = this.withSlot(() => this.fetchAndStore(origin)).finally(() => {
      this.inFlight.delete(origin)
    })
    this.inFlight.set(origin, task)
    return task
  }

  private async withSlot<T>(fn: () => Promise<T>): Promise<T> {
    if (this.activeFetches >= MAX_CONCURRENT_FETCHES) {
      await new Promise<void>((resolve) => this.slotWaiters.push(resolve))
    }
    this.activeFetches += 1
    try {
      return await fn()
    } finally {
      this.activeFetches = Math.max(0, this.activeFetches - 1)
      const next = this.slotWaiters.shift()
      if (next) next()
    }
  }

  private async fetchAndStore(origin: string): Promise<void> {
    if (this.disposed) return
    const generation = this.cacheGeneration

    // GBF / Mobage entries reuse the bundled app icon: never hit the game servers.
    if (!isExternalBrowsingUrl(origin)) {
      const png = this.readLocalAppIconPng()
      if (png) this.commitIcon(origin, png)
      return
    }

    let png: Buffer | null = null
    let challenged = false
    try {
      const { candidates, challenged: htmlChallenged } = await this.buildCandidates(origin)
      challenged = htmlChallenged
      const firstPass = await this.tryCandidates(candidates)
      png = firstPass.png
      challenged = challenged || firstPass.challenged
      if (!png) {
        // Second pass only, and only through the session that reported the icon: it is the one
        // client that already cleared any bot challenge for this origin. Healthy sites never
        // reach this branch, so their traffic keeps using the isolated fetch partition.
        const browsingSession = this.browsingSessions.get(origin)
        if (browsingSession && !this.disposed && generation === this.cacheGeneration) {
          const secondPass = await this.tryCandidates(candidates, browsingSession)
          png = secondPass.png
          challenged = challenged || secondPass.challenged
        }
      }
    } catch {
      png = null
    }
    // A reset may have wiped the cache while this request was on the wire: dropping the result
    // is the only way "clear cached favicons" can stay truthful.
    if (this.disposed || generation !== this.cacheGeneration) return

    if (png) {
      this.commitIcon(origin, png)
      return
    }
    const entry = this.entries.get(origin)
    const now = this.now()
    const cooldownUntil = now + (challenged ? CHALLENGE_COOLDOWN_MS : FAILURE_COOLDOWN_MS)
    const next: IndexEntry = entry
      ? { ...entry, failedAt: now, cooldownUntil }
      : { origin, file: '', fetchedAt: 0, failedAt: now, cooldownUntil }
    this.entries.set(origin, next)
    this.persist()
  }

  private async buildCandidates(
    origin: string,
  ): Promise<{ candidates: string[]; challenged: boolean }> {
    const candidates: string[] = []
    const seen = new Set<string>()
    const push = (url: string | null | undefined): void => {
      if (!url || seen.has(url)) return
      seen.add(url)
      candidates.push(url)
    }

    const observed = this.observed.get(origin)
    const inlineObserved = observed?.urls.filter((url) => url.startsWith('data:')) ?? []
    const remoteObserved = observed?.urls.filter((url) => !url.startsWith('data:')) ?? []
    for (const url of inlineObserved) push(url)

    let challenged = false
    if (inlineObserved.length === 0 && remoteObserved.length === 0) {
      // No live capture for this origin: parse the page head once, then guess /favicon.ico.
      const htmlResult = await this.fetchHtmlCandidates(origin)
      challenged = htmlResult.challenged
      for (const candidate of htmlResult.urls) push(candidate)
    }
    for (const url of remoteObserved) push(url)
    push(`${origin}/favicon.ico`)

    return { candidates: candidates.slice(0, MAX_CANDIDATES_PER_SITE), challenged }
  }

  private async fetchHtmlCandidates(
    origin: string,
  ): Promise<{ urls: string[]; challenged: boolean }> {
    const fetchFn = this.resolveFetchFn()
    if (!fetchFn) return { urls: [], challenged: false }
    try {
      const pageUrl = `${origin}/`
      const resp = await fetchWithSafeRedirects(
        fetchFn,
        pageUrl,
        {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
        },
        { allowHttp: true },
      )
      if (!resp.ok) return { urls: [], challenged: isChallengeResponse(resp) }
      const contentType = (resp.headers?.get?.('content-type') ?? '').toLowerCase()
      if (contentType && !contentType.includes('html')) return { urls: [], challenged: false }
      const bytes = await readResponsePrefix(resp, HTML_MAX_BYTES)
      return {
        urls: extractFaviconLinkCandidates(
          bytes.toString('utf8'),
          resp.url || pageUrl,
          MAX_CANDIDATES_PER_SITE,
        ).map((candidate) => candidate.url),
        challenged: false,
      }
    } catch {
      return { urls: [], challenged: false }
    }
  }

  private async tryCandidates(
    candidates: readonly string[],
    browsingSession?: Electron.Session,
  ): Promise<{ png: Buffer | null; challenged: boolean }> {
    let challenged = false
    for (const candidate of candidates) {
      if (this.disposed) return { png: null, challenged }
      const result = await this.tryCandidate(candidate, browsingSession)
      if (result.png) return { png: result.png, challenged }
      challenged = challenged || result.challenged
    }
    return { png: null, challenged }
  }

  /**
   * `browsingSession` is the optional fallback transport. Everything that makes this request
   * safe (redirect allow-list, SSRF host check, size caps, timeout) lives in the shared helpers,
   * so swapping the transport cannot bypass any of it.
   */
  private async tryCandidate(
    url: string,
    browsingSession?: Electron.Session,
  ): Promise<{ png: Buffer | null; challenged: boolean }> {
    if (url.startsWith('data:')) {
      return { png: this.decodeDataUrl(url), challenged: false }
    }
    const fetchFn = this.resolveTransport(browsingSession)
    if (!fetchFn) return { png: null, challenged: false }
    try {
      const resp = await fetchWithSafeRedirects(
        fetchFn,
        url,
        {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          headers: { accept: 'image/png,image/jpeg,image/x-icon,image/*;q=0.8,*/*;q=0.5' },
        },
        { allowHttp: true },
      )
      if (!resp.ok) return { png: null, challenged: isChallengeResponse(resp) }
      const bytes = await readResponseBytesLimited(resp, MAX_FAVICON_SOURCE_BYTES)
      return { png: normalizeFaviconToPngBuffer(bytes), challenged: false }
    } catch {
      return { png: null, challenged: false }
    }
  }

  private resolveTransport(browsingSession?: Electron.Session): FaviconFetchFn | null {
    if (browsingSession && typeof browsingSession.fetch === 'function') {
      return browsingSession.fetch.bind(browsingSession)
    }
    return this.resolveFetchFn()
  }

  private decodeDataUrl(url: string): Buffer | null {
    const comma = url.indexOf(',')
    if (comma < 0) return null
    const meta = url.slice(5, comma)
    if (!/^image\//i.test(meta)) return null
    const payload = url.slice(comma + 1)
    try {
      const bytes = /;base64/i.test(meta)
        ? Buffer.from(payload, 'base64')
        : Buffer.from(decodeURIComponent(payload), 'utf8')
      if (bytes.length === 0 || bytes.length > MAX_FAVICON_SOURCE_BYTES) return null
      return normalizeFaviconToPngBuffer(bytes)
    } catch {
      return null
    }
  }

  private resolveFetchFn(): FaviconFetchFn | null {
    if (this.injectedFetchFn) return this.injectedFetchFn
    if (this.resolvedFetchFn) return this.resolvedFetchFn
    try {
      const ses = session.fromPartition(QUICK_SITE_FAVICON_FETCH_PARTITION, { cache: false })
      if (ses) {
        try {
          // `setPermissionRequestHandler` must answer through its callback; returning a value
          // leaves the request pending. `setPermissionCheckHandler` is the synchronous one.
          ses.setPermissionRequestHandler?.((_wc, _permission, callback) => callback(false))
          ses.setPermissionCheckHandler?.(() => false)
        } catch {
          // Older/newer Electron signatures: permission denial is best-effort hardening.
        }
        if (typeof ses.fetch === 'function') {
          this.resolvedFetchFn = ses.fetch.bind(ses)
          return this.resolvedFetchFn
        }
      }
    } catch {
      // Session creation can fail before `ready`; fall through to `net.fetch`.
    }
    try {
      if (typeof net?.fetch === 'function') {
        this.resolvedFetchFn = net.fetch.bind(net)
        return this.resolvedFetchFn
      }
    } catch {
      // No transport available
    }
    return null
  }

  // --------------------------------------------------------------- persistence

  private commitIcon(origin: string, png: Buffer): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true })
      writeFileAtomicSync(path.join(this.dir, fileForOrigin(origin)), png)
    } catch {
      // Disk write failures still leave the in-memory icon usable for this session.
    }
    const entry: IndexEntry = {
      origin,
      file: fileForOrigin(origin),
      fetchedAt: this.now(),
      failedAt: 0,
    }
    this.entries.set(origin, entry)
    this.observedCooldownResets.delete(origin)
    this.prewarm(origin, toFaviconDataUrl(png))
    this.evictIfNeeded()
    this.persist()
    this.scheduleChange()
  }

  private evictIfNeeded(): void {
    if (this.entries.size <= MAX_CACHED_FAVICONS) return
    const active = new Set<string>([
      ...this.activeOrigins,
      ...this.getQuickSites()
        .map((site) => resolveQuickSiteFaviconKey(site.url))
        .filter((origin): origin is string => Boolean(origin)),
    ])
    const now = this.now()
    const candidates = [...this.entries.values()]
      .filter((entry) => !active.has(entry.origin))
      // Failure-only entries are evictable too, otherwise churning through sites would grow
      // `index.json` forever. They are kept while their cooldown still matters, because the
      // failure record is the only thing preventing a retry storm.
      .filter((entry) => entry.file !== '' || this.cooldownEnd(entry) <= now)
      .sort((a, b) => lastTouchedAt(a) - lastTouchedAt(b))

    let excess = this.entries.size - MAX_CACHED_FAVICONS
    for (const entry of candidates) {
      if (excess <= 0) break
      this.entries.delete(entry.origin)
      this.dataUrls.delete(entry.origin)
      this.menuIcons.delete(entry.origin)
      if (entry.file) {
        try {
          fs.rmSync(path.join(this.dir, entry.file), { force: true })
        } catch {
          // Ignore unlink failures; the index no longer references the file.
        }
      }
      excess -= 1
    }
  }

  private buildPayload(): IndexPayload {
    return { version: INDEX_VERSION, items: [...this.entries.values()].map((entry) => ({ ...entry })) }
  }

  private persist(): void {
    if (this.disposed) return
    this.writer.schedule(() => this.buildPayload())
  }

  private scheduleChange(): void {
    if (this.disposed || !this.onChanged) return
    if (this.changeTimer) return
    this.changeTimer = setTimeout(() => {
      this.changeTimer = null
      if (this.disposed || !this.onChanged) return
      this.onChanged(this.getFaviconDataUrlMap())
    }, this.changeDebounceMs)
    this.changeTimer.unref?.()
  }

  // -------------------------------------------------------------------- teardown

  /** Removes every cached icon (used by "reset browser settings" / "clear all data"). */
  clearCache(): void {
    // Invalidate in-flight fetches first: they must not write into the directory we are about
    // to delete, otherwise a reset silently keeps one icon alive.
    this.cacheGeneration += 1
    this.entries.clear()
    this.dataUrls.clear()
    this.menuIcons.clear()
    this.observed.clear()
    this.browsingSessions.clear()
    this.observedCooldownResets.clear()
    this.inFlight.clear()
    this.writer.flush()
    try {
      fs.rmSync(this.dir, { recursive: true, force: true })
    } catch {
      // Best effort: the directory may already be gone.
    }
    this.scheduleChange()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.changeTimer) {
      clearTimeout(this.changeTimer)
      this.changeTimer = null
    }
    this.writer.dispose()
    // Release queued slot waiters instead of dropping them: an unresolved promise would leave
    // `ensureMissingForSites()` pending forever for anyone still awaiting it.
    for (const release of this.slotWaiters.splice(0)) release()
    this.resolvedFetchFn = null
  }
}
