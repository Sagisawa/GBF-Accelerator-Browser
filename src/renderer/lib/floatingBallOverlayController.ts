import { formatBookmarkKeymapLabel } from '@shared/bookmarks'
import {
  clampFloatingBallDragPos,
  FLOATING_BALL_DRAG_THRESHOLD_PX,
  FLOATING_BALL_LONG_PRESS_MS,
  formatFloatingBallUrlLabel,
  getFloatingBallIconSvgShapes,
  hexToRgb,
  pixelPosToFloatingBallRatio,
  resolveFloatingBallSize,
  resolveFloatingBallVisual,
  sanitizeFloatingBallIconImage,
  type FloatingBallItem,
  type FloatingBallNativeDragEvent,
  type FloatingBallNavigateResult,
  type FloatingBallOverlaySnapshot,
  type FloatingBallPosition,
  type FloatingBallSaveResult,
  type FloatingBallVisual,
} from '@shared/floatingBall'
import { translate } from '@shared/i18n'
import { resolveOpaqueBallImageFit } from './floatingBallImageFit'
import {
  buildFloatingBallImageProgressPath,
  DEFAULT_BALL_PROGRESS_PATH,
  FALLBACK_IMAGE_PROGRESS_PATH,
  OPAQUE_JPEG_RADIUS_RATIO,
} from './floatingBallProgressPath'

export interface FloatingBallOverlayControllerDeps {
  rootEl: HTMLDivElement
  layerEl: HTMLDivElement
  toastEl: HTMLDivElement
  isDarwin: boolean
  saveCurrentUrl: (ballId: string) => Promise<FloatingBallSaveResult> | undefined
  navigateSaved: (ballId: string) => Promise<FloatingBallNavigateResult> | undefined
  commitPosition: (ballId: string, position: FloatingBallPosition) => void
  setInteractive: (interactive: boolean) => void
  setInteractionActive: (active: boolean) => void
  openContextMenu: (ballId: string) => void
  onInteractionStateChanged?: (active: boolean) => void
  onMissingIconImage?: () => void
  elementFromPoint?: (x: number, y: number) => Element | null
}

export interface FloatingBallOverlayController {
  applySnapshot: (snapshot: FloatingBallOverlaySnapshot) => void
  mergeIconImages: (iconImages?: Record<string, string>) => void
  handlePointerAt: (clientX: number, clientY: number, buttons?: number) => void
  handlePointerLeave: () => void
  handleBlurOrHidden: () => void
  handleNativeDrag: (ev: FloatingBallNativeDragEvent) => void
  handleWindowPointerMove: (e: PointerEvent) => void
  handleWindowPointerUp: (e: PointerEvent) => void
  handleWindowPointerCancel: (e: PointerEvent) => void
  isInteracting: () => boolean
  dispose: () => void
}

interface BallDomEntry {
  id: string
  btn: HTMLButtonElement
  progressSvg: SVGSVGElement
  progressTrack: SVGPathElement
  progressStroke: SVGPathElement
  progressKey: string
  contentSlot: HTMLDivElement
  imageEl: HTMLImageElement | null
  visualKey: string
  isImageVisual: boolean
  iconImageKey?: string
  isOpaqueImage: boolean
  isAnimatedImage: boolean
  item: FloatingBallItem
  pixelPos: { x: number; y: number }
}

interface BallContentNodeResult {
  node: HTMLDivElement
  imageEl: HTMLImageElement | null
}

const SVG_NS = 'http://www.w3.org/2000/svg'

function resolveProgressCacheKey(iconImageKey: string | undefined, visualKey: string): string {
  return iconImageKey ?? visualKey
}

function buildVisualKey(visual: FloatingBallVisual, iconImageKey?: string): string {
  if (visual.kind === 'image') {
    return iconImageKey ? `image:${iconImageKey}` : `image:${visual.imageUrl}`
  }
  if (visual.kind === 'text') return `text:${visual.isCompactTwoChar ? '2' : '1'}:${visual.text}`
  if (visual.kind === 'icon') return `icon:${visual.icon}`
  return 'default'
}

