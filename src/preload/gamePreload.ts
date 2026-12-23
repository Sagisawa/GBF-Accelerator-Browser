import { ipcRenderer } from 'electron'
import type { GamePageMetrics } from '@shared/types'

// Keep sandboxed preload strictly self-contained (zero cross-file runtime imports / chunks)
const GAME_METRICS_CHANNEL = 'game:metricsChanged'

/**
 * Strictly read-only, isolated-world geometry observer for GBF & Mobage layout containers.
 * Measures rendered DIP bounding boxes (compatible with mobage-menubar slide-menu and CSS zoom)
 * without mutating DOM nodes, styles, classes, or Main World globals.
 */
;(function initReadOnlyGeometryObserver(): void {
  const host = window.location?.hostname?.toLowerCase() ?? ''
  const protocol = window.location?.protocol ?? ''
  if (protocol !== 'https:' && protocol !== 'http:') {
    return
  }
  // Deliberately match only `steam.granbluefantasy.com` under `.granbluefantasy.com`
  // (aligned with `isGBFGameApiHost` / `isGBFGamePageHost`) so standalone non-game sites
  // such as `minigame.granbluefantasy.com` (which reuse `#mobage-game-container` with
  // centered responsive layouts) are never clipped as a Mobage/Steam game column.
  const isTargetDomain =
    host === 'granbluefantasy.jp' ||
    host.endsWith('.granbluefantasy.jp') ||
    host === 'steam.granbluefantasy.com' ||
    host === 'mbga.jp' ||
    host.endsWith('.mbga.jp') ||
    host === 'mobage.jp' ||
    host.endsWith('.mobage.jp')
  if (!isTargetDomain) {
    return
  }

  let lastMetrics: GamePageMetrics | null = null
  let scheduled = false
  let scheduledRafId: number | null = null
  let scheduledTimerId: number | null = null
  let observersSettled = false
  let headObserverSettled = false
  let bootstrapObserverSettled = false
  let bodyObserverAttached = false
  let headObserver: MutationObserver | null = null
  let bootstrapObserver: MutationObserver | null = null
  let modalCheckDirty = true
  let hasModalCandidates = false
  let cachedModalOverlay = false
  const observedAttrNodes = new WeakSet<Element>()
  const observedResizeNodes = new WeakSet<Element>()
  const activeObservers: MutationObserver[] = []
  const activeResizeObservers: ResizeObserver[] = []
  let settleTimers: number[] = []
  /**
   * Hard ceiling for the startup bootstrap observers. They are the only `subtree: true`
   * observers in this preload and must detach even when `load` never fires (a blocked
   * sub-resource can stall it indefinitely).
   */
  const BOOTSTRAP_FALLBACK_TIMEOUT_MS = 10_000
  /**
   * Confirmation window for an unstyled full-viewport block measurement (e.g. `#wrapper`
   * briefly spanning `1265px` before `width: 320px` CSS applies on `/maintenance` or cold
   * cache loads). Short enough that genuinely wide pages still expand promptly after `load`,
   * yet long enough to swallow sub-100ms FOUC / `load`-handler layout races.
   */
  const UNSTYLED_FULL_WIDTH_POST_LOAD_CONFIRM_MS = 150
  const UNSTYLED_FULL_WIDTH_PRE_LOAD_FALLBACK_MS = 1000
  const UNSTYLED_FULL_WIDTH_MARGIN_PX = 64
  const UNSTYLED_FULL_WIDTH_VIEWPORT_TOLERANCE_PX = 24
  let bootstrapFallbackTimerId: number | null = null
  let loadSettleTimerId: number | null = null
  let fullWidthConfirmTimerId: number | null = null
  let fullWidthConfirmMode: 'pre-load' | 'post-load' | null = null
  let fullWidthConfirmed = false

  function parseZoomValue(el: Element | null): number {
    if (!el) return 1
    const inlineZoom = (el as HTMLElement).style?.zoom
    const raw = inlineZoom || window.getComputedStyle(el).zoom
    const parsed = Number.parseFloat(raw)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1
  }

  function detectModalOverlay(container: Element | null, leftOffsetPx: number): boolean {
    if (document.querySelector('.__mobage_popup_wrapper') !== null) {
      hasModalCandidates = true
      return true
    }
    const body = document.body
    if (!body) {
      hasModalCandidates = false
      return false
    }
    let foundCandidate = false
    for (let i = 0; i < body.children.length; i++) {
      const child = body.children[i]
      if (
        !child ||
        child === container ||
        (container && child.contains(container)) ||
        child.tagName === 'SCRIPT' ||
        child.tagName === 'LINK' ||
        child.tagName === 'STYLE'
      ) {
        continue
      }
      const iframe = child.tagName === 'IFRAME' ? child : child.querySelector('iframe')
      if (!iframe) continue
      foundCandidate = true
      const childStyle = window.getComputedStyle(child)
      if (childStyle.display === 'none' || childStyle.visibility === 'hidden') {
        continue
      }
      const rect = iframe.getBoundingClientRect()
      // Exclude Mobage's narrow left sidebar if rendered via an iframe
      if (rect.left < leftOffsetPx && rect.width <= 80) {
        continue
      }
      if (rect.width > 120 && rect.height > 120) {
        hasModalCandidates = true
        return true
      }
    }
    hasModalCandidates = foundCandidate
    return false
  }

  function readMetrics(): { metrics: GamePageMetrics; hasMeasuredColumn: boolean } {
    const container =
      document.getElementById('mobage-game-container') ??
      document.getElementById('gree-game-container')
    const wrapper = document.getElementById('wrapper')
    const hasGameColumn = Boolean(container || wrapper)

    const containerZoom = container ? parseZoomValue(container) : 1
    const docZoom = document.documentElement ? parseZoomValue(document.documentElement) : 1
    const zoom = container ? (containerZoom !== 1 ? containerZoom : docZoom) : docZoom

    let leftOffsetPx = 0
    let gameWidthPx = 0
    const columnCandidates = [
      wrapper,
      document.getElementById('ready'),
      document.getElementById('loading'),
    ]
    let matchedColRect: DOMRect | null = null
    for (const candidate of columnCandidates) {
      if (!candidate) continue
      const rect = candidate.getBoundingClientRect()
      if (rect.width > 0) {
        matchedColRect = rect
        break
      }
    }

    if (matchedColRect) {
      leftOffsetPx = Math.max(0, Math.round(matchedColRect.left + window.scrollX))
      gameWidthPx = Math.round(matchedColRect.width)
    } else if (container) {
      const cRect = container.getBoundingClientRect()
      if (cRect.width > 0 || cRect.left > 0) {
        leftOffsetPx = Math.max(0, Math.round(cRect.left + window.scrollX))
      }
      gameWidthPx = Math.round(320 * zoom)
    }

    const hasMobageBar = leftOffsetPx > 0
    const submenu = document.getElementById('submenu')
    const hasSubmenu = Boolean(submenu && window.getComputedStyle(submenu).display !== 'none')
    const submenuOpen = Boolean(hasSubmenu && submenu?.classList.contains('open'))

    let submenuWidthPx = 0
    if (hasSubmenu && submenu) {
      const gameRight = leftOffsetPx + gameWidthPx
      if (submenuOpen) {
        const sRect = submenu.getBoundingClientRect()
        const measured = sRect.width > 0 ? Math.round(sRect.right + window.scrollX - gameRight) : 0
        submenuWidthPx = measured > 0 ? measured : Math.round(384 * zoom)
      } else {
        const navi = document.getElementById('cnt-submenu-navi-vertical')
        const nRect = navi?.getBoundingClientRect()
        const measured =
          nRect && nRect.width > 0 ? Math.round(nRect.right + window.scrollX - gameRight) : 0
        submenuWidthPx = measured > 0 ? measured : Math.round(64 * zoom)
      }
    }

    let hasModalOverlay = false
    if (hasGameColumn) {
      if (modalCheckDirty || hasModalCandidates || cachedModalOverlay) {
        cachedModalOverlay = detectModalOverlay(container, leftOffsetPx)
        modalCheckDirty = false
      }
      hasModalOverlay = cachedModalOverlay
    } else {
      cachedModalOverlay = false
      hasModalCandidates = false
      modalCheckDirty = true
    }

    const scrollX = Math.max(0, Math.round(window.scrollX || 0))
    return {
      hasMeasuredColumn: matchedColRect !== null,
      metrics: {
        hasGameColumn,
        hasMobageBar,
        leftOffsetPx,
        gameWidthPx,
        hasSubmenu,
        submenuOpen,
        submenuWidthPx,
        hasModalOverlay,
        zoom,
        scrollX,
      },
    }
  }

  function metricsEqual(a: GamePageMetrics | null, b: GamePageMetrics): boolean {
    if (!a) return false
    return (
      a.hasGameColumn === b.hasGameColumn &&
      a.hasMobageBar === b.hasMobageBar &&
      a.leftOffsetPx === b.leftOffsetPx &&
      a.gameWidthPx === b.gameWidthPx &&
      a.hasSubmenu === b.hasSubmenu &&
      a.submenuOpen === b.submenuOpen &&
      a.submenuWidthPx === b.submenuWidthPx &&
      a.hasModalOverlay === b.hasModalOverlay &&
      a.zoom === b.zoom &&
      (a.scrollX ?? 0) === (b.scrollX ?? 0)
    )
  }

  function getViewportWidthPx(): number {
    const docClientWidth =
      typeof document.documentElement?.clientWidth === 'number' &&
      Number.isFinite(document.documentElement.clientWidth)
        ? document.documentElement.clientWidth
        : 0
    const winInnerWidth =
      typeof window.innerWidth === 'number' && Number.isFinite(window.innerWidth)
        ? window.innerWidth
        : 0
    if (winInnerWidth > 0 && docClientWidth > 0) {
      return Math.abs(winInnerWidth - docClientWidth) <= 32 ? docClientWidth : winInnerWidth
    }
    return docClientWidth || winInnerWidth
  }

  function isLikelyUnstyledFullViewportColumn(
    metrics: GamePageMetrics,
    hasMeasuredColumn: boolean,
  ): boolean {
    if (!hasMeasuredColumn || !metrics.hasGameColumn || metrics.hasModalOverlay) {
      return false
    }
    const expectedBaseWidth = Math.round(320 * metrics.zoom)
    if (metrics.gameWidthPx <= expectedBaseWidth + UNSTYLED_FULL_WIDTH_MARGIN_PX) {
      return false
    }
    const viewportWidth = getViewportWidthPx()
    if (viewportWidth <= 0) {
      return false
    }
    return (
      metrics.leftOffsetPx + metrics.gameWidthPx >=
      viewportWidth - UNSTYLED_FULL_WIDTH_VIEWPORT_TOLERANCE_PX
    )
  }

  function resetFullWidthConfirm(): void {
    if (fullWidthConfirmTimerId !== null) {
      window.clearTimeout(fullWidthConfirmTimerId)
      fullWidthConfirmTimerId = null
    }
    fullWidthConfirmMode = null
    fullWidthConfirmed = false
  }

  function scheduleFullWidthConfirm(mode: 'pre-load' | 'post-load'): void {
    if (fullWidthConfirmTimerId !== null) {
      if (fullWidthConfirmMode === mode || fullWidthConfirmMode === 'post-load') {
        return
      }
      window.clearTimeout(fullWidthConfirmTimerId)
      fullWidthConfirmTimerId = null
    }
    fullWidthConfirmMode = mode
    const delayMs =
      mode === 'post-load'
        ? UNSTYLED_FULL_WIDTH_POST_LOAD_CONFIRM_MS
        : UNSTYLED_FULL_WIDTH_PRE_LOAD_FALLBACK_MS
    fullWidthConfirmTimerId = window.setTimeout(() => {
      fullWidthConfirmTimerId = null
      fullWidthConfirmMode = null
      fullWidthConfirmed = true
      scheduleSync()
    }, delayMs)
  }

  function emitIfChanged(): void {
    const { metrics, hasMeasuredColumn } = readMetrics()
    // Avoid emitting an unstyled 320px container fallback while HTML/CSS/scripts are still loading.
    if (
      document.readyState === 'loading' &&
      metrics.hasGameColumn &&
      !hasMeasuredColumn &&
      !metrics.hasModalOverlay
    ) {
      resetFullWidthConfirm()
      return
    }
    // Defer transient unstyled full-viewport block measurements until CSS/load scripts settle,
    // while still confirming genuinely full-width pages so they are never permanently clipped.
    if (isLikelyUnstyledFullViewportColumn(metrics, hasMeasuredColumn)) {
      if (!fullWidthConfirmed) {
        scheduleFullWidthConfirm(document.readyState === 'complete' ? 'post-load' : 'pre-load')
        return
      }
    } else {
      resetFullWidthConfirm()
    }
    if (metricsEqual(lastMetrics, metrics)) return
    lastMetrics = metrics
    ipcRenderer.send(GAME_METRICS_CHANNEL, metrics)
  }

  function flushSync(): void {
    scheduled = false
    scheduledRafId = null
    scheduledTimerId = null
    if (!observersSettled) {
      attachTargetedObservers()
    }
    emitIfChanged()
  }

  function scheduleSync(): void {
    if (scheduled) return
    scheduled = true
    if (typeof window.requestAnimationFrame === 'function' && !document.hidden) {
      scheduledRafId = window.requestAnimationFrame(flushSync)
    } else {
      scheduledTimerId = window.setTimeout(flushSync, 16)
    }
  }

  function observeAttributesOnce(el: Element | null): void {
    if (!el || observedAttrNodes.has(el)) return
    observedAttrNodes.add(el)
    const obs = new MutationObserver(() => scheduleSync())
    obs.observe(el, { attributes: true, attributeFilter: ['class', 'style'] })
    activeObservers.push(obs)
  }

  function observeResizeOnce(el: Element | null): void {
    if (!el || observedResizeNodes.has(el) || typeof ResizeObserver !== 'function') return
    observedResizeNodes.add(el)
    const ro = new ResizeObserver(() => scheduleSync())
    ro.observe(el)
    activeResizeObservers.push(ro)
  }

  function ensureBootstrapObserver(): void {
    if (bootstrapObserverSettled || bootstrapObserver || !document.documentElement) return
    const container =
      document.getElementById('mobage-game-container') ??
      document.getElementById('gree-game-container')
    const submenu = document.getElementById('submenu')
    if (container && submenu) {
      bootstrapObserverSettled = true
      return
    }
    bootstrapObserver = new MutationObserver(() => scheduleSync())
    bootstrapObserver.observe(document.documentElement, { childList: true, subtree: true })
  }

  function disconnectHeadObserver(): void {
    headObserverSettled = true
    if (headObserver) {
      headObserver.disconnect()
      headObserver = null
    }
  }

  /**
   * Idempotent escape hatch for the startup observers. Called by the 10s fallback, the
   * `load` +3s settle and `pagehide`, so a stalled `load` can never leave a
   * `subtree: true` observer attached to the game document.
   */
  function forceSettleStartupObservers(sync = true): void {
    if (bootstrapFallbackTimerId !== null) {
      window.clearTimeout(bootstrapFallbackTimerId)
      bootstrapFallbackTimerId = null
    }
    if (loadSettleTimerId !== null) {
      window.clearTimeout(loadSettleTimerId)
      loadSettleTimerId = null
    }
    bootstrapObserverSettled = true
    if (bootstrapObserver) {
      bootstrapObserver.disconnect()
      bootstrapObserver = null
    }
    disconnectHeadObserver()
    if (sync) {
      scheduleSync()
    }
  }

  function attachTargetedObservers(): void {
    if (!bodyObserverAttached && document.body) {
      bodyObserverAttached = true
      modalCheckDirty = true
      const bodyObs = new MutationObserver((mutations) => {
        for (let i = 0; i < mutations.length; i++) {
          if (mutations[i].type === 'childList') {
            modalCheckDirty = true
            break
          }
        }
        scheduleSync()
      })
      bodyObs.observe(document.body, {
        childList: true,
        attributes: true,
        attributeFilter: ['class', 'style'],
      })
      activeObservers.push(bodyObs)
    }

    const container =
      document.getElementById('mobage-game-container') ??
      document.getElementById('gree-game-container')
    const wrapper = document.getElementById('wrapper')

    let cur: Element | null = wrapper ?? container ?? document.documentElement
    while (cur) {
      observeAttributesOnce(cur)
      cur = cur.parentElement
    }

    observeResizeOnce(container)
    observeResizeOnce(wrapper)

    const submenu = document.getElementById('submenu')
    if (submenu) {
      observeAttributesOnce(submenu)
      observeResizeOnce(submenu)
    }
    observeAttributesOnce(document.getElementById('cnt-submenu-navi-vertical'))

    if (container && submenu) {
      observersSettled = Boolean(bodyObserverAttached && wrapper)
      // Startup observers are satisfied: also drop the 10s fallback and the load+3s settle
      // timers without calling scheduleSync() — callers already invoke emitIfChanged() next,
      // and re-scheduling inside flushSync() while !wrapper would spin a 60fps rAF loop.
      forceSettleStartupObservers(false)
    } else if (bootstrapObserverSettled && container && wrapper && bodyObserverAttached) {
      observersSettled = true
      forceSettleStartupObservers(false)
    } else {
      if (!headObserverSettled && !headObserver && document.head) {
        headObserver = new MutationObserver(() => scheduleSync())
        headObserver.observe(document.head, { childList: true })
      }
      observersSettled = false
      ensureBootstrapObserver()
    }
  }

  function clearSettleTimers(): void {
    for (const id of settleTimers) {
      window.clearTimeout(id)
    }
    settleTimers = []
  }

  function runSettleChecks(delays: readonly number[] = [60, 180, 400, 900, 2000]): void {
    clearSettleTimers()
    for (const delay of delays) {
      const id = window.setTimeout(() => scheduleSync(), delay)
      settleTimers.push(id)
    }
  }

  function onMotionEnd(event: Event): void {
    const wrapper = document.getElementById('wrapper')
    if (wrapper && event.target instanceof Node && wrapper.contains(event.target) && event.target !== wrapper) {
      return
    }
    scheduleSync()
  }

  document.addEventListener('transitionend', onMotionEnd, { capture: true, passive: true })
  document.addEventListener('animationend', onMotionEnd, { capture: true, passive: true })
  document.addEventListener(
    'visibilitychange',
    () => {
      if (!document.hidden) {
        if (scheduled && scheduledTimerId !== null) {
          window.clearTimeout(scheduledTimerId)
          scheduledTimerId = null
          scheduled = false
        }
        if (scheduledRafId === null) {
          scheduleSync()
        }
      }
    },
    { passive: true },
  )

  ensureBootstrapObserver()
  bootstrapFallbackTimerId = window.setTimeout(
    () => forceSettleStartupObservers(),
    BOOTSTRAP_FALLBACK_TIMEOUT_MS,
  )

  document.addEventListener('DOMContentLoaded', () => {
    observersSettled = false
    modalCheckDirty = true
    attachTargetedObservers()
    emitIfChanged()
    runSettleChecks()
  })
  window.addEventListener('load', () => {
    observersSettled = false
    modalCheckDirty = true
    attachTargetedObservers()
    emitIfChanged()
    runSettleChecks()
    if (loadSettleTimerId !== null) {
      window.clearTimeout(loadSettleTimerId)
    }
    loadSettleTimerId = window.setTimeout(() => {
      loadSettleTimerId = null
      forceSettleStartupObservers()
    }, 3000)
  })
  window.addEventListener('pagehide', (event) => {
    // bfcache keeps the page alive: tearing the observers down here would permanently break
    // geometry / modal detection after the user navigates back.
    if (event.persisted) return
    for (const obs of activeObservers) {
      obs.disconnect()
    }
    activeObservers.length = 0
    for (const ro of activeResizeObservers) {
      ro.disconnect()
    }
    activeResizeObservers.length = 0
    clearSettleTimers()
    resetFullWidthConfirm()
    forceSettleStartupObservers(false)
  })
  window.addEventListener('hashchange', () => {
    runSettleChecks(observersSettled ? [80, 300] : [60, 180, 400, 900, 2000])
  })
  window.addEventListener('resize', () => {
    scheduleSync()
  })
  window.addEventListener(
    'scroll',
    () => {
      scheduleSync()
    },
    { passive: true },
  )

  scheduleSync()
  runSettleChecks()
})()

