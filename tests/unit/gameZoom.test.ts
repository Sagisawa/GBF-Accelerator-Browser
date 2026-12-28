import { describe, expect, it, vi } from 'vitest'
import { translate } from '../../src/shared/i18n'
import {
  clampGameZoomFactor,
  DEFAULT_GAME_ZOOM_FACTOR,
  GAME_ZOOM_STEP,
  MAX_GAME_ZOOM_FACTOR,
  MIN_GAME_ZOOM_FACTOR,
  parseGameZoomPercentInput,
  stepGameZoomFactor,
} from '../../src/shared/types'
import { buildZoomMenuItems } from '../../src/main/companion/menus'
import type { CompanionWindowEntry } from '../../src/main/companion/types'

describe('game zoom helpers', () => {
  it('steps in 5% increments and snaps off-grid 1%-precision values to the next 5% boundary', () => {
    expect(GAME_ZOOM_STEP).toBe(0.05)

    // Standard 5% stepping (including 130% <-> 135% <-> 140%)
    expect(stepGameZoomFactor(1.3, 1)).toBe(1.35)
    expect(stepGameZoomFactor(1.35, 1)).toBe(1.4)
    expect(stepGameZoomFactor(1.4, -1)).toBe(1.35)
    expect(stepGameZoomFactor(1.35, -1)).toBe(1.3)

    // Off-grid 1% custom values snap cleanly onto the next 5% boundary
    expect(stepGameZoomFactor(1.33, 1)).toBe(1.35)
    expect(stepGameZoomFactor(1.33, -1)).toBe(1.3)
    expect(stepGameZoomFactor(1.37, 1)).toBe(1.4)
    expect(stepGameZoomFactor(1.37, -1)).toBe(1.35)

    // Clamps cleanly at bounds
    expect(stepGameZoomFactor(MIN_GAME_ZOOM_FACTOR, -1)).toBe(MIN_GAME_ZOOM_FACTOR)
    expect(stepGameZoomFactor(0.52, -1)).toBe(MIN_GAME_ZOOM_FACTOR)
    expect(stepGameZoomFactor(MAX_GAME_ZOOM_FACTOR, 1)).toBe(MAX_GAME_ZOOM_FACTOR)
    expect(stepGameZoomFactor(1.98, 1)).toBe(MAX_GAME_ZOOM_FACTOR)

    // Fine 1% stepping via custom step parameter
    expect(stepGameZoomFactor(1.35, 1, 0.01)).toBe(1.36)
    expect(stepGameZoomFactor(1.35, -1, 0.01)).toBe(1.34)

    // Invalid input falls back to default 100% before stepping
    expect(stepGameZoomFactor(undefined, 1)).toBe(1.05)
    expect(clampGameZoomFactor(1.35)).toBe(1.35)
  })

  it('parses integer, percent-suffixed, and full-width zoom inputs while rejecting invalid strings', () => {
    expect(parseGameZoomPercentInput('135')).toBe(1.35)
    expect(parseGameZoomPercentInput('135%')).toBe(1.35)
    expect(parseGameZoomPercentInput('  135 %  ')).toBe(1.35)
    expect(parseGameZoomPercentInput('１３５')).toBe(1.35)
    expect(parseGameZoomPercentInput('１３５％')).toBe(1.35)
    expect(parseGameZoomPercentInput('135.4')).toBe(1.35)
    expect(parseGameZoomPercentInput('135.6')).toBe(1.36)

    // Clamped within [50%, 200%]
    expect(parseGameZoomPercentInput('30')).toBe(MIN_GAME_ZOOM_FACTOR)
    expect(parseGameZoomPercentInput('0')).toBe(MIN_GAME_ZOOM_FACTOR)
    expect(parseGameZoomPercentInput('250')).toBe(MAX_GAME_ZOOM_FACTOR)

    // Invalid inputs return null
    expect(parseGameZoomPercentInput('')).toBeNull()
    expect(parseGameZoomPercentInput('   ')).toBeNull()
    expect(parseGameZoomPercentInput('abc')).toBeNull()
    expect(parseGameZoomPercentInput('-10')).toBeNull()
    expect(parseGameZoomPercentInput('135px')).toBeNull()
    expect(parseGameZoomPercentInput('135%%')).toBeNull()
  })

  it('uses 5% steps and 1%-safe preset matching in companion zoom menus', () => {
    const setZoomFactor = vi.fn()
    const items = buildZoomMenuItems({
      entry: { zoomFactor: 1.3 } as CompanionWindowEntry,
      t: (key, params) => translate('zh', key, params),
      setZoomFactor,
      setDockSide: vi.fn(),
      toggleMobageBar: vi.fn(),
      toggleGbfSubmenu: vi.fn(),
      toggleMute: vi.fn(),
    })

    const zoomIn = items.find((item) => item.label === translate('zh', 'menus.companionWindow.zoomIn'))
    const zoomOut = items.find((item) => item.label === translate('zh', 'menus.companionWindow.zoomOut'))
    const reset = items.find((item) => item.label === translate('zh', 'menus.companionWindow.resetZoom'))
    expect(zoomIn?.label).toContain('+5%')
    expect(zoomOut?.label).toContain('-5%')

    zoomIn?.click?.({} as never, undefined, {} as never)
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.35)

    zoomOut?.click?.({} as never, undefined, {} as never)
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.25)

    reset?.click?.({} as never, undefined, {} as never)
    expect(setZoomFactor).toHaveBeenLastCalledWith(DEFAULT_GAME_ZOOM_FACTOR)

    // 1% away from 90% must not falsely check the 90% preset
    const itemsAt91 = buildZoomMenuItems({
      entry: { zoomFactor: 0.91 } as CompanionWindowEntry,
      t: (key, params) => translate('en', key, params),
      setZoomFactor: vi.fn(),
      setDockSide: vi.fn(),
      toggleMobageBar: vi.fn(),
      toggleGbfSubmenu: vi.fn(),
      toggleMute: vi.fn(),
    })
    const preset90 = itemsAt91.find((item) => item.label === '90%')
    expect(preset90?.checked).toBe(false)
  })
})