function createBallContentNode(visual: FloatingBallVisual): BallContentNodeResult {
  if (visual.kind === 'default') {
    const outerRing = document.createElement('div')
    outerRing.className = 'ios-ring-outer'
    const midRing = document.createElement('div')
    midRing.className = 'ios-ring-mid'
    const core = document.createElement('div')
    core.className = 'ios-core'
    midRing.appendChild(core)
    outerRing.appendChild(midRing)
    return { node: outerRing, imageEl: null }
  }

  if (visual.kind === 'image') {
    const frame = document.createElement('div')
    frame.className = 'ball-image-frame'
    const img = document.createElement('img')
    img.className = 'ball-image-el'
    img.alt = ''
    img.draggable = false
    if (visual.isOpaque) {
      img.dataset.opaque = 'true'
      const syncFit = () => {
        const fit = resolveOpaqueBallImageFit(img)
        if (fit) {
          img.dataset.fit = fit
        }
      }
      img.addEventListener('load', syncFit)
      img.src = visual.imageUrl
      if (img.complete) syncFit()
    } else {
      if (visual.isAnimated) {
        img.dataset.animated = 'true'
      }
      img.src = visual.imageUrl
    }
    frame.appendChild(img)
    return { node: frame, imageEl: img }
  }

  const plate = document.createElement('div')
  plate.className = 'ball-glyph-plate'

  if (visual.kind === 'text') {
    const span = document.createElement('span')
    span.className = 'ball-glyph-text'
    if (visual.isCompactTwoChar) {
      span.dataset.compact = 'true'
    }
    span.textContent = visual.text
    plate.appendChild(span)
    return { node: plate, imageEl: null }
  }

  const shapes = getFloatingBallIconSvgShapes(visual.icon)
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('class', 'ball-glyph-svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.9')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  if (shapes) {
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
        if (shape[5] !== undefined) {
          el.setAttribute('rx', String(shape[5]))
        }
        svg.appendChild(el)
      }
    }
  }
  plate.appendChild(svg)
  return { node: plate, imageEl: null }
}

