import type { BaseWindow, MessageBoxOptions, Rectangle, WebContents } from 'electron'
import type { DiagnosticsEntryInput } from '@shared/diagnostics'
import { isDomainOrSubdomain, normalizeHost } from './gbfDomains'

export const MOBAGE_ACCOUNT_SETTING_URL = 'https://connect.mobage.jp/account_setting'
export const MOBAGE_GOOGLE_LOGIN_HINT_TOAST_ID = 'mobage-google-login-hint'
export const MOBAGE_GOOGLE_LOGIN_HINT_ACTION_ID = 'mobage-google-login-hint-help'
export const MOBAGE_GOOGLE_LOGIN_HINT_TOAST_DURATION_MS = 12_000
export const MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS = 30_000

const GOOGLE_ACCOUNTS_HOST = 'accounts.google.com'

const GOOGLE_SIGN_IN_PATH_PREFIXES = [
  '/o/oauth2',
  '/v3/signin',
  '/signin',
  '/servicelogin',
  '/accountchooser',
  '/interactive',
  '/login',
] as const

/**
 * Known Google first-party consumer `service` identifiers (Gmail, YouTube, Docs, etc.).
 * OAuth 2.0 flows carry `service=lso` (or `oauth` / `oauth2` / omit it), so we only treat
 * explicit consumer services as `'other-explicit'` and leave unknown future values `'unknown'`.
 */
const GOOGLE_CONSUMER_SERVICE_IDS: ReadonlySet<string> = new Set([
  'mail',
  'gmail',
  'youtube',
  'wise',
  'writely',
  'blogger',
  'oz',
  'plus',
  'orkut',
  'drive',
  'photos',
  'calendar',
  'docs',
  'sites',
  'jotspot',
  'play',
  'android',
  'androidmarket',
  'ads',
  'adwords',
  'wallet',
  'payments',
  'maps',
  'cloud',
  'cloudconsole',
  'firebase',
  'hangouts',
  'gtalk',
  'contacts',
  'keep',
  'classroom',
  'chrome',
  'chromesync',
  'picasa',
  'reader',
  'news',
  'webhistory',
  'groups',
  'books',
  'store',
  'finance',
])

export type GoogleAuthUrlTargetKind = 'mobage' | 'other-explicit' | 'unknown'

export function isMobageAuthHost(rawHost: string): boolean {
  if (!rawHost || typeof rawHost !== 'string') return false
  return isDomainOrSubdomain(rawHost, 'mobage.jp') || isDomainOrSubdomain(rawHost, 'mbga.jp')
}

export function isMobageAuthUrl(rawUrl: string): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    return isMobageAuthHost(parsed.hostname)
  } catch {
    return false
  }
}

function parseUrlSafe(rawUrl: string): URL | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  try {
    return new URL(rawUrl)
  } catch {
    return null
  }
}

function isMobageGoogleFederateEntryParsedUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:') return false
  if (!isMobageAuthHost(parsed.hostname)) return false
  const path = parsed.pathname.toLowerCase().replace(/\/+$/, '')
  return path === '/federate/google'
}

/**
 * Matches only Mobage's Google federation entry (`/federate/google`), never the
 * OAuth callback (`/federate/google/callback`) so a completed login never prompts.
 */
export function isMobageGoogleFederateEntryUrl(rawUrl: string): boolean {
  const parsed = parseUrlSafe(rawUrl)
  return parsed ? isMobageGoogleFederateEntryParsedUrl(parsed) : false
}

function isGoogleSignInParsedUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:') return false
  if (normalizeHost(parsed.hostname) !== GOOGLE_ACCOUNTS_HOST) return false
  const path = parsed.pathname.toLowerCase().replace(/\/+$/, '')
  for (const prefix of GOOGLE_SIGN_IN_PATH_PREFIXES) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return true
  }
  if (path === '') {
    return (
      parsed.searchParams.has('continue') ||
      parsed.searchParams.has('redirect_uri') ||
      parsed.searchParams.has('client_id')
    )
  }
  return false
}

/**
 * Matches `https://accounts.google.com/...` sign-in / OAuth documents while excluding
 * non-login frames such as `/_/bscframe` or `/favicon.ico`.
 */
export function isGoogleSignInUrl(rawUrl: string): boolean {
  const parsed = parseUrlSafe(rawUrl)
  return parsed ? isGoogleSignInParsedUrl(parsed) : false
}

