import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Source-level invariant guard.
 *
 * `ProfileRuntime` cannot be instantiated in a unit test without an Electron-backed harness
 * (it builds a WindowManager, ExtensionHostBridge, 12 preload-backed overlays and more in its
 * constructor). The regression this locks down is *deletion of one line*: `start()` must
 * re-check `disposed` after the awaited `extensionBridge.start()`, otherwise a hibernate /
 * account-switch during startup keeps creating windows and global registrations for a dead
 * runtime. That is a containment check, not a behavioural test — the runtime's own
 * `handleEngineRecovered` / `handleEngineLost` follow the same `if (this.disposed) return`
 * convention.
 */
describe('ProfileRuntime.start dispose guard (source invariant)', () => {
  const src = fs.readFileSync(
    path.resolve(process.cwd(), 'src/main/profileRuntime.ts'),
    'utf8',
  )

  it('re-checks `disposed` immediately after awaiting extensionBridge.start()', () => {
    const startBlock = src.slice(src.indexOf('async start(): Promise<void> {'))
    const bridgeStart = startBlock.indexOf('await this.extensionBridge.start()')
    expect(bridgeStart).toBeGreaterThanOrEqual(0)

    // Only the lines that follow the await matter: the guard must precede any window work.
    const afterAwait = startBlock.slice(bridgeStart + 'await this.extensionBridge.start()'.length)
    const guardIndex = afterAwait.indexOf('if (this.disposed) return')
    expect(guardIndex).toBeGreaterThanOrEqual(0)

    // The guard must come before the first registration / window mutation after the bridge.
    const nextSideEffect = afterAwait.search(/this\.windowManager\.setOn|this\.createWindows|new BrowserWindow/)
    expect(nextSideEffect).toBeGreaterThan(guardIndex)
  })

  it('configures the game session before starting extension hosts and awaits the pre-navigation gate before initial navigation', () => {
    const startBlock = src.slice(src.indexOf('async start(): Promise<void> {'))
    const sessionIndex = startBlock.indexOf('await this.configureSession()')
    const extInitIndex = startBlock.indexOf('runExtensionHostInitialization(')
    const gateIndex = startBlock.indexOf('await waitForExtensionStartupBeforeNavigation(')
    const navIndex = startBlock.indexOf('this.commitStartupNavigation()')

    expect(sessionIndex).toBeGreaterThan(0)
    expect(extInitIndex).toBeGreaterThan(sessionIndex)
    expect(gateIndex).toBeGreaterThan(extInitIndex)
    expect(navIndex).toBeGreaterThan(gateIndex)
  })
})

describe('main/index.ts shutdown race guards (source invariant)', () => {
  const indexSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/main/index.ts'), 'utf8')

  it('re-checks isQuitting and non-null managers after awaiting pendingDispose in launchProfileRuntime', () => {
    const helperIdx = indexSrc.indexOf('function getReadyLaunchManagers()')
    expect(helperIdx).toBeGreaterThanOrEqual(0)
    const startIdx = indexSrc.indexOf('async function launchProfileRuntime(')
    expect(startIdx).toBeGreaterThan(helperIdx)

    const helperBlock = indexSrc.slice(helperIdx, startIdx)
    expect(helperBlock).toContain('isQuitting')
    expect(helperBlock).toContain('!appSettingsManager')
    expect(helperBlock).toContain('!engineManager')
    expect(helperBlock).toContain('!profileManager')
    expect(helperBlock).toContain('!bookmarkManager')
    expect(helperBlock).toContain('!gestureManager')

    const fnBlock = indexSrc.slice(startIdx, indexSrc.indexOf('function handleBossKeyTriggered'))
    const awaitDisposeIdx = fnBlock.indexOf('await pendingDispose')
    expect(awaitDisposeIdx).toBeGreaterThan(0)
    const afterAwait = fnBlock.slice(awaitDisposeIdx + 'await pendingDispose'.length)
    const constructIdx = afterAwait.indexOf('new ProfileRuntime(')
    expect(constructIdx).toBeGreaterThan(0)
    const guardSlice = afterAwait.slice(0, constructIdx)
    expect(guardSlice).toContain('getReadyLaunchManagers()')
  })

  it('guards bootstrap() after awaiting launchProfileRuntime before scheduling updater check', () => {
    const launchIdx = indexSrc.indexOf('await launchProfileRuntime(startupProfile.id)')
    expect(launchIdx).toBeGreaterThan(0)
    const afterLaunch = indexSrc.slice(launchIdx, indexSrc.indexOf('scheduleStartupCheck()'))
    expect(afterLaunch).toContain('if (isQuitting) return')
  })
})
