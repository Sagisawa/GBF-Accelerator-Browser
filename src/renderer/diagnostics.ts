import 'virtual:platform-fonts'
import {
  getHtmlLangForLanguage,
  normalizeAppLanguage,
  translate,
  type TranslationSchema,
} from '@shared/i18n'
import type { DiagnosticsApi, DiagnosticsEntry, DiagnosticsSnapshot } from '@shared/diagnostics'
import type { AppLanguage } from '@shared/types'
import { createCompositorStallProbe } from './lib/compositorStallProbe'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    diagnostics?: DiagnosticsApi
  }
}

const headingEl = document.getElementById('heading') as HTMLHeadingElement | null
const logEl = document.getElementById('log') as HTMLPreElement | null
const envEl = document.getElementById('env') as HTMLDivElement | null
const hintEl = document.getElementById('hint') as HTMLDivElement | null
const statusEl = document.getElementById('status') as HTMLDivElement | null
const copyBtn = document.getElementById('copy') as HTMLButtonElement | null
const saveBtn = document.getElementById('save') as HTMLButtonElement | null
const reportBugBtn = document.getElementById('report-bug') as HTMLButtonElement | null
const devtoolsBtn = document.getElementById('devtools') as HTMLButtonElement | null

type DiagnosticsStatusKey =
  `diagnostics.${Extract<keyof TranslationSchema['diagnostics'], `status${string}`>}`

const MAX_VISIBLE_ROWS = 900
const pendingEntries: DiagnosticsEntry[] = []
let flushScheduled = false
let envLoaded = false
let hasAppliedLanguage = false
let currentLanguage: AppLanguage = resolveInitialLanguage()
let activeStatus: { key: DiagnosticsStatusKey; params?: Record<string, string | number> } | null =
  null
let statusTimer: number | null = null

function resolveInitialLanguage(): AppLanguage {
  try {
    const params = new URLSearchParams(window.location.search)
    return normalizeAppLanguage(params.get('lang'))
  } catch {
    return 'zh'
  }
}

function applyLanguage(language: AppLanguage): void {
  const next = normalizeAppLanguage(language)
  if (hasAppliedLanguage && next === currentLanguage) return
  hasAppliedLanguage = true
  currentLanguage = next
  document.documentElement.lang = getHtmlLangForLanguage(currentLanguage)
  document.title = translate(currentLanguage, 'diagnostics.windowTitle')
  if (headingEl) headingEl.textContent = translate(currentLanguage, 'diagnostics.heading')
  if (envEl && !envLoaded) envEl.textContent = translate(currentLanguage, 'diagnostics.loadingEnv')
  if (copyBtn) copyBtn.textContent = translate(currentLanguage, 'diagnostics.copyBtn')
  if (saveBtn) saveBtn.textContent = translate(currentLanguage, 'diagnostics.saveBtn')
  if (reportBugBtn) reportBugBtn.textContent = translate(currentLanguage, 'diagnostics.reportBugBtn')
  if (devtoolsBtn) devtoolsBtn.textContent = translate(currentLanguage, 'diagnostics.devtoolsBtn')
  if (hintEl) hintEl.textContent = translate(currentLanguage, 'diagnostics.redactionHint')
  if (statusEl && activeStatus) {
    statusEl.textContent = translate(currentLanguage, activeStatus.key, activeStatus.params)
  }
}

applyLanguage(currentLanguage)

function setStatus(
  key: DiagnosticsStatusKey,
  params?: Record<string, string | number>,
  options?: { persist?: boolean },
): void {
  if (!statusEl) return
  activeStatus = { key, params }
  statusEl.textContent = translate(currentLanguage, key, params)
  if (statusTimer !== null) {
    window.clearTimeout(statusTimer)
    statusTimer = null
  }
  if (options?.persist) return
  statusTimer = window.setTimeout(() => {
    statusTimer = null
    activeStatus = null
    if (statusEl) statusEl.textContent = ''
  }, 3200)
}

function formatData(data: Record<string, unknown> | undefined): string {
  if (!data || Object.keys(data).length === 0) return ''
  try {
    return ` ${JSON.stringify(data)}`
  } catch {
    return ' <unserializable>'
  }
}

function formatEntry(entry: DiagnosticsEntry): string {
  const message = entry.message ? ` ${entry.message}` : ''
  return `[${entry.t}] [${entry.category}] ${entry.event}${message}${formatData(entry.data)}`
}

function appendEntry(entry: DiagnosticsEntry): void {
  pendingEntries.push(entry)
  if (flushScheduled) return
  flushScheduled = true
  window.requestAnimationFrame(() => {
    flushScheduled = false
    while (pendingEntries.length > 0 && logEl) {
      const next = pendingEntries.shift()!
      const row = document.createElement('span')
      row.className = next.category
      row.textContent = `${formatEntry(next)}\n`
      logEl.appendChild(row)
      while (logEl.childElementCount > MAX_VISIBLE_ROWS && logEl.firstElementChild) {
        logEl.removeChild(logEl.firstElementChild)
      }
    }
    if (logEl) {
      logEl.scrollTop = logEl.scrollHeight
    }
  })
}

