import { describe, expect, it } from 'vitest'
import {
  DEFAULT_GESTURE_CONFIG,
  DEFAULT_GESTURE_MODIFIER_TRIGGER,
  formatCustomUrlLabel,
  formatGestureArrows,
  GestureRecognizer,
  normalizeGesturePattern,
  resolveGestureAction,
  resolveGestureActionTargetUrl,
  sanitizeCustomUrl,
  sanitizeGestureConfig,
  sanitizeGestureModifierTrigger,
} from '../../src/shared/gestures'

describe('gestures', () => {
  it('provides exact default bindings requested by user and leaves DR/DL unset', () => {
    const bindings = DEFAULT_GESTURE_CONFIG.bindings
    expect(resolveGestureAction(bindings, 'L')?.id).toBe('goBack')
    expect(resolveGestureAction(bindings, 'R')?.id).toBe('goForward')
    expect(resolveGestureAction(bindings, 'D')?.id).toBe('reload')
    expect(resolveGestureAction(bindings, 'UL')?.id).toBe('navAssist')
    expect(resolveGestureAction(bindings, 'UL')?.url).toBe('https://game.granbluefantasy.jp/#quest/assist')
    expect(resolveGestureAction(bindings, 'UR')?.id).toBe('navHome')
    expect(resolveGestureAction(bindings, 'UR')?.url).toBe('https://game.granbluefantasy.jp/#mypage')

    expect(resolveGestureAction(bindings, 'DR')).toBeNull()
    expect(resolveGestureAction(bindings, 'DL')).toBeNull()
  })

  it('ignores small right-click jitter below activation distance', () => {
    const rec = new GestureRecognizer({ activationDistancePx: 12, stepDistancePx: 24 })
    rec.start({ x: 100, y: 100 })
    const moved = rec.move({ x: 105, y: 104 })
    expect(moved.active).toBe(false)
    expect(moved.pattern).toBe('')

    const finished = rec.finish({ x: 106, y: 105 })
    expect(finished.active).toBe(false)
    expect(finished.pattern).toBe('')
    expect(rec.isTracking()).toBe(false)
  })

  it('recognizes single-stroke and two-stroke directional gestures accurately', () => {
    const rec = new GestureRecognizer({ activationDistancePx: 12, stepDistancePx: 24 })

    // Left (←) with repeated horizontal moves deduplicated
    rec.start({ x: 200, y: 200 })
    rec.move({ x: 160, y: 202 })
    rec.move({ x: 110, y: 203 })
    expect(rec.finish().pattern).toBe('L')

    // Right (→)
    rec.start({ x: 200, y: 200 })
    rec.move({ x: 240, y: 198 })
    expect(rec.finish().pattern).toBe('R')

    // Down (↓)
    rec.start({ x: 200, y: 200 })
    rec.move({ x: 202, y: 245 })
    expect(rec.finish().pattern).toBe('D')

    // Up then Left (↑←)
    rec.start({ x: 200, y: 300 })
    rec.move({ x: 200, y: 260 })
    rec.move({ x: 200, y: 220 })
    rec.move({ x: 165, y: 220 })
    const ul = rec.finish()
    expect(ul.active).toBe(true)
    expect(ul.pattern).toBe('UL')

    // Up then Right (↑→)
    rec.start({ x: 200, y: 300 })
    rec.move({ x: 200, y: 240 })
    rec.move({ x: 240, y: 240 })
    expect(rec.finish().pattern).toBe('UR')
  })

  it('recognizes short single-stroke gestures as soon as activation distance is reached', () => {
    const rec = new GestureRecognizer({ activationDistancePx: 10, stepDistancePx: 20 })

    // Short 10px left swipe activates and immediately resolves 'L' without a dead zone
    rec.start({ x: 200, y: 200 })
    const moved = rec.move({ x: 190, y: 200 })
    expect(moved.active).toBe(true)
    expect(moved.pattern).toBe('L')
    expect(rec.finish().pattern).toBe('L')

    // Small 12px secondary wobble after 'L' does not falsely append a second stroke
    rec.start({ x: 200, y: 200 })
    rec.move({ x: 185, y: 200 })
    rec.move({ x: 185, y: 212 })
    expect(rec.finish().pattern).toBe('L')

    // Deliberate >= 20px turn still recognizes multi-stroke 'UL'
    rec.start({ x: 200, y: 200 })
    rec.move({ x: 200, y: 186 })
    rec.move({ x: 178, y: 186 })
    expect(rec.finish().pattern).toBe('UL')
  })

  it('normalizes patterns and formats directional arrows', () => {
    expect(normalizeGesturePattern(' uulr ')).toBe('ULR')
    expect(normalizeGesturePattern('ddrrlluu')).toBe('DRLU')
    expect(normalizeGesturePattern('xyz123')).toBe('')
    expect(formatGestureArrows('UL')).toBe('↑ ←')
    expect(formatGestureArrows('UR')).toBe('↑ →')
  })

  it('sanitizes persisted config safely while keeping user customization', () => {
    const clean = sanitizeGestureConfig({
      enabled: false,
      showTrail: false,
      showHint: true,
      trailColor: 'not-a-color',
      trailWidth: 99,
      bindings: [
        { pattern: 'ddrr', action: 'toggleMute' },
        { pattern: 'DR', action: 'goBack' }, // duplicate normalized DR -> skipped
        { pattern: 'DL', action: 'unknownAction' }, // invalid action -> skipped
        { pattern: 'U', action: 'navParty' },
      ],
    })

    expect(clean.enabled).toBe(false)
    expect(clean.showTrail).toBe(false)
    expect(clean.showHint).toBe(true)
    expect(clean.trailColor).toBe(DEFAULT_GESTURE_CONFIG.trailColor)
    expect(clean.trailWidth).toBe(8)
    expect(clean.bindings).toEqual([
      { pattern: 'DR', action: 'toggleMute' },
      { pattern: 'U', action: 'navParty' },
    ])
  })

  it('preserves empty custom bindings array when user deletes all bindings', () => {
    const clean = sanitizeGestureConfig({ bindings: [] })
    expect(clean.bindings).toEqual([])
  })

  it('supports custom URL bindings and rejects unsafe protocols', () => {
    expect(sanitizeCustomUrl(' https://game.granbluefantasy.jp/#quest/supporter/730011/1 ')).toBe(
      'https://game.granbluefantasy.jp/#quest/supporter/730011/1',
    )
    expect(sanitizeCustomUrl('javascript:alert(1)')).toBeUndefined()
    expect(sanitizeCustomUrl('file:///C:/Windows/System32')).toBeUndefined()
    expect(sanitizeCustomUrl('not a url')).toBeUndefined()

    const clean = sanitizeGestureConfig({
      bindings: [
        { pattern: 'DR', action: 'navCustom', customUrl: 'https://game.granbluefantasy.jp/#quest/index' },
        { pattern: 'DL', action: 'navCustom', customUrl: 'javascript:alert(1)' },
      ],
    })
    expect(clean.bindings).toEqual([
      { pattern: 'DR', action: 'navCustom', customUrl: 'https://game.granbluefantasy.jp/#quest/index' },
      { pattern: 'DL', action: 'navCustom' },
    ])

    const resolved = resolveGestureAction(clean.bindings, 'DR')
    expect(resolved?.id).toBe('navCustom')
    expect(resolved?.url).toBe('https://game.granbluefantasy.jp/#quest/index')
    expect(resolved?.label).toBe('跳转 #quest/index')

    // Missing/invalid custom URL does not resolve to an executable navigation action
    expect(resolveGestureAction(clean.bindings, 'DL')).toBeNull()
    expect(formatCustomUrlLabel('https://steam.granbluefantasy.com/#quest/assist')).toBe(
      '跳转 #quest/assist',
    )
    expect(formatCustomUrlLabel('https://example.com/foo/bar')).toBe('跳转 example.com/foo/bar')

    expect(
      resolveGestureActionTargetUrl(
        'navHome',
        'https://game.granbluefantasy.jp/#mypage',
        'https://steam.granbluefantasy.com/#quest/assist',
      ),
    ).toBe('https://steam.granbluefantasy.com/#mypage')
    expect(
      resolveGestureActionTargetUrl(
        'navAssist',
        'https://game.granbluefantasy.jp/#quest/assist',
        'https://connect.mobage.jp/login',
        'steam',
      ),
    ).toBe('https://steam.granbluefantasy.com/#quest/assist')
  })
})

