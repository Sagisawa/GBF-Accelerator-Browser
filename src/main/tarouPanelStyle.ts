import type { WebContents } from 'electron'

export const TAROU_SIDE_PANEL_NORMALIZE_CSS = `
html, body {
  color-scheme: dark;
  overflow: hidden;
}
@media (min-width: 360px) {
  #content {
    transform: none !important;
    width: 100% !important;
    height: 100% !important;
  }
}
`.trim()

/**
 * Prevents Tarou's sidePanel (`transform: scale(innerWidth / 360)`) from magnifying
 * above 1:1 when the host panel is wider than 360px, and enforces dark root scrollbars.
 */
export function attachTarouSidePanelNormalization(wc: WebContents): void {
  const applyNormalization = (): void => {
    if (wc.isDestroyed()) return
    const url = wc.getURL()
    if (url && !url.includes('src/views/sidePanel/main.html')) {
      return
    }
    wc.setZoomFactor(1)
    void wc.insertCSS(TAROU_SIDE_PANEL_NORMALIZE_CSS, { cssOrigin: 'user' }).catch(() => {})
  }

  wc.on('dom-ready', applyNormalization)
}
