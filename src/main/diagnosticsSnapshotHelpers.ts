import type { WebContents } from 'electron'
import type {
  DiagnosticsGpuDeviceInfo,
  DiagnosticsRuntimeFeatures,
} from '@shared/diagnostics'
import {
  isPlaceholderZeroGpuDevice,
  sanitizeGpuScalarString,
} from '@shared/gpuStatus'
import { DEFAULT_WINDOW_OPACITY, type GpuStatusDevice } from '@shared/types'

/**
 * Pure helper utilities for assembling debug diagnostics environment metadata and
 * OS-PID role annotations without bloating `src/main/index.ts` or importing Electron runtime.
 */

export interface DiagnosticsRuntimeLike {
  readonly profileId: string
  readonly windowManager: {
    getAliveGameWebContents(): WebContents | null
    getShellWebContents(): WebContents | null
    getInlineToolPanelWebContents(): WebContents | null
    getPrimarySidePanelWebContents(): WebContents | null
    getLayoutState(): { skipRaidAnimCss?: boolean }
  }
  readonly toolPanelWindow: {
    getWebContents(): WebContents | null
    getPrimarySidePanelWebContents(): WebContents | null
  }
  readonly gameSurfaceOverlay: { ownsWebContents(wc: WebContents): boolean }
  readonly topToastOverlay: { ownsWebContents(wc: WebContents): boolean }
  readonly resolveTopToastOverlayForSender?: (wc: WebContents) => unknown
  readonly immersiveHandleOverlay: { ownsWebContents(wc: WebContents): boolean }
  readonly companionWindows: {
    listOpenWindows(): ReadonlyArray<unknown>
    isAliveGameWebContents(wc: WebContents): boolean
    ownsGameSurfaceOverlayWebContents(wc: WebContents): boolean
    ownsWebContents(wc: WebContents): boolean
    getInteractionKeyBySender(wc: WebContents): string | null
  }
  readonly extensionBridge: {
    getPopupWindows(): ReadonlyArray<{ isDestroyed(): boolean; webContents: WebContents }>
  }
  readonly tarouHost: {
    getStatus(): { enabled: boolean; loaded: boolean; soundEnabled: boolean }
  }
  readonly customExtensionHost: {
    getStatus(): { masterEnabled: boolean; extensions: ReadonlyArray<{ loaded: boolean }> }
  }
  readonly userscriptHost: {
    getStatus(): { masterEnabled: boolean; scripts: ReadonlyArray<{ enabled: boolean }> }
  }
  readonly floatingBallManager: {
    getState(): {
      enabled: boolean
      balls: ReadonlyArray<{ enabled: boolean; displayMode: string }>
    }
  }
}

export function extractGpuFeatureStatus(raw: unknown): Record<string, string> | null {
  if (!raw || typeof raw !== 'object') return null
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') {
      out[key] = value
    }
  }
  return Object.keys(out).length > 0 ? out : null
}

function parseBaseGpuDeviceFields(rec: Record<string, unknown>): DiagnosticsGpuDeviceInfo {
  const entry: DiagnosticsGpuDeviceInfo = {}
  if (typeof rec.vendorId === 'number' && Number.isFinite(rec.vendorId)) {
    entry.vendorId = rec.vendorId
  }
  if (typeof rec.deviceId === 'number' && Number.isFinite(rec.deviceId)) {
    entry.deviceId = rec.deviceId
  }
  if (typeof rec.active === 'boolean') {
    entry.active = rec.active
  }
  const driverVersion = sanitizeGpuScalarString(rec.driverVersion, 64)
  if (driverVersion) {
    entry.driverVersion = driverVersion
  }
  return entry
}

function mapRawGpuDevices<T>(
  raw: unknown,
  parseEntry: (rec: Record<string, unknown>) => T | null,
): T[] | null {
  if (!raw || typeof raw !== 'object') return null
  const list = (raw as { gpuDevice?: unknown }).gpuDevice
  if (!Array.isArray(list)) return null
  const devices: T[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const parsed = parseEntry(item as Record<string, unknown>)
    if (parsed !== null) {
      devices.push(parsed)
    }
  }
  return devices.length > 0 ? devices : null
}

