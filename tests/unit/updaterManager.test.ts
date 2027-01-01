import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
  },
  BrowserWindow: class {},
  clipboard: {
    writeText: vi.fn(),
  },
  dialog: {
    showMessageBox: vi.fn(async () => ({ response: 1 })),
  },
  shell: {
    openExternal: vi.fn(async () => {}),
    openPath: vi.fn(async () => ''),
    showItemInFolder: vi.fn(),
  },
}))

import { parseReleaseNotesBlocks } from '../../src/shared/releaseNotes'
import {
  compareSemver,
  detectCanAutoInstall,
  detectUpdateInstallMode,
  normalizeReleaseNotes,
  parseGithubExpandedAssetsHtml,
  parseGithubReleaseAtomEntry,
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
    ).toBe('First note\n**Second** note')
    expect(normalizeReleaseNotes('')).toBeNull()
  })

  it('preserves GitHub Atom HTML headings, bold, inline code, and lists as markdown', () => {
    const html = [
      '<h1>Main Title</h1>',
      '<h2>更新内容</h2>',
      '<h3>Sub Section</h3>',
      '<h4>Deep Heading</h4>',
      '<ul>',
      '  <li><strong>沉浸模式顶栏可自定义</strong>：支持顶部拉手，详情见<br/>文档</li>',
      '  <li><b>macOS 双指轻扫导航</b>：无需按压</li>',
      '  <li>扩展建议：支持 <code>chrome.webRequest</code> 与 <code>&lt;script&gt;</code></li>',
      '</ul>',
      '<ol>',
      '  <li><p>Loose item one</p></li>',
      '  <li><p>Loose item two</p></li>',
      '</ol>',
      '<pre><code>line 1\nline 2</code></pre>',
    ].join('\n')

    const normalized = normalizeReleaseNotes(html)
    expect(normalized).toBe(
      [
        '# Main Title',
        '',
        '## 更新内容',
        '',
        '### Sub Section',
        '',
        '### Deep Heading',
        '',
        '- **沉浸模式顶栏可自定义**：支持顶部拉手，详情见\n文档',
        '- **macOS 双指轻扫导航**：无需按压',
        '- 扩展建议：支持 `chrome.webRequest` 与 `<script>`',
        '',
        '- Loose item one',
        '- Loose item two',
        '',
        'line 1\nline 2',
      ].join('\n'),
    )

    const blocks = parseReleaseNotesBlocks(
      normalizeReleaseNotes(
        [
          '<h2>更新内容</h2>',
          '<ul>',
          '  <li><strong>扩展能力缺口提示</strong>：扩展声明了 <code>chrome.webRequest</code> 时提示升级</li>',
          '</ul>',
        ].join('\n'),
      ),
    )

    expect(blocks).toEqual([
      { type: 'heading', level: 2, text: '更新内容' },
      {
        type: 'list',
        items: [
          [
            { type: 'bold', text: '扩展能力缺口提示' },
            { type: 'text', text: '：扩展声明了 ' },
            { type: 'code', text: 'chrome.webRequest' },
            { type: 'text', text: ' 时提示升级' },
          ],
        ],
      },
    ])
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

  it('detects installMode across nsis, writable portable, read-only portable, and macOS', () => {
    expect(
      detectUpdateInstallMode({
        isPackaged: true,
        platform: 'win32',
        resourcesPath: 'C:\\App\\resources',
        execPath: 'C:\\App\\GBF.exe',
        fsExistsSync: (p) => p.endsWith('app-update.yml'),
        fsReaddirSync: () => ['GBF.exe', 'Uninstall GBF.exe'],
      }),
    ).toBe('nsis')

    expect(
      detectUpdateInstallMode({
        isPackaged: true,
        platform: 'win32',
        resourcesPath: 'C:\\Portable\\resources',
        execPath: 'C:\\Portable\\GBF.exe',
        fsExistsSync: () => false,
        fsReaddirSync: () => ['GBF.exe'],
        isDirWritableFn: () => true,
      }),
    ).toBe('portable')

    expect(
      detectUpdateInstallMode({
        isPackaged: true,
        platform: 'win32',
        resourcesPath: 'C:\\Program Files\\GBF\\resources',
        execPath: 'C:\\Program Files\\GBF\\GBF.exe',
        fsExistsSync: () => false,
        fsReaddirSync: () => ['GBF.exe'],
        isDirWritableFn: () => false,
      }),
    ).toBe('download-only')

    expect(
      detectUpdateInstallMode({
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
      }),
    ).toBe('download-only')
  })

  it('supports in-app portable zip download, staging, and data-preserving swapper launch', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-portable-e2e-'))
    try {
      const zipPayload = Buffer.from('portable-zip-bytes')
      const zipDigest = crypto.createHash('sha256').update(zipPayload).digest('hex')
      const callOrder: string[] = []
      const swapCalls: Array<{ pid: number; targetDir: string; exeName: string }> = []

      const mgr = new UpdaterManager({
        currentVersion: '1.0.0',
        isPackaged: true,
        platform: 'win32',
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        userDataPath: path.join(tempDir, 'data'),
        fsExistsSync: (p) => fs.existsSync(p),
        fsReaddirSync: () => ['GBF Accelerator Browser.exe'],
        isDirWritableFn: () => true,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'handled',
        onBeforeInstallShutdown: async () => {
          callOrder.push('shutdown')
        },
        onAfterDetachedLaunch: () => {
          callOrder.push('exit')
        },
        stagePortableZipFn: async ({ stagingDir, expectedExeName }) => {
          callOrder.push('stage')
          return {
            unpackedRootDir: path.join(stagingDir, 'unpacked'),
            exeName: expectedExeName,
          }
        },
        launchPortableSwapperFn: (opts) => {
          callOrder.push('swap')
          swapCalls.push({ pid: opts.pid, targetDir: opts.targetDir, exeName: opts.exeName })
          return 'mock.cmd'
        },
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response(
              JSON.stringify({
                tag_name: 'v1.2.0',
                body: 'Portable notes',
                assets: [
                  {
                    name: 'GBF-Accelerator-Browser-1.2.0-win.zip',
                    browser_download_url:
                      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-1.2.0-win.zip',
                    size: zipPayload.byteLength,
                    digest: `sha256:${zipDigest}`,
                  },
                ],
              }),
              { status: 200 },
            )
          }
          return new Response(zipPayload, { status: 200 })
        }) as typeof fetch,
      })

      const avail = await mgr.checkForUpdates({ manual: true })
      expect(avail.phase).toBe('available')
      expect(avail.installMode).toBe('portable')
      expect(avail.selectedAsset?.name).toBe('GBF-Accelerator-Browser-1.2.0-win.zip')

      const dl = await mgr.downloadUpdate()
      expect(dl.phase).toBe('downloaded')
      expect(dl.canOpenDownloadedFile).toBe(false)

      const installRes = await mgr.installUpdate()
      expect(installRes.ok).toBe(true)
      expect(callOrder).toEqual(['stage', 'shutdown', 'swap', 'exit'])
      expect(swapCalls[0]?.exeName).toBe('GBF Accelerator Browser.exe')
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('selects macOS .dmg, copies direct URL, downloads, and opens package', async () => {
    const downloadsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-dl-'))
    try {
      const dmgBytes = Buffer.from('dmg-binary-data')
      const openedPaths: string[] = []
      const revealedPaths: string[] = []
      const copiedTexts: string[] = []

      const mgr = new UpdaterManager({
        currentVersion: '1.0.0',
        isPackaged: true,
        platform: 'darwin',
        arch: 'arm64',
        execPath: '/Applications/GBF Accelerator Browser.app/Contents/MacOS/GBF Accelerator Browser',
        downloadsPath: downloadsDir,
        fsExistsSync: (p) => fs.existsSync(p),
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'handled',
        openPathFn: async (p) => {
          openedPaths.push(p)
          return ''
        },
        showItemInFolderFn: (p) => {
          revealedPaths.push(p)
        },
        copyTextFn: (text) => {
          copiedTexts.push(text)
        },
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response(
              JSON.stringify({
                tag_name: 'v1.3.0',
                assets: [
                  {
                    name: 'GBF-Accelerator-Browser-1.3.0-universal.dmg',
                    browser_download_url:
                      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.3.0/GBF-Accelerator-Browser-1.3.0-universal.dmg',
                    size: dmgBytes.byteLength,
                  },
                ],
              }),
              { status: 200 },
            )
          }
          return new Response(dmgBytes, { status: 200 })
        }) as typeof fetch,
      })

      const avail = await mgr.checkForUpdates({ manual: true })
      expect(avail.installMode).toBe('download-only')
      expect(avail.platform).toBe('darwin')
      expect(avail.selectedAsset?.kind).toBe('mac-dmg')

      const copyRes = mgr.copyAssetDownloadUrl()
      expect(copyRes.ok).toBe(true)
      expect(copiedTexts[0]).toBe(
        'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.3.0/GBF-Accelerator-Browser-1.3.0-universal.dmg',
      )

      const dl = await mgr.downloadUpdate()
      expect(dl.phase).toBe('downloaded')
      expect(dl.canOpenDownloadedFile).toBe(true)
      expect(dl.downloadedFilePath).toBe(
        path.join(downloadsDir, 'GBF-Accelerator-Browser-1.3.0-universal.dmg'),
      )

      expect(mgr.revealDownloadedFile().ok).toBe(true)
      expect(revealedPaths).toEqual([dl.downloadedFilePath])

      const installRes = await mgr.installUpdate()
      expect(installRes.ok).toBe(true)
      expect(openedPaths).toEqual([dl.downloadedFilePath])
      mgr.dispose()
    } finally {
      fs.rmSync(downloadsDir, { recursive: true, force: true })
    }
  })

  it('aborts an in-flight streamed download and resets phase cleanly to available', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-cancel-'))
    try {
      let notifyDownloadFetch!: () => void
      const downloadFetchStarted = new Promise<void>((resolve) => {
        notifyDownloadFetch = resolve
      })

      const mgr = new UpdaterManager({
        currentVersion: '1.0.0',
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
        downloadsPath: dir,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'en',
        showPromptDialogFn: async () => 'handled',
        fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response(
              JSON.stringify({
                tag_name: 'v2.0.0',
                assets: [
                  {
                    name: 'GBF-Accelerator-Browser-2.0.0-universal.dmg',
                    browser_download_url:
                      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v2.0.0/GBF-Accelerator-Browser-2.0.0-universal.dmg',
                    size: 1000,
                  },
                ],
              }),
              { status: 200 },
            )
          }
          notifyDownloadFetch()
          if (init?.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError')
          }
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'))
            })
          })
        }) as typeof fetch,
      })

      await mgr.checkForUpdates({ manual: true })
      const downloadPromise = mgr.downloadUpdate()
      await downloadFetchStarted
      const canceled = mgr.cancelDownload()
      expect(canceled.phase).toBe('available')
      const finalState = await downloadPromise
      expect(finalState.phase).toBe('available')
      expect(finalState.error).toBeNull()
      mgr.dispose()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('does not let a canceled mid-stream download overwrite state when restarted immediately', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-cancel-restart-'))
    try {
      const payload = Buffer.from('complete-dmg-payload')
      let downloadCall = 0
      let notifyFirstChunk!: () => void
      const firstChunkDelivered = new Promise<void>((resolve) => {
        notifyFirstChunk = resolve
      })

      const mgr = new UpdaterManager({
        currentVersion: '1.0.0',
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
        downloadsPath: dir,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'en',
        showPromptDialogFn: async () => 'handled',
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response(
              JSON.stringify({
                tag_name: 'v2.0.0',
                assets: [
                  {
                    name: 'GBF-Accelerator-Browser-2.0.0-universal.dmg',
                    browser_download_url:
                      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v2.0.0/GBF-Accelerator-Browser-2.0.0-universal.dmg',
                    size: payload.byteLength,
                  },
                ],
              }),
              { status: 200 },
            )
          }

          downloadCall += 1
          if (downloadCall === 1) {
            let pulled = 0
            const stalledStream = new ReadableStream<Uint8Array>({
              pull(ctrl) {
                pulled += 1
                if (pulled === 1) {
                  ctrl.enqueue(new Uint8Array([1, 2]))
                  notifyFirstChunk()
                  return
                }
                return new Promise<void>(() => {})
              },
            })
            return new Response(stalledStream, {
              status: 200,
              headers: { 'content-length': String(payload.byteLength) },
            })
          }

          return new Response(payload, {
            status: 200,
            headers: { 'content-length': String(payload.byteLength) },
          })
        }) as typeof fetch,
      })

      await mgr.checkForUpdates({ manual: true })

      const firstDownload = mgr.downloadUpdate()
      await firstChunkDelivered

      const canceled = mgr.cancelDownload()
      expect(canceled.phase).toBe('available')

      const secondDownload = mgr.downloadUpdate()
      const [, secondResult] = await Promise.all([firstDownload, secondDownload])

      expect(secondResult.phase).toBe('downloaded')
      expect(mgr.getState().phase).toBe('downloaded')
      expect(fs.readFileSync(secondResult.downloadedFilePath!)).toEqual(payload)
      mgr.dispose()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('clears stale ignoredUpdateVersion on startup when currentVersion >= ignored version', () => {
    let ignoredVersion: string | null = 'v1.1.0'
    const setSpy = vi.fn((v: string | null) => {
      ignoredVersion = v
    })

    const mgr = new UpdaterManager({
      currentVersion: '1.1.1',
      isPackaged: true,
      platform: 'darwin',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => ignoredVersion,
      setIgnoredVersion: setSpy,
      getLanguage: () => 'zh',
    })

    expect(setSpy).toHaveBeenCalledWith(null)
    expect(ignoredVersion).toBeNull()
    mgr.dispose()
  })

  it('keeps ignoredUpdateVersion when currentVersion is still older than skipped version', () => {
    let ignoredVersion: string | null = '1.2.0'
    const setSpy = vi.fn((v: string | null) => {
      ignoredVersion = v
    })

    const mgr = new UpdaterManager({
      currentVersion: '1.1.1',
      isPackaged: true,
      platform: 'darwin',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => ignoredVersion,
      setIgnoredVersion: setSpy,
      getLanguage: () => 'zh',
    })

    expect(setSpy).not.toHaveBeenCalled()
    expect(ignoredVersion).toBe('1.2.0')
    mgr.dispose()
  })

  it('does not persist skipVersion if target version is <= currentVersion and tolerates read-only storage', () => {
    const ignoredVersion: string | null = '1.1.0'
    const throwingSetter = vi.fn(() => {
      throw new Error('StorageReadOnlyError')
    })

    const mgr = new UpdaterManager({
      currentVersion: '1.1.1',
      isPackaged: true,
      platform: 'darwin',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => ignoredVersion,
      setIgnoredVersion: throwingSetter,
      getLanguage: () => 'zh',
    })

    expect(throwingSetter).toHaveBeenCalledWith(null)
    const state = mgr.skipVersion('1.1.0')
    expect(state.dismissed).toBe(true)
    expect(throwingSetter).toHaveBeenCalledTimes(2)
    expect(throwingSetter).toHaveBeenLastCalledWith(null)
    mgr.dispose()
  })

  it('falls back to github.com web releases/latest when GitHub API returns 403', async () => {
    const openedUrls: string[] = []
    const requestedUrls: string[] = []
    const cacheModes: Array<RequestCache | undefined> = []
    const mgr = new UpdaterManager({
      currentVersion: '1.4.0',
      isPackaged: true,
      platform: 'win32',
      execPath: 'C:\\Portable\\GBF.exe',
      fsExistsSync: () => false,
      fsReaddirSync: () => ['GBF.exe'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'update',
      openExternalFn: async (url) => {
        openedUrls.push(url)
      },
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        requestedUrls.push(u)
        cacheModes.push(init?.cache)
        if (u.includes('api.github.com')) {
          return new Response('API rate limit exceeded', {
            status: 403,
            headers: {
              'x-ratelimit-remaining': '0',
            },
          })
        }
        return new Response(JSON.stringify({ id: 123, tag_name: 'v1.5.0' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/latest',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases.atom',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/expanded_assets/v1.5.0',
    ])
    expect(cacheModes).toEqual(['no-cache', 'no-cache', 'no-cache', 'no-cache'])
    expect(state.phase).toBe('available')
    expect(state.availableVersion).toBe('1.5.0')
    expect(state.selectedAsset).toBeNull()
    expect(state.availableAssets).toEqual([])
    expect(state.error).toBeNull()
    expect(openedUrls).toEqual([
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/tag/v1.5.0',
    ])
    mgr.dispose()
  })

  it('reports not-available when 403 web fallback resolves to current version and extracts tag from redirected HTML URL', async () => {
    const requestedUrls: string[] = []
    const mgr = new UpdaterManager({
      currentVersion: '1.5.0',
      isPackaged: true,
      platform: 'darwin',
      execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'en',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        requestedUrls.push(u)
        if (u.includes('api.github.com')) {
          return new Response('rate limited', { status: 403 })
        }
        const htmlResp = new Response('<html><body>Redirected</body></html>', { status: 200 })
        Object.defineProperty(htmlResp, 'url', {
          value: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/tag/v1.5.0',
        })
        return htmlResp
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(state.phase).toBe('not-available')
    expect(state.error).toBeNull()
    // Up-to-date checks must not fetch releases.atom or expanded_assets unnecessarily.
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/latest',
    ])
    mgr.dispose()
  })

  it('surfaces localized rate-limit error when both GitHub API 403 and web fallback fail', async () => {
    const mgr = new UpdaterManager({
      currentVersion: '1.4.0',
      isPackaged: true,
      platform: 'win32',
      execPath: 'C:\\Portable\\GBF.exe',
      fsExistsSync: () => false,
      fsReaddirSync: () => ['GBF.exe'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('api.github.com')) {
          return new Response('API rate limit exceeded', {
            status: 403,
            headers: {
              'x-ratelimit-remaining': '0',
              'x-ratelimit-reset': '1796580000',
            },
          })
        }
        return new Response('Bad Gateway', { status: 502 })
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(state.phase).toBe('error')
    expect(state.error).toContain('HTTP 403')
    expect(state.error).toContain('GitHub API 匿名请求次数已达上限')
    mgr.dispose()
  })

  it('falls back to web releases/latest on HTTP 429', async () => {
    const requestedUrls: string[] = []
    const mgr = new UpdaterManager({
      currentVersion: '1.4.0',
      isPackaged: true,
      platform: 'win32',
      execPath: 'C:\\Portable\\GBF.exe',
      fsExistsSync: () => false,
      fsReaddirSync: () => ['GBF.exe'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'en',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        requestedUrls.push(u)
        if (u.includes('api.github.com')) {
          return new Response('Too Many Requests', { status: 429 })
        }
        return new Response(JSON.stringify({ tag_name: 'v1.6.0' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/latest',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases.atom',
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/expanded_assets/v1.6.0',
    ])
    expect(state.phase).toBe('available')
    expect(state.availableVersion).toBe('1.6.0')
    expect(state.error).toBeNull()
    mgr.dispose()
  })

  it('rejects redirected HTML release URLs from other repos or untrusted hosts', async () => {
    const badUrls = [
      'https://github.com/other/repo/releases/tag/v9.9.9',
      'https://evil.example.com/Sagisawa/GBF-Accelerator-Browser/releases/tag/v9.9.9',
    ]

    for (const redirectUrl of badUrls) {
      const mgr = new UpdaterManager({
        currentVersion: '1.4.0',
        isPackaged: true,
        platform: 'darwin',
        execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'en',
        fetchFn: (async (url: string | URL | Request) => {
          if (String(url).includes('api.github.com')) {
            return new Response('rate limited', { status: 403 })
          }
          const htmlResp = new Response('<html>Redirected</html>', { status: 200 })
          Object.defineProperty(htmlResp, 'url', { value: redirectUrl })
          return htmlResp
        }) as typeof fetch,
      })

      const state = await mgr.checkForUpdates({ manual: true })
      expect(state.phase).toBe('error')
      expect(state.availableVersion).toBeNull()
      mgr.dispose()
    }
  })

  it('keeps plain HTTP 403 error for non-rate-limit 403 and handles invalid reset or retry-after headers', async () => {
    const runCheckWithHeaders = async (headers: Record<string, string>) => {
      const mgr = new UpdaterManager({
        currentVersion: '1.4.0',
        isPackaged: true,
        platform: 'win32',
        execPath: 'C:\\Portable\\GBF.exe',
        fsExistsSync: () => false,
        fsReaddirSync: () => ['GBF.exe'],
        isDirWritableFn: () => true,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'en',
        fetchFn: (async (url: string | URL | Request) => {
          if (String(url).includes('api.github.com')) {
            return new Response('Forbidden', { status: 403, headers })
          }
          return new Response('Bad Gateway', { status: 502 })
        }) as typeof fetch,
      })
      try {
        return await mgr.checkForUpdates({ manual: true })
      } finally {
        mgr.dispose()
      }
    }

    const plain403 = await runCheckWithHeaders({})
    expect(plain403.phase).toBe('error')
    expect(plain403.error).toBe('HTTP 403')

    const missingReset = await runCheckWithHeaders({ 'x-ratelimit-remaining': '0' })
    expect(missingReset.phase).toBe('error')
    expect(missingReset.error).toBe(
      'HTTP 403 (GitHub API rate limit reached; switch proxy or retry later)',
    )

    const overflowReset = await runCheckWithHeaders({
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': '99999999999999999',
    })
    expect(overflowReset.phase).toBe('error')
    expect(overflowReset.error).not.toContain('Invalid Date')
    expect(overflowReset.error).toBe(
      'HTTP 403 (GitHub API rate limit reached; switch proxy or retry later)',
    )

    const secondaryRetryAfter = await runCheckWithHeaders({ 'retry-after': '120' })
    expect(secondaryRetryAfter.phase).toBe('error')
    expect(secondaryRetryAfter.error).toContain('GitHub API rate limit reached, resets around')
  })

  it('does not issue web fallback or overwrite state when disposed while initial fetch is in-flight', async () => {
    let resolveApiFetch!: (resp: Response) => void
    const requestedUrls: string[] = []
    const mgr = new UpdaterManager({
      currentVersion: '1.4.0',
      isPackaged: true,
      platform: 'win32',
      execPath: 'C:\\Portable\\GBF.exe',
      fsExistsSync: () => false,
      fsReaddirSync: () => ['GBF.exe'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      fetchFn: ((url: string | URL | Request) => {
        requestedUrls.push(String(url))
        return new Promise<Response>((resolve) => {
          resolveApiFetch = resolve
        })
      }) as typeof fetch,
    })

    const pendingCheck = mgr.checkForUpdates({ manual: true })
    expect(mgr.getState().phase).toBe('checking')

    mgr.dispose()
    resolveApiFetch(
      new Response('API rate limit exceeded', {
        status: 403,
        headers: { 'x-ratelimit-remaining': '0' },
      }),
    )

    const finalState = await pendingCheck
    expect(requestedUrls).toEqual([
      'https://api.github.com/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest',
    ])
    expect(finalState.phase).toBe('checking')
    expect(finalState.availableVersion).toBeNull()
    expect(finalState.error).toBeNull()
  })
})

describe('UpdaterManager Wave 2 hardening', () => {
  class FakeAutoUpdater {
    autoDownload = false
    autoInstallOnAppQuit = false
    autoRunAppAfterInstall = false
    forceDevUpdateConfig = false
    private handlers = new Map<string, Array<(...args: unknown[]) => void>>()
    private resolveDownload: (() => void) | null = null
    cancelled = false

    setFeedURL(): void {}
    async checkForUpdates(): Promise<unknown> {
      this.emit('checking-for-update')
      this.emit('update-available', { version: '1.2.0', releaseNotes: 'notes' })
      return null
    }
    createCancellationToken(): unknown {
      return {
        cancel: () => {
          this.cancelled = true
          this.resolveDownload?.()
        },
      }
    }
    async downloadUpdate(): Promise<unknown> {
      return new Promise<void>((resolve) => {
        this.resolveDownload = resolve
      })
    }
    quitAndInstall(): void {}
    on(event: string, listener: (...args: unknown[]) => void): unknown {
      const list = this.handlers.get(event) ?? []
      list.push(listener)
      this.handlers.set(event, list)
      return this
    }
    removeListener(event: string, listener: (...args: unknown[]) => void): unknown {
      this.handlers.set(event, (this.handlers.get(event) ?? []).filter((h) => h !== listener))
      return this
    }
    emit(event: string, ...args: unknown[]): void {
      for (const handler of this.handlers.get(event) ?? []) handler(...args)
    }
    finishDownload(): void {
      this.resolveDownload?.()
    }
  }

  function makePortableManager(options: {
    userDataPath: string
    execPath: string
    fetchFn: typeof fetch
    stageFn: typeof import('../../src/main/portableUpdater').stageWindowsPortableZip
    onShutdown?: () => void
  }) {
    return new UpdaterManager({
      currentVersion: '1.0.0',
      isPackaged: true,
      platform: 'win32',
      execPath: options.execPath,
      userDataPath: options.userDataPath,
      fsExistsSync: (p) => fs.existsSync(p),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'handled',
      onBeforeInstallShutdown: async () => {
        options.onShutdown?.()
      },
      onAfterDetachedLaunch: () => {},
      stagePortableZipFn: options.stageFn,
      launchPortableSwapperFn: () => 'mock.cmd',
      fetchFn: options.fetchFn,
    })
  }

  function githubReleaseFetch(payload: Buffer, digest?: string): typeof fetch {
    return (async (url: string | URL | Request) => {
      const target = String(url)
      if (target.includes('api.github.com')) {
        return new Response(
          JSON.stringify({
            tag_name: 'v1.2.0',
            assets: [
              {
                name: 'GBF-Accelerator-Browser-1.2.0-win.zip',
                browser_download_url:
                  'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.2.0/GBF-Accelerator-Browser-1.2.0-win.zip',
                size: payload.byteLength,
                ...(digest ? { digest: `sha256:${digest}` } : {}),
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (target.includes('SHA256SUMS.txt')) {
        return new Response('missing', { status: 404 })
      }
      return new Response(new Uint8Array(payload), { status: 200 })
    }) as typeof fetch
  }

  it('fails closed when a portable update has no SHA-256 digest or checksum asset', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-wave2-digest-'))
    try {
      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn: githubReleaseFetch(Buffer.from('zip-bytes')),
        stageFn: async () => {
          throw new Error('must not stage without a digest')
        },
      })
      await mgr.checkForUpdates({ manual: true })
      const result = await mgr.downloadUpdate()
      expect(result.phase).toBe('error')
      expect(result.error).toMatch(/integrity/i)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('accepts a digest provided by the sibling SHA256SUMS.txt asset', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-wave2-sums-'))
    try {
      const payload = Buffer.from('zip-bytes')
      const digest = crypto.createHash('sha256').update(payload).digest('hex')
      const base = githubReleaseFetch(payload)
      const fetchFn = (async (url: string | URL | Request) => {
        const target = String(url)
        if (target.includes('SHA256SUMS.txt')) {
          return new Response(
            `${digest}  GBF-Accelerator-Browser-1.2.0-win.zip\n`,
            { status: 200 },
          )
        }
        return base(url)
      }) as typeof fetch
      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn,
        stageFn: async ({ stagingDir, expectedExeName }) => ({
          unpackedRootDir: path.join(stagingDir, 'unpacked'),
          exeName: expectedExeName,
        }),
      })
      await mgr.checkForUpdates({ manual: true })
      const result = await mgr.downloadUpdate()
      expect(result.phase).toBe('downloaded')
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('rejects untrusted redirects when fetching SHA256SUMS.txt', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-wave2-sums-redirect-'))
    try {
      const payload = Buffer.from('zip-bytes')
      const base = githubReleaseFetch(payload)
      const fetchFn = (async (url: string | URL | Request) => {
        const target = String(url)
        if (target.includes('SHA256SUMS.txt')) {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://evil.example/SHA256SUMS.txt' },
          })
        }
        return base(url)
      }) as typeof fetch
      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn,
        stageFn: async () => {
          throw new Error('must not stage on untrusted SHA256SUMS redirect')
        },
      })
      await mgr.checkForUpdates({ manual: true })
      const result = await mgr.downloadUpdate()
      expect(result.phase).toBe('error')
      expect(result.error).toMatch(/integrity/i)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('cancels an electron-updater download and ignores late progress events', async () => {
    const updater = new FakeAutoUpdater()
    const mgr = new UpdaterManager({
      currentVersion: '1.0.0',
      isPackaged: true,
      customFeedUrl: 'http://127.0.0.1:9/feed',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'handled',
      updaterAdapter: updater,
    })
    await mgr.checkForUpdates({ manual: true })
    const pending = mgr.downloadUpdate()
    expect(mgr.getState().phase).toBe('downloading')
    mgr.cancelDownload()
    expect(mgr.getState().phase).toBe('available')
    updater.emit('download-progress', { percent: 50, transferred: 5, total: 10 })
    updater.emit('update-downloaded', { version: '1.2.0' })
    expect(mgr.getState().phase).toBe('available')
    updater.finishDownload()
    await pending
    expect(mgr.getState().phase).toBe('available')
    expect(updater.cancelled).toBe(true)
    mgr.dispose()
  })

  it('removes the portable staging directory when extraction fails', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-wave2-stage-'))
    try {
      const payload = Buffer.from('zip-bytes')
      const digest = crypto.createHash('sha256').update(payload).digest('hex')
      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn: githubReleaseFetch(payload, digest),
        stageFn: async () => {
          throw new Error('zip extraction failed')
        },
      })
      await mgr.checkForUpdates({ manual: true })
      const result = await mgr.downloadUpdate()
      expect(result.phase).toBe('error')
      expect(fs.existsSync(path.join(tempDir, '_update_staging'))).toBe(false)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('validates swapper inputs before tearing the app down', async () => {
    if (process.platform !== 'win32') return
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-wave2-swap-'))
    try {
      const payload = Buffer.from('zip-bytes')
      const digest = crypto.createHash('sha256').update(payload).digest('hex')
      let shutdownCalled = false
      const mgr = makePortableManager({
        userDataPath: tempDir,
        // A drive root target makes the swapper input invalid.
        execPath: 'D:\\',
        fetchFn: githubReleaseFetch(payload, digest),
        stageFn: async ({ stagingDir, expectedExeName }) => ({
          unpackedRootDir: path.join(stagingDir, 'unpacked'),
          exeName: expectedExeName,
        }),
        onShutdown: () => {
          shutdownCalled = true
        },
      })
      await mgr.checkForUpdates({ manual: true })
      expect((await mgr.downloadUpdate()).phase).toBe('downloaded')
      const res = await mgr.installUpdate()
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/drive root/)
      expect(shutdownCalled).toBe(false)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('surfaces real errors on portable retry after a prior cancelDownload()', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-review-retry-'))
    try {
      const payload = Buffer.from('zip-bytes')
      const digest = crypto.createHash('sha256').update(payload).digest('hex')
      let downloadAttempts = 0
      let firstDownloadStarted!: () => void
      const firstStartedPromise = new Promise<void>((resolve) => {
        firstDownloadStarted = resolve
      })

      const base = githubReleaseFetch(payload, digest)
      const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url)
        if (target.endsWith('.zip')) {
          downloadAttempts += 1
          if (downloadAttempts === 1) {
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new Uint8Array([1, 2]))
                firstDownloadStarted()
                init?.signal?.addEventListener(
                  'abort',
                  () => {
                    controller.error(new DOMException('Aborted', 'AbortError'))
                  },
                  { once: true },
                )
              },
            })
            return new Response(stream, {
              status: 200,
              headers: { 'content-length': String(payload.byteLength) },
            })
          }
          return new Response('Upstream failure', { status: 502 })
        }
        return base(url)
      }) as typeof fetch

      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn,
        stageFn: async () => {
          throw new Error('must not stage on 502')
        },
      })
      await mgr.checkForUpdates({ manual: true })

      const firstRun = mgr.downloadUpdate()
      await firstStartedPromise
      expect(mgr.cancelDownload().phase).toBe('available')
      await firstRun

      // Second attempt hits a genuine HTTP 502; the previous cancel must NOT mask this error.
      const retry = await mgr.downloadUpdate()
      expect(retry.phase).toBe('error')
      expect(retry.error).toMatch(/502/)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('guards against concurrent downloadUpdate() re-entry and supports cancel while resolving SHA256SUMS.txt', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-review-sums-'))
    try {
      const payload = Buffer.from('zip-bytes')
      let sumsRequests = 0
      let sumsStarted!: () => void
      const sumsStartedPromise = new Promise<void>((resolve) => {
        sumsStarted = resolve
      })

      const base = githubReleaseFetch(payload)
      const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
        const target = String(url)
        if (target.includes('SHA256SUMS.txt')) {
          sumsRequests += 1
          sumsStarted()
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(new DOMException('Aborted', 'AbortError')),
              { once: true },
            )
          })
        }
        return base(url)
      }) as typeof fetch

      const mgr = makePortableManager({
        userDataPath: tempDir,
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        fetchFn,
        stageFn: async () => {
          throw new Error('must not stage when cancelled')
        },
      })
      await mgr.checkForUpdates({ manual: true })

      const first = mgr.downloadUpdate()
      await sumsStartedPromise
      expect(mgr.getState().phase).toBe('downloading')

      // Concurrent click must coalesce instead of issuing a second SHA256SUMS.txt fetch.
      const duplicate = await mgr.downloadUpdate()
      expect(duplicate.phase).toBe('downloading')
      expect(sumsRequests).toBe(1)

      // Cancelling while SHA256SUMS.txt is in flight returns cleanly to `available`, not `error`.
      expect(mgr.cancelDownload().phase).toBe('available')
      const firstResult = await first
      expect(firstResult.phase).toBe('available')
      expect(firstResult.error).toBeNull()
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })
})

describe('GitHub web fallback enrichment (Atom + expanded_assets)', () => {
  const REPO_URL = 'https://github.com/Sagisawa/GBF-Accelerator-Browser'
  const SAMPLE_DMG_SHA = 'a'.repeat(64)
  const SAMPLE_ZIP_SHA = 'b'.repeat(64)
  const SAMPLE_EXE_SHA = 'c'.repeat(64)

  function buildSampleAtomXml(): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/1471177544/v1.6.0-beta.1</id>
    <updated>2026-12-10T00:00:00Z</updated>
    <link rel="alternate" type="text/html" href="${REPO_URL}/releases/tag/v1.6.0-beta.1"/>
    <title>v1.6.0-beta.1</title>
    <content type="html">&lt;p&gt;Pre-release notes&lt;/p&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1471177544/v1.5.0</id>
    <updated>2026-12-07T02:26:06Z</updated>
    <link rel="alternate" type="text/html" href="${REPO_URL}/releases/tag/v1.5.0"/>
    <title>GBF Accelerator Browser v1.5.0</title>
    <content type="html">&lt;h2&gt;更新内容&lt;/h2&gt;
&lt;ul&gt;
&lt;li&gt;&lt;strong&gt;顶栏地址栏 &amp;amp; 伴随窗&lt;/strong&gt;：支持 &lt;code&gt;&amp;lt;script&amp;gt;&lt;/code&gt; 转义与 &lt;code&gt;Cmd+D&lt;/code&gt;。&lt;/li&gt;
&lt;/ul&gt;
&lt;details&gt;&lt;summary&gt;English Notes&lt;/summary&gt;&lt;ul&gt;&lt;li&gt;Added web fallback parity.&lt;/li&gt;&lt;/ul&gt;&lt;/details&gt;</content>
  </entry>
</feed>`
  }

  function buildSampleExpandedAssetsHtml(params?: {
    tag?: string
    dmgSha?: string
    zipSha?: string
    exeSha?: string
  }): string {
    const tag = params?.tag ?? 'v1.5.0'
    const dmgSha = params?.dmgSha ?? SAMPLE_DMG_SHA
    const zipSha = params?.zipSha ?? SAMPLE_ZIP_SHA
    const exeSha = params?.exeSha ?? SAMPLE_EXE_SHA
    return `<div class="Box">
  <ul>
    <li class="Box-row">
      <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/${tag}/GBF-Accelerator-Browser-1.5.0-universal.dmg">
        <span>GBF-Accelerator-Browser-1.5.0-universal.dmg</span>
      </a>
      <span class="Truncate-text">sha256:${dmgSha}</span>
      <clipboard-copy value="sha256:${dmgSha}"></clipboard-copy>
      <span>224 MB</span>
    </li>
    <li class="Box-row">
      <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/${tag}/GBF-Accelerator-Browser-1.5.0-win.zip">
        <span>GBF-Accelerator-Browser-1.5.0-win.zip</span>
      </a>
      <span class="Truncate-text">sha256:${zipSha}</span>
      <span>166 MB</span>
    </li>
    <li class="Box-row">
      <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/${tag}/GBF-Accelerator-Browser-Setup-1.5.0.exe">
        <span>GBF-Accelerator-Browser-Setup-1.5.0.exe</span>
      </a>
      <span class="Truncate-text">sha256:${exeSha}</span>
      <span>134 MB</span>
    </li>
    <li class="Box-row">
      <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/${tag}/latest.yml">latest.yml</a>
      <span>sha256:${'d'.repeat(64)}</span>
    </li>
    <li class="Box-row">
      <a href="/Sagisawa/GBF-Accelerator-Browser/archive/refs/tags/${tag}.zip">Source code (zip)</a>
    </li>
  </ul>
</div>`
  }

  it('parses target release entry from releases.atom with single-pass XML entity decoding and repo scoping', () => {
    const parsed = parseGithubReleaseAtomEntry(buildSampleAtomXml(), 'v1.5.0', REPO_URL)
    expect(parsed).not.toBeNull()
    expect(parsed?.publishedAt).toBe('2026-12-07T02:26:06Z')
    expect(parsed?.bodyHtml).toContain('<h2>更新内容</h2>')
    // Single-pass decoding keeps HTML-escaped `<script>` intact for normalizeReleaseNotes()
    expect(parsed?.bodyHtml).toContain('<code>&lt;script&gt;</code>')
    expect(parsed?.bodyHtml).toContain('顶栏地址栏 &amp; 伴随窗')

    const notes = normalizeReleaseNotes(parsed?.bodyHtml)
    expect(notes).toContain('## 更新内容')
    expect(notes).toContain('- **顶栏地址栏 & 伴随窗**：支持 `<script>` 转义与 `Cmd+D`。')
    expect(notes).toContain('English Notes\n\n- Added web fallback parity.')

    const blocks = parseReleaseNotesBlocks(notes)
    expect(blocks[0]).toEqual({ type: 'heading', level: 2, text: '更新内容' })

    // Supports CDATA and <id> fallback when <link> is absent, while rejecting foreign repo links.
    const cdataXml = `<feed>
      <entry>
        <id>tag:github.com,2008:Repository/999/v2.0.0</id>
        <updated>2026-12-15T10:00:00Z</updated>
        <link href="https://github.com/other/repo/releases/tag/v2.0.0"/>
        <content type="html"><![CDATA[<p>Foreign repo notes</p>]]></content>
      </entry>
      <entry>
        <id>tag:github.com,2008:Repository/1471177544/v2.0.0</id>
        <updated>2026-12-16T10:00:00Z</updated>
        <content type="html"><![CDATA[<p>Local CDATA &lt;tag&gt;</p>]]></content>
      </entry>
    </feed>`
    const cdataParsed = parseGithubReleaseAtomEntry(cdataXml, 'v2.0.0', REPO_URL)
    expect(cdataParsed).toEqual({
      publishedAt: '2026-12-16T10:00:00Z',
      bodyHtml: '<p>Local CDATA &lt;tag&gt;</p>',
    })
  })

  it('parses expanded_assets HTML rows strictly scoped to repo/tag and guards ambiguous digests', () => {
    const html = `<ul>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-universal.dmg">dmg</a>
        <span>sha256:${SAMPLE_DMG_SHA.toUpperCase()}</span>
        <clipboard-copy value="sha256:${SAMPLE_DMG_SHA}"></clipboard-copy>
      </li>
      <li class="Box-row">
        <a href="https://evil.example.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/evil.dmg">evil</a>
        <span>sha256:${'1'.repeat(64)}</span>
      </li>
      <li class="Box-row">
        <a href="/other/repo/releases/download/v1.5.0/other.dmg">other</a>
        <span>sha256:${'2'.repeat(64)}</span>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.4.0/old.dmg">old</a>
        <span>sha256:${'3'.repeat(64)}</span>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/query.dmg?token=1">query</a>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/%2e%2e%2fescape.dmg">traversal</a>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-win.zip">zip</a>
        <span>sha256:${'4'.repeat(64)}</span>
        <span>sha256:${'5'.repeat(64)}</span>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-Setup-1.5.0.exe">exe</a>
        <a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-mac.zip">mac</a>
        <span>sha256:${'6'.repeat(64)}</span>
      </li>
      <li class="Box-row">
        <a href="/Sagisawa/GBF-Accelerator-Browser/archive/refs/tags/v1.5.0.zip">Source code</a>
      </li>
    </ul>`

    const parsed = parseGithubExpandedAssetsHtml(html, REPO_URL, 'v1.5.0')
    expect(parsed).toEqual([
      {
        name: 'GBF-Accelerator-Browser-1.5.0-universal.dmg',
        browser_download_url: `${REPO_URL}/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-universal.dmg`,
        size: 0,
        digest: `sha256:${SAMPLE_DMG_SHA}`,
      },
      {
        name: 'GBF-Accelerator-Browser-1.5.0-win.zip',
        browser_download_url: `${REPO_URL}/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-win.zip`,
        size: 0,
      },
      {
        name: 'GBF-Accelerator-Browser-Setup-1.5.0.exe',
        browser_download_url: `${REPO_URL}/releases/download/v1.5.0/GBF-Accelerator-Browser-Setup-1.5.0.exe`,
        size: 0,
      },
      {
        name: 'GBF-Accelerator-Browser-1.5.0-mac.zip',
        browser_download_url: `${REPO_URL}/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-mac.zip`,
        size: 0,
      },
    ])
  })

  it('restores full release notes, date, assets, and in-app DMG download on macOS when GitHub API returns 403', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-web-fallback-'))
    try {
      const dmgBytes = Buffer.from('fake-dmg-binary-payload')
      const dmgSha = crypto.createHash('sha256').update(dmgBytes).digest('hex')
      const mgr = new UpdaterManager({
        currentVersion: '0.0.1',
        isPackaged: true,
        platform: 'darwin',
        arch: 'arm64',
        execPath: '/Applications/GBF Accelerator Browser.app/Contents/MacOS/GBF',
        downloadsPath: tempDir,
        userDataPath: tempDir,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'not-now',
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response('API rate limit exceeded', {
              status: 403,
              headers: { 'x-ratelimit-remaining': '0' },
            })
          }
          if (u === `${REPO_URL}/releases/latest`) {
            return new Response(JSON.stringify({ id: 471733803, tag_name: 'v1.5.0' }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (u === `${REPO_URL}/releases.atom`) {
            return new Response(buildSampleAtomXml(), {
              status: 200,
              headers: { 'content-type': 'application/atom+xml' },
            })
          }
          if (u === `${REPO_URL}/releases/expanded_assets/v1.5.0`) {
            return new Response(buildSampleExpandedAssetsHtml({ dmgSha }), {
              status: 200,
              headers: { 'content-type': 'text/html' },
            })
          }
          if (u.endsWith('/GBF-Accelerator-Browser-1.5.0-universal.dmg')) {
            return new Response(dmgBytes, {
              status: 200,
              headers: { 'content-length': String(dmgBytes.byteLength) },
            })
          }
          return new Response('Not Found', { status: 404 })
        }) as typeof fetch,
      })

      const checked = await mgr.checkForUpdates({ manual: true })
      expect(checked.phase).toBe('available')
      expect(checked.availableVersion).toBe('1.5.0')
      expect(checked.releaseDate).toBe('2026-12-07T02:26:06Z')
      expect(checked.releaseNotes).toContain('## 更新内容')
      expect(checked.releaseNotes).toContain('顶栏地址栏 & 伴随窗')
      expect(checked.availableAssets).toHaveLength(3)
      expect(checked.selectedAsset).toEqual({
        name: 'GBF-Accelerator-Browser-1.5.0-universal.dmg',
        url: `${REPO_URL}/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-universal.dmg`,
        size: 0,
        sha256: dmgSha,
        kind: 'mac-dmg',
      })

      const downloaded = await mgr.downloadUpdate()
      expect(downloaded.phase).toBe('downloaded')
      expect(downloaded.canOpenDownloadedFile).toBe(true)
      expect(downloaded.downloadedFilePath).toBe(
        path.join(tempDir, 'GBF-Accelerator-Browser-1.5.0-universal.dmg'),
      )
      expect(downloaded.progress?.total).toBe(dmgBytes.byteLength)
      expect(fs.readFileSync(downloaded.downloadedFilePath!)).toEqual(dmgBytes)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('supports verified Windows portable self-update via expanded_assets SHA-256 when GitHub API returns 403', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-portable-web-fallback-'))
    try {
      const zipBytes = Buffer.from('fake-portable-zip-archive')
      const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex')
      const stagedCalls: string[] = []
      const mgr = new UpdaterManager({
        currentVersion: '0.0.1',
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        execPath: path.join(tempDir, 'GBF Accelerator Browser.exe'),
        downloadsPath: tempDir,
        userDataPath: tempDir,
        fsExistsSync: () => false,
        fsReaddirSync: () => ['GBF Accelerator Browser.exe'],
        isDirWritableFn: () => true,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'not-now',
        stagePortableZipFn: async (opts) => {
          stagedCalls.push(opts.zipPath)
          return {
            unpackedRootDir: path.join(opts.stagingDir, 'unpacked'),
            exeName: opts.expectedExeName,
          }
        },
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('api.github.com')) {
            return new Response('rate limit', { status: 403 })
          }
          if (u === `${REPO_URL}/releases/latest`) {
            return new Response(JSON.stringify({ id: 471733803, tag_name: 'v1.5.0' }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            })
          }
          if (u === `${REPO_URL}/releases.atom`) {
            return new Response(buildSampleAtomXml(), { status: 200 })
          }
          if (u === `${REPO_URL}/releases/expanded_assets/v1.5.0`) {
            return new Response(buildSampleExpandedAssetsHtml({ zipSha }), { status: 200 })
          }
          if (u.endsWith('/GBF-Accelerator-Browser-1.5.0-win.zip')) {
            return new Response(zipBytes, {
              status: 200,
              headers: { 'content-length': String(zipBytes.byteLength) },
            })
          }
          return new Response('Not Found', { status: 404 })
        }) as typeof fetch,
      })

      const checked = await mgr.checkForUpdates({ manual: true })
      expect(checked.phase).toBe('available')
      expect(checked.selectedAsset?.name).toBe('GBF-Accelerator-Browser-1.5.0-win.zip')
      expect(checked.selectedAsset?.sha256).toBe(zipSha)

      const downloaded = await mgr.downloadUpdate()
      expect(downloaded.phase).toBe('downloaded')
      expect(stagedCalls).toHaveLength(1)
      mgr.dispose()
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('preserves Atom release notes and date when expanded_assets fails or redirects off-origin', async () => {
    const openedUrls: string[] = []
    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'darwin',
      execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'update',
      openExternalFn: async (url) => {
        openedUrls.push(url)
      },
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('api.github.com')) {
          return new Response('rate limit', { status: 403 })
        }
        if (u === `${REPO_URL}/releases/latest`) {
          return new Response(JSON.stringify({ id: 471733803, tag_name: 'v1.5.0' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (u === `${REPO_URL}/releases.atom`) {
          return new Response(buildSampleAtomXml(), { status: 200 })
        }
        if (u === `${REPO_URL}/releases/expanded_assets/v1.5.0`) {
          const evilResp = new Response(buildSampleExpandedAssetsHtml(), { status: 200 })
          Object.defineProperty(evilResp, 'url', {
            value: 'https://evil.example.com/releases/expanded_assets/v1.5.0',
          })
          return evilResp
        }
        return new Response('Not Found', { status: 404 })
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(state.phase).toBe('available')
    expect(state.releaseDate).toBe('2026-12-07T02:26:06Z')
    expect(state.releaseNotes).toContain('## 更新内容')
    expect(state.availableAssets).toEqual([])
    expect(state.selectedAsset).toBeNull()
    expect(openedUrls).toEqual([`${REPO_URL}/releases/tag/v1.5.0`])
    mgr.dispose()
  })

  it('does not mutate state if disposed while Atom and expanded_assets enrichment requests are in-flight', async () => {
    let resolveAtom!: (resp: Response) => void
    let resolveAssets!: (resp: Response) => void
    let bothStarted!: () => void
    let startedCount = 0
    const enrichmentStarted = new Promise<void>((resolve) => {
      bothStarted = resolve
    })

    const mgr = new UpdaterManager({
      currentVersion: '0.0.1',
      isPackaged: true,
      platform: 'darwin',
      execPath: '/Applications/GBF.app/Contents/MacOS/GBF',
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('api.github.com')) {
          return new Response('rate limit', { status: 403 })
        }
        if (u === `${REPO_URL}/releases/latest`) {
          return new Response(JSON.stringify({ id: 471733803, tag_name: 'v1.5.0' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }
        if (u === `${REPO_URL}/releases.atom`) {
          startedCount += 1
          if (startedCount === 2) bothStarted()
          return await new Promise<Response>((resolve) => {
            resolveAtom = resolve
          })
        }
        if (u === `${REPO_URL}/releases/expanded_assets/v1.5.0`) {
          startedCount += 1
          if (startedCount === 2) bothStarted()
          return await new Promise<Response>((resolve) => {
            resolveAssets = resolve
          })
        }
        return new Response('Not Found', { status: 404 })
      }) as typeof fetch,
    })

    const pending = mgr.checkForUpdates({ manual: true })
    await enrichmentStarted
    mgr.dispose()
    resolveAtom(new Response(buildSampleAtomXml(), { status: 200 }))
    resolveAssets(new Response(buildSampleExpandedAssetsHtml(), { status: 200 }))

    const finalState = await pending
    expect(finalState.phase).toBe('checking')
    expect(finalState.availableVersion).toBeNull()
  })

  it('falls back to expanded_assets for NSIS direct-link drawer when GitHub tag API returns 403', async () => {
    const adapter = new MockAutoUpdater()
    let resolveEnrichment!: () => void
    const enriched = new Promise<void>((resolve) => {
      resolveEnrichment = resolve
    })

    const mgr = new UpdaterManager({
      currentVersion: '1.4.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      resourcesPath: 'C:\\App\\resources',
      execPath: 'C:\\App\\GBF Accelerator Browser.exe',
      fsExistsSync: (p) => p.endsWith('app-update.yml'),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'Uninstall GBF Accelerator Browser.exe'],
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      updaterAdapter: adapter,
      showPromptDialogFn: async () => 'not-now',
      onStateChanged: (state) => {
        if (state.availableAssets.length > 0) {
          resolveEnrichment()
        }
      },
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('api.github.com')) {
          return new Response('rate limit', { status: 403 })
        }
        if (u === `${REPO_URL}/releases/expanded_assets/v1.5.0`) {
          return new Response(buildSampleExpandedAssetsHtml(), { status: 200 })
        }
        return new Response('Not Found', { status: 404 })
      }) as typeof fetch,
    })

    const checkPromise = mgr.checkForUpdates({ manual: true })
    adapter.emit('update-available', {
      version: '1.5.0',
      releaseDate: '2026-12-07T02:25:51Z',
      releaseNotes: '## 更新内容\n- Fix',
    })
    await checkPromise
    await enriched

    const state = mgr.getState()
    expect(state.availableAssets).toHaveLength(3)
    expect(state.selectedAsset?.kind).toBe('nsis')
    expect(state.selectedAsset?.name).toBe('GBF-Accelerator-Browser-Setup-1.5.0.exe')
    expect(state.selectedAsset?.sha256).toBe(SAMPLE_EXE_SHA)
    mgr.dispose()
  })

  it('prompts for confirmation before NSIS quitAndInstall when cache_dir is inside install dir', async () => {
    const adapter = new MockAutoUpdater()
    const shutdownSpy = vi.fn(async () => {})
    let confirmResult = false
    const confirmSpy = vi.fn(async () => confirmResult)

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      resourcesPath: 'C:\\App\\resources',
      execPath: 'C:\\App\\GBF Accelerator Browser.exe',
      fsExistsSync: (p) => p.endsWith('app-update.yml'),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'Uninstall GBF Accelerator Browser.exe'],
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      updaterAdapter: adapter,
      showPromptDialogFn: async () => 'not-now',
      onBeforeInstallShutdown: shutdownSpy,
      getCacheDirRisk: () => ({
        kind: 'inside-nsis-install-dir',
        installDir: 'C:\\App',
        recommendedDir: 'C:\\Users\\Alice\\AppData\\Roaming\\GBF Accelerator Browser\\cache\\gbf\\https',
      }),
      confirmInstallWithCacheRiskFn: confirmSpy,
    })

    await mgr.checkForUpdates({ manual: true })
    adapter.emit('update-downloaded', { version: '1.9.0' })
    expect(mgr.getState().phase).toBe('downloaded')

    // User cancels -> no shutdown, no quitAndInstall, phase stays downloaded without error
    const cancelled = await mgr.installUpdate()
    expect(cancelled).toEqual({ ok: false })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(shutdownSpy).not.toHaveBeenCalled()
    expect(adapter.quitAndInstallCalls).toHaveLength(0)
    expect(mgr.getState().phase).toBe('downloaded')
    expect(mgr.getState().error).toBeNull()

    // User explicitly confirms -> proceeds cleanly
    confirmResult = true
    const confirmed = await mgr.installUpdate()
    expect(confirmed).toEqual({ ok: true })
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(shutdownSpy).toHaveBeenCalledTimes(1)
    expect(adapter.quitAndInstallCalls).toEqual([[false, true]])
    mgr.dispose()
  })

  it('prompts for confirmation before portable self-update when cache_dir is inside portable managed dir', async () => {
    const shutdownSpy = vi.fn(async () => {})
    const launchSwapperSpy = vi.fn(() => 'C:\\Temp\\swap.ps1')
    const afterDetachedSpy = vi.fn()
    let confirmResult = false
    const confirmSpy = vi.fn(async () => confirmResult)

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: 'D:\\Portable\\GBF Accelerator Browser.exe',
      userDataPath: 'D:\\Portable\\data',
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      onBeforeInstallShutdown: shutdownSpy,
      onAfterDetachedLaunch: afterDetachedSpy,
      launchPortableSwapperFn: launchSwapperSpy,
      getCacheDirRisk: () => ({
        kind: 'inside-portable-managed-dir',
        installDir: 'D:\\Portable',
        recommendedDir: 'D:\\Portable\\data\\cache\\gbf\\https',
      }),
      confirmInstallWithCacheRiskFn: confirmSpy,
    })

    // Seed downloaded portable state directly for focused install guard testing
    const internal = mgr as unknown as {
      state: { phase: string }
      stagedPortable: { targetDir: string; unpackedDir: string; stagingDir: string; exeName: string }
    }
    internal.state.phase = 'downloaded'
    internal.stagedPortable = {
      targetDir: 'D:\\Portable',
      unpackedDir: 'D:\\Portable\\data\\_update_staging\\unpacked',
      stagingDir: 'D:\\Portable\\data\\_update_staging',
      exeName: 'GBF Accelerator Browser.exe',
    }

    const cancelled = await mgr.installUpdate()
    expect(cancelled).toEqual({ ok: false })
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    expect(shutdownSpy).not.toHaveBeenCalled()
    expect(launchSwapperSpy).not.toHaveBeenCalled()

    confirmResult = true
    const confirmed = await mgr.installUpdate()
    expect(confirmed).toEqual({ ok: true })
    expect(confirmSpy).toHaveBeenCalledTimes(2)
    expect(shutdownSpy).toHaveBeenCalledTimes(1)
    expect(launchSwapperSpy).toHaveBeenCalledTimes(1)
    expect(afterDetachedSpy).toHaveBeenCalledTimes(1)
    mgr.dispose()
  })
})

describe('UpdaterManager layered portable patch orchestration', () => {
  const portableDir = process.platform === 'win32' ? 'D:\\Portable' : '/mock/portable'
  const portableExe = path.join(portableDir, 'GBF Accelerator Browser.exe')
  const mkRuntimeExists = (appDir: string) => {
    const set = new Set([
      path.join(appDir, 'GBF Accelerator Browser.exe'),
      path.join(appDir, 'resources.pak'),
      path.join(appDir, 'chrome_100_percent.pak'),
      path.join(appDir, 'v8_context_snapshot.bin'),
      path.join(appDir, 'icudtl.dat'),
      path.join(appDir, 'ffmpeg.dll'),
      path.join(appDir, 'locales', 'en-US.pak'),
    ])
    return (p: string) => set.has(p)
  }

  it('issues zero asset-repo requests for NSIS, macOS, download-only, non-x64, up-to-date, incomplete runtime, or customFeedUrl', async () => {
    const baseMainLatest = (tag = 'v1.9.0') =>
      new Response(
        JSON.stringify({
          tag_name: tag,
          published_at: '2027-01-01T00:00:00Z',
          body: 'notes',
          assets: [
            {
              name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
              browser_download_url:
                'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip',
              size: 1000,
              digest: `sha256:${'a'.repeat(64)}`,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )

    const cases: Array<Record<string, unknown>> = [
      { platform: 'darwin', arch: 'arm64', isDirWritableFn: () => true },
      { platform: 'win32', arch: 'x64', isDirWritableFn: () => false }, // download-only
      { platform: 'win32', arch: 'arm64', isDirWritableFn: () => true },
      { platform: 'win32', arch: 'x64', isDirWritableFn: () => true, fsExistsSync: () => false }, // incomplete runtime
      { platform: 'win32', arch: 'x64', isDirWritableFn: () => true, tag: 'v1.8.0' }, // up to date
    ]

    for (const c of cases) {
      const requested: string[] = []
      const mgr = new UpdaterManager({
        currentVersion: '1.8.0',
        isPackaged: true,
        execPath: portableExe,
        userDataPath: path.join(portableDir, 'data'),
        electronVersion: '45.8.3',
        fsExistsSync: (c.fsExistsSync as ((p: string) => boolean) | undefined) ?? mkRuntimeExists(portableDir),
        fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'not-now',
        fetchFn: (async (url: string | URL | Request) => {
          requested.push(String(url))
          return baseMainLatest((c.tag as string) ?? 'v1.9.0')
        }) as typeof fetch,
        ...c,
      })
      await mgr.checkForUpdates({ manual: true })
      expect(requested.some((u) => u.includes('GBF-Accelerator-Assets'))).toBe(false)
      mgr.dispose()
    }

    // NSIS mode & customFeedUrl also never query the asset repo.
    const nsisRequested: string[] = []
    const adapter = new MockAutoUpdater()
    const nsisMgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: 'C:\\App\\GBF.exe',
      resourcesPath: 'C:\\App\\resources',
      customFeedUrl: 'http://127.0.0.1:9999/feed',
      electronVersion: '45.8.3',
      updaterAdapter: adapter,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      fetchFn: (async (url: string | URL | Request) => {
        nsisRequested.push(String(url))
        return baseMainLatest()
      }) as typeof fetch,
    })
    await nsisMgr.checkForUpdates({ manual: true })
    expect(nsisRequested.some((u) => u.includes('GBF-Accelerator-Assets'))).toBe(false)
    nsisMgr.dispose()
  })

  it('probes SHA256SUMS.txt directly (0 api.github.com patch calls) even after main repo 429 web fallback, and hides .json from availableAssets', async () => {
    const manifestName = 'portable-manifest-electron45.8.3.json'
    const manifestSha = 'b'.repeat(64)
    const calls: string[] = []

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: portableExe,
      userDataPath: os.tmpdir(),
      electronVersion: '45.8.3',
      fsExistsSync: mkRuntimeExists(portableDir),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        calls.push(u)
        if (u === 'https://api.github.com/repos/Sagisawa/GBF-Accelerator-Browser/releases/latest') {
          return new Response('rate limit', { status: 429 })
        }
        if (u === 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/latest') {
          return new Response(
            JSON.stringify({ tag_name: 'v1.9.0', published_at: '2027-01-01T00:00:00Z', body: 'notes' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        if (u.includes('/releases/expanded_assets/v1.9.0')) {
          return new Response(
            `<ul><li><a href="/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip">zip</a> sha256:${'a'.repeat(64)}</li></ul>`,
            { status: 200, headers: { 'Content-Type': 'text/html' } },
          )
        }
        if (u === 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.9.0/SHA256SUMS.txt') {
          return new Response(null, {
            status: 302,
            headers: { location: 'https://objects.githubusercontent.com/assets/SHA256SUMS.txt' },
          })
        }
        if (u === 'https://objects.githubusercontent.com/assets/SHA256SUMS.txt') {
          return new Response(`${manifestSha} *${manifestName}\n`, { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    const state = await mgr.checkForUpdates({ manual: true })
    expect(state.selectedAsset).toMatchObject({
      kind: 'win-portable-manifest',
      name: manifestName,
      sha256: manifestSha,
      electronVersion: '45.8.3',
    })
    expect(state.availableAssets).toHaveLength(1)
    expect(state.availableAssets[0].kind).toBe('win-zip')
    expect(calls.some((u) => u.includes('api.github.com') && u.includes('Assets'))).toBe(false)
    mgr.dispose()
  })

  it('silently falls back to main win-zip on asset-repo 404, wrong electron version, or untrusted redirect', async () => {
    const scenarios = [
      () => new Response('missing', { status: 404 }),
      () => new Response(`${'c'.repeat(64)} *portable-manifest-electron99.0.0.json\n`, { status: 200 }),
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example/SHA256SUMS.txt' } }),
    ]

    for (const sumsHandler of scenarios) {
      const mgr = new UpdaterManager({
        currentVersion: '1.8.0',
        isPackaged: true,
        platform: 'win32',
        arch: 'x64',
        execPath: portableExe,
        userDataPath: os.tmpdir(),
        electronVersion: '45.8.3',
        fsExistsSync: mkRuntimeExists(portableDir),
        fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
        isDirWritableFn: () => true,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'not-now',
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          if (u.includes('/releases/latest')) {
            return new Response(
              JSON.stringify({
                tag_name: 'v1.9.0',
                assets: [
                  {
                    name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
                    browser_download_url:
                      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip',
                    size: 1000,
                    digest: `sha256:${'a'.repeat(64)}`,
                  },
                ],
              }),
              { status: 200 },
            )
          }
          return sumsHandler()
        }) as typeof fetch,
      })

      const state = await mgr.checkForUpdates({ manual: true })
      expect(state.selectedAsset?.kind).toBe('win-zip')
      mgr.dispose()
    }
  })

  it('never falls back to full win-zip when the user cancels during manifest verification', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-cancel-patch-'))
    const requested: string[] = []
    let releaseManifest!: () => void
    let manifestStarted!: () => void
    const manifestStartedPromise = new Promise<void>((resolve) => {
      manifestStarted = resolve
    })
    const manifestHoldPromise = new Promise<void>((resolve) => {
      releaseManifest = resolve
    })

    const manifestName = 'portable-manifest-electron45.8.3.json'
    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: portableExe,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: mkRuntimeExists(portableDir),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        requested.push(u)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
                  browser_download_url:
                    'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip',
                  size: 1000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${manifestName}\n`, { status: 200 })
        }
        if (u.endsWith(`/${manifestName}`)) {
          manifestStarted()
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => reject(new DOMException('aborted', 'AbortError'))
            if (init?.signal?.aborted) return onAbort()
            init?.signal?.addEventListener('abort', onAbort, { once: true })
            void manifestHoldPromise.then(resolve)
          })
          return new Response('{}', { status: 200 })
        }
        return new Response('unexpected', { status: 500 })
      }) as typeof fetch,
    })

    try {
      await mgr.checkForUpdates({ manual: true })
      const dlPromise = mgr.downloadUpdate()
      await manifestStartedPromise
      expect(mgr.getState().stageNote).toBe('verifying')
      mgr.cancelDownload()
      releaseManifest()
      const finalState = await dlPromise
      expect(finalState.phase).toBe('available')
      expect(finalState.selectedAsset?.kind).toBe('win-portable-manifest')
      expect(requested.some((u) => u.endsWith('-win.zip'))).toBe(false)
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('falls back once to full win-zip when manifest hash verification fails', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-fallback-sha-'))
    const zipBytes = Buffer.from('full-win-zip-bytes')
    const zipSha = crypto.createHash('sha256').update(zipBytes).digest('hex')
    const manifestName = 'portable-manifest-electron45.8.3.json'
    const zipDownloads: string[] = []
    const stageSpy = vi.fn(async () => ({
      unpackedRootDir: path.join(tmpDir, '_update_staging', 'unpacked'),
      exeName: 'GBF Accelerator Browser.exe',
    }))
    const launchSpy = vi.fn(() => 'C:\\Temp\\swap.ps1')

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: portableExe,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: mkRuntimeExists(portableDir),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      stagePortableZipFn: stageSpy,
      launchPortableSwapperFn: launchSpy,
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
                  browser_download_url:
                    'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip',
                  size: zipBytes.length,
                  digest: `sha256:${zipSha}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${manifestName}\n`, { status: 200 })
        }
        if (u.endsWith(`/${manifestName}`)) {
          return new Response('{"tampered":true}', { status: 200 })
        }
        if (u.endsWith('-win.zip')) {
          zipDownloads.push(u)
          return new Response(zipBytes, {
            status: 200,
            headers: { 'Content-Length': String(zipBytes.length) },
          })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    try {
      await mgr.checkForUpdates({ manual: true })
      const state = await mgr.downloadUpdate()
      expect(state.phase).toBe('downloaded')
      expect(state.selectedAsset?.kind).toBe('win-zip')
      expect(zipDownloads).toHaveLength(1)
      expect(stageSpy).toHaveBeenCalledTimes(1)
      expect(await mgr.installUpdate()).toEqual({ ok: true })
      expect(launchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ patchMode: 'full' }),
      )
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('returns the full win-zip URL (never the .json manifest) from getAssetDownloadUrl when omitted', async () => {
    const manifestName = 'portable-manifest-electron45.8.3.json'
    const fullZipUrl =
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip'
    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: portableExe,
      userDataPath: os.tmpdir(),
      electronVersion: '45.8.3',
      fsExistsSync: mkRuntimeExists(portableDir),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
                  browser_download_url: fullZipUrl,
                  size: 1000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${manifestName}\n`, { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    await mgr.checkForUpdates({ manual: true })
    expect(mgr.getState().selectedAsset?.kind).toBe('win-portable-manifest')
    expect(mgr.getAssetDownloadUrl()).toEqual({ ok: true, url: fullZipUrl })
    mgr.dispose()
  })

  it('rejects a silently redirected untrusted response URL when probing SHA256SUMS.txt', async () => {
    const manifestName = 'portable-manifest-electron45.8.3.json'
    const fullZipUrl =
      'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-win.zip'
    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'win32',
      arch: 'x64',
      execPath: portableExe,
      userDataPath: os.tmpdir(),
      electronVersion: '45.8.3',
      fsExistsSync: mkRuntimeExists(portableDir),
      fsReaddirSync: () => ['GBF Accelerator Browser.exe', 'resources', 'locales'],
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-win.zip',
                  browser_download_url: fullZipUrl,
                  size: 1000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          const spoofed = new Response(`${'b'.repeat(64)} *${manifestName}\n`, { status: 200 })
          Object.defineProperty(spoofed, 'url', {
            value: 'https://evil.example.com/SHA256SUMS.txt',
          })
          return spoofed
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    const checked = await mgr.checkForUpdates({ manual: true })
    expect(checked.selectedAsset?.kind).toBe('win-zip')
    mgr.dispose()
  })
})

describe('UpdaterManager macOS universal layered updates', () => {
  const macBundleDir = '/Applications/GBF Accelerator Browser.app'
  const macExeName = 'GBF Accelerator Browser'
  const macExecPath = `${macBundleDir}/Contents/MacOS/${macExeName}`
  const macManifestName = 'portable-manifest-darwin-universal-electron45.8.3.json'
  const macDmgUrl =
    'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.9.0/GBF-Accelerator-Browser-1.9.0-universal.dmg'
  const macHostTools = [
    '/bin/sh',
    '/usr/bin/rsync',
    '/usr/bin/codesign',
    '/usr/libexec/PlistBuddy',
    '/usr/bin/plutil',
    '/usr/bin/open',
    '/usr/bin/unzip',
  ]

  function makeMacExists(): (p: string) => boolean {
    const existing = new Set([
      `${macBundleDir}/Contents/Info.plist`,
      macExecPath,
      `${macBundleDir}/Contents/Frameworks/Electron Framework.framework/Electron Framework`,
      `${macBundleDir}/Contents/Resources/app.asar`,
      `${macBundleDir}/Contents/_CodeSignature/CodeResources`,
      ...macHostTools,
    ])
    return (p) => existing.has(p)
  }

  it('probes darwin manifest on writable .app, hides manifest from direct links, returns .dmg URL, and launches mac swapper', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-patch-'))
    const downloadsDir = path.join(tmpDir, 'downloads')
    const mockStagingDir = '/tmp/updater-mac-patch/_update_staging'
    const mockStagedResourcesDir = `${mockStagingDir}/rebuilt/resources`
    const asarHeaderSha = 'e'.repeat(64)
    const launchMacSpy = vi.fn(() => '/tmp/gbf-mac-update.sh')
    const beforeShutdownSpy = vi.fn(async () => {})
    const afterLaunchSpy = vi.fn()
    const runLayeredSpy = vi.fn(async () => ({
      staged: {
        platform: 'darwin' as const,
        targetDir: macBundleDir,
        stagedResourcesDir: mockStagedResourcesDir,
        stagingDir: mockStagingDir,
        exeName: macExeName,
        patchMode: 'resources-only' as const,
        appVersion: '1.9.0',
        engineRelPath: 'engine/Chrome',
        asarHeaderSha256: asarHeaderSha,
      },
      downloadedFilePath: `${mockStagedResourcesDir}/app.asar`,
      totalBytes: 1_234_567,
    }))

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      execPath: macExecPath,
      downloadsPath: downloadsDir,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: makeMacExists(),
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      runPortableLayeredUpdateFn: runLayeredSpy,
      launchMacPortableSwapperFn: launchMacSpy,
      onBeforeInstallShutdown: beforeShutdownSpy,
      onAfterDetachedLaunch: afterLaunchSpy,
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                  browser_download_url: macDmgUrl,
                  size: 160_000_000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (
          u ===
          'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.9.0/SHA256SUMS.txt'
        ) {
          return new Response(`${'b'.repeat(64)} *${macManifestName}\n`, { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    try {
      const checked = await mgr.checkForUpdates({ manual: true })
      expect(checked.installMode).toBe('portable')
      expect(checked.selectedAsset).toMatchObject({
        kind: 'mac-portable-manifest',
        name: macManifestName,
        sha256: 'b'.repeat(64),
        electronVersion: '45.8.3',
      })
      expect(checked.availableAssets.some((a) => a.name.endsWith('.json'))).toBe(false)
      expect(mgr.getAssetDownloadUrl()).toEqual({ ok: true, url: macDmgUrl })

      const downloaded = await mgr.downloadUpdate()
      expect(downloaded.phase).toBe('downloaded')
      expect(downloaded.canOpenDownloadedFile).toBe(false)
      expect(runLayeredSpy).toHaveBeenCalledWith(
        expect.objectContaining({ targetPlatform: 'darwin' }),
      )

      expect(await mgr.installUpdate()).toEqual({ ok: true })
      expect(beforeShutdownSpy).toHaveBeenCalledTimes(1)
      expect(launchMacSpy).toHaveBeenCalledWith({
        pid: process.pid,
        appBundleDir: macBundleDir,
        stagedResourcesDir: mockStagedResourcesDir,
        stagingDir: mockStagingDir,
        exeName: macExeName,
        engineRelPath: 'engine/Chrome',
        appVersion: '1.9.0',
        asarHeaderSha256: asarHeaderSha,
      })
      expect(afterLaunchSpy).toHaveBeenCalledTimes(1)
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('makes zero assets-repo requests on /Volumes, AppTranslocation, or read-only .app bundles', async () => {
    const scenarios = [
      { execPath: '/Volumes/GBF/GBF.app/Contents/MacOS/GBF', writable: true },
      {
        execPath: '/private/var/folders/a/b/T/AppTranslocation/123/d/GBF.app/Contents/MacOS/GBF',
        writable: true,
      },
      { execPath: macExecPath, writable: false },
    ]

    for (const s of scenarios) {
      const requested: string[] = []
      const mgr = new UpdaterManager({
        currentVersion: '1.8.0',
        isPackaged: true,
        platform: 'darwin',
        arch: 'arm64',
        execPath: s.execPath,
        userDataPath: os.tmpdir(),
        electronVersion: '45.8.3',
        fsExistsSync: makeMacExists(),
        isDirWritableFn: () => s.writable,
        getAutoCheckUpdates: () => true,
        getIgnoredVersion: () => null,
        setIgnoredVersion: () => {},
        getLanguage: () => 'zh',
        showPromptDialogFn: async () => 'not-now',
        fetchFn: (async (url: string | URL | Request) => {
          const u = String(url)
          requested.push(u)
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                  browser_download_url: macDmgUrl,
                  size: 1000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }) as typeof fetch,
      })

      const state = await mgr.checkForUpdates({ manual: true })
      expect(state.installMode).toBe('download-only')
      expect(state.selectedAsset?.kind).toBe('mac-dmg')
      expect(requested.some((u) => u.includes('GBF-Accelerator-Assets'))).toBe(false)
      mgr.dispose()
    }
  })

  it('falls back once to .dmg in downloadsPath with installMode=download-only when mac patch fails, and skips fallback on cancel', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-fallback-'))
    const downloadsDir = path.join(tmpDir, 'Downloads')
    const dmgBytes = Buffer.from('universal-dmg-bytes')
    const dmgSha = crypto.createHash('sha256').update(dmgBytes).digest('hex')
    const dmgDownloads: string[] = []

    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      execPath: macExecPath,
      downloadsPath: downloadsDir,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: makeMacExists(),
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                  browser_download_url: macDmgUrl,
                  size: dmgBytes.length,
                  digest: `sha256:${dmgSha}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${macManifestName}\n`, { status: 200 })
        }
        if (u.endsWith(`/${macManifestName}`)) {
          return new Response('{"corrupt":true}', { status: 200 })
        }
        if (u.endsWith('.dmg')) {
          dmgDownloads.push(u)
          return new Response(dmgBytes, {
            status: 200,
            headers: { 'Content-Length': String(dmgBytes.length) },
          })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    try {
      const checked = await mgr.checkForUpdates({ manual: true })
      expect(checked.installMode).toBe('portable')
      const dl = await mgr.downloadUpdate()
      expect(dl.phase).toBe('downloaded')
      expect(dl.installMode).toBe('download-only')
      expect(dl.selectedAsset?.kind).toBe('mac-dmg')
      expect(dl.canOpenDownloadedFile).toBe(true)
      expect(dl.downloadedFilePath).toBe(
        path.join(downloadsDir, 'GBF-Accelerator-Browser-1.9.0-universal.dmg'),
      )
      expect(dmgDownloads).toHaveLength(1)
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    // Cancel path must never fall back to .dmg.
    const cancelTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-cancel-'))
    const cancelRequests: string[] = []
    let releaseManifest!: () => void
    let manifestStarted!: () => void
    const startedPromise = new Promise<void>((r) => {
      manifestStarted = r
    })
    const holdPromise = new Promise<void>((r) => {
      releaseManifest = r
    })
    const cancelMgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      execPath: macExecPath,
      downloadsPath: path.join(cancelTmp, 'Downloads'),
      userDataPath: cancelTmp,
      electronVersion: '45.8.3',
      fsExistsSync: makeMacExists(),
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      fetchFn: (async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url)
        cancelRequests.push(u)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                  browser_download_url: macDmgUrl,
                  size: dmgBytes.length,
                  digest: `sha256:${dmgSha}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${macManifestName}\n`, { status: 200 })
        }
        if (u.endsWith(`/${macManifestName}`)) {
          manifestStarted()
          await new Promise<void>((resolve, reject) => {
            const onAbort = () => reject(new DOMException('aborted', 'AbortError'))
            if (init?.signal?.aborted) return onAbort()
            init?.signal?.addEventListener('abort', onAbort, { once: true })
            void holdPromise.then(resolve)
          })
          return new Response('{}', { status: 200 })
        }
        return new Response('unexpected', { status: 500 })
      }) as typeof fetch,
    })

    try {
      await cancelMgr.checkForUpdates({ manual: true })
      const dlPromise = cancelMgr.downloadUpdate()
      await startedPromise
      cancelMgr.cancelDownload()
      releaseManifest()
      const finalState = await dlPromise
      expect(finalState.phase).toBe('available')
      expect(finalState.installMode).toBe('portable')
      expect(cancelRequests.some((u) => u.endsWith('.dmg'))).toBe(false)
    } finally {
      cancelMgr.dispose()
      fs.rmSync(cancelTmp, { recursive: true, force: true })
    }
  })

  it('resets state.installMode back to download-only on subsequent not-available checks and blocks bad swapper args before shutdown', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-reset-'))
    let latestTag = 'v1.9.0'
    const shutdownSpy = vi.fn(async () => {})
    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      execPath: macExecPath,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: makeMacExists(),
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      onBeforeInstallShutdown: shutdownSpy,
      runPortableLayeredUpdateFn: async () => ({
        staged: {
          platform: 'darwin',
          targetDir: macBundleDir,
          stagedResourcesDir: '/tmp/updater-mac-reset/rebuilt/resources',
          stagingDir: `${macBundleDir}/Contents/Resources/_bad`,
          exeName: macExeName,
          patchMode: 'resources-only',
          appVersion: '1.9.0',
          engineRelPath: 'engine/Chrome',
          asarHeaderSha256: 'a'.repeat(64),
        },
        downloadedFilePath: '/tmp/updater-mac-reset/app.asar',
        totalBytes: 100,
      }),
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: latestTag,
              assets:
                latestTag === 'v1.9.0'
                  ? [
                      {
                        name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                        browser_download_url: macDmgUrl,
                        size: 1000,
                        digest: `sha256:${'a'.repeat(64)}`,
                      },
                    ]
                  : [],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${macManifestName}\n`, { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    try {
      const available = await mgr.checkForUpdates({ manual: true })
      expect(available.installMode).toBe('portable')
      await mgr.downloadUpdate()
      const badInstall = await mgr.installUpdate()
      expect(badInstall.ok).toBe(false)
      expect(badInstall.error).toMatch(/outside appBundleDir/)
      expect(shutdownSpy).not.toHaveBeenCalled()

      latestTag = 'v1.8.0'
      const upToDate = await mgr.checkForUpdates({ manual: true })
      expect(upToDate.phase).toBe('not-available')
      expect(upToDate.installMode).toBe('download-only')
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('blocks macOS installUpdate before shutdown when required host tools disappear after check', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'updater-mac-tools-'))
    const shutdownSpy = vi.fn(async () => {})
    let toolAvailable = true
    const baseExists = makeMacExists()
    const mgr = new UpdaterManager({
      currentVersion: '1.8.0',
      isPackaged: true,
      platform: 'darwin',
      arch: 'arm64',
      execPath: macExecPath,
      userDataPath: tmpDir,
      electronVersion: '45.8.3',
      fsExistsSync: (p) => (p === '/usr/bin/rsync' ? toolAvailable : baseExists(p)),
      isDirWritableFn: () => true,
      getAutoCheckUpdates: () => true,
      getIgnoredVersion: () => null,
      setIgnoredVersion: () => {},
      getLanguage: () => 'zh',
      showPromptDialogFn: async () => 'not-now',
      onBeforeInstallShutdown: shutdownSpy,
      runPortableLayeredUpdateFn: async () => ({
        staged: {
          platform: 'darwin',
          targetDir: macBundleDir,
          stagedResourcesDir: '/tmp/updater-mac-tools/rebuilt/resources',
          stagingDir: '/tmp/updater-mac-tools',
          exeName: macExeName,
          patchMode: 'resources-only',
          appVersion: '1.9.0',
          engineRelPath: 'engine/Chrome',
          asarHeaderSha256: 'a'.repeat(64),
        },
        downloadedFilePath: '/tmp/updater-mac-tools/rebuilt/resources/app.asar',
        totalBytes: 100,
      }),
      fetchFn: (async (url: string | URL | Request) => {
        const u = String(url)
        if (u.includes('/releases/latest')) {
          return new Response(
            JSON.stringify({
              tag_name: 'v1.9.0',
              assets: [
                {
                  name: 'GBF-Accelerator-Browser-1.9.0-universal.dmg',
                  browser_download_url: macDmgUrl,
                  size: 1000,
                  digest: `sha256:${'a'.repeat(64)}`,
                },
              ],
            }),
            { status: 200 },
          )
        }
        if (u.endsWith('/SHA256SUMS.txt')) {
          return new Response(`${'b'.repeat(64)} *${macManifestName}\n`, { status: 200 })
        }
        return new Response('not found', { status: 404 })
      }) as typeof fetch,
    })

    try {
      await mgr.checkForUpdates({ manual: true })
      await mgr.downloadUpdate()
      toolAvailable = false
      const res = await mgr.installUpdate()
      expect(res.ok).toBe(false)
      expect(res.error).toMatch(/system tools/i)
      expect(shutdownSpy).not.toHaveBeenCalled()
    } finally {
      mgr.dispose()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
