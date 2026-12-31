import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WindowBounds } from '../../src/shared/types'

const WORK_AREA: WindowBounds = { x: 0, y: 0, width: 1920, height: 1040 }

vi.mock('electron', () => ({
  screen: {
    getDisplayMatching: vi.fn(() => ({ workArea: WORK_AREA, scaleFactor: 1 })),
    getPrimaryDisplay: vi.fn(() => ({ workArea: WORK_AREA, scaleFactor: 1 })),
    dipToScreenRect: vi.fn((_win: unknown, rect: WindowBounds) => ({ ...rect })),
  },
}))

import { screen } from 'electron'

import {
  computeDockedWindowBounds,
  detectSnapTarget,
  getWindowFrameInsets,
  resolveEdgeSafeDockSide,
  sanitizeDockState,
  WindowDockManager,
} from '../../src/main/windowDockManager'

const tempDirs: string[] = []

function makeTempDir(prefix = 'dock-mgr-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

class MockBrowserWindow extends EventEmitter {
  private bounds: WindowBounds
  private readonly frameInsets: { left: number; right: number }
  private destroyed = false
  private minimized = false
  private visible = true
  private onTop = false

  constructor(initialBounds: WindowBounds, frameInsets: { left: number; right: number } = { left: 0, right: 0 }) {
    super()
    this.bounds = { ...initialBounds }
    this.frameInsets = frameInsets
  }

  isDestroyed = (): boolean => this.destroyed
  isMinimized = (): boolean => this.minimized
  isVisible = (): boolean => this.visible
  isAlwaysOnTop = (): boolean => this.onTop

  getBounds = vi.fn((): WindowBounds => ({ ...this.bounds }))

  getContentBounds = vi.fn((): WindowBounds => ({
    x: this.bounds.x + this.frameInsets.left,
    y: this.bounds.y,
    width: Math.max(0, this.bounds.width - this.frameInsets.left - this.frameInsets.right),
    height: this.bounds.height,
  }))

  setBounds = vi.fn((next: WindowBounds) => {
    this.bounds = { ...next }
    // Simulate Electron emitting 'move' during programmatic setBounds to test reentrancy guard
    this.emit('move')
  })

  setAlwaysOnTop = vi.fn((flag: boolean) => {
    this.onTop = flag
  })

  minimize = vi.fn(() => {
    this.minimized = true
    this.emit('minimize')
  })

  restore = vi.fn(() => {
    this.minimized = false
    this.emit('restore')
  })

  showInactive = vi.fn(() => {
    this.visible = true
    this.emit('show')
  })

  hide = vi.fn(() => {
    this.visible = false
    this.emit('hide')
  })

  closeMock(): void {
    this.destroyed = true
    this.emit('closed')
  }
}

class DpiInflatingBrowserWindow extends EventEmitter {
  private bounds: WindowBounds
  private readonly frameInsets: { left: number; right: number }
  private readonly deltaW: number
  private readonly deltaH: number
  private destroyed = false
  private minimized = false
  private visible = true
  private onTop = false

  constructor(
    initialBounds: WindowBounds,
    opts: { deltaW?: number; deltaH?: number; frameInsets?: { left: number; right: number } } = {},
  ) {
    super()
    this.bounds = { ...initialBounds }
    this.deltaW = opts.deltaW ?? 1
    this.deltaH = opts.deltaH ?? 1
    this.frameInsets = opts.frameInsets ?? { left: 0, right: 0 }
  }

  isDestroyed = (): boolean => this.destroyed
  isMinimized = (): boolean => this.minimized
  isVisible = (): boolean => this.visible
  isAlwaysOnTop = (): boolean => this.onTop

  getBounds = vi.fn((): WindowBounds => ({ ...this.bounds }))

  getContentBounds = vi.fn((): WindowBounds => ({
    x: this.bounds.x + this.frameInsets.left,
    y: this.bounds.y,
    width: Math.max(0, this.bounds.width - this.frameInsets.left - this.frameInsets.right),
    height: this.bounds.height,
  }))

  setBounds = vi.fn((next: WindowBounds) => {
    this.bounds = {
      x: next.x,
      y: next.y,
      width: next.width + this.deltaW,
      height: next.height + this.deltaH,
    }
    this.emit('move')
    this.emit('resize')
  })

  simulateUserResize(nextSize: { width: number; height: number }): void {
    this.bounds = { ...this.bounds, width: nextSize.width, height: nextSize.height }
    this.emit('resize')
  }

  setAlwaysOnTop = vi.fn((flag: boolean) => {
    this.onTop = flag
  })
  minimize = vi.fn(() => {
    this.minimized = true
    this.emit('minimize')
  })
  restore = vi.fn(() => {
    this.minimized = false
    this.emit('restore')
  })
  showInactive = vi.fn(() => {
    this.visible = true
    this.emit('show')
  })
  hide = vi.fn(() => {
    this.visible = false
    this.emit('hide')
  })
  closeMock(): void {
    this.destroyed = true
    this.emit('closed')
  }
}

afterEach(() => {
  vi.mocked(screen.getDisplayMatching).mockImplementation(
    () => ({ workArea: WORK_AREA, scaleFactor: 1 }) as unknown as Electron.Display,
  )
  vi.mocked(screen.getPrimaryDisplay).mockImplementation(
    () => ({ workArea: WORK_AREA, scaleFactor: 1 }) as unknown as Electron.Display,
  )
  vi.mocked(screen.dipToScreenRect).mockImplementation((_win, rect) => ({ ...rect }))
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('windowDockManager pure geometry', () => {
  const anchor: WindowBounds = { x: 400, y: 100, width: 900, height: 800 }

  it('computes left and right docked window bounds with stacking offset', () => {
    const rightFirst = computeDockedWindowBounds({
      anchorBounds: anchor,
      childSize: { width: 360, height: 700 },
      dockSide: 'right',
      stackOffsetPx: 0,
      workArea: WORK_AREA,
    })
    expect(rightFirst).toEqual({ x: 1300, y: 100, width: 360, height: 700 })

    const rightSecond = computeDockedWindowBounds({
      anchorBounds: anchor,
      childSize: { width: 240, height: 600 },
      dockSide: 'right',
      stackOffsetPx: 360,
      workArea: WORK_AREA,
    })
    expect(rightSecond).toEqual({ x: 1660, y: 100, width: 240, height: 600 })

    const leftFirst = computeDockedWindowBounds({
      anchorBounds: anchor,
      childSize: { width: 320, height: 700 },
      dockSide: 'left',
      stackOffsetPx: 0,
      workArea: WORK_AREA,
    })
    expect(leftFirst).toEqual({ x: 80, y: 100, width: 320, height: 700 })
  })

  it('clamps docked bounds when target side exceeds monitor workArea', () => {
    const nearRightEdge: WindowBounds = { x: 1000, y: 800, width: 850, height: 600 }
    const docked = computeDockedWindowBounds({
      anchorBounds: nearRightEdge,
      childSize: { width: 400, height: 500 },
      dockSide: 'right',
      workArea: WORK_AREA,
    })
    expect(docked.x).toBe(1920 - 400)
    expect(docked.y).toBe(1040 - 500)
  })

  it('detects snap within 24px, detaches beyond 40px, and ignores non-overlapping vertical bands', () => {
    // Within 24px on right edge -> snaps right
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 1324, y: 150, width: 360, height: 600 },
        currentDockSide: 'none',
      }),
    ).toBe('right')

    // 25px away when undocked -> stays none
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 1325, y: 150, width: 360, height: 600 },
        currentDockSide: 'none',
      }),
    ).toBe('none')

    // Within 24px on left edge -> snaps left
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 20, y: 150, width: 360, height: 600 },
        currentDockSide: 'none',
      }),
    ).toBe('left')

    // Hysteresis: already docked right, 35px away (<= 40px) -> stays right
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 1335, y: 150, width: 360, height: 600 },
        currentDockSide: 'right',
      }),
    ).toBe('right')

    // Dragged > 40px away -> detaches to none
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 1341, y: 150, width: 360, height: 600 },
        currentDockSide: 'right',
      }),
    ).toBe('none')

    // Vertically disjoint -> never snaps
    expect(
      detectSnapTarget({
        anchorBounds: anchor,
        childBounds: { x: 1300, y: 920, width: 360, height: 200 },
        currentDockSide: 'none',
      }),
    ).toBe('none')
  })

  it('compensates for Windows DWM invisible frame insets on left/right docking, edge clamp, and snap detection', () => {
    // Framed anchor: visible [400, 1300] with 7px invisible left/right DWM borders
    const framedAnchor: WindowBounds = { x: 393, y: 100, width: 914, height: 800 }

    // Right dock with 14px combined border overlap (7 + 7) -> child visible left edge aligns at 1300 (x = 1293)
    const rightFlush = computeDockedWindowBounds({
      anchorBounds: framedAnchor,
      childSize: { width: 374, height: 700 },
      dockSide: 'right',
      overlapPx: 14,
      workArea: WORK_AREA,
      workAreaInset: { left: 7, right: 7 },
    })
    expect(rightFlush).toEqual({ x: 1293, y: 100, width: 374, height: 700 })

    // Left dock near left edge of monitor -> workAreaInset.left allows invisible 7px border at x = -7
    const anchorNearLeft: WindowBounds = { x: 393, y: 100, width: 914, height: 800 }
    const leftFlushAtEdge = computeDockedWindowBounds({
      anchorBounds: anchorNearLeft,
      childSize: { width: 414, height: 700 },
      dockSide: 'left',
      overlapPx: 14,
      workArea: WORK_AREA,
      workAreaInset: { left: 7, right: 7 },
    })
    expect(leftFlushAtEdge).toEqual({ x: -7, y: 100, width: 414, height: 700 })

    // Right dock near right edge of monitor -> workAreaInset.right allows invisible 7px border at 1920 + 7 - 414
    const anchorNearRight: WindowBounds = { x: 1000, y: 100, width: 828, height: 800 }
    const rightFlushAtEdge = computeDockedWindowBounds({
      anchorBounds: anchorNearRight,
      childSize: { width: 414, height: 700 },
      dockSide: 'right',
      overlapPx: 14,
      workArea: WORK_AREA,
      workAreaInset: { left: 7, right: 7 },
    })
    expect(rightFlushAtEdge).toEqual({ x: 1920 - 414 + 7, y: 100, width: 414, height: 700 })

    // detectSnapTarget measures between visible edges when overlap is supplied
    // Visible right edge of framedAnchor is 1300; child at x=1293 has visible left at 1300 -> 0px visible gap (snaps right)
    expect(
      detectSnapTarget({
        anchorBounds: framedAnchor,
        childBounds: { x: 1293, y: 150, width: 374, height: 600 },
        currentDockSide: 'none',
        rightOverlapPx: 14,
        leftOverlapPx: 14,
      }),
    ).toBe('right')

    // Visible gap = 41px beyond 1300 (child visible left at 1341 -> x = 1334) -> detaches from right
    expect(
      detectSnapTarget({
        anchorBounds: framedAnchor,
        childBounds: { x: 1334, y: 150, width: 374, height: 600 },
        currentDockSide: 'right',
        rightOverlapPx: 14,
        leftOverlapPx: 14,
      }),
    ).toBe('none')

    // Full-height snapped anchor with 7px invisible bottom DWM border (outer height = 1040 + 7 = 1047)
    // allows docked child to extend 7px invisible bottom border flush to taskbar without shrinking 7px
    const snappedFullHeightAnchor: WindowBounds = { x: -7, y: 0, width: 974, height: 1047 }
    const fullHeightDocked = computeDockedWindowBounds({
      anchorBounds: snappedFullHeightAnchor,
      childSize: { width: 414, height: 1047 },
      dockSide: 'right',
      overlapPx: 14,
      workArea: WORK_AREA,
      workAreaInset: { left: 7, right: 7, top: 0, bottom: 7 },
    })
    expect(fullHeightDocked).toEqual({ x: 953, y: 0, width: 414, height: 1047 })

    // Docked child near taskbar bottom can overhang its 7px invisible bottom border below workArea.height
    const nearBottomAnchor: WindowBounds = { x: 400, y: 447, width: 520, height: 600 }
    const bottomFlush = computeDockedWindowBounds({
      anchorBounds: nearBottomAnchor,
      childSize: { width: 380, height: 600 },
      dockSide: 'right',
      overlapPx: 14,
      workArea: WORK_AREA,
      workAreaInset: { left: 7, right: 7, top: 0, bottom: 7 },
    })
    expect(bottomFlush).toEqual({ x: 906, y: 447, width: 380, height: 600 })
  })
})

