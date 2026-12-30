import fs from 'node:fs'
import path from 'node:path'
import type { EngineInfo, ProfileActionResult, ProfileInfo } from '@shared/types'

export type BenchScenario = 'startup' | 'multiwindow'

export interface StartupTimingSummary {
  engineMode: EngineInfo['mode']
  engineWaitMs: number
  windowShownMs: number | null
  shellLoadedMs: number | null
  windowsCreatedMs: number
  navigationCommittedMs: number
  gameLoadedMs: number
}

export interface BenchProcessMetricSample {
  type: string
  memory?: {
    workingSetSize?: number
    privateBytes?: number
  }
  cpu?: {
    idleWakeupsPerSecond?: number
  }
}

export interface BenchProcessSummary {
  processCount: number
  totalWorkingSetMb: number
  totalPrivateMb: number
  totalIdleWakeups: number
  byType: Record<string, { count: number; workingSetMb: number }>
  mainRssMb: number
  mainHeapUsedMb: number
}

export interface BenchMultiWindowStep {
  step: string
  metrics: BenchProcessSummary
  runtimeCount: number
}

export interface BenchProbeReport {
  scenario: BenchScenario
  platform: NodeJS.Platform
  arch: string
  electronVersion: string
  chromiumVersion: string
  milestonesMs: {
    appReadyMs: number | null
    bootstrapStartMs: number | null
    engineReadyMs: number | null
    sessionReadyMs: number | null
    bootstrapDoneMs: number | null
  }
  engineMode: EngineInfo['mode'] | null
  startupSummary: StartupTimingSummary | null
  processMetrics: BenchProcessSummary | null
  multiWindowSteps?: BenchMultiWindowStep[]
  multiWindowDeltas?: {
    detachedToolPanelMb: number | null
    companionWindowMb: number | null
    secondProfileMb: number | null
    hibernateReclaimedMb: number | null
    hibernateReclaimedProcesses: number | null
  }
  error?: string
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

function round1(value: number): number {
  return Number(value.toFixed(1))
}

/**
 * Validates that a benchmark navigation URL targets strictly loopback HTTP(S) so
 * unpackaged local benchmark runs never send traffic to external game servers.
 */
export function sanitizeBenchStartUrl(raw: string | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
      return null
    }
    return parsed.toString()
  } catch {
    return null
  }
}

interface BenchActivationConfig {
  reportPath: string
  userDataDir: string
  startUrl: string
}

/**
 * Shared fail-closed activation contract for both userData redirection and the
 * main-process probe session. Packaged builds ignore benchmark env vars, and
 * unpackaged runs must provide all three required values (including a strictly
 * loopback HTTP(S) start URL) or neither override activates.
 */
function resolveBenchActivationConfig(
  isPackaged: boolean,
  env: Record<string, string | undefined> = process.env,
): BenchActivationConfig | null {
  if (isPackaged) return null
  const rawReportPath = env.GBF_BENCH_REPORT_PATH?.trim()
  const rawUserDataDir = env.GBF_BENCH_USER_DATA_DIR?.trim()
  const startUrl = sanitizeBenchStartUrl(env.GBF_BENCH_START_URL)
  if (!rawReportPath || !rawUserDataDir || !startUrl) return null
  return {
    reportPath: path.resolve(rawReportPath),
    userDataDir: path.resolve(rawUserDataDir),
    startUrl,
  }
}

/**
 * Resolves an isolated temporary userData path for unpackaged benchmark runs.
 * Packaged builds always ignore benchmark environment variables.
 */
export function resolveBenchUserDataDir(
  isPackaged: boolean,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return resolveBenchActivationConfig(isPackaged, env)?.userDataDir ?? null
}

