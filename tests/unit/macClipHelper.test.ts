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

    expect(getNativeWindowHandle).not.toHaveBeenCalled()
  })

  it('safely no-ops for null or destroyed windows on darwin', async () => {
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    const {
      setMacWindowExcludedFromWindowsMenu,
      setMacWindowAcceptsMouseMoved,
      performMacWindowDrag,
    } = await import('../../src/main/macClipHelper')
    const getNativeWindowHandle = vi.fn(() => Buffer.alloc(8))
    const destroyedWin = {
      isDestroyed: () => true,
      getNativeWindowHandle,
    } as unknown as BaseWindow

    setMacWindowExcludedFromWindowsMenu(null, true)
    setMacWindowExcludedFromWindowsMenu(destroyedWin, true)
    setMacWindowAcceptsMouseMoved(null, true)
    setMacWindowAcceptsMouseMoved(destroyedWin, true)
    expect(performMacWindowDrag(null)).toBe(false)
    expect(performMacWindowDrag(destroyedWin)).toBe(false)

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
    expect(getNativeWindowHandle).not.toHaveBeenCalled()

    vi.resetModules()
    existsSpy.mockImplementation((p) => String(p).endsWith('mac_clip.node'))
    const setWindowExcludedFromWindowsMenu = vi.fn(() => true)
    const setWindowAcceptsMouseMoved = vi.fn(() => true)
    const enableWindowDragMonitor = vi.fn(() => true)
    const performWindowDrag = vi.fn(() => true)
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
      }
    })

    const modWithElectron = await import('../../src/main/macClipHelper')
    modWithElectron.setMacWindowExcludedFromWindowsMenu(win, true)
    modWithElectron.setMacWindowAcceptsMouseMoved(win, true)
    expect(modWithElectron.enableMacWindowDragMonitor()).toBe(true)
    expect(modWithElectron.performMacWindowDrag(win)).toBe(true)

    expect(getNativeWindowHandle).toHaveBeenCalledTimes(3)
    expect(setWindowExcludedFromWindowsMenu).toHaveBeenCalledWith(Buffer.from('handle'), true)
    expect(setWindowAcceptsMouseMoved).toHaveBeenCalledWith(Buffer.from('handle'), true)
    expect(enableWindowDragMonitor).toHaveBeenCalledTimes(1)
    expect(performWindowDrag).toHaveBeenCalledWith(Buffer.from('handle'))
  })
})
