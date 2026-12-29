import path from 'node:path'
import { performance } from 'node:perf_hooks'
import type { WebContents } from 'electron'
import { redactDiagnosticsText, redactUrlForDiagnostics } from '@shared/diagnostics'
import type { DiagnosticsSink } from './diagnostics'

export interface AttachGameWebContentsDiagnosticsOptions {
  /**
   * Optional view label included in `data.source` (e.g. `'main'`, `'main:popup'`,
   * `'companion:1'`, `'companion:1:popup'`).
   */
  source?: string
  /** Optional monotonic clock (ms) for deterministic unresponsive-duration tests; defaults to `performance.now`. */
  now?: () => number
}

/**
 * Attaches passive lifecycle, navigation, error, and freeze (`unresponsive`/`responsive`)
 * diagnostics listeners to a game `WebContents`.
 *
 * Kept in its own module with zero runtime `electron` imports so controllers tested under
 * minimal `electron` mocks can share it without pulling in `BrowserWindow`/`ipcMain`.
 * Every listener short-circuits immediately when `sink.isEnabled()` is false.
 */
export function attachGameWebContentsDiagnostics(
  wc: WebContents,
  sink: DiagnosticsSink | undefined,
  options?: AttachGameWebContentsDiagnosticsOptions,
): void {
  if (!sink || !wc || typeof wc.on !== 'function') return

  const sourceField = options?.source ? { source: options.source } : {}
  const now = options?.now ?? (() => performance.now())
  let unresponsiveSince: number | null = null

  const safeCurrentUrl = (): string => {
    try {
      if (typeof wc.isDestroyed === 'function' && wc.isDestroyed()) return ''
      return typeof wc.getURL === 'function' ? wc.getURL() : ''
    } catch {
      return ''
    }
  }

  wc.on('did-start-navigation', (details) => {
    if (!sink.isEnabled() || !details?.isMainFrame) return
    sink({
      category: 'nav',
      event: 'did-start-navigation',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(details.url),
        isSameDocument: details.isSameDocument,
      },
    })
  })

  wc.on('did-redirect-navigation', (details) => {
    if (!sink.isEnabled() || !details?.isMainFrame) return
    sink({
      category: 'nav',
      event: 'did-redirect-navigation',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(details.url),
      },
    })
  })

  wc.on('did-navigate', (_event, url, httpResponseCode) => {
    if (!sink.isEnabled()) return
    sink({
      category: 'nav',
      event: 'did-navigate',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(url),
        status: httpResponseCode,
      },
    })
  })

  wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
    if (!sink.isEnabled() || isMainFrame === false) return
    sink({
      category: 'nav',
      event: 'did-navigate-in-page',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(url),
      },
    })
  })

  wc.on('did-finish-load', () => {
    if (!sink.isEnabled()) return
    sink({
      category: 'nav',
      event: 'did-finish-load',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(safeCurrentUrl()),
      },
    })
  })

  wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!sink.isEnabled() || !isMainFrame) return
    sink({
      category: 'error',
      event: 'did-fail-load',
      data: {
        ...sourceField,
        errorCode,
        errorDescription,
        url: redactUrlForDiagnostics(validatedURL),
      },
    })
  })

  wc.on('console-message', (details) => {
    if (!sink.isEnabled() || !details) return
    sink({
      category: 'console',
      event: 'console-message',
      data: {
        ...sourceField,
        level: details.level,
        message: redactDiagnosticsText(details.message),
        sourceId: redactUrlForDiagnostics(details.sourceId),
      },
    })
  })

  wc.on('did-frame-navigate', (_event, url, httpResponseCode, _httpStatusText, isMainFrame) => {
    if (!sink.isEnabled() || isMainFrame) return
    sink({
      category: 'nav',
      event: 'did-frame-navigate',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(url),
        status: httpResponseCode,
      },
    })
  })

  wc.on('render-process-gone', (_event, details) => {
    unresponsiveSince = null
    const payload = {
      category: 'error' as const,
      event: 'render-process-gone',
      data: {
        ...sourceField,
        reason: details.reason,
        exitCode: details.exitCode,
      },
    }
    if (sink.isEnabled()) {
      sink(payload)
    } else {
      sink.recordPassiveCrash?.(payload)
    }
  })

  wc.on('preload-error', (_event, preloadPath, error) => {
    if (!sink.isEnabled()) return
    sink({
      category: 'error',
      event: 'preload-error',
      data: {
        ...sourceField,
        preload: path.basename(preloadPath),
        message: error instanceof Error ? error.message : String(error),
      },
    })
  })

  wc.on('unresponsive', () => {
    if (!sink.isEnabled()) {
      sink.recordPassiveCrash?.({
        category: 'error',
        event: 'webcontents-unresponsive',
        ...(sourceField.source ? { data: { ...sourceField } } : {}),
      })
      return
    }
    if (unresponsiveSince === null) {
      unresponsiveSince = now()
    }
    sink({
      category: 'error',
      event: 'webcontents-unresponsive',
      data: {
        ...sourceField,
        url: redactUrlForDiagnostics(safeCurrentUrl()),
      },
    })
  })

  wc.on('responsive', () => {
    const startedAt = unresponsiveSince
    unresponsiveSince = null
    if (!sink.isEnabled()) return
    const durationMs = startedAt !== null ? Math.max(0, Math.round(now() - startedAt)) : null
    sink({
      category: 'app',
      event: 'webcontents-responsive',
      data: {
        ...sourceField,
        ...(durationMs !== null ? { durationMs } : {}),
        url: redactUrlForDiagnostics(safeCurrentUrl()),
      },
    })
  })
}
