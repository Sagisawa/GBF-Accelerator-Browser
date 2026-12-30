import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createBenchProbeSession,
  resolveBenchUserDataDir,
  sanitizeBenchStartUrl,
  summarizeBenchProcessMetrics,
  type BenchProbeReport,
} from '@main/benchProbe'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bench-probe-test-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('benchProbe security & isolation guards', () => {
  it('accepts strictly loopback HTTP(S) URLs and rejects all external or non-HTTP URLs', () => {
    expect(sanitizeBenchStartUrl('http://127.0.0.1:41234/#mypage')).toBe(
      'http://127.0.0.1:41234/#mypage',
    )
    expect(sanitizeBenchStartUrl('http://localhost:8080/bench')).toBe('http://localhost:8080/bench')
    expect(sanitizeBenchStartUrl('https://127.0.0.1:8443/page')).toBe('https://127.0.0.1:8443/page')

    expect(sanitizeBenchStartUrl('https://game.granbluefantasy.jp/#mypage')).toBeNull()
    expect(sanitizeBenchStartUrl('https://gbf.game.mbga.jp/')).toBeNull()
    expect(sanitizeBenchStartUrl('file:///etc/passwd')).toBeNull()
    expect(sanitizeBenchStartUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeBenchStartUrl('')).toBeNull()
    expect(sanitizeBenchStartUrl(undefined)).toBeNull()
  })

  it('always disables userData override and probe session in packaged builds', () => {
    const env = {
      GBF_BENCH_REPORT_PATH: '/tmp/report.json',
      GBF_BENCH_USER_DATA_DIR: '/tmp/userdata',
      GBF_BENCH_START_URL: 'http://127.0.0.1:9999/',
      GBF_BENCH_DISABLE_ATTACH: '1',
    }
    expect(resolveBenchUserDataDir(true, env)).toBeNull()
    expect(createBenchProbeSession({ isPackaged: true, env })).toBeNull()
  })

  it('fails closed when report path, isolated userData dir, or valid loopback start URL is missing', () => {
    const tmp = makeTempDir()
    const reportPath = path.join(tmp, 'report.json')
    const userDataDir = path.join(tmp, 'userdata')
    const startUrl = 'http://127.0.0.1:45678/#mypage'

    const incompleteEnvs: Array<Record<string, string | undefined>> = [
      {},
      { GBF_BENCH_REPORT_PATH: reportPath },
      { GBF_BENCH_REPORT_PATH: reportPath, GBF_BENCH_START_URL: startUrl },
      { GBF_BENCH_REPORT_PATH: reportPath, GBF_BENCH_USER_DATA_DIR: userDataDir },
      { GBF_BENCH_USER_DATA_DIR: userDataDir, GBF_BENCH_START_URL: startUrl },
      {
        GBF_BENCH_REPORT_PATH: reportPath,
        GBF_BENCH_USER_DATA_DIR: userDataDir,
        GBF_BENCH_START_URL: 'https://game.granbluefantasy.jp/#mypage',
      },
      {
        GBF_BENCH_REPORT_PATH: reportPath,
        GBF_BENCH_USER_DATA_DIR: userDataDir,
        GBF_BENCH_START_URL: 'not-a-url',
      },
    ]

    for (const env of incompleteEnvs) {
      expect(resolveBenchUserDataDir(false, env)).toBeNull()
      expect(createBenchProbeSession({ isPackaged: false, env })).toBeNull()
    }
  })

  it('resolves isolated userData path only when all three bench isolation vars are valid', () => {
    const tmp = makeTempDir()
    const resolved = resolveBenchUserDataDir(false, {
      GBF_BENCH_REPORT_PATH: path.join(tmp, 'report.json'),
      GBF_BENCH_USER_DATA_DIR: path.join(tmp, 'userdata'),
      GBF_BENCH_START_URL: 'http://127.0.0.1:45678/#mypage',
    })
    expect(resolved).toBe(path.resolve(tmp, 'userdata'))
  })
})

