import fs from 'node:fs'
import path from 'node:path'
import type { BaseWindow } from 'electron'

export type WinSnapNativeEvent = 'hover-enter' | 'hover-leave' | 'press-down' | 'press-up' | 'click'

export interface WinSnapNativeModule {
  attachMaximizeHitTest(
    windowHandle: Buffer,
    onEvent: (event: WinSnapNativeEvent) => void,
  ): boolean
  setMaximizeHitRect(
    windowHandle: Buffer,
    rightOffsetDip: number,
    topDip: number,
    widthDip: number,
    heightDip: number,
    enabled: boolean,
  ): boolean
  detachMaximizeHitTest(windowHandle: Buffer): boolean
  setTopDragBand?(
    windowHandle: Buffer,
    heightDip: number,
    leftMarginDip: number,
    rightMarginDip: number,
    enabled: boolean,
  ): boolean
  isWindowArranged?(windowHandle: Buffer): boolean | undefined
}

export interface WinMaximizeButtonRect {
  rightOffset: number
  top: number
  width: number
  height: number
  enabled: boolean
}

export interface WinMaxButtonState {
  hovered: boolean
  active: boolean
}

export interface WinSnapMaximizeCallbacks {
  onHoverActiveChanged: (state: WinMaxButtonState) => void
  onClick: () => void
}

let cachedAddon: WinSnapNativeModule | null | undefined

function resolveWinSnapAddonPath(): string | null {
  const candidates = [
    process.resourcesPath ? path.join(process.resourcesPath, 'native', 'win_snap.node') : '',
    path.join(process.cwd(), 'resources', 'native', 'win_snap.node'),
    path.resolve(__dirname, '../../resources/native/win_snap.node'),
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) {
      return p
    }
  }
  return null
}

function loadWinSnapAddon(): WinSnapNativeModule | null {
  if (process.platform !== 'win32' || !process.versions.electron) return null
  if (cachedAddon !== undefined) return cachedAddon
  const addonPath = resolveWinSnapAddonPath()
  if (!addonPath) {
    cachedAddon = null
    return null
  }
  try {
    const mod = { exports: {} as WinSnapNativeModule }
    process.dlopen(mod, addonPath)
    if (
      typeof mod.exports.attachMaximizeHitTest === 'function' &&
      typeof mod.exports.setMaximizeHitRect === 'function' &&
      typeof mod.exports.detachMaximizeHitTest === 'function'
    ) {
      cachedAddon = mod.exports
      return cachedAddon
    }
  } catch (err) {
    console.warn('[WinSnapHelper] Failed to load win_snap.node:', err)
  }
  cachedAddon = null
  return null
}

/**
 * Queries Win32 `IsWindowArranged(HWND)` via `win_snap.node`.
 * Returns `true`/`false` when Windows 10 1903+/11 reports a definitive arranged (snapped)
 * state, or `null` when unavailable (non-Windows, pre-1903 Windows, missing/outdated addon,
 * or non-Electron test environments).
 */
export function queryWinWindowArranged(
  win: BaseWindow | null,
  options?: { loadAddon?: () => WinSnapNativeModule | null },
): boolean | null {
  if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
    return null
  }
  const addon = (options?.loadAddon ?? loadWinSnapAddon)()
  if (!addon || typeof addon.isWindowArranged !== 'function') {
    return null
  }
  try {
    const result = addon.isWindowArranged(win.getNativeWindowHandle())
    return typeof result === 'boolean' ? result : null
  } catch {
    return null
  }
}

export const WIN_CAPTION_BUTTON_WIDTH = 30

export interface WinTopDragBandRect {
  height: number
  leftMargin: number
  rightMargin: number
  enabled: boolean
}

export function computeWinTopDragBand(input: {
  contentWidth: number
  dragAreaHeight: number
  leftMargin: number
  rightMargin: number
  enabled: boolean
}): WinTopDragBandRect {
  if (
    !input.enabled ||
    !Number.isFinite(input.contentWidth) ||
    input.contentWidth <= 0 ||
    !Number.isFinite(input.dragAreaHeight) ||
    input.dragAreaHeight <= 0
  ) {
    return { height: 0, leftMargin: 0, rightMargin: 0, enabled: false }
  }
  const leftMargin = Math.max(0, Math.round(Number.isFinite(input.leftMargin) ? input.leftMargin : 0))
  const rightMargin = Math.max(
    0,
    Math.round(Number.isFinite(input.rightMargin) ? input.rightMargin : 0),
  )
  if (leftMargin + rightMargin >= input.contentWidth) {
    return { height: 0, leftMargin: 0, rightMargin: 0, enabled: false }
  }
  return {
    height: Math.round(input.dragAreaHeight),
    leftMargin,
    rightMargin,
    enabled: true,
  }
}

/**
 * Computes the client-relative DIP bounds of TopToolbar's custom Maximize/Restore button.
 * Mirrors TopToolbar.vue's `w-[30px]` button width (90px total for 3 buttons) and 34px bar height.
 */
export function computeWinMaximizeButtonRect(input: {
  contentWidth: number
  topBarHeight: number
  isFullScreen: boolean
}): WinMaximizeButtonRect {
  if (
    !Number.isFinite(input.contentWidth) ||
    !Number.isFinite(input.topBarHeight) ||
    input.topBarHeight <= 0 ||
    input.isFullScreen ||
    input.contentWidth < WIN_CAPTION_BUTTON_WIDTH * 3
  ) {
    return { rightOffset: 0, top: 0, width: 0, height: 0, enabled: false }
  }
  const btnWidth = WIN_CAPTION_BUTTON_WIDTH
  return {
    rightOffset: btnWidth,
    top: 0,
    width: btnWidth,
    height: Math.round(input.topBarHeight),
    enabled: true,
  }
}

