import type { NativeImage } from 'electron'
import {
  getBookmarkIconSvgShapes,
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import type { AppTheme } from '@shared/types'
import {
  buildCompositeMenuNativeImage,
  compileMenuIconShapes,
  MENU_ICON_DEFAULT_LOGICAL_SIZE,
  rasterizeCompiledGeometryToBgra,
  resolveMenuIconRgb,
  resolveMenuTheme,
  setBoundedCacheEntry,
  type CompiledMenuIconGeometry,
  type MenuIconRgb,
} from './menuIconRasterizer'

const compiledGeometryCache = new Map<BookmarkSemanticIconKind, CompiledMenuIconGeometry>()
const cachedMenuIcons = new Map<string, NativeImage>()
const MAX_CACHED_SEMANTIC_MENU_ICONS = 128

function compileIconGeometry(kind: BookmarkSemanticIconKind): CompiledMenuIconGeometry {
  const cached = compiledGeometryCache.get(kind)
  if (cached) return cached

  const compiled = compileMenuIconShapes(getBookmarkIconSvgShapes(kind))
  compiledGeometryCache.set(kind, compiled)
  return compiled
}

/**
 * Rasterizes a semantic bookmark icon into a premultiplied BGRA bitmap suitable for
 * `nativeImage.createFromBitmap`. Exported for deterministic unit testing in plain Node.
 */
export function rasterizeBookmarkIconToBgra(
  kind: BookmarkSemanticIconKind,
  pixelSize: number,
  rgb: MenuIconRgb,
): Buffer {
  return rasterizeCompiledGeometryToBgra(compileIconGeometry(kind), pixelSize, rgb)
}

function buildNativeMenuIcon(
  kind: BookmarkSemanticIconKind,
  theme: AppTheme,
  logicalSize: number,
): NativeImage | undefined {
  const isMac = process.platform === 'darwin'
  const rgb = resolveMenuIconRgb(theme, 'default', isMac)
  return buildCompositeMenuNativeImage(
    (pixelSize) => rasterizeBookmarkIconToBgra(kind, pixelSize, rgb),
    { logicalSize, isTemplate: isMac },
  )
}

/**
 * Returns a cached, theme-aware 1x/2x `NativeImage` for a bookmark's semantic icon
 * (matching `TopBookmarkIcon.vue`), for use in native Electron popup menus.
 */
export function getSemanticBookmarkMenuIcon(
  url: string,
  hasChildren: boolean,
  theme: AppTheme = 'light',
  logicalSize = MENU_ICON_DEFAULT_LOGICAL_SIZE,
): NativeImage | undefined {
  const kind = resolveBookmarkSemanticIconKind(url, hasChildren)
  const normalizedTheme = resolveMenuTheme(theme)
  const size =
    Number.isFinite(logicalSize) && logicalSize > 0
      ? Math.round(logicalSize)
      : MENU_ICON_DEFAULT_LOGICAL_SIZE
  const cacheKey = `${process.platform === 'darwin' ? 'mac' : normalizedTheme}:${size}:${kind}`
  const cached = cachedMenuIcons.get(cacheKey)
  if (cached) {
    return cached
  }
  const icon = buildNativeMenuIcon(kind, normalizedTheme, size)
  if (icon) {
    setBoundedCacheEntry(cachedMenuIcons, cacheKey, icon, MAX_CACHED_SEMANTIC_MENU_ICONS)
  }
  return icon
}

/** Clears the in-memory menu icon cache (used in unit tests). */
export function clearSemanticBookmarkMenuIconCacheForTests(): void {
  cachedMenuIcons.clear()
}
