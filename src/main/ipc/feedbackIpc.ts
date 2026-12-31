import fs from 'node:fs'
import os from 'node:os'
import { app, clipboard, shell, type BaseWindow } from 'electron'
import {
  buildFeedbackEnvironmentSummary,
  buildFeedbackMailtoUrl,
  buildFeedbackNgaThreadUrl,
  buildGitHubBugReportUrl,
  buildGitHubFeatureRequestUrl,
  getFeedbackContactValue,
  isAllowedFeedbackExternalUrl,
  isFeedbackContactKind,
  isFeedbackOpenTarget,
  resolveFeedbackDistribution,
  type FeedbackEnvironmentInput,
  type FeedbackOpenResult,
} from '@shared/feedback'
import { IPC_CHANNELS } from '@shared/ipcChannels'
import type { IpcContext } from './context'
import { handleTypedIpc } from './typedRegister'

const unauthorizedAction = () => ({ ok: false, error: 'Unauthorized IPC sender' })

/**
 * Opens an external feedback link only after verifying it against the strict feedback whitelist.
 */
export async function openAllowedFeedbackExternalUrl(url: string): Promise<FeedbackOpenResult> {
  if (!isAllowedFeedbackExternalUrl(url)) {
    return { ok: false, error: 'Blocked external feedback URL' }
  }
  try {
    await shell.openExternal(url)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export function registerFeedbackIpc(ctx: IpcContext): void {
  let lastExportedDiagnosticsPath: string | null = null

  const resolveFeedbackEnv = (sender: Electron.WebContents): FeedbackEnvironmentInput => {
    const shellRuntime = ctx.resolveShellRuntime(sender)
    const senderWindow: BaseWindow | null = shellRuntime
      ? ctx.resolveSenderWindow(sender, shellRuntime)
      : null
    if (ctx.getFeedbackEnvironment) {
      return ctx.getFeedbackEnvironment(senderWindow, shellRuntime)
    }
    const settings = ctx.appSettingsManager.getSettings?.()
    const engineInfo = ctx.engineManager.getInfo?.()
    const proxyState = ctx.managedProxyManager.getState?.()
    const runtimeSummary = shellRuntime?.getFeedbackRuntimeSummary?.()
    return {
      appVersion: ctx.readAppVersion(),
      distribution: resolveFeedbackDistribution({
        isPackaged: Boolean(app.isPackaged),
        platform: process.platform,
        arch: process.arch,
      }),
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      osVersion:
        typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : null,
      electronVersion: process.versions.electron ?? 'unknown',
      chromiumVersion: process.versions.chrome ?? 'unknown',
      gameEntry: runtimeSummary?.gameEntry ?? settings?.gameEntry ?? null,
      engineMode: engineInfo?.mode ?? null,
      managedProxyMode: proxyState?.appliedMode ?? null,
      tarouLoaded: runtimeSummary?.tarouLoaded ?? false,
      customExtensionsLoadedCount: runtimeSummary?.customExtensionsLoadedCount ?? 0,
      userscriptsEnabledCount: runtimeSummary?.userscriptsEnabledCount ?? 0,
      debugModeEnabled: Boolean(settings?.debugMode),
    }
  }

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FEEDBACK_OPEN_TARGET,
    async (event, target) => {
      if (!isFeedbackOpenTarget(target)) {
        return { ok: false, error: 'Unsupported feedback target' }
      }
      switch (target) {
        case 'github-bug':
          return openAllowedFeedbackExternalUrl(
            buildGitHubBugReportUrl(resolveFeedbackEnv(event.sender)),
          )
        case 'github-feature':
          return openAllowedFeedbackExternalUrl(
            buildGitHubFeatureRequestUrl({ platform: process.platform }),
          )
        case 'email':
          return openAllowedFeedbackExternalUrl(
            buildFeedbackMailtoUrl(resolveFeedbackEnv(event.sender)),
          )
        case 'nga-thread':
          return openAllowedFeedbackExternalUrl(buildFeedbackNgaThreadUrl())
      }
    },
    { unauthorizedReturn: unauthorizedAction },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FEEDBACK_COPY_ENV_SUMMARY,
    (event) => {
      try {
        const text = buildFeedbackEnvironmentSummary(resolveFeedbackEnv(event.sender))
        clipboard.writeText(text)
        return { ok: true, text }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    { unauthorizedReturn: unauthorizedAction },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FEEDBACK_COPY_CONTACT,
    (_event, kind) => {
      if (!isFeedbackContactKind(kind)) {
        return { ok: false, error: 'Unsupported contact kind' }
      }
      try {
        const text = getFeedbackContactValue(kind)
        clipboard.writeText(text)
        return { ok: true, text }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    { unauthorizedReturn: unauthorizedAction },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FEEDBACK_EXPORT_DIAGNOSTICS,
    async (event) => {
      const shellRuntime = ctx.resolveShellRuntime(event.sender)
      if (!shellRuntime) {
        return unauthorizedAction()
      }
      if (!ctx.exportDiagnosticsReport) {
        return { ok: false, error: 'Diagnostics export unavailable' }
      }
      const win = ctx.resolveSenderWindow(event.sender, shellRuntime)
      const res = await ctx.exportDiagnosticsReport(win)
      if (res.ok && res.path) {
        lastExportedDiagnosticsPath = res.path
      }
      return res
    },
    { unauthorizedReturn: unauthorizedAction },
  )

  handleTypedIpc(
    ctx,
    IPC_CHANNELS.FEEDBACK_REVEAL_DIAGNOSTICS_FILE,
    () => {
      if (!lastExportedDiagnosticsPath) {
        return { ok: false, error: 'No exported diagnostics file yet' }
      }
      try {
        if (!fs.existsSync(lastExportedDiagnosticsPath)) {
          lastExportedDiagnosticsPath = null
          return { ok: false, error: 'Exported diagnostics file no longer exists' }
        }
        shell.showItemInFolder(lastExportedDiagnosticsPath)
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },
    { unauthorizedReturn: unauthorizedAction },
  )
}