describe('WindowDockManager anchor sync and persistence', () => {
  it('syncs docked children on anchor move without reentrancy loops and persists dock-state.json', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 800, height: 700 })
    const companionWin = new MockBrowserWindow({ x: 0, y: 0, width: 380, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:main',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    // Immediately docked to right edge of anchorWin (300 + 800 = 1100)
    expect(companionWin.getBounds()).toEqual({ x: 1100, y: 100, width: 380, height: 700 })
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)

    // Moving anchorWin moves docked companionWin synchronously without infinite loop
    anchorWin.setBounds({ x: 350, y: 120, width: 800, height: 700 })
    expect(companionWin.getBounds()).toEqual({ x: 1150, y: 120, width: 380, height: 700 })
    expect(companionWin.setBounds).toHaveBeenCalledTimes(2)

    // Always-on-top sync propagates
    anchorWin.setAlwaysOnTop(true)
    anchorWin.emit('always-on-top-changed', {}, true)
    expect(companionWin.isAlwaysOnTop()).toBe(true)

    // Switch dock side to left
    mgr.setCompanionMode('left')
    expect(companionWin.getBounds()).toEqual({ x: 0, y: 120, width: 380, height: 700 })

    mgr.dispose()

    // Reloaded manager retains dock mode and last placement
    const reloaded = new WindowDockManager({ profileDataDir: dir })
    expect(reloaded.getState().companionMode).toBe('left')
    expect(reloaded.getPlacement('companion:main')?.dockSide).toBe('left')
    reloaded.dispose()
  })

  it('persists per-profile dock side for closed profile windows without overwriting fallback mode', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 800, height: 700 })
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)

    // Configure dock mode for a currently closed secondary profile
    const state = mgr.setProfileWindowMode('right', 'profile:alt1')
    expect(state.profileWindowMode).toBe('none')
    expect(state.placements['profile:alt1']?.dockSide).toBe('right')
    expect(state.placements['profile:alt1']?.kind).toBe('profileWindow')

    // Opening that profile later picks up its persisted placement automatically
    const altWin = new MockBrowserWindow({ x: 50, y: 50, width: 500, height: 700 })
    mgr.registerWindow({
      windowKey: 'profile:alt1',
      kind: 'profileWindow',
      win: altWin as unknown as Electron.BrowserWindow,
    })
    expect(altWin.getBounds()).toEqual({ x: 1100, y: 100, width: 500, height: 700 })

    // Global fallback update (without key) updates profileWindowMode
    const globalState = mgr.setProfileWindowMode('left')
    expect(globalState.profileWindowMode).toBe('left')
    expect(altWin.getBounds()).toEqual({ x: 0, y: 100, width: 500, height: 700 })

    mgr.dispose()
  })

  it('measures DWM frame insets dynamically across anchor, single child, and stacked windows', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })

    // Anchor visible [300, 1100], bounds [293, 1107] (7px left & right invisible borders)
    const anchorWin = new MockBrowserWindow(
      { x: 293, y: 100, width: 814, height: 700 },
      { left: 7, right: 7 },
    )
    expect(getWindowFrameInsets(anchorWin as unknown as Electron.BrowserWindow)).toEqual({
      left: 7,
      right: 7,
    })
    expect(getWindowFrameInsets(null)).toEqual({ left: 0, right: 0 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)

    // Initial bounds resolution before child BrowserWindow exists falls back to anchorInsets
    const initial = mgr.resolveInitialBounds({
      windowKey: 'companion:main',
      kind: 'companion',
      defaultSize: { width: 394, height: 700 },
      preferredDockSide: 'right',
    })
    // Visible left of companion = 1093 + 7 = 1100 (flush with anchor visible right 1100)
    expect(initial.bounds).toEqual({ x: 1093, y: 100, width: 394, height: 700 })

    // Register first companion (visible [1100, 1480]) and second stacked popup (visible [1480, 1780])
    const companionWin = new MockBrowserWindow(
      { x: 0, y: 0, width: 394, height: 700 },
      { left: 7, right: 7 },
    )
    const popupWin = new MockBrowserWindow(
      { x: 0, y: 0, width: 314, height: 700 },
      { left: 7, right: 7 },
    )

    mgr.registerWindow({
      windowKey: 'companion:main',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    mgr.registerWindow({
      windowKey: 'tarouPopup:WindowPanel',
      kind: 'tarouPopup',
      win: popupWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    expect(companionWin.getBounds()).toEqual({ x: 1093, y: 100, width: 394, height: 700 })
    expect(companionWin.getContentBounds()).toEqual({ x: 1100, y: 100, width: 380, height: 700 })
    expect(popupWin.getBounds()).toEqual({ x: 1473, y: 100, width: 314, height: 700 })
    expect(popupWin.getContentBounds()).toEqual({ x: 1480, y: 100, width: 300, height: 700 })

    mgr.dispose()
  })

  it('caches getWindowFrameInsets per BrowserWindow until closed and skips redundant setBounds in syncAllDockedWindows', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })

    const anchorWin = new MockBrowserWindow(
      { x: 293, y: 100, width: 814, height: 700 },
      { left: 7, right: 7 },
    )
    const companionWin = new MockBrowserWindow(
      { x: 0, y: 0, width: 394, height: 700 },
      { left: 7, right: 7 },
    )

    expect(getWindowFrameInsets(anchorWin as unknown as Electron.BrowserWindow)).toEqual({
      left: 7,
      right: 7,
    })
    expect(getWindowFrameInsets(anchorWin as unknown as Electron.BrowserWindow)).toEqual({
      left: 7,
      right: 7,
    })
    // Second call uses cache without re-querying getContentBounds
    expect(anchorWin.getContentBounds).toHaveBeenCalledTimes(1)

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:main',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(companionWin.getContentBounds).toHaveBeenCalledTimes(1)

    // Redundant syncAllDockedWindows() calls skip setBounds when bounds match current/last synced
    mgr.syncAllDockedWindows()
    mgr.syncAllDockedWindows()
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(anchorWin.getContentBounds).toHaveBeenCalledTimes(1)

    // Simulated manual move invalidates lastSyncedBounds so next sync re-snaps if drifted
    companionWin.emit('move')
    mgr.syncAllDockedWindows()
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)

    // Closing anchor invalidates its frame inset cache
    anchorWin.closeMock()
    expect(getWindowFrameInsets(anchorWin as unknown as Electron.BrowserWindow)).toEqual({
      left: 0,
      right: 0,
    })

    mgr.dispose()
  })

  it('removes persisted and managed placement via removePlacement()', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 800, height: 700 })
    const altWin = new MockBrowserWindow({ x: 50, y: 50, width: 420, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'profile:alt1',
      kind: 'profileWindow',
      win: altWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    expect(mgr.getPlacement('profile:alt1')).not.toBeNull()

    const onChanged = vi.fn()
    mgr.setOnStateChanged(onChanged)
    mgr.removePlacement('profile:alt1')

    expect(mgr.getPlacement('profile:alt1')).toBeNull()
    expect(onChanged).toHaveBeenCalledTimes(1)

    mgr.dispose()

    const reloaded = new WindowDockManager({ profileDataDir: dir })
    expect(reloaded.getPlacement('profile:alt1')).toBeNull()
    reloaded.dispose()
  })

  it('orders toolPanel closest to anchor, matches anchor height, and ignores hidden toolPanel in stack offset', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 200, y: 100, width: 520, height: 780 })
    const panelWin = new MockBrowserWindow({ x: 0, y: 0, width: 380, height: 600 })
    const popupWin = new MockBrowserWindow({ x: 0, y: 0, width: 300, height: 500 })

    let wantPanelVisible = true
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    // Register popup first, then toolPanel — priority must still place toolPanel first beside anchor
    mgr.registerWindow({
      windowKey: 'tarou:popup',
      kind: 'tarouPopup',
      win: popupWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
      shouldAutoShowWithAnchor: () => wantPanelVisible,
    })

    expect(panelWin.getBounds()).toEqual({ x: 720, y: 100, width: 380, height: 780 })
    expect(popupWin.getBounds().x).toBe(1100)

    // Hiding toolPanel removes its stack offset so popup slides flush next to anchor
    panelWin.hide()
    mgr.syncAllDockedWindows()
    expect(popupWin.getBounds().x).toBe(720)

    // Hidden toolPanel stays hidden on anchor show when shouldAutoShowWithAnchor returns false
    wantPanelVisible = false
    anchorWin.emit('hide')
    anchorWin.emit('show')
    expect(panelWin.isVisible()).toBe(false)

    // setToolPanelMode('left') docks toolPanel on the left edge with anchor height (x clamps to workArea.x=0)
    wantPanelVisible = true
    panelWin.showInactive()
    const state = mgr.setToolPanelMode('left')
    expect(state.toolPanelMode).toBe('left')
    expect(panelWin.getBounds()).toEqual({ x: 0, y: 100, width: 380, height: 780 })
    // Popup remains docked on right edge at 720
    expect(popupWin.getBounds().x).toBe(720)

    mgr.dispose()
  })

  it('prepareWindowForShow repositions hidden docked window before show and flips away from blocked screen edge', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 500, y: 100, width: 520, height: 780 })
    const panelWin = new MockBrowserWindow({ x: 100, y: 100, width: 400, height: 780 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'left',
      matchAnchorHeightWhenDocked: true,
      autoFlipSideWhenBlocked: true,
    })
    expect(panelWin.getBounds()).toEqual({ x: 100, y: 100, width: 400, height: 780 })

    // Hide panel, then drag anchor flush to far-left screen edge (x = 0)
    panelWin.hide()
    anchorWin.setBounds({ x: 0, y: 100, width: 520, height: 780 })

    // Hidden panel did not move during anchor drag
    expect(panelWin.getBounds()).toEqual({ x: 100, y: 100, width: 400, height: 780 })

    // prepareWindowForShow must flip left -> right and position flush at x=520 while still hidden
    mgr.prepareWindowForShow('toolPanel:main')
    expect(panelWin.isVisible()).toBe(false)
    expect(panelWin.getBounds()).toEqual({ x: 520, y: 100, width: 400, height: 780 })
    expect(mgr.getState().toolPanelMode).toBe('right')
    expect(mgr.getPlacement('toolPanel:main')?.dockSide).toBe('right')

    // Symmetrical check on right edge using resolveEdgeSafeDockSide
    expect(
      resolveEdgeSafeDockSide({
        anchorBounds: { x: 1400, y: 100, width: 520, height: 780 },
        childWidth: 400,
        dockSide: 'right',
        workArea: WORK_AREA,
      }),
    ).toBe('left')

    mgr.dispose()
  })

  it('auto-flips visible autoFlipSideWhenBlocked window when anchor is pushed flush to screen edge', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 500, y: 100, width: 520, height: 780 })
    const panelWin = new MockBrowserWindow({ x: 100, y: 100, width: 400, height: 780 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'left',
      matchAnchorHeightWhenDocked: true,
      autoFlipSideWhenBlocked: true,
    })
    expect(panelWin.getBounds()).toEqual({ x: 100, y: 100, width: 400, height: 780 })

    // Drag anchor flush against far-left screen edge (leftAvailable <= 24)
    anchorWin.setBounds({ x: 0, y: 100, width: 520, height: 780 })
    expect(panelWin.getBounds()).toEqual({ x: 520, y: 100, width: 400, height: 780 })
    expect(mgr.getState().toolPanelMode).toBe('right')

    mgr.dispose()
  })

  it('prevents fractional-DPI width/height runaway on toolPanel across repeated syncs and anchor drags', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 420, y: 100, width: 560, height: 780 })
    const panelWin = new DpiInflatingBrowserWindow(
      { x: 0, y: 0, width: 400, height: 780 },
      { deltaW: 2, deltaH: 1 },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 400, height: 780 },
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
    })

    // Repeated syncs (e.g. clicking navbar tab icons) skip redundant setBounds after initial dock
    const callsAfterRegister = panelWin.setBounds.mock.calls.length
    for (let i = 0; i < 10; i++) {
      mgr.syncAllDockedWindows()
    }
    expect(panelWin.setBounds).toHaveBeenCalledTimes(callsAfterRegister)
    expect(panelWin.getBounds().width).toBeLessThanOrEqual(402)

    // 50 consecutive anchor moves on both right and left sides never accumulate DPI inflation
    for (let i = 1; i <= 50; i++) {
      anchorWin.setBounds({ x: 420 + (i % 10) * 5, y: 100, width: 560, height: 780 })
    }
    expect(panelWin.getBounds().width).toBeLessThanOrEqual(402)
    expect(panelWin.getBounds().height).toBeLessThanOrEqual(781)

    mgr.setToolPanelMode('left')
    for (let i = 1; i <= 50; i++) {
      anchorWin.setBounds({ x: 450 + (i % 10) * 5, y: 100, width: 560, height: 780 })
    }
    expect(panelWin.getBounds().width).toBeLessThanOrEqual(402)
    expect(panelWin.getBounds().height).toBeLessThanOrEqual(781)

    mgr.dispose()
    const reloaded = new WindowDockManager({ profileDataDir: dir })
    expect(reloaded.getPlacement('toolPanel:main')?.bounds?.width).toBe(400)
    expect(reloaded.getPlacement('toolPanel:main')?.bounds?.height).toBe(780)
    reloaded.dispose()
  })

  it('prevents fractional-DPI width and height runaway on tarouPopup and preserves logical size on disk', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 400, y: 100, width: 560, height: 780 })
    const popupWin = new DpiInflatingBrowserWindow(
      { x: 0, y: 0, width: 380, height: 620 },
      { deltaW: 1, deltaH: 2 },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'tarouPopup:WindowPanel',
      kind: 'tarouPopup',
      win: popupWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 380, height: 620 },
      defaultDockSide: 'right',
    })

    for (let i = 0; i < 10; i++) {
      mgr.syncAllDockedWindows()
    }
    for (let i = 1; i <= 50; i++) {
      anchorWin.setBounds({ x: 400 + (i % 8) * 6, y: 100 + (i % 4) * 3, width: 560, height: 780 })
    }

    expect(popupWin.getBounds().width).toBeLessThanOrEqual(381)
    expect(popupWin.getBounds().height).toBeLessThanOrEqual(622)

    mgr.dispose()
    const reloaded = new WindowDockManager({ profileDataDir: dir })
    expect(reloaded.getPlacement('tarouPopup:WindowPanel')?.bounds).toMatchObject({
      width: 380,
      height: 620,
    })
    reloaded.dispose()
  })

  it('updates desiredSize on real user resize and syncWindowSize without reverting', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 400, y: 100, width: 560, height: 780 })
    const popupWin = new DpiInflatingBrowserWindow(
      { x: 0, y: 0, width: 360, height: 600 },
      { deltaW: 1, deltaH: 1 },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'tarouPopup:Battle',
      kind: 'tarouPopup',
      win: popupWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 360, height: 600 },
      defaultDockSide: 'right',
    })

    // User manually resizes docked popup
    popupWin.simulateUserResize({ width: 440, height: 660 })
    vi.advanceTimersByTime(150)

    // Subsequent anchor moves keep the new 440x660 logical size (bounded by single +1 DPI rounding)
    for (let i = 1; i <= 10; i++) {
      anchorWin.setBounds({ x: 400 + i * 4, y: 100, width: 560, height: 780 })
    }
    expect(popupWin.getBounds().width).toBeLessThanOrEqual(441)
    expect(popupWin.getBounds().height).toBeLessThanOrEqual(661)

    // Programmatic syncWindowSize updates desiredSize immediately
    mgr.syncWindowSize('tarouPopup:Battle', { width: 480, height: 700 })
    mgr.syncAllDockedWindows()
    expect(popupWin.getBounds().width).toBeLessThanOrEqual(481)
    expect(popupWin.getBounds().height).toBeLessThanOrEqual(701)

    vi.useRealTimers()
    mgr.dispose()
  })

  it('skips persisting dock placement changes when shouldPersistPlacement returns false', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir })
    const anchorWin = new MockBrowserWindow({ x: 200, y: 100, width: 560, height: 780 })
    const companionWin = new MockBrowserWindow({ x: 800, y: 100, width: 960, height: 780 })
    let allowPersist = false

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:1',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 960, height: 780 },
      defaultDockSide: 'none',
      shouldPersistPlacement: () => allowPersist,
    })

    // Initial register + user drag while external URL is open must not touch dock-state.json
    companionWin.setBounds({ x: 840, y: 140, width: 960, height: 780 })
    vi.advanceTimersByTime(200)
    expect(mgr.getState().placements['companion:1']).toBeUndefined()

    // Once back on GBF (allowPersist = true), placement persists at narrow GBF size
    allowPersist = true
    companionWin.setBounds({ x: 760, y: 100, width: 380, height: 780 })
    companionWin.emit('resize')
    vi.advanceTimersByTime(200)
    expect(mgr.getState().placements['companion:1']?.bounds).toEqual({
      x: 760,
      y: 100,
      width: 380,
      height: 780,
    })

    // Subsequent temporary expansion to external site must not overwrite the saved GBF bounds
    allowPersist = false
    companionWin.setBounds({ x: 400, y: 100, width: 960, height: 780 })
    companionWin.emit('resize')
    vi.advanceTimersByTime(200)
    expect(mgr.getState().placements['companion:1']?.bounds).toEqual({
      x: 760,
      y: 100,
      width: 380,
      height: 780,
    })

    vi.useRealTimers()
    mgr.dispose()
  })

  it('uses native DWM frame insets dynamically across DPI changes and falls back to anchor insets for hidden children', () => {
    const dir = makeTempDir()
    let currentInsets = { left: 7, right: 7, top: 0, bottom: 7 }
    const nativeFrameInsetsProvider = vi.fn((win: Electron.BaseWindow | null) => {
      if (!win || !win.isVisible()) return null
      return { ...currentInsets }
    })

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      nativeFrameInsetsProvider,
    })

    // Anchor visible [400, 920] with 7px left/right/bottom invisible borders (contentBounds differs to verify native wins)
    const anchorWin = new MockBrowserWindow(
      { x: 393, y: 0, width: 534, height: 1047 },
      { left: 8, right: 8 },
    )
    const panelWin = new MockBrowserWindow(
      { x: 0, y: 0, width: 414, height: 1047 },
      { left: 8, right: 8 },
    )
    panelWin.hide()

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
    })

    // prepareWindowForShow on hidden child uses anchor's native DWM insets (7, not content 8) and does not probe hidden getContentBounds
    mgr.prepareWindowForShow('toolPanel:main')
    expect(panelWin.getContentBounds).not.toHaveBeenCalled()
    expect(panelWin.getBounds()).toEqual({ x: 913, y: 0, width: 414, height: 1047 })

    // Show panel and simulate DPI change updating native insets from 7 -> 9 without stale caching
    panelWin.showInactive()
    currentInsets = { left: 9, right: 9, top: 0, bottom: 9 }
    mgr.syncAllDockedWindows()
    // overlap = 9 + 9 = 18 => x = 393 + 534 - 18 = 909
    expect(panelWin.getBounds()).toEqual({ x: 909, y: 0, width: 414, height: 1047 })

    mgr.dispose()
  })

  it('uses native pure-translation move on same-DPI anchor drags with zero setBounds resize churn, and falls back on size or cross-DPI changes', () => {
    const dir = makeTempDir()
    const displayLeft = {
      id: 1,
      workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    }
    const displayRight = {
      id: 2,
      workArea: { x: 0, y: 0, width: 1707, height: 912 },
      scaleFactor: 1.5,
    }

    vi.mocked(screen.getDisplayMatching).mockImplementation((rect) => {
      const centerX = rect.x + rect.width / 2
      return (centerX < 0 ? displayLeft : displayRight) as unknown as Electron.Display
    })
    vi.mocked(screen.dipToScreenRect).mockImplementation((_win, rect) => {
      const centerX = rect.x + rect.width / 2
      const scale = centerX < 0 ? 1 : 1.5
      return {
        x: Math.round(rect.x * scale),
        y: Math.round(rect.y * scale),
        width: Math.round(rect.width * scale),
        height: Math.round(rect.height * scale),
      }
    })

    const moveCalls: Array<{ deltaPhysX: number; deltaPhysY: number }> = []
    let allowNativeMove = true
    const nativeMoveWindowByDelta = vi.fn(
      (win: Electron.BaseWindow, deltaPhysX: number, deltaPhysY: number) => {
        moveCalls.push({ deltaPhysX, deltaPhysY })
        if (!allowNativeMove) return false
        // Simulate Win32 SetWindowPos(winRect.left + deltaX, winRect.top + deltaY, ..., SWP_NOSIZE):
        // preserves Electron's hidden-titlebar HWND offset (-8px/-12px) and updates x/y without resize.
        const target = win as unknown as DpiInflatingBrowserWindow & {
          moveByPhysDeltaForTest: (dx: number, dy: number) => void
        }
        target.moveByPhysDeltaForTest(deltaPhysX, deltaPhysY)
        return true
      },
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      nativeFrameInsetsProvider: () => ({ left: 7, right: 7, top: 0, bottom: 7 }),
      nativeMoveWindowByDelta,
    })

    const anchorWin = new MockBrowserWindow({ x: 400, y: 100, width: 520, height: 780 })
    const panelWin = Object.assign(
      new DpiInflatingBrowserWindow({ x: 100, y: 100, width: 400, height: 600 }, { deltaW: 2, deltaH: 1 }),
      {
        moveByPhysDeltaForTest(this: DpiInflatingBrowserWindow, dxPhys: number, dyPhys: number) {
          const cur = this.getBounds()
          const scale = cur.x + cur.width / 2 < 0 ? 1 : 1.5
          const curPhysX = Math.round(cur.x * scale)
          const curPhysY = Math.round(cur.y * scale)
          ;(this as unknown as { bounds: WindowBounds }).bounds = {
            x: Math.round((curPhysX + dxPhys) / scale),
            y: Math.round((curPhysY + dyPhys) / scale),
            width: cur.width,
            height: cur.height,
          }
          this.emit('move')
        },
      },
    )

    const resizeSpy = vi.fn()
    panelWin.on('resize', resizeSpy)

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 400, height: 600 },
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
    })

    // Initial register must use setBounds because height changed (600 -> 780)
    expect(panelWin.setBounds).toHaveBeenCalledTimes(1)
    expect(nativeMoveWindowByDelta).not.toHaveBeenCalled()
    expect(panelWin.getBounds()).toEqual({ x: 906, y: 100, width: 402, height: 781 })
    resizeSpy.mockClear()

    // 20 consecutive anchor drags on the same 150% monitor use nativeMoveWindowByDelta ONLY — zero setBounds, zero resize events
    for (let i = 1; i <= 20; i++) {
      anchorWin.setBounds({ x: 400 + i * 4, y: 100 + (i % 3) * 2, width: 520, height: 780 })
    }
    expect(panelWin.setBounds).toHaveBeenCalledTimes(1)
    expect(nativeMoveWindowByDelta).toHaveBeenCalledTimes(20)
    expect(resizeSpy).not.toHaveBeenCalled()
    expect(panelWin.getBounds()).toEqual({ x: 986, y: 104, width: 402, height: 781 })
    // Last step moved +4 DIP X (+6px) and +2 DIP Y (+3px) at 1.5x
    expect(moveCalls.at(-1)).toEqual({ deltaPhysX: 6, deltaPhysY: 3 })

    // Overhang at left edge of 150% monitor (target.x = -7 while body is on 150% monitor) uses dipToScreenRect(null, target)
    mgr.setToolPanelMode('left')
    anchorWin.setBounds({ x: 393, y: 100, width: 520, height: 780 })
    // Left dock: 393 - 400 + 14 = 7; push anchor to x=379 => child x = -7 (overhangs into x<0, centerX=193 stays on 150% monitor)
    anchorWin.setBounds({ x: 379, y: 100, width: 520, height: 780 })
    expect(screen.dipToScreenRect).toHaveBeenLastCalledWith(
      null,
      expect.objectContaining({ x: -7, y: 100, width: 400, height: 780 }),
    )
    // Delta from x=7 (11px at 1.5x) to x=-7 (-10px at 1.5x) is -21px (scaled in 150% right monitor, not 100% left)
    expect(moveCalls.at(-1)).toEqual({ deltaPhysX: -21, deltaPhysY: 0 })
    expect(panelWin.getBounds().x).toBe(-7)
    expect(panelWin.setBounds).toHaveBeenCalledTimes(1)

    // Resizing anchor height forces fallback to setBounds (height changed 780 -> 820)
    anchorWin.setBounds({ x: 379, y: 100, width: 520, height: 820 })
    expect(panelWin.setBounds).toHaveBeenCalledTimes(2)

    // Programmatic syncWindowSize width change forces fallback to setBounds
    mgr.syncWindowSize('toolPanel:main', { width: 440 })
    mgr.syncAllDockedWindows()
    expect(panelWin.setBounds).toHaveBeenCalledTimes(3)

    // Dragging anchor across to left 100% DPI monitor (scaleFactor 1.5 -> 1.0) falls back to setBounds
    const nativeCountBeforeCrossDpi = nativeMoveWindowByDelta.mock.calls.length
    anchorWin.setBounds({ x: -1000, y: 100, width: 520, height: 820 })
    expect(panelWin.setBounds).toHaveBeenCalledTimes(4)
    expect(nativeMoveWindowByDelta).toHaveBeenCalledTimes(nativeCountBeforeCrossDpi)

    // Subsequent same-DPI drags on the 100% monitor resume nativeMoveWindowByDelta
    anchorWin.setBounds({ x: -960, y: 120, width: 520, height: 820 })
    expect(panelWin.setBounds).toHaveBeenCalledTimes(4)
    expect(nativeMoveWindowByDelta).toHaveBeenCalledTimes(nativeCountBeforeCrossDpi + 1)

    // If nativeMoveWindowByDelta returns false (e.g. SetWindowPos failure), cleanly falls back to setBounds
    allowNativeMove = false
    anchorWin.setBounds({ x: -920, y: 120, width: 520, height: 820 })
    expect(panelWin.setBounds).toHaveBeenCalledTimes(5)

    mgr.dispose()
  })

  it('uses DIP pure-translation move on darwin without dipToScreenRect churn, and falls back on cross-scale or failure', () => {
    const dir = makeTempDir()
    const displayLeft = {
      id: 1,
      workArea: { x: -1920, y: 0, width: 1920, height: 1040 },
      scaleFactor: 1,
    }
    const displayRight = {
      id: 2,
      workArea: { x: 0, y: 0, width: 1707, height: 912 },
      scaleFactor: 2,
    }

    vi.mocked(screen.getDisplayMatching).mockImplementation((rect) => {
      const centerX = rect.x + rect.width / 2
      return (centerX < 0 ? displayLeft : displayRight) as unknown as Electron.Display
    })
    vi.mocked(screen.dipToScreenRect).mockClear()

    const dipMoveCalls: Array<{ deltaDipX: number; deltaDipY: number }> = []
    let allowMacMove = true
    const nativeMoveWindowByDipDelta = vi.fn(
      (win: Electron.BaseWindow, deltaDipX: number, deltaDipY: number) => {
        dipMoveCalls.push({ deltaDipX, deltaDipY })
        if (!allowMacMove) return false
        const target = win as unknown as MockBrowserWindow & {
          moveByDipDeltaForTest: (dx: number, dy: number) => void
        }
        target.moveByDipDeltaForTest(deltaDipX, deltaDipY)
        return true
      },
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      nativeMoveWindowByDipDelta,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 520, height: 780 })
    const companionWin = Object.assign(
      new MockBrowserWindow({ x: 0, y: 0, width: 380, height: 600 }),
      {
        moveByDipDeltaForTest(this: MockBrowserWindow, dx: number, dy: number) {
          const cur = this.getBounds()
          ;(this as unknown as { bounds: WindowBounds }).bounds = {
            x: cur.x + dx,
            y: cur.y + dy,
            width: cur.width,
            height: cur.height,
          }
          this.emit('move')
        },
      },
    )

    const resizeSpy = vi.fn()
    companionWin.on('resize', resizeSpy)

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:mac',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 380, height: 600 },
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
    })

    // Initial register changes height (600 -> 780), so it uses setBounds
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(nativeMoveWindowByDipDelta).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: 820, y: 100, width: 380, height: 780 })

    // 15 drags on the same Retina display use DIP pure-translation ONLY: zero setBounds, zero dipToScreenRect, zero resize
    for (let i = 1; i <= 15; i++) {
      anchorWin.setBounds({ x: 300 + i * 5, y: 100 + (i % 3) * 4, width: 520, height: 780 })
    }
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(nativeMoveWindowByDipDelta).toHaveBeenCalledTimes(15)
    expect(screen.dipToScreenRect).not.toHaveBeenCalled()
    expect(resizeSpy).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: 895, y: 100, width: 380, height: 780 })
    expect(dipMoveCalls[0]).toEqual({ deltaDipX: 5, deltaDipY: 4 })

    // Cross-scaleFactor display move (2 -> 1) falls back cleanly to setBounds
    const callsBeforeCrossDisplay = nativeMoveWindowByDipDelta.mock.calls.length
    anchorWin.setBounds({ x: -1000, y: 100, width: 520, height: 780 })
    expect(companionWin.setBounds).toHaveBeenCalledTimes(2)
    expect(nativeMoveWindowByDipDelta).toHaveBeenCalledTimes(callsBeforeCrossDisplay)

    // Subsequent drags on the 1x display resume nativeMoveWindowByDipDelta
    anchorWin.setBounds({ x: -960, y: 120, width: 520, height: 780 })
    expect(companionWin.setBounds).toHaveBeenCalledTimes(2)
    expect(nativeMoveWindowByDipDelta).toHaveBeenCalledTimes(callsBeforeCrossDisplay + 1)
    expect(dipMoveCalls.at(-1)).toEqual({ deltaDipX: 40, deltaDipY: 20 })

    // Native move failure falls back to setBounds
    allowMacMove = false
    anchorWin.setBounds({ x: -920, y: 120, width: 520, height: 780 })
    expect(companionWin.setBounds).toHaveBeenCalledTimes(3)

    mgr.dispose()
  })

  it('attaches native child windows on darwin for lockstep drag with zero move calls, detaches on screen-edge clamp/fullscreen/drag-away, and ignores lockstep child move echo', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const attachedChildren = new Set<Electron.BaseWindow>()

    const nativeAttachChildWindow = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) => {
      attachedChildren.add(child)
      return true
    })
    const nativeDetachChildWindow = vi.fn((_parent: Electron.BaseWindow | null, child: Electron.BaseWindow) => {
      attachedChildren.delete(child)
      return true
    })
    const nativeMoveWindowByDipDelta = vi.fn(
      (win: Electron.BaseWindow, deltaDipX: number, deltaDipY: number) => {
        const target = win as unknown as MockBrowserWindow & {
          translateBy: (dx: number, dy: number) => void
        }
        target.translateBy(deltaDipX, deltaDipY)
        return true
      },
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      nativeMoveWindowByDipDelta,
      nativeAttachChildWindow,
      nativeDetachChildWindow,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 600, height: 700 })
    // Simulate WindowServer moving attached child windows atomically with the anchor before JS 'move'
    const originalAnchorSetBounds = anchorWin.setBounds
    anchorWin.setBounds = vi.fn((next: WindowBounds) => {
      const prev = anchorWin.getBounds()
      const dx = next.x - prev.x
      const dy = next.y - prev.y
      for (const child of attachedChildren) {
        const c = child as unknown as MockBrowserWindow & {
          translateBy: (dx: number, dy: number) => void
        }
        c.translateBy(dx, dy)
      }
      originalAnchorSetBounds(next)
    })

    const companionWin = Object.assign(
      new MockBrowserWindow({ x: 0, y: 0, width: 360, height: 700 }),
      {
        translateBy(this: MockBrowserWindow, dx: number, dy: number) {
          const cur = this.getBounds()
          ;(this as unknown as { bounds: WindowBounds }).bounds = {
            x: cur.x + dx,
            y: cur.y + dy,
            width: cur.width,
            height: cur.height,
          }
          this.emit('move')
        },
      },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:mac-child',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 360, height: 700 },
      defaultDockSide: 'right',
    })

    // Initially aligned and attached
    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 360, height: 700 })
    expect(nativeAttachChildWindow).toHaveBeenCalledTimes(1)
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    companionWin.setBounds.mockClear()
    nativeMoveWindowByDipDelta.mockClear()

    // While attached and away from screen edge, moving anchor does ZERO setBounds and ZERO moveByDelta calls
    anchorWin.setBounds({ x: 400, y: 140, width: 600, height: 700 })
    anchorWin.setBounds({ x: 460, y: 160, width: 600, height: 700 })
    expect(companionWin.getBounds()).toEqual({ x: 1060, y: 160, width: 360, height: 700 })
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(nativeMoveWindowByDipDelta).not.toHaveBeenCalled()
    expect(nativeDetachChildWindow).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(mgr.getPlacement('companion:mac-child')?.dockSide).toBe('right')

    // Pushing anchor near right edge (x = 1100 => desired child x = 1700, clamped to 1920 - 360 = 1560) detaches child
    anchorWin.setBounds({ x: 1100, y: 160, width: 600, height: 700 })
    expect(nativeDetachChildWindow).toHaveBeenCalledTimes(1)
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)
    expect(companionWin.getBounds()).toEqual({ x: 1560, y: 160, width: 360, height: 700 })

    // Moving anchor back into un-clamped region re-attaches child
    anchorWin.setBounds({ x: 500, y: 160, width: 600, height: 700 })
    expect(nativeAttachChildWindow).toHaveBeenCalledTimes(2)
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)
    expect(companionWin.getBounds()).toEqual({ x: 1100, y: 160, width: 360, height: 700 })

    // Fullscreen detaches and leaving fullscreen re-attaches
    anchorWin.emit('enter-full-screen')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)
    anchorWin.emit('leave-full-screen')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    // User independently drags companion > 40px away => detaches and transitions dockSide to 'none'
    companionWin.translateBy(80, 0)
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:mac-child')?.dockSide).toBe('none')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    vi.useRealTimers()
    mgr.dispose()
  })

  it('defers snap and snap-back until mouse release on darwin (zero mid-drag jitter) and detaches native child on drag start', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    let mouseDown = false
    const dragListeners = new Set<(isMouseUp: boolean) => void>()
    const emitMouseUp = (): void => {
      for (const cb of Array.from(dragListeners)) {
        cb(true)
      }
    }
    const attachedChildren = new Set<Electron.BaseWindow>()

    const nativeAttachChildWindow = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) => {
      attachedChildren.add(child)
      return true
    })
    const nativeDetachChildWindow = vi.fn((_parent: Electron.BaseWindow | null, child: Electron.BaseWindow) => {
      attachedChildren.delete(child)
      return true
    })

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      isPrimaryMouseButtonPressed: () => mouseDown,
      registerPrimaryMouseDragListener: (cb) => {
        dragListeners.add(cb)
        return () => {
          dragListeners.delete(cb)
        }
      },
      nativeAttachChildWindow,
      nativeDetachChildWindow,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 600, height: 700 })
    const companionWin = new MockBrowserWindow({ x: 0, y: 0, width: 360, height: 700 })
    const simulateInteractiveMove = (nextBounds: WindowBounds): void => {
      ;(companionWin as unknown as { bounds: WindowBounds }).bounds = { ...nextBounds }
      companionWin.emit('move')
    }

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:mac-drag',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 360, height: 700 },
      defaultDockSide: 'right',
    })

    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 360, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)
    companionWin.setBounds.mockClear()

    // 1. Pulling < 40px while holding mouse button must detach immediately and NEVER yank back over 500ms pause
    mouseDown = true
    simulateInteractiveMove({ x: 920, y: 100, width: 360, height: 700 })
    expect(nativeDetachChildWindow).toHaveBeenCalledTimes(1)
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    vi.advanceTimersByTime(500)
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: 920, y: 100, width: 360, height: 700 })

    // Even external syncAllDockedWindows() mid-drag must NOT hijack the dragged window
    mgr.syncAllDockedWindows()
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    // Releasing mouse inside 40px (handled via polling fallback even if mouseUp event was swallowed) snaps back cleanly ONCE
    mouseDown = false
    vi.advanceTimersByTime(40)
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 360, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    companionWin.setBounds.mockClear()

    // 2. Pulling > 40px and releasing via mouseUp event cleanly commits 'none' without snapping back
    mouseDown = true
    simulateInteractiveMove({ x: 925, y: 100, width: 360, height: 700 })
    vi.advanceTimersByTime(250)
    simulateInteractiveMove({ x: 970, y: 115, width: 360, height: 700 })
    vi.advanceTimersByTime(250)
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(mgr.getPlacement('companion:mac-drag')?.dockSide).toBe('right')

    mouseDown = false
    emitMouseUp()
    expect(mgr.getPlacement('companion:mac-drag')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: 970, y: 115, width: 360, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    // 3. Dragging back into <= 24px snap zone while still holding mouse button must NOT prematurely snap/attach
    mouseDown = true
    simulateInteractiveMove({ x: 912, y: 110, width: 360, height: 700 })
    vi.advanceTimersByTime(500)
    expect(mgr.getPlacement('companion:mac-drag')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    // Releasing mouse commits snap and re-attaches once cleanly
    mouseDown = false
    emitMouseUp()
    expect(mgr.getPlacement('companion:mac-drag')?.dockSide).toBe('right')
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 360, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    vi.useRealTimers()
    mgr.dispose()
  })

  it('defers snap/detach during win32 WM_ENTERSIZEMOVE..WM_EXITSIZEMOVE drag loop and prevents left-edge resize detach', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const hookedHandlers = new Map<number, () => void>()
    const nativeMoveWindowByDelta = vi.fn(() => false)

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 600, height: 700 })
    const companionWin = Object.assign(
      new MockBrowserWindow({ x: 0, y: 0, width: 360, height: 700 }),
      {
        hookWindowMessage: vi.fn((msg: number, cb: () => void) => {
          hookedHandlers.set(msg, cb)
        }),
        unhookWindowMessage: vi.fn((msg: number) => {
          hookedHandlers.delete(msg)
        }),
      },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:win-drag',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      initialSize: { width: 360, height: 700 },
      defaultDockSide: 'right',
    })

    expect(companionWin.hookWindowMessage).toHaveBeenCalledWith(0x0231, expect.any(Function))
    expect(companionWin.hookWindowMessage).toHaveBeenCalledWith(0x0232, expect.any(Function))
    companionWin.setBounds.mockClear()

    // Enter Windows modal move loop and pause 500ms mid-drag inside 40px threshold -> zero snap-back
    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 920,
      y: 100,
      width: 360,
      height: 700,
    }
    companionWin.emit('move')
    vi.advanceTimersByTime(500)
    expect(companionWin.setBounds).not.toHaveBeenCalled()

    // Exit modal move loop -> defers out of WndProc stack cleanly, settling on next 0ms turn
    hookedHandlers.get(0x0232)?.()
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(companionWin.setBounds).toHaveBeenCalledTimes(1)
    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 360, height: 700 })

    // Left-edge resize changes both x (-60px, > 40px detach gap!) and width (+60px); must stay docked
    companionWin.setBounds.mockClear()
    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 840,
      y: 100,
      width: 420,
      height: 700,
    }
    companionWin.emit('move')
    companionWin.emit('resize')
    hookedHandlers.get(0x0232)?.()
    vi.advanceTimersByTime(0)
    expect(mgr.getPlacement('companion:win-drag')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 900, y: 100, width: 420, height: 700 })

    // Partial hook registration failure still unhooks earlier successful messages cleanly
    const partialHooks = new Set<number>()
    const partialWin = Object.assign(new MockBrowserWindow({ x: 1300, y: 100, width: 320, height: 700 }), {
      hookWindowMessage: vi.fn((msg: number) => {
        if (msg === 0x0232) throw new Error('hook failed')
        partialHooks.add(msg)
      }),
      unhookWindowMessage: vi.fn((msg: number) => {
        partialHooks.delete(msg)
      }),
    })
    mgr.registerWindow({
      windowKey: 'companion:win-partial-hook',
      kind: 'companion',
      win: partialWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'none',
    })
    expect(partialHooks.has(0x0231)).toBe(true)

    mgr.dispose()
    expect(companionWin.unhookWindowMessage).toHaveBeenCalledWith(0x0231)
    expect(companionWin.unhookWindowMessage).toHaveBeenCalledWith(0x0232)
    expect(partialWin.unhookWindowMessage).toHaveBeenCalledWith(0x0231)
    expect(partialHooks.size).toBe(0)
    vi.useRealTimers()
  })

  it('respects preceding stackOffset and clamped workArea in detectSnapTarget and stacked runtime drag', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const anchor: WindowBounds = { x: 400, y: 100, width: 520, height: 780 }

    // Clamped docked child on right edge keeps dockSide on vertical nudge, detaches when pulled away from clamped X
    const nearRightAnchor: WindowBounds = { x: 1100, y: 100, width: 600, height: 700 }
    expect(
      detectSnapTarget({
        anchorBounds: nearRightAnchor,
        childBounds: { x: 1560, y: 120, width: 360, height: 700 },
        currentDockSide: 'right',
        workArea: WORK_AREA,
      }),
    ).toBe('right')
    expect(
      detectSnapTarget({
        anchorBounds: nearRightAnchor,
        childBounds: { x: 1490, y: 100, width: 360, height: 700 },
        currentDockSide: 'right',
        workArea: WORK_AREA,
      }),
    ).toBe('none')

    // Stacked companion snaps cleanly onto outer edge of docked toolPanel and stays docked on nudge
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta: () => false,
    })
    const anchorWin = new MockBrowserWindow(anchor)
    const panelWin = new MockBrowserWindow({ x: 0, y: 0, width: 380, height: 780 })
    const companionWin = new MockBrowserWindow({ x: 1400, y: 120, width: 320, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
    })
    mgr.registerWindow({
      windowKey: 'companion:stacked',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'none',
    })

    // panelWin occupies [920, 1300]; drag companion near 1315 (<= 24px from toolPanel outer edge)
    companionWin.setBounds({ x: 1315, y: 110, width: 320, height: 700 })
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:stacked')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 1300, y: 100, width: 320, height: 700 })

    // Nudge 20px outside toolPanel edge (<= 40px) -> stays docked instead of wrongly measuring from anchor (400px away)
    companionWin.setBounds({ x: 1320, y: 100, width: 320, height: 700 })
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:stacked')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 1300, y: 100, width: 320, height: 700 })

    vi.useRealTimers()
    mgr.dispose()
  })

  it('pre-detaches native child on child focus, keeps suppressed until anchor focus/move, and heals native pre-detach drift', () => {
    const dir = makeTempDir()
    const attachedChildren = new Set<Electron.BaseWindow>()

    const nativeAttachChildWindow = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) => {
      attachedChildren.add(child)
      return true
    })
    const nativeDetachChildWindow = vi.fn((_parent: Electron.BaseWindow | null, child: Electron.BaseWindow) => {
      attachedChildren.delete(child)
      return true
    })
    const nativeIsChildWindowAttached = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) =>
      attachedChildren.has(child),
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      nativeAttachChildWindow,
      nativeDetachChildWindow,
      nativeIsChildWindowAttached,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 600, height: 700 })
    const companionWin = new MockBrowserWindow({ x: 0, y: 0, width: 360, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:focus-predetach',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    // Focusing docked child detaches native AppKit parent-child link BEFORE drag starts
    companionWin.emit('focus')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    // Unrelated syncs (e.g., companion layout sync) do not prematurely re-attach while child holds focus
    mgr.syncAllDockedWindows()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)

    // Focusing anchor re-attaches immediately
    anchorWin.emit('focus')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    // Simulate native C++ mouseDown/hover pre-detach without JS focus: nativeIsChildWindowAttached returns false,
    // so anchor focus/move immediately heals attachment
    attachedChildren.delete(companionWin as unknown as Electron.BaseWindow)
    anchorWin.emit('focus')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    // Anchor move also clears child focus suppression and re-attaches
    companionWin.emit('focus')
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)
    anchorWin.setBounds({ x: 340, y: 100, width: 600, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    // Anchor hide/minimize detaches child cleanly; show/restore re-attaches
    anchorWin.hide()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)
    anchorWin.showInactive()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)
    anchorWin.minimize()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(false)
    anchorWin.restore()
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)

    mgr.dispose()
  })

  it('clears accidental isUserDragging during anchor drag echo mismatches and uses clamped inner widths for stacked snap', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    let mouseDown = false
    const attachedChildren = new Set<Electron.BaseWindow>()

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      isPrimaryMouseButtonPressed: () => mouseDown,
      nativeAttachChildWindow: (_p, c) => {
        attachedChildren.add(c)
        return true
      },
      nativeDetachChildWindow: (_p, c) => {
        attachedChildren.delete(c)
        return true
      },
      nativeIsChildWindowAttached: (_p, c) => attachedChildren.has(c),
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 520, height: 700 })
    const companionWin = new MockBrowserWindow({ x: 0, y: 0, width: 320, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:echo-recovery',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    // Simulate a 1px echo timing mismatch arriving right before anchor moves while mouse is down:
    // anchor activity must clear accidental isUserDragging so companion does not freeze behind anchor.
    mouseDown = true
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 822,
      y: 100,
      width: 320,
      height: 700,
    }
    companionWin.emit('move')
    anchorWin.setBounds({ x: 340, y: 100, width: 520, height: 700 })
    expect(companionWin.getBounds()).toEqual({ x: 860, y: 100, width: 320, height: 700 })
    expect(attachedChildren.has(companionWin as unknown as Electron.BaseWindow)).toBe(true)
    mouseDown = false

    // Clamped inner toolPanel (desiredWidth 2400 > workArea 1920 -> clamped to 1920):
    // stacked outer companion must measure against clamped 1920 width, not unclamped 2400.
    const narrowMgr = new WindowDockManager({
      profileDataDir: makeTempDir(),
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta: () => false,
    })
    const smallAnchor = new MockBrowserWindow({ x: 0, y: 0, width: 400, height: 700 })
    const widePanel = new MockBrowserWindow({ x: 0, y: 0, width: 2400, height: 700 })
    const outerCompanion = new MockBrowserWindow({ x: 1600, y: 0, width: 320, height: 700 })

    narrowMgr.setAnchorWindow(smallAnchor as unknown as Electron.BrowserWindow)
    narrowMgr.registerWindow({
      windowKey: 'toolPanel:wide',
      kind: 'toolPanel',
      win: widePanel as unknown as Electron.BrowserWindow,
      initialSize: { width: 2400, height: 700 },
      defaultDockSide: 'right',
    })
    narrowMgr.registerWindow({
      windowKey: 'companion:outer',
      kind: 'companion',
      win: outerCompanion as unknown as Electron.BrowserWindow,
      defaultDockSide: 'none',
    })

    // Effective stack edge = 400 + 1920 = 2320; drag outerCompanion to 2330 (<= 24px from 2320)
    ;(outerCompanion as unknown as { bounds: WindowBounds }).bounds = {
      x: 2330,
      y: 0,
      width: 320,
      height: 700,
    }
    outerCompanion.emit('move')
    vi.advanceTimersByTime(150)
    expect(narrowMgr.getPlacement('companion:outer')?.dockSide).toBe('right')

    vi.useRealTimers()
    mgr.dispose()
    narrowMgr.dispose()
  })

  it('skips fullscreen/maximized windows, honors child alwaysOnTop mismatch, re-snaps drifted lastSyncedBounds, and guards placement/lifecycle/metrics', () => {
    vi.useFakeTimers()
    const attached = new Set<Electron.BaseWindow>()
    const frameSpy = vi.fn(() => null)
    const mgr = new WindowDockManager({
      profileDataDir: makeTempDir(),
      platform: 'darwin',
      nativeFrameInsetsProvider: frameSpy,
      nativeAttachChildWindow: (_p, c) => {
        attached.add(c)
        return true
      },
      nativeDetachChildWindow: (_p, c) => {
        attached.delete(c)
        return true
      },
      nativeIsChildWindowAttached: (_p, c) => attached.has(c),
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 520, height: 700 })
    const childWin = new MockBrowserWindow({ x: 820, y: 100, width: 320, height: 700 }) as MockBrowserWindow & {
      maximizedState?: boolean
      fullScreenState?: boolean
      isMaximized: () => boolean
      isFullScreen: () => boolean
    }
    childWin.maximizedState = false
    childWin.fullScreenState = false
    childWin.isMaximized = () => Boolean(childWin.maximizedState)
    childWin.isFullScreen = () => Boolean(childWin.fullScreenState)

    let allowPersist = true
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:hardening',
      kind: 'companion',
      win: childWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
      shouldPersistPlacement: () => allowPersist,
    })

    // Child always-on-top mismatch detaches child instead of binding wrong z-order
    childWin.setAlwaysOnTop(true)
    childWin.emit('always-on-top-changed', {}, true)
    expect(attached.has(childWin as unknown as Electron.BaseWindow)).toBe(false)
    childWin.setAlwaysOnTop(false)
    childWin.emit('always-on-top-changed', {}, false)
    expect(attached.has(childWin as unknown as Electron.BaseWindow)).toBe(true)

    // Maximized child does not get yanked back by syncAllDockedWindows and resize while maximized does not mutate desiredSize
    childWin.maximizedState = true
    ;(childWin as unknown as { bounds: WindowBounds }).bounds = { x: 0, y: 0, width: 1920, height: 1040 }
    childWin.emit('resize')
    childWin.setBounds.mockClear()
    mgr.syncAllDockedWindows()
    expect(childWin.setBounds).not.toHaveBeenCalled()
    expect(attached.has(childWin as unknown as Electron.BaseWindow)).toBe(false)
    childWin.maximizedState = false
    childWin.emit('unmaximize')
    expect(mgr.getPlacement('companion:hardening')?.bounds?.width).toBe(320)

    // Stale lastSyncedBounds still re-snaps when OS moved window away from target without invalidating cache
    const expectedDockedBounds = childWin.getBounds()
    ;(childWin as unknown as { bounds: WindowBounds }).bounds = {
      ...expectedDockedBounds,
      x: expectedDockedBounds.x + 120,
    }
    childWin.setBounds.mockClear()
    mgr.syncAllDockedWindows()
    expect(childWin.getBounds()).toEqual(expectedDockedBounds)

    // shouldPersistPlacement() === false prevents syncAllDockedWindows & setCompanionMode from overwriting saved width
    allowPersist = false
    mgr.syncWindowSize('companion:hardening', { width: 960, height: 700 })
    mgr.syncAllDockedWindows()
    expect(mgr.getPlacement('companion:hardening')?.bounds?.width).toBe(320)
    mgr.setCompanionMode('left')
    expect(mgr.getPlacement('companion:hardening')?.bounds?.width).toBe(320)
    expect(mgr.getPlacement('companion:hardening')?.dockSide).toBe('left')
    mgr.setCompanionMode('right')
    allowPersist = true
    mgr.syncWindowSize('companion:hardening', { width: 320, height: 700 })
    mgr.syncAllDockedWindows()

    // M-19: Releasing dragged child far away and focusing anchor before 120ms settle settles to 'none' instead of yanking back
    ;(childWin as unknown as { bounds: WindowBounds }).bounds = { x: 1500, y: 200, width: 320, height: 700 }
    childWin.emit('move')
    anchorWin.emit('focus')
    expect(mgr.getPlacement('companion:hardening')?.dockSide).toBe('none')

    // H-17 & M-15: stale window closed after re-registration does not delete new entry; handleDisplayMetricsChanged re-syncs
    const replacementWin = new MockBrowserWindow({ x: 820, y: 100, width: 320, height: 700 })
    mgr.registerWindow({
      windowKey: 'companion:hardening',
      kind: 'companion',
      win: replacementWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    childWin.emit('closed')
    expect(mgr.getPlacement('companion:hardening')?.dockSide).toBe('right')
    replacementWin.setBounds({ x: 1000, y: 200, width: 320, height: 700 })
    frameSpy.mockClear()
    mgr.handleDisplayMetricsChanged()
    expect(frameSpy).toHaveBeenCalled()

    vi.useRealTimers()
    mgr.dispose()
  })

  it('detaches macOS native child windows on anchor blur, keeps them detached while unfocused, and re-attaches on focus', () => {
    const dir = makeTempDir()
    const attachedChildren = new Set<Electron.BaseWindow>()

    const nativeAttachChildWindow = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) => {
      attachedChildren.add(child)
      return true
    })
    const nativeDetachChildWindow = vi.fn((_parent: Electron.BaseWindow | null, child: Electron.BaseWindow) => {
      attachedChildren.delete(child)
      return true
    })
    const nativeIsChildWindowAttached = vi.fn((_parent: Electron.BaseWindow, child: Electron.BaseWindow) =>
      attachedChildren.has(child),
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'darwin',
      nativeAttachChildWindow,
      nativeDetachChildWindow,
      nativeIsChildWindowAttached,
    })

    let anchorFocused = true
    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 600, height: 700 }) as MockBrowserWindow & {
      isFocused: () => boolean
    }
    anchorWin.isFocused = () => anchorFocused

    const toolPanelWin = new MockBrowserWindow({ x: 0, y: 0, width: 400, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: toolPanelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    expect(attachedChildren.has(toolPanelWin as unknown as Electron.BaseWindow)).toBe(true)

    // Losing anchor focus detaches the native child window immediately.
    anchorFocused = false
    anchorWin.emit('blur')
    expect(attachedChildren.has(toolPanelWin as unknown as Electron.BaseWindow)).toBe(false)

    // Syncing while anchor is unfocused still aligns bounds if anchor moved, but stays detached natively.
    anchorWin.setBounds({ x: 360, y: 100, width: 600, height: 700 })
    mgr.syncAllDockedWindows()
    expect(toolPanelWin.getBounds()).toEqual({ x: 960, y: 100, width: 400, height: 700 })
    expect(attachedChildren.has(toolPanelWin as unknown as Electron.BaseWindow)).toBe(false)

    // Regaining anchor focus re-attaches cleanly.
    anchorFocused = true
    anchorWin.emit('focus')
    expect(attachedChildren.has(toolPanelWin as unknown as Electron.BaseWindow)).toBe(true)

    // Disposing unregisters the blur listener so subsequent blur events do not call nativeDetachChildWindow.
    nativeDetachChildWindow.mockClear()
    mgr.dispose()
    expect(nativeDetachChildWindow).toHaveBeenCalledTimes(1)
    nativeDetachChildWindow.mockClear()
    anchorFocused = false
    anchorWin.emit('blur')
    expect(nativeDetachChildWindow).not.toHaveBeenCalled()
  })

  it('never auto-snaps across monitors, detaches docked windows dragged across mixed-DPI displays, and blocks severe anchor-overlap snaps', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    // Dual-monitor Issue #10 layout: left vertical display (100% DPI) beside right primary display (150% DPI)
    const leftPortraitDisplay = {
      id: 2,
      workArea: { x: -1080, y: 0, width: 1080, height: 1880 },
      scaleFactor: 1,
    }
    const rightPrimaryDisplay = {
      id: 1,
      workArea: { x: 0, y: 0, width: 1707, height: 912 },
      scaleFactor: 1.5,
    }
    vi.mocked(screen.getDisplayMatching).mockImplementation((rect) => {
      const centerX = rect.x + rect.width / 2
      return (centerX < 0 ? leftPortraitDisplay : rightPrimaryDisplay) as unknown as Electron.Display
    })

    // Pure geometry: sameDisplay=false always returns 'none' even when flush across monitor seam
    const anchorAtLeftEdge: WindowBounds = { x: 0, y: 0, width: 460, height: 900 }
    expect(
      detectSnapTarget({
        anchorBounds: anchorAtLeftEdge,
        childBounds: { x: -420, y: 400, width: 420, height: 700 },
        currentDockSide: 'none',
        workArea: rightPrimaryDisplay.workArea,
        sameDisplay: false,
      }),
    ).toBe('none')

    // Pure geometry: even on the same display, refuse auto-snapping onto a side that clamps >= 50% over the anchor
    expect(
      detectSnapTarget({
        anchorBounds: anchorAtLeftEdge,
        childBounds: { x: -420, y: 100, width: 420, height: 700 },
        currentDockSide: 'none',
        workArea: rightPrimaryDisplay.workArea,
        sameDisplay: true,
      }),
    ).toBe('none')

    // Runtime: companion placed in bottom-right of left vertical monitor (touching x=0 seam) must NOT snap onto Display 1
    const hookedHandlers = new Map<number, () => void>()
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta: () => false,
    })

    const anchorWin = new MockBrowserWindow(anchorAtLeftEdge)
    const companionWin = Object.assign(
      new MockBrowserWindow({ x: -420, y: 400, width: 420, height: 700 }),
      {
        hookWindowMessage: vi.fn((msg: number, cb: () => void) => {
          hookedHandlers.set(msg, cb)
        }),
        unhookWindowMessage: vi.fn((msg: number) => {
          hookedHandlers.delete(msg)
        }),
      },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:dual-mon',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'none',
      autoFlipSideWhenBlocked: true,
    })

    companionWin.setBounds.mockClear()
    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: -420,
      y: 420,
      width: 420,
      height: 700,
    }
    companionWin.emit('move')
    hookedHandlers.get(0x0232)?.()
    vi.advanceTimersByTime(0)
    expect(mgr.getPlacement('companion:dual-mon')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: -420, y: 420, width: 420, height: 700 })

    // Dock companion on the right of Display 1, then drag it onto Display 2 (mixed-DPI triggers BOTH 'move' AND 'resize')
    mgr.setWindowDockSide('companion:dual-mon', 'right')
    expect(companionWin.getBounds()).toEqual({ x: 460, y: 0, width: 420, height: 700 })
    companionWin.setBounds.mockClear()

    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: -500,
      y: 350,
      width: 360,
      height: 600,
    }
    companionWin.emit('move')
    companionWin.emit('resize')
    hookedHandlers.get(0x0232)?.()
    vi.advanceTimersByTime(0)

    expect(mgr.getPlacement('companion:dual-mon')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: -500, y: 350, width: 360, height: 600 })

    // Reopening a companion whose saved dockSide was 'left' while anchor is flush at x=0 flips to 'right' instead of covering anchor
    mgr.setWindowDockSide('companion:dual-mon', 'left')
    // autoFlipSideWhenBlocked flips severely crushed left -> right immediately on sync
    expect(mgr.getPlacement('companion:dual-mon')?.dockSide).toBe('right')
    expect(companionWin.getBounds().x).toBe(460)

    // Same-monitor titlebar drag with incidental 1px DPI resize jitter detaches instead of snapping back
    companionWin.setBounds.mockClear()
    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 700,
      y: 80,
      width: 361,
      height: 600,
    }
    companionWin.emit('move')
    companionWin.emit('resize')
    hookedHandlers.get(0x0232)?.()
    vi.advanceTimersByTime(0)
    expect(mgr.getPlacement('companion:dual-mon')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()

    // Undocked window moved without WM_ENTERSIZEMOVE (e.g. SetWindowPos / macOS) with +1px fractional-DPI height jitter still snaps
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 472,
      y: 20,
      width: 361,
      height: 601,
    }
    companionWin.emit('move')
    companionWin.emit('resize')
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:dual-mon')?.dockSide).toBe('right')

    vi.useRealTimers()
    mgr.dispose()
  })

  it('does not clobber active drag or pending move settle when syncWindowSize runs mid-load', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    const hookedHandlers = new Map<number, () => void>()
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta: () => false,
    })

    const anchorWin = new MockBrowserWindow({ x: 300, y: 100, width: 520, height: 780 })
    const companionWin = Object.assign(
      new MockBrowserWindow({ x: 0, y: 0, width: 380, height: 700 }),
      {
        hookWindowMessage: vi.fn((msg: number, cb: () => void) => {
          hookedHandlers.set(msg, cb)
        }),
        unhookWindowMessage: vi.fn((msg: number) => {
          hookedHandlers.delete(msg)
        }),
      },
    )

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:mid-load',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'left',
    })
    expect(companionWin.getBounds()).toEqual({ x: 0, y: 100, width: 380, height: 700 })
    companionWin.setBounds.mockClear()

    // User starts dragging the docked companion rightward while page finishes loading
    hookedHandlers.get(0x0231)?.()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 825,
      y: 120,
      width: 380,
      height: 700,
    }
    companionWin.emit('move')
    expect(mgr.isWindowDragging('companion:mid-load')).toBe(true)

    // Programmatic syncWindowSize + syncAllDockedWindows mid-drag must NOT cancel drag or yank back to left
    mgr.syncWindowSize('companion:mid-load', { width: 400 })
    mgr.syncAllDockedWindows()
    expect(mgr.isWindowDragging('companion:mid-load')).toBe(true)
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds().x).toBe(825)

    // Releasing mouse settles cleanly to the right edge (within 24px of 300 + 520 = 820)
    hookedHandlers.get(0x0232)?.()
    // Even if syncWindowSize fires before the 0ms WM_EXITSIZEMOVE timer runs, it flushes the move settle first
    mgr.syncWindowSize('companion:mid-load', { width: 400 })
    mgr.syncAllDockedWindows()
    expect(mgr.isWindowDragging('companion:mid-load')).toBe(false)
    expect(mgr.getPlacement('companion:mid-load')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 820, y: 100, width: 400, height: 700 })

    vi.useRealTimers()
    mgr.dispose()
  })

  it('honors isAutoSnapEnabled=false by preventing drag auto-snap while keeping manual docking functional', () => {
    vi.useFakeTimers()
    const dir = makeTempDir()
    let autoSnapEnabled = false
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 0, right: 0, top: 0, bottom: 0 }),
      nativeMoveWindowByDelta: () => false,
      isAutoSnapEnabled: () => autoSnapEnabled,
    })

    const anchorWin = new MockBrowserWindow({ x: 500, y: 100, width: 520, height: 780 })
    const companionWin = new MockBrowserWindow({ x: 1200, y: 100, width: 360, height: 700 })

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:opt-out',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'none',
    })

    // New windows without saved placement default to 'none' (free) when auto-snap is disabled
    const freshCompanionInit = mgr.resolveInitialBounds({
      windowKey: 'companion:fresh-opt-out',
      kind: 'companion',
      defaultSize: { width: 360, height: 700 },
    })
    expect(freshCompanionInit.dockSide).toBe('none')

    // Dragging a free window flush against the anchor's right edge (500 + 520 = 1020) does NOT auto-snap when disabled
    companionWin.setBounds.mockClear()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 1024,
      y: 120,
      width: 360,
      height: 700,
    }
    companionWin.emit('move')
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()

    // Manual menu docking still works when auto-snap is disabled and follows anchor moves
    mgr.setWindowDockSide('companion:opt-out', 'right')
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 1020, y: 100, width: 360, height: 700 })
    anchorWin.setBounds({ x: 520, y: 100, width: 520, height: 780 })
    expect(companionWin.getBounds()).toEqual({ x: 1040, y: 100, width: 360, height: 700 })

    // Dragging an already-docked window even slightly (15px, < 40px detach threshold) or vertically detaches cleanly with zero snap-back
    companionWin.setBounds.mockClear()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 1055,
      y: 160,
      width: 360,
      height: 700,
    }
    companionWin.emit('move')
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()
    expect(companionWin.getBounds()).toEqual({ x: 1055, y: 160, width: 360, height: 700 })

    // Re-dock manually, then drag over to the opposite (left) edge: detaches to 'none' without auto-snapping left
    mgr.setWindowDockSide('companion:opt-out', 'right')
    companionWin.setBounds.mockClear()
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 160,
      y: 100,
      width: 360,
      height: 700,
    }
    companionWin.emit('move')
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('none')
    expect(companionWin.setBounds).not.toHaveBeenCalled()

    // Programmatic setBounds (shifting x + width, e.g. zoom fit near screen right edge) followed by syncWindowSize
    // must NOT treat the synthetic move echo as a user drag (keeps manually docked window docked even when auto-snap is off)
    autoSnapEnabled = false
    mgr.setWindowDockSide('companion:opt-out', 'right')
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('right')
    companionWin.setBounds({ x: 960, y: 100, width: 460, height: 700 })
    companionWin.emit('resize')
    mgr.syncWindowSize('companion:opt-out', { width: 460 })
    mgr.syncAllDockedWindows()
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('right')
    expect(companionWin.getBounds()).toEqual({ x: 1040, y: 100, width: 460, height: 700 })

    // Re-enabling auto-snap immediately restores edge snapping on the next drag
    autoSnapEnabled = true
    mgr.setWindowDockSide('companion:opt-out', 'none')
    // Programmatic zoom shift landing within 24px of anchor left edge must NOT accidentally auto-snap
    companionWin.setBounds({ x: 65, y: 100, width: 460, height: 700 })
    companionWin.emit('resize')
    mgr.syncWindowSize('companion:opt-out', { width: 460 })
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('none')

    // Real user drag into 24px snap zone does snap left
    ;(companionWin as unknown as { bounds: WindowBounds }).bounds = {
      x: 65,
      y: 110,
      width: 460,
      height: 700,
    }
    companionWin.emit('move')
    vi.advanceTimersByTime(150)
    expect(mgr.getPlacement('companion:opt-out')?.dockSide).toBe('left')
    expect(companionWin.getBounds()).toEqual({ x: 60, y: 100, width: 460, height: 700 })

    vi.useRealTimers()
    mgr.dispose()
  })

  it('does not minimize or reopen hidden docked windows when the anchor minimizes and restores on Windows', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir, platform: 'win32' })

    // Match real Win32 Electron BrowserWindow semantics:
    // - minimize() sets isMinimized=true and isVisible=false (even when already hidden)
    // - hide() sets isVisible=false while leaving isMinimized unchanged (WS_MINIMIZE persists)
    // - restore() sets isMinimized=false and isVisible=true (pops the window back onto screen)
    const createWin32Window = (bounds: WindowBounds) => {
      const win = new MockBrowserWindow(bounds)
      const state = { visible: true, minimized: false }
      win.isVisible = () => state.visible
      win.isMinimized = () => state.minimized
      win.minimize = vi.fn(() => {
        state.minimized = true
        state.visible = false
        win.emit('minimize')
      })
      win.restore = vi.fn(() => {
        state.minimized = false
        state.visible = true
        win.emit('restore')
      })
      win.showInactive = vi.fn(() => {
        state.minimized = false
        state.visible = true
        win.emit('show')
      })
      win.hide = vi.fn(() => {
        state.visible = false
        win.emit('hide')
      })
      return win
    }

    const anchorWin = createWin32Window({ x: 200, y: 100, width: 520, height: 780 })
    const panelWin = createWin32Window({ x: 720, y: 100, width: 380, height: 780 })
    const companionWin = createWin32Window({ x: 1100, y: 100, width: 400, height: 780 })

    let wantPanelVisible = true
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: panelWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
      matchAnchorHeightWhenDocked: true,
      shouldAutoShowWithAnchor: () => wantPanelVisible,
    })
    mgr.registerWindow({
      windowKey: 'companion:1',
      kind: 'companion',
      win: companionWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })

    // 1) User closes the docked tool panel (hidden, not destroyed), then minimizes & restores anchor
    wantPanelVisible = false
    panelWin.hide()
    panelWin.minimize.mockClear()
    panelWin.restore.mockClear()
    companionWin.minimize.mockClear()
    companionWin.restore.mockClear()

    anchorWin.minimize()
    expect(panelWin.minimize).not.toHaveBeenCalled()
    expect(panelWin.isMinimized()).toBe(false)
    expect(companionWin.minimize).toHaveBeenCalledTimes(1)
    expect(companionWin.isMinimized()).toBe(true)

    anchorWin.restore()
    expect(panelWin.restore).not.toHaveBeenCalled()
    expect(panelWin.isVisible()).toBe(false)
    expect(companionWin.restore).toHaveBeenCalledTimes(1)
    expect(companionWin.isVisible()).toBe(true)

    // 2) Docked window minimized by user and then hidden (Win32 keeps isMinimized=true after hide())
    // must still stay hidden on anchor minimize/restore — even without shouldAutoShowWithAnchor
    companionWin.minimize()
    companionWin.hide()
    expect(companionWin.isVisible()).toBe(false)
    expect(companionWin.isMinimized()).toBe(true)
    companionWin.minimize.mockClear()
    companionWin.restore.mockClear()

    anchorWin.minimize()
    expect(companionWin.minimize).not.toHaveBeenCalled()
    anchorWin.restore()
    expect(companionWin.restore).not.toHaveBeenCalled()
    expect(companionWin.isVisible()).toBe(false)

    // 3) Once shown again, docked window resumes following anchor minimize/restore normally
    wantPanelVisible = true
    panelWin.showInactive()
    companionWin.showInactive()
    panelWin.minimize.mockClear()
    panelWin.restore.mockClear()
    companionWin.minimize.mockClear()
    companionWin.restore.mockClear()

    anchorWin.minimize()
    expect(panelWin.minimize).toHaveBeenCalledTimes(1)
    expect(companionWin.minimize).toHaveBeenCalledTimes(1)

    anchorWin.restore()
    expect(panelWin.restore).toHaveBeenCalledTimes(1)
    expect(panelWin.isVisible()).toBe(true)
    expect(companionWin.restore).toHaveBeenCalledTimes(1)
    expect(companionWin.isVisible()).toBe(true)

    mgr.dispose()
  })

  it('does not pop minimized docked windows open on anchor show and preserves minimized state across anchor hide/show', () => {
    const dir = makeTempDir()
    const mgr = new WindowDockManager({ profileDataDir: dir, platform: 'win32' })

    const createWin32Window = (bounds: WindowBounds) => {
      const win = new MockBrowserWindow(bounds)
      const state = { visible: true, minimized: false }
      win.isVisible = () => state.visible
      win.isMinimized = () => state.minimized
      win.minimize = vi.fn(() => {
        state.minimized = true
        state.visible = false
        win.emit('minimize')
      })
      win.restore = vi.fn(() => {
        state.minimized = false
        state.visible = true
        win.emit('restore')
      })
      win.showInactive = vi.fn(() => {
        state.minimized = false
        state.visible = true
        win.emit('show')
      })
      win.hide = vi.fn(() => {
        state.visible = false
        win.emit('hide')
      })
      return win
    }

    const anchorWin = createWin32Window({ x: 200, y: 100, width: 520, height: 780 })
    const visibleWin = createWin32Window({ x: 720, y: 100, width: 360, height: 780 })
    const minimizedWin = createWin32Window({ x: 1080, y: 100, width: 360, height: 780 })
    const closedPanel = createWin32Window({ x: 0, y: 100, width: 360, height: 780 })

    let wantPanelVisible = false
    closedPanel.hide()

    mgr.setAnchorWindow(anchorWin as unknown as Electron.BrowserWindow)
    mgr.registerWindow({
      windowKey: 'companion:visible',
      kind: 'companion',
      win: visibleWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    mgr.registerWindow({
      windowKey: 'companion:minimized',
      kind: 'companion',
      win: minimizedWin as unknown as Electron.BrowserWindow,
      defaultDockSide: 'right',
    })
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: closedPanel as unknown as Electron.BrowserWindow,
      defaultDockSide: 'left',
      shouldAutoShowWithAnchor: () => wantPanelVisible,
    })

    // 1) User minimizes one docked child while anchor stays open; an anchor 'show' event
    // (e.g. activate/focus or Boss Key restore of anchor) must NOT un-minimize it.
    minimizedWin.minimize()
    minimizedWin.showInactive.mockClear()
    minimizedWin.setBounds.mockClear()
    anchorWin.emit('show')
    expect(minimizedWin.showInactive).not.toHaveBeenCalled()
    expect(minimizedWin.isMinimized()).toBe(true)
    expect(minimizedWin.isVisible()).toBe(false)
    expect(closedPanel.isVisible()).toBe(false)

    // 2) Direct anchor hide/show hides both visible and minimized children (skips closed),
    // then restores visible child as visible, minimized child back to minimized, and closed stays hidden.
    visibleWin.hide.mockClear()
    minimizedWin.hide.mockClear()
    closedPanel.hide.mockClear()
    anchorWin.hide()
    expect(visibleWin.hide).toHaveBeenCalledTimes(1)
    expect(minimizedWin.hide).toHaveBeenCalledTimes(1)
    expect(closedPanel.hide).not.toHaveBeenCalled()

    visibleWin.showInactive.mockClear()
    minimizedWin.showInactive.mockClear()
    minimizedWin.minimize.mockClear()
    closedPanel.showInactive.mockClear()
    anchorWin.showInactive()
    expect(visibleWin.showInactive).toHaveBeenCalledTimes(1)
    expect(visibleWin.isVisible()).toBe(true)
    expect(visibleWin.isMinimized()).toBe(false)
    expect(minimizedWin.showInactive).toHaveBeenCalledTimes(1)
    expect(minimizedWin.minimize).toHaveBeenCalledTimes(1)
    expect(minimizedWin.isMinimized()).toBe(true)
    expect(minimizedWin.isVisible()).toBe(false)
    expect(closedPanel.showInactive).not.toHaveBeenCalled()
    expect(closedPanel.isVisible()).toBe(false)

    wantPanelVisible = true
    mgr.dispose()
  })

  it('records dock-state-loaded, dock-bounds-resolved, and dock-window-registered diagnostics when enabled', () => {
    const dir = makeTempDir('dock-diag-')
    const placements: Record<string, unknown> = {
      'toolPanel:main': {
        windowKey: 'toolPanel:main',
        kind: 'toolPanel',
        dockSide: 'right',
        bounds: { x: 1354, y: 0, width: 400, height: 900 },
      },
      'companion:saved': {
        windowKey: 'companion:saved',
        kind: 'companion',
        dockSide: 'none',
        bounds: { x: 200, y: 180, width: 500, height: 600 },
      },
    }
    for (let i = 0; i < 25; i++) {
      placements[`extra:${i}`] = {
        windowKey: `extra:${i}`,
        kind: 'companion',
        dockSide: 'none',
        bounds: { x: 100 + i, y: 100, width: 300, height: 400 },
      }
    }
    fs.writeFileSync(
      path.join(dir, 'dock-state.json'),
      JSON.stringify({
        toolPanelMode: 'right',
        tarouPopupMode: 'none',
        profileWindowMode: 'none',
        companionMode: 'none',
        placements,
      }),
      'utf8',
    )

    const events: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
    const enabledSink = Object.assign(
      (entry: { category: string; event: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      diagnosticsSink: enabledSink,
    })

    const loadedEvent = events.find((e) => e.event === 'dock-state-loaded')
    expect(loadedEvent).toBeDefined()
    expect(loadedEvent?.category).toBe('viewport')
    expect(loadedEvent?.data?.status).toBe('ok')
    expect(loadedEvent?.data?.placementCount).toBe(27)
    expect(Object.keys(loadedEvent?.data?.placements as Record<string, unknown>)).toHaveLength(20)

    const anchorWin = new MockBrowserWindow({ x: 800, y: 100, width: 480, height: 900 })
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

    const docked = mgr.resolveInitialBounds({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      defaultSize: { width: 400, height: 900 },
      matchAnchorHeightWhenDocked: true,
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'dock-bounds-resolved',
        data: expect.objectContaining({
          windowKey: 'toolPanel:main',
          resolutionPath: 'docked',
          savedDockSide: 'right',
          resolvedDockSide: docked.dockSide,
          resolvedBounds: docked.bounds,
        }),
      }),
    )

    const saved = mgr.resolveInitialBounds({
      windowKey: 'companion:saved',
      kind: 'companion',
      defaultSize: { width: 500, height: 600 },
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'dock-bounds-resolved',
        data: expect.objectContaining({
          windowKey: 'companion:saved',
          resolutionPath: 'saved-bounds',
          resolvedBounds: saved.bounds,
        }),
      }),
    )

    const centered = mgr.resolveInitialBounds({
      windowKey: 'companion:new',
      kind: 'companion',
      defaultSize: { width: 500, height: 600 },
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'dock-bounds-resolved',
        data: expect.objectContaining({
          windowKey: 'companion:new',
          resolutionPath: 'centered',
          resolvedBounds: centered.bounds,
        }),
      }),
    )

    const toolWin = new MockBrowserWindow(docked.bounds)
    mgr.registerWindow({
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      win: toolWin as unknown as Electron.BaseWindow,
      initialSize: { width: docked.bounds.width, height: docked.bounds.height },
      defaultDockSide: docked.dockSide,
      matchAnchorHeightWhenDocked: true,
    })
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'dock-window-registered',
        data: expect.objectContaining({
          windowKey: 'toolPanel:main',
          kind: 'toolPanel',
          initialDockSide: docked.dockSide,
          matchAnchorHeightWhenDocked: true,
          isVisible: true,
        }),
      }),
    )

    events.length = 0
    mgr.prepareWindowForShow('toolPanel:main')
    expect(events).toContainEqual(
      expect.objectContaining({
        category: 'viewport',
        event: 'dock-bounds-prepared',
        data: expect.objectContaining({
          windowKey: 'toolPanel:main',
          kind: 'toolPanel',
          initialDockSide: docked.dockSide,
          resolvedDockSide: docked.dockSide,
          sideChanged: false,
          isVisible: true,
        }),
      }),
    )
    mgr.dispose()

    // Tool panel placed after >20 older entries is still retained and truncation is reported
    const overflowDir = makeTempDir('dock-diag-overflow-')
    const overflowPlacements: Record<string, unknown> = {}
    for (let i = 0; i < 25; i++) {
      overflowPlacements[`old:${i}`] = {
        windowKey: `old:${i}`,
        kind: 'companion',
        dockSide: 'none',
        bounds: { x: 100 + i, y: 100, width: 300, height: 400 },
        updatedAt: 100 + i,
      }
    }
    overflowPlacements['toolPanel:main'] = {
      windowKey: 'toolPanel:main',
      kind: 'toolPanel',
      dockSide: 'left',
      bounds: { x: 0, y: 0, width: 400, height: 800 },
      updatedAt: 1,
    }
    fs.writeFileSync(
      path.join(overflowDir, 'dock-state.json'),
      JSON.stringify({
        toolPanelMode: 'right',
        tarouPopupMode: 'none',
        profileWindowMode: 'none',
        companionMode: 'none',
        placements: overflowPlacements,
      }),
      'utf8',
    )
    const overflowEvents: Array<{ category: string; event: string; data?: Record<string, unknown> }> = []
    const overflowSink = Object.assign(
      (entry: { category: string; event: string; data?: Record<string, unknown> }) => {
        overflowEvents.push(entry)
      },
      { isEnabled: () => true },
    )
    const overflowMgr = new WindowDockManager({
      profileDataDir: overflowDir,
      diagnosticsSink: overflowSink,
    })
    const overflowLoaded = overflowEvents.find((e) => e.event === 'dock-state-loaded')
    expect(overflowLoaded?.data?.placementCount).toBe(26)
    expect(overflowLoaded?.data?.placementsTruncated).toBe(true)
    const overflowSummary = overflowLoaded?.data?.placements as Record<string, unknown>
    expect(Object.keys(overflowSummary)).toHaveLength(20)
    expect(overflowSummary['toolPanel:main']).toBeDefined()
    expect(overflowSummary['old:24']).toBeDefined()
    expect(overflowSummary['old:0']).toBeUndefined()
    overflowMgr.dispose()

    // Disabled diagnostics sink receives zero calls
    const disabledCalls: unknown[] = []
    const disabledSink = Object.assign(
      (entry: unknown) => {
        disabledCalls.push(entry)
      },
      { isEnabled: () => false },
    )
    const quietMgr = new WindowDockManager({
      profileDataDir: dir,
      diagnosticsSink: disabledSink,
    })
    quietMgr.resolveInitialBounds({
      windowKey: 'companion:new',
      kind: 'companion',
      defaultSize: { width: 400, height: 500 },
    })
    expect(disabledCalls).toHaveLength(0)
    quietMgr.dispose()
  })
})

