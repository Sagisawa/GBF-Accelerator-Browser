import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type GlideEvent = { phase: string; windowNumber?: number }

const state = vi.hoisted(() => ({
  cursor: { x: 200, y: 200 },
  windows: new WeakMap<object, number>(),
  nextWinNumber: 100,
  unresolvable: new WeakSet<object>(),
  active: null as
    | null
    | { key: string; listener: (event: GlideEvent) => void; disposed: boolean },
  registerCalls: [] as string[],
  disposeCount: 0,
}))

vi.mock('electron', () => ({
  screen: {
    getCursorScreenPoint: () => ({ ...state.cursor }),
  },
}))

vi.mock('../../src/main/macClipHelper', () => ({
  getMacWindowNumber: (win: object | null) => {
    if (!win) return null
    if (state.unresolvable.has(win)) return null
    let num = state.windows.get(win)
    if (!num) {
      num = ++state.nextWinNumber
      state.windows.set(win, num)
    }
    return num
  },
  registerMacModifierGlideListener: (key: string, listener: (event: GlideEvent) => void) => {
    state.registerCalls.push(key)
    const entry = { key, listener, disposed: false }
    state.active = entry
    return () => {
      entry.disposed = true
      state.disposeCount += 1
      if (state.active === entry) state.active = null
    }
  },
}))

import { DEFAULT_GESTURE_CONFIG, type GestureConfig } from '@shared/gestures'
import {
  bindModifierGestureDispatcher,
  cancelModifierGesture,
  registerModifierGestureTarget,
  resetModifierGestureRouterForTests,
  resolveModifierGestureRoute,
  setModifierGestureInputFocused,
  syncModifierGestureMonitor,
  type ModifierGestureCandidate,
  type ModifierGestureDispatcher,
} from '@main/macModifierGesture'

const originalPlatform = process.platform

beforeEach(() => {
  Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
  resetModifierGestureRouterForTests()
  state.cursor = { x: 200, y: 200 }
  state.active = null
  state.registerCalls = []
  state.disposeCount = 0
  state.windows = new WeakMap<object, number>()
  state.unresolvable = new WeakSet<object>()
})

afterEach(() => {
  resetModifierGestureRouterForTests()
  Object.defineProperty(process, 'platform', { value: originalPlatform, configurable: true })
})

function candidate(overrides: Partial<ModifierGestureCandidate> = {}): ModifierGestureCandidate {
  return {
    runtimeId: 'main',
    windowNumber: 42,
    isGameVisible: true,
    isWebContentsFocused: true,
    isInputFocused: false,
    bounds: { x: 100, y: 100, width: 400, height: 400 },
    ...overrides,
  }
}

describe('resolveModifierGestureRoute', () => {
  const inside = { windowNumber: 42, cursorX: 200, cursorY: 200, enabled: true }

  it('routes to the matching window when every guard passes', () => {
    expect(resolveModifierGestureRoute([candidate()], inside)).toEqual({ runtimeId: 'main' })
  })

  it('refuses when the feature is disabled', () => {
    expect(resolveModifierGestureRoute([candidate()], { ...inside, enabled: false })).toEqual({
      runtimeId: null,
      reason: 'disabled',
    })
  })

  it('refuses events from another window', () => {
    expect(
      resolveModifierGestureRoute([candidate()], { ...inside, windowNumber: 7 }),
    ).toEqual({ runtimeId: null, reason: 'window-mismatch' })
  })

  it('blocks hidden game views', () => {
    expect(
      resolveModifierGestureRoute([candidate({ isGameVisible: false })], inside),
    ).toEqual({ runtimeId: null, reason: 'game-hidden' })
  })

  it('blocks game views that are not focused', () => {
    expect(
      resolveModifierGestureRoute([candidate({ isWebContentsFocused: false })], inside),
    ).toEqual({ runtimeId: null, reason: 'not-focused' })
  })

  it('blocks while a game text field is focused', () => {
    expect(resolveModifierGestureRoute([candidate({ isInputFocused: true })], inside)).toEqual({
      runtimeId: null,
      reason: 'input-focused',
    })
  })

  it('blocks the cursor outside the visible game clip rectangle', () => {
    expect(
      resolveModifierGestureRoute([candidate()], { ...inside, cursorX: 50, cursorY: 200 }),
    ).toEqual({ runtimeId: null, reason: 'outside-game-view' })
    expect(
      resolveModifierGestureRoute([candidate({ bounds: null })], inside),
    ).toEqual({ runtimeId: null, reason: 'outside-game-view' })
  })

  it('falls back to the single focused view when AppKit has no window number', () => {
    expect(
      resolveModifierGestureRoute([candidate({ windowNumber: null })], { ...inside, windowNumber: null }),
    ).toEqual({ runtimeId: 'main' })

    // Two focused views and no window number is ambiguous: never guess.
    expect(
      resolveModifierGestureRoute(
        [candidate(), candidate({ runtimeId: 'companion' })],
        { ...inside, windowNumber: null },
      ),
    ).toEqual({ runtimeId: null, reason: 'window-mismatch' })
  })
})