export function parseGpuStatusDevices(raw: unknown): GpuStatusDevice[] | null {
  return mapRawGpuDevices(raw, (rec) => {
    const entry: GpuStatusDevice = parseBaseGpuDeviceFields(rec)
    const deviceString = sanitizeGpuScalarString(rec.deviceString, 256)
    if (deviceString) {
      entry.deviceString = deviceString
    }
    const driverVendor = sanitizeGpuScalarString(rec.driverVendor, 64)
    if (driverVendor) {
      entry.driverVendor = driverVendor
    }
    return Object.keys(entry).length > 0 && !isPlaceholderZeroGpuDevice(entry) ? entry : null
  })
}

export function parseBasicGpuDevices(raw: unknown): DiagnosticsGpuDeviceInfo[] | null {
  return mapRawGpuDevices(raw, (rec) => {
    const entry = parseBaseGpuDeviceFields(rec)
    return Object.keys(entry).length > 0 ? entry : null
  })
}

export function collectDiagnosticsRuntimeFeatures(deps: {
  runtimes: Iterable<DiagnosticsRuntimeLike>
  runtimeCount: number
  primary: DiagnosticsRuntimeLike | null
  settings?: {
    keepRunningInBackground?: boolean
    windowOpacity?: number
    overlayPersistentWhenUnfocused?: boolean
  } | null
  bookmarkOverlayEnabled?: boolean
  gestureEnabled?: boolean
}): DiagnosticsRuntimeFeatures {
  let companionWindowCount = 0
  for (const runtime of deps.runtimes) {
    companionWindowCount += runtime.companionWindows.listOpenWindows().length
  }
  const primary = deps.primary
  const tarouStatus = primary?.tarouHost.getStatus() ?? null
  const customExtStatus = primary?.customExtensionHost.getStatus() ?? null
  const userscriptStatus = primary?.userscriptHost.getStatus() ?? null
  const layoutState = primary?.windowManager.getLayoutState() ?? null
  const floatingBallState = primary?.floatingBallManager.getState() ?? null
  const floatingBallOverlayCount = floatingBallState?.enabled
    ? floatingBallState.balls.filter((b) => b.enabled && b.displayMode === 'overlay').length
    : 0

  return {
    profileCount: deps.runtimeCount,
    companionWindowCount,
    tarouEnabled: Boolean(tarouStatus?.enabled),
    tarouLoaded: Boolean(tarouStatus?.loaded),
    tarouSoundEnabled: Boolean(tarouStatus?.soundEnabled),
    customExtensionsMasterEnabled: Boolean(customExtStatus?.masterEnabled),
    customExtensionsLoadedCount:
      customExtStatus?.extensions.filter((item) => item.loaded).length ?? 0,
    userscriptsMasterEnabled: Boolean(userscriptStatus?.masterEnabled),
    userscriptsEnabledCount:
      userscriptStatus?.scripts.filter((item) => item.enabled).length ?? 0,
    keepRunningInBackground: Boolean(deps.settings?.keepRunningInBackground),
    skipRaidAnimCss: Boolean(layoutState?.skipRaidAnimCss),
    windowOpacity: deps.settings?.windowOpacity ?? DEFAULT_WINDOW_OPACITY,
    overlayPersistentWhenUnfocused: Boolean(deps.settings?.overlayPersistentWhenUnfocused),
    floatingBallOverlayCount,
    bookmarkOverlayEnabled: Boolean(deps.bookmarkOverlayEnabled),
    gestureEnabled: Boolean(deps.gestureEnabled),
  }
}

function extractCompanionRoleKey(interactionKey: string | null): string {
  if (!interactionKey) return 'companion'
  const sepIdx = interactionKey.indexOf('::')
  const suffix = sepIdx >= 0 ? interactionKey.slice(sepIdx + 2) : interactionKey
  return suffix || 'companion'
}