export function createFloatingBallOverlayController(
  deps: FloatingBallOverlayControllerDeps,
): FloatingBallOverlayController {
  const { rootEl, layerEl, toastEl, isDarwin } = deps
  const resolveElementFromPoint =
    deps.elementFromPoint ?? ((x: number, y: number) => document.elementFromPoint(x, y))

  const ballEntries = new Map<string, BallDomEntry>()
  const imageCache = new Map<string, string>()
  const progressPathCache = new Map<string, string>()
  let currentSnapshot: FloatingBallOverlaySnapshot | null = null
  let layerVisible = false
  let lastInteractive = false
  let lastInteractionActive = false

  let activeBallId: string | null = null
  let activePointerId: number | null = null
  let isDragging = false
  let longPressFired = false
  let dragStartClientX = 0
  let dragStartClientY = 0
  let dragStartBallX = 0
  let dragStartBallY = 0
  let liveBallX = 0
  let liveBallY = 0
  let longPressStartMs = 0
  let longPressTimer: number | null = null
  let ringRafId: number | null = null

  function setInteractiveSafe(interactive: boolean): void {
    if (lastInteractive === interactive) return
    lastInteractive = interactive
    deps.setInteractive(interactive)
  }

  function setInteractionActiveSafe(active: boolean): void {
    if (lastInteractionActive === active) return
    lastInteractionActive = active
    deps.setInteractionActive(active)
    deps.onInteractionStateChanged?.(active)
  }

  function clearLongPressTimers(): void {
    if (longPressTimer !== null) {
      window.clearTimeout(longPressTimer)
      longPressTimer = null
    }
    if (ringRafId !== null) {
      window.cancelAnimationFrame(ringRafId)
      ringRafId = null
    }
    for (const entry of ballEntries.values()) {
      entry.btn.classList.remove('is-pressing')
      entry.progressStroke.style.strokeDashoffset = '100'
    }
  }

  function applyEntryTransform(entry: BallDomEntry): void {
    const isActive = activeBallId === entry.id
    const posX = isActive && isDragging ? liveBallX : entry.pixelPos.x
    const posY = isActive && isDragging ? liveBallY : entry.pixelPos.y
    const scale = entry.btn.classList.contains('is-pressing')
      ? ' scale(0.94)'
      : isActive && isDragging
        ? ' scale(1.04)'
        : ''
    entry.btn.style.transform = `translate3d(${posX}px, ${posY}px, 0)${scale}`
  }

  function hitTestBall(clientX: number, clientY: number): boolean {
    if (!layerVisible) return false
    const el = resolveElementFromPoint(clientX, clientY)
    return Boolean(el && el.closest && el.closest('.floating-ball-btn'))
  }

  function cancelActiveInteraction(clientX?: number, clientY?: number): void {
    const entry = activeBallId ? ballEntries.get(activeBallId) : undefined
    const pointerId = activePointerId
    activeBallId = null
    activePointerId = null
    isDragging = false
    longPressFired = false
    clearLongPressTimers()
    setInteractionActiveSafe(false)
    if (entry) {
      entry.btn.classList.remove('is-dragging')
      if (pointerId !== null) {
        try {
          if (entry.btn.hasPointerCapture(pointerId)) {
            entry.btn.releasePointerCapture(pointerId)
          }
        } catch {
          // Ignore release errors
        }
      }
      applyEntryTransform(entry)
    }
    setInteractiveSafe(
      layerVisible && clientX !== undefined && clientY !== undefined
        ? hitTestBall(clientX, clientY)
        : false,
    )
  }

  function updateRingAnimation(): void {
    if (!activeBallId || isDragging || longPressFired) {
      ringRafId = null
      return
    }
    const entry = ballEntries.get(activeBallId)
    if (!entry) {
      ringRafId = null
      return
    }
    const elapsed = performance.now() - longPressStartMs
    const progress = Math.min(1, Math.max(0, elapsed / FLOATING_BALL_LONG_PRESS_MS))
    entry.progressStroke.style.strokeDashoffset = String(100 * (1 - progress))
    if (progress < 1) {
      ringRafId = window.requestAnimationFrame(updateRingAnimation)
    } else {
      ringRafId = null
    }
  }

  function applyProgressShape(
    entry: BallDomEntry,
    viewBox: string,
    pathData: string,
    key: string,
  ): void {
    entry.progressSvg.setAttribute('viewBox', viewBox)
    entry.progressTrack.setAttribute('d', pathData)
    entry.progressStroke.setAttribute('d', pathData)
    entry.progressKey = key
  }

  function syncBallProgressShapeForPress(entry: BallDomEntry): void {
    if (!entry.isImageVisual) {
      if (entry.progressKey !== 'default') {
        applyProgressShape(entry, '0 0 46 46', DEFAULT_BALL_PROGRESS_PATH, 'default')
      }
      return
    }
    const cacheKey = resolveProgressCacheKey(entry.iconImageKey, entry.visualKey)
    if (entry.progressKey === cacheKey) return

    const cached = progressPathCache.get(cacheKey)
    if (cached) {
      applyProgressShape(entry, '0 0 100 100', cached, cacheKey)
      return
    }

    const img = entry.imageEl
    if (img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const computed = buildFloatingBallImageProgressPath(img, {
        isOpaque: entry.isOpaqueImage,
        isAnimated: entry.isAnimatedImage,
      })
      progressPathCache.set(cacheKey, computed)
      applyProgressShape(entry, '0 0 100 100', computed, cacheKey)
      return
    }

    applyProgressShape(entry, '0 0 100 100', FALLBACK_IMAGE_PROGRESS_PATH, '')
  }

  function handleBallPointerDown(ballId: string, e: PointerEvent): void {
    if (!layerVisible || e.button !== 0 || !currentSnapshot) return
    const entry = ballEntries.get(ballId)
    if (!entry) return
    e.preventDefault()

    activeBallId = ballId
    activePointerId = e.pointerId
    isDragging = false
    longPressFired = false
    dragStartClientX = e.clientX
    dragStartClientY = e.clientY
    dragStartBallX = entry.pixelPos.x
    dragStartBallY = entry.pixelPos.y
    liveBallX = dragStartBallX
    liveBallY = dragStartBallY
    entry.btn.classList.remove('is-dragging')

    setInteractiveSafe(true)
    setInteractionActiveSafe(true)
    try {
      entry.btn.setPointerCapture(e.pointerId)
    } catch {
      // Ignore pointer capture errors
    }

    clearLongPressTimers()
    syncBallProgressShapeForPress(entry)
    longPressStartMs = performance.now()
    entry.btn.classList.add('is-pressing')
    applyEntryTransform(entry)
    ringRafId = window.requestAnimationFrame(updateRingAnimation)

    longPressTimer = window.setTimeout(() => {
      longPressTimer = null
      if (activeBallId !== ballId || isDragging) return
      longPressFired = true
      clearLongPressTimers()
      applyEntryTransform(entry)
      void deps.saveCurrentUrl(ballId)
    }, FLOATING_BALL_LONG_PRESS_MS)
  }

  function updateDragMove(clientX: number, clientY: number): void {
    if (activeBallId === null || !currentSnapshot) return
    const entry = ballEntries.get(activeBallId)
    if (!entry) return

    const dx = clientX - dragStartClientX
    const dy = clientY - dragStartClientY

    if (!isDragging && !longPressFired && Math.hypot(dx, dy) > FLOATING_BALL_DRAG_THRESHOLD_PX) {
      isDragging = true
      clearLongPressTimers()
      entry.btn.classList.add('is-dragging')
      toastEl.classList.remove('is-visible')
    }

    if (isDragging) {
      const clamped = clampFloatingBallDragPos(
        dragStartBallX + dx,
        dragStartBallY + dy,
        {
          width: currentSnapshot.viewportWidth,
          height: currentSnapshot.viewportHeight,
        },
        resolveFloatingBallSize(entry.item.size),
        { startX: dragStartBallX },
      )
      liveBallX = clamped.x
      liveBallY = clamped.y
      applyEntryTransform(entry)
    }
  }

  function finishPointerInteraction(
    ballId: string,
    pointerId: number | null,
    clientX: number,
    clientY: number,
    canceled: boolean,
  ): void {
    if (
      activeBallId !== ballId ||
      (activePointerId !== null && pointerId !== null && pointerId !== activePointerId)
    ) {
      return
    }
    const entry = ballEntries.get(ballId)
    const wasDragging = isDragging
    const wasLongPress = longPressFired

    activeBallId = null
    activePointerId = null
    isDragging = false
    longPressFired = false
    clearLongPressTimers()
    setInteractionActiveSafe(false)
    entry?.btn.classList.remove('is-dragging')

    if (entry && pointerId !== null) {
      try {
        if (entry.btn.hasPointerCapture(pointerId)) {
          entry.btn.releasePointerCapture(pointerId)
        }
      } catch {
        // Ignore release errors
      }
    }

    if (wasDragging && !canceled && currentSnapshot && entry) {
      entry.pixelPos = { x: liveBallX, y: liveBallY }
      const nextRatio = pixelPosToFloatingBallRatio(
        {
          width: currentSnapshot.viewportWidth,
          height: currentSnapshot.viewportHeight,
        },
        liveBallX,
        liveBallY,
        resolveFloatingBallSize(entry.item.size),
      )
      deps.commitPosition(ballId, nextRatio)
    } else if (!canceled && !wasLongPress) {
      void deps.navigateSaved(ballId)
    }

    if (entry) {
      applyEntryTransform(entry)
    }
    setInteractiveSafe(layerVisible ? hitTestBall(clientX, clientY) : false)
  }

  function createBallDom(id: string): BallDomEntry {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'floating-ball-btn'
    btn.dataset.ballId = id
    btn.style.setProperty('--ball-opaque-radius-ratio', String(OPAQUE_JPEG_RADIUS_RATIO))

    const svg = document.createElementNS(SVG_NS, 'svg')
    svg.setAttribute('class', 'ball-progress-svg')
    svg.setAttribute('viewBox', '0 0 46 46')
    svg.setAttribute('aria-hidden', 'true')

    const track = document.createElementNS(SVG_NS, 'path')
    track.setAttribute('class', 'ball-progress-track')
    track.setAttribute('d', DEFAULT_BALL_PROGRESS_PATH)
    svg.appendChild(track)

    const stroke = document.createElementNS(SVG_NS, 'path')
    stroke.setAttribute('class', 'ball-progress-rect')
    stroke.setAttribute('d', DEFAULT_BALL_PROGRESS_PATH)
    stroke.setAttribute('pathLength', '100')
    svg.appendChild(stroke)

    const contentSlot = document.createElement('div')
    contentSlot.className = 'ball-content-slot'
    const initialContent = createBallContentNode({ kind: 'default' })
    contentSlot.appendChild(initialContent.node)

    btn.appendChild(contentSlot)
    btn.appendChild(svg)

    btn.addEventListener('pointerdown', (e) => handleBallPointerDown(id, e))
    btn.addEventListener('pointercancel', (e) => {
      if (isDarwin) return
      finishPointerInteraction(id, e.pointerId, e.clientX, e.clientY, true)
    })
    btn.addEventListener('lostpointercapture', (e) => {
      if (isDarwin) return
      if (activeBallId === id && (activePointerId === null || e.pointerId === activePointerId)) {
        finishPointerInteraction(id, e.pointerId, e.clientX, e.clientY, true)
      }
    })
    btn.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      if (isDragging) return
      clearLongPressTimers()
      activeBallId = null
      activePointerId = null
      setInteractionActiveSafe(false)
      deps.openContextMenu(id)
    })

    layerEl.appendChild(btn)

    return {
      id,
      btn,
      progressSvg: svg,
      progressTrack: track,
      progressStroke: stroke,
      progressKey: 'default',
      contentSlot,
      imageEl: initialContent.imageEl,
      visualKey: 'default',
      isImageVisual: false,
      isOpaqueImage: false,
      isAnimatedImage: false,
      item: {
        id,
        name: id,
        enabled: true,
        displayMode: 'overlay',
        color: '#64748b',
        opacity: 0.78,
        keymap: '',
        savedUrl: null,
        savedAt: null,
        position: { xRatio: 0.96, yRatio: 0.72 },
      },
      pixelPos: { x: 0, y: 0 },
    }
  }

  function renderToast(): void {
    if (!currentSnapshot || !layerVisible) {
      toastEl.classList.remove('is-visible')
      return
    }
    const feedback = currentSnapshot.feedback
    if (!feedback || isDragging) {
      toastEl.classList.remove('is-visible')
      return
    }

    const anchorEntry = ballEntries.get(feedback.ballId)
    if (!anchorEntry) {
      toastEl.classList.remove('is-visible')
      return
    }

    toastEl.textContent = feedback.text
    toastEl.dataset.kind = feedback.kind
    toastEl.classList.add('is-visible')

    const winW = currentSnapshot.viewportWidth || window.innerWidth || 480
    const winH = currentSnapshot.viewportHeight || window.innerHeight || 600
    const ballX = anchorEntry.pixelPos.x
    const ballY = anchorEntry.pixelPos.y
    const toastW = Math.min(winW - 12, toastEl.offsetWidth || 180)
    const toastH = toastEl.offsetHeight || 26

    const ballSize = resolveFloatingBallSize(anchorEntry.item.size)
    const centerX = ballX + Math.floor(ballSize / 2)
    const toastX = Math.max(6, Math.min(winW - toastW - 6, centerX - Math.floor(toastW / 2)))
    const placeAbove =
      ballY >= toastH + 12 || ballY + ballSize + toastH + 12 > winH
    const toastY = placeAbove
      ? Math.max(6, ballY - toastH - 8)
      : Math.min(winH - toastH - 6, ballY + ballSize + 8)

    toastEl.style.transform = `translate3d(${toastX}px, ${toastY}px, 0)`
  }

  function ingestIconImages(iconImages?: Record<string, string>): boolean {
    if (!iconImages || typeof iconImages !== 'object') return false
    let added = false
    for (const [key, rawUrl] of Object.entries(iconImages)) {
      if (!key) continue
      const clean = sanitizeFloatingBallIconImage(rawUrl)
      if (!clean) continue
      if (imageCache.get(key) !== clean) {
        imageCache.set(key, clean)
        added = true
      }
    }
    return added
  }

  function applySnapshot(snapshot: FloatingBallOverlaySnapshot): void {
    currentSnapshot = snapshot
    rootEl.dataset.theme = snapshot.theme
    ingestIconImages(snapshot.iconImages)

    if (snapshot.overlayVisible === false || snapshot.balls.length === 0) {
      layerVisible = false
      toastEl.classList.remove('is-visible')
      cancelActiveInteraction()
      rootEl.style.display = 'none'
      if (snapshot.overlayVisible !== false || snapshot.clearImageCache) {
        imageCache.clear()
        progressPathCache.clear()
      }
      return
    }

    layerVisible = true
    rootEl.style.display = ''
    const activeIds = new Set(snapshot.balls.map((b) => b.item.id))
    const activeImageKeys = new Set<string>()
    const activeProgressKeys = new Set<string>()
    let hasMissingImageKey = false

    for (const [id, entry] of ballEntries.entries()) {
      if (!activeIds.has(id)) {
        if (activeBallId === id) {
          clearLongPressTimers()
          activeBallId = null
          activePointerId = null
          isDragging = false
          longPressFired = false
          setInteractionActiveSafe(false)
        }
        entry.btn.remove()
        ballEntries.delete(id)
      }
    }

    for (const b of snapshot.balls) {
      let entry = ballEntries.get(b.item.id)
      if (!entry) {
        entry = createBallDom(b.item.id)
        ballEntries.set(b.item.id, entry)
      }
      entry.item = b.item
      entry.pixelPos = { ...b.pixelPos }

      const { r, g, b: blue } = hexToRgb(b.item.color)
      const ballSize = resolveFloatingBallSize(b.item.size)
      entry.btn.style.setProperty('--ball-r', String(r))
      entry.btn.style.setProperty('--ball-g', String(g))
      entry.btn.style.setProperty('--ball-b', String(blue))
      entry.btn.style.setProperty('--ball-alpha', String(b.item.opacity))
      entry.btn.style.setProperty('--ball-size', `${ballSize}px`)
      entry.btn.style.setProperty('--ball-size-px', String(ballSize))
      entry.btn.dataset.size = String(ballSize)
      entry.btn.dataset.saved = b.item.savedUrl ? 'true' : 'false'
      entry.btn.setAttribute('aria-label', b.item.name)

      let resolvedImageUrl: string | undefined
      if (b.iconImageKey) {
        activeImageKeys.add(b.iconImageKey)
        const cached = imageCache.get(b.iconImageKey)
        if (cached) {
          resolvedImageUrl = cached
        } else {
          hasMissingImageKey = true
        }
      }
      const visual = resolveFloatingBallVisual(b.item, resolvedImageUrl)
      const nextVisualKey = buildVisualKey(visual, b.iconImageKey)
      const progressCacheKey = resolveProgressCacheKey(b.iconImageKey, nextVisualKey)
      if (visual.kind === 'image') {
        activeProgressKeys.add(progressCacheKey)
      }
      entry.iconImageKey = b.iconImageKey
      entry.isImageVisual = visual.kind === 'image'
      entry.isOpaqueImage = visual.kind === 'image' && visual.isOpaque
      entry.isAnimatedImage = visual.kind === 'image' && visual.isAnimated
      if (entry.visualKey !== nextVisualKey) {
        entry.visualKey = nextVisualKey
        entry.btn.dataset.iconKind = visual.kind === 'icon' ? visual.icon : visual.kind
        const nextContent = createBallContentNode(visual)
        entry.imageEl = nextContent.imageEl
        entry.contentSlot.replaceChildren(nextContent.node)
        if (visual.kind !== 'image') {
          applyProgressShape(entry, '0 0 46 46', DEFAULT_BALL_PROGRESS_PATH, 'default')
        } else {
          const cachedPath = progressPathCache.get(progressCacheKey)
          if (cachedPath) {
            applyProgressShape(entry, '0 0 100 100', cachedPath, progressCacheKey)
          } else {
            applyProgressShape(entry, '0 0 100 100', FALLBACK_IMAGE_PROGRESS_PATH, '')
          }
        }
      } else if (!entry.btn.dataset.iconKind) {
        entry.btn.dataset.iconKind = visual.kind === 'icon' ? visual.icon : visual.kind
      }

      const target = formatFloatingBallUrlLabel(b.item.savedUrl)
      const baseTip = b.item.savedUrl
        ? translate(snapshot.language, 'settings.floatingBall.hoverSavedTip', {
            name: b.item.name,
            target,
          })
        : translate(snapshot.language, 'settings.floatingBall.hoverEmptyTip', {
            name: b.item.name,
          })
      const keymapLabel = b.item.keymap
        ? formatBookmarkKeymapLabel(b.item.keymap, snapshot.language)
        : ''
      entry.btn.title = keymapLabel
        ? translate(snapshot.language, 'settings.floatingBall.hoverWithShortcutTip', {
            tip: baseTip,
            shortcut: keymapLabel,
          })
        : baseTip

      applyEntryTransform(entry)
    }

    for (const key of imageCache.keys()) {
      if (!activeImageKeys.has(key)) {
        imageCache.delete(key)
      }
    }
    for (const key of progressPathCache.keys()) {
      if (!activeProgressKeys.has(key)) {
        progressPathCache.delete(key)
      }
    }

    renderToast()
    if (hasMissingImageKey) {
      deps.onMissingIconImage?.()
    }
  }

  function mergeIconImages(iconImages?: Record<string, string>): void {
    if (!currentSnapshot || !layerVisible || !iconImages) return
    const neededKeys = new Set<string>()
    for (const ball of currentSnapshot.balls) {
      if (ball.iconImageKey) {
        neededKeys.add(ball.iconImageKey)
      }
    }
    if (neededKeys.size === 0) return
    const filtered: Record<string, string> = {}
    let hasNeeded = false
    for (const [key, rawUrl] of Object.entries(iconImages)) {
      if (!neededKeys.has(key)) continue
      filtered[key] = rawUrl
      hasNeeded = true
    }
    if (!hasNeeded || !ingestIconImages(filtered)) return
    applySnapshot(currentSnapshot)
  }

  return {
    applySnapshot,
    mergeIconImages,
    handlePointerAt: (clientX, clientY, buttons = 0) => {
      if (!layerVisible) {
        if (activeBallId !== null || isDragging) {
          cancelActiveInteraction()
          return
        }
        setInteractiveSafe(false)
        return
      }
      if (activeBallId !== null) {
        if (!isDarwin && (buttons & 1) === 0) {
          cancelActiveInteraction(clientX, clientY)
          return
        }
        setInteractiveSafe(true)
        return
      }
      if (isDragging) {
        setInteractiveSafe(true)
        return
      }
      setInteractiveSafe(hitTestBall(clientX, clientY))
    },
    handlePointerLeave: () => {
      if (activeBallId === null && !isDragging) {
        setInteractiveSafe(false)
      }
    },
    handleBlurOrHidden: () => {
      if (activeBallId !== null || isDragging) {
        cancelActiveInteraction()
        return
      }
      setInteractiveSafe(false)
    },
    handleNativeDrag: (ev) => {
      if (activeBallId === null) return
      if (ev.type === 'move') {
        updateDragMove(ev.clientX, ev.clientY)
      } else if (ev.type === 'up') {
        finishPointerInteraction(activeBallId, activePointerId, ev.clientX, ev.clientY, false)
      }
    },
    handleWindowPointerMove: (e) => {
      if (activeBallId === null) return
      if (activePointerId !== null && e.pointerId !== activePointerId) return
      if (!isDarwin && e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        finishPointerInteraction(activeBallId, e.pointerId, e.clientX, e.clientY, true)
        return
      }
      updateDragMove(e.clientX, e.clientY)
    },
    handleWindowPointerUp: (e) => {
      if (activeBallId !== null) {
        finishPointerInteraction(activeBallId, e.pointerId, e.clientX, e.clientY, false)
      }
    },
    handleWindowPointerCancel: (e) => {
      if (isDarwin) return
      if (activeBallId !== null) {
        finishPointerInteraction(activeBallId, e.pointerId, e.clientX, e.clientY, true)
      }
    },
    isInteracting: () => activeBallId !== null || isDragging,
    dispose: () => {
      clearLongPressTimers()
      imageCache.clear()
      progressPathCache.clear()
      activeBallId = null
      activePointerId = null
      isDragging = false
      longPressFired = false
    },
  }
}