interface FakeTarget {
  win: { isDestroyed: () => boolean; isVisible: () => boolean }
  wc: { isDestroyed: () => boolean; isFocused: () => boolean }
}

function createTarget(runtimeId: string, options: { diagnostics?: () => unknown } = {}): FakeTarget & {
  runtimeId: string
  getWindow: () => object
  getWebContents: () => object
  getGameBounds: () => { x: number; y: number; width: number; height: number }
  isGameVisible: () => boolean
  getDiagnostics?: () => never
} {
  const win = { isDestroyed: () => false, isVisible: () => true }
  const wc = { isDestroyed: () => false, isFocused: () => true }
  return {
    runtimeId,
    win,
    wc,
    getWindow: () => win,
    getWebContents: () => wc,
    getGameBounds: () => ({ x: 100, y: 100, width: 400, height: 400 }),
    isGameVisible: () => true,
    ...(options.diagnostics ? { getDiagnostics: options.diagnostics as () => never } : {}),
  }
}

function createDispatcher(initial: Partial<GestureConfig> = {}) {
  let config: GestureConfig = { ...DEFAULT_GESTURE_CONFIG, ...initial }
  const configListeners: Array<(config: GestureConfig) => void> = []
  const calls: Array<{ phase: string; runtimeId?: string; source?: string }> = []
  const dispatcher: ModifierGestureDispatcher = {
    getConfig: () => config,
    handlePointerEvent: (phase, runtimeId, source) => {
      calls.push({ phase, runtimeId, source })
    },
    subscribeConfigChanged: (listener) => {
      configListeners.push(listener)
      return () => {
        const index = configListeners.indexOf(listener)
        if (index >= 0) configListeners.splice(index, 1)
      }
    },
  }
  return {
    dispatcher,
    calls,
    updateConfig(next: Partial<GestureConfig>) {
      config = { ...config, ...next }
      for (const listener of configListeners.slice()) listener(config)
    },
  }
}

function emit(event: GlideEvent): void {
  state.active?.listener(event)
}

