// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import type { UpdateStatusState } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import {
  getInstallPrimaryLabelKey,
  getUpdateProgressPercent,
  getUpdateTone,
  getVisibleIgnoredUpdateVersion,
  isActionableUpdatePhase,
  isUpdateBusy,
  resolveAvailableHintKey,
  resolveUpdateStatusMessage,
} from '@renderer/utils/updateUi'
import HeroUpdateBanner from '@renderer/views/settings/HeroUpdateBanner.vue'
import UpdateCard from '@renderer/views/settings/UpdateCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('getVisibleIgnoredUpdateVersion & UpdateCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('filters out ignored versions older than or equal to currentVersion', () => {
    expect(getVisibleIgnoredUpdateVersion('1.1.0', '1.1.1')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion('v1.1.0', '1.1.0')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion('1.2.0', '1.1.1')).toBe('1.2.0')
    expect(getVisibleIgnoredUpdateVersion('  ', '1.1.1')).toBeNull()
    expect(getVisibleIgnoredUpdateVersion(null, '1.1.1')).toBeNull()
  })

  it('hides stale skipped version note in UpdateCard when current version is newer', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.updateState.currentVersion = '1.1.1'
    store.appMeta.version = '1.1.1'
    store.appSettings.ignoredUpdateVersion = '1.1.0'

    const wrapper = mount(UpdateCard, {
      global: {
        plugins: [pinia],
      },
    })

    expect(wrapper.text()).not.toContain('已跳过自动提示版本 v1.1.0')
    wrapper.unmount()
  })

  it('shows skipped version note in UpdateCard when skipped version is newer than current version', () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.updateState.currentVersion = '1.1.1'
    store.appMeta.version = '1.1.1'
    store.appSettings.ignoredUpdateVersion = '1.2.0'

    const wrapper = mount(UpdateCard, {
      global: {
        plugins: [pinia],
      },
    })

    expect(wrapper.text()).toContain('已跳过自动提示版本 v1.2.0')
    wrapper.unmount()
  })

  it('renders PATCH badge and friendly label (not raw manifest filename) in UpdateCard and pulses on verifying', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.updateState = makeUpdateState({
      phase: 'available',
      installMode: 'portable',
      selectedAsset: {
        name: 'portable-manifest-electron45.8.3.json',
        url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.5.0/portable-manifest-electron45.8.3.json',
        size: 184533,
        sha256: 'a'.repeat(64),
        kind: 'win-portable-manifest',
        electronVersion: '45.8.3',
      },
    })

    const wrapper = mount(UpdateCard, { global: { plugins: [pinia] } })
    expect(wrapper.text()).toContain('PATCH')
    expect(wrapper.text()).toContain(translate('zh', 'settings.update.portablePatchLabel'))
    expect(wrapper.text()).not.toContain('portable-manifest-electron45.8.3.json')

    store.updateState = makeUpdateState({
      phase: 'downloading',
      installMode: 'portable',
      stageNote: 'verifying',
      progress: { percent: 0, transferred: 0, total: 0, bytesPerSecond: 0 },
    })
    await nextTick()
    const fill = wrapper.get('.bg-sky-500')
    expect(fill.classes()).toContain('animate-pulse')
    expect(fill.attributes('style')).toContain('width: 100%')
    wrapper.unmount()
  })
})

function makeUpdateState(overrides: Partial<UpdateStatusState> = {}): UpdateStatusState {
  return {
    phase: 'idle',
    currentVersion: '1.4.1',
    availableVersion: '1.5.0',
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'none',
    selectedAsset: null,
    availableAssets: [],
    platform: 'win32',
    downloadedFilePath: null,
    canOpenDownloadedFile: false,
    stageNote: null,
    isPackaged: true,
    dismissed: false,
    lastCheckedAt: null,
    error: null,
    ...overrides,
  }
}

