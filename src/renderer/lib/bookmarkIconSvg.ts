import {
  getBookmarkIconSvgShapes,
  resolveBookmarkSemanticIconKind,
  type BookmarkIconSvgShape,
  type BookmarkSemanticIconKind,
} from '@shared/bookmarkIcons'

export {
  getBookmarkIconSvgShapes,
  resolveBookmarkSemanticIconKind,
  type BookmarkIconSvgShape,
  type BookmarkSemanticIconKind,
}

const SVG_NS = 'http://www.w3.org/2000/svg'

export function createBookmarkIconSvg(kind: BookmarkSemanticIconKind): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '2')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('class', 'bookmark-icon')
  svg.dataset.iconKind = kind

  const shapes = getBookmarkIconSvgShapes(kind)
  for (const shape of shapes) {
    if (shape[0] === 'path') {
      const el = document.createElementNS(SVG_NS, 'path')
      el.setAttribute('d', shape[1])
      svg.appendChild(el)
    } else if (shape[0] === 'circle') {
      const el = document.createElementNS(SVG_NS, 'circle')
      el.setAttribute('cx', String(shape[1]))
      el.setAttribute('cy', String(shape[2]))
      el.setAttribute('r', String(shape[3]))
      svg.appendChild(el)
    } else if (shape[0] === 'rect') {
      const el = document.createElementNS(SVG_NS, 'rect')
      el.setAttribute('x', String(shape[1]))
      el.setAttribute('y', String(shape[2]))
      el.setAttribute('width', String(shape[3]))
      el.setAttribute('height', String(shape[4]))
      if (shape[5] !== undefined) el.setAttribute('rx', String(shape[5]))
      svg.appendChild(el)
    }
  }
  return svg
}
