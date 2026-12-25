import type { NativeImage } from 'electron'
import {
  getBookmarkIconSvgShapes,
  resolveBookmarkSemanticIconKind,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'
import type { AppTheme } from '@shared/types'
import {
  clearVectorMenuIconCacheForTests,
  compileMenuIconShapes,
  getCachedVectorMenuIcon,
  MENU_ICON_DEFAULT_LOGICAL_SIZE,
  rasterizeCompiledGeometryToBgra,
  type MenuIconRgb,
} from './menuIconRasterizer'

/**
 * Rasterizes a semantic bookmark icon into a premultiplied BGRA bitmap suitable for
 * `nativeImage.createFromBitmap`. Exported for deterministic unit testing in plain Node.
 */
export function rasterizeBookmarkIconToBgra(
  kind: BookmarkSemanticIconKind,
  pixelSize: number,
  rgb: MenuIconRgb,
): Buffer {
  return rasterizeCompiledGeometryToBgra(
    compileMenuIconShapes(getBookmarkIconSvgShapes(kind)),
    pixelSize,
    rgb,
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
  return getCachedVectorMenuIcon(getBookmarkIconSvgShapes(kind), theme, { logicalSize })
}

/** Clears the in-memory menu icon cache (used in unit tests). */
export function clearSemanticBookmarkMenuIconCacheForTests(): void {
  clearVectorMenuIconCacheForTests()
}