describe('updateUi helpers', () => {
  const t = (key: string, params?: Record<string, string | number>) => translate('zh', key, params)

  it('clamps download progress percentage and derives busy/actionable states', () => {
    expect(getUpdateProgressPercent(makeUpdateState())).toBe(0)
    expect(
      getUpdateProgressPercent(
        makeUpdateState({ progress: { percent: -4, transferred: 0, total: 100, bytesPerSecond: 0 } }),
      ),
    ).toBe(0)
    expect(
      getUpdateProgressPercent(
        makeUpdateState({ progress: { percent: 42.6, transferred: 42, total: 100, bytesPerSecond: 1 } }),
      ),
    ).toBe(43)
    expect(
      getUpdateProgressPercent(
        makeUpdateState({ progress: { percent: 135, transferred: 100, total: 100, bytesPerSecond: 0 } }),
      ),
    ).toBe(100)

    expect(isUpdateBusy(makeUpdateState({ phase: 'checking' }))).toBe(true)
    expect(isUpdateBusy(makeUpdateState({ phase: 'downloading' }))).toBe(true)
    expect(isUpdateBusy(makeUpdateState({ phase: 'available' }))).toBe(false)

    expect(isActionableUpdatePhase('idle')).toBe(false)
    expect(isActionableUpdatePhase('checking')).toBe(false)
    expect(isActionableUpdatePhase('not-available')).toBe(false)
    expect(isActionableUpdatePhase('available')).toBe(true)
    expect(isActionableUpdatePhase('downloading')).toBe(true)
    expect(isActionableUpdatePhase('downloaded')).toBe(true)
    expect(isActionableUpdatePhase('error')).toBe(true)

    expect(getUpdateTone('error')).toBe('rose')
    expect(getUpdateTone('downloaded')).toBe('emerald')
    expect(getUpdateTone('available')).toBe('sky')
    expect(getUpdateTone('downloading')).toBe('sky')
    expect(getUpdateTone('checking')).toBe('neutral')
    expect(getUpdateTone('not-available')).toBe('neutral')

    expect(getInstallPrimaryLabelKey('portable')).toBe('settings.update.restartAndUpdateBtn')
    expect(getInstallPrimaryLabelKey('nsis')).toBe('settings.update.installNowBtn')
  })

  it('resolves status messages across all update phases and install modes', () => {
    expect(resolveUpdateStatusMessage(makeUpdateState({ phase: 'idle' }), t)).toBe('')
    expect(resolveUpdateStatusMessage(makeUpdateState({ phase: 'checking' }), t)).toBe(
      t('settings.update.statusChecking'),
    )
    expect(resolveUpdateStatusMessage(makeUpdateState({ phase: 'not-available' }), t)).toBe(
      t('settings.update.statusUpToDate'),
    )
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({ phase: 'available', availableVersion: '1.5.0' }),
        t,
      ),
    ).toBe(t('settings.update.statusAvailable', { version: '1.5.0' }))
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({
          phase: 'downloading',
          availableVersion: '1.5.0',
          progress: { percent: 67.4, transferred: 67, total: 100, bytesPerSecond: 1 },
        }),
        t,
      ),
    ).toBe(t('settings.update.statusDownloading', { version: '1.5.0', percent: 67 }))
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({ phase: 'downloading', availableVersion: '1.5.0', stageNote: 'extracting' }),
        t,
      ),
    ).toBe(t('settings.update.statusExtracting', { version: '1.5.0' }))
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({ phase: 'downloaded', availableVersion: '1.5.0', installMode: 'portable' }),
        t,
      ),
    ).toBe(t('settings.update.statusDownloadedPortable', { version: '1.5.0' }))
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({
          phase: 'downloaded',
          availableVersion: '1.5.0',
          installMode: 'download-only',
        }),
        t,
      ),
    ).toBe(t('settings.update.statusDownloadedPackage', { version: '1.5.0' }))
    expect(
      resolveUpdateStatusMessage(
        makeUpdateState({ phase: 'downloaded', availableVersion: '1.5.0', installMode: 'nsis' }),
        t,
      ),
    ).toBe(t('settings.update.statusDownloaded', { version: '1.5.0' }))
    expect(
      resolveUpdateStatusMessage(makeUpdateState({ phase: 'error', error: 'network timeout' }), t),
    ).toBe(t('settings.update.statusError', { error: 'network timeout' }))
    expect(resolveUpdateStatusMessage(makeUpdateState({ phase: 'error', error: null }), t)).toBe(
      t('settings.update.statusError', { error: t('common.unknownError') }),
    )
  })

  it('uses fallback release-page hint when selectedAsset is unavailable in portable or macOS mode', () => {
    expect(
      resolveAvailableHintKey(
        makeUpdateState({
          phase: 'available',
          installMode: 'portable',
          selectedAsset: null,
        }),
      ),
    ).toBe('settings.update.promptDetailPortable')

    expect(
      resolveAvailableHintKey(
        makeUpdateState({
          phase: 'available',
          installMode: 'portable',
          selectedAsset: {
            name: 'GBF-Accelerator-Browser-1.5.0-win.zip',
            url: 'https://github.com/Sagisawa/GBF-Accelerator-Browser/releases/download/v1.5.0/GBF-Accelerator-Browser-1.5.0-win.zip',
            size: 1024,
            sha256: null,
            kind: 'win-zip',
          },
        }),
      ),
    ).toBe('settings.update.portableHint')

    expect(
      resolveAvailableHintKey(
        makeUpdateState({
          phase: 'available',
          platform: 'darwin',
          installMode: 'portable',
          selectedAsset: {
            name: 'portable-manifest-darwin-universal-electron45.8.3.json',
            url: 'https://github.com/Sagisawa/GBF-Accelerator-Assets/releases/download/browser-v1.5.0/portable-manifest-darwin-universal-electron45.8.3.json',
            size: 1024,
            sha256: 'a'.repeat(64),
            kind: 'mac-portable-manifest',
          },
        }),
      ),
    ).toBe('settings.update.macPatchHint')

    const macDownloadedText = resolveUpdateStatusMessage(
      makeUpdateState({
        phase: 'downloaded',
        platform: 'darwin',
        availableVersion: '1.5.0',
        installMode: 'portable',
      }),
      t,
    )
    expect(macDownloadedText).toBe(translate('zh', 'settings.update.statusDownloadedMacPatch', { version: '1.5.0' }))
    expect(macDownloadedText).not.toContain('data')
  })
})

