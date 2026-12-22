// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachBookmarkOverlayMouseHandlers } from '@renderer/lib/bookmarkOverlayInput'

describe('bookmarkOverlayInput mouse interactions', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  function mountStrip(initialHoverBind: boolean) {
    document.body.innerHTML = `
      <div id="gbf-bookmark-lacia">
        <a class="bookmark-item-lacia" data-bookmark-index="0"><div><span>首页</span></div></a>
        <a class="bookmark-item-lacia" data-bookmark-index="1"><div><span>编成</span></div></a>
      </div>
    `
    const rootEl = document.getElementById('gbf-bookmark-lacia') as HTMLDivElement
    let hoverBindEnabled = initialHoverBind
    const activateIndex = vi.fn()
    const openInCompanion = vi.fn()
    const openContextMenu = vi.fn()
    const bindHoveredMouse = vi.fn()

    attachBookmarkOverlayMouseHandlers({
      rootEl,
      isHoverBindEnabled: () => hoverBindEnabled,
      activateIndex,
      openInCompanion,
      openContextMenu,
      bindHoveredMouse,
    })

    const links = Array.from(
      rootEl.querySelectorAll<HTMLAnchorElement>('a.bookmark-item-lacia[data-bookmark-index]'),
    )

    return {
      rootEl,
      links,
      setHoverBindEnabled: (next: boolean) => {
        hoverBindEnabled = next
      },
      activateIndex,
      openInCompanion,
      openContextMenu,
      bindHoveredMouse,
    }
  }

  it('preserves hover-bind middle-click when hoverBindEnabled is true and allows Ctrl/Cmd+click companion open', () => {
    const { links, activateIndex, openInCompanion, openContextMenu, bindHoveredMouse } =
      mountStrip(true)

    // Plain left click activates in place
    links[0]!.dispatchEvent(new MouseEvent('click', { button: 0, bubbles: true, cancelable: true }))
    expect(activateIndex).toHaveBeenCalledWith(0)
    expect(openInCompanion).not.toHaveBeenCalled()

    // Right click opens context menu with item index
    const ctxEvt = new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(ctxEvt)
    expect(ctxEvt.defaultPrevented).toBe(true)
    expect(openContextMenu).toHaveBeenCalledWith(1)

    // Middle-click with hoverBindEnabled=true keeps existing bindHoveredMouse behavior
    const midDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midDown)
    expect(midDown.defaultPrevented).toBe(true)
    expect(bindHoveredMouse).toHaveBeenCalledWith(1, '鼠标中键')

    const midAux = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midAux)
    expect(midAux.defaultPrevented).toBe(true)
    expect(openInCompanion).not.toHaveBeenCalled()

    // Ctrl+click and Cmd+click open in companion even while hoverBindEnabled=true
    activateIndex.mockClear()
    bindHoveredMouse.mockClear()
    links[1]!.dispatchEvent(
      new MouseEvent('click', { button: 0, ctrlKey: true, bubbles: true, cancelable: true }),
    )
    expect(openInCompanion).toHaveBeenCalledWith(1)
    expect(activateIndex).not.toHaveBeenCalled()
    expect(bindHoveredMouse).not.toHaveBeenCalled()

    openInCompanion.mockClear()
    links[0]!.dispatchEvent(
      new MouseEvent('click', { button: 0, metaKey: true, bubbles: true, cancelable: true }),
    )
    expect(openInCompanion).toHaveBeenCalledWith(0)
    expect(activateIndex).not.toHaveBeenCalled()
  })

  it('opens in companion on middle-click when hoverBindEnabled is false and suppresses autoscroll', () => {
    const { links, setHoverBindEnabled, openInCompanion, bindHoveredMouse } = mountStrip(true)
    setHoverBindEnabled(false)

    // Middle mousedown suppresses Chromium autoscroll without binding
    const midDown = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midDown)
    expect(midDown.defaultPrevented).toBe(true)
    expect(bindHoveredMouse).not.toHaveBeenCalled()

    // Middle auxclick opens in companion window
    const midAux = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
    links[1]!.dispatchEvent(midAux)
    expect(midAux.defaultPrevented).toBe(true)
    expect(openInCompanion).toHaveBeenCalledWith(1)

    // Mouse side buttons do not trigger companion open
    openInCompanion.mockClear()
    links[1]!.dispatchEvent(new MouseEvent('auxclick', { button: 3, bubbles: true, cancelable: true }))
    links[1]!.dispatchEvent(new MouseEvent('auxclick', { button: 4, bubbles: true, cancelable: true }))
    expect(openInCompanion).not.toHaveBeenCalled()
  })
})
