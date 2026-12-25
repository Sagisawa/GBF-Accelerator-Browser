export type ToolbarZone = 'left' | 'right'

export type ToolbarVisibilityMode = 'always' | 'when-active' | 'multi-only' | 'hidden'

export type ToolbarItemId =
  | 'back'
  | 'reload'
  | 'home'
  | 'companion'
  | 'primaryExtensionPanel'
  | 'userscripts'
  | 'customExtensions'
  | 'topChromeDrawer'
  | 'quickSites'
  | 'copyUrl'
  | 'profile'
  | 'windowOpacity'
  | 'mute'
  | 'alwaysOnTop'
  | 'immersive'
  | 'devtools'
  | 'panel'

export interface ToolbarItemConfig {
  id: ToolbarItemId
  zone: ToolbarZone
  visibility: ToolbarVisibilityMode
}

export interface TopToolbarConfig {
  version: 1
  items: ToolbarItemConfig[]
}

export interface ToolbarItemDefinition {
  id: ToolbarItemId
  defaultZone: ToolbarZone
  defaultVisibility: ToolbarVisibilityMode
  allowedModes: readonly ToolbarVisibilityMode[]
  /** Items whose zone is fixed (e.g. tool panel toggle stays on the right edge). */
  fixedZone?: ToolbarZone
  /** Legacy alias accepted during import/sanitization without leaking extension names. */
  legacyAliases?: readonly string[]
}

export const TOOLBAR_ITEM_DEFINITIONS: readonly ToolbarItemDefinition[] = [
  {
    id: 'back',
    defaultZone: 'left',
    defaultVisibility: 'always',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'reload',
    defaultZone: 'left',
    defaultVisibility: 'always',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'home',
    defaultZone: 'left',
    defaultVisibility: 'always',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'companion',
    defaultZone: 'left',
    defaultVisibility: 'always',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'primaryExtensionPanel',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
    legacyAliases: ['tarou', 'tarouPanel'],
  },
  {
    id: 'userscripts',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'customExtensions',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'topChromeDrawer',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'quickSites',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'copyUrl',
    defaultZone: 'left',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'profile',
    defaultZone: 'right',
    defaultVisibility: 'always',
    allowedModes: ['always', 'multi-only', 'hidden'],
  },
  {
    id: 'windowOpacity',
    defaultZone: 'right',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'when-active', 'hidden'],
  },
  {
    id: 'mute',
    defaultZone: 'right',
    defaultVisibility: 'when-active',
    allowedModes: ['always', 'when-active', 'hidden'],
  },
  {
    id: 'alwaysOnTop',
    defaultZone: 'right',
    defaultVisibility: 'when-active',
    allowedModes: ['always', 'when-active', 'hidden'],
  },
  {
    id: 'immersive',
    defaultZone: 'right',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'devtools',
    defaultZone: 'right',
    defaultVisibility: 'hidden',
    allowedModes: ['always', 'hidden'],
  },
  {
    id: 'panel',
    defaultZone: 'right',
    defaultVisibility: 'always',
    allowedModes: ['always', 'hidden'],
    fixedZone: 'right',
  },
] as const

const DEFINITION_MAP = new Map<ToolbarItemId, ToolbarItemDefinition>(
  TOOLBAR_ITEM_DEFINITIONS.map((def) => [def.id, def]),
)

const ALIAS_MAP = new Map<string, ToolbarItemId>()
for (const def of TOOLBAR_ITEM_DEFINITIONS) {
  ALIAS_MAP.set(def.id, def.id)
  if (def.legacyAliases) {
    for (const alias of def.legacyAliases) {
      ALIAS_MAP.set(alias, def.id)
    }
  }
}

export function getToolbarItemDefinition(id: ToolbarItemId): ToolbarItemDefinition {
  return DEFINITION_MAP.get(id)!
}

export function resolveToolbarItemId(raw: unknown): ToolbarItemId | null {
  if (typeof raw !== 'string') return null
  return ALIAS_MAP.get(raw) ?? null
}

export function createDefaultTopToolbarConfig(): TopToolbarConfig {
  return {
    version: 1,
    items: TOOLBAR_ITEM_DEFINITIONS.map((def) => ({
      id: def.id,
      zone: def.defaultZone,
      visibility: def.defaultVisibility,
    })),
  }
}

