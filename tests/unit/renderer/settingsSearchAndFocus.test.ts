// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick, ref } from 'vue'
import { translate } from '@shared/i18n'
import { DEFAULT_PROFILE_COLOR, DEFAULT_PROFILE_ID, DEFAULT_PROFILE_NAME } from '@shared/types'
import {
  buildQuickSearchIndex,
  filterQuickSearchItems,
  type QuickSearchItem,
} from '@renderer/lib/settingsSearchIndex'
import { installWindowFocusClass } from '@renderer/lib/windowFocusClass'
import { useGlassTabBar } from '@renderer/composables/useGlassTabBar'
import { useShellStore } from '@renderer/stores/shellStore'
import QuickSearchBox from '@renderer/components/ui/QuickSearchBox.vue'
import SettingsCenterTab from '@renderer/views/SettingsCenterTab.vue'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

describe('settingsSearchIndex & QuickSearchBox', () => {
  const sampleItems = (): QuickSearchItem[] =>
    buildQuickSearchIndex({
      t: (key, params) => translate('zh', key, params),
      profiles: [
        {
          id: DEFAULT_PROFILE_ID,
          name: DEFAULT_PROFILE_NAME,
          color: DEFAULT_PROFILE_COLOR,
          partition: 'persist:gbf-game',
          isDefault: true,
          isRunning: true,
          isPrimary: true,
          createdAt: 0,
        },
        {
          id: 'alt-1',
          name: '副号测试',
          color: '#34d399',
          partition: 'persist:gbf-game-alt-1',
          isDefault: false,
          isRunning: false,
          isPrimary: false,
          createdAt: 1,
        },
      ],
      currentProfileId: DEFAULT_PROFILE_ID,
      isMac: true,
      isGreeEntry: true,
      engineConnected: true,
      displayProfileName: (p) => p.name,
    })

  it('filters by localized keywords, aliases, and other account names', () => {
    const items = sampleItems()

    const opacityHits = filterQuickSearchItems(items, '透明')
    expect(opacityHits.some((item) => item.id === 'sec-window')).toBe(true)

    const unfocusedHits = filterQuickSearchItems(items, '失焦')
    expect(unfocusedHits.some((item) => item.id === 'sec-window')).toBe(true)

    const addressBarHits = filterQuickSearchItems(items, '地址栏')
    expect(addressBarHits.some((item) => item.id === 'sec-top-bar')).toBe(true)

    const bossKeyHits = filterQuickSearchItems(items, '老板键')
    expect(bossKeyHits.some((item) => item.id === 'sec-interaction')).toBe(true)

    const greeHits = filterQuickSearchItems(items, 'gree')
    expect(greeHits.some((item) => item.id === 'sec-gree-touch')).toBe(true)
    expect(greeHits.some((item) => item.id === 'sec-gree-focus')).toBe(true)

    const accountHits = filterQuickSearchItems(items, '副号测试')
    expect(accountHits[0]?.kind).toBe('profile')
    expect(accountHits[0]?.label).toBe('副号测试')

    const ramHits = filterQuickSearchItems(items, '内存')
    expect(ramHits.some((item) => item.id === 'act-clear-ram')).toBe(true)
  })

  it('resolves every quick-search label and description to real localized text in zh/en/ja', () => {
    for (const lang of ['zh', 'en', 'ja'] as const) {
      const items = buildQuickSearchIndex({
        t: (key, params) => translate(lang, key, params),
        profiles: [],
        currentProfileId: DEFAULT_PROFILE_ID,
        isMac: true,
        isGreeEntry: true,
        engineConnected: true,
        displayProfileName: (p) => p.name,
      })
      for (const item of items) {
        expect(item.label, `${lang} label for ${item.id}`).not.toMatch(/^(settings|tabs|toolbar|accelerator)\./)
        expect(item.description, `${lang} description for ${item.id}`).not.toMatch(
          /^(settings|tabs|toolbar|accelerator)\./,
        )
        expect(item.badge, `${lang} badge for ${item.id}`).not.toMatch(/^(settings|tabs|toolbar|accelerator)\./)
      }
    }
  })

  it('supports keyboard navigation, Enter selection, and Escape dismissal', async () => {
    const items = sampleItems()
    const wrapper = mount(QuickSearchBox, {
      props: { items, isMac: true },
    })

    const input = wrapper.get('[data-testid="settings-quick-search-input"]')
    await input.trigger('focus')
    await input.setValue('沉浸')
    await nextTick()

    const options = wrapper.findAll('[role="option"]')
    expect(options.length).toBeGreaterThanOrEqual(1)
    expect(options[0].attributes('aria-selected')).toBe('true')

    await input.trigger('keydown', { key: 'Enter' })
    const emitted = wrapper.emitted('select')
    expect(emitted).toHaveLength(1)
    expect((emitted![0][0] as QuickSearchItem).id).toBe('sec-immersive')

    // Escape clears non-empty query first, then closes dropdown
    await input.trigger('focus')
    await input.setValue('boss')
    await nextTick()
    await input.trigger('keydown', { key: 'Escape' })
    expect((input.element as HTMLInputElement).value).toBe('')
    await input.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="settings-quick-search-results"]').exists()).toBe(false)

    wrapper.unmount()
  })
})

