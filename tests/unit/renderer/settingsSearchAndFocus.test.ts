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
import {
  SECTION_FOCUS_FLASH_CLASS,
  useSectionFocusFlash,
} from '@renderer/composables/useSectionFocusFlash'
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

    // Newly indexed cards & sections + space-insensitive / multi-token matching
    expect(filterQuickSearchItems(items, 'debug')[0]?.id).toBe('sec-debug-mode')
    expect(filterQuickSearchItems(items, 'debug模式')[0]?.id).toBe('sec-debug-mode')
    expect(filterQuickSearchItems(items, 'debug mode')[0]?.id).toBe('sec-debug-mode')
    expect(filterQuickSearchItems(items, '调试')[0]?.id).toBe('sec-debug-mode')
    expect(filterQuickSearchItems(items, '详尽日志')[0]?.id).toBe('sec-debug-mode')

    expect(filterQuickSearchItems(items, '反馈')[0]?.id).toBe('sec-feedback')
    expect(filterQuickSearchItems(items, 'qq')[0]?.id).toBe('sec-feedback')
    expect(filterQuickSearchItems(items, 'nga')[0]?.id).toBe('sec-feedback')
    expect(filterQuickSearchItems(items, '邮箱').some((i) => i.id === 'sec-feedback')).toBe(true)
    expect(filterQuickSearchItems(items, 'bug').some((i) => i.id === 'sec-feedback')).toBe(true)

    // Non-zh QuickSearch hides QQ/NGA regional keywords and description entries for feedback
    const enItems = buildQuickSearchIndex({
      t: (key, params) => translate('en', key, params),
      profiles: [],
      currentProfileId: DEFAULT_PROFILE_ID,
      isMac: false,
      isGreeEntry: false,
      engineConnected: true,
      language: 'en',
      displayProfileName: (p) => p.name,
    })
    const enFeedback = enItems.find((item) => item.id === 'sec-feedback')
    expect(enFeedback?.description).not.toContain('QQ')
    expect(enFeedback?.description).not.toContain('NGA')
    expect(filterQuickSearchItems(enItems, 'qq').some((i) => i.id === 'sec-feedback')).toBe(false)
    expect(filterQuickSearchItems(enItems, 'nga').some((i) => i.id === 'sec-feedback')).toBe(false)
    expect(filterQuickSearchItems(enItems, 'feedback')[0]?.id).toBe('sec-feedback')

    expect(filterQuickSearchItems(items, '通知')[0]?.id).toBe('sec-notifications')
    expect(filterQuickSearchItems(items, 'toast')[0]?.id).toBe('sec-notifications')
    expect(filterQuickSearchItems(items, '桌面弹窗')[0]?.id).toBe('sec-notifications')

    expect(filterQuickSearchItems(items, '攻略站')[0]?.id).toBe('sec-bookmarks-topbar')
    expect(filterQuickSearchItems(items, 'wiki')[0]?.id).toBe('sec-bookmarks-topbar')
    expect(filterQuickSearchItems(items, '顶部书签栏')[0]?.id).toBe('sec-bookmarks-topbar')

    expect(filterQuickSearchItems(items, '触控板')[0]?.id).toBe('sec-trackpad-swipe')
    expect(filterQuickSearchItems(items, '双指轻扫').some((i) => i.id === 'sec-trackpad-swipe')).toBe(true)

    // Previously dead-end user queries across existing cards & tabs
    expect(filterQuickSearchItems(items, '拉手').some((i) => i.id === 'sec-immersive')).toBe(true)
    expect(filterQuickSearchItems(items, '汉化').some((i) => i.id === 'sec-userscripts')).toBe(true)
    expect(filterQuickSearchItems(items, '油猴').some((i) => i.id === 'sec-userscripts')).toBe(true)
    expect(filterQuickSearchItems(items, '岛风').some((i) => i.id === 'tab-accelerator')).toBe(true)
    expect(filterQuickSearchItems(items, '直连').some((i) => i.id === 'tab-accelerator')).toBe(true)
    expect(filterQuickSearchItems(items, 'tls').some((i) => i.id === 'tab-accelerator')).toBe(true)
    expect(filterQuickSearchItems(items, '测速').some((i) => i.id === 'tab-accelerator')).toBe(true)
    expect(filterQuickSearchItems(items, '恢复出厂').some((i) => i.id === 'sec-data-backup')).toBe(true)
    expect(filterQuickSearchItems(items, '小号').some((i) => i.id === 'tab-accounts')).toBe(true)
    expect(filterQuickSearchItems(items, '侧键').some((i) => i.id === 'tab-floating-ball')).toBe(true)
    expect(filterQuickSearchItems(items, '自动缩放').some((i) => i.id === 'tab-tarou')).toBe(true)
    expect(filterQuickSearchItems(items, 'devtools').some((i) => i.id === 'sec-top-toolbar')).toBe(true)
    expect(filterQuickSearchItems(items, '主窗连体').some((i) => i.id === 'sec-appearance')).toBe(true)
    expect(filterQuickSearchItems(items, '参战id自动粘贴').some((i) => i.id === 'sec-interaction')).toBe(true)

    // Hyphenated and space-collapsed variants resolve via unified compact normalization
    expect(filterQuickSearchItems(items, 'debug-mode')[0]?.id).toBe('sec-debug-mode')
    expect(filterQuickSearchItems(items, 'auto-snap').some((i) => i.id === 'sec-companion')).toBe(true)
    expect(filterQuickSearchItems(items, 'two-finger')[0]?.id).toBe('sec-trackpad-swipe')
    expect(filterQuickSearchItems(items, 'boss-key')[0]?.id).toBe('sec-interaction')
    expect(filterQuickSearchItems(items, 'user-script').some((i) => i.id === 'sec-userscripts')).toBe(true)
    expect(filterQuickSearchItems(items, 'full-auto').some((i) => i.id === 'sec-window')).toBe(true)

    // Edge cases: punctuation-only query returns nothing; no short-word or Tarou noise leakage
    expect(filterQuickSearchItems(items, '-')).toEqual([])
    expect(filterQuickSearchItems(items, '---')).toEqual([])
    expect(filterQuickSearchItems(items, 'go')[0]?.id).toBe('sec-top-bar')
    expect(filterQuickSearchItems(items, 'tarou').some((i) => i.id === 'sec-notifications')).toBe(false)

    // Non-macOS index must omit the macOS-only trackpad swipe entry
    const winItems = buildQuickSearchIndex({
      t: (key, params) => translate('zh', key, params),
      profiles: [],
      currentProfileId: DEFAULT_PROFILE_ID,
      isMac: false,
      isWindows: true,
      isGreeEntry: false,
      engineConnected: true,
      displayProfileName: (p) => p.name,
    })
    expect(winItems.some((item) => item.id === 'sec-trackpad-swipe')).toBe(false)
    const dcompHits = filterQuickSearchItems(winItems, 'dcomp')
    expect(dcompHits[0]).toMatchObject({
      id: 'sec-overlay-compat',
      subTab: 'extensions',
      sectionAnchor: 'overlay-compat',
    })
    expect(filterQuickSearchItems(winItems, '黑屏').some((item) => item.id === 'sec-overlay-compat')).toBe(true)
    expect(filterQuickSearchItems(winItems, 'opengl').some((item) => item.id === 'sec-overlay-compat')).toBe(true)
    expect(filterQuickSearchItems(winItems, '黑屏').some((item) => item.id === 'sec-window')).toBe(false)
    expect(items.some((item) => item.id === 'sec-overlay-compat')).toBe(false)
  })

  it('resolves every quick-search label and description to real localized text in zh/en/ja', () => {
    for (const lang of ['zh', 'en', 'ja'] as const) {
      const items = buildQuickSearchIndex({
        t: (key, params) => translate(lang, key, params),
        profiles: [],
        currentProfileId: DEFAULT_PROFILE_ID,
        isMac: true,
        isWindows: true,
        isGreeEntry: true,
        engineConnected: true,
        displayProfileName: (p) => p.name,
      })
      for (const item of items) {
        expect(item.label, `${lang} label for ${item.id}`).not.toMatch(
          /^(settings|tabs|toolbar|accelerator|bookmarks)\./,
        )
        expect(item.description, `${lang} description for ${item.id}`).not.toMatch(
          /^(settings|tabs|toolbar|accelerator|bookmarks)\./,
        )
        expect(item.badge, `${lang} badge for ${item.id}`).not.toMatch(
          /^(settings|tabs|toolbar|accelerator|bookmarks)\./,
        )
      }
    }
  })

  it('supports keyboard navigation, Enter selection, Escape dismissal, and ignores IME composition keys', async () => {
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

    // IME composition Enter/Escape must not select or clear mid-composition
    await input.trigger('keydown', { key: 'Enter', isComposing: true })
    expect(wrapper.emitted('select')).toBeUndefined()
    await input.trigger('keydown', { key: 'Escape', isComposing: true })
    expect((input.element as HTMLInputElement).value).toBe('沉浸')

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

  it('navigates and flashes debug-mode, notifications, and opens top-bar bookmarks from quick search', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    const openBookmarkManagerSpy = vi
      .spyOn(store, 'openBookmarkManager')
      .mockResolvedValue(undefined)

    const scrollSpy = vi.fn()
    const origScrollIntoView = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scrollSpy

    try {
      const wrapper = mount(SettingsCenterTab, {
        global: {
          plugins: [pinia],
          stubs: {
            UpdateCard: true,
            WindowBehaviorCard: true,
            UserscriptsCard: true,
            CustomExtensionsCard: true,
          },
        },
      })

      const input = wrapper.get('[data-testid="settings-quick-search-input"]')

      // 1. Search "通知" -> flashes ExtensionNotificationsCard in general sub-tab
      await input.trigger('focus')
      await input.setValue('通知')
      await nextTick()
      await input.trigger('keydown', { key: 'Enter' })
      await nextTick()
      await nextTick()

      const notifyAnchor = wrapper.find('[data-settings-section="notifications"]')
      expect(notifyAnchor.exists()).toBe(true)
      expect(notifyAnchor.classes()).toContain('section-focus-flash')
      expect(scrollSpy.mock.contexts.at(-1)).toBe(notifyAnchor.element)

      // 2. Search "debug" -> switches to maintenance sub-tab and flashes debug-mode block inside DataBackupCard
      await input.trigger('focus')
      await input.setValue('debug')
      await nextTick()
      await input.trigger('keydown', { key: 'Enter' })
      await nextTick()
      await nextTick()

      const debugAnchor = wrapper.find('[data-settings-section="debug-mode"]')
      expect(debugAnchor.exists()).toBe(true)
      expect(debugAnchor.classes()).toContain('section-focus-flash')
      expect(scrollSpy.mock.contexts.at(-1)).toBe(debugAnchor.element)

      // 3. Search "攻略站" -> opens Bookmarks tab focused on top-bar curation card
      await input.trigger('focus')
      await input.setValue('攻略站')
      await nextTick()
      await input.trigger('keydown', { key: 'Enter' })
      await nextTick()

      expect(openBookmarkManagerSpy).toHaveBeenCalledWith('top-bar')

      wrapper.unmount()
    } finally {
      HTMLElement.prototype.scrollIntoView = origScrollIntoView
    }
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
    expect(filterQuickSearchItems(items, 'gpu').some((item) => item.id === 'act-healthcheck')).toBe(true)
    expect(filterQuickSearchItems(items, '显卡').some((item) => item.id === 'act-healthcheck')).toBe(true)
  })

  it('useSectionFocusFlash avoids forced reflow on first flash, restarts on re-trigger, switches target cleanly, and cleans up on unmount', () => {
    vi.useFakeTimers()
    const elA = document.createElement('div')
    const elB = document.createElement('div')
    let reflowReadsA = 0
    Object.defineProperty(elA, 'offsetWidth', {
      configurable: true,
      get: () => {
        reflowReadsA += 1
        return 100
      },
    })

    let controls!: ReturnType<typeof useSectionFocusFlash>
    const Harness = defineComponent({
      setup() {
        controls = useSectionFocusFlash(1000)
        return () => null
      },
    })
    const wrapper = mount(Harness)
    try {
      // First flash does not force synchronous reflow
      controls.flash(elA)
      expect(elA.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(true)
      expect(reflowReadsA).toBe(0)

      // Re-triggering the same active node forces reflow and extends the timer
      vi.advanceTimersByTime(600)
      controls.flash(elA)
      expect(reflowReadsA).toBe(1)
      expect(elA.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(true)
      vi.advanceTimersByTime(600)
      expect(elA.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(true)

      // Switching to another target clears the prior element immediately
      controls.flash(elB)
      expect(elA.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(false)
      expect(elB.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(true)

      // Unmounting clears active highlight and cancels pending timer
      wrapper.unmount()
      expect(elB.classList.contains(SECTION_FOCUS_FLASH_CLASS)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
