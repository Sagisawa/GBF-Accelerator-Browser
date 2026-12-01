import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
  },
  BrowserWindow: class {},
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 1 })),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
}))

import {
  compareSemver,
  detectCanAutoInstall,
  normalizeReleaseNotes,
  UpdaterManager,
  type AutoUpdaterLike,
} from '../../src/main/updaterManager'

class MockAutoUpdater extends EventEmitter implements AutoUpdaterLike {
  autoDownload = true
  autoInstallOnAppQuit = true
  autoRunAppAfterInstall = true
  forceDevUpdateConfig = false
  feedOptions: unknown = null
  checkCalls = 0
  downloadCalls = 0
  quitAndInstallCalls: Array<[boolean | undefined, boolean | undefined]> = []

  setFeedURL(options: string | { provider: 'generic'; url: string }): void {
    this.feedOptions = options
  }

  async checkForUpdates(): Promise<unknown> {
    this.checkCalls += 1
    this.emit('checking-for-update')
    return null
  }

  async downloadUpdate(): Promise<unknown> {
    this.downloadCalls += 1
    return []
  }

  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void {
    this.quitAndInstallCalls.push([isSilent, isForceRunAfter])
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('UpdaterManager helpers', () => {
  it('compares semantic versions accurately', () => {
    expect(compareSemver('10.0.0', '0.0.1')).toBe(1)
    expect(compareSemver('v0.2.0', '0.1.9')).toBe(1)
    expect(compareSemver('0.1.0', '0.1.0')).toBe(0)
    expect(compareSemver('0.1.0-beta.1', '0.1.0')).toBe(-1)
    expect(compareSemver('0.0.1', '10.0.0')).toBe(-1)
  })

  it('normalizes string, array, and HTML release notes cleanly', () => {
    expect(normalizeReleaseNotes('<p>Fix bug</p><p>Line 2</p>')).toBe('Fix bug\nLine 2')
    expect(normalizeReleaseNotes('<p>Line 1</p><br/>Line 2')).toBe('Line 1\n\nLine 2')
    expect(normalizeReleaseNotes('<p>设置 -&gt; 窗口 &amp; &quot;测试&quot;</p>')).toBe(
      '设置 -> 窗口 & "测试"',
    )
    expect(
      normalizeReleaseNotes([
        { version: '1.0.0', note: 'First note' },
        { version: '1.0.1', note: '<b>Second</b> note' },
      ]),
    ).toBe('First note\nSecond note')
    expect(normalizeReleaseNotes('')).toBeNull()
  })

  it('detects auto-install capability only for NSIS or explicit feed URLs', () => {
    expect(
      detectCanAutoInstall({
        isPackaged: true,
        platform: 'win32',
        resourcesPath: 'C:\\App\\resources',
        execPath: 'C:\\App\\GBF Accelerator Browser.exe',
        fsExistsSync: (p) => p.endsWith('app-update.yml'),
        fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'Uninstall GBF Accelerator Browser.exe'],
      }),
    ).toBe(true)

    expect(
      detectCanAutoInstall({
        isPackaged: true,
        platform: 'win32',
        resourcesPath: 'C:\\Portable\\resources',
        execPath: 'C:\\Portable\\GBF Accelerator Browser.exe',
        fsExistsSync: (p) => p.endsWith('app-update.yml'),
        fsReaddirSync: () => ['GBF Accelerator Browser.exe'],
      }),
    ).toBe(false)

    expect(
      detectCanAutoInstall({
        isPackaged: true,
        platform: 'darwin',
        resourcesPath: '/Applications/App.app/Contents/Resources',
        execPath: '/Applications/App.app/Contents/MacOS/App',
      }),
    ).toBe(false)

    expect(
      detectCanAutoInstall({
        isPackaged: false,
        platform: 'win32',
        customFeedUrl: 'http://127.0.0.1:18080',
      }),
    ).toBe(true)
  })
})

describe('UpdaterManager lifecycle & user choices', () => {
  it('skips startup check when autoCheckUpdates is false', () => {
    vi.useFakeTimers()
    const mockUpdater = new MockAutoUpdater()
    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'win32',
      customFeedUrl: 'http://127.0.0.1:18080',
      getAutoCheckUpdates: () => false,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      updaterAdapter: mockUpdater,
    })

    mgr.scheduleStartupCheck(1000)
    vi.advanceTimersByTime(2000)
    expect(mockUpdater.checkCalls).toBe(0)
    mgr.dispose()
  })

  it('does not auto-download on update-available and respects user not-now / skip / update choices', async () => {
    const mockUpdater = new MockAutoUpdater()
    const autoCheck = true
    let ignoredVersion: string | null = null
    let nextChoice: 'update' | 'not-now' | 'skip' = 'not-now'
    const promptSpy = vi.fn(async () => nextChoice)

    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'win32',
      customFeedUrl: 'http://127.0.0.1:18080',
      getAutoCheckUpdates: () => autoCheck,
      getIgnoredVersion: () => ignoredVersion,
      setIgnoredVersion: (v) => {
        ignoredVersion = v
      },
      getLanguage: () => 'zh',
      showPromptDialogFn: promptSpy,
      updaterAdapter: mockUpdater,
    })