export const DEFAULT_TOP_TOOLBAR_CONFIG: TopToolbarConfig = createDefaultTopToolbarConfig()

export interface LegacyToolbarButtonFlags {
  tarouToolbarButtonEnabled?: boolean
  userscriptsToolbarButtonEnabled?: boolean
  customExtensionsToolbarButtonEnabled?: boolean
}

function sanitizeZone(raw: unknown, def: ToolbarItemDefinition): ToolbarZone {
  if (def.fixedZone) return def.fixedZone
  if (raw === 'left' || raw === 'right') return raw
  return def.defaultZone
}

function sanitizeVisibility(raw: unknown, def: ToolbarItemDefinition): ToolbarVisibilityMode {
  if (typeof raw === 'string' && (def.allowedModes as readonly string[]).includes(raw)) {
    return raw as ToolbarVisibilityMode
  }
  return def.defaultVisibility
}

/**
 * Normalizes a persisted or imported `TopToolbarConfig`.
 * When `raw` is absent (upgrading from older settings), migrates legacy toolbar button flags.
 */
export function sanitizeTopToolbarConfig(
  raw: unknown,
  legacyFlags?: LegacyToolbarButtonFlags,
): TopToolbarConfig {
  if (!raw || typeof raw !== 'object') {
    return applyLegacyToolbarFlagsToConfig(createDefaultTopToolbarConfig(), legacyFlags)
  }
  const obj = raw as Record<string, unknown>
  const rawItems = Array.isArray(obj.items) ? obj.items : null
  if (!rawItems) {
    return applyLegacyToolbarFlagsToConfig(createDefaultTopToolbarConfig(), legacyFlags)
  }

  const seen = new Set<ToolbarItemId>()
  const normalized: ToolbarItemConfig[] = []

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const id = resolveToolbarItemId(rec.id)
    if (!id || seen.has(id)) continue
    const def = DEFINITION_MAP.get(id)
    if (!def) continue
    seen.add(id)
    normalized.push({
      id,
      zone: sanitizeZone(rec.zone, def),
      visibility: sanitizeVisibility(rec.visibility, def),
    })
  }

  // Append any newly introduced items in their canonical default positions.
  for (const def of TOOLBAR_ITEM_DEFINITIONS) {
    if (!seen.has(def.id)) {
      normalized.push({
        id: def.id,
        zone: def.defaultZone,
        visibility: def.defaultVisibility,
      })
    }
  }

  return {
    version: 1,
    items: normalized,
  }
}

export function cloneTopToolbarConfig(config: TopToolbarConfig): TopToolbarConfig {
  return {
    version: 1,
    items: config.items.map((item) => ({
      id: item.id,
      zone: item.zone,
      visibility: item.visibility,
    })),
  }
}

export function applyLegacyToolbarFlagsToConfig(
  config: TopToolbarConfig,
  flags?: LegacyToolbarButtonFlags,
): TopToolbarConfig {
  const next = cloneTopToolbarConfig(config)
  if (!flags) return next
  const applyFlag = (id: ToolbarItemId, enabled: boolean | undefined) => {
    if (typeof enabled !== 'boolean') return
    const item = next.items.find((entry) => entry.id === id)
    if (item) {
      item.visibility = enabled ? 'always' : 'hidden'
    }
  }
  applyFlag('primaryExtensionPanel', flags.tarouToolbarButtonEnabled)
  applyFlag('userscripts', flags.userscriptsToolbarButtonEnabled)
  applyFlag('customExtensions', flags.customExtensionsToolbarButtonEnabled)
  return next
}

export function extractLegacyToolbarFlags(config: TopToolbarConfig): {
  tarouToolbarButtonEnabled: boolean
  userscriptsToolbarButtonEnabled: boolean
  customExtensionsToolbarButtonEnabled: boolean
} {
  const isVisible = (id: ToolbarItemId): boolean => {
    const item = config.items.find((entry) => entry.id === id)
    return Boolean(item && item.visibility !== 'hidden')
  }
  return {
    tarouToolbarButtonEnabled: isVisible('primaryExtensionPanel'),
    userscriptsToolbarButtonEnabled: isVisible('userscripts'),
    customExtensionsToolbarButtonEnabled: isVisible('customExtensions'),
  }
}

