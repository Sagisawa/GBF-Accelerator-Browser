import { isGBFGameApiHost } from './gbfDomains'
import type { CssInjectableWebContents } from './raidNoAnimCss'

export const MOBILE_SCROLLBAR_HIDE_CSS = `html, body {
  scrollbar-width: none !important;
}
html::-webkit-scrollbar,
body::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
}
`

export function isMobileScrollbarTargetUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    return isGBFGameApiHost(parsed.hostname)
  } catch {
    return false
  }
}

/**
 * Hides desktop Chromium's classic root scrollbars via `cssOrigin: 'user'` on GBF game
 * domains when running in GREE mobile SP mode, preventing ~15px scrollbar gutter subtraction
 * from shrinking `clientWidth` below `window.innerWidth` (`320px`) and triggering horizontal
 * overflow. Never adds DOM `<style>` nodes, executes JS, or touches `web`/`steam` partitions.
 */
export class MobileScrollbarCssController {
  private enabled: boolean
  private insertedKey: string | null = null
  private generation = 0
  private inFlight: {
    wc: CssInjectableWebContents
    gen: number
    promise: Promise<void>
  } | null = null

  constructor(initialEnabled = false) {
    this.enabled = Boolean(initialEnabled)
  }

  isEnabled(): boolean {
    return this.enabled
  }

  getInsertedKey(): string | null {
    return this.insertedKey
  }

  onMainFrameNavigationStart(): void {
    this.generation++
    this.insertedKey = null
    this.inFlight = null
  }

  async setEnabled(enabled: boolean, wc: CssInjectableWebContents | null): Promise<void> {
    const next = Boolean(enabled)
    if (this.enabled === next) {
      if (next && wc) {
        await this.sync(wc)
      }
      return
    }
    this.enabled = next
    this.generation++
    this.inFlight = null
    if (!next) {
      await this.removeIfPresent(wc)
      return
    }
    if (wc) {
      await this.sync(wc)
    }
  }

  async sync(wc: CssInjectableWebContents | null): Promise<void> {
    if (!wc || wc.isDestroyed() || typeof wc.insertCSS !== 'function') return
    if (!this.enabled) {
      await this.removeIfPresent(wc)
      return
    }
    if (!isMobileScrollbarTargetUrl(wc.getURL())) {
      await this.removeIfPresent(wc)
      return
    }
    if (this.insertedKey !== null) {
      return
    }
    if (this.inFlight && this.inFlight.wc === wc && this.inFlight.gen === this.generation) {
      await this.inFlight.promise
      return
    }

    const gen = ++this.generation
    const promise = (async () => {
      try {
        const key = await wc.insertCSS(MOBILE_SCROLLBAR_HIDE_CSS, { cssOrigin: 'user' })
        if (
          !this.enabled ||
          this.generation !== gen ||
          wc.isDestroyed() ||
          !isMobileScrollbarTargetUrl(wc.getURL())
        ) {
          if (key && !wc.isDestroyed() && typeof wc.removeInsertedCSS === 'function') {
            await wc.removeInsertedCSS(key).catch(() => {})
          }
          return
        }
        this.insertedKey = key || null
      } catch {
        // Ignore transient navigation / teardown failures
      } finally {
        if (this.inFlight?.gen === gen) {
          this.inFlight = null
        }
      }
    })()

    this.inFlight = { wc, gen, promise }
    await promise
  }

  private async removeIfPresent(wc: CssInjectableWebContents | null): Promise<void> {
    const key = this.insertedKey
    this.insertedKey = null
    if (!key || !wc || wc.isDestroyed() || typeof wc.removeInsertedCSS !== 'function') return
    try {
      await wc.removeInsertedCSS(key)
    } catch {
      // Ignore if document already navigated away
    }
  }
}
