import { resolveInitialPlatform } from '@shared/platform'

/**
 * Applies `platform-mac` or `platform-win` to `document.documentElement` before
 * first paint so standalone windows and transparent overlays select the matching
 * OS font family rules (`@font-face` / system UI font stack).
 */
export function applyPlatformClass(explicitPlatform?: NodeJS.Platform): NodeJS.Platform | undefined {
  if (typeof document === 'undefined') return undefined
  const platform = explicitPlatform ?? resolveInitialPlatform()
  document.documentElement.classList.toggle('platform-mac', platform === 'darwin')
  document.documentElement.classList.toggle('platform-win', platform === 'win32')
  return platform
}
