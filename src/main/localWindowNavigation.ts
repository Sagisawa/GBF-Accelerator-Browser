import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { WebContents } from 'electron'

/**
 * URL of one of the app's own renderer documents, exactly as it will be loaded.
 * Honours the Vite dev server (`ELECTRON_RENDERER_URL`) and falls back to the bundled
 * `file://` document next to the built preloads.
 */
export function resolveLocalRendererUrl(rendererDir: string, htmlFile: string): string {
  const devServerUrl = process.env.ELECTRON_RENDERER_URL
  if (devServerUrl) {
    const base = devServerUrl.endsWith('/') ? devServerUrl : `${devServerUrl}/`
    return new URL(htmlFile, base).toString()
  }
  return pathToFileURL(path.join(rendererDir, htmlFile)).toString()
}

/** Whether `targetUrl` still points at the single local document a window is allowed to show. */
export function isAllowedLocalNavigation(targetUrl: string, allowedUrl: string): boolean {
  if (!targetUrl || !allowedUrl) return false
  let target: URL
  let allowed: URL
  try {
    target = new URL(targetUrl)
    allowed = new URL(allowedUrl)
  } catch {
    return false
  }
  if (target.protocol !== allowed.protocol) return false
  if (target.protocol === 'file:') {
    // Windows drive-letter casing is not stable between Electron's loadFile and event URLs.
    return (
      decodeURIComponent(target.pathname).toLowerCase() ===
      decodeURIComponent(allowed.pathname).toLowerCase()
    )
  }
  return target.origin === allowed.origin && target.pathname === allowed.pathname
}

/**
 * Locks a local UI window/view to its own bundled document:
 *  - `window.open` and target=_blank are denied outright;
 *  - any navigation away from `allowedUrl` (an injected link, a dragged-drop URL) is cancelled.
 * Mirrors the guard used by the update dialog (`updateDialogWindow.ts`).
 */
export function applyLocalWindowNavigationGuards(
  webContents: WebContents | null | undefined,
  allowedUrl: string,
): void {
  if (!webContents || webContents.isDestroyed()) return
  if (typeof webContents.setWindowOpenHandler === 'function') {
    webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  }
  if (typeof webContents.on !== 'function') return
  webContents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedLocalNavigation(targetUrl, allowedUrl)) {
      event.preventDefault()
    }
  })
}
