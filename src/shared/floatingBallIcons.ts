import {
  getBookmarkIconSvgShapes,
  type BookmarkIconSvgShape,
  type CustomBookmarkIconKind,
} from './bookmarkIcons'

export const DEFAULT_FLOATING_BALL_ICON = 'default' as const

/**
 * Curated floating ball icon choices: default AssistiveTouch orb + 23 shared vector icons
 * (24 items total, forming a clean 6x4 picker grid).
 */
export const FLOATING_BALL_ICON_IDS = [
  'default',
  'quest',
  'home',
  'party',
  'raid-id',
  'coop',
  'sandbox',
  'arcarum',
  'drops',
  'shop',
  'gacha',
  'present',
  'inventory',
  'upgrade',
  'guild',
  'trial',
  'bookmark',
  'reload',
  'star',
  'flame',
  'zap',
  'heart',
  'bell',
  'target',
] as const

export type FloatingBallIconId = (typeof FLOATING_BALL_ICON_IDS)[number]
export type CustomFloatingBallIconId = Exclude<FloatingBallIconId, typeof DEFAULT_FLOATING_BALL_ICON>

const FLOATING_BALL_ICON_ID_SET: ReadonlySet<string> = new Set(FLOATING_BALL_ICON_IDS)

export function isFloatingBallIconId(raw: unknown): raw is FloatingBallIconId {
  return typeof raw === 'string' && FLOATING_BALL_ICON_ID_SET.has(raw)
}

export function getFloatingBallIconSvgShapes(
  icon: FloatingBallIconId,
): readonly BookmarkIconSvgShape[] | null {
  if (icon === DEFAULT_FLOATING_BALL_ICON) return null
  return getBookmarkIconSvgShapes(icon as CustomBookmarkIconKind)
}
