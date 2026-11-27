import { normalizeHost } from './gbfDomains'

export const RAID_NO_ANIM_CSS = `.cnt-raid .prt-command,
.cnt-raid .prt-command *,
.cnt-raid .prt-command-top,
.cnt-raid .prt-command-chara,
.cnt-raid .prt-command-summon,
.cnt-raid .prt-sub-command {
  transition-duration: 0.001s !important;
  -webkit-transition-duration: 0.001s !important;
  transition-delay: 0s !important;
  -webkit-transition-delay: 0s !important;
  animation-duration: 0.001s !important;
  -webkit-animation-duration: 0.001s !important;
  animation-delay: 0s !important;
  -webkit-animation-delay: 0s !important;
}
`

const RAID_NO_ANIM_HOSTS = new Set([
  'game.granbluefantasy.jp',
  'gbf.game.mbga.jp',
  'steam.granbluefantasy.com',
])

export interface CssInjectableWebContents {
  isDestroyed(): boolean
  getURL(): string
  insertCSS(css: string, options?: { cssOrigin?: 'user' | 'author' }): Promise<string>
  removeInsertedCSS(key: string): Promise<void>
}

export function isRaidNoAnimTargetUrl(rawUrl: string): boolean {
  if (!rawUrl) return false
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false
    }
    return RAID_NO_ANIM_HOSTS.has(normalizeHost(parsed.hostname))
  } catch {
    return false
  }
}

/**
 * Manages optional `cssOrigin: 'user'` stylesheet injection for GBF raid command drawers.
 * Disabled by default; never adds DOM `<style>` nodes or executes page JavaScript.
 */
export class RaidNoAnimCssController {
  private enabled: boolean
  private insertedKey: string | null = null
  private generation = 0

  constructor(initialEnabled = false) {
    this.enabled = Boolean(initialEnabled)
  }

  isEnabled(): boolean {
    return this.enabled
  }

  getInsertedKey(): string | null {
    return this.insertedKey
  }

  /**
   * Resets tracked stylesheet state when the main frame navigates to a new document.
   */
  onMainFrameNavigationStart(): void {
    this.generation++
    this.insertedKey = null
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
    if (!next) {
      await this.removeIfPresent(wc)
      return
    }
    if (wc) {
      await this.sync(wc)
    }
  }

  async sync(wc: CssInjectableWebContents | null): Promise<void> {
    if (!wc || wc.isDestroyed()) return
    if (!this.enabled) {
      await this.removeIfPresent(wc)
      return
    }
    if (!isRaidNoAnimTargetUrl(wc.getURL())) {
      await this.removeIfPresent(wc)
      return
    }
    if (this.insertedKey !== null) {
      return
    }

    const gen = ++this.generation
    try {
      const key = await wc.insertCSS(RAID_NO_ANIM_CSS, { cssOrigin: 'user' })
      if (
        !this.enabled ||
        this.generation !== gen ||
        wc.isDestroyed() ||
        !isRaidNoAnimTargetUrl(wc.getURL())
      ) {
        if (!wc.isDestroyed()) {
          await wc.removeInsertedCSS(key).catch(() => {})
        }
        return
      }
      this.insertedKey = key
    } catch {
      // Ignore transient navigation / teardown failures
    }
  }

  private async removeIfPresent(wc: CssInjectableWebContents | null): Promise<void> {
    const key = this.insertedKey
    this.insertedKey = null
    if (!key || !wc || wc.isDestroyed()) return
    try {
      await wc.removeInsertedCSS(key)
    } catch {
      // Ignore if document already navigated away
    }
  }
}
