import {
  DEFAULT_PROFILE_COLOR,
  PROFILE_PRESET_COLORS,
  type ProfileInfo,
} from '@shared/types'

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i
const DARK_INK_LUMINANCE = 0.008568 // Relative luminance of #0f172a

export function normalizeProfileHex(
  raw: string | undefined,
  fallback = DEFAULT_PROFILE_COLOR,
): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim().toLowerCase()
  }
  return fallback.toLowerCase()
}

export function isPresetProfileColor(hex: string): boolean {
  const normalized = normalizeProfileHex(hex, '')
  if (!normalized) return false
  return PROFILE_PRESET_COLORS.some((preset) => preset.toLowerCase() === normalized)
}

/**
 * Picks the first preset color not currently used by any existing profile.
 * Once all preset colors are occupied, cycles deterministically by list length.
 */
export function pickNextUnusedProfileColor(
  profiles: readonly Pick<ProfileInfo, 'color'>[],
): string {
  const used = new Set<string>()
  for (const profile of profiles) {
    if (typeof profile.color === 'string' && profile.color.trim()) {
      used.add(profile.color.trim().toLowerCase())
    }
  }

  for (const preset of PROFILE_PRESET_COLORS) {
    if (!used.has(preset.toLowerCase())) {
      return preset
    }
  }

  return (
    PROFILE_PRESET_COLORS[profiles.length % PROFILE_PRESET_COLORS.length] ??
    DEFAULT_PROFILE_COLOR
  )
}

function linearizeSrgbChannel(channel255: number): number {
  const c = channel255 / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

/**
 * Chooses high-contrast check icon ink (`#0f172a` vs `#ffffff`) for a swatch fill
 * using WCAG 2.1 relative luminance contrast ratios.
 */
export function getSwatchCheckInk(hex: string): '#0f172a' | '#ffffff' {
  const normalized = normalizeProfileHex(hex)
  const r = Number.parseInt(normalized.slice(1, 3), 16)
  const g = Number.parseInt(normalized.slice(3, 5), 16)
  const b = Number.parseInt(normalized.slice(5, 7), 16)
  const lum =
    0.2126 * linearizeSrgbChannel(r) +
    0.7152 * linearizeSrgbChannel(g) +
    0.0722 * linearizeSrgbChannel(b)

  const contrastWhite = 1.05 / (lum + 0.05)
  const contrastDark = (lum + 0.05) / (DARK_INK_LUMINANCE + 0.05)
  return contrastDark >= contrastWhite ? '#0f172a' : '#ffffff'
}
