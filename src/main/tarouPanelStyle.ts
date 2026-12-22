import type { WebContents } from 'electron'

export const TAROU_SIDE_PANEL_BASE_CSS = `
html, body {
  color-scheme: dark;
  overflow: hidden;
}
`.trim()

export const TAROU_SIDE_PANEL_LOCK_SCALE_CSS = `
@media (min-width: 360px) {
  #content {
    transform: none !important;
    width: 100% !important;
    height: 100% !important;
  }
}
`.trim()

export const TAROU_SIDE_PANEL_NORMALIZE_CSS =
  `${TAROU_SIDE_PANEL_BASE_CSS}\n${TAROU_SIDE_PANEL_LOCK_SCALE_CSS}`

type StyleMode = 'none' | 'locked' | 'scaled'

interface TrackedViewState {
  ready: boolean
  activeMode: StyleMode
  activeCssKey: string | null
  generation: number
  onDomReady: () => void
  onDestroyed: () => void
}

export interface TarouSidePanelStyleController {
  isAutoScaleEnabled(): boolean
  setAutoScaleEnabled(enabled: boolean): void
  attach(wc: WebContents): void
  dispose(): void
}

function isTarouSidePanelUrl(url: string): boolean {
  return !url || url.includes('src/views/sidePanel/main.html')
}

function isWebContentsDestroyed(wc: WebContents): boolean {
  return typeof wc.isDestroyed === 'function' && wc.isDestroyed()
}

/**
 * Manages dark root scrollbars and optional 1:1 scale locking on Tarou sidePanel views
 * (`src/views/sidePanel/main.html`, including redirected `WindowPanel` popups).
 * Toggling `autoScaleEnabled` hot-swaps the injected user stylesheet in place without
 * reloading the extension view.
 */
export function createTarouSidePanelStyleController(
  initialAutoScaleEnabled = false,
): TarouSidePanelStyleController {
  let autoScaleEnabled = Boolean(initialAutoScaleEnabled)
  const views = new Map<WebContents, TrackedViewState>()

  const detachView = (wc: WebContents, state?: TrackedViewState): void => {
    const entry = state ?? views.get(wc)
    if (!entry) return
    views.delete(wc)
    if (!isWebContentsDestroyed(wc) && typeof wc.removeListener === 'function') {
      wc.removeListener('dom-ready', entry.onDomReady)
      wc.removeListener('destroyed', entry.onDestroyed)
    }
  }

  const syncView = (wc: WebContents, state: TrackedViewState): void => {
    if (isWebContentsDestroyed(wc)) {
      detachView(wc, state)
      return
    }
    if (!state.ready) return
    if (!isTarouSidePanelUrl(wc.getURL())) return

    const desiredMode: StyleMode = autoScaleEnabled ? 'scaled' : 'locked'
    if (state.activeMode === desiredMode && state.activeCssKey !== null) {
      // Invalidate any in-flight insertCSS for a superseded mode so it cannot overwrite the active sheet.
      state.generation += 1
      return
    }

    const gen = ++state.generation
    const prevKey = state.activeCssKey
    const css =
      desiredMode === 'locked' ? TAROU_SIDE_PANEL_NORMALIZE_CSS : TAROU_SIDE_PANEL_BASE_CSS

    void wc
      .insertCSS(css, { cssOrigin: 'user' })
      .then((nextKey) => {
        if (isWebContentsDestroyed(wc)) {
          return
        }
        if (!views.has(wc) || state.generation !== gen) {
          if (nextKey && typeof wc.removeInsertedCSS === 'function') {
            void wc.removeInsertedCSS(nextKey).catch(() => {})
          }
          return
        }
        state.activeMode = desiredMode
        state.activeCssKey = nextKey || null
        if (prevKey && prevKey !== nextKey && typeof wc.removeInsertedCSS === 'function') {
          void wc.removeInsertedCSS(prevKey).catch(() => {})
        }
      })
      .catch(() => {})
  }

  return {
    isAutoScaleEnabled(): boolean {
      return autoScaleEnabled
    },

    setAutoScaleEnabled(enabled: boolean): void {
      const next = Boolean(enabled)
      if (autoScaleEnabled === next) return
      autoScaleEnabled = next
      for (const [wc, state] of Array.from(views.entries())) {
        syncView(wc, state)
      }
    },

    attach(wc: WebContents): void {
      if (isWebContentsDestroyed(wc) || views.has(wc)) return
      const state: TrackedViewState = {
        ready: false,
        activeMode: 'none',
        activeCssKey: null,
        generation: 0,
        onDomReady: () => {
          if (isWebContentsDestroyed(wc)) {
            detachView(wc, state)
            return
          }
          if (!isTarouSidePanelUrl(wc.getURL())) {
            state.ready = false
            state.activeMode = 'none'
            state.activeCssKey = null
            state.generation += 1
            return
          }
          state.ready = true
          state.activeMode = 'none'
          state.activeCssKey = null
          wc.setZoomFactor(1)
          syncView(wc, state)
        },
        onDestroyed: () => {
          detachView(wc, state)
        },
      }
      views.set(wc, state)
      wc.on('dom-ready', state.onDomReady)
      if (typeof wc.once === 'function') {
        wc.once('destroyed', state.onDestroyed)
      }
    },

    dispose(): void {
      for (const [wc, state] of Array.from(views.entries())) {
        detachView(wc, state)
      }
    },
  }
}

/**
 * Prevents Tarou's sidePanel (`transform: scale(innerWidth / 360)`) from magnifying
 * above 1:1 when the host panel is wider than 360px, and enforces dark root scrollbars.
 */
export function attachTarouSidePanelNormalization(wc: WebContents): void {
  createTarouSidePanelStyleController(false).attach(wc)
}