describe('HeroUpdateBanner.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('stays hidden on idle, checking, and not-available phases', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const wrapper = mount(HeroUpdateBanner, { global: { plugins: [pinia] } })

    for (const phase of ['idle', 'checking', 'not-available'] as const) {
      store.updateState = makeUpdateState({ phase })
      await nextTick()
      expect(wrapper.find('[data-testid="hero-update-banner"]').exists()).toBe(false)
    }

    wrapper.unmount()
  })

  it('renders available, downloading, downloaded, and error states and dispatches store actions', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)

    const openDialogSpy = vi.spyOn(store, 'openUpdateDialog').mockResolvedValue()
    const downloadSpy = vi.spyOn(store, 'downloadUpdate').mockResolvedValue(store.updateState)
    const openDownloadPageSpy = vi.spyOn(store, 'openUpdateDownloadPage').mockResolvedValue({ ok: true })
    const openDownloadedSpy = vi.spyOn(store, 'openDownloadedUpdate').mockResolvedValue({ ok: true })
    const installSpy = vi.spyOn(store, 'installUpdate').mockResolvedValue({ ok: true })

    const wrapper = mount(HeroUpdateBanner, { global: { plugins: [pinia] } })

    // Available with in-app download support
    store.updateState = makeUpdateState({
      phase: 'available',
      availableVersion: '1.5.0',
      canAutoInstall: true,
    })
    await nextTick()
    let banner = wrapper.get('[data-testid="hero-update-banner"]')
    expect(banner.text()).toContain('1.5.0')
    await banner
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.update.openDialogBtn')))!
      .trigger('click')
    expect(openDialogSpy).toHaveBeenCalledTimes(1)
    await banner
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.update.downloadBtn')))!
      .trigger('click')
    expect(downloadSpy).toHaveBeenCalledTimes(1)

    // Available without in-app download falls back to opening release page
    store.updateState = makeUpdateState({
      phase: 'available',
      availableVersion: '1.5.0',
      canAutoInstall: false,
      selectedAsset: null,
    })
    await nextTick()
    banner = wrapper.get('[data-testid="hero-update-banner"]')
    await banner
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.update.openDownloadPageBtn')))!
      .trigger('click')
    expect(openDownloadPageSpy).toHaveBeenCalledTimes(1)

    // Downloading shows progress bar width
    store.updateState = makeUpdateState({
      phase: 'downloading',
      availableVersion: '1.5.0',
      progress: { percent: 55.2, transferred: 55, total: 100, bytesPerSecond: 10 },
    })
    await nextTick()
    banner = wrapper.get('[data-testid="hero-update-banner"]')
    expect(banner.text()).toContain('55%')
    const progressFill = banner.get('.bg-sky-500')
    expect(progressFill.attributes('style')).toContain('width: 55%')

    // Downloaded (download-only) opens package
    store.updateState = makeUpdateState({
      phase: 'downloaded',
      availableVersion: '1.5.0',
      installMode: 'download-only',
    })
    await nextTick()
    banner = wrapper.get('[data-testid="hero-update-banner"]')
    await banner
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.update.openPackageBtn')))!
      .trigger('click')
    expect(openDownloadedSpy).toHaveBeenCalledTimes(1)

    // Downloaded (portable) restarts and updates
    store.updateState = makeUpdateState({
      phase: 'downloaded',
      availableVersion: '1.5.0',
      installMode: 'portable',
    })
    await nextTick()
    banner = wrapper.get('[data-testid="hero-update-banner"]')
    await banner
      .findAll('button')
      .find((b) => b.text().includes(translate('zh', 'settings.update.restartAndUpdateBtn')))!
      .trigger('click')
    expect(installSpy).toHaveBeenCalledTimes(1)

    // Error shows error message and allows opening details dialog
    store.updateState = makeUpdateState({
      phase: 'error',
      error: 'checksum mismatch',
    })
    await nextTick()
    banner = wrapper.get('[data-testid="hero-update-banner"]')
    expect(banner.text()).toContain('checksum mismatch')
    expect(banner.classes()).toContain('text-sys-red')

    wrapper.unmount()
  })
})
