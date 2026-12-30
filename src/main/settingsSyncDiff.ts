import {
  areCompanionToolbarPrefsEqual,
  extractCompanionToolbarPrefs,
} from '@shared/toolbar'
import type { AppSettings, HomePageConfig, QuickSiteItem } from '@shared/types'

/**
 * Which side effects a settings change actually requires.
 *
 * `onSettingsChanged` used to re-run every sync — rebuilding the macOS native menu, reloading
 * the Dock icon, and fanning theme / language / address-bar state into every account runtime —
 * for any single-field edit. This pure diff lets the caller keep the unconditional shell
 * broadcast while skipping the groups that provably did not change.
 */
export interface AppSettingsChangeSet {
  /** No previous snapshot (first observation): every group must run. */
  initial: boolean
  theme: boolean
  language: boolean
  /** Either the macOS swipe switch or its back/forward direction changed. */
  trackpadSwipe: boolean
  extensionDesktopNotification: boolean
  /** Narrower than `extensionDesktopNotification`: only the transition to `false`. */
  extensionDesktopNotificationDisabled: boolean
  onboarding: boolean
  keepRunningInBackground: boolean
  overlayPersistentWhenUnfocused: boolean
  toolPanelAttachment: boolean
  immersiveToolbarTrigger: boolean
  immersiveHoverDelayMs: boolean
  immersiveHoverArea: boolean
  immersiveHoverCenterAnchor: boolean
  immersiveToolbarHideDelayMs: boolean
  /** Drag-band height or handle opacity; both are read by `syncImmersiveHandleOverlay`. */
  immersiveHandle: boolean
  /** Window opacity slider or its "only when unfocused" mode changed. */
  windowOpacity: boolean
  homePage: boolean
  gameEntry: boolean
  /** Persistent address bar visibility, search engine, or the saved quick-site list. */
  addressBar: boolean
  /**
   * Narrower than `addressBar`: only the saved quick-site list itself changed.
   * This is the one flag allowed to start favicon fetches.
   */
  addressBarQuickSites: boolean
  /** Top chrome pull-down expansion tier changed. */
  topChromeLayout: boolean
  /** Companion-synced toolbar preferences (mute / pin visibility) changed. */
  companionToolbarPrefs: boolean
}

function equalHomePage(a: HomePageConfig, b: HomePageConfig): boolean {
  return a.mode === b.mode && a.customUrl === b.customUrl
}

function equalQuickSites(a: readonly QuickSiteItem[], b: readonly QuickSiteItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const left = a[i]
    const right = b[i]
    if (left.id !== right.id || left.title !== right.title || left.url !== right.url) {
      return false
    }
  }
  return true
}

/**
 * Baseline-less snapshot: every group must re-apply, but the narrower "notifications were just
 * switched off" flag still has to describe reality instead of forcing a pointless `clearAll()`.
 */
function allChanges(next: AppSettings): AppSettingsChangeSet {
  return {
    initial: true,
    theme: true,
    language: true,
    trackpadSwipe: true,
    extensionDesktopNotification: true,
    extensionDesktopNotificationDisabled: !next.extensionDesktopNotificationEnabled,
    onboarding: true,
    keepRunningInBackground: true,
    overlayPersistentWhenUnfocused: true,
    toolPanelAttachment: true,
    immersiveToolbarTrigger: true,
    immersiveHoverDelayMs: true,
    immersiveHoverArea: true,
    immersiveHoverCenterAnchor: true,
    immersiveToolbarHideDelayMs: true,
    immersiveHandle: true,
    windowOpacity: true,
    homePage: true,
    gameEntry: true,
    addressBar: true,
    addressBarQuickSites: true,
    topChromeLayout: true,
    companionToolbarPrefs: true,
  }
}

/**
 * Structural diff of two settings snapshots. `prev === null` means "no baseline yet" and reports
 * every group as changed, so the caller behaves exactly like the old unconditional sync.
 */
export function diffAppSettingsChanges(
  prev: AppSettings | null,
  next: AppSettings,
): AppSettingsChangeSet {
  if (!prev) return allChanges(next)

  const extensionDesktopNotification =
    prev.extensionDesktopNotificationEnabled !== next.extensionDesktopNotificationEnabled

  return {
    initial: false,
    theme: prev.theme !== next.theme,
    language: prev.language !== next.language,
    trackpadSwipe:
      prev.trackpadSwipeEnabled !== next.trackpadSwipeEnabled ||
      prev.trackpadSwipeBackDirection !== next.trackpadSwipeBackDirection,
    extensionDesktopNotification,
    extensionDesktopNotificationDisabled:
      extensionDesktopNotification && !next.extensionDesktopNotificationEnabled,
    onboarding: prev.onboardingCompleted !== next.onboardingCompleted,
    keepRunningInBackground: prev.keepRunningInBackground !== next.keepRunningInBackground,
    overlayPersistentWhenUnfocused:
      prev.overlayPersistentWhenUnfocused !== next.overlayPersistentWhenUnfocused,
    toolPanelAttachment: prev.toolPanelAttachment !== next.toolPanelAttachment,
    immersiveToolbarTrigger: prev.immersiveToolbarTrigger !== next.immersiveToolbarTrigger,
    immersiveHoverDelayMs: prev.immersiveHoverDelayMs !== next.immersiveHoverDelayMs,
    immersiveHoverArea: prev.immersiveHoverArea !== next.immersiveHoverArea,
    immersiveHoverCenterAnchor: prev.immersiveHoverCenterAnchor !== next.immersiveHoverCenterAnchor,
    immersiveToolbarHideDelayMs:
      prev.immersiveToolbarHideDelayMs !== next.immersiveToolbarHideDelayMs,
    immersiveHandle:
      prev.immersiveDragAreaHeightPx !== next.immersiveDragAreaHeightPx ||
      prev.immersiveHandleOpacity !== next.immersiveHandleOpacity,
    windowOpacity:
      prev.windowOpacity !== next.windowOpacity ||
      prev.windowOpacityOnlyWhenUnfocused !== next.windowOpacityOnlyWhenUnfocused,
    homePage: !equalHomePage(prev.homePage, next.homePage),
    gameEntry: prev.gameEntry !== next.gameEntry,
    addressBar:
      prev.addressBarVisible !== next.addressBarVisible ||
      prev.addressBarSearchEngine !== next.addressBarSearchEngine ||
      !equalQuickSites(prev.addressBarQuickSites, next.addressBarQuickSites),
    addressBarQuickSites: !equalQuickSites(
      prev.addressBarQuickSites,
      next.addressBarQuickSites,
    ),
    topChromeLayout:
      prev.topChromeTier !== next.topChromeTier || prev.topChromeOrder !== next.topChromeOrder,
    companionToolbarPrefs: !areCompanionToolbarPrefsEqual(
      extractCompanionToolbarPrefs(prev.topToolbar),
      extractCompanionToolbarPrefs(next.topToolbar),
    ),
  }
}

/**
 * `ProfileRuntime.syncImmersiveHandleOverlay()` bakes the current theme (pill colour), the
 * localised shortcut tip and the onboarding-gated anchor into the overlay, and none of
 * `setTheme` / `setLanguage` / `setOnboardingActive` re-syncs it. Any of those five changes
 * therefore has to re-run it, or the pill keeps stale colours/copy until a resize.
 */
export function shouldResyncImmersiveHandle(changes: AppSettingsChangeSet): boolean {
  return Boolean(
    changes.immersiveToolbarTrigger ||
      changes.immersiveHandle ||
      changes.theme ||
      changes.language ||
      changes.onboarding,
  )
}