describe('gesture modifier trigger', () => {
  it('defaults to Option so the macOS trackpad glide works out of the box', () => {
    expect(DEFAULT_GESTURE_MODIFIER_TRIGGER).toBe('alt')
    expect(DEFAULT_GESTURE_CONFIG.modifierTrigger).toBe('alt')
  })

  it('keeps every supported value', () => {
    for (const value of ['off', 'alt', 'control'] as const) {
      expect(sanitizeGestureModifierTrigger(value)).toBe(value)
      expect(sanitizeGestureConfig({ modifierTrigger: value }).modifierTrigger).toBe(value)
    }
  })

  it('falls back to the default for unknown or missing values', () => {
    expect(sanitizeGestureModifierTrigger('command')).toBe('alt')
    expect(sanitizeGestureModifierTrigger(undefined)).toBe('alt')
    expect(sanitizeGestureModifierTrigger(1)).toBe('alt')
    expect(sanitizeGestureModifierTrigger(null)).toBe('alt')
  })

  it('upgrades a legacy gestures.json without treating it as corrupt', () => {
    // A pre-1.5 config has no modifierTrigger field at all; it must be silently filled in.
    const legacy = sanitizeGestureConfig({
      enabled: true,
      showTrail: true,
      showHint: true,
      trailColor: '#38bdf8',
      trailWidth: 3,
      bindings: [{ pattern: 'L', action: 'goBack' }],
    })
    expect(legacy.modifierTrigger).toBe('alt')
    expect(legacy.bindings).toEqual([{ pattern: 'L', action: 'goBack' }])

    const nonObject = sanitizeGestureConfig('not-an-object')
    expect(nonObject.modifierTrigger).toBe('alt')
  })
})