describe('WindowDockManager matchAnchorHeightUntilCustom & height re-snap', () => {
  it('matches anchor height on first open and legacy dock-state.json without customHeight, clamping to workArea+DWM inset and minHeight', () => {
    const dir = makeTempDir('dock-auto-height-legacy-')
    // Simulate legacy dock-state.json with saved height 780 and no customHeight field
    fs.writeFileSync(
      path.join(dir, 'dock-state.json'),
      JSON.stringify({
        toolPanelMode: 'right',
        tarouPopupMode: 'none',
        profileWindowMode: 'none',
        companionMode: 'right',
        placements: {
          'companion:1': {
            windowKey: 'companion:1',
            kind: 'companion',
            dockSide: 'right',
            bounds: { x: 800, y: 100, width: 360, height: 780 },
            updatedAt: 1,
          },
        },
      }),
      'utf8',
    )

    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: () => ({ left: 7, right: 7, top: 0, bottom: 7 }),
      nativeMoveWindowByDelta: () => false,
    })

    // Snapped full-height anchor on Win32 with 7px invisible bottom DWM border (1040 + 7 = 1047)
    const snappedAnchor = new MockBrowserWindow({ x: -7, y: 0, width: 494, height: 1047 })
    mgr.setAnchorWindow(snappedAnchor as unknown as Electron.BaseWindow)

    const legacyResolved = mgr.resolveInitialBounds({
      windowKey: 'companion:1',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    expect(legacyResolved.dockSide).toBe('right')
    expect(legacyResolved.bounds.height).toBe(1047)
    expect(legacyResolved.bounds.y).toBe(0)

    // Brand-new companion:2 also matches snapped height
    const freshResolved = mgr.resolveInitialBounds({
      windowKey: 'companion:2',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    expect(freshResolved.bounds.height).toBe(1047)

    // Short anchor (< minHeight) clamps matched height to minHeight (480)
    snappedAnchor.setBounds({ x: 100, y: 100, width: 494, height: 380 })
    const minHeightResolved = mgr.resolveInitialBounds({
      windowKey: 'companion:3',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    expect(minHeightResolved.bounds.height).toBe(480)

    mgr.dispose()
  })

  it('tracks anchor snap/unsnap height changes until user resizes height, supports <=8px re-snap, and resets to anchor height on reopen', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('dock-auto-height-lifecycle-')
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeMoveWindowByDelta: () => false,
    })
    let reloaded: WindowDockManager | null = null

    try {
      const anchorWin = new MockBrowserWindow({ x: 200, y: 100, width: 500, height: 800 })
      mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

      const initial = mgr.resolveInitialBounds({
        windowKey: 'companion:1',
        kind: 'companion',
        defaultSize: { width: 360, height: 780 },
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })
      expect(initial.bounds).toEqual({ x: 700, y: 100, width: 360, height: 800 })

      const compWin = new MockBrowserWindow(initial.bounds)
      mgr.registerWindow({
        windowKey: 'companion:1',
        kind: 'companion',
        win: compWin as unknown as Electron.BaseWindow,
        initialSize: { width: initial.bounds.width, height: initial.bounds.height },
        defaultDockSide: initial.dockSide,
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })

      // 1. Anchor snaps to full workArea height -> docked companion grows automatically
      anchorWin.setBounds({ x: 0, y: 0, width: 500, height: 1040 })
      expect(compWin.getBounds()).toEqual({ x: 500, y: 0, width: 360, height: 1040 })
      expect(mgr.getWindowDesiredSize('companion:1')?.height).toBe(1040)

      // 2. Anchor unsnaps back to 820 -> companion shrinks back automatically
      anchorWin.setBounds({ x: 100, y: 80, width: 500, height: 820 })
      expect(compWin.getBounds()).toEqual({ x: 600, y: 80, width: 360, height: 820 })

      // 3. Anchor snaps full height again, then user drags bottom edge up to 680 -> locked for this window lifetime
      anchorWin.setBounds({ x: 0, y: 0, width: 500, height: 1040 })
      expect(compWin.getBounds().height).toBe(1040)
      ;(compWin as unknown as { bounds: WindowBounds }).bounds = {
        x: 500,
        y: 0,
        width: 360,
        height: 680,
      }
      compWin.emit('resize')
      vi.advanceTimersByTime(150)
      expect(compWin.getBounds().height).toBe(680)

      // 4. Subsequent anchor resize & setCompanionMode preserve manual height (680) while open
      anchorWin.setBounds({ x: 400, y: 40, width: 500, height: 900 })
      expect(compWin.getBounds()).toEqual({ x: 900, y: 40, width: 360, height: 680 })
      mgr.setCompanionMode('left')
      expect(compWin.getBounds()).toEqual({ x: 40, y: 40, width: 360, height: 680 })

      // 5. User drags bottom edge close to anchor height (894 vs 900, delta = 6 <= 8px) -> re-snaps!
      ;(compWin as unknown as { bounds: WindowBounds }).bounds = {
        x: 40,
        y: 40,
        width: 360,
        height: 894,
      }
      compWin.emit('resize')
      vi.advanceTimersByTime(150)
      expect(compWin.getBounds().height).toBe(900)

      // 6. After re-snap, anchor snap height changes are tracked again
      anchorWin.setBounds({ x: 400, y: 0, width: 500, height: 1040 })
      expect(compWin.getBounds().height).toBe(1040)

      // 7. User drags shorter again (650) then closes/reloads -> customHeight is NOT persisted,
      //    so reopening docked companion:1 freshly aligns with anchor height (1040)
      ;(compWin as unknown as { bounds: WindowBounds }).bounds = {
        x: 40,
        y: 0,
        width: 360,
        height: 650,
      }
      compWin.emit('resize')
      vi.advanceTimersByTime(150)
      expect(compWin.getBounds().height).toBe(650)

      mgr.dispose()
      const savedOnDisk = JSON.parse(
        fs.readFileSync(path.join(dir, 'dock-state.json'), 'utf8'),
      ) as { placements?: Record<string, Record<string, unknown>> }
      expect('customHeight' in (savedOnDisk.placements?.['companion:1'] ?? {})).toBe(false)

      reloaded = new WindowDockManager({
        profileDataDir: dir,
        platform: 'win32',
        nativeMoveWindowByDelta: () => false,
      })
      reloaded.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)
      const reopened = reloaded.resolveInitialBounds({
        windowKey: 'companion:1',
        kind: 'companion',
        defaultSize: { width: 360, height: 780 },
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })
      expect(reopened.bounds.height).toBe(1040)
    } finally {
      mgr.dispose()
      reloaded?.dispose()
      vi.useRealTimers()
    }
  })

  it('ignores width-only drags (<=4px jitter) and runProgrammaticBoundsUpdate DPI inflation without hiding real height drift', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('dock-auto-height-dpi-guard-')
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeMoveWindowByDelta: () => false,
    })

    try {
      const anchorWin = new MockBrowserWindow({ x: 0, y: 0, width: 480, height: 1040 })
      mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

      const compWin = new DpiInflatingBrowserWindow(
        { x: 480, y: 0, width: 360, height: 1040 },
        { deltaW: 1, deltaH: 1 },
      )
      mgr.registerWindow({
        windowKey: 'companion:1',
        kind: 'companion',
        win: compWin as unknown as Electron.BaseWindow,
        initialSize: { width: 360, height: 1040 },
        defaultDockSide: 'right',
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })

      // Programmatic width expansion (360 -> 480) where fn() accidentally leaves height 7px short (1033)
      // must NOT trick syncAllDockedWindows() into keeping 1033, nor pollute desiredSize.height / customHeight
      mgr.runProgrammaticBoundsUpdate(
        'companion:1',
        () => {
          compWin.setBounds({ x: 480, y: 0, width: 480, height: 1033 })
        },
        { width: 480 },
      )
      mgr.syncAllDockedWindows()
      vi.advanceTimersByTime(150)

      expect(compWin.getBounds().height).toBe(1041) // restored to target 1040 (+1 DPI mock delta), not stuck at 1034
      expect(mgr.getWindowDesiredSize('companion:1')).toEqual({ width: 480, height: 1040 })

      // Horizontal width drag with +2px DPI height jitter (<= 4px tolerance) also keeps auto-height tracking active
      compWin.simulateUserResize({ width: 520, height: 1043 })
      vi.advanceTimersByTime(150)
      expect(mgr.getWindowDesiredSize('companion:1')).toEqual({ width: 520, height: 1040 })

      // Anchor resize still follows cleanly
      anchorWin.setBounds({ x: 0, y: 0, width: 480, height: 860 })
      expect(mgr.getWindowDesiredSize('companion:1')).toEqual({ width: 520, height: 860 })
    } finally {
      mgr.dispose()
      vi.useRealTimers()
    }
  })

  it('keeps floating default height, aligns & persists on drag-snap without resize, and respects custom height if resized while floating', () => {
    vi.useFakeTimers()
    const dir = makeTempDir('dock-auto-height-floating-')
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeMoveWindowByDelta: () => false,
    })

    try {
      const anchorWin = new MockBrowserWindow({ x: 0, y: 0, width: 480, height: 1040 })
      mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

      // Open floating (dockSide: 'none') -> keeps default height 780
      const init = mgr.resolveInitialBounds({
        windowKey: 'companion:1',
        kind: 'companion',
        defaultSize: { width: 360, height: 780 },
        preferredDockSide: 'none',
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })
      expect(init.dockSide).toBe('none')
      expect(init.bounds.height).toBe(780)

      const compWin = new MockBrowserWindow({ x: 900, y: 100, width: 360, height: 780 })
      mgr.registerWindow({
        windowKey: 'companion:1',
        kind: 'companion',
        win: compWin as unknown as Electron.BaseWindow,
        initialSize: { width: 360, height: 780 },
        defaultDockSide: 'none',
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })
      // Flush initial registration save so we verify drag-snap itself schedules disk persistence
      vi.advanceTimersByTime(200)

      // Drag floating window close to anchor right edge without resizing height -> snaps right, matches 1040, and persists to disk
      ;(compWin as unknown as { bounds: WindowBounds }).bounds = {
        x: 490,
        y: 100,
        width: 360,
        height: 780,
      }
      compWin.emit('move')
      vi.advanceTimersByTime(350)
      expect(compWin.getBounds()).toEqual({ x: 480, y: 0, width: 360, height: 1040 })
      const savedOnDisk = JSON.parse(
        fs.readFileSync(path.join(dir, 'dock-state.json'), 'utf8'),
      ) as { placements?: Record<string, { dockSide?: string; bounds?: WindowBounds }> }
      expect(savedOnDisk.placements?.['companion:1']?.dockSide).toBe('right')
      expect(savedOnDisk.placements?.['companion:1']?.bounds?.height).toBe(1040)

      // Second floating companion resized manually before snapping -> keeps custom height 620 on snap for this window lifetime
      const compWin2 = new MockBrowserWindow({ x: 1000, y: 100, width: 360, height: 780 })
      mgr.registerWindow({
        windowKey: 'companion:2',
        kind: 'companion',
        win: compWin2 as unknown as Electron.BaseWindow,
        initialSize: { width: 360, height: 780 },
        defaultDockSide: 'none',
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })
      ;(compWin2 as unknown as { bounds: WindowBounds }).bounds = {
        x: 1000,
        y: 100,
        width: 360,
        height: 620,
      }
      compWin2.emit('resize')
      vi.advanceTimersByTime(150)

      // Drag compWin2 next to compWin (right stack offset = 360 -> 480 + 360 = 840)
      ;(compWin2 as unknown as { bounds: WindowBounds }).bounds = {
        x: 845,
        y: 100,
        width: 360,
        height: 620,
      }
      compWin2.emit('move')
      vi.advanceTimersByTime(150)
      expect(compWin2.getBounds()).toEqual({ x: 840, y: 0, width: 360, height: 620 })
    } finally {
      mgr.dispose()
      vi.useRealTimers()
    }
  })

  it('guards minimized, maximized, and fullscreen anchors during initial bounds resolution and sync', () => {
    const dir = makeTempDir('dock-auto-height-anchor-states-')
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeFrameInsetsProvider: (win) => {
        const maximized =
          Boolean(win) && typeof (win as { isMaximized?: () => boolean }).isMaximized === 'function'
            ? (win as { isMaximized: () => boolean }).isMaximized()
            : false
        const fullScreen =
          Boolean(win) && typeof (win as { isFullScreen?: () => boolean }).isFullScreen === 'function'
            ? (win as { isFullScreen: () => boolean }).isFullScreen()
            : false
        return maximized || fullScreen
          ? { left: 8, right: 8, top: 8, bottom: 8 }
          : { left: 0, right: 0, top: 0, bottom: 0 }
      },
      nativeMoveWindowByDelta: () => false,
    })

    // 1. Minimized anchor with Win32 (-32000, -32000, 160, 28) must not collapse height, flip dockSide, or shove to (0,0)
    const anchorWin = new MockBrowserWindow({ x: -32000, y: -32000, width: 160, height: 28 }) as MockBrowserWindow & {
      maximizedState?: boolean
      fullScreenState?: boolean
      isMaximized?: () => boolean
      isFullScreen?: () => boolean
    }
    anchorWin.minimize()
    mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

    const minInit = mgr.resolveInitialBounds({
      windowKey: 'companion:min',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
      autoFlipSideWhenBlocked: true,
    })
    expect(minInit.dockSide).toBe('right')
    expect(minInit.bounds.height).toBe(780)
    expect(minInit.bounds.x).toBeGreaterThan(0)

    const minCompWin = new MockBrowserWindow(minInit.bounds)
    mgr.registerWindow({
      windowKey: 'companion:min',
      kind: 'companion',
      win: minCompWin as unknown as Electron.BaseWindow,
      initialSize: { width: minInit.bounds.width, height: minInit.bounds.height },
      defaultDockSide: minInit.dockSide,
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    // Registering while anchor is minimized skips syncing to (-32000, -32000)
    expect(minCompWin.getBounds()).toEqual(minInit.bounds)

    // Restoring anchor to snapped full height immediately docks and matches height
    ;(anchorWin as unknown as { bounds: WindowBounds }).bounds = { x: 0, y: 0, width: 480, height: 1040 }
    anchorWin.restore()
    expect(minCompWin.getBounds()).toEqual({ x: 480, y: 0, width: 360, height: 1040 })

    // 2. Maximized anchor with Win32 (-8, -8, 1936, 1056) and 8px maximized frame overhang
    anchorWin.maximizedState = true
    anchorWin.isMaximized = () => Boolean(anchorWin.maximizedState)
    anchorWin.isFullScreen = () => Boolean(anchorWin.fullScreenState)
    ;(anchorWin as unknown as { bounds: WindowBounds }).bounds = { x: -8, y: -8, width: 1936, height: 1056 }

    const maxInit = mgr.resolveInitialBounds({
      windowKey: 'companion:max',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    // Non-maximized companion must keep y >= workArea.y (0) and height === workArea.height (1040)
    expect(maxInit.bounds.y).toBe(0)
    expect(maxInit.bounds.height).toBe(1040)

    // 3. Fullscreen anchor also avoids borrowing fullscreen anchorInsets
    anchorWin.maximizedState = false
    anchorWin.fullScreenState = true
    ;(anchorWin as unknown as { bounds: WindowBounds }).bounds = { x: 0, y: -8, width: 1920, height: 1080 }

    const fsInit = mgr.resolveInitialBounds({
      windowKey: 'companion:fs',
      kind: 'companion',
      defaultSize: { width: 360, height: 780 },
      matchAnchorHeightUntilCustom: true,
      minHeight: 480,
    })
    expect(fsInit.bounds.y).toBe(0)
    expect(fsInit.bounds.height).toBe(1040)

    mgr.dispose()
  })

  it('strips leftover unknown customHeight fields during sanitizeDockState and clears in-memory customHeight on resetDefaults({ clearPlacements: true })', () => {
    const sanitized = sanitizeDockState({
      toolPanelMode: 'right',
      tarouPopupMode: 'none',
      profileWindowMode: 'none',
      companionMode: 'right',
      placements: {
        'companion:custom': {
          windowKey: 'companion:custom',
          kind: 'companion',
          dockSide: 'right',
          bounds: { x: 500, y: 0, width: 360, height: 650 },
          customHeight: true,
        },
      },
    })
    expect('customHeight' in (sanitized.placements['companion:custom'] ?? {})).toBe(false)

    vi.useFakeTimers()
    const dir = makeTempDir('dock-auto-height-reset-defaults-')
    const mgr = new WindowDockManager({
      profileDataDir: dir,
      platform: 'win32',
      nativeMoveWindowByDelta: () => false,
    })

    try {
      const anchorWin = new MockBrowserWindow({ x: 0, y: 0, width: 480, height: 1040 })
      mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)

      const compWin = new MockBrowserWindow({ x: 480, y: 0, width: 360, height: 1040 })
      mgr.registerWindow({
        windowKey: 'companion:1',
        kind: 'companion',
        win: compWin as unknown as Electron.BaseWindow,
        initialSize: { width: 360, height: 1040 },
        defaultDockSide: 'right',
        matchAnchorHeightUntilCustom: true,
        minHeight: 480,
      })

      // Manually shrink companion height to lock customHeight in memory
      ;(compWin as unknown as { bounds: WindowBounds }).bounds = {
        x: 480,
        y: 0,
        width: 360,
        height: 680,
      }
      compWin.emit('resize')
      vi.advanceTimersByTime(150)
      anchorWin.setBounds({ x: 0, y: 0, width: 480, height: 960 })
      expect(compWin.getBounds().height).toBe(680)

      // Resetting defaults with clearPlacements clears in-memory customHeight and re-matches anchor height
      mgr.resetDefaults({ clearPlacements: true })
      expect(compWin.getBounds().height).toBe(960)

      // Subsequent anchor height changes resume tracking cleanly
      anchorWin.setBounds({ x: 0, y: 0, width: 480, height: 1040 })
      expect(compWin.getBounds().height).toBe(1040)
    } finally {
      mgr.dispose()
      vi.useRealTimers()
    }
  })

  it('ignores macOS occlusion hide events while keeping explicit anchor and child hides intact', () => {
    const dir = makeTempDir('dock-mac-occlusion-')
    const mgr = new WindowDockManager({ profileDataDir: dir, platform: 'darwin' })

    try {
      const anchorWin = new MockBrowserWindow({ x: 600, y: 80, width: 320, height: 700 })
      const panelWin = new MockBrowserWindow({ x: 95, y: 80, width: 505, height: 700 })

      mgr.setAnchorWindow(anchorWin as unknown as Electron.BaseWindow)
      mgr.registerWindow({
        windowKey: 'toolPanel:main',
        kind: 'toolPanel',
        win: panelWin as unknown as Electron.BaseWindow,
        defaultDockSide: 'left',
        matchAnchorHeightWhenDocked: true,
      })

      // Simulated macOS occlusion on anchor window ('hide' while isVisible() === true)
      anchorWin.emit('hide')
      expect(panelWin.hide).not.toHaveBeenCalled()
      expect(panelWin.isVisible()).toBe(true)

      // Simulated macOS occlusion on docked child window ('hide' while isVisible() === true)
      panelWin.emit('hide')
      expect(panelWin.isVisible()).toBe(true)

      // Explicit anchor hide flips isVisible() to false and MUST still hide docked child
      // (confirming child was not stuck marked isHidden by the occlusion event above)
      anchorWin.hide()
      expect(panelWin.hide).toHaveBeenCalledTimes(1)
      expect(panelWin.isVisible()).toBe(false)

      // Explicit anchor show restores docked child
      anchorWin.showInactive()
      expect(panelWin.showInactive).toHaveBeenCalledTimes(1)
      expect(panelWin.isVisible()).toBe(true)
    } finally {
      mgr.dispose()
    }
  })
})
