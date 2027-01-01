// @vitest-environment happy-dom
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagnosticsApi, DiagnosticsSnapshot } from '@shared/diagnostics'
import type { AppLanguage } from '@shared/types'
import { translate } from '@shared/i18n'

const REAL_DIAGNOSTICS_HTML = fs.readFileSync(
  path.resolve(process.cwd(), 'src/renderer/diagnostics.html'),
  'utf8',
)
const REAL_DIAGNOSTICS_BODY =
  /<body>([\s\S]*?)<\/body>/i
    .exec(REAL_DIAGNOSTICS_HTML)?.[1]
    ?.replace(/<script[\s\S]*?<\/script>/gi, '') ?? ''
const REAL_DIAGNOSTICS_TITLE = /<title>([\s\S]*?)<\/title>/i.exec(REAL_DIAGNOSTICS_HTML)?.[1] ?? ''
const REAL_DIAGNOSTICS_LANG = /<html\s+lang="([^"]+)"/i.exec(REAL_DIAGNOSTICS_HTML)?.[1] ?? 'zh-CN'

function mountDiagnosticsDom(): void {
  expect(REAL_DIAGNOSTICS_BODY.trim().length).toBeGreaterThan(0)
  document.documentElement.lang = REAL_DIAGNOSTICS_LANG
  document.title = REAL_DIAGNOSTICS_TITLE
  document.body.innerHTML = REAL_DIAGNOSTICS_BODY
}

