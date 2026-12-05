import type { ExtensionCapabilityGap } from './extensionCapability'

export interface CustomExtensionManifestSummary {
  manifestVersion: 2 | 3
  name: string
  version: string
  description: string
  permissions: string[]
  hostPermissions: string[]
  unsupportedPermissions: string[]
  capabilityGaps: ExtensionCapabilityGap[]
  hasServiceWorker: boolean
  hasContentScripts: boolean
  actionPopupPath: string | null
  sidePanelPath: string | null
  optionsPath: string | null
  devtoolsPage: string | null
}

export type CustomExtensionWarningCode =
  | 'mv2Deprecated'
  | 'unsupportedPermissions'
  | 'capabilityGaps'

export type CustomExtensionViewTarget = 'popup' | 'sidePanel' | 'options'

export interface CustomExtensionItem {
  id: string
  sourceDir: string
  enabled: boolean
  loaded: boolean
  extensionId: string | null
  badgeText: string
  /**
   * Effective side panel path for the current load: the manifest default, overridden by a
   * runtime `chrome.sidePanel.setOptions` call. Optional so older UI snapshots stay valid.
   */
  resolvedSidePanelPath?: string | null
  iconDataUrl: string | null
  manifest: CustomExtensionManifestSummary
  warnings: CustomExtensionWarningCode[]
  error: string | null
  addedAt: number
  updatedAt: number
}

export interface CustomExtensionsHostStatus {
  masterEnabled: boolean
  extensions: CustomExtensionItem[]
  error: string | null
}

export interface CustomExtensionActionResult {
  ok: boolean
  status: CustomExtensionsHostStatus
  item?: CustomExtensionItem
  error?: string
}

export interface ImportCustomExtensionResult extends CustomExtensionActionResult {
  canceled?: boolean
}