export function getToolbarItemConfig(
  config: TopToolbarConfig | undefined,
  id: ToolbarItemId,
): ToolbarItemConfig {
  const found = config?.items.find((entry) => entry.id === id)
  if (found) return found
  const def = DEFINITION_MAP.get(id)!
  return {
    id: def.id,
    zone: def.defaultZone,
    visibility: def.defaultVisibility,
  }
}

export function getToolbarItemVisibility(
  config: TopToolbarConfig | undefined,
  id: ToolbarItemId,
): ToolbarVisibilityMode {
  return getToolbarItemConfig(config, id).visibility
}

export function setToolbarItemConfig(
  config: TopToolbarConfig,
  id: ToolbarItemId,
  patch: Partial<Pick<ToolbarItemConfig, 'zone' | 'visibility'>>,
): TopToolbarConfig {
  const def = DEFINITION_MAP.get(id)
  if (!def) return cloneTopToolbarConfig(config)
  const next = cloneTopToolbarConfig(config)
  const target = next.items.find((item) => item.id === id)
  if (!target) return next
  if (patch.zone !== undefined) {
    target.zone = sanitizeZone(patch.zone, def)
  }
  if (patch.visibility !== undefined) {
    target.visibility = sanitizeVisibility(patch.visibility, def)
  }
  return next
}

/**
 * Reorders an item within its zone to `targetIndex` (0-based among visible items of that zone,
 * or among all items of that zone). Keeps other zones' relative ordering untouched.
 */
export function reorderToolbarItemInZone(
  config: TopToolbarConfig,
  id: ToolbarItemId,
  zone: ToolbarZone,
  targetVisibleIndex: number,
  options?: { onlyVisible?: boolean },
): TopToolbarConfig {
  const next = cloneTopToolbarConfig(config)
  const onlyVisible = options?.onlyVisible ?? true
  const zoneIndices: number[] = []
  for (let i = 0; i < next.items.length; i += 1) {
    const item = next.items[i]!
    if (item.zone !== zone) continue
    if (onlyVisible && item.visibility === 'hidden') continue
    zoneIndices.push(i)
  }

  const fromSubIndex = zoneIndices.findIndex((idx) => next.items[idx]!.id === id)
  if (fromSubIndex < 0 || zoneIndices.length <= 1) return next

  const clampedTarget = Math.max(0, Math.min(zoneIndices.length - 1, Math.round(targetVisibleIndex)))
  if (clampedTarget === fromSubIndex) return next

  const orderedZoneItems = zoneIndices.map((idx) => next.items[idx]!)
  const [moved] = orderedZoneItems.splice(fromSubIndex, 1)
  orderedZoneItems.splice(clampedTarget, 0, moved!)

  for (let i = 0; i < zoneIndices.length; i += 1) {
    next.items[zoneIndices[i]!] = orderedZoneItems[i]!
  }
  return next
}

export function areTopToolbarConfigsEqual(
  a: TopToolbarConfig | undefined,
  b: TopToolbarConfig | undefined,
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  if (a.items.length !== b.items.length) return false
  for (let i = 0; i < a.items.length; i += 1) {
    const left = a.items[i]!
    const right = b.items[i]!
    if (left.id !== right.id || left.zone !== right.zone || left.visibility !== right.visibility) {
      return false
    }
  }
  return true
}

export interface CompanionToolbarPrefs {
  muteVisibility: 'always' | 'when-active' | 'hidden'
  alwaysOnTopVisibility: 'always' | 'when-active' | 'hidden'
}

export function extractCompanionToolbarPrefs(
  config: TopToolbarConfig | undefined,
): CompanionToolbarPrefs {
  const mute = getToolbarItemVisibility(config, 'mute')
  const pin = getToolbarItemVisibility(config, 'alwaysOnTop')
  return {
    muteVisibility: mute === 'always' || mute === 'hidden' ? mute : 'when-active',
    alwaysOnTopVisibility: pin === 'always' || pin === 'hidden' ? pin : 'when-active',
  }
}

export function areCompanionToolbarPrefsEqual(
  a: CompanionToolbarPrefs,
  b: CompanionToolbarPrefs,
): boolean {
  return (
    a.muteVisibility === b.muteVisibility &&
    a.alwaysOnTopVisibility === b.alwaysOnTopVisibility
  )
}