function makeSnapshot(language: AppLanguage): DiagnosticsSnapshot {
  return {
    enabled: true,
    startedAt: '2027-01-01T00:00:00.000Z',
    uptimeMs: 1000,
    entries: [],
    processMetrics: [],
    environment: {
      appVersion: '1.10.0',
      platform: 'win32',
      arch: 'x64',
      osRelease: '10.0.26100',
      electronVersion: '45.8.3',
      chromiumVersion: '156.0.0',
      isPackaged: false,
      debugMarker: true,
      userDataPath: null,
      gameEntry: 'web',
      profileId: 'default',
      engineMode: 'spawned',
      engineError: null,
      engineBinary: 'GBF_Accelerator.exe',
      proxyPort: 8124,
      controlPort: 8125,
      caFingerprint256: 'ab12cd34ef567890',
      managedProxyMode: 'custom',
      upstreamProxy: null,
      followSystemProxy: false,
      theme: 'dark',
      language,
    },
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('diagnostics window renderer localization', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.useFakeTimers()
    mountDiagnosticsDom()
    delete (window as { diagnostics?: DiagnosticsApi }).diagnostics
  })

  afterEach(() => {
    vi.useRealTimers()
    delete (window as { diagnostics?: DiagnosticsApi }).diagnostics
  })

  it('initializes Japanese copy from query string and prioritizes live updates over stale snapshots', async () => {
    window.history.replaceState(null, '', '/diagnostics.html?lang=ja')

    let languageCb: ((language: AppLanguage) => void) | null = null
    let resolveSnapshot!: (snapshot: DiagnosticsSnapshot) => void
    const api: DiagnosticsApi = {
      getSnapshot: vi.fn(
        () =>
          new Promise<DiagnosticsSnapshot>((resolve) => {
            resolveSnapshot = resolve
          }),
      ),
      onEntry: vi.fn(() => () => {}),
      onLanguageChanged: vi.fn((cb) => {
        languageCb = cb
        return () => {}
      }),
      saveReport: vi.fn(async () => ({ ok: false, canceled: true })),
      copyReport: vi.fn(async () => true),
      openGameDevTools: vi.fn(async () => true),
      openBugReport: vi.fn(async () => ({ ok: true })),
    }
    ;(window as { diagnostics?: DiagnosticsApi }).diagnostics = api

    await import('@renderer/diagnostics')

    expect(document.documentElement.lang).toBe('ja')
    expect(document.title).toBe(translate('ja', 'diagnostics.windowTitle'))
    expect(document.getElementById('heading')?.textContent).toBe(
      translate('ja', 'diagnostics.heading'),
    )
    expect(document.getElementById('env')?.textContent).toBe(
      translate('ja', 'diagnostics.loadingEnv'),
    )
    expect(document.getElementById('copy')?.textContent).toBe('レポート全文をコピー')
    expect(document.getElementById('hint')?.textContent).toBe(
      translate('ja', 'diagnostics.redactionHint'),
    )

    // Live switch arriving before getSnapshot() resolves must not be clobbered by stale snapshot language.
    expect(languageCb).not.toBeNull()
    languageCb!('en')
    expect(document.documentElement.lang).toBe('en')
    expect(document.getElementById('copy')?.textContent).toBe(
      translate('en', 'diagnostics.copyBtn'),
    )
    expect(document.getElementById('env')?.textContent).toBe(
      translate('en', 'diagnostics.loadingEnv'),
    )

    resolveSnapshot(makeSnapshot('zh'))
    await flushMicrotasks()

    expect(document.documentElement.lang).toBe('en')
    expect(document.getElementById('env')?.textContent).toContain('app=1.10.0')

    // Once env metrics are rendered, subsequent language switches keep #env intact.
    languageCb!('zh')
    expect(document.documentElement.lang).toBe('zh-CN')
    expect(document.getElementById('env')?.textContent).toContain('app=1.10.0')
    expect(document.getElementById('copy')?.textContent).toBe(
      translate('zh', 'diagnostics.copyBtn'),
    )
  })

  it('re-translates active status text on live language change and clears it after timeout', async () => {
    window.history.replaceState(null, '', '/diagnostics.html?lang=en')

    let languageCb: ((language: AppLanguage) => void) | null = null
    const api: DiagnosticsApi = {
      getSnapshot: vi.fn(async () => makeSnapshot('en')),
      onEntry: vi.fn(() => () => {}),
      onLanguageChanged: vi.fn((cb) => {
        languageCb = cb
        return () => {}
      }),
      saveReport: vi.fn(async () => ({ ok: false, canceled: true })),
      copyReport: vi.fn(async () => true),
      openGameDevTools: vi.fn(async () => true),
    }
    ;(window as { diagnostics?: DiagnosticsApi }).diagnostics = api

    await import('@renderer/diagnostics')
    await flushMicrotasks()

    document.getElementById('copy')?.click()
    await flushMicrotasks()
    expect(document.getElementById('status')?.textContent).toBe(
      translate('en', 'diagnostics.statusCopied'),
    )

    languageCb!('ja')
    expect(document.getElementById('status')?.textContent).toBe('レポート全文をコピーしました。')

    vi.advanceTimersByTime(3200)
    expect(document.getElementById('status')?.textContent).toBe('')
  })

  it('keeps localized preload-missing status visible without auto-clearing', async () => {
    window.history.replaceState(null, '', '/diagnostics.html?lang=ja')

    await import('@renderer/diagnostics')
    await flushMicrotasks()

    expect(document.documentElement.lang).toBe('ja')
    expect(document.getElementById('status')?.textContent).toBe(
      translate('ja', 'diagnostics.statusPreloadMissing'),
    )

    vi.advanceTimersByTime(5000)
    expect(document.getElementById('status')?.textContent).toBe(
      translate('ja', 'diagnostics.statusPreloadMissing'),
    )
  })

  it('skips redundant DOM rewrites when snapshot language matches initial query language', async () => {
    window.history.replaceState(null, '', '/diagnostics.html?lang=en')

    const api: DiagnosticsApi = {
      getSnapshot: vi.fn(async () => makeSnapshot('en')),
      onEntry: vi.fn(() => () => {}),
      onLanguageChanged: vi.fn(() => () => {}),
      saveReport: vi.fn(async () => ({ ok: false, canceled: true })),
      copyReport: vi.fn(async () => true),
      openGameDevTools: vi.fn(async () => true),
    }
    ;(window as { diagnostics?: DiagnosticsApi }).diagnostics = api

    const headingEl = document.getElementById('heading')!
    const textContentDesc = Object.getOwnPropertyDescriptor(Element.prototype, 'textContent')!
    let headingWrites = 0
    Object.defineProperty(headingEl, 'textContent', {
      configurable: true,
      get() {
        return textContentDesc.get!.call(this)
      },
      set(value: string | null) {
        headingWrites += 1
        textContentDesc.set!.call(this, value)
      },
    })

    try {
      await import('@renderer/diagnostics')
      await flushMicrotasks()
    } finally {
      delete (headingEl as { textContent?: string | null }).textContent
    }

    expect(headingWrites).toBe(1)
    expect(headingEl.textContent).toBe(translate('en', 'diagnostics.heading'))
  })
})
