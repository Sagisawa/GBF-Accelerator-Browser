import { describe, expect, it } from 'vitest'
import type { MacScrollSwipeGesture } from '../../src/main/macClipHelper'
import {
  DEFAULT_SWIPE_THRESHOLDS,
  backDirectionSign,
  classifyTrackpadGesture,
  decideTrackpadSwipe,
  historyBlocker,
  isPointInsideBounds,
  resolveEffectiveSwipeMode,
  resolveSwipeThresholds,
  resolveTrackpadSwipeMode,
  shouldRecordSwipeGesture,
  type SwipeContext,
} from '../../src/main/macTrackpadSwipePolicy'

/**
 * Default gesture mirrors the measured hardware values for a leftward "back" swipe
 * under the owner's configuration: sumX +164, sumY -4, 14 samples, 234ms.
 */
function gesture(over: Partial<MacScrollSwipeGesture> = {}): MacScrollSwipeGesture {
  return {
    sumX: 164,
    sumY: -4,
    samples: 14,
    durationMs: 234,
    closedByMomentum: false,
    cancelled: false,
    ...over,
  }
}

function context(over: Partial<SwipeContext> = {}): SwipeContext {
  return {
    focused: true,
    canGoBack: true,
    canGoForward: true,
    systemSwipeEnabled: true,
    msSinceLastTrigger: Number.POSITIVE_INFINITY,
    ...over,
  }
}

describe('decideTrackpadSwipe', () => {
  it('accepts a measured leftward flick as back', () => {
    const verdict = decideTrackpadSwipe(gesture(), context())
    expect(verdict.action).toBe('back')
    expect(verdict.direction).toBe('positive')
    expect(verdict.sumX).toBe(164)
  })

  it('treats a measured rightward flick as forward', () => {
    // Hardware: a rightward swipe measured sumX -194/-171/-320.
    const verdict = decideTrackpadSwipe(gesture({ sumX: -194, sumY: -3 }), context())
    expect(verdict.action).toBe('forward')
    expect(verdict.direction).toBe('negative')
  })

  it('never navigates on a cancelled gesture', () => {
    expect(decideTrackpadSwipe(gesture({ cancelled: true }), context()).reason).toBe('cancelled')
  })

  it('never navigates when the game view is not focused', () => {
    expect(decideTrackpadSwipe(gesture(), context({ focused: false })).reason).toBe('not-focused')
  })

  it('never goes back without a back target, but may still go forward', () => {
    const back = decideTrackpadSwipe(gesture({ sumX: 164 }), context({ canGoBack: false }))
    expect(back.action).toBe('ignore')
    expect(back.reason).toBe('cannot-go-back')

    const forward = decideTrackpadSwipe(
      gesture({ sumX: -194 }),
      context({ canGoBack: false, canGoForward: true }),
    )
    expect(forward.action).toBe('forward')
  })

  it('never goes forward without a forward target', () => {
    const verdict = decideTrackpadSwipe(gesture({ sumX: -194 }), context({ canGoForward: false }))
    expect(verdict.action).toBe('ignore')
    expect(verdict.reason).toBe('cannot-go-forward')
  })

  it('respects the macOS swipe-between-pages preference', () => {
    expect(decideTrackpadSwipe(gesture(), context({ systemSwipeEnabled: false })).reason).toBe(
      'system-pref-off',
    )
  })

  it('rejects slow drags', () => {
    // Hardware: deliberate slow drags took 668ms and 818ms and must not fire.
    expect(
      decideTrackpadSwipe(gesture({ sumX: 187, sumY: 47, samples: 40, durationMs: 668 }), context())
        .reason,
    ).toBe('too-slow')
    expect(
      decideTrackpadSwipe(gesture({ sumX: 72, sumY: -59, samples: 48, durationMs: 818 }), context())
        .reason,
    ).toBe('too-slow')
  })

  it('rejects gestures with too few samples to be a real swipe', () => {
    expect(decideTrackpadSwipe(gesture({ samples: 2 }), context()).reason).toBe('too-few-samples')
  })

  it('rejects travel below the threshold and accepts it at the threshold', () => {
    const below = DEFAULT_SWIPE_THRESHOLDS.minAbsX - 1
    expect(decideTrackpadSwipe(gesture({ sumX: below }), context()).reason).toBe('too-short')
    expect(
      decideTrackpadSwipe(gesture({ sumX: DEFAULT_SWIPE_THRESHOLDS.minAbsX }), context()).action,
    ).toBe('back')
  })

  it('never treats vertical scrolling as a swipe, however far it travels', () => {
    // Hardware: vertical scroll measured sumX -31/+16 against sumY +145/-216.
    // The small horizontal travel is rejected on magnitude before the axis test runs...
    expect(decideTrackpadSwipe(gesture({ sumX: -31, sumY: 145 }), context()).reason).toBe(
      'too-short',
    )
    // ...and a vertical scroll with enough horizontal noise still fails the axis ratio.
    expect(decideTrackpadSwipe(gesture({ sumX: 80, sumY: -300 }), context()).reason).toBe(
      'not-horizontal',
    )
  })

  it('follows the configured direction instead of a hard-coded sign', () => {
    const flipped = { ...DEFAULT_SWIPE_THRESHOLDS, backDirection: -1 as const }
    expect(decideTrackpadSwipe(gesture({ sumX: -194 }), context(), flipped).action).toBe('back')
    expect(decideTrackpadSwipe(gesture({ sumX: 164 }), context(), flipped).action).toBe('forward')
  })

  it('suppresses a second trigger inside the cooldown window, in both directions', () => {
    const within = DEFAULT_SWIPE_THRESHOLDS.cooldownMs - 1
    expect(decideTrackpadSwipe(gesture(), context({ msSinceLastTrigger: within })).reason).toBe(
      'cooldown',
    )
    expect(
      decideTrackpadSwipe(gesture({ sumX: -194 }), context({ msSinceLastTrigger: within })).reason,
    ).toBe('cooldown')
    expect(
      decideTrackpadSwipe(
        gesture(),
        context({ msSinceLastTrigger: DEFAULT_SWIPE_THRESHOLDS.cooldownMs }),
      ).action,
    ).toBe('back')
  })

  it('rejects gestures outside the visible game view', () => {
    expect(decideTrackpadSwipe(gesture(), context({ inGameView: false })).reason).toBe(
      'outside-game-view',
    )
  })

  it('ignores non-finite deltas instead of navigating on garbage', () => {
    const verdict = decideTrackpadSwipe(gesture({ sumX: Number.NaN }), context())
    expect(verdict.action).toBe('ignore')
    expect(verdict.reason).toBe('too-short')
  })
})

