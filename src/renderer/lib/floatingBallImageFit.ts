/**
 * Shared aspect-fitting helpers for opaque custom floating-ball images (JPEG).
 *
 * Sizing an opaque `<img>` tightly along its longest edge (`landscape`: `width: 100%; height: auto`,
 * `portrait`: `width: auto; height: 100%`) lets `border-radius` follow the actual 4 visible corners
 * of non-square JPEGs while still scaling up/down cleanly inside any square slot (16px..128px).
 */

export type OpaqueBallImageFit = 'landscape' | 'portrait'

export function resolveOpaqueBallImageFit(
  img: Pick<HTMLImageElement, 'naturalWidth' | 'naturalHeight'> | null | undefined,
): OpaqueBallImageFit | null {
  if (!img || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null
  return img.naturalHeight > img.naturalWidth ? 'portrait' : 'landscape'
}

export function applyOpaqueBallImageInlineFit(event: Event, isOpaque: boolean): void {
  if (!isOpaque) return
  const img = event.currentTarget as HTMLImageElement | null
  const fit = resolveOpaqueBallImageFit(img)
  if (!img || !fit) return
  if (fit === 'portrait') {
    img.style.width = 'auto'
    img.style.height = '100%'
  } else {
    img.style.width = '100%'
    img.style.height = 'auto'
  }
}
