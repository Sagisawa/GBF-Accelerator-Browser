import crypto from 'node:crypto'
import type { BaseWindow, BrowserWindow, Session, WebContents } from 'electron'
import type { Socket } from 'node:net'
import type { ExtensionNotificationItem } from '@shared/extensionNotification'
import type { AppLanguage, GameEntryId } from '@shared/types'
import type {
  ExtensionCompatProfile,
  ExtensionContextMenuItem,
} from '../extensionCompatProfile'
import { DEFAULT_MAX_WS_BUFFER_BYTES, DEFAULT_MAX_WS_FRAME_BYTES } from '../wsCodec'
import type { SafeRedirectLookup } from '../userscripts/remoteFetch'
import type { WindowDockManager } from '../windowDockManager'

export interface ExtensionRegistration {
  extensionId: string
  extBaseUrl: string
  extensionDir?: string | null
  /**
   * User's read-only extension source directory. Staged resource directories are junctions
   * into it, so real-path containment checks must treat it as an allowed root.
   */
  extensionSourceDir?: string | null
  extensionName?: string | null
  actionPopupPath?: string | null
  sidePanelPath?: string | null
  optionsPath?: string | null
  compatProfile?: ExtensionCompatProfile | null
  audioEnabled?: boolean
  wakeWorker?: (() => Promise<void>) | null
  /** Manifest `permissions` (non-URL), used for the generic `chrome.scripting` access gate. */
  permissions?: string[]
  /** Manifest `host_permissions` plus MV2 URL patterns, used for the same gate. */
  hostPermissions?: string[]
  /**
   * `chrome.runtime.onInstalled` to dispatch once the service worker connects.
   * Electron never fires the native event, so the host replays it from persisted state.
   */
  onInstalledReason?: 'install' | 'update' | null
  previousVersion?: string | null
  /**
   * Bridge token pre-issued by `ExtensionHostBridge.issueBridgeToken()` and already written
   * into this extension's staged `bridge-config.json`. Reusing it here binds the token to
   * this extension only.
   */
  bridgeToken?: string | null
}

export interface BridgeHostAdapter {
  getMainWindow(): BaseWindow | null
  getGameSession(): Session
  getGameWebContents(): WebContents | null
  getGameTabInfo(): { id: number; windowId: number; url: string; title: string }
  navigateGame(url: string): void
  openCompanionWindow?(url: string): void
  getDefaultGameEntry?(): GameEntryId
  getSidePanelInfo(): { mounted: boolean; url: string | null }
  openSidePanel(): void
  onExclusivePopupOpening?(): void
  onWindowPanelOpening?(): void
  playAudioInExtension(audioUrl: string, volume?: number): void
  getDockManager?(): WindowDockManager | null
  getLanguage?(): AppLanguage
  getKeepRunningInBackground?(): boolean
  compatProfile?: ExtensionCompatProfile | null
  onBadgeChanged?(badgeText: string, extensionId?: string): void
  onContextMenuItemsChanged?(
    items: ExtensionContextMenuItem[],
    extensionName?: string,
    extensionId?: string,
  ): void
  onNotification?(payload: { title: string; message: string }): void
  showDesktopNotification?(payload: Omit<ExtensionNotificationItem, 'profileId'>): void
  getNotificationPreferences?(): {
    inGameToastEnabled: boolean
    desktopNotificationEnabled: boolean
  }
  /** Fired when an extension registers or replaces its runtime side panel path. */
  onSidePanelOptionsChanged?(extensionId: string): void
  /**
   * Optional probe for whether the host may release the shared CDP debugger session.
   * Other host consumers (e.g. the GREE touch-emulation controller) hold the same
   * debugger; detaching underneath them would silently drop their overrides.
   */
  canDetachDebugger?(): boolean
  /** Injectable DNS resolver for remote icon fetches (tests pass a stub). */
  lookupHostname?: SafeRedirectLookup
}

export interface PopupWindowEntry {
  win: BrowserWindow
  extensionId: string
  metaUrl: string
  dockKey: string
  wasVisibleBeforeBossKey: boolean
  wasMinimizedBeforeBossKey: boolean
  wasMutedBeforeBossKey: boolean
}