describe('classifyTrackpadGesture', () => {
  it('decides direction without any history context', () => {
    // The wiring calls this before touching navigationHistory, so vertical scrolling
    // must be rejected here, not by a history guard.
    const vertical = classifyTrackpadGesture(
      gesture({ sumX: 16, sumY: -216 }),
      { focused: true, systemSwipeEnabled: true, msSinceLastTrigger: Infinity },
    )
    expect(vertical.action).toBe('ignore')
    expect(vertical.reason).toBe('too-short')

    const back = classifyTrackpadGesture(gesture(), {
      focused: true,
      systemSwipeEnabled: true,
      msSinceLastTrigger: Infinity,
    })
    expect(back.action).toBe('back')
  })

  it('applies the cooldown before any history guard', () => {
    const verdict = decideTrackpadSwipe(
      gesture(),
      context({ canGoBack: false, msSinceLastTrigger: 10 }),
    )
    expect(verdict.reason).toBe('cooldown')
  })
})

describe('historyBlocker', () => {
  it('names the direction that is unavailable', () => {
    expect(historyBlocker('back', false)).toBe('cannot-go-back')
    expect(historyBlocker('forward', false)).toBe('cannot-go-forward')
  })

  it('returns null when the step is available', () => {
    expect(historyBlocker('back', true)).toBeNull()
    expect(historyBlocker('forward', true)).toBeNull()
  })
})