export function summarizeBenchProcessMetrics(
  appMetrics: readonly BenchProcessMetricSample[],
  memUsage: { rss: number; heapUsed: number } = process.memoryUsage(),
): BenchProcessSummary {
  let totalWorkingSetKb = 0
  let totalPrivateKb = 0
  let totalIdleWakeups = 0
  const byTypeKb = new Map<string, { count: number; workingSetKb: number }>()

  for (const item of appMetrics) {
    const type = typeof item.type === 'string' && item.type ? item.type : 'unknown'
    const wsKb = item.memory?.workingSetSize ?? 0
    const privKb = item.memory?.privateBytes ?? 0
    const wakeups = item.cpu?.idleWakeupsPerSecond ?? 0
    totalWorkingSetKb += wsKb
    totalPrivateKb += privKb
    totalIdleWakeups += wakeups
    const entry = byTypeKb.get(type) ?? { count: 0, workingSetKb: 0 }
    entry.count += 1
    entry.workingSetKb += wsKb
    byTypeKb.set(type, entry)
  }

  const byType: Record<string, { count: number; workingSetMb: number }> = {}
  for (const [type, stats] of byTypeKb.entries()) {
    byType[type] = {
      count: stats.count,
      workingSetMb: round1(stats.workingSetKb / 1024),
    }
  }

  return {
    processCount: appMetrics.length,
    totalWorkingSetMb: round1(totalWorkingSetKb / 1024),
    totalPrivateMb: round1(totalPrivateKb / 1024),
    totalIdleWakeups: Math.round(totalIdleWakeups),
    byType,
    mainRssMb: round1(memUsage.rss / (1024 * 1024)),
    mainHeapUsedMb: round1(memUsage.heapUsed / (1024 * 1024)),
  }
}

export interface BenchRuntimeAdapter {
  getPrimaryRuntime: () => {
    windowManager: {
      toggleRightCollapse: () => unknown
      getLayoutState: () => { rightCollapsed: boolean }
    }
    companionWindows: {
      open: (opts: { url: string }) => unknown
    }
  } | null
  getRuntimeCount: () => number
  createSecondaryProfile: (name: string) => ProfileActionResult
  openProfile: (profileId: string) => Promise<ProfileActionResult>
  hibernateProfile: (profileId: string) => Promise<ProfileActionResult>
  collectProcessMetrics: () => BenchProcessSummary
  shutdownAndExit: (code: number) => Promise<void>
}

export interface BenchProbeSession {
  readonly scenario: BenchScenario
  readonly reportPath: string
  readonly startUrl: string
  readonly disableAttach: boolean
  readonly settleMs: number
  mark(phase: 'appReady' | 'bootstrapStart' | 'sessionReady' | 'bootstrapDone'): void
  markEngineReady(mode: EngineInfo['mode']): void
  onStartupSummary(summary: StartupTimingSummary): void
  attachRunner(adapter: BenchRuntimeAdapter): void
}

function parseSettleMs(raw: string | undefined): number {
  if (!raw) return 1500
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed)) return 1500
  return Math.max(200, Math.min(10_000, parsed))
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Creates an opt-in main-process benchmark probe when running unpackaged with
 * `GBF_BENCH_REPORT_PATH`, `GBF_BENCH_USER_DATA_DIR`, and a loopback
 * `GBF_BENCH_START_URL` all set. Returns `null` (fail closed) in packaged
 * builds, normal development runs, or incomplete/invalid benchmark configs.
 */
