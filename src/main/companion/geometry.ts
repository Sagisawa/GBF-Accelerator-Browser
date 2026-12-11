import type { Rectangle } from 'electron'
import {
  DEFAULT_GAME_ENTRY,
  getGameEntryOrigin,
  getGameEntryUrl,
  type AppTheme,
  type GameEntryId,
} from '@shared/types'
import { isGBFGameApiHost } from '../gbfDomains'
import { DEFAULT_COMPANION_HASH, MIN_COMPANION_WIDTH } from './types'

export function normalizeCompanionUrl(
  rawUrl?: string,
  fallbackEntry: GameEntryId = DEFAULT_GAME_ENTRY,
): string {
  if (typeof rawUrl === 'string') {
    const trimmed = rawUrl.trim()
    if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
      return trimmed
    }
  }
  return getGameEntryUrl(fallbackEntry, DEFAULT_COMPANION_HASH)
}

export function resolveCompanionEntryReloadAction(
  currentUrl: string,
  targetEntry: GameEntryId,
): { kind: 'reload' } | { kind: 'navigate'; url: string } | { kind: 'none' } {
  if (!currentUrl) return { kind: 'none' }
  try {
    const parsed = new URL(currentUrl)
    if (!isGBFGameApiHost(parsed.hostname)) {
      return { kind: 'none' }
    }
    const targetOrigin = getGameEntryOrigin(targetEntry)
    if (parsed.origin === targetOrigin) {
      return { kind: 'reload' }
    }
    return {
      kind: 'navigate',
      url: `${targetOrigin}${parsed.pathname}${parsed.search}${parsed.hash}`,
    }
  } catch {
    return { kind: 'none' }
  }
}

export function boundsEqual(a: Rectangle | null, b: Rectangle): boolean {
  if (!a) return false
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

export function boundsDiffer(a: Rectangle, b: Rectangle, tolerancePx = 4): boolean {
  return (
    Math.abs(a.x - b.x) > tolerancePx ||
    Math.abs(a.y - b.y) > tolerancePx ||
    Math.abs(a.width - b.width) > tolerancePx ||
    Math.abs(a.height - b.height) > tolerancePx
  )
}

export function sizeDiffers(a: Rectangle, b: Rectangle, tolerancePx = 4): boolean {
  return Math.abs(a.width - b.width) > tolerancePx || Math.abs(a.height - b.height) > tolerancePx
}

export function clampCompanionRestoreBounds(
  target: Rectangle,
  workArea: Rectangle,
  frameExtraW: number,
): { x: number; y: number; width: number } {
  const insetX = Math.ceil(Math.max(0, frameExtraW) / 2)
  const maxOuterWidth = workArea.width + frameExtraW
  const minOuterWidth = Math.min(maxOuterWidth, MIN_COMPANION_WIDTH)
  const width = Math.min(maxOuterWidth, Math.max(minOuterWidth, Math.round(target.width)))

  const rawX = Math.round(target.x)
  const minVisibleX = Math.min(80, width)
  const horizontallyReachable =
    rawX + width >= workArea.x + minVisibleX && rawX <= workArea.x + workArea.width - minVisibleX
  const minX = workArea.x - insetX
  const maxX = workArea.x + Math.max(-insetX, workArea.width - width + insetX)
  const x = horizontallyReachable ? rawX : Math.min(maxX, Math.max(minX, rawX))

  const rawY = Math.round(target.y)
  const minVisibleTop = Math.min(40, Math.max(1, workArea.height))
  const verticallyReachable =
    rawY >= workArea.y - 8 && rawY <= workArea.y + workArea.height - minVisibleTop
  const clampedHeight = Math.min(workArea.height, Math.max(1, Math.round(target.height)))
  const maxY = workArea.y + Math.max(0, workArea.height - clampedHeight)
  const y = verticallyReachable ? rawY : Math.min(maxY, Math.max(workArea.y, rawY))
  return { x, y, width }
}

export function getCompanionBgForTheme(theme: AppTheme): string {
  return theme === 'light' ? '#eef2f7' : '#0a101c'
}
