import { clampPanelFontScale, DEFAULT_PANEL_FONT_SCALE } from '@shared/types'

export const PANEL_FONT_SCALE_STORAGE_KEY = 'gbf_browser_panel_font_scale'

export function formatPanelFontScalePercent(scale: unknown): string {
  return String(Math.round(clampPanelFontScale(scale) * 100))
}

export function getStoredPanelFontScale(): number {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(PANEL_FONT_SCALE_STORAGE_KEY)
      if (raw !== null && raw.trim() !== '') {
        const parsed = Number(raw)
        if (Number.isFinite(parsed)) {
          return clampPanelFontScale(parsed)
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return DEFAULT_PANEL_FONT_SCALE
}

/**
 * Clamps and mirrors the panel font scale into localStorage so new shell/panel
 * renderer windows initialize with the saved scale before the first IPC snapshot
 * arrives (avoiding an initial-paint font size flash).
 */
export function persistStoredPanelFontScale(scale: unknown): number {
  const next = clampPanelFontScale(scale)
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PANEL_FONT_SCALE_STORAGE_KEY, String(next))
    } catch {
      // Ignore storage write errors
    }
  }
  return next
}
