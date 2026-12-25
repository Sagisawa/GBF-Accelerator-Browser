const WINDOW_BLURRED_CLASS = 'window-blurred'

/**
 * Toggles `html.window-blurred` while the renderer window is unfocused or hidden
 * so CSS can suspend expensive `backdrop-filter` blur sampling and specular sweeps
 * while the user is actively interacting with the game window.
 */
export function installWindowFocusClass(
  doc: Document = document,
  win: Window = window,
): () => void {
  const root = doc.documentElement
  const sync = (): void => {
    const isHidden = doc.visibilityState === 'hidden'
    const isFocused = typeof doc.hasFocus === 'function' ? doc.hasFocus() : true
    root.classList.toggle(WINDOW_BLURRED_CLASS, isHidden || !isFocused)
  }

  const onBlur = (): void => {
    root.classList.add(WINDOW_BLURRED_CLASS)
  }

  const onFocus = (): void => {
    root.classList.toggle(WINDOW_BLURRED_CLASS, doc.visibilityState === 'hidden')
  }

  sync()
  win.addEventListener('blur', onBlur)
  win.addEventListener('focus', onFocus)
  doc.addEventListener('visibilitychange', sync)

  return () => {
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('focus', onFocus)
    doc.removeEventListener('visibilitychange', sync)
    root.classList.remove(WINDOW_BLURRED_CLASS)
  }
}