/**
 * Bridges Windows 11 native WM_NCHITTEST (HTMAXBUTTON) Snap Layouts hover flyout with
 * TopToolbar's custom Maximize button while automatically disabling hit-test interception
 * in immersive mode or fullscreen.
 */
export class WinSnapMaximizeController {
  private readonly loadAddon: () => WinSnapNativeModule | null
  private addon: WinSnapNativeModule | null = null
  private attached = false
  private hovered = false
  private active = false
  private lastEmitted: WinMaxButtonState | null = null
  private lastSyncedRect: WinMaximizeButtonRect | null = null
  private lastSyncedTopDragBand: WinTopDragBandRect | null = null
  private callbacks: WinSnapMaximizeCallbacks | null = null

  constructor(options?: { loadAddon?: () => WinSnapNativeModule | null }) {
    this.loadAddon = options?.loadAddon ?? loadWinSnapAddon
  }

  attach(win: BaseWindow | null, callbacks: WinSnapMaximizeCallbacks): boolean {
    this.detach(win)
    if (!win || win.isDestroyed() || typeof win.getNativeWindowHandle !== 'function') {
      return false
    }
    const addon = this.loadAddon()
    if (!addon) {
      return false
    }
    this.addon = addon
    this.callbacks = callbacks
    try {
      const ok = addon.attachMaximizeHitTest(win.getNativeWindowHandle(), (event) => {
        this.handleNativeEvent(event)
      })
      this.attached = Boolean(ok)
      if (!this.attached) {
        this.callbacks = null
      }
      return this.attached
    } catch {
      this.attached = false
      this.callbacks = null
      return false
    }
  }

  syncRect(
    win: BaseWindow | null,
    input: { contentWidth: number; topBarHeight: number; isFullScreen: boolean },
  ): void {
    if (!this.attached || !this.addon || !win || win.isDestroyed()) return
    if (typeof win.getNativeWindowHandle !== 'function') return

    const next = computeWinMaximizeButtonRect(input)
    if (
      this.lastSyncedRect &&
      this.lastSyncedRect.rightOffset === next.rightOffset &&
      this.lastSyncedRect.top === next.top &&
      this.lastSyncedRect.width === next.width &&
      this.lastSyncedRect.height === next.height &&
      this.lastSyncedRect.enabled === next.enabled
    ) {
      return
    }
    this.lastSyncedRect = next
    try {
      this.addon.setMaximizeHitRect(
        win.getNativeWindowHandle(),
        next.rightOffset,
        next.top,
        next.width,
        next.height,
        next.enabled,
      )
    } catch {
      // Ignore native sync errors during window teardown
    }
    if (!next.enabled && (this.hovered || this.active)) {
      this.hovered = false
      this.active = false
      this.emitStateIfChanged()
    }
  }

  detach(win: BaseWindow | null): void {
    const wasAttached = this.attached
    const addon = this.addon
    this.attached = false
    this.lastSyncedRect = null
    this.lastSyncedTopDragBand = null
    this.hovered = false
    this.active = false
    this.lastEmitted = null
    if (wasAttached && addon && win && !win.isDestroyed() && typeof win.getNativeWindowHandle === 'function') {
      try {
        addon.detachMaximizeHitTest(win.getNativeWindowHandle())
      } catch {
        // Ignore native teardown errors
      }
    }
    this.addon = null
    this.callbacks = null
  }

  isAttached(): boolean {
    return this.attached
  }

  supportsTopDragBand(): boolean {
    return this.attached && typeof this.addon?.setTopDragBand === 'function'
  }

  syncTopDragBand(
    win: BaseWindow | null,
    input: {
      contentWidth: number
      dragAreaHeight: number
      leftMargin: number
      rightMargin: number
      enabled: boolean
    },
  ): boolean {
    if (
      !this.supportsTopDragBand() ||
      !win ||
      win.isDestroyed() ||
      typeof win.getNativeWindowHandle !== 'function'
    ) {
      return false
    }
    const next = computeWinTopDragBand(input)
    if (
      this.lastSyncedTopDragBand &&
      this.lastSyncedTopDragBand.height === next.height &&
      this.lastSyncedTopDragBand.leftMargin === next.leftMargin &&
      this.lastSyncedTopDragBand.rightMargin === next.rightMargin &&
      this.lastSyncedTopDragBand.enabled === next.enabled
    ) {
      return true
    }
    this.lastSyncedTopDragBand = next
    try {
      this.addon!.setTopDragBand!(
        win.getNativeWindowHandle(),
        next.height,
        next.leftMargin,
        next.rightMargin,
        next.enabled,
      )
    } catch {
      // Ignore native sync errors during window teardown
    }
    return true
  }

  private emitStateIfChanged(): void {
    const next: WinMaxButtonState = { hovered: this.hovered, active: this.active }
    if (
      this.lastEmitted &&
      this.lastEmitted.hovered === next.hovered &&
      this.lastEmitted.active === next.active
    ) {
      return
    }
    this.lastEmitted = next
    this.callbacks?.onHoverActiveChanged(next)
  }

  private handleNativeEvent(event: WinSnapNativeEvent): void {
    if (!this.attached) return
    switch (event) {
      case 'hover-enter':
        this.hovered = true
        this.emitStateIfChanged()
        break
      case 'hover-leave':
        this.hovered = false
        this.active = false
        this.emitStateIfChanged()
        break
      case 'press-down':
        this.hovered = true
        this.active = true
        this.emitStateIfChanged()
        break
      case 'press-up':
        this.active = false
        this.emitStateIfChanged()
        break
      case 'click':
        this.active = false
        this.emitStateIfChanged()
        this.callbacks?.onClick()
        break
    }
  }
}
