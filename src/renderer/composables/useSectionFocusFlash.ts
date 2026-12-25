import { onBeforeUnmount } from 'vue'

export const SECTION_FOCUS_FLASH_CLASS = 'section-focus-flash'
export const DEFAULT_SECTION_FOCUS_FLASH_MS = 1600

/**
 * Applies a transient focus-highlight animation class to a target element,
 * restarting the animation on re-trigger and cleaning up automatically on unmount.
 */
export function useSectionFocusFlash(durationMs = DEFAULT_SECTION_FOCUS_FLASH_MS) {
  let timer: ReturnType<typeof setTimeout> | null = null
  let activeTarget: HTMLElement | null = null

  function clear(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (activeTarget) {
      activeTarget.classList.remove(SECTION_FOCUS_FLASH_CLASS)
      activeTarget = null
    }
  }

  function flash(target: HTMLElement | null | undefined): void {
    if (!target) return
    const isRetriggerSameTarget =
      activeTarget === target || target.classList.contains(SECTION_FOCUS_FLASH_CLASS)
    clear()
    if (isRetriggerSameTarget) {
      // Force layout reflow only when restarting an in-progress animation on the same node.
      void target.offsetWidth
    }
    target.classList.add(SECTION_FOCUS_FLASH_CLASS)
    activeTarget = target
    timer = setTimeout(() => {
      target.classList.remove(SECTION_FOCUS_FLASH_CLASS)
      timer = null
      activeTarget = null
    }, durationMs)
  }

  onBeforeUnmount(clear)

  return { flash, clear }
}
