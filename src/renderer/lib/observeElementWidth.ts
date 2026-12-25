/**
 * Observes an element's layout width without forcing synchronous `clientWidth` reads inside
 * `ResizeObserver` callbacks, and notifies `onWidth` only when the rounded width changes.
 */
export function observeElementWidth(
  el: HTMLElement,
  onWidth: (width: number) => void,
): () => void {
  let lastWidth = Math.round(el.clientWidth)
  onWidth(lastWidth)
  if (typeof ResizeObserver === 'undefined') {
    return () => {}
  }

  const observer = new ResizeObserver((entries) => {
    const entry = entries[0]
    const boxWidth = entry?.borderBoxSize?.[0]?.inlineSize
    const contentWidth = entry?.contentRect?.width
    const measured =
      typeof boxWidth === 'number' && Number.isFinite(boxWidth) && boxWidth > 0
        ? boxWidth
        : typeof contentWidth === 'number' && Number.isFinite(contentWidth) && contentWidth > 0
          ? contentWidth
          : el.clientWidth
    const nextWidth = Math.round(measured)
    if (nextWidth !== lastWidth) {
      lastWidth = nextWidth
      onWidth(nextWidth)
    }
  })

  observer.observe(el)
  return () => {
    observer.disconnect()
  }
}