/**
 * Strictly read-only, isolated-world right-button pointer observer for native shell mouse gestures.
 * Attaches move/up listeners only while the right mouse button is pressed; zero DOM/global mutations.
 */
;(function initReadOnlyMouseGestureListener(): void {
  const protocol = window.location?.protocol ?? ''
  if (protocol !== 'https:' && protocol !== 'http:') {
    return
  }

  const GESTURE_POINTER_CHANNEL = 'gesture:pointerEvent'
  const MOVE_THROTTLE_MS = 10
  let tracking = false
  let lastMoveSentAt = 0
  let pendingMoveTimer = 0

  function cleanupDragListeners(): void {
    tracking = false
    if (pendingMoveTimer) {
      window.clearTimeout(pendingMoveTimer)
      pendingMoveTimer = 0
    }
    window.removeEventListener('mousemove', onMouseMove, true)
    window.removeEventListener('mouseup', onMouseUp, true)
    window.removeEventListener('blur', onWindowBlur, true)
  }

  function flushPendingMove(): void {
    if (pendingMoveTimer) {
      window.clearTimeout(pendingMoveTimer)
      pendingMoveTimer = 0
    }
    if (!tracking) return
    lastMoveSentAt = performance.now()
    ipcRenderer.send(GESTURE_POINTER_CHANNEL, 'move')
  }

  function onMouseMove(event: MouseEvent): void {
    if (!event.isTrusted || !tracking) return
    if ((event.buttons & 2) === 0) {
      cleanupDragListeners()
      ipcRenderer.send(GESTURE_POINTER_CHANNEL, 'up')
      return
    }
    const now = performance.now()
    const elapsed = now - lastMoveSentAt
    if (elapsed >= MOVE_THROTTLE_MS) {
      flushPendingMove()
    } else if (!pendingMoveTimer) {
      pendingMoveTimer = window.setTimeout(flushPendingMove, MOVE_THROTTLE_MS - elapsed)
    }
  }

  function onMouseUp(event: MouseEvent): void {
    if (!event.isTrusted || !tracking) return
    if (event.button === 2 || (event.buttons & 2) === 0) {
      if (pendingMoveTimer) {
        flushPendingMove()
      }
      cleanupDragListeners()
      ipcRenderer.send(GESTURE_POINTER_CHANNEL, 'up')
    }
  }

  function onWindowBlur(event: FocusEvent): void {
    if (event.target !== window) return
    if (!tracking) return
    cleanupDragListeners()
    ipcRenderer.send(GESTURE_POINTER_CHANNEL, 'cancel')
  }

  window.addEventListener(
    'mousedown',
    (event: MouseEvent) => {
      if (!event.isTrusted) return
      if (event.button === 1 || event.button === 3 || event.button === 4) {
        ipcRenderer.send('bookmark:mouseInput', {
          button: event.button,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          metaKey: event.metaKey,
        })
        return
      }
      if (event.button !== 2) return
      cleanupDragListeners()
      tracking = true
      lastMoveSentAt = performance.now()
      window.addEventListener('mousemove', onMouseMove, { capture: true, passive: true })
      window.addEventListener('mouseup', onMouseUp, { capture: true, passive: true })
      window.addEventListener('blur', onWindowBlur, { capture: true, passive: true })
      ipcRenderer.send(GESTURE_POINTER_CHANNEL, 'down')
    },
    { capture: true, passive: true },
  )
})()