describe('summarizeBenchProcessMetrics', () => {
  it('aggregates working set, private bytes, idle wakeups, and per-type counts', () => {
    const summary = summarizeBenchProcessMetrics(
      [
        { type: 'Browser', memory: { workingSetSize: 102400, privateBytes: 51200 }, cpu: { idleWakeupsPerSecond: 12 } },
        { type: 'GPU', memory: { workingSetSize: 81920, privateBytes: 40960 }, cpu: { idleWakeupsPerSecond: 8 } },
        { type: 'Tab', memory: { workingSetSize: 61440, privateBytes: 30720 }, cpu: { idleWakeupsPerSecond: 5 } },
        { type: 'Tab', memory: { workingSetSize: 40960, privateBytes: 20480 }, cpu: { idleWakeupsPerSecond: 3 } },
      ],
      { rss: 150 * 1024 * 1024, heapUsed: 42 * 1024 * 1024 },
    )
    expect(summary).toEqual({
      processCount: 4,
      totalWorkingSetMb: 280,
      totalPrivateMb: 140,
      totalIdleWakeups: 28,
      byType: {
        Browser: { count: 1, workingSetMb: 100 },
        GPU: { count: 1, workingSetMb: 80 },
        Tab: { count: 2, workingSetMb: 100 },
      },
      mainRssMb: 150,
      mainHeapUsedMb: 42,
    })
  })
})

