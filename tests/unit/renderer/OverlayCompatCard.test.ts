// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { translate } from '@shared/i18n'
import { DEFAULT_APP_SETTINGS } from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import OverlayCompatCard from '@renderer/views/settings/OverlayCompatCard.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function createStore(overrides?: {
  disableDirectComposition?: boolean
  directCompositionDisabled?: boolean | undefined
  directCompositionDisabledByCli?: boolean
}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useShellStore(pinia)
  store.appSettings = reactive({
    ...DEFAULT_APP_SETTINGS,
    disableDirectComposition: overrides?.disableDirectComposition ?? false,
  })
  store.appMeta = reactive({
    ...store.appMeta,
    platform: 'win32' as const,
    directCompositionDisabled: overrides?.directCompositionDisabled,
    directCompositionDisabledByCli: overrides?.directCompositionDisabledByCli,
  })
  const patchWindowSettings = vi.spyOn(store, 'patchWindowSettings').mockResolvedValue(store.appSettings)
  const restartApp = vi.spyOn(store, 'restartApp').mockResolvedValue(undefined)
  return { pinia, store, patchWindowSettings, restartApp }
}

describe('OverlayCompatCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('does not flash restart or CLI notices before appMeta reports directCompositionDisabled', () => {
    const { pinia } = createStore({
      disableDirectComposition: true,
      directCompositionDisabled: undefined,
    })
    const wrapper = mount(OverlayCompatCard, { global: { plugins: [pinia] } })
    expect(wrapper.find('[data-testid="disable-direct-composition-restart-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="disable-direct-composition-cli-notice"]').exists()).toBe(false)
  })

  it('patches disableDirectComposition when toggled and handles restart with pending/error states', async () => {
    const { pinia, store, patchWindowSettings, restartApp } = createStore({
      disableDirectComposition: false,
      directCompositionDisabled: false,
    })
    let rejectRestart: ((err: Error) => void) | null = null
    restartApp.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRestart = reject
        }),
    )

    const wrapper = mount(OverlayCompatCard, { global: { plugins: [pinia] } })
    expect(wrapper.find('[data-testid="disable-direct-composition-restart-notice"]').exists()).toBe(false)

    await wrapper.get('[data-testid="disable-direct-composition-toggle"]').trigger('click')
    expect(patchWindowSettings).toHaveBeenCalledWith({ disableDirectComposition: true })

    // Simulate updated setting awaiting restart
    store.appSettings.disableDirectComposition = true
    await wrapper.vm.$nextTick()

    const restartBtn = wrapper.get('[data-testid="disable-direct-composition-restart-btn"]')
    await restartBtn.trigger('click')
    expect(restartApp).toHaveBeenCalledTimes(1)
    expect(restartBtn.attributes('disabled')).toBeDefined()

    // Duplicate click while restarting is ignored
    await restartBtn.trigger('click')
    expect(restartApp).toHaveBeenCalledTimes(1)

    // Rejecting restores button interactivity cleanly
    rejectRestart!(new Error('boom'))
    await flushPromises()
    expect(restartBtn.attributes('disabled')).toBeUndefined()
  })

  it('shows CLI override notice only when forced on by CLI while setting is turned off', () => {
    const forced = createStore({
      disableDirectComposition: false,
      directCompositionDisabled: true,
      directCompositionDisabledByCli: true,
    })
    const forcedWrapper = mount(OverlayCompatCard, { global: { plugins: [forced.pinia] } })
    expect(forcedWrapper.find('[data-testid="disable-direct-composition-cli-notice"]').exists()).toBe(true)
    expect(forcedWrapper.find('[data-testid="disable-direct-composition-restart-notice"]').exists()).toBe(false)

    const aligned = createStore({
      disableDirectComposition: true,
      directCompositionDisabled: true,
      directCompositionDisabledByCli: true,
    })
    const alignedWrapper = mount(OverlayCompatCard, { global: { plugins: [aligned.pinia] } })
    expect(alignedWrapper.find('[data-testid="disable-direct-composition-cli-notice"]').exists()).toBe(false)
    expect(alignedWrapper.find('[data-testid="disable-direct-composition-restart-notice"]').exists()).toBe(false)
  })
})