export interface BridgeExtensionState {
  extensionId: string
  /** Per-extension 24-byte random hex token; only this extension's clients may authenticate with it. */
  bridgeToken: string
  extBaseUrl: string
  extOrigin: string
  extDir: string | null
  extSourceDir: string | null
  extName: string
  actionPopupPath: string | null
  actionTitle: string
  dynamicSidePanelPath: string | null
  optionsPath: string | null
  badgeText: string
  badgeIconDataUrl: string | null | undefined
  notificationIconCache: Map<string, string>
  /** Cached authoritative extension root directory (`undefined` = not probed yet). */
  resolvedExtDir: string | null | undefined
  /** Memoized per-extension file-existence checks for quick-view routing; reset on re-registration. */
  assetExistenceCache: Map<string, boolean>
  audioEnabled: boolean
  compatProfile: ExtensionCompatProfile
  isPrimary?: boolean
  menuItems: Map<string, ExtensionContextMenuItem>
  permissions: string[]
  hostPermissions: string[]
  /** Tab IDs the user invoked this extension on (`activeTab` semantics). */
  scriptingActiveTabGrants: Set<number>
  /** Stable per-extension isolated world ID for `chrome.scripting.executeScript`. */
  scriptingWorldId: number | null
  /** Injected stylesheets keyed by CSS text; each entry remembers its tab so removal is exact. */
  insertedCssKeys: Map<string, InsertedCssEntry[]>
  /** Pending `chrome.runtime.onInstalled` payload, delivered once a client is reachable. */
  pendingOnInstalled: { reason: 'install' | 'update'; previousVersion?: string } | null
  /** Hidden window backing `chrome.offscreen`, at most one per extension like Chrome. */
  offscreenWindow: BrowserWindow | null
  wsClients: Set<Socket>
  swClients: Set<Socket>
  swWaiters: Set<(ok: boolean) => void>
  wakeWorkerFn: (() => Promise<void>) | null
}

export const MAX_FRAME_LOG_BYTES = 16 * 1024 * 1024
export const MAX_RESOURCE_BUFFER_BYTES = 4 * 1024 * 1024
export const MAX_WS_FRAME_BYTES = DEFAULT_MAX_WS_FRAME_BYTES
export const MAX_WS_BUFFER_BYTES = DEFAULT_MAX_WS_BUFFER_BYTES
export const MAX_NOTIFICATION_ICON_BYTES = 2 * 1024 * 1024
export const MAX_NOTIFICATION_ICON_CACHE = 64
export const MAX_ASSET_EXISTENCE_CACHE = 128
export const MAX_SCRIPTING_SOURCE_BYTES = 4 * 1024 * 1024
export const MIN_POPUP_AUTOSIZE_WIDTH = 320
export const MAX_POPUP_AUTOSIZE_WIDTH = 900
export const MIN_POPUP_AUTOSIZE_HEIGHT = 240
export const MAX_POPUP_AUTOSIZE_HEIGHT = 900
export const MAX_INSERTED_CSS_PER_EXTENSION = 64

/** `chrome.scripting` target descriptor (top frame only). */
export interface ScriptingTargetPayload {
  tabId?: number
  frameIds?: number[]
  allFrames?: boolean
}

/** Normalized `chrome.scripting.executeScript` injection as it arrives over the bridge. */
export interface ScriptingInjectionPayload {
  target?: ScriptingTargetPayload
  world?: string
  funcSource?: string
  args?: unknown[]
  files?: string[]
}

/** Normalized `chrome.scripting.insertCSS` / `removeCSS` payload. */
export interface ScriptingCssPayload {
  target?: ScriptingTargetPayload
  css?: string
  files?: string[]
  origin?: string
}

/** One Electron stylesheet handle, tied to the tab it was inserted into. */
export interface InsertedCssEntry {
  tabId: number
  key: string
}


export function createEmptyExtensionState(
  extensionId: string,
  compatProfile: ExtensionCompatProfile,
  audioEnabled = true,
  bridgeToken?: string,
): BridgeExtensionState {
  return {
    extensionId,
    bridgeToken: bridgeToken ?? crypto.randomBytes(24).toString('hex'),
    extBaseUrl: '',
    extOrigin: '',
    extDir: null,
    extSourceDir: null,
    extName: 'Extension',
    actionPopupPath: null,
    actionTitle: '',
    dynamicSidePanelPath: null,
    optionsPath: null,
    badgeText: '',
    badgeIconDataUrl: undefined,
    notificationIconCache: new Map<string, string>(),
    resolvedExtDir: undefined,
    assetExistenceCache: new Map<string, boolean>(),
    audioEnabled,
    compatProfile,
    menuItems: new Map<string, ExtensionContextMenuItem>(),
    permissions: [],
    hostPermissions: [],
    scriptingActiveTabGrants: new Set<number>(),
    scriptingWorldId: null,
    insertedCssKeys: new Map<string, InsertedCssEntry[]>(),
    pendingOnInstalled: null,
    offscreenWindow: null,
    wsClients: new Set<Socket>(),
    swClients: new Set<Socket>(),
    swWaiters: new Set<(ok: boolean) => void>(),
    wakeWorkerFn: null,
  }
}