describe('macOS modifier glide router', () => {
  it('attaches the native monitor with the configured modifier and detaches on change', () => {
    const { dispatcher, updateConfig } = createDispatcher({ modifierTrigger: 'alt' })
    const disposeBind = bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)

    expect(state.registerCalls).toEqual(['alt'])
    expect(state.active?.key).toBe('alt')

    updateConfig({ modifierTrigger: 'control' })
    expect(state.registerCalls).toEqual(['alt', 'control'])
    expect(state.disposeCount).toBeGreaterThanOrEqual(1)

    updateConfig({ modifierTrigger: 'off' })
    expect(state.active).toBeNull()

    updateConfig({ modifierTrigger: 'alt', enabled: false })
    expect(state.active).toBeNull()

    disposeTarget()
    disposeBind()
    expect(state.active).toBeNull()
  })

  it('never attaches the monitor without a registered game view', () => {
    const { dispatcher } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    syncModifierGestureMonitor()
    expect(state.active).toBeNull()
    expect(state.registerCalls).toEqual([])
  })

  it('dispatches down / move / up for a routed glide', () => {
    const { dispatcher, calls } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    emit({ phase: 'down', windowNumber: winNum })
    expect(calls).toEqual([{ phase: 'down', runtimeId: 'main', source: 'modifier' }])

    state.cursor = { x: 180, y: 200 }
    emit({ phase: 'move', windowNumber: winNum })
    expect(calls[1]).toEqual({ phase: 'move', runtimeId: 'main', source: 'modifier' })

    emit({ phase: 'up', windowNumber: winNum })
    expect(calls[2]).toEqual({ phase: 'up', runtimeId: 'main', source: 'modifier' })

    // A stray up/cancel after the glide ended must not reach the manager.
    emit({ phase: 'up', windowNumber: winNum })
    emit({ phase: 'cancel', windowNumber: winNum })
    expect(calls).toHaveLength(3)

    disposeTarget()
  })

  it('stays inert while a game text input is focused', () => {
    const { dispatcher, calls } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    setModifierGestureInputFocused('main', true)
    emit({ phase: 'down', windowNumber: winNum })
    emit({ phase: 'move', windowNumber: winNum })
    emit({ phase: 'up', windowNumber: winNum })
    expect(calls).toEqual([])

    setModifierGestureInputFocused('main', false)
    emit({ phase: 'down', windowNumber: winNum })
    expect(calls).toHaveLength(1)
    emit({ phase: 'up', windowNumber: winNum })

    disposeTarget()
  })

  it('ignores a glide started outside the visible game rectangle', () => {
    const { dispatcher, calls } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    state.cursor = { x: 1000, y: 1000 }
    emit({ phase: 'down', windowNumber: winNum })
    expect(calls).toEqual([])

    disposeTarget()
  })

  it('forwards a native cancel without aborting when the cursor crosses a sibling window', () => {
    const { dispatcher, calls } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    emit({ phase: 'down', windowNumber: winNum })
    emit({ phase: 'cancel', windowNumber: winNum })
    expect(calls[1]).toEqual({ phase: 'cancel', runtimeId: 'main', source: 'modifier' })
    expect(calls).toHaveLength(2)

    // A rightward / ↑→ glide routinely lands on the docked tool panel or companion
    // window mid-stroke; the gesture must survive that, not abort.
    emit({ phase: 'down', windowNumber: winNum })
    state.cursor = { x: 460, y: 200 }
    emit({ phase: 'move', windowNumber: winNum + 999 })
    expect(calls[3]).toEqual({ phase: 'move', runtimeId: 'main', source: 'modifier' })
    emit({ phase: 'up', windowNumber: winNum + 999 })
    expect(calls[4]).toEqual({ phase: 'up', runtimeId: 'main', source: 'modifier' })
    expect(calls).toHaveLength(5)

    disposeTarget()
  })

  it('cancels an in-flight glide when the target unregisters or is cancelled explicitly', () => {
    const { dispatcher, calls } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main')
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    emit({ phase: 'down', windowNumber: winNum })
    cancelModifierGesture('other')
    expect(calls).toHaveLength(1)
    cancelModifierGesture('main')
    expect(calls[1]).toEqual({ phase: 'cancel', runtimeId: 'main', source: 'modifier' })

    emit({ phase: 'down', windowNumber: winNum })
    disposeTarget()
    expect(calls[3]).toEqual({ phase: 'cancel', runtimeId: 'main', source: 'modifier' })
  })

  it('records a blocked glide in the diagnostics timeline', () => {
    const events: Array<{ event: string; message?: string; data?: Record<string, unknown> }> = []
    const sink = Object.assign(
      (entry: { event: string; message?: string; data?: Record<string, unknown> }) => {
        events.push(entry)
      },
      { isEnabled: () => true },
    )
    const { dispatcher } = createDispatcher({ modifierTrigger: 'alt' })
    bindModifierGestureDispatcher(dispatcher)
    const target = createTarget('main', { diagnostics: () => sink })
    const disposeTarget = registerModifierGestureTarget(target as never)
    const winNum = state.windows.get(target.win)!

    setModifierGestureInputFocused('main', true)
    emit({ phase: 'down', windowNumber: winNum })

    expect(events).toHaveLength(1)
    expect(events[0].event).toBe('modifier-glide')
    expect(events[0].message).toBe('input-focused')
    expect(events[0].data).toMatchObject({ reason: 'input-focused', modifier: 'alt' })

    // Events that belong to none of our game windows (detached panel, DevTools, another
    // profile) are routine noise and must not reach the diagnostics ring buffer.
    setModifierGestureInputFocused('main', false)
    emit({ phase: 'down', windowNumber: winNum + 5000 })
    expect(events).toHaveLength(1)

    disposeTarget()
  })
})