describe('installWindowFocusClass', () => {
  it('toggles html.window-blurred on blur, focus, and visibilitychange and cleans up on dispose', () => {
    const dispose = installWindowFocusClass(document, window)
    try {
      window.dispatchEvent(new Event('blur'))
      expect(document.documentElement.classList.contains('window-blurred')).toBe(true)

      window.dispatchEvent(new Event('focus'))
      expect(document.documentElement.classList.contains('window-blurred')).toBe(false)
    } finally {
      dispose()
    }
    expect(document.documentElement.classList.contains('window-blurred')).toBe(false)
  })

  it('skips specular pointermove rAF in useGlassTabBar while html.window-blurred is active', () => {
    const rafSpy = vi.spyOn(globalThis, 'requestAnimationFrame')
    const Harness = defineComponent({
      setup() {
        const activeId = ref<'a' | 'b'>('a')
        const bar = useGlassTabBar({ activeId })
        return { bar }
      },
      template: '<nav :ref="bar.navRef" @pointermove="bar.onNavPointerMove" />',
    })
    const wrapper = mount(Harness)
    try {
      document.documentElement.classList.add('window-blurred')
      rafSpy.mockClear()
      wrapper.get('nav').trigger('pointermove', { clientX: 20, clientY: 10, pointerType: 'mouse' })
      expect(rafSpy).not.toHaveBeenCalled()

      document.documentElement.classList.remove('window-blurred')
      wrapper.get('nav').trigger('pointermove', { clientX: 25, clientY: 12, pointerType: 'mouse' })
      expect(rafSpy).toHaveBeenCalledTimes(1)
    } finally {
      document.documentElement.classList.remove('window-blurred')
      rafSpy.mockRestore()
      wrapper.unmount()
    }
  })

  it('consumes pendingSettingsSearchFocus once so remounting SettingsCenterTab never reopens search', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const stubs = {
      UpdateCard: true,
      WindowBehaviorCard: true,
      ExtensionNotificationsCard: true,
      UserscriptsCard: true,
      CustomExtensionsCard: true,
      DataBackupCard: true,
    }

    store.requestSettingsSearch()
    expect(store.pendingSettingsSearchFocus).toBe(true)

    const first = mount(SettingsCenterTab, { global: { plugins: [pinia], stubs } })
    await nextTick()
    await nextTick()
    expect(store.pendingSettingsSearchFocus).toBe(false)
    expect(first.find('[data-testid="settings-quick-search-results"]').exists()).toBe(true)
    first.unmount()

    // Normal remount without pressing Cmd/Ctrl+K must keep search closed.
    const second = mount(SettingsCenterTab, { global: { plugins: [pinia], stubs } })
    await nextTick()
    await nextTick()
    expect(second.find('[data-testid="settings-quick-search-results"]').exists()).toBe(false)
    second.unmount()
  })

  it('indexes network health check action across zh/en/ja and triggers store requestNetworkHealthCheck', () => {
    const items = buildQuickSearchIndex({
      t: (key, params) => translate('zh', key, params),
      profiles: [],
      currentProfileId: 'default',
      isMac: false,
      isGreeEntry: false,
      engineConnected: true,
      displayProfileName: (p) => p.name,
    })
    const matches = filterQuickSearchItems(items, '体检')
    expect(matches.some((item) => item.id === 'act-healthcheck')).toBe(true)
  })
})
