import type { NativeImage } from 'electron'
import { getBookmarkIconSvgShapes } from '@shared/bookmarkIcons'
import type { AppTheme } from '@shared/types'
import {
  buildCompositeMenuNativeImage,
  clearVectorMenuIconCacheForTests,
  compileMenuIconShapes,
  getCachedVectorMenuIcon,
  MENU_ICON_DEFAULT_LOGICAL_SIZE,
  parseHexColorToRgb,
  rasterizeColorDotToBgra,
  rasterizeCompiledGeometryToBgra,
  resolveMenuTheme,
  setBoundedCacheEntry,
  type MenuIconRgb,
  type MenuIconSvgShape,
  type MenuIconTone,
} from './menuIconRasterizer'
import type { QuickSitesMenuActionIcon } from './quickSitesMenu'
import type { TopBookmarkMenuActionIcon } from './topBookmarkMenu'

export type ToolbarMenuIconKind =
  | 'back'
  | 'forward'
  | 'reload'
  | 'home'
  | 'companion'
  | 'extension-panel'
  | 'userscripts'
  | 'extensions'
  | 'devtools'
  | 'floating-ball'
  | 'download'
  | 'go-to-url'
  | 'quick-sites'
  | 'copy-url'
  | 'volume-on'
  | 'volume-off'
  | 'pin'
  | 'pin-off'
  | 'window-opacity'
  | 'immersive-enter'
  | 'immersive-exit'
  | 'immersive-trigger'
  | 'top-chrome'
  | 'tool-panel'
  | 'panel-left'
  | 'panel-left-close'
  | 'panel-right'
  | 'panel-right-close'
  | 'customize-toolbar'
  | 'zoom'
  | 'dock'
  | 'page-bars'
  | 'external-window'
  | 'open-in-main'
  | 'users'
  | 'check-circle'
  | 'alert-circle'
  | 'folder-open'
  | 'x-circle'
  | 'trash'
  | 'star'
  | 'star-off'
  | 'sparkles'
  | 'settings'
  | 'square-plus'
  | 'edit'
  | 'arrow-left-to-line'

