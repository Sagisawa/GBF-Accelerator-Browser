import { normalizeHost } from './gbfDomains'

export const GREE_AUTH_SDK_LOADING_TOAST_DELAY_MS = 700

export function isGreeAuthPageUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (normalizeHost(parsed.hostname) !== 'game.granbluefantasy.jp') return false
    const hash = parsed.hash.toLowerCase()
    return hash === '#authentication' || hash.startsWith('#authentication/') || hash.startsWith('#authentication?')
  } catch {
    return false
  }
}

export function isGreeApiFrameUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    return (
      parsed.protocol === 'https:' &&
      normalizeHost(parsed.hostname) === 'link.gree.net' &&
      parsed.pathname.replace(/\/+/, '/').startsWith('/apiframe')
    )
  } catch {
    return false
  }
}

export function isGreeAuthorizeFrameUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    return (
      parsed.protocol === 'https:' &&
      normalizeHost(parsed.hostname) === 'link.gree.net' &&
      parsed.pathname.replace(/\/+/, '/').startsWith('/authorize')
    )
  } catch {
    return false
  }
}

export type GreeAuthReadinessEvent = 'loading' | 'ready'

/**
 * Passively tracks GBF's `#authentication` GREE SDK cold-init handshake via Electron's
 * main-process navigation events (zero DOM/JS injection into `gameView`).
 *
 * GBF initializes `startGreeOauth` as an empty no-op until `link.gree.net/apiframe`
 * finishes downloading `apiframe.js` (176 KB uncompressed), fetching `api.gree.net`, and
 * completing the hidden `link.gree.net/authorize?prompt=none` iframe. When that cold chain
 * takes longer than `delayMs`, this tracker notifies the shell so the user sees a clear
 * non-blocking toast instead of clicking an unresponsive OK button.
 */
export class GreeAuthReadinessTracker {
  private readonly delayMs: number
  private readonly onStateChanged: (event: GreeAuthReadinessEvent) => void
  private readonly onEnterAuthPage?: () => void
  private onAuthPage = false
  private loadingNotified = false
  private loadingTimer: NodeJS.Timeout | null = null

  constructor(options: {
    delayMs?: number
    onStateChanged: (event: GreeAuthReadinessEvent) => void
    onEnterAuthPage?: () => void
  }) {
    this.delayMs = options.delayMs ?? GREE_AUTH_SDK_LOADING_TOAST_DELAY_MS
    this.onStateChanged = options.onStateChanged
    this.onEnterAuthPage = options.onEnterAuthPage
  }

  onMainFrameUrl(url: string, mobileMode: boolean): void {
    if (!mobileMode || !isGreeAuthPageUrl(url)) {
      this.reset()
      return
    }
    const entering = !this.onAuthPage
    this.onAuthPage = true
    if (entering) {
      this.onEnterAuthPage?.()
    }
  }

  onSubFrameNavigate(url: string, mobileMode: boolean): void {
    if (!mobileMode || !this.onAuthPage) return
    if (isGreeApiFrameUrl(url)) {
      this.clearTimer()
      this.loadingNotified = false
      this.loadingTimer = setTimeout(() => {
        this.loadingTimer = null
        if (!this.onAuthPage) return
        this.loadingNotified = true
        this.onStateChanged('loading')
      }, this.delayMs)
      return
    }
    if (isGreeAuthorizeFrameUrl(url)) {
      this.clearTimer()
      if (this.loadingNotified) {
        this.loadingNotified = false
        this.onStateChanged('ready')
      }
    }
  }

  onAuthPopupOpened(): void {
    this.clearTimer()
    this.loadingNotified = false
  }

  reset(): void {
    this.clearTimer()
    this.onAuthPage = false
    this.loadingNotified = false
  }

  private clearTimer(): void {
    if (this.loadingTimer) {
      clearTimeout(this.loadingTimer)
      this.loadingTimer = null
    }
  }
}
