import 'virtual:platform-fonts'
import type { DiagnosticsApi, DiagnosticsEntry, DiagnosticsSnapshot } from '@shared/diagnostics'
import { createCompositorStallProbe } from './lib/compositorStallProbe'
import { applyPlatformClass } from './lib/platformClass'

applyPlatformClass()

declare global {
  interface Window {
    diagnostics?: DiagnosticsApi
  }
}

const logEl = document.getElementById('log') as HTMLPreElement | null
const envEl = document.getElementById('env') as HTMLDivElement | null
const statusEl = document.getElementById('status') as HTMLDivElement | null
const copyBtn = document.getElementById('copy') as HTMLButtonElement | null
const saveBtn = document.getElementById('save') as HTMLButtonElement | null
const reportBugBtn = document.getElementById('report-bug') as HTMLButtonElement | null
const devtoolsBtn = document.getElementById('devtools') as HTMLButtonElement | null

const MAX_VISIBLE_ROWS = 900
const pendingEntries: DiagnosticsEntry[] = []
let flushScheduled = false

function setStatus(text: string): void {
  if (!statusEl) return
  statusEl.textContent = text
  window.setTimeout(() => {
    if (statusEl.textContent === text) statusEl.textContent = ''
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
    setStatus('诊断 preload 未注入，请确认使用的是 debug 包。')
    return
  }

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
    setStatus(ok ? '完整报告已复制。' : '复制失败。')
  })
  saveBtn?.addEventListener('click', async () => {
    // Pause the rAF stall probe while the native modal Save dialog blocks this window's loop.
    stallProbe?.stop()
    try {
      const result = await api.saveReport()
      setStatus(
        result.ok
          ? `已保存：${result.path}`
          : result.canceled
            ? '已取消保存。'
            : `保存失败：${result.error ?? 'unknown'}`,
      )
    } finally {
      stallProbe?.start()
    }
  })
  reportBugBtn?.addEventListener('click', async () => {
    if (typeof api.openBugReport !== 'function') {
      setStatus('当前诊断桥接版本不支持一键跳转 Bug 反馈页。')
      return
    }
    const res = await api.openBugReport()
    setStatus(res.ok ? '已打开预填环境的 GitHub Bug 反馈页。' : `打开失败：${res.error ?? 'unknown'}`)
  })
  devtoolsBtn?.addEventListener('click', async () => {
    const opened = await api.openGameDevTools()
    setStatus(opened ? '已打开游戏 DevTools。' : '当前没有可用的游戏 WebContents。')
  })
}

void init()