function isAccountsGoogleHost(hostname: string): boolean {
  return normalizeHost(hostname) === GOOGLE_ACCOUNTS_HOST
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
    return parsed
  } catch {
    return null
  }
}

function safeDecodeUriComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

function inspectTargetParams(params: URLSearchParams, depth: number): GoogleAuthUrlTargetKind {
  let otherExplicit = false

  // OAuth `redirect_uri` / `return_to`: only an explicit Mobage host is a Mobage signal.
  for (const key of ['redirect_uri', 'return_to'] as const) {
    for (const rawValue of params.getAll(key)) {
      const targetUrl = parseHttpUrl(rawValue.trim())
      if (!targetUrl) continue
      if (isMobageAuthHost(targetUrl.hostname)) return 'mobage'
      if (isAccountsGoogleHost(targetUrl.hostname) && depth < 2) {
        if (inspectTargetParams(targetUrl.searchParams, depth + 1) === 'mobage') return 'mobage'
      }
    }
  }

  // `continue` may point back to an `accounts.google.com` consent step (keep context)
  // or directly to a consumer service such as mail.google.com (explicitly not Mobage).
  // It can also carry an extra percent-encoded layer; decode at most 2 layers.
  for (const rawValue of params.getAll('continue')) {
    let candidate = rawValue.trim()
    for (let layer = 0; layer <= 2; layer += 1) {
      const targetUrl = parseHttpUrl(candidate)
      if (targetUrl) {
        if (isMobageAuthHost(targetUrl.hostname)) return 'mobage'
        if (isAccountsGoogleHost(targetUrl.hostname)) {
          if (depth < 2 && inspectTargetParams(targetUrl.searchParams, depth + 1) === 'mobage') {
            return 'mobage'
          }
        } else {
          otherExplicit = true
        }
        break
      }
      if (depth >= 2 || layer >= 2) break
      const decoded = safeDecodeUriComponent(candidate)
      if (!decoded || decoded.trim() === candidate) break
      candidate = decoded.trim()
    }
  }

  // Only known first-party consumer services (`mail`, `youtube`, ...) rule out Mobage OAuth.
  // OAuth identifiers (`lso`, `oauth`, `oauth2`) and unknown future values stay `'unknown'`.
  for (const rawService of params.getAll('service')) {
    const service = rawService.trim().toLowerCase()
    if (GOOGLE_CONSUMER_SERVICE_IDS.has(service)) {
      otherExplicit = true
    }
  }

  return otherExplicit ? 'other-explicit' : 'unknown'
}

export function inspectGoogleAuthUrlTarget(rawUrl: string): GoogleAuthUrlTargetKind {
  const parsed = parseUrlSafe(rawUrl)
  return parsed ? inspectTargetParams(parsed.searchParams, 0) : 'unknown'
}

function shouldTriggerMobageGoogleLoginHintForParsedUrl(
  parsed: URL,
  context: { inMobageAuthFlow: boolean },
): boolean {
  if (isMobageGoogleFederateEntryParsedUrl(parsed)) return true
  if (!isGoogleSignInParsedUrl(parsed)) return false
  const target = inspectTargetParams(parsed.searchParams, 0)
  if (target === 'mobage') return true
  if (target === 'other-explicit') return false
  return Boolean(context.inMobageAuthFlow)
}

export function shouldTriggerMobageGoogleLoginHint(
  targetUrl: string,
  context: { inMobageAuthFlow: boolean },
): boolean {
  const parsed = parseUrlSafe(targetUrl)
  return parsed ? shouldTriggerMobageGoogleLoginHintForParsedUrl(parsed, context) : false
}

export function safeGetWebContentsUrl(
  wc: { getURL?: () => string; isDestroyed?: () => boolean } | null | undefined,
): string {
  try {
    if (!wc) return ''
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return ''
    if (typeof wc.getURL !== 'function') return ''
    return wc.getURL() || ''
  } catch {
    return ''
  }
}

type MainFrameNavEvent = 'did-start-navigation' | 'did-redirect-navigation' | 'did-navigate'

/**
 * Normalizes Electron 45 `details` event objects as well as legacy positional test
 * signatures, dropping same-document (SPA `#hash`) navigations before any URL parsing.
 */
