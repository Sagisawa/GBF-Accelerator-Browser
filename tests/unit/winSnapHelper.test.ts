import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import {
  computeWinMaximizeButtonRect,
  computeWinTopDragBand,
  moveWinWindowByDelta,
  performWinWindowDrag,
  queryWinSecondaryMouseButtonPressed,
  queryWinShiftKeyPressed,
  queryWinWindowArranged,
  queryWinWindowFrameInsets,
  registerWinCursorMoveListener,
  WinSnapMaximizeController,
  type WinNativeWindowFrameBounds,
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

  it('hands off native window drag via performWinWindowDrag and forwards native-drag-end callbacks', () => {
    const fakeHandle = Buffer.alloc(8, 7)
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => fakeHandle,
    } as unknown as BaseWindow

    let nativeCallback: ((event: WinSnapNativeEvent) => void) | null = null
    const performDragSpy = vi.fn(() => true)
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn((_hwnd, cb) => {
        nativeCallback = cb
        return true
      }),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      performWindowDrag: performDragSpy,
    }

    const onNativeDragEnded = vi.fn()
    const ctrl = new WinSnapMaximizeController({ loadAddon: () => mockAddon })
    expect(
      ctrl.attach(fakeWin, {
        onHoverActiveChanged: vi.fn(),
        onClick: vi.fn(),
        onNativeDragEnded,
      }),
    ).toBe(true)

    expect(performWinWindowDrag(fakeWin, { loadAddon: () => mockAddon })).toBe(true)
    expect(performDragSpy).toHaveBeenCalledWith(fakeHandle)

    nativeCallback!('native-drag-end')
    expect(onNativeDragEnded).toHaveBeenCalledTimes(1)

    // Degrades safely to false when unavailable, throwing, or destroyed
    expect(
      performWinWindowDrag(fakeWin, {
        loadAddon: () => ({
          ...mockAddon,
          performWindowDrag: vi.fn(() => {
            throw new Error('drag failed')
          }),
        }),
      }),
    ).toBe(false)
    expect(
      performWinWindowDrag(fakeWin, {
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
        }),
      }),
    ).toBe(false)
    expect(performWinWindowDrag(null, { loadAddon: () => mockAddon })).toBe(false)
    expect(
      performWinWindowDrag(
        {
          isDestroyed: () => true,
          getNativeWindowHandle: () => fakeHandle,
        } as unknown as BaseWindow,
        { loadAddon: () => mockAddon },
      ),
    ).toBe(false)

    ctrl.detach(fakeWin)
  })

  it('ref-counts native Win32 cursor watch per window, isolates listener errors, and detaches on last unsubscribe or close', () => {
    const makeFakeWin = () => {
      const ee = new EventEmitter()
      let destroyed = false
      const handle = Buffer.alloc(8, 9)
      return Object.assign(ee, {
        handle,
        isDestroyed: () => destroyed,
        getNativeWindowHandle: () => handle,
        markClosed: () => {
          destroyed = true
          ee.emit('closed')
        },
      })
    }

    let nativeCursorCb: (() => void) | null = null
    const attachSpy = vi.fn((_hwnd: Buffer, cb: () => void) => {
      nativeCursorCb = cb
      return true
    })
    const detachSpy = vi.fn(() => true)
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      attachCursorWatch: attachSpy,
      detachCursorWatch: detachSpy,
    }

    const win1 = makeFakeWin()
    const listenerA = vi.fn(() => {
      throw new Error('listener A failed')
    })
    const listenerB = vi.fn()

    const unsubA = registerWinCursorMoveListener(win1 as unknown as BaseWindow, listenerA, {
      loadAddon: () => mockAddon,
    })
    const unsubB = registerWinCursorMoveListener(win1 as unknown as BaseWindow, listenerB, {
      loadAddon: () => mockAddon,
    })
    expect(unsubA).not.toBeNull()
    expect(unsubB).not.toBeNull()
    expect(attachSpy).toHaveBeenCalledTimes(1)
    expect(detachSpy).not.toHaveBeenCalled()

    nativeCursorCb!()
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).toHaveBeenCalledTimes(1)

    // Unsubscribing first listener keeps native watch active for second listener
    unsubA!()
    unsubA!()
    expect(detachSpy).not.toHaveBeenCalled()
    nativeCursorCb!()
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerB).toHaveBeenCalledTimes(2)

    // Unsubscribing final listener detaches once (idempotent on repeat calls)
    unsubB!()
    unsubB!()
    expect(detachSpy).toHaveBeenCalledTimes(1)
    expect(detachSpy).toHaveBeenCalledWith(win1.handle)

    // Closing a window auto-detaches remaining subscribers
    attachSpy.mockClear()
    detachSpy.mockClear()
    const win2 = makeFakeWin()
    const unsub2 = registerWinCursorMoveListener(win2 as unknown as BaseWindow, vi.fn(), {
      loadAddon: () => mockAddon,
    })
    expect(unsub2).not.toBeNull()
    expect(attachSpy).toHaveBeenCalledTimes(1)
    win2.markClosed()
    expect(detachSpy).toHaveBeenCalledTimes(1)
    unsub2!()
    expect(detachSpy).toHaveBeenCalledTimes(1)

    // Returns null safely when addon/export unavailable or attach fails
    const win3 = makeFakeWin()
    expect(
      registerWinCursorMoveListener(win3 as unknown as BaseWindow, vi.fn(), {
        loadAddon: () => null,
      }),
    ).toBeNull()
    expect(
      registerWinCursorMoveListener(win3 as unknown as BaseWindow, vi.fn(), {
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
        }),
      }),
    ).toBeNull()
    expect(
      registerWinCursorMoveListener(win3 as unknown as BaseWindow, vi.fn(), {
        loadAddon: () => ({
          ...mockAddon,
          attachCursorWatch: vi.fn(() => false),
        }),
      }),
    ).toBeNull()
  })

  it('computes native DWM frame insets relative to Electron bounds across hidden-titlebar, native-frame, DPI changes, and lag fallback', () => {
    const makeFakeWin = () => {
      const ee = new EventEmitter()
      let destroyed = false
      let visible = true
      let minimized = false
      let maximized = false
      const handle = Buffer.alloc(8, 5)
      return Object.assign(ee, {
        handle,
        isDestroyed: () => destroyed,
        isVisible: () => visible,
        isMinimized: () => minimized,
        isMaximized: () => maximized,
        getNativeWindowHandle: () => handle,
        setVisible: (v: boolean) => {
          visible = v
        },
        setMinimized: (v: boolean) => {
          minimized = v
        },
        setMaximized: (v: boolean) => {
          maximized = v
        },
        markClosed: () => {
          destroyed = true
          ee.emit('closed')
        },
      })
    }

    // Case 1: Electron `titleBarStyle: 'hidden'` on Win11 (Electron getBounds() already stripped the 8px non-client frame,
    // so extRect sits 1px OUTSIDE electronBoundsPhys while GetWindowRect sits 8px outside) -> insets MUST be 0 (no double-subtract!).
    let rawResult: WinNativeWindowFrameBounds | undefined = {
      winLeft: 1273,
      winTop: 0,
      winRight: 2567,
      winBottom: 1399,
      extLeft: 1280,
      extTop: 0,
      extRight: 2560,
      extBottom: 1392,
      dpi: 96,
      isZoomed: false,
    }
    const getBoundsSpy = vi.fn(() => rawResult)
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      getWindowFrameBounds: getBoundsSpy,
    }

    const hiddenTitleWin = makeFakeWin()
    expect(
      queryWinWindowFrameInsets(
        hiddenTitleWin as unknown as BaseWindow,
        { x: 1281, y: 0, width: 1278, height: 1391 },
        { loadAddon: () => mockAddon },
      ),
    ).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      dpi: 96,
      isZoomed: false,
    })

    // Case 2: Standard native-frame window (e.g. Tarou popup, electronBounds === GetWindowRect) at 100% DPI -> 7px invisible DWM border
    const nativeFrameWin = makeFakeWin()
    rawResult = {
      winLeft: 100,
      winTop: 100,
      winRight: 500,
      winBottom: 700,
      extLeft: 107,
      extTop: 100,
      extRight: 493,
      extBottom: 693,
      dpi: 96,
      isZoomed: false,
    }
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 100, y: 100, width: 400, height: 600 },
        { loadAddon: () => mockAddon },
      ),
    ).toEqual({
      left: 7,
      top: 0,
      right: 7,
      bottom: 7,
      dpi: 96,
      isZoomed: false,
    })

    // Moves to 150% DPI (144): queries live and refreshes instead of freezing stale 96-DPI value
    rawResult = {
      winLeft: 150,
      winTop: 150,
      winRight: 750,
      winBottom: 1050,
      extLeft: 162,
      extTop: 150,
      extRight: 738,
      extBottom: 1038,
      dpi: 144,
      isZoomed: false,
    }
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toEqual({
      left: 8,
      top: 0,
      right: 8,
      bottom: 8,
      dpi: 144,
      isZoomed: false,
    })

    // Transient 1-frame drag lag where Electron bounds moved +24px ahead of DWM extRect is rejected as asymmetric and reuses last valid snapshot
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 174, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toEqual({
      left: 8,
      top: 0,
      right: 8,
      bottom: 8,
      dpi: 144,
      isZoomed: false,
    })

    // Transient 1-frame DWM drag lag (native returns undefined) while still visible/restored reuses last valid snapshot
    rawResult = undefined
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toEqual({
      left: 8,
      top: 0,
      right: 8,
      bottom: 8,
      dpi: 144,
      isZoomed: false,
    })

    // Maximized state change must NOT reuse restored snapshot when live query returns undefined
    nativeFrameWin.setMaximized(true)
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toBeNull()
    nativeFrameWin.setMaximized(false)

    // Hidden or minimized window must NOT reuse cached snapshot
    nativeFrameWin.setVisible(false)
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toBeNull()
    nativeFrameWin.setVisible(true)
    nativeFrameWin.setMinimized(true)
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toBeNull()
    nativeFrameWin.setMinimized(false)

    // Closed window invalidates cache and returns null
    nativeFrameWin.markClosed()
    expect(
      queryWinWindowFrameInsets(
        nativeFrameWin as unknown as BaseWindow,
        { x: 150, y: 150, width: 600, height: 900 },
        { loadAddon: () => mockAddon },
      ),
    ).toBeNull()

    // Invalid payloads, null rects, missing exports, and exceptions degrade cleanly to null
    const win2 = makeFakeWin()
    expect(
      queryWinWindowFrameInsets(win2 as unknown as BaseWindow, null, {
        loadAddon: () => mockAddon,
      }),
    ).toBeNull()
    expect(
      queryWinWindowFrameInsets(
        win2 as unknown as BaseWindow,
        { x: 100, y: 100, width: 400, height: 600 },
        {
          loadAddon: () => ({
            ...mockAddon,
            getWindowFrameBounds: vi.fn(() => {
              throw new Error('dwm failed')
            }),
          }),
        },
      ),
    ).toBeNull()
    expect(
      queryWinWindowFrameInsets(
        win2 as unknown as BaseWindow,
        { x: 100, y: 100, width: 400, height: 600 },
        {
          loadAddon: () => ({
            attachMaximizeHitTest: vi.fn(() => true),
            setMaximizeHitRect: vi.fn(() => true),
            detachMaximizeHitTest: vi.fn(() => true),
          }),
        },
      ),
    ).toBeNull()
    expect(
      queryWinWindowFrameInsets(
        null,
        { x: 100, y: 100, width: 400, height: 600 },
        { loadAddon: () => mockAddon },
      ),
    ).toBeNull()
  })

  it('performs pure-translation relative native moves via moveWinWindowByDelta and degrades safely on failure', () => {
    const fakeHandle = Buffer.alloc(8, 11)
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => fakeHandle,
    } as unknown as BaseWindow

    const moveSpy = vi.fn(() => true)
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      moveWindowByDelta: moveSpy,
    }

    expect(moveWinWindowByDelta(fakeWin, -10.6, 15.4, { loadAddon: () => mockAddon })).toBe(true)
    expect(moveSpy).toHaveBeenCalledWith(fakeHandle, -11, 15)

    // Non-finite deltas, destroyed/null window, missing export, or thrown errors return false
    expect(moveWinWindowByDelta(fakeWin, Number.NaN, 10, { loadAddon: () => mockAddon })).toBe(false)
    expect(
      moveWinWindowByDelta(fakeWin, 10, Number.POSITIVE_INFINITY, { loadAddon: () => mockAddon }),
    ).toBe(false)
    expect(moveWinWindowByDelta(null, 10, 10, { loadAddon: () => mockAddon })).toBe(false)
    expect(
      moveWinWindowByDelta(
        { isDestroyed: () => true, getNativeWindowHandle: () => fakeHandle } as unknown as BaseWindow,
        10,
        10,
        { loadAddon: () => mockAddon },
      ),
    ).toBe(false)
    expect(
      moveWinWindowByDelta(fakeWin, 10, 10, {
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
        }),
      }),
    ).toBe(false)
    expect(
      moveWinWindowByDelta(fakeWin, 10, 10, {
        loadAddon: () => ({
          ...mockAddon,
          moveWindowByDelta: vi.fn(() => {
            throw new Error('SetWindowPos failed')
          }),
        }),
      }),
    ).toBe(false)
  })

  it('syncs and deduplicates WM_SIZING direct-resize min content width via WinSnapMaximizeController', () => {
    const handle = Buffer.alloc(8, 9)
    const fakeWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => handle,
    } as unknown as BaseWindow

    const minWidthCalls: number[] = []
    let failNextCall = false
    const mockAddon: WinSnapNativeModule = {
      attachMaximizeHitTest: vi.fn(() => true),
      setMaximizeHitRect: vi.fn(() => true),
      detachMaximizeHitTest: vi.fn(() => true),
      setDirectResizeMinContentWidth: vi.fn((_hwnd, minDip) => {
        minWidthCalls.push(minDip)
        if (failNextCall) {
          failNextCall = false
          return false
        }
        return true
      }),
    }

    const ctrl = new WinSnapMaximizeController({ loadAddon: () => mockAddon })
    expect(ctrl.supportsDirectResizeMinContentWidth()).toBe(false)
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 320)).toBe(false)

    ctrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(ctrl.supportsDirectResizeMinContentWidth()).toBe(true)

    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 320.4)).toBe(true)
    // Duplicate value is deduplicated
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 320)).toBe(true)
    // Failed native call is not cached, so subsequent identical sync retries
    failNextCall = true
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 480)).toBe(false)
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 480)).toBe(true)
    // Non-positive and non-finite inputs normalize to 0 (disabled)
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, -10)).toBe(true)
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, Number.NaN)).toBe(true)

    expect(minWidthCalls).toEqual([320, 480, 480, 0])

    // Detach resets dedup cache; re-attaching re-syncs 0 cleanly
    ctrl.detach(fakeWin)
    expect(ctrl.supportsDirectResizeMinContentWidth()).toBe(false)
    ctrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(ctrl.syncDirectResizeMinContentWidth(fakeWin, 0)).toBe(true)
    expect(minWidthCalls).toEqual([320, 480, 480, 0, 0])

    // Legacy native binary without export or thrown error returns false safely
    const legacyCtrl = new WinSnapMaximizeController({
      loadAddon: () => ({
        attachMaximizeHitTest: vi.fn(() => true),
        setMaximizeHitRect: vi.fn(() => true),
        detachMaximizeHitTest: vi.fn(() => true),
      }),
    })
    legacyCtrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(legacyCtrl.supportsDirectResizeMinContentWidth()).toBe(false)
    expect(legacyCtrl.syncDirectResizeMinContentWidth(fakeWin, 320)).toBe(false)

    const throwingCtrl = new WinSnapMaximizeController({
      loadAddon: () => ({
        ...mockAddon,
        setDirectResizeMinContentWidth: vi.fn(() => {
          throw new Error('native error')
        }),
      }),
    })
    throwingCtrl.attach(fakeWin, { onHoverActiveChanged: vi.fn(), onClick: vi.fn() })
    expect(throwingCtrl.syncDirectResizeMinContentWidth(fakeWin, 320)).toBe(false)
  })

  it('queries physical secondary mouse button state safely via queryWinSecondaryMouseButtonPressed', () => {
    expect(
      queryWinSecondaryMouseButtonPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isSecondaryMouseButtonPressed: () => true,
        }),
      }),
    ).toBe(true)
    expect(
      queryWinSecondaryMouseButtonPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isSecondaryMouseButtonPressed: () => false,
        }),
      }),
    ).toBe(false)
    expect(
      queryWinSecondaryMouseButtonPressed({
        loadAddon: () => null,
      }),
    ).toBeNull()
    expect(
      queryWinSecondaryMouseButtonPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
        }),
      }),
    ).toBeNull()
    expect(
      queryWinSecondaryMouseButtonPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isSecondaryMouseButtonPressed: () => {
            throw new Error('native error')
          },
        }),
      }),
    ).toBeNull()
  })

  it('queries physical Shift key state safely via queryWinShiftKeyPressed', () => {
    expect(
      queryWinShiftKeyPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isShiftKeyPressed: () => true,
        }),
      }),
    ).toBe(true)
    expect(
      queryWinShiftKeyPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isShiftKeyPressed: () => false,
        }),
      }),
    ).toBe(false)
    expect(queryWinShiftKeyPressed({ loadAddon: () => null })).toBeNull()
    expect(
      queryWinShiftKeyPressed({
        loadAddon: () => ({
          attachMaximizeHitTest: vi.fn(() => true),
          setMaximizeHitRect: vi.fn(() => true),
          detachMaximizeHitTest: vi.fn(() => true),
          isShiftKeyPressed: () => {
            throw new Error('native error')
          },
        }),
      }),
    ).toBeNull()
  })
})
