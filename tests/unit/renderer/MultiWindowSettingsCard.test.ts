// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MultiWindowSettingsCard from '../../../src/renderer/views/settings/MultiWindowSettingsCard.vue'
import { useShellStore } from '../../../src/renderer/stores/shellStore'
import { translate } from '../../../src/shared/i18n'

describe('MultiWindowSettingsCard.vue', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders companionAudioMode options and dispatches patchWindowSettings on selection', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings.language = 'zh'
    const patchSpy = vi
      .spyOn(store, 'patchWindowSettings')
      .mockImplementation(async (patch) => {
        Object.assign(store.appSettings, patch)
        return store.appSettings
      })

    const wrapper = mount(MultiWindowSettingsCard, {
      global: { plugins: [pinia] },
    })

    const audioRow = wrapper.get('[data-testid="companion-audio-mode-row"]')
    const buttons = audioRow.findAll('button')
    expect(buttons.map((b) => b.text().trim())).toEqual([
      translate('zh', 'settings.window.companionAudioModeFollowMain'),
      translate('zh', 'settings.window.companionAudioModeMuted'),
      translate('zh', 'settings.window.companionAudioModeUnmuted'),
    ])

    await buttons[1]!.trigger('click')
    expect(patchSpy).toHaveBeenLastCalledWith({ companionAudioMode: 'muted' })

    await buttons[2]!.trigger('click')
    expect(patchSpy).toHaveBeenLastCalledWith({ companionAudioMode: 'unmuted' })

    await buttons[0]!.trigger('click')
    expect(patchSpy).toHaveBeenLastCalledWith({ companionAudioMode: 'follow-main' })
  })
})