    // 1. Auto-check finds 10.0.0, user chooses "not-now" -> no download
    await mgr.checkForUpdates({ manual: false })
    expect(mockUpdater.autoDownload).toBe(false)
    expect(mockUpdater.autoInstallOnAppQuit).toBe(false)
    mockUpdater.emit('update-available', { version: '10.0.0', releaseNotes: 'Big update' })
    await Promise.resolve()
    await Promise.resolve()

    expect(promptSpy).toHaveBeenCalledTimes(1)
    expect(mockUpdater.downloadCalls).toBe(0)
    expect(mgr.getState().phase).toBe('available')
    expect(mgr.getState().dismissed).toBe(true)

    // 2. User chooses "skip" -> persists ignoredVersion and suppresses next auto-prompt
    nextChoice = 'skip'
    await mgr.checkForUpdates({ manual: false })
    mockUpdater.emit('update-available', { version: '10.0.0' })
    await Promise.resolve()
    await Promise.resolve()

    expect(promptSpy).toHaveBeenCalledTimes(2)
    expect(ignoredVersion).toBe('10.0.0')
    expect(mockUpdater.downloadCalls).toBe(0)

    // Next auto check for same skipped version does not prompt
    await mgr.checkForUpdates({ manual: false })
    mockUpdater.emit('update-available', { version: '10.0.0' })
    await Promise.resolve()
    await Promise.resolve()
    expect(promptSpy).toHaveBeenCalledTimes(2)

    // Manual check still prompts even if version was skipped
    nextChoice = 'update'
    await mgr.checkForUpdates({ manual: true })
    mockUpdater.emit('update-available', { version: '10.0.0' })
    await Promise.resolve()
    await Promise.resolve()
    expect(promptSpy).toHaveBeenCalledTimes(3)
    expect(mockUpdater.downloadCalls).toBe(1)

    mgr.dispose()
  })

  it('runs shutdown hook before quitAndInstall when installing a downloaded update', async () => {
    const mockUpdater = new MockAutoUpdater()
    const order: string[] = []
    mockUpdater.quitAndInstall = () => {
      order.push('quitAndInstall')
    }

    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'win32',
      customFeedUrl: 'http://127.0.0.1:18080',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      onBeforeInstallShutdown: async () => {
        order.push('shutdown')
      },
      updaterAdapter: mockUpdater,
    })

    await mgr.checkForUpdates({ manual: true })
    mockUpdater.emit('update-available', { version: '10.0.0' })
    await Promise.resolve()
    mockUpdater.emit('download-progress', {
      percent: 55,
      transferred: 550,
      total: 1000,
      bytesPerSecond: 100,
    })
    expect(mgr.getState().phase).toBe('downloading')

    mockUpdater.emit('update-downloaded', { version: '10.0.0' })
    expect(mgr.getState().phase).toBe('downloaded')

    const res = await mgr.installUpdate()
    expect(res.ok).toBe(true)
    expect(order).toEqual(['shutdown', 'quitAndInstall'])
    mgr.dispose()
  })

  it('falls back to GitHub Releases check on portable builds and lets user decline or open page', async () => {
    const openedUrls: string[] = []
    let choice: 'update' | 'not-now' | 'skip' = 'not-now'

    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'win32',
      resourcesPath: 'C:\\Portable\\resources',
      execPath: 'C:\\Portable\\GBF.exe',
      fsExistsSync: () => false,
      fsReaddirSync: () => [],
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'en',
      showPromptDialogFn: async () => choice,
      openExternalFn: async (url) => {
        openedUrls.push(url)
      },
      fetchFn: (async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v10.0.0',
            html_url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/tag/v10.0.0',
            body: 'Release notes',
          }),
          { status: 200 },
        )) as typeof fetch,
    })

    const s1 = await mgr.checkForUpdates({ manual: true })
    expect(s1.phase).toBe('available')
    expect(s1.availableVersion).toBe('10.0.0')
    expect(s1.canAutoInstall).toBe(false)
    expect(s1.dismissed).toBe(true)
    expect(openedUrls).toHaveLength(0)

    choice = 'update'
    await mgr.checkForUpdates({ manual: true })
    expect(openedUrls).toEqual([
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/tag/v10.0.0',
    ])
    mgr.dispose()
  })

  it('does not double-invoke download, dismiss, or skip when prompt resolves with handled', async () => {
    const mockUpdater = new MockAutoUpdater()
    let ignoredVersion: string | null = null
    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'win32',
      customFeedUrl: 'http://127.0.0.1:18080',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => ignoredVersion,
      setIgnoredVersion: (v) => {
        ignoredVersion = v
      },
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'handled',
      updaterAdapter: mockUpdater,
    })

    await mgr.checkForUpdates({ manual: true })
    mockUpdater.emit('update-available', { version: '1.1.0' })
    await Promise.resolve()
    await Promise.resolve()

    expect(mockUpdater.downloadCalls).toBe(0)
    expect(ignoredVersion).toBeNull()
    expect(mgr.getState().phase).toBe('available')
    expect(mgr.getState().dismissed).toBe(false)
    mgr.dispose()
  })
})