describe('settings wiring helpers', () => {
  it('keeps the feature off unless the setting is on', () => {
    expect(resolveEffectiveSwipeMode('off', false)).toBe('off')
    expect(resolveEffectiveSwipeMode('off', true)).toBe('act')
  })

  it('lets the env override win over a stale setting', () => {
    // A dry-run session must survive a setting that happens to be off.
    expect(resolveEffectiveSwipeMode('dry', false)).toBe('dry')
    expect(resolveEffectiveSwipeMode('act', false)).toBe('act')
  })

  it('maps the chosen direction onto the measured delta sign', () => {
    // Measured: fingers moving left report positive scrollingDeltaX.
    expect(backDirectionSign('left')).toBe(1)
    expect(backDirectionSign('right')).toBe(-1)
  })
})

describe('environment overrides', () => {
  it('is ignored when overrides are disabled, so a packaged build follows the setting', () => {
    const prevMode = process.env.GBF_SWIPE_BACK
    const prevDir = process.env.GBF_SWIPE_BACK_DIR
    process.env.GBF_SWIPE_BACK = 'act'
    process.env.GBF_SWIPE_BACK_DIR = '-1'
    try {
      // Development: the override wins, which is what makes dry-run tuning possible.
      expect(resolveTrackpadSwipeMode(true)).toBe('act')
      expect(resolveSwipeThresholds(1, true).backDirection).toBe(-1)

      // Packaged: a leftover export in a shell profile must change nothing.
      expect(resolveTrackpadSwipeMode(false)).toBe('off')
      expect(resolveSwipeThresholds(1, false).backDirection).toBe(1)
    } finally {
      if (prevMode === undefined) delete process.env.GBF_SWIPE_BACK
      else process.env.GBF_SWIPE_BACK = prevMode
      if (prevDir === undefined) delete process.env.GBF_SWIPE_BACK_DIR
      else process.env.GBF_SWIPE_BACK_DIR = prevDir
    }
  })
})

describe('shouldRecordSwipeGesture', () => {
  it('records anything that acted', () => {
    const verdict = decideTrackpadSwipe(gesture(), context())
    expect(verdict.action).toBe('back')
    expect(shouldRecordSwipeGesture(gesture(), verdict)).toBe(true)
  })

  it('skips plain vertical scrolling so it cannot flush the timeline', () => {
    // Hardware: vertical scrolling moves sumX only 8-24.
    const vertical = gesture({ sumX: 16, sumY: -216 })
    expect(shouldRecordSwipeGesture(vertical, decideTrackpadSwipe(vertical, context()))).toBe(false)
  })

  it('keeps near misses, which is where "it does nothing" reports hide', () => {
    // 40pt of travel is short of the 50pt trigger but clearly horizontal.
    const nearMiss = gesture({ sumX: 40, sumY: -6 })
    const verdict = decideTrackpadSwipe(nearMiss, context())
    expect(verdict.reason).toBe('too-short')
    expect(shouldRecordSwipeGesture(nearMiss, verdict)).toBe(true)
  })
})

describe('isPointInsideBounds', () => {
  const rect = { x: 100, y: 40, width: 640, height: 500 }

  it('accepts points inside [x, x+width) x [y, y+height)', () => {
    expect(isPointInsideBounds(100, 40, rect)).toBe(true)
    expect(isPointInsideBounds(400, 300, rect)).toBe(true)
    expect(isPointInsideBounds(739.9, 539.9, rect)).toBe(true)
  })

  it('rejects points outside or on exclusive upper edges', () => {
    expect(isPointInsideBounds(99.9, 100, rect)).toBe(false)
    expect(isPointInsideBounds(200, 39.9, rect)).toBe(false)
    expect(isPointInsideBounds(740, 100, rect)).toBe(false)
    expect(isPointInsideBounds(200, 540, rect)).toBe(false)
  })

  it('rejects missing/empty bounds and non-finite coordinates', () => {
    expect(isPointInsideBounds(150, 100, null)).toBe(false)
    expect(isPointInsideBounds(150, 100, { x: 0, y: 0, width: 0, height: 100 })).toBe(false)
    expect(isPointInsideBounds(undefined, 100, rect)).toBe(false)
    expect(isPointInsideBounds(150, Number.NaN, rect)).toBe(false)
  })
})
