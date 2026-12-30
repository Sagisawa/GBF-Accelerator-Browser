import { isExternalBrowsingUrl } from './addressBar'

export type BookmarkSemanticIconKind =
  | 'globe'
  | 'reload'
  | 'back'
  | 'forward'
  | 'back-forward'
  | 'folder'
  | 'home'
  | 'unclaimed'
  | 'history'
  | 'raid-id'
  | 'trial'
  | 'coop'
  | 'coop-room'
  | 'party'
  | 'sandbox'
  | 'arcarum'
  | 'drops'
  | 'shop'
  | 'gacha'
  | 'present'
  | 'inventory'
  | 'upgrade'
  | 'guild'
  | 'settings'
  | 'result'
  | 'profile'
  | 'quest'
  | 'bookmark'
  | 'star'
  | 'flame'
  | 'zap'
  | 'heart'
  | 'bell'
  | 'target'

/**
 * Curated selectable vector icons for in-game (non-external) GBF bookmarks.
 * Ordered cleanly for a 6x5 picker grid (30 icons), excluding external-only `'globe'`.
 */
export const CUSTOM_BOOKMARK_ICON_KINDS = [
  'quest',
  'home',
  'party',
  'raid-id',
  'coop',
  'coop-room',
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
  'unclaimed',
  'history',
  'result',
  'profile',
  'settings',
  'bookmark',
  'folder',
  'reload',
  'star',
  'flame',
  'zap',
  'heart',
  'bell',
  'target',
] as const satisfies readonly BookmarkSemanticIconKind[]

export type CustomBookmarkIconKind = (typeof CUSTOM_BOOKMARK_ICON_KINDS)[number]

const CUSTOM_BOOKMARK_ICON_KIND_SET: ReadonlySet<string> = new Set(CUSTOM_BOOKMARK_ICON_KINDS)

export function isCustomBookmarkIconKind(raw: unknown): raw is CustomBookmarkIconKind {
  return typeof raw === 'string' && CUSTOM_BOOKMARK_ICON_KIND_SET.has(raw)
}

export function sanitizeBookmarkCustomIcon(raw: unknown): CustomBookmarkIconKind | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  return isCustomBookmarkIconKind(trimmed) ? trimmed : undefined
}

function extractHashRoute(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (trimmed.startsWith('#')) return trimmed.toLowerCase()
  const hashIndex = trimmed.indexOf('#')
  return hashIndex >= 0 ? trimmed.slice(hashIndex).toLowerCase() : ''
}

export function resolveBookmarkSemanticIconKind(
  rawUrl: string,
  hasChildren = false,
  customIcon?: BookmarkSemanticIconKind,
): BookmarkSemanticIconKind {
  const trimmed = (rawUrl || '').trim()
  if (isExternalBrowsingUrl(trimmed)) return 'globe'
  const validCustom = sanitizeBookmarkCustomIcon(customIcon)
  if (validCustom) return validCustom
  if (trimmed === 'reload') return 'reload'
  if (trimmed === 'back') return 'back'
  if (trimmed === 'forward') return 'forward'
  if (trimmed === 'back&forward') return 'back-forward'
  if (trimmed === 'none') return hasChildren ? 'folder' : 'bookmark'

  const hash = extractHashRoute(trimmed)
  if (hash.startsWith('#mypage')) return 'home'
  if (hash.startsWith('#quest/assist/unclaimed')) return 'unclaimed'
  if (hash.startsWith('#quest/assist/history')) return 'history'
  if (hash.startsWith('#quest/assist_entry_id')) return 'raid-id'
  if (hash.startsWith('#trial_battle')) return 'trial'
  if (hash.startsWith('#coopraid/offer')) return 'coop'
  if (hash.startsWith('#coopraid')) return 'coop-room'
  if (hash.startsWith('#party')) return 'party'
  if (hash.startsWith('#arcarum3')) return 'sandbox'
  if (hash.startsWith('#arcarum')) return 'arcarum'
  if (hash.startsWith('#shop/exchange/trajectory')) return 'drops'
  if (hash.startsWith('#shop') || hash.startsWith('#casino')) return 'shop'
  if (hash.startsWith('#gacha')) return 'gacha'
  if (hash.startsWith('#present')) return 'present'
  if (hash.startsWith('#item') || hash.startsWith('#list') || hash.startsWith('#container')) {
    return 'inventory'
  }
  if (hash.startsWith('#enhancement') || hash.startsWith('#evolution')) return 'upgrade'
  if (hash.startsWith('#guild')) return 'guild'
  if (hash.startsWith('#setting')) return 'settings'
  if (hash.startsWith('#result')) return 'result'
  if (hash.startsWith('#profile') || hash.startsWith('#friend')) return 'profile'
  if (hash.startsWith('#quest') || hash.startsWith('#raid') || hash.startsWith('#event')) {
    return 'quest'
  }

  return 'bookmark'
}

export type BookmarkIconSvgShape =
  | ['path', string]
  | ['circle', number, number, number]
  | ['rect', number, number, number, number, number?]

