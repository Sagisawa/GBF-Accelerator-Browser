import { describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import {
  computeWinMaximizeButtonRect,
  computeWinTopDragBand,
  queryWinWindowArranged,
  WinSnapMaximizeController,
  type WinSnapNativeEvent,
  type WinSnapNativeModule,
} from '../../src/main/winSnapHelper'

describe('winSnapHelper', () => {
  it('computes responsive Maximize button rects and disables on immersive/fullscreen/narrow windows', () => {
    expect(
      computeWinMaximizeButtonRect({
        contentWidth: 880,
        topBarHeight: 34,
        isFullScreen: false,
      }),
    ).toEqual({
      rightOffset: 30,
      top: 0,
      width: 30,
      height: 34,
      enabled: true,
    })

    expect(
      computeWinMaximizeButtonRect({
        contentWidth: 320,
        topBarHeight: 34,
        isFullScreen: false,
      }),
    ).toEqual({
      rightOffset: 30,
      top: 0,
      width: 30,
      height: 34,
      enabled: true,
    })

    expect(
      computeWinMaximizeButtonRect({
        contentWidth: 880,
        topBarHeight: 0,
        isFullScreen: false,
      }),
    ).toEqual({
      rightOffset: 0,
      top: 0,
      width: 0,
      height: 0,
      enabled: false,
    })

    expect(
      computeWinMaximizeButtonRect({
        contentWidth: 880,
        topBarHeight: 34,
        isFullScreen: true,
      }),
    ).toEqual({
      rightOffset: 0,
      top: 0,
      width: 0,
      height: 0,
      enabled: false,
    })

    expect(
      computeWinMaximizeButtonRect({
        contentWidth: 80,
        topBarHeight: 34,
        isFullScreen: false,
      }),
    ).toEqual({
      rightOffset: 0,
      top: 0,
      width: 0,
      height: 0,
      enabled: false,
    })
  })

  it('tracks hover/active/click transitions, deduplicates rect & state updates, and resets on immersive hide', () => {
    let nativeCallback: ((event: WinSnapNativeEvent) => void) | null = null
    const setRectCalls: Array<[number, number, number, number, boolean]> = []
    const detachCalls: number[] = []
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn((_hwnd, cb) => {
        nativeCallback = cb
        return true
      }),
      setMaximizeHitRect: vi.fn((_hwnd, rightOffset, top, width, height, enabled) => {
        setRectCalls.push([rightOffset, top, width, height, enabled])
        return true
      }),
      detachMaximizeHitTest: vi.fn(() => {
        detachCalls.push(1)
        return true
      }),
    }

    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => Buffer.alloc(8, 1),
    } as unknown as BaseWindow

    const stateEvents: Array<{ hovered: boolean; active: boolean }> = []
    const onClick = vi.fn()
    const ctrl = new WinSnapMaximizeController({ loadAddon: () => mockAddon })

    expect(
      ctrl.attach(fakeWin, {
        onHoverActiveChanged: (state) => stateEvents.push(state),
        onClick,
      }),
    ).toBe(true)
    expect(nativeCallback).not.toBeNull()

    ctrl.syncRect(fakeWin, { contentWidth: 800, topBarHeight: 34, isFullScreen: false })
    ctrl.syncRect(fakeWin, { contentWidth: 800, topBarHeight: 34, isFullScreen: false })
    expect(setRectCalls).toEqual([[30, 0, 30, 34, true]])

    nativeCallback!('hover-enter')
    nativeCallback!('hover-enter')
    nativeCallback!('press-down')
    nativeCallback!('press-up')
    nativeCallback!('click')
    nativeCallback!('hover-leave')

    expect(stateEvents).toEqual([
      { hovered: true, active: false },
      { hovered: true, active: true },
      { hovered: true, active: false },
      { hovered: false, active: false },
    ])
    expect(onClick).toHaveBeenCalledTimes(1)

    // Immersive hide disables hit rect and clears any active/hover state
    nativeCallback!('press-down')
    ctrl.syncRect(fakeWin, { contentWidth: 800, topBarHeight: 0, isFullScreen: false })
    expect(setRectCalls.at(-1)).toEqual([0, 0, 0, 0, false])
    expect(stateEvents.at(-1)).toEqual({ hovered: false, active: false })

    ctrl.detach(fakeWin)
    expect(detachCalls).toHaveLength(1)
  })

  it('degrades safely as a no-op when native addon is unavailable', () => {
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => Buffer.alloc(8, 1),
    } as unknown as BaseWindow

    const ctrl = new WinSnapMaximizeController({ loadAddon: () => null })
    expect(
      ctrl.attach(fakeWin, {
        onHoverActiveChanged: vi.fn(),
        onClick: vi.fn(),
      }),
    ).toBe(false)
    ctrl.syncRect(fakeWin, { contentWidth: 800, topBarHeight: 34, isFullScreen: false })
    ctrl.detach(fakeWin)
  })

  it('computes asymmetric top drag band rects and syncs/deduplicates setTopDragBand via WinSnapMaximizeController', () => {
    expect(
      computeWinTopDragBand({
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 216,
        enabled: true,
      }),
    ).toEqual({
      height: 12,
      leftMargin: 16,
      rightMargin: 216,
      enabled: true,
    })

    // Disables when margins leave zero or negative band width (e.g. narrow window + wide inline panel)
    expect(
      computeWinTopDragBand({
        contentWidth: 220,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 216,
        enabled: true,
      }),
    ).toEqual({
      height: 0,
      leftMargin: 0,
      rightMargin: 0,
      enabled: false,
    })

    expect(
      computeWinTopDragBand({
        contentWidth: 600,
        dragAreaHeight: 0,
        leftMargin: 16,
        rightMargin: 16,
        enabled: true,
      }),
    ).toEqual({
      height: 0,
      leftMargin: 0,
      rightMargin: 0,
      enabled: false,
    })

    const handle = Buffer.alloc(8, 3)
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => handle,
    } as unknown as BaseWindow

    const bandCalls: Array<[number, number, number, boolean]> = []
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      setTopDragBand: vi.fn((_hwnd, h, l, r, enabled) => {
        bandCalls.push([h, l, r, enabled])
        return true
      }),
    }

    const ctrl = new WinSnapMaximizeController({ loadAddon: () => mockAddon })
    expect(ctrl.isAttached()).toBe(false)
    expect(ctrl.supportsTopDragBand()).toBe(false)
    expect(
      ctrl.syncTopDragBand(fakeWin, {
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 16,
        enabled: true,
      }),
    ).toBe(false)

    ctrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(ctrl.isAttached()).toBe(true)
    expect(ctrl.supportsTopDragBand()).toBe(true)

    expect(
      ctrl.syncTopDragBand(fakeWin, {
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 216,
        enabled: true,
      }),
    ).toBe(true)
    // Duplicate sync is deduplicated
    expect(
      ctrl.syncTopDragBand(fakeWin, {
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 216,
        enabled: true,
      }),
    ).toBe(true)
    // Disabled band resets to zeroed args
    expect(
      ctrl.syncTopDragBand(fakeWin, {
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 16,
        enabled: false,
      }),
    ).toBe(true)

    expect(bandCalls).toEqual([
      [12, 16, 216, true],
      [0, 0, 0, false],
    ])

    ctrl.detach(fakeWin)
    expect(ctrl.isAttached()).toBe(false)

    // Older native binary without setTopDragBand returns false safely
    const legacyCtrl = new WinSnapMaximizeController({
      loadAddon: () => ({
        attachMaximizeHitTest: vi.fn(() => true),
        setMaximizeHitRect: vi.fn(() => true),
        detachMaximizeHitTest: vi.fn(() => true),
      }),
    })
    legacyCtrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(legacyCtrl.supportsTopDragBand()).toBe(false)
    expect(
      legacyCtrl.syncTopDragBand(fakeWin, {
        contentWidth: 600,
        dragAreaHeight: 12,
        leftMargin: 16,
        rightMargin: 16,
        enabled: true,
      }),
    ).toBe(false)
  })

  it('queries native Win32 IsWindowArranged and returns null safely when unavailable or invalid', () => {
    const fakeHandle = Buffer.alloc(8, 3)
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => fakeHandle,
    } as unknown as BaseWindow

    const makeAddon = (impl?: (hwnd: Buffer) => boolean | undefined): WinSnapNativeModule => ({
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      ...(impl ? { isWindowArranged: vi.fn(impl) } : {}),
    })

    expect(queryWinWindowArranged(fakeWin, { loadAddon: () => makeAddon(() => true) })).toBe(true)
    expect(queryWinWindowArranged(fakeWin, { loadAddon: () => makeAddon(() => false) })).toBe(false)
    expect(queryWinWindowArranged(fakeWin, { loadAddon: () => makeAddon(() => undefined) })).toBe(
      null,
    )
    expect(
      queryWinWindowArranged(fakeWin, {
        loadAddon: () =>
          makeAddon(() => {
            throw new Error('boom')
          }),
      }),
    ).toBe(null)
    // Legacy native binary without isWindowArranged export or missing addon returns null
    expect(queryWinWindowArranged(fakeWin, { loadAddon: () => makeAddon() })).toBe(null)
    expect(queryWinWindowArranged(fakeWin, { loadAddon: () => null })).toBe(null)
    expect(queryWinWindowArranged(null, { loadAddon: () => makeAddon(() => true) })).toBe(null)
    expect(
      queryWinWindowArranged(
        {
          isDestroyed: () => true,
          getNativeWindowHandle: () => fakeHandle,
        } as unknown as BaseWindow,
        { loadAddon: () => makeAddon(() => true) },
      ),
    ).toBe(null)
  })
})
