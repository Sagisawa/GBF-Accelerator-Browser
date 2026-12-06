import type { AppLanguage, AppTheme } from './types'

export const EXTENSION_NOTIFICATION_CARD_WIDTH = 348
export const EXTENSION_NOTIFICATION_WINDOW_WIDTH = 372
export const EXTENSION_NOTIFICATION_ESTIMATED_CARD_HEIGHT = 120
export const EXTENSION_NOTIFICATION_MARGIN_X = 12
export const EXTENSION_NOTIFICATION_MARGIN_Y = 12
export const EXTENSION_NOTIFICATION_MAX_ITEMS = 4
export const EXTENSION_NOTIFICATION_DURATION_MS = 7000
export const EXTENSION_NOTIFICATION_RESUME_MS = 3000

/**
 * Caps simultaneous visible notification cards on shorter logical screens
 * (e.g., laptops with 125%–175% DPI scaling) without shrinking font sizes or card width.
 */
export function resolveExtensionNotificationMaxItems(workAreaHeight: number): number {
  if (!Number.isFinite(workAreaHeight) || workAreaHeight <= 0) {
    return EXTENSION_NOTIFICATION_MAX_ITEMS
  }
  if (workAreaHeight < 700) return 2
  if (workAreaHeight < 860) return 3
  return EXTENSION_NOTIFICATION_MAX_ITEMS
}

export interface ExtensionNotificationItem {
  id: string
  profileId?: string
  sourceName: string
  title: string
  message: string
  iconDataUrl?: string
  badgeIconDataUrl?: string
  silent?: boolean
  createdAt: number
}

export interface ExtensionNotificationOverlaySnapshot {
  items: ExtensionNotificationItem[]
  theme: AppTheme
  language: AppLanguage
}
