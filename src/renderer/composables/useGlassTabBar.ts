import { nextTick, onBeforeUnmount, ref, watch, type Ref, type WatchSource } from 'vue'

export interface GlassTabIndicator {
  x: number
  width: number
  ready: boolean
  animate: boolean
}

export interface UseGlassTabBarOptions<T extends string> {
  activeId: Ref<T> | (() => T)
  animateDeps?: WatchSource<unknown>[]
}

/**
 * Shared state and pointer specular highlight for floating `.nav-glass` tab bars.
 *
 * Updates only CSS custom properties (`--specular-x/y/opacity`) batched per
 * animation frame so pointer movement never triggers Vue re-renders or layout.
 */
export function useGlassTabBar<T extends string>(options: UseGlassTabBarOptions<T>) {
  const navRef = ref<HTMLElement | null>(null)
  const buttonRefs: Partial<Record<T, HTMLButtonElement | null>> = {}
  const indicator = ref<GlassTabIndicator>({
    x: 0,
    width: 0,
    ready: false,
    animate: false,
  })

  let resizeObserver: ResizeObserver | null = null
  let specularFrame: number | null = null
  let specularPoint: { x: number; y: number } | null = null

  const getActiveId = (): T =>
    typeof options.activeId === 'function' ? options.activeId() : options.activeId.value

  function setButtonRef(id: T, el: unknown): void {
    buttonRefs[id] = el instanceof HTMLButtonElement ? el : null
  }

  function updateIndicator(animate: boolean): void {
    const nav = navRef.value
    const btn = buttonRefs[getActiveId()]
    if (!nav || !btn || btn.offsetWidth <= 0) {
      indicator.value = { x: 0, width: 0, ready: false, animate: false }
      return
    }
    const shouldAnimate = animate && indicator.value.ready
    indicator.value = {
      x: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
      animate: shouldAnimate,
    }
  }

  function onNavPointerMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') return
    if (
      typeof document !== 'undefined' &&
      document.documentElement.classList.contains('window-blurred')
    ) {
      return
    }
    specularPoint = { x: event.clientX, y: event.clientY }
    if (specularFrame !== null) return
    specularFrame = requestAnimationFrame(() => {
      specularFrame = null
      const nav = navRef.value
      const point = specularPoint
      if (!nav || !point) return
      const rect = nav.getBoundingClientRect()
      nav.style.setProperty('--specular-x', `${Math.round(point.x - rect.left)}px`)
      nav.style.setProperty('--specular-y', `${Math.round(point.y - rect.top)}px`)
      nav.style.setProperty('--specular-opacity', '1')
    })
  }

  function onNavPointerLeave(): void {
    specularPoint = null
    if (specularFrame !== null) {
      cancelAnimationFrame(specularFrame)
      specularFrame = null
    }
    navRef.value?.style.setProperty('--specular-opacity', '0')
  }

  function handleTablistKeydown(
    event: KeyboardEvent,
    orderedIds: readonly T[],
    onSelect: (id: T) => void,
  ): void {
    if (orderedIds.length === 0) return
    const currentIndex = orderedIds.indexOf(getActiveId())
    let nextIndex = -1
    if (event.key === 'ArrowRight') {
      nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % orderedIds.length
    } else if (event.key === 'ArrowLeft') {
      nextIndex = currentIndex < 0 ? orderedIds.length - 1 : (currentIndex - 1 + orderedIds.length) % orderedIds.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = orderedIds.length - 1
    } else {
      return
    }
    const nextId = orderedIds[nextIndex]
    if (!nextId) return
    event.preventDefault()
    onSelect(nextId)
    void nextTick(() => {
      buttonRefs[nextId]?.focus()
    })
  }

  watch(
    navRef,
    async (nav) => {
      resizeObserver?.disconnect()
      resizeObserver = null
      if (!nav) {
        indicator.value = { x: 0, width: 0, ready: false, animate: false }
        return
      }
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          updateIndicator(false)
        })
        resizeObserver.observe(nav)
      }
      await nextTick()
      updateIndicator(false)
    },
    { flush: 'post' },
  )

  const sources: WatchSource<unknown>[] = [
    getActiveId,
    ...(options.animateDeps ?? []),
  ]

  watch(
    sources,
    async () => {
      await nextTick()
      updateIndicator(true)
    },
    { flush: 'post' },
  )

  onBeforeUnmount(() => {
    if (specularFrame !== null) {
      cancelAnimationFrame(specularFrame)
      specularFrame = null
    }
    specularPoint = null
    resizeObserver?.disconnect()
    resizeObserver = null
  })

  return {
    navRef,
    buttonRefs,
    indicator,
    setButtonRef,
    updateIndicator,
    onNavPointerMove,
    onNavPointerLeave,
    handleTablistKeydown,
  }
}