const ICON_SHAPES: Record<BookmarkSemanticIconKind, readonly BookmarkIconSvgShape[]> = {
  globe: [
    ['circle', 12, 12, 9],
    ['path', 'M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18'],
  ],
  reload: [
    ['path', 'M21 12a9 9 0 1 1-2.64-6.36'],
    ['path', 'M21 3v6h-6'],
  ],
  back: [['path', 'M19 12H5M12 19l-7-7 7-7']],
  forward: [['path', 'M5 12h14M12 5l7 7-7 7']],
  'back-forward': [['path', 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4']],
  folder: [
    [
      'path',
      'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z',
    ],
  ],
  home: [
    ['path', 'M3 10.5 12 3l9 7.5'],
    ['path', 'M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5'],
    ['path', 'M9 21v-6h6v6'],
  ],
  unclaimed: [
    ['path', 'M22 12h-6l-2 3h-4l-2-3H2'],
    [
      'path',
      'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z',
    ],
  ],
  history: [
    ['path', 'M3 12a9 9 0 1 0 3-6.7L3 8'],
    ['path', 'M3 3v5h5M12 7v5l3 2'],
  ],
  'raid-id': [['path', 'M4 9h16M4 15h16M10 3 8 21M16 3l-2 18']],
  trial: [
    ['circle', 12, 5.2, 2.2],
    ['path', 'M12 7.4V9.8'],
    ['rect', 9, 9.8, 6, 6.8, 1.2],
    ['path', 'M4.5 12H9M15 12h4.5M12 16.6V21M8 21h8'],
  ],
  coop: [
    ['path', 'm11 17 2 2a1 1 0 1 0 3-3'],
    [
      'path',
      'm14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4',
    ],
    ['path', 'm21 3 1 11h-2M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3M3 4h8'],
  ],
  'coop-room': [
    ['path', 'M13 4h3a2 2 0 0 1 2 2v14M2 20h3M13 20h9M10 12v.01'],
    [
      'path',
      'M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z',
    ],
  ],
  party: [['path', 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z']],
  sandbox: [
    ['path', 'M5 22h14M5 2h14'],
    ['path', 'M17 22v-4.17a2 2 0 0 0-.59-1.42L12 12l-4.41 4.41A2 2 0 0 0 7 17.83V22'],
    ['path', 'M7 2v4.17a2 2 0 0 0 .59 1.42L12 12l4.41-4.41A2 2 0 0 0 17 6.17V2'],
  ],
  arcarum: [
    ['circle', 12, 12, 9],
    ['path', 'm15.5 8.5-2.1 5.3-5.3 2.1 2.1-5.3 5.3-2.1z'],
  ],
  drops: [['path', 'M12 2.7 6.3 8.4a8 8 0 1 0 11.4 0Z']],
  shop: [
    ['path', 'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z'],
    ['path', 'M3 6h18M16 10a4 4 0 0 1-8 0'],
  ],
  gacha: [
    [
      'path',
      'm12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z',
    ],
  ],
  present: [
    ['rect', 3, 8, 18, 4, 1],
    ['path', 'M12 8v13M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7'],
    ['path', 'M7.5 8a2.5 2.5 0 0 1 0-5C11 3 12 8 12 8s1-5 4.5-5a2.5 2.5 0 0 1 0 5'],
  ],
  inventory: [
    [
      'path',
      'M11 21.73a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73z',
    ],
    ['path', 'M12 22V12M3.3 7l8.7 5 8.7-5'],
  ],
  upgrade: [
    [
      'path',
      'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-8 8l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 8-8Z',
    ],
  ],
  guild: [['path', 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1zM4 22v-7']],
  settings: [
    ['circle', 12, 12, 3],
    [
      'path',
      'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
    ],
  ],
  result: [['path', 'm13 19 9-7-9-7v14zM2 19l9-7-9-7v14z']],
  profile: [
    ['circle', 12, 8, 4],
    ['path', 'M20 21a8 8 0 1 0-16 0'],
  ],
  quest: [
    ['path', 'M14.5 17.5 3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2'],
    ['path', 'M14.5 6.5 18 3h3v3l-3.5 3.5M5 14l4 4M7 17l-3 3M3 19l2 2'],
  ],
  bookmark: [['path', 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z']],
  star: [
    [
      'path',
      'M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z',
    ],
  ],
  flame: [
    [
      'path',
      'M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z',
    ],
  ],
  zap: [
    [
      'path',
      'M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z',
    ],
  ],
  heart: [
    [
      'path',
      'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
    ],
  ],
  bell: [
    ['path', 'M10.268 21a2 2 0 0 0 3.464 0'],
    [
      'path',
      'M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326',
    ],
  ],
  target: [
    ['circle', 12, 12, 10],
    ['circle', 12, 12, 6],
    ['circle', 12, 12, 2],
  ],
}

export function getBookmarkIconSvgShapes(
  kind: BookmarkSemanticIconKind,
): readonly BookmarkIconSvgShape[] {
  return ICON_SHAPES[kind] ?? ICON_SHAPES.bookmark
}