const TOOLBAR_ICON_SHAPES: Record<ToolbarMenuIconKind, readonly MenuIconSvgShape[]> = {
  back: getBookmarkIconSvgShapes('back'),
  forward: getBookmarkIconSvgShapes('forward'),
  reload: getBookmarkIconSvgShapes('reload'),
  home: getBookmarkIconSvgShapes('home'),
  companion: [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 12, 3, 12, 21],
  ],
  'extension-panel': [
    ['rect', 3, 4, 18, 16, 2],
    ['line', 3, 9, 21, 9],
    ['line', 15, 9, 15, 20],
  ],
  userscripts: [
    ['path', 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z'],
    ['path', 'M14 2v4a2 2 0 0 0 2 2h4'],
    ['path', 'm10 13-2 2 2 2'],
    ['path', 'm14 17 2-2-2-2'],
  ],
  extensions: [
    [
      'path',
      'M4.1 5.2h3.9a2.6 2.6 0 1 1 5.2 0h3.9A1.6 1.6 0 0 1 18.7 6.8v3.9a2.6 2.6 0 1 1 0 5.2v3.9a1.6 1.6 0 0 1-1.6 1.6h-13a1.6 1.6 0 0 1-1.6-1.6v-3.9a2.6 2.6 0 1 0 0-5.2V6.8a1.6 1.6 0 0 1 1.6-1.6Z',
    ],
  ],
  devtools: [
    ['path', 'm4 17 6-6-6-6'],
    ['line', 12, 19, 20, 19],
  ],
  'floating-ball': [
    ['circle', 12, 12, 9],
    ['filled-circle', 12, 12, 2.5],
  ],
  download: [
    ['path', 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4'],
    ['path', 'm7 10 5 5 5-5'],
    ['line', 12, 15, 12, 3],
  ],
  'go-to-url': getBookmarkIconSvgShapes('globe'),
  'quick-sites': getBookmarkIconSvgShapes('arcarum'),
  'copy-url': [
    ['path', 'M9 17H7A5 5 0 0 1 7 7h2'],
    ['path', 'M15 7h2a5 5 0 1 1 0 10h-2'],
    ['line', 8, 12, 16, 12],
  ],
  'volume-on': [
    ['path', 'M11 5 6 9H2v6h4l5 4V5Z'],
    ['path', 'M15.54 8.46a5 5 0 0 1 0 7.07'],
    ['path', 'M19.07 4.93a10 10 0 0 1 0 14.14'],
  ],
  'volume-off': [
    ['path', 'M11 5 6 9H2v6h4l5 4V5Z'],
    ['line', 22, 9, 16, 15],
    ['line', 16, 9, 22, 15],
  ],
  pin: [
    ['line', 12, 17, 12, 22],
    [
      'path',
      'M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24Z',
    ],
  ],
  'pin-off': [
    ['line', 12, 17, 12, 22],
    ['path', 'M9 9v1.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V17h12'],
    ['path', 'M15 9.34V6h1a2 2 0 0 0 0-4H7.89'],
    ['line', 2, 2, 22, 22],
  ],
  'window-opacity': [
    ['circle', 12, 12, 9],
    ['circle-half', 12, 12, 9],
  ],
  'immersive-enter': [
    ['path', 'M15 3h6v6'],
    ['path', 'M9 21H3v-6'],
    ['line', 21, 3, 14, 10],
    ['line', 3, 21, 10, 14],
  ],
  'immersive-exit': [
    ['path', 'M4 14h6v6'],
    ['path', 'M20 10h-6V4'],
    ['line', 14, 10, 21, 3],
    ['line', 3, 21, 10, 14],
  ],
  'immersive-trigger': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 3, 9, 21, 9],
    ['path', 'm9 14 3 3 3-3'],
  ],
  'top-chrome': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 3, 9, 21, 9],
  ],
  'tool-panel': [
    ['rect', 3, 4, 18, 16, 2],
    ['line', 3, 9.5, 21, 9.5],
    ['filled-circle', 6.5, 6.8, 0.95],
    ['filled-circle', 10, 6.8, 0.95],
  ],
  'panel-left': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 9, 3, 9, 21],
  ],
  'panel-left-close': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 9, 3, 9, 21],
    ['path', 'm16 15-3-3 3-3'],
  ],
  'panel-right': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 15, 3, 15, 21],
  ],
  'panel-right-close': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 15, 3, 15, 21],
    ['path', 'm8 9 3 3-3 3'],
  ],
  'customize-toolbar': [
    ['line', 21, 4, 14, 4],
    ['line', 10, 4, 3, 4],
    ['line', 21, 12, 12, 12],
    ['line', 8, 12, 3, 12],
    ['line', 21, 20, 16, 20],
    ['line', 12, 20, 3, 20],
    ['line', 14, 2, 14, 6],
    ['line', 8, 10, 8, 14],
    ['line', 16, 18, 16, 22],
  ],
  zoom: [
    ['circle', 11, 11, 7],
    ['line', 21, 21, 16.65, 16.65],
    ['line', 11, 8, 11, 14],
    ['line', 8, 11, 14, 11],
  ],
  dock: [
    ['rect', 3, 4, 18, 16, 2],
    ['line', 16, 4, 16, 20],
    ['line', 6, 12, 12.5, 12],
    ['path', 'm10 9.5 2.5 2.5-2.5 2.5'],
  ],
  'page-bars': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 3, 9, 21, 9],
    ['line', 9, 9, 9, 21],
  ],
  'external-window': [
    ['path', 'M15 3h6v6'],
    ['line', 10, 14, 21, 3],
    ['path', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'],
  ],
  'open-in-main': [
    ['path', 'M9 14 4 9l5-5'],
    ['path', 'M20 20v-7a4 4 0 0 0-4-4H4'],
  ],
  users: [
    ['path', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2'],
    ['circle', 9, 7, 4],
    ['path', 'M22 21v-2a4 4 0 0 0-3-3.87'],
    ['path', 'M16 3.13a4 4 0 0 1 0 7.75'],
  ],
  'check-circle': [
    ['circle', 12, 12, 9],
    ['path', 'm9 12 2 2 4-4'],
  ],
  'alert-circle': [
    ['circle', 12, 12, 9],
    ['line', 12, 8, 12, 12.5],
    ['filled-circle', 12, 16, 1.05],
  ],
  'folder-open': getBookmarkIconSvgShapes('folder'),
  'x-circle': [
    ['circle', 12, 12, 9],
    ['line', 15, 9, 9, 15],
    ['line', 9, 9, 15, 15],
  ],
  trash: [
    ['line', 3, 6, 21, 6],
    ['path', 'M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'],
    ['path', 'M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'],
    ['line', 10, 11, 10, 17],
    ['line', 14, 11, 14, 17],
  ],
  star: [
    ['path', 'M12 2.5 14.9 8.4l6.5.9-4.7 4.6 1.1 6.5L12 17.3 6.2 20.4l1.1-6.5-4.7-4.6 6.5-.9Z'],
  ],
  'star-off': [
    ['path', 'M8.34 8.34 2.6 9.3l4.7 4.6-1.1 6.5L12 17.3l5.8 3.1-.55-3.2'],
    ['path', 'M18.42 12.76 21.4 9.3l-6.5-.9L12 2.5l-1.44 2.92'],
    ['line', 2, 2, 22, 22],
  ],
  sparkles: getBookmarkIconSvgShapes('gacha'),
  settings: getBookmarkIconSvgShapes('settings'),
  'square-plus': [
    ['rect', 3, 3, 18, 18, 2],
    ['line', 8, 12, 16, 12],
    ['line', 12, 8, 12, 16],
  ],
  edit: [
    ['path', 'M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z'],
    ['line', 15, 5, 19, 9],
  ],
  'arrow-left-to-line': [
    ['line', 4, 5, 4, 19],
    ['path', 'm13 6-6 6 6 6'],
    ['line', 7, 12, 20, 12],
  ],
}

const QUICK_SITES_ACTION_ICON_SPECS: Record<
  QuickSitesMenuActionIcon,
  { readonly kind: ToolbarMenuIconKind; readonly tone?: MenuIconTone }
> = {
  'save-current': { kind: 'star' },
  'remove-current': { kind: 'star-off', tone: 'warning' },
  'fill-presets': { kind: 'sparkles' },
  manage: { kind: 'settings' },
}

const TOP_BOOKMARK_ACTION_ICON_SPECS: Record<
  TopBookmarkMenuActionIcon,
  { readonly kind: ToolbarMenuIconKind; readonly tone?: MenuIconTone }
> = {
  'open-in-companion': { kind: 'companion' },
  edit: { kind: 'edit' },
  'move-left': { kind: 'back' },
  'move-right': { kind: 'forward' },
  'move-start': { kind: 'arrow-left-to-line' },
  'remove-from-top-bar': { kind: 'x-circle', tone: 'warning' },
  'add-current': { kind: 'square-plus' },
  manage: { kind: 'customize-toolbar' },
  'top-chrome': { kind: 'top-chrome' },
}

const cachedProfileDotIcons = new Map<string, NativeImage>()
const MAX_CACHED_PROFILE_DOT_ICONS = 64

/**
 * Rasterizes a toolbar menu icon into a premultiplied BGRA bitmap suitable for
 * `nativeImage.createFromBitmap`. Exported for deterministic unit testing.
 */
export function rasterizeToolbarMenuIconToBgra(
  kind: ToolbarMenuIconKind,
  pixelSize: number,
  rgb: MenuIconRgb,
): Buffer {
  return rasterizeCompiledGeometryToBgra(
    compileMenuIconShapes(TOOLBAR_ICON_SHAPES[kind]),
    pixelSize,
    rgb,
  )
}

/**
 * Returns a cached, theme- and DPI-aware 1x/2x `NativeImage` for native toolbar popup menus.
 * On macOS, monochrome template icons adapt automatically to light/dark appearance and selection
 * highlights; on Windows, tone controls default vs active accent/warning/success tints.
 */
export function getToolbarMenuIcon(
  kind: ToolbarMenuIconKind,
  theme: AppTheme = 'light',
  options?: {
    tone?: MenuIconTone
    logicalSize?: number
  },
): NativeImage | undefined {
  return getCachedVectorMenuIcon(TOOLBAR_ICON_SHAPES[kind], theme, options)
}

/**
 * Returns a cached 1x/2x colored circular badge matching the profile dot on the top toolbar.
 */
export function getProfileDotMenuIcon(
  profileColor: string | null | undefined,
  theme: AppTheme = 'light',
  logicalSize = MENU_ICON_DEFAULT_LOGICAL_SIZE,
): NativeImage | undefined {
  const isMac = process.platform === 'darwin'
  const normalizedTheme = resolveMenuTheme(theme)
  const size =
    Number.isFinite(logicalSize) && logicalSize > 0
      ? Math.round(logicalSize)
      : MENU_ICON_DEFAULT_LOGICAL_SIZE
  const fillRgb = parseHexColorToRgb(profileColor)
  const colorKey = `${fillRgb[0]},${fillRgb[1]},${fillRgb[2]}`
  const cacheKey = `dot:${isMac ? 'mac' : normalizedTheme}:${size}:${colorKey}`
  const cached = cachedProfileDotIcons.get(cacheKey)
  if (cached) {
    return cached
  }
  const ringRgb: MenuIconRgb = isMac
    ? [128, 128, 128]
    : normalizedTheme === 'dark'
      ? [255, 255, 255]
      : [0, 0, 0]
  const ringOpacity = isMac ? 0.28 : normalizedTheme === 'dark' ? 0.28 : 0.16
  const icon = buildCompositeMenuNativeImage(
    (pixelSize) => rasterizeColorDotToBgra(pixelSize, fillRgb, ringRgb, ringOpacity),
    { logicalSize: size, isTemplate: false },
  )
  if (icon) {
    setBoundedCacheEntry(cachedProfileDotIcons, cacheKey, icon, MAX_CACHED_PROFILE_DOT_ICONS)
  }
  return icon
}

/** Maps a quick-sites action slot to its canonical toolbar menu icon kind and tone. */
export function resolveQuickSitesActionIconSpec(
  action: QuickSitesMenuActionIcon,
): { readonly kind: ToolbarMenuIconKind; readonly tone?: MenuIconTone } {
  return QUICK_SITES_ACTION_ICON_SPECS[action]
}

/** Maps a top-bookmark popup menu action slot to its canonical toolbar menu icon kind and tone. */
export function resolveTopBookmarkActionIconSpec(
  action: TopBookmarkMenuActionIcon,
): { readonly kind: ToolbarMenuIconKind; readonly tone?: MenuIconTone } {
  return TOP_BOOKMARK_ACTION_ICON_SPECS[action]
}

/**
 * Creates concise spread-ready icon helpers (`menuIcon` / `dotIcon` / `quickSitesActionIcon` /
 * `topBookmarkActionIcon`) scoped to a single menu popup's theme so callers don't repeat theme
 * normalization or null checks.
 */
export function createToolbarMenuIconHelpers(rawTheme?: string | null): {
  theme: AppTheme
  menuIcon: (kind: ToolbarMenuIconKind, tone?: MenuIconTone) => { icon?: NativeImage }
  dotIcon: (profileColor?: string | null) => { icon?: NativeImage }
  quickSitesActionIcon: (action: QuickSitesMenuActionIcon) => NativeImage | undefined
  topBookmarkActionIcon: (action: TopBookmarkMenuActionIcon) => NativeImage | undefined
} {
  const theme = resolveMenuTheme(rawTheme)
  return {
    theme,
    menuIcon: (kind, tone = 'default') => {
      const icon = getToolbarMenuIcon(kind, theme, { tone })
      return icon ? { icon } : {}
    },
    dotIcon: (profileColor) => {
      const icon = getProfileDotMenuIcon(profileColor, theme)
      return icon ? { icon } : {}
    },
    quickSitesActionIcon: (action) => {
      const spec = resolveQuickSitesActionIconSpec(action)
      return getToolbarMenuIcon(spec.kind, theme, { tone: spec.tone })
    },
    topBookmarkActionIcon: (action) => {
      const spec = resolveTopBookmarkActionIconSpec(action)
      return getToolbarMenuIcon(spec.kind, theme, { tone: spec.tone })
    },
  }
}

/** Lists all toolbar menu icon kinds (used in unit tests to guard every glyph). */
export const ALL_TOOLBAR_MENU_ICON_KINDS = Object.keys(
  TOOLBAR_ICON_SHAPES,
) as readonly ToolbarMenuIconKind[]

/** Clears the in-memory toolbar menu icon cache (used in unit tests). */
export function clearToolbarMenuIconCacheForTests(): void {
  cachedProfileDotIcons.clear()
  clearVectorMenuIconCacheForTests()
}