export interface ProcessRoleClassifierDeps {
  runtimes: ReadonlyArray<DiagnosticsRuntimeLike>
  ownsDiagnosticsWebContents: (wc: WebContents) => boolean
  ownsExtensionNotificationWebContents?: (wc: WebContents) => boolean
}

export function classifyWebContentsRole(
  wc: WebContents,
  deps: ProcessRoleClassifierDeps,
): string {
  if (deps.ownsDiagnosticsWebContents(wc)) return 'diagnostics'
  if (deps.ownsExtensionNotificationWebContents?.(wc)) return 'extension:notification'

  const multiProfile = deps.runtimes.length > 1
  for (const runtime of deps.runtimes) {
    const prefix = multiProfile ? `${runtime.profileId}:` : ''
    if (wc === runtime.windowManager.getAliveGameWebContents()) return `${prefix}main:game`
    if (wc === runtime.windowManager.getShellWebContents()) return `${prefix}main:shell`
    if (wc === runtime.windowManager.getInlineToolPanelWebContents()) {
      return `${prefix}main:inline-panel`
    }
    if (wc === runtime.windowManager.getPrimarySidePanelWebContents()) {
      return `${prefix}main:side-panel`
    }
    if (wc === runtime.toolPanelWindow.getWebContents()) return `${prefix}tool-panel:shell`
    if (wc === runtime.toolPanelWindow.getPrimarySidePanelWebContents()) {
      return `${prefix}tool-panel:side-panel`
    }
    if (runtime.gameSurfaceOverlay.ownsWebContents(wc)) return `${prefix}main:game-surface-overlay`
    if (runtime.topToastOverlay.ownsWebContents(wc)) return `${prefix}main:top-toast-overlay`
    if (
      typeof runtime.resolveTopToastOverlayForSender === 'function' &&
      runtime.resolveTopToastOverlayForSender(wc)
    ) {
      return `${prefix}top-toast-overlay`
    }
    if (runtime.immersiveHandleOverlay.ownsWebContents(wc)) {
      return `${prefix}main:immersive-handle-overlay`
    }
    if (runtime.companionWindows.isAliveGameWebContents(wc)) {
      const key = extractCompanionRoleKey(runtime.companionWindows.getInteractionKeyBySender(wc))
      return `${prefix}${key}:game`
    }
    if (runtime.companionWindows.ownsGameSurfaceOverlayWebContents(wc)) {
      const key = extractCompanionRoleKey(runtime.companionWindows.getInteractionKeyBySender(wc))
      return `${prefix}${key}:game-surface-overlay`
    }
    if (runtime.companionWindows.ownsWebContents(wc)) return `${prefix}companion:chrome-or-tab`
    if (
      runtime.extensionBridge
        .getPopupWindows()
        .some((win) => !win.isDestroyed() && win.webContents === wc)
    ) {
      return `${prefix}extension:popup`
    }
  }

  try {
    const wcType = typeof wc.getType === 'function' ? wc.getType() : ''
    const url = typeof wc.getURL === 'function' ? wc.getURL() : ''
    if (url.startsWith('devtools://')) return 'devtools'
    if (url.startsWith('chrome-extension://')) return 'extension:page'
    if (wcType) return `wc:${wcType}`
  } catch {
    // Ignore teardown races
  }
  return 'wc:other'
}

export function collectDiagnosticsProcessRoles(
  allWebContents: ReadonlyArray<WebContents>,
  deps: ProcessRoleClassifierDeps,
): Map<number, string[]> {
  const roleMap = new Map<number, string[]>()
  for (const wc of allWebContents) {
    if (!wc || wc.isDestroyed()) continue
    const pid = typeof wc.getOSProcessId === 'function' ? wc.getOSProcessId() : 0
    if (!Number.isFinite(pid) || pid <= 0) continue
    const role = classifyWebContentsRole(wc, deps)
    const existing = roleMap.get(pid)
    if (!existing) {
      roleMap.set(pid, [role])
    } else if (!existing.includes(role)) {
      existing.push(role)
    }
  }
  return roleMap
}