describe('createBenchProbeSession scenarios', () => {
  it('writes startup report and invokes shutdownAndExit(0) once startupSummary lands', async () => {
    const tmp = makeTempDir()
    const reportPath = path.join(tmp, 'startup-report.json')
    let clock = 100
    const session = createBenchProbeSession({
      isPackaged: false,
      env: {
        GBF_BENCH_REPORT_PATH: reportPath,
        GBF_BENCH_USER_DATA_DIR: path.join(tmp, 'userdata'),
        GBF_BENCH_SCENARIO: 'startup',
        GBF_BENCH_START_URL: 'http://127.0.0.1:45678/#mypage',
        GBF_BENCH_DISABLE_ATTACH: '1',
        GBF_BENCH_SETTLE_MS: '200',
      },
      nowMs: () => {
        clock += 50
        return clock
      },
    })
    expect(session).not.toBeNull()
    expect(session!.disableAttach).toBe(true)
    expect(session!.startUrl).toBe('http://127.0.0.1:45678/#mypage')

    session!.mark('appReady')
    session!.mark('bootstrapStart')
    session!.markEngineReady('spawned')
    session!.mark('sessionReady')
    session!.mark('bootstrapDone')

    const shutdownDone = new Promise<number>((resolve) => {
      session!.attachRunner({
        getPrimaryRuntime: () => null,
        getRuntimeCount: () => 1,
        createSecondaryProfile: () => ({ ok: false, profiles: [] }),
        openProfile: async () => ({ ok: false, profiles: [] }),
        hibernateProfile: async () => ({ ok: false, profiles: [] }),
        collectProcessMetrics: () =>
          summarizeBenchProcessMetrics(
            [{ type: 'Browser', memory: { workingSetSize: 102400 } }],
            { rss: 90 * 1024 * 1024, heapUsed: 30 * 1024 * 1024 },
          ),
        shutdownAndExit: async (code) => {
          resolve(code)
        },
      })
    })

    session!.onStartupSummary({
      engineMode: 'spawned',
      engineWaitMs: 180,
      windowShownMs: 220,
      shellLoadedMs: 310,
      windowsCreatedMs: 260,
      navigationCommittedMs: 410,
      gameLoadedMs: 520,
    })

    expect(await shutdownDone).toBe(0)
    const written = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as BenchProbeReport
    expect(written.scenario).toBe('startup')
    expect(written.engineMode).toBe('spawned')
    expect(written.milestonesMs).toEqual({
      appReadyMs: 150,
      bootstrapStartMs: 200,
      engineReadyMs: 250,
      sessionReadyMs: 300,
      bootstrapDoneMs: 350,
    })
    expect(written.startupSummary?.gameLoadedMs).toBe(520)
    expect(written.processMetrics?.totalWorkingSetMb).toBe(100)
  })

  it('executes multi-window + hibernate ladder and computes memory/process deltas', async () => {
    const tmp = makeTempDir()
    const reportPath = path.join(tmp, 'multi-report.json')
    const session = createBenchProbeSession({
      isPackaged: false,
      env: {
        GBF_BENCH_REPORT_PATH: reportPath,
        GBF_BENCH_USER_DATA_DIR: path.join(tmp, 'userdata'),
        GBF_BENCH_SCENARIO: 'multiwindow',
        GBF_BENCH_START_URL: 'http://127.0.0.1:45678/#mypage',
        GBF_BENCH_SETTLE_MS: '200',
      },
    })
    expect(session).not.toBeNull()

    let rightCollapsed = true
    let runtimeCount = 1
    const sampleSeq = [
      { count: 4, wsMb: 300 }, // singleWindow
      { count: 5, wsMb: 360 }, // withDetachedToolPanel (+60)
      { count: 6, wsMb: 440 }, // withCompanionWindow (+80)
      { count: 8, wsMb: 600 }, // withSecondProfile (+160)
      { count: 6, wsMb: 455 }, // afterHibernateSecondProfile (-145 MB, -2 procs)
    ]
    let sampleIdx = 0
    const openCompanionSpy = vi.fn()
    const openProfileSpy = vi.fn(async () => {
      runtimeCount = 2
      return { ok: true, profiles: [] }
    })
    const hibernateSpy = vi.fn(async () => {
      runtimeCount = 1
      return { ok: true, profiles: [] }
    })

    session!.onStartupSummary({
      engineMode: 'spawned',
      engineWaitMs: 100,
      windowShownMs: 200,
      shellLoadedMs: 280,
      windowsCreatedMs: 230,
      navigationCommittedMs: 360,
      gameLoadedMs: 420,
    })

    const exitCode = await new Promise<number>((resolve) => {
      session!.attachRunner({
        getPrimaryRuntime: () => ({
          windowManager: {
            toggleRightCollapse: () => {
              rightCollapsed = !rightCollapsed
            },
            getLayoutState: () => ({ rightCollapsed }),
          },
          companionWindows: {
            open: openCompanionSpy,
          },
        }),
        getRuntimeCount: () => runtimeCount,
        createSecondaryProfile: (name) => ({
          ok: true,
          profile: {
            id: 'profile_bench2',
            name,
            partition: 'persist:gbf-game-profile_bench2',
            color: '#38bdf8',
            isDefault: false,
            isPrimary: false,
            isRunning: false,
            isHibernated: false,
            createdAt: Date.now(),
          },
          profiles: [],
        }),
        openProfile: openProfileSpy,
        hibernateProfile: hibernateSpy,
        collectProcessMetrics: () => {
          const cur = sampleSeq[Math.min(sampleIdx, sampleSeq.length - 1)]
          sampleIdx += 1
          return {
            processCount: cur.count,
            totalWorkingSetMb: cur.wsMb,
            totalPrivateMb: cur.wsMb * 0.7,
            totalIdleWakeups: 15,
            byType: { Browser: { count: 1, workingSetMb: 100 } },
            mainRssMb: 120,
            mainHeapUsedMb: 40,
          }
        },
        shutdownAndExit: async (code) => {
          resolve(code)
        },
      })
    })

    expect(exitCode).toBe(0)
    expect(openCompanionSpy).toHaveBeenCalledWith({ url: 'http://127.0.0.1:45678/#mypage' })
    expect(openProfileSpy).toHaveBeenCalledWith('profile_bench2')
    expect(hibernateSpy).toHaveBeenCalledWith('profile_bench2')

    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as BenchProbeReport
    expect(report.multiWindowSteps?.map((s) => s.step)).toEqual([
      'singleWindow',
      'withDetachedToolPanel',
      'withCompanionWindow',
      'withSecondProfile',
      'afterHibernateSecondProfile',
    ])
    expect(report.multiWindowDeltas).toEqual({
      detachedToolPanelMb: 60,
      companionWindowMb: 80,
      secondProfileMb: 160,
      hibernateReclaimedMb: 145,
      hibernateReclaimedProcesses: 2,
    })
  })
})
