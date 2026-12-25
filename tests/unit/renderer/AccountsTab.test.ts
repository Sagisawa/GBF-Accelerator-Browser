// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { translate } from '@shared/i18n'
import {
  DEFAULT_PROFILE_COLOR,
  DEFAULT_PROFILE_ID,
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROFILE_PARTITION,
  MAX_PROFILE_NAME_LEN,
  PROFILE_PRESET_COLORS,
  type CreateProfileInput,
  type DockState,
  type ProfileActionResult,
  type ProfileInfo,
  type RenameProfileInput,
  type ReorderProfilesInput,
} from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import AccountsTab from '@renderer/views/AccountsTab.vue'
import {
  getSwatchCheckInk,
  pickNextUnusedProfileColor,
} from '@renderer/views/accounts/profileColor'

vi.mock('@renderer/i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, string | number>) => translate('zh', key, params),
  }),
}))

function makeProfile(overrides: Partial<ProfileInfo> & { id: string }): ProfileInfo {
  const isDefault = overrides.isDefault ?? overrides.id === DEFAULT_PROFILE_ID
  return {
    id: overrides.id,
    name: overrides.name ?? (isDefault ? DEFAULT_PROFILE_NAME : overrides.id),
    partition:
      overrides.partition ??
      (isDefault ? DEFAULT_PROFILE_PARTITION : `persist:gbf-profile-${overrides.id}`),
    color: overrides.color ?? DEFAULT_PROFILE_COLOR,
    isDefault,
    ...(overrides.isPrimary !== undefined ? { isPrimary: overrides.isPrimary } : {}),
    isRunning: overrides.isRunning ?? false,
    isHibernated: overrides.isHibernated ?? false,
    createdAt: overrides.createdAt ?? 1,
    ...(overrides.gameEntry ? { gameEntry: overrides.gameEntry } : {}),
  }
}