function extractMainFrameNavigation(
  eventName: MainFrameNavEvent,
  args: unknown[],
): { url: string; isMainFrame: boolean } | null {
  const isDidNavigate = eventName === 'did-navigate'
  const [first, second, third, fourth] = args

  if (typeof first === 'string') {
    if (!isDidNavigate && second === true) return null
    const rawMain = isDidNavigate ? second : third
    return { url: first, isMainFrame: typeof rawMain === 'boolean' ? rawMain : true }
  }

  if (first && typeof first === 'object') {
    const detail = first as { url?: unknown; isMainFrame?: unknown; isSameDocument?: unknown }
    if (typeof detail.url === 'string') {
      if (!isDidNavigate && detail.isSameDocument === true) return null
      return { url: detail.url, isMainFrame: detail.isMainFrame !== false }
    }
  }

  if (typeof second === 'string') {
    if (!isDidNavigate && third === true) return null
    const rawMain = isDidNavigate ? third : fourth
    return { url: second, isMainFrame: typeof rawMain === 'boolean' ? rawMain : true }
  }

  return null
}

export interface AttachMobageGoogleLoginObserverOptions {
  /** URL of the window that opened this WebContents (used across `about:blank` transitions). */
  openerUrl?: string
  onDetected: () => void
  /** Cheap pre-check evaluated before any URL parsing; return false to skip observation. */
  shouldObserve?: () => boolean
}

/**
 * Passively observes main-frame navigation of a single `WebContents` to spot Mobage-initiated
 * Google sign-in. Zero DOM/JS injection, zero network interception, no global WebContents
 * registry and no timers: all state lives in this closure and is GC'd with `wc`.
 */
export function attachMobageGoogleLoginObserver(
  wc: WebContents,
  options: AttachMobageGoogleLoginObserverOptions,
): void {
  if (!wc || typeof wc.on !== 'function') return

  let inMobageAuthFlow = isMobageAuthUrl(options.openerUrl ?? '')

  const handleMainFrameUrl = (rawUrl: string, isMainFrame: boolean): void => {
    if (!isMainFrame) return
    if (options.shouldObserve && options.shouldObserve() === false) return
    if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return

    const url = rawUrl.trim()
    if (!url || url.toLowerCase() === 'about:blank') return

    const parsed = parseUrlSafe(url)
    if (!parsed) return

    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      if (isMobageAuthHost(parsed.hostname)) {
        inMobageAuthFlow = true
      } else if (!isAccountsGoogleHost(parsed.hostname)) {
        inMobageAuthFlow = false
      }
    }

    if (shouldTriggerMobageGoogleLoginHintForParsedUrl(parsed, { inMobageAuthFlow })) {
      options.onDetected()
    }
  }

  const createNavListener =
    (eventName: MainFrameNavEvent) =>
    (...args: unknown[]): void => {
      if (options.shouldObserve && options.shouldObserve() === false) return
      const nav = extractMainFrameNavigation(eventName, args)
      if (!nav) return
      handleMainFrameUrl(nav.url, nav.isMainFrame)
    }

  wc.on('did-start-navigation', createNavListener('did-start-navigation'))
  wc.on('did-redirect-navigation', createNavListener('did-redirect-navigation'))
  wc.on('did-navigate', createNavListener('did-navigate'))

  // Observe the URL already loaded at attach time (e.g. a popup whose navigation
  // started before `did-create-window` listeners ran).
  handleMainFrameUrl(safeGetWebContentsUrl(wc), true)
}

/**
 * Returns the content-area top anchor in screen coordinates for a native-titlebar popup
 * window (`childWin`). `getContentBounds()` is screen-relative and excludes the native
 * title bar, so the toast strip sits below the title bar without covering window controls.
 * Companion windows with `titleBarStyle: 'hidden'` must use their own `topBarHeight`-adjusted
 * anchor instead (see `CompanionWindowManager.getEntryTopToastAnchorBounds`).
 * Returns null when minimized, hidden, or destroyed.
 */
export function resolvePopupToastAnchorBounds(
  win: BaseWindow | null | undefined,
): Rectangle | null {
  try {
    if (!win || win.isDestroyed()) return null
    if (typeof win.isMinimized === 'function' && win.isMinimized()) return null
    if (typeof win.isVisible === 'function' && !win.isVisible()) return null
    if (typeof win.getContentBounds !== 'function') return null
    const content = win.getContentBounds()
    if (!content || content.width <= 0 || content.height <= 0) return null
    return { x: content.x, y: content.y, width: content.width, height: content.height }
  } catch {
    return null
  }
}

