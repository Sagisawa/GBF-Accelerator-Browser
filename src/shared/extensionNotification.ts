import type { AppLanguage, AppTheme } from './types'

export const EXTENSION_NOTIFICATION_CARD_WIDTH = 360
export const EXTENSION_NOTIFICATION_WINDOW_WIDTH = 384
export const EXTENSION_NOTIFICATION_MARGIN_X = 12
export const EXTENSION_NOTIFICATION_MARGIN_Y = 12
export const EXTENSION_NOTIFICATION_MAX_ITEMS = 4
export const EXTENSION_NOTIFICATION_DURATION_MS = 7000
export const EXTENSION_NOTIFICATION_RESUME_MS = 3000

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