describe('AccountsTab.vue', () => {
  let prevGbfShell: unknown

  beforeEach(() => {
    setActivePinia(createPinia())
    prevGbfShell = (window as unknown as { gbfShell?: unknown }).gbfShell
  })

  afterEach(() => {
    document.body.innerHTML = ''
    if (prevGbfShell !== undefined) {
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: prevGbfShell,
      })
    } else {
      delete (window as unknown as { gbfShell?: unknown }).gbfShell
    }
  })

  function installReorderMock(
    getProfiles: () => ProfileInfo[],
    impl?: (input: ReorderProfilesInput) => ProfileActionResult,
  ) {
    const reorderProfiles = vi.fn(async (input: ReorderProfilesInput): Promise<ProfileActionResult> => {
      if (impl) return impl(input)
      const byId = new Map(getProfiles().map((p) => [p.id, p]))
      const reordered = input.orderedIds
        .map((id) => byId.get(id))
        .filter((item): item is ProfileInfo => Boolean(item))
      return { ok: true, profiles: reordered }
    })

    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: {
        reorderProfiles,
      },
    })
    return reorderProfiles
  }

  it('hides sort controls and startup badge when only one profile exists', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true })]

    const wrapper = mount(AccountsTab, { global: { plugins: [pinia] } })
    await nextTick()

    expect(wrapper.find('[data-testid="account-drag-handle"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-move-up"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-move-down"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="account-startup-badge"]').exists()).toBe(false)
    const deleteBtn = wrapper.find('[data-testid="account-delete-btn"]')
    expect((deleteBtn.element as HTMLButtonElement).disabled).toBe(true)
    expect(deleteBtn.attributes('title')).toBe(translate('zh', 'accounts.protectedDefaultTip'))

    wrapper.unmount()
  })

  it('reorders all accounts including default via move-up / move-down buttons and marks 1st as startup', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: '水老王', color: '#34d399' }),
      makeProfile({ id: 'profile_alt2', name: '暗老王', color: '#a78bfa' }),
    ]
    const reorderSpy = installReorderMock(() => store.profiles)

    const wrapper = mount(AccountsTab, { global: { plugins: [pinia] } })
    await nextTick()

    const upBtns = wrapper.findAll('[data-testid="account-move-up"]')
    const downBtns = wrapper.findAll('[data-testid="account-move-down"]')
    expect(upBtns).toHaveLength(3)
    expect(downBtns).toHaveLength(3)
    expect((upBtns[0]!.element as HTMLButtonElement).disabled).toBe(true)
    expect((downBtns[2]!.element as HTMLButtonElement).disabled).toBe(true)

    // Move secondary account up to index 0 (becomes startup profile ahead of default)
    await upBtns[1]!.trigger('click')
    await nextTick()

    expect(wrapper.find('[data-testid="account-order-list"]').classes()).toContain(
      'account-card-flip-active',
    )
    expect(reorderSpy).toHaveBeenCalledWith({
      orderedIds: ['profile_alt1', DEFAULT_PROFILE_ID, 'profile_alt2'],
    })
    const itemsAfterUp = wrapper.findAll('[data-testid="account-order-item"]')
    expect(itemsAfterUp[0]!.classes()).toContain('z-20')
    expect(itemsAfterUp[0]!.find('[data-testid="account-startup-badge"]').exists()).toBe(true)
    expect(itemsAfterUp[0]!.text()).toContain('水老王')
    expect(itemsAfterUp[1]!.find('[data-testid="account-startup-badge"]').exists()).toBe(false)
    expect(
      (itemsAfterUp[1]!.find('[data-testid="account-delete-btn"]').element as HTMLButtonElement)
        .disabled,
    ).toBe(true)

    // Move default further down to index 2
    const refreshedDownBtns = wrapper.findAll('[data-testid="account-move-down"]')
    await refreshedDownBtns[1]!.trigger('click')
    await nextTick()

    expect(reorderSpy).toHaveBeenLastCalledWith({
      orderedIds: ['profile_alt1', 'profile_alt2', DEFAULT_PROFILE_ID],
    })

    // Starting a pointer drag mid-FLIP immediately clears stale FLIP move class/inline transform
    const firstItemEl = wrapper.findAll('[data-testid="account-order-item"]')[0]!
      .element as HTMLElement
    firstItemEl.classList.add('account-card-flip-move')
    firstItemEl.style.transform = 'translate3d(0, 40px, 0)'
    wrapper
      .findAll('[data-testid="account-drag-handle"]')[0]!
      .element.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          pointerId: 33,
          clientX: 16,
          clientY: 20,
        }),
      )
    await nextTick()
    expect(firstItemEl.classList.contains('account-card-flip-move')).toBe(false)
    expect(firstItemEl.style.transform).toBe('')
    window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 33 }))

    wrapper.unmount()
  })

  it('uses isPrimary rather than isDefault to gate hibernate and dock controls', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = { ...store.layout, profileId: 'profile_alt1' }
    store.profiles = [
      makeProfile({
        id: 'profile_alt1',
        name: '副号主窗',
        isPrimary: true,
        isRunning: true,
      }),
      makeProfile({
        id: DEFAULT_PROFILE_ID,
        isDefault: true,
        isPrimary: false,
        isRunning: true,
      }),
    ]

    const wrapper = mount(AccountsTab, { global: { plugins: [pinia] } })
    await nextTick()

    const items = wrapper.findAll('[data-testid="account-order-item"]')
    // Active primary window (alt1) has neither dock control nor hibernate button
    expect(items[0]!.find('[data-testid="account-dock-control"]').exists()).toBe(false)
    expect(items[0]!.find('[data-testid="account-hibernate-btn"]').exists()).toBe(false)

    // Built-in default account running as a secondary window exposes both hibernate and dock controls
    expect(items[1]!.find('[data-testid="account-dock-control"]').exists()).toBe(true)
    expect(items[1]!.find('[data-testid="account-hibernate-btn"]').exists()).toBe(true)
    // Delete button on default remains disabled
    expect(
      (items[1]!.find('[data-testid="account-delete-btn"]').element as HTMLButtonElement).disabled,
    ).toBe(true)

    wrapper.unmount()
  })

  it('supports keyboard ArrowUp/ArrowDown reordering and disables sort controls while locked', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: 'Alt1' }),
    ]
    const reorderSpy = installReorderMock(() => store.profiles)

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    const handles = wrapper.findAll('[data-testid="account-drag-handle"]')
    await handles[1]!.trigger('keydown', { key: 'ArrowUp' })
    await nextTick()
    await nextTick()

    expect(reorderSpy).toHaveBeenCalledWith({
      orderedIds: ['profile_alt1', DEFAULT_PROFILE_ID],
    })
    expect((document.activeElement as HTMLElement | null)?.dataset.profileId).toBe('profile_alt1')

    // Entering rename/delete/clear-session locks sort controls
    await wrapper.findAll('[data-testid="account-edit-btn"]')[0]!.trigger('click')
    await nextTick()
    expect(
      (wrapper.findAll('[data-testid="account-drag-handle"]')[0]!.element as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    expect(
      (wrapper.findAll('[data-testid="account-move-down"]')[0]!.element as HTMLButtonElement)
        .disabled,
    ).toBe(true)

    wrapper.unmount()
  })

  it('supports pointer drag reordering across rows and cancels cleanly on Escape', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: 'Alt1' }),
      makeProfile({ id: 'profile_alt2', name: 'Alt2' }),
    ]
    const reorderSpy = installReorderMock(() => store.profiles)

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    const rowEls = wrapper.findAll('[data-testid="account-order-item"]')
    rowEls.forEach((rowWrapper, idx) => {
      vi.spyOn(rowWrapper.element, 'getBoundingClientRect').mockReturnValue({
        top: idx * 100,
        bottom: idx * 100 + 90,
        left: 0,
        right: 320,
        width: 320,
        height: 90,
        x: 0,
        y: idx * 100,
        toJSON: () => ({}),
      } as DOMRect)
    })

    // 1. Drag Alt2 (pos 2) above Default (clientY = 10 -> offset -210) and release:
    //    the dragged card translates with the pointer while crossed cards shift down by +100px
    const handle2 = wrapper.findAll('[data-testid="account-drag-handle"]')[2]!
    handle2.element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 7,
        clientX: 16,
        clientY: 220,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 7,
        clientX: 16,
        clientY: 10,
      }),
    )
    await nextTick()

    const liveItems = wrapper.findAll('[data-testid="account-order-item"]')
    expect(liveItems[2]!.attributes('data-dragging')).toBe('true')
    expect(liveItems[2]!.attributes('style')).toContain('translate3d(0, -210px, 0)')
    expect(liveItems[0]!.attributes('style')).toContain('translate3d(0, 100px, 0)')
    expect(liveItems[1]!.attributes('style')).toContain('translate3d(0, 100px, 0)')

    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 7,
        clientX: 16,
        clientY: 10,
      }),
    )
    await flushPromises()
    await nextTick()

    expect(reorderSpy).toHaveBeenCalledTimes(1)
    expect(reorderSpy).toHaveBeenLastCalledWith({
      orderedIds: ['profile_alt2', DEFAULT_PROFILE_ID, 'profile_alt1'],
    })
    expect(wrapper.find('[data-dragging="true"]').exists()).toBe(false)
    // Pointer drag drop settles directly without triggering button FLIP animation
    expect(wrapper.find('[data-testid="account-order-list"]').classes()).not.toContain(
      'account-card-flip-active',
    )

    // 2. Start another drag and press Escape -> resets transforms cleanly without calling reorderProfiles
    const firstHandle = wrapper.findAll('[data-testid="account-drag-handle"]')[0]!
    firstHandle.element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 8,
        clientX: 16,
        clientY: 20,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 8,
        clientX: 16,
        clientY: 260,
      }),
    )
    await nextTick()
    expect(wrapper.find('[data-dragging="true"]').exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper.find('[data-dragging="true"]').exists()).toBe(false)
    expect(
      wrapper.findAll('[data-testid="account-order-item"]')[0]!.attributes('style'),
    ).toBeUndefined()

    window.dispatchEvent(
      new PointerEvent('pointerup', {
        pointerId: 8,
        clientX: 16,
        clientY: 260,
      }),
    )
    await nextTick()
    expect(reorderSpy).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('falls back to isDefault when isPrimary is omitted, handles ArrowDown, and locks on delete/clear-session confirms', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = { ...store.layout, profileId: DEFAULT_PROFILE_ID }
    // Intentionally omit `isPrimary` to verify legacy snapshot fallback
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isDefault: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: 'Alt1', isDefault: false, isRunning: false }),
    ]
    const reorderSpy = installReorderMock(() => store.profiles)

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    const items = wrapper.findAll('[data-testid="account-order-item"]')
    expect(items[0]!.find('[data-testid="account-dock-control"]').exists()).toBe(false)
    expect(items[1]!.find('[data-testid="account-dock-control"]').exists()).toBe(true)

    // Keyboard ArrowDown moves default from index 0 to index 1 and keeps focus on its handle
    await wrapper.findAll('[data-testid="account-drag-handle"]')[0]!.trigger('keydown', {
      key: 'ArrowDown',
    })
    await nextTick()
    await nextTick()
    expect(reorderSpy).toHaveBeenCalledWith({
      orderedIds: ['profile_alt1', DEFAULT_PROFILE_ID],
    })
    expect((document.activeElement as HTMLElement | null)?.dataset.profileId).toBe(
      DEFAULT_PROFILE_ID,
    )

    // Delete confirmation locks sort controls
    await wrapper.findAll('[data-testid="account-delete-btn"]')[0]!.trigger('click')
    await nextTick()
    expect(
      (wrapper.findAll('[data-testid="account-drag-handle"]')[0]!.element as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    // Cancel delete confirmation unlocks
    const cancelBtn = wrapper
      .findAll('button')
      .find((b) => b.text().trim() === translate('zh', 'common.cancel'))
    await cancelBtn!.trigger('click')
    await nextTick()
    expect(
      (wrapper.findAll('[data-testid="account-drag-handle"]')[0]!.element as HTMLButtonElement)
        .disabled,
    ).toBe(false)

    // Clear-session confirmation also locks sort controls
    await wrapper.findAll('[data-testid="account-clear-session-btn"]')[0]!.trigger('click')
    await nextTick()
    expect(
      (wrapper.findAll('[data-testid="account-drag-handle"]')[0]!.element as HTMLButtonElement)
        .disabled,
    ).toBe(true)

    wrapper.unmount()
  })

  it('guards against concurrent reorders, surfaces IPC errors, ignores sub-threshold/same-slot drags, and uses live pointerup coordinates', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: 'Alt1' }),
      makeProfile({ id: 'profile_alt2', name: 'Alt2' }),
    ]

    let resolvePending!: (res: ProfileActionResult) => void
    const reorderProfiles = vi.fn(
      () =>
        new Promise<ProfileActionResult>((resolve) => {
          resolvePending = resolve
        }),
    )
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { reorderProfiles },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    // Concurrent clicks while first reorder IPC is in flight only invoke IPC once
    const upBtns = wrapper.findAll('[data-testid="account-move-up"]')
    await upBtns[1]!.trigger('click')
    await upBtns[2]!.trigger('click')
    expect(reorderProfiles).toHaveBeenCalledTimes(1)

    // Failed IPC rolls back optimistic order and surfaces error feedback
    resolvePending({ ok: false, error: '顺序保存失败测试' })
    await flushPromises()
    await nextTick()
    expect(store.profiles.map((p) => p.id)).toEqual([
      DEFAULT_PROFILE_ID,
      'profile_alt1',
      'profile_alt2',
    ])
    expect(wrapper.text()).toContain('顺序保存失败测试')

    // Switch mock to immediate success for drag edge cases
    const reorderSpy = installReorderMock(() => store.profiles)
    const rowEls = wrapper.findAll('[data-testid="account-order-item"]')
    rowEls.forEach((rowWrapper, idx) => {
      vi.spyOn(rowWrapper.element, 'getBoundingClientRect').mockReturnValue({
        top: idx * 100,
        bottom: idx * 100 + 90,
        left: 0,
        right: 320,
        width: 320,
        height: 90,
        x: 0,
        y: idx * 100,
        toJSON: () => ({}),
      } as DOMRect)
    })

    // Sub-threshold movement (< 4px) does not trigger drag or reorder
    const handle0 = wrapper.findAll('[data-testid="account-drag-handle"]')[0]!
    handle0.element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 11,
        clientX: 16,
        clientY: 20,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 11, clientX: 16, clientY: 22 }),
    )
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, clientX: 16, clientY: 22 }))
    await nextTick()
    expect(reorderSpy).not.toHaveBeenCalled()

    // Dragging beyond 4px within the same slot moves the dragged card without shifting siblings
    handle0.element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 12,
        clientX: 16,
        clientY: 20,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 12, clientX: 16, clientY: 30 }),
    )
    await nextTick()
    const inSlotItems = wrapper.findAll('[data-testid="account-order-item"]')
    expect(inSlotItems[0]!.attributes('style')).toContain('translate3d(0, 10px, 0)')
    expect(inSlotItems[1]!.attributes('style')).toContain('translate3d(0, 0px, 0)')
    // Release directly at bottom (clientY = 280) without another pointermove: pointerup coordinate wins
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 12, clientX: 16, clientY: 280 }),
    )
    await flushPromises()
    await nextTick()
    expect(reorderSpy).toHaveBeenCalledTimes(1)
    expect(reorderSpy).toHaveBeenLastCalledWith({
      orderedIds: ['profile_alt1', 'profile_alt2', DEFAULT_PROFILE_ID],
    })

    wrapper.unmount()
  })

  it('handles mixed-height card dragging cleanly and compensates scrollTop changes during drag', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt1', name: 'AltTall' }),
    ]
    const reorderSpy = installReorderMock(() => store.profiles)

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    // Short primary card (76px, midY = 38) above tall secondary card (116px, top = 86, bottom = 202)
    const rowEls = wrapper.findAll('[data-testid="account-order-item"]')
    const rects = [
      { top: 0, bottom: 76, height: 76 },
      { top: 86, bottom: 202, height: 116 },
    ]
    rowEls.forEach((rowWrapper, idx) => {
      const r = rects[idx]!
      vi.spyOn(rowWrapper.element, 'getBoundingClientRect').mockReturnValue({
        top: r.top,
        bottom: r.bottom,
        left: 0,
        right: 320,
        width: 320,
        height: r.height,
        x: 0,
        y: r.top,
        toJSON: () => ({}),
      } as DOMRect)
    })

    // Drag tall card up by -60px: its leading top edge (86 - 60 = 26) crosses short card midY (38)
    // well before reaching the top of the list, shifting short card down by 116 + 10 = +126px.
    const tallHandle = wrapper.findAll('[data-testid="account-drag-handle"]')[1]!
    tallHandle.element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerId: 21,
        clientX: 16,
        clientY: 140,
      }),
    )
    window.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 21, clientX: 16, clientY: 80 }),
    )
    await nextTick()

    let items = wrapper.findAll('[data-testid="account-order-item"]')
    expect(items[0]!.attributes('style')).toContain('translate3d(0, 126px, 0)')
    expect(items[0]!.classes()).toContain('pointer-events-none')

    // Scrolling the list container while holding the card compensates offsetY by scrollDelta
    const scrollEl = wrapper.element as HTMLElement
    Object.defineProperty(scrollEl, 'scrollTop', {
      configurable: true,
      writable: true,
      value: 30,
    })
    scrollEl.dispatchEvent(new Event('scroll'))
    await nextTick()

    items = wrapper.findAll('[data-testid="account-order-item"]')
    // rawOffsetY = (80 - 140) + 30 = -30 -> draggedTop = 86 - 30 = 56 > midY 38 -> snaps back to slot 1
    expect(items[1]!.attributes('style')).toContain('translate3d(0, -30px, 0)')
    expect(items[0]!.attributes('style')).toContain('translate3d(0, 0px, 0)')

    // Scroll back up to 0 and release -> commits reorder to index 0
    scrollEl.scrollTop = 0
    scrollEl.dispatchEvent(new Event('scroll'))
    await nextTick()
    window.dispatchEvent(
      new PointerEvent('pointerup', { pointerId: 21, clientX: 16, clientY: 80 }),
    )
    await flushPromises()
    await nextTick()

    expect(reorderSpy).toHaveBeenCalledTimes(1)
    expect(reorderSpy).toHaveBeenLastCalledWith({
      orderedIds: ['profile_alt1', DEFAULT_PROFILE_ID],
    })

    wrapper.unmount()
  })

  it('applies explicit FLIP class on button reorder and cleans it up when the timer expires', async () => {
    vi.useFakeTimers()
    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useShellStore(pinia)
      store.profiles = [
        makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
        makeProfile({ id: 'profile_alt1', name: 'Alt1' }),
      ]
      installReorderMock(() => store.profiles)

      const wrapper = mount(AccountsTab, {
        attachTo: document.body,
        global: { plugins: [pinia] },
      })
      await nextTick()

      // Position each item dynamically from its current DOM index so before/after tops differ
      const items = wrapper.findAll('[data-testid="account-order-item"]')
      for (const item of items) {
        vi.spyOn(item.element, 'getBoundingClientRect').mockImplementation(() => {
          const all = Array.from(
            wrapper.findAll('[data-testid="account-order-item"]').map((w) => w.element),
          )
          const idx = all.indexOf(item.element)
          const top = idx * 100
          return {
            top,
            bottom: top + 90,
            left: 0,
            right: 320,
            width: 320,
            height: 90,
            x: 0,
            y: top,
            toJSON: () => ({}),
          } as DOMRect
        })
      }

      await wrapper.findAll('[data-testid="account-move-up"]')[1]!.trigger('click')
      await nextTick()
      await nextTick()

      const movedItems = wrapper.findAll('[data-testid="account-order-item"]')
      expect(movedItems[0]!.classes()).toContain('account-card-flip-move')
      expect(movedItems[1]!.classes()).toContain('account-card-flip-move')
      expect((movedItems[0]!.element as HTMLElement).style.transform).toBe('')
      expect((movedItems[0]!.element as HTMLElement).style.transitionDuration).toBe('')
      expect(wrapper.find('[data-testid="account-order-list"]').classes()).toContain(
        'account-card-flip-active',
      )

      // Mid-swap pointer drag on a non-first card clears FLIP and keeps live drag transform
      const dragHandle1 = wrapper.findAll('[data-testid="account-drag-handle"]')[1]!
      dragHandle1.element.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          button: 0,
          pointerId: 41,
          clientX: 16,
          clientY: 120,
        }),
      )
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 41, clientX: 16, clientY: 60 }),
      )
      await nextTick()
      const draggedItems = wrapper.findAll('[data-testid="account-order-item"]')
      expect(draggedItems[1]!.attributes('data-dragging')).toBe('true')
      expect(draggedItems[1]!.classes()).not.toContain('account-card-flip-move')
      expect(draggedItems[1]!.attributes('style')).toContain('translate3d(0, -60px, 0)')
      window.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 41 }))

      // Re-trigger button FLIP and verify expiry timer removes residual FLIP classes
      await wrapper.findAll('[data-testid="account-move-down"]')[0]!.trigger('click')
      await nextTick()
      await nextTick()
      expect(wrapper.findAll('[data-testid="account-order-item"]')[0]!.classes()).toContain(
        'account-card-flip-move',
      )

      vi.advanceTimersByTime(300)
      await nextTick()
      expect(wrapper.find('[data-testid="account-order-list"]').classes()).not.toContain(
        'account-card-flip-active',
      )
      for (const el of wrapper.findAll('[data-testid="account-order-item"]')) {
        expect(el.classes()).not.toContain('account-card-flip-move')
      }

      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('measures FLIP delta relative to container, honors prefers-reduced-motion, and clears FLIP on rollback', async () => {
    const prevMatchMedia = window.matchMedia
    let reducedMotion = false
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    })

    try {
      const pinia = createPinia()
      setActivePinia(pinia)
      const store = useShellStore(pinia)
      store.profiles = [
        makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
        makeProfile({ id: 'profile_alt1', name: 'Alt1' }),
      ]
      let resolveReorder!: (res: ProfileActionResult) => void
      Object.defineProperty(window, 'gbfShell', {
        configurable: true,
        writable: true,
        value: {
          reorderProfiles: vi.fn(
            () =>
              new Promise<ProfileActionResult>((resolve) => {
                resolveReorder = resolve
              }),
          ),
        },
      })

      const wrapper = mount(AccountsTab, {
        attachTo: document.body,
        global: { plugins: [pinia] },
      })
      await nextTick()

      // Simulate scroll anchoring shifting containerTop by -40px across the DOM swap
      const listEl = wrapper.find('[data-testid="account-order-list"]').element as HTMLElement
      let containerTop = 0
      vi.spyOn(listEl, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            top: containerTop,
            bottom: containerTop + 200,
            left: 0,
            right: 320,
            width: 320,
            height: 200,
            x: 0,
            y: containerTop,
            toJSON: () => ({}),
          }) as DOMRect,
      )

      const capturedTransforms: Record<string, string[]> = {
        [DEFAULT_PROFILE_ID]: [],
        profile_alt1: [],
      }
      // Capture inline transforms right at the forced reflow read before playFlipAnimation clears them
      Object.defineProperty(listEl, 'offsetHeight', {
        configurable: true,
        get() {
          for (const item of wrapper.findAll('[data-testid="account-order-item"]')) {
            const el = item.element as HTMLElement
            const id = el.dataset.profileId
            if (id && el.style.transform) {
              capturedTransforms[id]!.push(el.style.transform)
            }
          }
          return 200
        },
      })
      for (const item of wrapper.findAll('[data-testid="account-order-item"]')) {
        const el = item.element as HTMLElement
        vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => {
          const all = wrapper.findAll('[data-testid="account-order-item"]').map((w) => w.element)
          const top = containerTop + all.indexOf(el) * 100
          return {
            top,
            bottom: top + 90,
            left: 0,
            right: 320,
            width: 320,
            height: 90,
            x: 0,
            y: top,
            toJSON: () => ({}),
          } as DOMRect
        })
      }

      const clickPromise = wrapper.findAll('[data-testid="account-move-up"]')[1]!.trigger('click')
      containerTop = -40
      await clickPromise
      await nextTick()
      await nextTick()

      // Inverted deltas stay +-100px despite containerTop shifting by -40px
      expect(capturedTransforms.profile_alt1).toContain('translate3d(0, 100px, 0)')
      expect(capturedTransforms[DEFAULT_PROFILE_ID]).toContain('translate3d(0, -100px, 0)')
      expect(wrapper.find('[data-testid="account-order-list"]').classes()).toContain(
        'account-card-flip-active',
      )

      // IPC failure rollback immediately clears FLIP active class and per-item move classes
      resolveReorder({ ok: false, error: '回滚测试' })
      await flushPromises()
      await nextTick()
      expect(wrapper.find('[data-testid="account-order-list"]').classes()).not.toContain(
        'account-card-flip-active',
      )
      for (const el of wrapper.findAll('[data-testid="account-order-item"]')) {
        expect(el.classes()).not.toContain('account-card-flip-move')
      }

      // Under prefers-reduced-motion: reduce, button reorder skips FLIP state completely
      reducedMotion = true
      capturedTransforms.profile_alt1.length = 0
      capturedTransforms[DEFAULT_PROFILE_ID]!.length = 0
      const reducedClick = wrapper.findAll('[data-testid="account-move-up"]')[1]!.trigger('click')
      await reducedClick
      await nextTick()
      expect(wrapper.find('[data-testid="account-order-list"]').classes()).not.toContain(
        'account-card-flip-active',
      )
      expect(capturedTransforms.profile_alt1).toEqual([])
      resolveReorder({ ok: true, profiles: [...store.profiles] })
      await flushPromises()

      wrapper.unmount()
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: prevMatchMedia,
      })
    }
  })

  it('opens creator as a floating modal dialog, auto-focuses name input, closes on Escape or backdrop click, surfaces creation errors inline, and respects IME composing', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true })]

    const createProfile = vi.fn(
      async (): Promise<ProfileActionResult> => ({ ok: false, error: '模拟创建失败' }),
    )
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { createProfile },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(false)

    // Click header "+ 新建账号" button to open floating modal dialog
    const openBtn = wrapper.find('[data-testid="account-open-creator-btn"]')
    expect(openBtn.text()).toContain(translate('zh', 'accounts.openCreatorBtn'))
    await openBtn.trigger('click')
    await nextTick()
    await nextTick()

    const backdrop = wrapper.find('[data-testid="account-creator-backdrop"]')
    const dialog = wrapper.find('[data-testid="account-creator-panel"]')
    expect(backdrop.exists()).toBe(true)
    expect(dialog.exists()).toBe(true)
    expect(dialog.attributes('role')).toBe('dialog')
    expect(dialog.attributes('aria-modal')).toBe('true')

    const nameInput = wrapper.find('[data-testid="creator-name-input"]')
    expect(document.activeElement).toBe(nameInput.element)
    expect(nameInput.attributes('maxlength')).toBe(String(MAX_PROFILE_NAME_LEN))

    // IME composing Escape & Enter must neither close nor submit
    await nameInput.setValue('小号')
    const composingEsc = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(composingEsc, 'isComposing', { value: true })
    window.dispatchEvent(composingEsc)
    await nextTick()
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(true)

    const composingEnter = new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(composingEnter, 'isComposing', { value: true })
    nameInput.element.dispatchEvent(composingEnter)
    await nextTick()
    expect(createProfile).not.toHaveBeenCalled()

    // Failed submission surfaces error inside the modal without discarding input
    await wrapper.find('[data-testid="creator-submit-btn"]').trigger('click')
    await flushPromises()
    await nextTick()
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="creator-error-banner"]').text()).toContain('模拟创建失败')
    expect((nameInput.element as HTMLInputElement).value).toBe('小号')

    // Editing name clears the inline modal error
    await nameInput.setValue('小号2')
    await nextTick()
    expect(wrapper.find('[data-testid="creator-error-banner"]').exists()).toBe(false)

    // Clicking the backdrop closes the modal
    await backdrop.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(false)

    // Reopen and verify capture-phase Escape closes even when triggered on window
    await openBtn.trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await nextTick()
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('auto-rotates to first unused preset color, supports custom hex color, and passes full payload or omits gameEntry when following global', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.appSettings = { ...store.appSettings, gameEntry: 'web' }
    store.dockState = { ...store.dockState, profileWindowMode: 'left', placements: {} }
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, color: PROFILE_PRESET_COLORS[0]!, isPrimary: true }),
      makeProfile({ id: 'profile_1', name: 'Alt1', color: PROFILE_PRESET_COLORS[1]! }),
      makeProfile({ id: 'profile_2', name: 'Alt2', color: PROFILE_PRESET_COLORS[2]! }),
    ]

    const createdDockState: DockState = {
      ...store.dockState,
      placements: {
        'profile:profile_new': {
          windowKey: 'profile:profile_new',
          kind: 'profileWindow',
          dockSide: 'right',
        },
      },
    }
    const createProfile = vi.fn(async (input: CreateProfileInput): Promise<ProfileActionResult> => {
      const next = makeProfile({
        id: 'profile_new',
        name: input.name,
        color: input.color ?? DEFAULT_PROFILE_COLOR,
        ...(input.gameEntry ? { gameEntry: input.gameEntry } : {}),
      })
      return {
        ok: true,
        profile: next,
        profiles: [...store.profiles, next],
        dockState: createdDockState,
      }
    })
    const openProfile = vi.fn(async (): Promise<ProfileActionResult> => ({ ok: true }))
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { createProfile, openProfile },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    await wrapper.find('[data-testid="account-open-creator-btn"]').trigger('click')
    await nextTick()

    // Auto-picked 4th preset color (index 3) since first 3 are occupied
    expect(wrapper.find('[data-testid="account-color-hex"]').text().trim()).toBe(
      PROFILE_PRESET_COLORS[3],
    )
    // Global entry hint appears when set to follow global
    expect(wrapper.find('[data-testid="creator-global-entry-hint"]').text()).toContain(
      translate('zh', 'accounts.entryBadgeWeb'),
    )

    // Custom hex color input updates label-row hex readout and embedded input preview dot
    const customInput = wrapper.find('[data-testid="account-custom-color-input"]')
    await customInput.setValue('#1234ab')
    await customInput.trigger('input')
    await nextTick()
    expect(wrapper.find('[data-testid="account-color-hex"]').text().trim()).toBe('#1234ab')
    expect(wrapper.find('[data-testid="creator-preview-dot"]').attributes('style')).toContain(
      'background-color: #1234ab',
    )

    // Select Steam entry and Right dock, enter name, submit with Enter
    const entryBtns = wrapper.find('[data-testid="creator-entry-control"]').findAll('button')
    await entryBtns[2]!.trigger('click') // Steam
    const dockBtns = wrapper.find('[data-testid="creator-dock-control"]').findAll('button')
    await dockBtns[2]!.trigger('click') // Right
    await nextTick()

    const nameInput = wrapper.find('[data-testid="creator-name-input"]')
    expect(nameInput.attributes('placeholder')).toBe(translate('zh', 'accounts.namePlaceholderSteam'))
    await nameInput.setValue('Steam副号')
    await nameInput.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await nextTick()

    expect(createProfile).toHaveBeenCalledWith({
      name: 'Steam副号',
      color: '#1234ab',
      gameEntry: 'steam',
      dockSide: 'right',
    })
    expect(store.dockState.placements['profile:profile_new']?.dockSide).toBe('right')
    expect(wrapper.find('[data-testid="account-creator-panel"]').exists()).toBe(false)

    // Newly created card is flashed and feedback banner offers 1-click "打开新窗口" + dismiss button
    const createdCard = wrapper.find('[data-profile-id="profile_new"]')
    expect(createdCard.attributes('data-highlighted')).toBe('true')
    const openNowBtn = wrapper.find('[data-testid="account-feedback-open-btn"]')
    expect(openNowBtn.exists()).toBe(true)
    await openNowBtn.trigger('click')
    await flushPromises()
    expect(openProfile).toHaveBeenCalledWith('profile_new')
    expect(wrapper.find('[data-testid="account-feedback-banner"]').exists()).toBe(false)

    // Reopen creator and submit while keeping "跟随全局": gameEntry must be omitted (undefined)
    await wrapper.find('[data-testid="account-open-creator-btn"]').trigger('click')
    await nextTick()
    await wrapper.find('[data-testid="creator-name-input"]').setValue('跟随全局号')
    await wrapper.find('[data-testid="creator-submit-btn"]').trigger('click')
    await flushPromises()
    await nextTick()

    const secondCallArg = createProfile.mock.calls[1]![0]
    expect(secondCallArg).toEqual({
      name: '跟随全局号',
      color: PROFILE_PRESET_COLORS[3],
      dockSide: 'left',
    })
    expect('gameEntry' in secondCallArg).toBe(false)

    // Dismiss button removes the feedback banner
    await wrapper.find('[data-testid="account-feedback-dismiss"]').trigger('click')
    await nextTick()
    expect(wrapper.find('[data-testid="account-feedback-banner"]').exists()).toBe(false)

    wrapper.unmount()
  })

  it('supports create-and-open flow, preserves created account on open failure, warns on duplicate names without blocking, and prevents double submit', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_existing', name: 'Steam', color: '#34d399' }),
    ]

    let resolveCreate!: (res: ProfileActionResult) => void
    const createProfile = vi.fn(
      () =>
        new Promise<ProfileActionResult>((resolve) => {
          resolveCreate = resolve
        }),
    )
    const openProfile = vi.fn(
      async (): Promise<ProfileActionResult> => ({ ok: false, error: '窗口启动受限' }),
    )
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { createProfile, openProfile },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    await wrapper.find('[data-testid="account-open-creator-btn"]').trigger('click')
    await nextTick()

    // Empty name disables both submit buttons
    const submitBtn = wrapper.find('[data-testid="creator-submit-btn"]')
    const createOpenBtn = wrapper.find('[data-testid="creator-create-open-btn"]')
    expect((submitBtn.element as HTMLButtonElement).disabled).toBe(true)
    expect((createOpenBtn.element as HTMLButtonElement).disabled).toBe(true)

    // Duplicate name (case-insensitive) displays gentle hint without disabling submit
    await wrapper.find('[data-testid="creator-name-input"]').setValue('steam')
    await nextTick()
    expect(wrapper.find('[data-testid="creator-duplicate-hint"]').exists()).toBe(true)
    expect((createOpenBtn.element as HTMLButtonElement).disabled).toBe(false)

    // Rapid double click triggers createProfile only once
    await createOpenBtn.trigger('click')
    await createOpenBtn.trigger('click')
    await nextTick()
    expect(createProfile).toHaveBeenCalledTimes(1)

    const created = makeProfile({ id: 'profile_created_open', name: 'steam', color: '#fbbf24' })
    resolveCreate({
      ok: true,
      profile: created,
      profiles: [...store.profiles, created],
    })
    await flushPromises()
    await nextTick()

    expect(openProfile).toHaveBeenCalledWith('profile_created_open')
    // Account remains persisted in store even though opening failed, and error banner is shown
    expect(store.profiles.some((p) => p.id === 'profile_created_open')).toBe(true)
    expect(wrapper.find('[data-testid="account-feedback-banner"]').text()).toContain('窗口启动受限')

    wrapper.unmount()
  })

  it('uses shared AccountColorPicker and 32-char limit in inline profile editing', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, isPrimary: true, isRunning: true }),
      makeProfile({ id: 'profile_alt', name: '旧名', color: '#38bdf8' }),
    ]

    const renameProfile = vi.fn(async (input: RenameProfileInput): Promise<ProfileActionResult> => {
      const updated = store.profiles.map((p) =>
        p.id === input.id ? { ...p, name: input.name, color: input.color ?? p.color } : p,
      )
      return { ok: true, profiles: updated }
    })
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { renameProfile },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    await wrapper.findAll('[data-testid="account-edit-btn"]')[1]!.trigger('click')
    await nextTick()

    const editInput = wrapper.find('[data-testid="account-edit-name-input"]')
    expect(editInput.attributes('maxlength')).toBe(String(MAX_PROFILE_NAME_LEN))
    expect(wrapper.find('[data-testid="account-color-picker"]').exists()).toBe(true)

    const longValidName = 'A'.repeat(MAX_PROFILE_NAME_LEN)
    await editInput.setValue(longValidName)
    const customColor = wrapper.find('[data-testid="account-custom-color-input"]')
    await customColor.setValue('#7c3aed')
    await customColor.trigger('input')
    await editInput.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await nextTick()

    expect(renameProfile).toHaveBeenCalledWith({
      id: 'profile_alt',
      name: longValidName,
      color: '#7c3aed',
    })

    wrapper.unmount()
  })

  it('renders inline entry/dock option triggers with accurate primary vs secondary summaries and toggles drawers independently', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const store = useShellStore(pinia)
    store.layout = { ...store.layout, profileId: DEFAULT_PROFILE_ID }
    store.dockState = {
      ...store.dockState,
      profileWindowMode: 'none',
      placements: {
        'profile:profile_gree': {
          windowKey: 'profile:profile_gree',
          kind: 'profileWindow',
          dockSide: 'right',
        },
      },
    }
    store.profiles = [
      makeProfile({ id: DEFAULT_PROFILE_ID, name: '主账号', isPrimary: true, isRunning: true }),
      makeProfile({
        id: 'profile_gree',
        name: 'GREE小号',
        gameEntry: 'gree',
        isPrimary: false,
      }),
    ]

    const setProfileGameEntry = vi.fn(async () => ({ ok: true, profiles: store.profiles }))
    const setProfileWindowDockMode = vi.fn(async () => store.dockState)
    Object.defineProperty(window, 'gbfShell', {
      configurable: true,
      writable: true,
      value: { setProfileGameEntry, setProfileWindowDockMode },
    })

    const wrapper = mount(AccountsTab, {
      attachTo: document.body,
      global: { plugins: [pinia] },
    })
    await nextTick()

    const items = wrapper.findAll('[data-testid="account-order-item"]')
    const primaryTrigger = items[0]!.get('[data-testid="account-advanced-options"]')
    const secondaryTrigger = items[1]!.get('[data-testid="account-advanced-options"]')
    const primaryBody = items[0]!.get('[data-testid="account-options-body"]')
    const secondaryBody = items[1]!.get('[data-testid="account-options-body"]')

    // Collapsed by default with aria-expanded="false", wired aria-controls, and v-show hidden bodies
    expect(primaryTrigger.attributes('aria-expanded')).toBe('false')
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('false')
    expect(primaryTrigger.attributes('aria-controls')).toBe(primaryBody.attributes('id'))
    expect(secondaryTrigger.attributes('aria-controls')).toBe(secondaryBody.attributes('id'))
    expect(primaryBody.attributes('id')).not.toBe(secondaryBody.attributes('id'))
    expect((primaryBody.element as HTMLElement).style.display).toBe('none')
    expect((secondaryBody.element as HTMLElement).style.display).toBe('none')

    // Primary card shows entry label + current entry (no dock label); secondary shows entry + dock
    expect(primaryTrigger.attributes('aria-label')).toBe(
      `${translate('zh', 'accounts.entryFieldLabel')}: ${translate('zh', 'accounts.entryFollowGlobal')}`,
    )
    expect(primaryTrigger.text()).toContain(translate('zh', 'accounts.entryFieldLabel'))
    expect(primaryTrigger.text()).toContain(translate('zh', 'accounts.entryFollowGlobal'))
    expect(primaryTrigger.text()).not.toContain(translate('zh', 'accounts.dockFree'))

    expect(secondaryTrigger.attributes('aria-label')).toBe(
      `${translate('zh', 'accounts.advancedOptionsTitle')}: ${translate('zh', 'accounts.entryBadgeGree')}, ${translate('zh', 'accounts.dockRight')}`,
    )
    expect(secondaryTrigger.text()).toContain(translate('zh', 'accounts.entryBadgeGree'))
    expect(secondaryTrigger.text()).toContain(translate('zh', 'accounts.dockRight'))

    // Expanding secondary drawer leaves primary drawer collapsed
    await secondaryTrigger.trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('true')
    expect((secondaryBody.element as HTMLElement).style.display).toBe('')
    expect(primaryTrigger.attributes('aria-expanded')).toBe('false')
    expect((primaryBody.element as HTMLElement).style.display).toBe('none')

    // Changing dock & entry inside the expanded drawer uses unified accounts dock labels and invokes store actions
    const dockBtns = items[1]!.get('[data-testid="account-dock-control"]').findAll('button')
    expect(dockBtns.map((btn) => btn.text().trim())).toEqual([
      translate('zh', 'accounts.dockFree'),
      translate('zh', 'accounts.dockLeft'),
      translate('zh', 'accounts.dockRight'),
    ])
    await dockBtns[1]!.trigger('click') // Dock Left
    expect(setProfileWindowDockMode).toHaveBeenCalledWith({
      profileId: 'profile_gree',
      dockSide: 'left',
    })

    const entryBtns = items[1]!.get('[data-testid="account-entry-control"]').findAll('button')
    await entryBtns[2]!.trigger('click') // Steam
    expect(setProfileGameEntry).toHaveBeenCalledWith({
      id: 'profile_gree',
      gameEntry: 'steam',
    })

    // Opening clear-session or delete confirmation collapses that card's expanded options drawer
    await items[1]!.get('[data-testid="account-clear-session-btn"]').trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('false')
    expect((secondaryBody.element as HTMLElement).style.display).toBe('none')

    await secondaryTrigger.trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('true')

    await items[1]!.get('[data-testid="account-delete-btn"]').trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('false')
    expect((secondaryBody.element as HTMLElement).style.display).toBe('none')

    // Re-expand and toggle closed directly via the trigger
    await secondaryTrigger.trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('true')
    await secondaryTrigger.trigger('click')
    await nextTick()
    expect(secondaryTrigger.attributes('aria-expanded')).toBe('false')
    expect((secondaryBody.element as HTMLElement).style.display).toBe('none')

    wrapper.unmount()
  })
})

describe('profileColor helpers', () => {
  it('picks the first unused preset color and wraps safely once all presets are occupied', () => {
    const firstThree = PROFILE_PRESET_COLORS.slice(0, 3).map((color) => ({ color }))
    expect(pickNextUnusedProfileColor(firstThree)).toBe(PROFILE_PRESET_COLORS[3])

    const allOccupied = PROFILE_PRESET_COLORS.map((color) => ({ color: color.toUpperCase() }))
    expect(pickNextUnusedProfileColor(allOccupied)).toBe(PROFILE_PRESET_COLORS[0])

    const allPlusOne = [...allOccupied, { color: '#112233' }]
    expect(pickNextUnusedProfileColor(allPlusOne)).toBe(PROFILE_PRESET_COLORS[1])
  })

  it('computes high-contrast check ink for light and dark hex fills', () => {
    expect(getSwatchCheckInk('#fbbf24')).toBe('#0f172a')
    expect(getSwatchCheckInk('#38bdf8')).toBe('#0f172a')
    expect(getSwatchCheckInk('#1e3a8a')).toBe('#ffffff')
    expect(getSwatchCheckInk('#0f172a')).toBe('#ffffff')
  })
})