export function createBenchProbeSession(options: {
  isPackaged: boolean
  env?: Record<string, string | undefined>
  nowMs?: () => number
}): BenchProbeSession | null {
  const env = options.env ?? process.env
  const activation = resolveBenchActivationConfig(options.isPackaged, env)
  if (!activation) return null

  const { reportPath, startUrl } = activation
  const rawScenario = (env.GBF_BENCH_SCENARIO ?? 'startup').trim().toLowerCase()
  const scenario: BenchScenario = rawScenario === 'multiwindow' ? 'multiwindow' : 'startup'
  const disableAttach = env.GBF_BENCH_DISABLE_ATTACH === '1'
  const settleMs = parseSettleMs(env.GBF_BENCH_SETTLE_MS)
  const nowMs = options.nowMs ?? (() => Math.round(process.uptime() * 1000))

  const milestonesMs: BenchProbeReport['milestonesMs'] = {
    appReadyMs: null,
    bootstrapStartMs: null,
    engineReadyMs: null,
    sessionReadyMs: null,
    bootstrapDoneMs: null,
  }
  let engineMode: EngineInfo['mode'] | null = null
  let startupSummary: StartupTimingSummary | null = null
  let adapter: BenchRuntimeAdapter | null = null
  let resolvePrimaryLoaded: (() => void) | null = null
  const primaryLoadedPromise = new Promise<void>((resolve) => {
    resolvePrimaryLoaded = resolve
  })
  let finished = false

  const writeReport = (report: BenchProbeReport): void => {
    fs.mkdirSync(path.dirname(reportPath), { recursive: true })
    fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }

  const buildBaseReport = (): BenchProbeReport => ({
    scenario,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron ?? 'unknown',
    chromiumVersion: process.versions.chrome ?? 'unknown',
    milestonesMs: { ...milestonesMs },
    engineMode: engineMode ?? startupSummary?.engineMode ?? null,
    startupSummary,
    processMetrics: adapter ? adapter.collectProcessMetrics() : null,
  })

  const runScenario = async (): Promise<void> => {
    if (finished || !adapter) return
    const currentAdapter = adapter
    const waitGuard = setTimeout(() => {
      resolvePrimaryLoaded?.()
    }, 20_000)
    waitGuard.unref?.()
    await primaryLoadedPromise
    clearTimeout(waitGuard)

    if (finished) return
    finished = true

    try {
      if (scenario === 'startup') {
        await delay(Math.min(settleMs, 400))
        writeReport(buildBaseReport())
        await currentAdapter.shutdownAndExit(0)
        return
      }

      const steps: BenchMultiWindowStep[] = []
      const sampleStep = async (step: string): Promise<BenchMultiWindowStep> => {
        await delay(settleMs)
        const recorded: BenchMultiWindowStep = {
          step,
          metrics: currentAdapter.collectProcessMetrics(),
          runtimeCount: currentAdapter.getRuntimeCount(),
        }
        steps.push(recorded)
        return recorded
      }

      const stepSingle = await sampleStep('singleWindow')

      const primary = currentAdapter.getPrimaryRuntime()
      let stepToolPanel: BenchMultiWindowStep | null = null
      let stepCompanion: BenchMultiWindowStep | null = null
      if (primary) {
        if (primary.windowManager.getLayoutState().rightCollapsed) {
          primary.windowManager.toggleRightCollapse()
        }
        stepToolPanel = await sampleStep('withDetachedToolPanel')

        primary.companionWindows.open({ url: startUrl })
        stepCompanion = await sampleStep('withCompanionWindow')
      }

      let stepSecondProfile: BenchMultiWindowStep | null = null
      let stepAfterHibernate: BenchMultiWindowStep | null = null
      const created = currentAdapter.createSecondaryProfile('Bench Secondary')
      const secondaryProfile: ProfileInfo | undefined = created.ok ? created.profile : undefined
      if (secondaryProfile) {
        const opened = await currentAdapter.openProfile(secondaryProfile.id)
        if (opened.ok) {
          stepSecondProfile = await sampleStep('withSecondProfile')
          const hibernated = await currentAdapter.hibernateProfile(secondaryProfile.id)
          if (hibernated.ok) {
            stepAfterHibernate = await sampleStep('afterHibernateSecondProfile')
          }
        }
      }

      const deltaMb = (
        after: BenchMultiWindowStep | null,
        before: BenchMultiWindowStep | null,
      ): number | null => {
        if (!after || !before) return null
        return round1(after.metrics.totalWorkingSetMb - before.metrics.totalWorkingSetMb)
      }

      const report: BenchProbeReport = {
        ...buildBaseReport(),
        multiWindowSteps: steps,
        multiWindowDeltas: {
          detachedToolPanelMb: deltaMb(stepToolPanel, stepSingle),
          companionWindowMb: deltaMb(stepCompanion, stepToolPanel ?? stepSingle),
          secondProfileMb: deltaMb(stepSecondProfile, stepCompanion ?? stepToolPanel ?? stepSingle),
          hibernateReclaimedMb:
            stepSecondProfile && stepAfterHibernate
              ? round1(
                  stepSecondProfile.metrics.totalWorkingSetMb -
                    stepAfterHibernate.metrics.totalWorkingSetMb,
                )
              : null,
          hibernateReclaimedProcesses:
            stepSecondProfile && stepAfterHibernate
              ? stepSecondProfile.metrics.processCount - stepAfterHibernate.metrics.processCount
              : null,
        },
      }
      writeReport(report)
      await currentAdapter.shutdownAndExit(0)
    } catch (err) {
      writeReport({
        ...buildBaseReport(),
        error: err instanceof Error ? err.message : String(err),
      })
      await currentAdapter.shutdownAndExit(1)
    }
  }

  return {
    scenario,
    reportPath,
    startUrl,
    disableAttach,
    settleMs,
    mark(phase) {
      const key = `${phase}Ms` as keyof BenchProbeReport['milestonesMs']
      if (milestonesMs[key] === null) {
        milestonesMs[key] = nowMs()
      }
    },
    markEngineReady(mode) {
      engineMode = mode
      if (milestonesMs.engineReadyMs === null) {
        milestonesMs.engineReadyMs = nowMs()
      }
    },
    onStartupSummary(summary) {
      if (!startupSummary) {
        startupSummary = summary
        resolvePrimaryLoaded?.()
      }
    },
    attachRunner(nextAdapter) {
      if (adapter) return
      adapter = nextAdapter
      void runScenario()
    },
  }
}
