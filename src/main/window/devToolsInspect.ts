import type { WebContents } from 'electron'

export type InspectableWebContents = Pick<
  WebContents,
  'isDestroyed' | 'isDevToolsOpened' | 'openDevTools' | 'inspectElement'
>

/**
 * Ensures DevTools is opened in detached mode before inspecting `(x, y)` so
 * right-click "Inspect" never falls back to Electron's docked `"right"` mode.
 */
export function inspectElementDetached(
  wc: InspectableWebContents | null | undefined,
  x: number,
  y: number,
): boolean {
  if (!wc || wc.isDestroyed()) {
    return false
  }
  if (!wc.isDevToolsOpened()) {
    wc.openDevTools({ mode: 'detach' })
  }
  wc.inspectElement(x, y)
  return true
}
