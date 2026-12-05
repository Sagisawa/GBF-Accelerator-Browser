/**
 * Host capability gaps — Chrome extension APIs this shell cannot honour.
 *
 * An extension declares these through `manifest.permissions`, but neither Electron's
 * native `chrome.*` surface nor the staging shim implements them, so anything built on
 * top degrades silently: the manifest still loads, the extension still reports success,
 * and only the dependent feature dies at runtime. Modelling the gap here (permission →
 * missing API entry points) keeps the reporting generic: every host — the Tarou slot and
 * the custom extension host alike — surfaces the same warning, and no per-extension
 * version sniffing is needed.
 */
export interface ExtensionCapabilityGap {
  /** Manifest permission that gates the API. */
  permission: string
  /** `chrome.*` entry points that will be missing at runtime. */
  apis: string[]
}

/**
 * Permissions that pass manifest validation but have no implementation behind them.
 * Keep this list to APIs we verified are absent — a false entry turns a working
 * extension into a scary warning.
 */
export const HOST_CAPABILITY_GAPS: readonly ExtensionCapabilityGap[] = [
  { permission: 'webRequest', apis: ['chrome.webRequest'] },
]

const GAP_BY_PERMISSION = new Map(HOST_CAPABILITY_GAPS.map((gap) => [gap.permission, gap]))

/**
 * Declared permission is the only standard signal available before the extension runs;
 * scanning bundles for API usage would be slower and still heuristic. A declared-but-unused
 * permission therefore produces a warning, which is the safe direction to err in.
 */
export function detectExtensionCapabilityGaps(
  permissions: readonly string[] | null | undefined,
): ExtensionCapabilityGap[] {
  if (!permissions || permissions.length === 0) return []
  const seen = new Set<string>()
  const gaps: ExtensionCapabilityGap[] = []
  for (const raw of permissions) {
    if (typeof raw !== 'string') continue
    const gap = GAP_BY_PERMISSION.get(raw.trim())
    if (!gap || seen.has(gap.permission)) continue
    seen.add(gap.permission)
    gaps.push({ permission: gap.permission, apis: [...gap.apis] })
  }
  return gaps
}

/** i18n key explaining one gap, e.g. `extensionHost.capabilityGap.webRequest`. */
export function capabilityGapMessageKey(gap: ExtensionCapabilityGap): string {
  return `extensionHost.capabilityGap.${gap.permission}`
}

/**
 * i18n key for the actionable fix of one gap, e.g.
 * `extensionHost.capabilityGapUpgrade.webRequest`. Kept separate from the explanation so the
 * upgrade target can name a concrete version without turning the detection into a
 * per-extension version check: the version knowledge belongs to the API, not to a product.
 */
export function capabilityGapUpgradeKey(gap: ExtensionCapabilityGap): string {
  return `extensionHost.capabilityGapUpgrade.${gap.permission}`
}

/** Compact one-line variant used by transient notices (toast), e.g. `…capabilityGapToast.webRequest`. */
export function capabilityGapToastKey(gap: ExtensionCapabilityGap): string {
  return `extensionHost.capabilityGapToast.${gap.permission}`
}

/**
 * Deep copy for status payloads: the catalogue and the cached manifest metadata are shared
 * between hosts, so anything handed to the UI must not alias them.
 */
export function cloneCapabilityGaps(
  gaps: readonly ExtensionCapabilityGap[],
): ExtensionCapabilityGap[] {
  return gaps.map((gap) => ({ permission: gap.permission, apis: [...gap.apis] }))
}