export interface MobageGoogleLoginHintDialogText {
  title: string
  message: string
  detail: string
  openSettingsBtn: string
  closeBtn: string
}

/**
 * Matches both `dialog.showMessageBox(options)` and `dialog.showMessageBox(parent, options)`.
 */
export type ShowMobageHelpDialogFn = (
  parentOrOptions: BaseWindow | MessageBoxOptions,
  maybeOptions?: MessageBoxOptions,
) => Promise<{ response: number }>

export interface OpenMobageHelpDialogOptions {
  parentWindow?: BaseWindow | null
  text: MobageGoogleLoginHintDialogText
  showDialogFn: ShowMobageHelpDialogFn
  openExternalFn: (url: string) => Promise<unknown> | unknown
}

export interface MobageGoogleLoginHintCoordinatorOptions {
  cooldownMs?: number
  now?: () => number
  onDiagnostic?: (entry: DiagnosticsEntryInput) => void
}

/**
 * Session-local throttler and native help-dialog controller.
 *
 * - Toast shows at most once per `cooldownMs` (and never while the dialog is open).
 * - A toast that fails to render (`deliverToast() === false`) does not consume cooldown.
 * - Once the user opens the help dialog, automatic toasts stop for this session.
 */
export class MobageGoogleLoginHintCoordinator {
  private readonly cooldownMs: number
  private readonly now: () => number
  private readonly onDiagnostic?: (entry: DiagnosticsEntryInput) => void
  private actionOpenedInSession = false
  private lastShownAtMs = -Infinity
  private dialogInFlight = false

  constructor(options: MobageGoogleLoginHintCoordinatorOptions = {}) {
    this.cooldownMs = options.cooldownMs ?? MOBAGE_GOOGLE_LOGIN_HINT_COOLDOWN_MS
    this.now = options.now ?? (() => Date.now())
    this.onDiagnostic = options.onDiagnostic
  }

  canNotify(): boolean {
    if (this.actionOpenedInSession || this.dialogInFlight) return false
    return this.now() - this.lastShownAtMs >= this.cooldownMs
  }

  notifyDetected(deliverToast: () => boolean): boolean {
    if (!this.canNotify()) return false
    const nowMs = this.now()
    const delivered = deliverToast()
    if (delivered) {
      this.lastShownAtMs = nowMs
    }
    return delivered
  }

  async openHelpDialog(options: OpenMobageHelpDialogOptions): Promise<boolean> {
    this.actionOpenedInSession = true
    if (this.dialogInFlight) return false
    this.dialogInFlight = true

    try {
      const { text } = options
      const dialogOptions: MessageBoxOptions = {
        type: 'info',
        noLink: true,
        title: text.title,
        message: text.message,
        detail: text.detail,
        buttons: [text.openSettingsBtn, text.closeBtn],
        defaultId: 0,
        cancelId: 1,
      }
      const parent = this.resolveAliveParent(options.parentWindow)
      const result = parent
        ? await options.showDialogFn(parent, dialogOptions)
        : await options.showDialogFn(dialogOptions)

      if (result?.response === 0) {
        try {
          await options.openExternalFn(MOBAGE_ACCOUNT_SETTING_URL)
          this.emitDiagnostic('mobage-google-login-hint-open-settings', 'open-external')
        } catch {
          this.emitDiagnostic('mobage-google-login-hint-open-settings-failed', 'open-external')
        }
      }
      return true
    } catch {
      this.emitDiagnostic('mobage-google-login-hint-dialog-failed', 'show-dialog')
      return false
    } finally {
      this.dialogInFlight = false
    }
  }

  private resolveAliveParent(parent: BaseWindow | null | undefined): BaseWindow | null {
    if (!parent) return null
    try {
      if (typeof parent.isDestroyed === 'function' && parent.isDestroyed()) return null
      return parent
    } catch {
      return null
    }
  }

  /**
   * Records only a fixed event name and action enum — never raw error strings,
   * URLs, query parameters or account identifiers.
   */
  private emitDiagnostic(event: string, action: 'open-external' | 'show-dialog'): void {
    try {
      this.onDiagnostic?.({
        category: event.endsWith('-failed') ? 'error' : 'app',
        event,
        data: { action },
      })
    } catch {
      // Diagnostics must never break user-facing flows.
    }
  }
}