/**
 * Strictly read-only, isolated-world detector for a real (trusted) click on the empty raid ID input.
 * Only forwards a payload-free signal; the main process validates the URL and clipboard,
 * then issues the native paste edit command. Never touches DOM, styles or Main World globals.
 */
;(function initReadOnlyRaidIdInputClickListener(): void {
  const protocol = window.location?.protocol ?? ''
  if (protocol !== 'https:' && protocol !== 'http:') {
    return
  }

  const RAID_ID_CLICK_CHANNEL = 'game:raidIdInputClicked'
  const RAID_ID_HASH_PREFIX = '#quest/assist_entry_id'
  // GBF SP (GREE mobile UA) initially renders `<input class="frm-battle-key" type="password">`
  // to open an ASCII mobile keyboard, then flips it to `type="text"` 100ms after first focus
  // (`view/quest/assist_id.js` -> `changeInputType`). Gate `password` strictly to `.frm-battle-key`
  // so generic password fields stay excluded.
  const RAID_ID_INPUT_CLASS = 'frm-battle-key'
  const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'tel', 'email', 'url'])
  const MOUSEDOWN_FOCUS_WINDOW_MS = 150

  function isEmptyRaidIdInput(target: EventTarget | null): target is HTMLInputElement {
    if (!(target instanceof HTMLInputElement)) return false
    const inputType = (target.type || 'text').toLowerCase()
    const isAllowedType =
      TEXT_INPUT_TYPES.has(inputType) ||
      (inputType === 'password' && target.classList?.contains(RAID_ID_INPUT_CLASS) === true)
    if (!isAllowedType) return false
    return !target.disabled && !target.readOnly && target.value === ''
  }

  function isRaidIdPage(): boolean {
    return window.location.hash.startsWith(RAID_ID_HASH_PREFIX)
  }

  let pendingMouseDownInput: HTMLInputElement | null = null
  let pendingMouseDownAt = 0
  let sentForCurrentMouseDown = false

  function sendIfReady(target: EventTarget | null): boolean {
    if (!isRaidIdPage() || !isEmptyRaidIdInput(target)) return false
    if (document.activeElement !== target) return false
    sentForCurrentMouseDown = true
    pendingMouseDownInput = null
    ipcRenderer.send(RAID_ID_CLICK_CHANNEL)
    return true
  }

  // Trigger as early as mouse-down once the empty raid input receives focus,
  // shaving 60-120ms off mouse press-to-release while still gating on trusted hardware input.
  window.addEventListener(
    'mousedown',
    (event: MouseEvent) => {
      if (!event.isTrusted || event.button !== 0) return
      if (!isRaidIdPage()) return
      if (!isEmptyRaidIdInput(event.target)) {
        pendingMouseDownInput = null
        sentForCurrentMouseDown = false
        return
      }
      const target = event.target
      pendingMouseDownInput = target
      pendingMouseDownAt = Date.now()
      sentForCurrentMouseDown = false
      if (document.activeElement === target) {
        queueMicrotask(() => {
          if (!sentForCurrentMouseDown && pendingMouseDownInput === target) {
            sendIfReady(target)
          }
        })
      }
    },
    { capture: true, passive: true },
  )

  window.addEventListener(
    'focus',
    (event: FocusEvent) => {
      if (sentForCurrentMouseDown) return
      const target = event.target
      if (!target || target !== pendingMouseDownInput) return
      if (Date.now() - pendingMouseDownAt > MOUSEDOWN_FOCUS_WINDOW_MS) {
        pendingMouseDownInput = null
        return
      }
      sendIfReady(target)
    },
    { capture: true, passive: true },
  )

  window.addEventListener(
    'mouseup',
    () => {
      // Clear pending focus arming after button release; click fallback handles any late focus.
      if (sentForCurrentMouseDown) {
        pendingMouseDownInput = null
      }
    },
    { capture: true, passive: true },
  )

  window.addEventListener(
    'click',
    (event: MouseEvent) => {
      const alreadySent = sentForCurrentMouseDown
      sentForCurrentMouseDown = false
      pendingMouseDownInput = null
      if (alreadySent) return
      // Hardware input only: scripted/synthetic clicks are ignored.
      if (!event.isTrusted || event.button !== 0) return
      sendIfReady(event.target)
    },
    { capture: true, passive: true },
  )
})()

