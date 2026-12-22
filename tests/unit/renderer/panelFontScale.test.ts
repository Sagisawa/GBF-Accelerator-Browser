// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest'
import {
  formatPanelFontScalePercent,
  getStoredPanelFontScale,
  PANEL_FONT_SCALE_STORAGE_KEY,
  persistStoredPanelFontScale,
} from '@renderer/utils/panelFontScale'

afterEach(() => {
  window.localStorage.removeItem(PANEL_FONT_SCALE_STORAGE_KEY)
})

describe('panelFontScale storage helper', () => {
  it('formats, clamps, and persists panelFontScale cleanly', () => {
    expect(getStoredPanelFontScale()).toBe(1)
    expect(formatPanelFontScalePercent(1.3)).toBe('130')
    expect(formatPanelFontScalePercent(99)).toBe('150')

    expect(persistStoredPanelFontScale(1.34)).toBe(1.3)
    expect(window.localStorage.getItem(PANEL_FONT_SCALE_STORAGE_KEY)).toBe('1.3')
    expect(getStoredPanelFontScale()).toBe(1.3)

    window.localStorage.setItem(PANEL_FONT_SCALE_STORAGE_KEY, 'not-a-number')
    expect(getStoredPanelFontScale()).toBe(1)
  })
})
