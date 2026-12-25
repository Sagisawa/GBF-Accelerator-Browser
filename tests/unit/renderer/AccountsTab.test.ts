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
  type ProfileActionResult,
  type ProfileInfo,
  type ReorderProfilesInput,
} from '@shared/types'
import { useShellStore } from '@renderer/stores/shellStore'
import AccountsTab from '@renderer/views/AccountsTab.vue'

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

    expect(reorderSpy).toHaveBeenCalledWith({
      orderedIds: ['profile_alt1', DEFAULT_PROFILE_ID, 'profile_alt2'],
    })
    const itemsAfterUp = wrapper.findAll('[data-testid="account-order-item"]')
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

    // 1. Drag Alt2 (pos 2) above Default (clientY = 10 < row0.midY 45) and release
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

    expect(document.body.querySelector('[data-testid="account-drag-ghost"]')).not.toBeNull()
    expect(wrapper.find('[data-testid="account-order-drop-indicator"]').exists()).toBe(true)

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
    expect(document.body.querySelector('[data-testid="account-drag-ghost"]')).toBeNull()

    // 2. Start another drag and press Escape -> cancels without calling reorderProfiles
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
    expect(document.body.querySelector('[data-testid="account-drag-ghost"]')).not.toBeNull()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(document.body.querySelector('[data-testid="account-drag-ghost"]')).toBeNull()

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

    // Failed IPC surfaces error feedback
    resolvePending({ ok: false, error: '顺序保存失败测试' })
    await flushPromises()
    await nextTick()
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

    // Dragging beyond 4px onto the same slot hides drop indicator and does not reorder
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
    expect(wrapper.find('[data-testid="account-order-drop-indicator"]').exists()).toBe(false)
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
})