/**
 * Strictly read-only, isolated-world input focus tracker so main-process bookmark
 * shortcuts yield cleanly while the user is typing in an input or textarea.
 */
;(function initReadOnlyInputFocusTracker(): void {
  const protocol = window.location?.protocol ?? ''
  if (protocol !== 'https:' && protocol !== 'http:') {
    return
  }

  const INPUT_FOCUS_CHANNEL = 'game:inputFocusChanged'
  const NON_TEXT_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'color',
    'file',
    'hidden',
    'image',
    'radio',
    'range',
    'reset',
    'submit',
  ])

  let lastFocused = false

  function isTextInputElement(el: Element | null): boolean {
    if (!el) return false
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
      return true
    }
    if (el instanceof HTMLInputElement) {
      return !NON_TEXT_INPUT_TYPES.has((el.type || 'text').toLowerCase())
    }
    return (el as HTMLElement).isContentEditable === true
  }

  function syncFocusState(): void {
    const next = isTextInputElement(document.activeElement)
    if (next !== lastFocused) {
      lastFocused = next
      ipcRenderer.send(INPUT_FOCUS_CHANNEL, next)
    }
  }

  window.addEventListener('focusin', syncFocusState, { capture: true, passive: true })
  window.addEventListener('focus', syncFocusState, { capture: true, passive: true })
  window.addEventListener(
    'focusout',
    () => {
      window.setTimeout(syncFocusState, 0)
    },
    { capture: true, passive: true },
  )
  window.addEventListener(
    'blur',
    () => {
      if (lastFocused) {
        lastFocused = false
        ipcRenderer.send(INPUT_FOCUS_CHANNEL, false)
      }
    },
    { capture: true, passive: true },
  )
})()
