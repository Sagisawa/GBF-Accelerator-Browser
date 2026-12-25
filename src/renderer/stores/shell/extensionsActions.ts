import type { Ref } from 'vue'
import type {
  CustomExtensionActionResult,
  CustomExtensionsHostStatus,
  CustomExtensionViewTarget,
  ImportCustomExtensionResult,
} from '@shared/customExtensions'
import type {
  ImportUserscriptResult,
  UserscriptActionResult,
  UserscriptHostStatus,
} from '@shared/userscripts'

export interface ExtensionsActionsContext {
  userscriptStatus: Ref<UserscriptHostStatus>
  customExtensionsStatus: Ref<CustomExtensionsHostStatus>
}

/**
 * Experimental local userscript and unpacked custom extension host management actions.
 */
export function createExtensionsActions(ctx: ExtensionsActionsContext) {
  const { userscriptStatus, customExtensionsStatus } = ctx

  async function setUserscriptsMasterEnabled(
    enabled: boolean,
    riskAcknowledged = false,
  ): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptsMasterEnabled(
      Boolean(enabled),
      riskAcknowledged,
    )
    userscriptStatus.value = res.status
    return res
  }

  async function setUserscriptsClipboardReadEnabled(enabled: boolean): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptsClipboardReadEnabled(Boolean(enabled))
    userscriptStatus.value = res.status
    return res
  }

  async function importUserscriptFile(): Promise<ImportUserscriptResult> {
    const res = await window.gbfShell.importUserscriptFile()
    userscriptStatus.value = res.status
    return res
  }

  async function importUserscriptUrl(url: string): Promise<ImportUserscriptResult> {
    const res = await window.gbfShell.importUserscriptUrl(String(url || ''))
    userscriptStatus.value = res.status
    return res
  }

  async function setUserscriptEnabled(
    scriptId: string,
    enabled: boolean,
  ): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.setUserscriptEnabled(scriptId, Boolean(enabled))
    userscriptStatus.value = res.status
    return res
  }

  async function reloadUserscript(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.reloadUserscript(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function reloadAllUserscripts(): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.reloadAllUserscripts()
    userscriptStatus.value = res.status
    return res
  }

  async function clearUserscriptStorage(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.clearUserscriptStorage(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function removeUserscript(scriptId: string): Promise<UserscriptActionResult> {
    const res = await window.gbfShell.removeUserscript(scriptId)
    userscriptStatus.value = res.status
    return res
  }

  async function setCustomExtensionsMasterEnabled(
    enabled: boolean,
    riskAcknowledged = false,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.setCustomExtensionsMasterEnabled(
      Boolean(enabled),
      riskAcknowledged,
    )
    customExtensionsStatus.value = res.status
    return res
  }

  async function importCustomExtensionDir(): Promise<ImportCustomExtensionResult> {
    const res = await window.gbfShell.importCustomExtensionDir()
    customExtensionsStatus.value = res.status
    return res
  }

  async function setCustomExtensionEnabled(
    id: string,
    enabled: boolean,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.setCustomExtensionEnabled(id, Boolean(enabled))
    customExtensionsStatus.value = res.status
    return res
  }

  async function reloadCustomExtension(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.reloadCustomExtension(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function reloadAllCustomExtensions(): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.reloadAllCustomExtensions()
    customExtensionsStatus.value = res.status
    return res
  }

  async function removeCustomExtension(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.removeCustomExtension(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function triggerCustomExtensionAction(id: string): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.triggerCustomExtensionAction(id)
    customExtensionsStatus.value = res.status
    return res
  }

  async function openCustomExtensionView(
    id: string,
    target: CustomExtensionViewTarget,
  ): Promise<CustomExtensionActionResult> {
    const res = await window.gbfShell.openCustomExtensionView(id, target)
    customExtensionsStatus.value = res.status
    return res
  }

  return {
    setUserscriptsMasterEnabled,
    setUserscriptsClipboardReadEnabled,
    importUserscriptFile,
    importUserscriptUrl,
    setUserscriptEnabled,
    reloadUserscript,
    reloadAllUserscripts,
    clearUserscriptStorage,
    removeUserscript,
    setCustomExtensionsMasterEnabled,
    importCustomExtensionDir,
    setCustomExtensionEnabled,
    reloadCustomExtension,
    reloadAllCustomExtensions,
    removeCustomExtension,
    triggerCustomExtensionAction,
    openCustomExtensionView,
  }
}
