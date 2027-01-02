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
  useAngleOpenGL?: boolean
  angleOpenGLEnabled?: boolean | undefined
  angleOpenGLOverriddenByCli?: boolean
  angleCliFlag?: string | null
}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const store = useShellStore(pinia)
  store.appSettings = reactive({
    ...DEFAULT_APP_SETTINGS,
    useAngleOpenGL: overrides?.useAngleOpenGL ?? false,
  })
  store.appMeta = reactive({
    ...store.appMeta,
    platform: 'win32' as const,
    angleOpenGLEnabled: overrides?.angleOpenGLEnabled,
    angleOpenGLOverriddenByCli: overrides?.angleOpenGLOverriddenByCli,
    angleCliFlag: overrides?.angleCliFlag,
  })
  const patchWindowSettings = vi.spyOn(store, 'patchWindowSettings').mockResolvedValue(store.appSettings)
  const restartApp = vi.spyOn(store, 'restartApp').mockResolvedValue(undefined)
  return { pinia, store, patchWindowSettings, restartApp }
}

describe('OverlayCompatCard.vue', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('does not flash restart or CLI notices before appMeta reports angleOpenGLEnabled', () => {
    const { pinia } = createStore({
      useAngleOpenGL: true,
      angleOpenGLEnabled: undefined,
    })
    const wrapper = mount(OverlayCompatCard, { global: { plugins: [pinia] } })
    expect(wrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="use-angle-opengl-cli-notice"]').exists()).toBe(false)
  })

  it('renders a single toggle, patches useAngleOpenGL, and handles restart pending/error states', async () => {
    const { pinia, store, patchWindowSettings, restartApp } = createStore({
      useAngleOpenGL: false,
      angleOpenGLEnabled: false,
    })
    let rejectRestart: ((err: Error) => void) | null = null
    restartApp.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRestart = reject
        }),
    )

    const wrapper = mount(OverlayCompatCard, { global: { plugins: [pinia] } })
    expect(wrapper.findAll('[role="switch"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)

    await wrapper.get('[data-testid="use-angle-opengl-toggle"]').trigger('click')
    expect(patchWindowSettings).toHaveBeenCalledWith({ useAngleOpenGL: true })

    // Simulate updated setting awaiting restart
    store.appSettings.useAngleOpenGL = true
    await wrapper.vm.$nextTick()

    const restartBtn = wrapper.get('[data-testid="overlay-compat-restart-btn"]')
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

  it('shows CLI override notices for --use-angle=gl and other backends only when CLI conflicts with toggle', () => {
    const forcedOn = createStore({
      useAngleOpenGL: false,
      angleOpenGLEnabled: true,
      angleOpenGLOverriddenByCli: true,
      angleCliFlag: '--use-angle=gl',
    })
    const forcedOnWrapper = mount(OverlayCompatCard, { global: { plugins: [forcedOn.pinia] } })
    expect(forcedOnWrapper.find('[data-testid="use-angle-opengl-cli-notice"]').text()).toContain('--use-angle=gl')
    expect(forcedOnWrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)

    const aligned = createStore({
      useAngleOpenGL: true,
      angleOpenGLEnabled: true,
      angleOpenGLOverriddenByCli: true,
      angleCliFlag: '--use-angle=gl',
    })
    const alignedWrapper = mount(OverlayCompatCard, { global: { plugins: [aligned.pinia] } })
    expect(alignedWrapper.find('[data-testid="use-angle-opengl-cli-notice"]').exists()).toBe(false)
    expect(alignedWrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)

    const blockedByOther = createStore({
      useAngleOpenGL: true,
      angleOpenGLEnabled: false,
      angleOpenGLOverriddenByCli: true,
      angleCliFlag: '--use-angle=d3d11',
    })
    const blockedWrapper = mount(OverlayCompatCard, { global: { plugins: [blockedByOther.pinia] } })
    expect(blockedWrapper.find('[data-testid="use-angle-opengl-cli-notice"]').text()).toContain('--use-angle=d3d11')
    expect(blockedWrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)

    // Bare `--use-angle` (empty value) renders `--use-angle` rather than `--use-angle=default`
    const blockedByBare = createStore({
      useAngleOpenGL: true,
      angleOpenGLEnabled: false,
      angleOpenGLOverriddenByCli: true,
      angleCliFlag: '--use-angle',
    })
    const bareWrapper = mount(OverlayCompatCard, { global: { plugins: [blockedByBare.pinia] } })
    const bareNoticeText = bareWrapper.find('[data-testid="use-angle-opengl-cli-notice"]').text()
    expect(bareNoticeText).toContain('--use-angle')
    expect(bareNoticeText).not.toContain('--use-angle=default')
    expect(bareWrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)

    // Non-gl CLI flag does not warn while toggle remains off
    const otherAlignedOff = createStore({
      useAngleOpenGL: false,
      angleOpenGLEnabled: false,
      angleOpenGLOverriddenByCli: true,
      angleCliFlag: '--use-angle=d3d11',
    })
    const otherOffWrapper = mount(OverlayCompatCard, { global: { plugins: [otherAlignedOff.pinia] } })
    expect(otherOffWrapper.find('[data-testid="use-angle-opengl-cli-notice"]').exists()).toBe(false)
    expect(otherOffWrapper.find('[data-testid="overlay-compat-restart-notice"]').exists()).toBe(false)
  })
})
