import fs from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'

const originalPlatform = process.platform
const originalVersions = process.versions

afterEach(() => {
  vi.restoreAllMocks()
  vi.resetModules()
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
  Object.defineProperty(process, 'versions', { value: originalVersions, configurable: true })
})

describe('macClipHelper window helpers', () => {
  it('safely no-ops on non-darwin platforms without touching the window handle', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const {
      setMacWindowExcludedFromWindowsMenu,
      setMacWindowAcceptsMouseMoved,
      enableMacWindowDragMonitor,
      performMacWindowDrag,
      moveMacWindowByDelta,
      attachMacChildWindow,
      detachMacChildWindow,
      isMacChildWindowAttached,
    } = await import('../../src/main/macClipHelper')
    const getNativeWindowHandle = vi.fn(() => Buffer.alloc(8))
    const win = {
      isDestroyed: () => false,
      getNativeWindowHandle,
    } as unknown as BaseWindow

    setMacWindowExcludedFromWindowsMenu(win, true)
    setMacWindowAcceptsMouseMoved(win, true)
    expect(enableMacWindowDragMonitor()).toBe(false)
    expect(performMacWindowDrag(win)).toBe(false)
    expect(moveMacWindowByDelta(win, 10, 20)).toBe(false)
    expect(attachMacChildWindow(win, win)).toBe(false)
    expect(detachMacChildWindow(win, win)).toBe(false)
    expect(isMacChildWindowAttached(win, win)).toBe(false)

    expect(getNativeWindowHandle).not.toHaveBeenCalled()
  })

  it('safely no-ops for null or destroyed windows on darwin', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const {
      setMacWindowExcludedFromWindowsMenu,
      setMacWindowAcceptsMouseMoved,
      performMacWindowDrag,
      moveMacWindowByDelta,
      attachMacChildWindow,
      detachMacChildWindow,
      isMacChildWindowAttached,
    } = await import('../../src/main/macClipHelper')
    const getNativeWindowHandle = vi.fn(() => Buffer.alloc(8))
    const destroyedWin = {
      isDestroyed: () => true,
      getNativeWindowHandle,
    } as unknown as BaseWindow
    const liveWin = {
      isDestroyed: () => false,
      getNativeWindowHandle,
    } as unknown as BaseWindow

    setMacWindowExcludedFromWindowsMenu(null, true)
    setMacWindowExcludedFromWindowsMenu(destroyedWin, true)
    setMacWindowAcceptsMouseMoved(null, true)
    setMacWindowAcceptsMouseMoved(destroyedWin, true)
    expect(performMacWindowDrag(null)).toBe(false)
    expect(performMacWindowDrag(destroyedWin)).toBe(false)
    expect(moveMacWindowByDelta(null, 5, 5)).toBe(false)
    expect(moveMacWindowByDelta(destroyedWin, 5, 5)).toBe(false)
    expect(moveMacWindowByDelta(liveWin, Number.NaN, 5)).toBe(false)
    expect(moveMacWindowByDelta(liveWin, 5, Number.POSITIVE_INFINITY)).toBe(false)
    expect(attachMacChildWindow(null, liveWin)).toBe(false)
    expect(attachMacChildWindow(liveWin, liveWin)).toBe(false)
    expect(attachMacChildWindow(liveWin, destroyedWin)).toBe(false)
    expect(isMacChildWindowAttached(null, liveWin)).toBe(false)
    expect(isMacChildWindowAttached(liveWin, destroyedWin)).toBe(false)
    expect(detachMacChildWindow(null, null)).toBe(false)
    expect(detachMacChildWindow(destroyedWin, liveWin)).toBe(false)

    expect(getNativeWindowHandle).not.toHaveBeenCalled()
  })

  it('skips loading when outside Electron or addon binary is absent, and invokes addon inside Electron', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const getNativeWindowHandle = vi.fn(() => Buffer.from('handle'))
    const win = {
      isDestroyed: () => false,
      getNativeWindowHandle,
    } as unknown as BaseWindow

    const modWithoutElectron = await import('../../src/main/macClipHelper')
    modWithoutElectron.setMacWindowExcludedFromWindowsMenu(win, true)
    expect(modWithoutElectron.enableMacWindowDragMonitor()).toBe(false)
    expect(modWithoutElectron.performMacWindowDrag(win)).toBe(false)
    expect(modWithoutElectron.moveMacWindowByDelta(win, 4, -6)).toBe(false)
    expect(getNativeWindowHandle).not.toHaveBeenCalled()

    vi.resetModules()
    Object.defineProperty(process, 'versions', {
      value: { ...originalVersions, electron: '45.5.0' },
      configurable: true,
    })
    const existsSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    const modWithoutBinary = await import('../../src/main/macClipHelper')
    modWithoutBinary.setMacWindowExcludedFromWindowsMenu(win, true)
    expect(modWithoutBinary.enableMacWindowDragMonitor()).toBe(false)
    expect(modWithoutBinary.performMacWindowDrag(win)).toBe(false)
    expect(modWithoutBinary.moveMacWindowByDelta(win, 4, -6)).toBe(false)
    expect(getNativeWindowHandle).not.toHaveBeenCalled()

    vi.resetModules()
    existsSpy.mockImplementation((p) => String(p).endsWith('mac_clip.node'))
    const setWindowExcludedFromWindowsMenu = vi.fn(() => true)
    const setWindowAcceptsMouseMoved = vi.fn(() => true)
    const enableWindowDragMonitor = vi.fn(() => true)
    const performWindowDrag = vi.fn(() => true)
    const moveWindowByDelta = vi.fn(() => true)
    const attachChildWindow = vi.fn(() => true)
    const detachChildWindow = vi.fn(() => true)
    const isChildWindowAttached = vi.fn(() => true)
    vi.spyOn(process, 'dlopen').mockImplementation((mod) => {
      ;(mod as { exports: Record<string, unknown> }).exports = {
        listSubviewPointers: vi.fn(() => []),
        wrapAddedSubview: vi.fn(() => true),
        updateClipContainer: vi.fn(() => true),
        removeClipContainer: vi.fn(() => true),
        setWindowAcceptsMouseMoved,
        setWindowExcludedFromWindowsMenu,
        enableWindowDragMonitor,
        performWindowDrag,
        moveWindowByDelta,
        attachChildWindow,
        detachChildWindow,
        isChildWindowAttached,
      }
    })

    const childHandle = Buffer.from('child-handle')
    const childWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: () => childHandle,
    } as unknown as BaseWindow

    const modWithElectron = await import('../../src/main/macClipHelper')
    modWithElectron.setMacWindowExcludedFromWindowsMenu(win, true)
    modWithElectron.setMacWindowAcceptsMouseMoved(win, true)
    expect(modWithElectron.enableMacWindowDragMonitor()).toBe(true)
    expect(modWithElectron.performMacWindowDrag(win)).toBe(true)
    expect(modWithElectron.moveMacWindowByDelta(win, 4.4, -6.6)).toBe(true)
    expect(modWithElectron.attachMacChildWindow(win, childWin)).toBe(true)
    expect(modWithElectron.detachMacChildWindow(win, childWin)).toBe(true)
    expect(modWithElectron.detachMacChildWindow(null, childWin)).toBe(true)
    expect(modWithElectron.isMacChildWindowAttached(win, childWin)).toBe(true)

    expect(getNativeWindowHandle).toHaveBeenCalledTimes(7)
    expect(setWindowExcludedFromWindowsMenu).toHaveBeenCalledWith(Buffer.from('handle'), true)
    expect(setWindowAcceptsMouseMoved).toHaveBeenCalledWith(Buffer.from('handle'), true)
    expect(enableWindowDragMonitor).toHaveBeenCalledTimes(1)
    expect(performWindowDrag).toHaveBeenCalledWith(Buffer.from('handle'))
    expect(moveWindowByDelta).toHaveBeenCalledWith(Buffer.from('handle'), 4, -7)
    expect(attachChildWindow).toHaveBeenCalledWith(Buffer.from('handle'), childHandle)
    expect(detachChildWindow).toHaveBeenNthCalledWith(1, Buffer.from('handle'), childHandle)
    expect(detachChildWindow).toHaveBeenNthCalledWith(2, Buffer.alloc(0), childHandle)
    expect(isChildWindowAttached).toHaveBeenCalledWith(Buffer.from('handle'), childHandle)

    const destroyedParentHandle = vi.fn(() => Buffer.from('destroyed-parent'))
    const destroyedParent = {
      isDestroyed: () => true,
      getNativeWindowHandle: destroyedParentHandle,
    } as unknown as BaseWindow
    expect(modWithElectron.detachMacChildWindow(destroyedParent, childWin)).toBe(true)
    expect(destroyedParentHandle).not.toHaveBeenCalled()
    expect(detachChildWindow).toHaveBeenNthCalledWith(3, Buffer.alloc(0), childHandle)
  })

  it('queries NSWindow inLiveResize safely across platforms, guards, missing exports, and live handles', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    const win32Mod = await import('../../src/main/macClipHelper')
    const handleSpy = vi.fn(() => Buffer.from('live-win'))
    const liveWin = {
      isDestroyed: () => false,
      getNativeWindowHandle: handleSpy,
    } as unknown as BaseWindow
    expect(win32Mod.queryMacWindowInLiveResize(liveWin)).toBeNull()
    expect(handleSpy).not.toHaveBeenCalled()

    vi.resetModules()
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const macNoElectron = await import('../../src/main/macClipHelper')
    expect(macNoElectron.queryMacWindowInLiveResize(null)).toBeNull()
    expect(
      macNoElectron.queryMacWindowInLiveResize({
        isDestroyed: () => true,
        getNativeWindowHandle: handleSpy,
      } as unknown as BaseWindow),
    ).toBeNull()
    expect(macNoElectron.queryMacWindowInLiveResize(liveWin)).toBeNull()
    expect(handleSpy).not.toHaveBeenCalled()

    vi.resetModules()
    Object.defineProperty(process, 'versions', {
      value: { ...originalVersions, electron: '45.7.0' },
      configurable: true,
    })
    const existsSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(false)
    const macNoBinary = await import('../../src/main/macClipHelper')
    expect(macNoBinary.queryMacWindowInLiveResize(liveWin)).toBeNull()
    expect(handleSpy).not.toHaveBeenCalled()

    vi.resetModules()
    existsSpy.mockImplementation((p) => String(p).endsWith('mac_clip.node'))
    const isWindowInLiveResize = vi
      .fn<() => boolean | undefined>()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(undefined)
    vi.spyOn(process, 'dlopen').mockImplementation((mod) => {
      ;(mod as { exports: Record<string, unknown> }).exports = {
        listSubviewPointers: vi.fn(() => []),
        wrapAddedSubview: vi.fn(() => true),
        updateClipContainer: vi.fn(() => true),
        removeClipContainer: vi.fn(() => true),
        isWindowInLiveResize,
      }
    })
    const macWithAddon = await import('../../src/main/macClipHelper')
    expect(macWithAddon.queryMacWindowInLiveResize(liveWin)).toBe(true)
    expect(macWithAddon.queryMacWindowInLiveResize(liveWin)).toBe(false)
    expect(macWithAddon.queryMacWindowInLiveResize(liveWin)).toBeNull()
    expect(handleSpy).toHaveBeenCalledTimes(3)
    expect(isWindowInLiveResize).toHaveBeenCalledWith(Buffer.from('live-win'))
  })

  it('queries physical Shift key state safely via queryMacShiftKeyPressed', async () => {
    const mod = await import('../../src/main/macClipHelper')
    expect(
      mod.queryMacShiftKeyPressed({
        loadAddon: () => ({
          listSubviewPointers: vi.fn(() => []),
          wrapAddedSubview: vi.fn(() => true),
          updateClipContainer: vi.fn(() => true),
          removeClipContainer: vi.fn(() => true),
          isShiftKeyPressed: () => true,
        }),
      }),
    ).toBe(true)
    expect(
      mod.queryMacShiftKeyPressed({
        loadAddon: () => ({
          listSubviewPointers: vi.fn(() => []),
          wrapAddedSubview: vi.fn(() => true),
          updateClipContainer: vi.fn(() => true),
          removeClipContainer: vi.fn(() => true),
          isShiftKeyPressed: () => false,
        }),
      }),
    ).toBe(false)
    expect(mod.queryMacShiftKeyPressed({ loadAddon: () => null })).toBeNull()
    expect(
      mod.queryMacShiftKeyPressed({
        loadAddon: () => ({
          listSubviewPointers: vi.fn(() => []),
          wrapAddedSubview: vi.fn(() => true),
          updateClipContainer: vi.fn(() => true),
          removeClipContainer: vi.fn(() => true),
          isShiftKeyPressed: () => {
            throw new Error('native error')
          },
        }),
      }),
    ).toBeNull()
  })
})