function renderEnvironment(snapshot: DiagnosticsSnapshot): void {
  if (!envEl) return
  envLoaded = true
  const env = snapshot.environment
  const metrics = snapshot.processMetrics
  const totalCpu = Math.round(metrics.reduce((sum, m) => sum + m.cpuPercent, 0) * 10) / 10
  const totalMemMb = metrics.reduce((sum, m) => sum + m.memoryMB, 0)
  const totalWakeups = metrics.reduce((sum, m) => sum + m.idleWakeupsPerSecond, 0)
  const parts = [
    `app=${env.appVersion}`,
    `electron=${env.electronVersion}`,
    `${env.platform}/${env.arch}`,
    `packaged=${env.isPackaged}`,
    `entry=${env.gameEntry ?? '-'}`,
    `profile=${env.profileId ?? '-'}`,
    `engine=${env.engineMode ?? '-'}`,
    ...(env.engineError ? [`engineError=${env.engineError.slice(0, 120)}`] : []),
    `proxy=${env.managedProxyMode ?? '-'}`,
    `upstream=${env.upstreamProxy ?? '-'}`,
    `ca=${env.caFingerprint256?.slice(0, 12) ?? '-'}`,
    ...(env.gpuFeatureStatus?.gpu_compositing
      ? [`gpu=${env.gpuFeatureStatus.gpu_compositing}`]
      : []),
    ...(env.runtimeFeatures
      ? [
          `companions=${env.runtimeFeatures.companionWindowCount}`,
          ...(env.runtimeFeatures.tarouLoaded ? ['tarou=on'] : []),
        ]
      : []),
    // Resource totals sampled at snapshot time; the full per-process list is in the export.
    ...(metrics.length
      ? [`cpu=${totalCpu}%`, `mem=${totalMemMb}MB`, `wake=${totalWakeups}/s`, `procs=${metrics.length}`]
      : []),
    ...(snapshot.freezeEvents && snapshot.freezeEvents.length > 0
      ? [`freezes=${snapshot.freezeEvents.length}`]
      : []),
    ...(snapshot.recentCrashEvents && snapshot.recentCrashEvents.length > 0
      ? [`crashes=${snapshot.recentCrashEvents.length}`]
      : []),
    ...(env.crashDumpsPath
      ? [
          ...(typeof env.crashDumpCount === 'number' ? [`dumps=${env.crashDumpCount}`] : []),
          `dumpsDir=${env.crashDumpsPath}`,
        ]
      : env.crashReporterError
        ? ['dumps=error']
        : env.crashReporterEnabled === false
          ? ['dumps=off']
          : []),
    `logs=${snapshot.entries.length}`,
  ]
  envEl.textContent = parts.join(' · ')
}

async function init(): Promise<void> {
  const api = window.diagnostics
  if (!api) {
    setStatus('diagnostics.statusPreloadMissing', undefined, { persist: true })
    return
  }

  let liveLanguageReceived = false
  api.onLanguageChanged?.((language) => {
    liveLanguageReceived = true
    applyLanguage(language)
  })

  let snapshotLoaded = false
  let maxRenderedSeq = -1
  const seenFallbackKeys = new Set<string>()
  const markAndCheckDuplicate = (entry: DiagnosticsEntry): boolean => {
    if (typeof entry.seq === 'number') {
      if (entry.seq <= maxRenderedSeq) return true
      maxRenderedSeq = entry.seq
      return false
    }
    const key = `${entry.t}|${entry.category}|${entry.event}|${entry.message ?? ''}`
    if (seenFallbackKeys.has(key)) return true
    seenFallbackKeys.add(key)
    return false
  }
  const bufferedEntries: DiagnosticsEntry[] = []
  api.onEntry((entry) => {
    if (!snapshotLoaded) {
      bufferedEntries.push(entry)
      return
    }
    if (markAndCheckDuplicate(entry)) return
    appendEntry(entry)
  })
  const snapshot = await api.getSnapshot()
  snapshotLoaded = true
  if (snapshot) {
    if (!liveLanguageReceived && snapshot.environment.language) {
      applyLanguage(normalizeAppLanguage(snapshot.environment.language))
    }
    renderEnvironment(snapshot)
    for (const entry of snapshot.entries) {
      if (!markAndCheckDuplicate(entry)) {
        appendEntry(entry)
      }
    }
  }
  for (const entry of bufferedEntries) {
    if (!markAndCheckDuplicate(entry)) {
      appendEntry(entry)
    }
  }
  bufferedEntries.length = 0

  const stallProbe =
    typeof api.reportCompositorStall === 'function'
      ? createCompositorStallProbe({
          onStall: (stallMs, probeIntervalMs) => {
            api.reportCompositorStall?.({ stallMs, probeIntervalMs })
          },
        })
      : null
  if (stallProbe) {
    stallProbe.start()
    window.addEventListener('beforeunload', () => stallProbe.stop(), { once: true })
  }

  copyBtn?.addEventListener('click', async () => {
    const ok = await api.copyReport()
    setStatus(ok ? 'diagnostics.statusCopied' : 'diagnostics.statusCopyFailed')
  })
  saveBtn?.addEventListener('click', async () => {
    // Pause the rAF stall probe while the native modal Save dialog blocks this window's loop.
    stallProbe?.stop()
    try {
      const result = await api.saveReport()
      if (result.ok) {
        setStatus('diagnostics.statusSaved', { path: result.path ?? '' })
      } else if (result.canceled) {
        setStatus('diagnostics.statusSaveCanceled')
      } else {
        setStatus('diagnostics.statusSaveFailed', { error: result.error ?? 'unknown' })
      }
    } finally {
      stallProbe?.start()
    }
  })
  reportBugBtn?.addEventListener('click', async () => {
    if (typeof api.openBugReport !== 'function') {
      setStatus('diagnostics.statusBugReportUnsupported')
      return
    }
    const res = await api.openBugReport()
    if (res.ok) {
      setStatus('diagnostics.statusBugReportOpened')
    } else {
      setStatus('diagnostics.statusBugReportFailed', { error: res.error ?? 'unknown' })
    }
  })
  devtoolsBtn?.addEventListener('click', async () => {
    const opened = await api.openGameDevTools()
    setStatus(opened ? 'diagnostics.statusDevToolsOpened' : 'diagnostics.statusDevToolsUnavailable')
  })
}

void init()
