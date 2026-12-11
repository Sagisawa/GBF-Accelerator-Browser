import type { MenuItemConstructorOptions } from 'electron'
import { DEFAULT_GAME_ZOOM_FACTOR } from '@shared/types'
import { ZOOM_PRESETS, type CompanionWindowEntry } from './types'

/** Host services the companion menu templates need; keeps templates free of the window manager. */
export interface CompanionMenuContext {
  entry: CompanionWindowEntry
  t(key: string, params?: Record<string, string | number>): string
  setZoomFactor(rawZoom: number): void
  setDockSide(side: 'none' | 'left' | 'right'): void
  toggleMobageBar(): void
  toggleGbfSubmenu(): void
  toggleMute(): void
}

export function buildZoomMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.zoomIn'),
      click: () => ctx.setZoomFactor(entry.zoomFactor + 0.1),
    },
    {
      label: ctx.t('menus.companionWindow.zoomOut'),
      click: () => ctx.setZoomFactor(entry.zoomFactor - 0.1),
    },
    {
      label: ctx.t('menus.companionWindow.resetZoom'),
      click: () => ctx.setZoomFactor(DEFAULT_GAME_ZOOM_FACTOR),
    },
    { type: 'separator' },
    ...ZOOM_PRESETS.map((preset) => ({
      label: `${Math.round(preset * 100)}%`,
      type: 'radio' as const,
      checked: Math.abs(entry.zoomFactor - preset) < 0.01,
      click: () => ctx.setZoomFactor(preset),
    })),
  ]
}

export function buildDockMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.dockLeft'),
      type: 'radio',
      checked: entry.dockSide === 'left',
      click: () => ctx.setDockSide('left'),
    },
    {
      label: ctx.t('menus.companionWindow.dockRight'),
      type: 'radio',
      checked: entry.dockSide === 'right',
      click: () => ctx.setDockSide('right'),
    },
    {
      label: ctx.t('menus.companionWindow.dockFree'),
      type: 'radio',
      checked: entry.dockSide === 'none',
      click: () => ctx.setDockSide('none'),
    },
  ]
}

export function buildPageBarsMenuItems(
  ctx: CompanionMenuContext,
): MenuItemConstructorOptions[] {
  const { entry } = ctx
  return [
    {
      label: ctx.t('menus.companionWindow.showMobageBar'),
      type: 'checkbox',
      checked: entry.mobageBarVisible,
      click: () => ctx.toggleMobageBar(),
    },
    {
      label: ctx.t('menus.companionWindow.showGbfSubmenu'),
      type: 'checkbox',
      checked: entry.gbfSubmenuVisible,
      click: () => ctx.toggleGbfSubmenu(),
    },
  ]
}
