import type { WebContentsView } from 'electron'
import { createTarouCompatProfile } from './extensionCompatProfile'
import {
  createExtensionSidePanelView,
  type CreateExtensionSidePanelViewOptions,
} from './extensionSidePanelView'

export { createExtensionSidePanelView, type CreateExtensionSidePanelViewOptions }
export type CreateTarouSidePanelViewOptions = CreateExtensionSidePanelViewOptions

/**
 * Legacy wrapper around `createExtensionSidePanelView` preserved for dual-mode
 * sidePanel callers. Resolves `getCompatProfile` when provided, otherwise falls
 * back to `createTarouCompatProfile()` for callers that did not specify one.
 */
export function createTarouSidePanelView(
  options: CreateTarouSidePanelViewOptions,
): WebContentsView {
  if (options.compatProfile !== undefined || options.getCompatProfile) {
    return createExtensionSidePanelView(options)
  }
  return createExtensionSidePanelView({
    ...options,
    compatProfile: createTarouCompatProfile(),
  })
}
