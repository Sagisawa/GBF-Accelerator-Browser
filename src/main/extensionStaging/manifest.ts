import fs from 'node:fs'
import path from 'node:path'
import {
  detectExtensionCapabilityGaps,
  type ExtensionCapabilityGap,
} from '@shared/extensionCapability'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'

const BRIDGED_UNSUPPORTED_NATIVE_PERMISSIONS = new Set([
  'notifications',
  'debugger',
  'contextMenus',
  'sidePanel',
])

const TRUE_UNSUPPORTED_PERMISSIONS = new Set([
  'cookies',
  'downloads',
  'bookmarks',
  'history',
  'commands',
  'tabGroups',
  'sessions',
  'identity',
])

export const STRIPPED_NATIVE_PERMISSIONS = new Set([
  ...BRIDGED_UNSUPPORTED_NATIVE_PERMISSIONS,
  ...TRUE_UNSUPPORTED_PERMISSIONS,
])

export interface Mv3ManifestMetadata {
  manifestVersion: 2 | 3
  name: string
  version: string
  description: string
  permissions: string[]
  hostPermissions: string[]
  unsupportedPermissions: string[]
  /**
   * Declared permissions the host cannot honour at runtime (see
   * `@shared/extensionCapability`). Distinct from `unsupportedPermissions`, which are
   * stripped from the staged manifest; these stay declared and fail only when used.
   */
  capabilityGaps: ExtensionCapabilityGap[]
  serviceWorker: string | null
  serviceWorkerType: 'module' | 'classic'
  backgroundScripts: string[]
  backgroundPage: string | null
  hasContentScripts: boolean
  sidePanelPath: string | null
  actionPopupPath: string | null
  optionsPath: string | null
  devtoolsPage: string | null
}

export type ExtensionValidationErrorCode =
  | 'DIR_NOT_FOUND'
  | 'MISSING_MANIFEST'
  | 'MISSING_BACKGROUND_JS'
  | 'MV3_ONLY'
  | 'UNSUPPORTED_MANIFEST_VERSION'
  | 'MISSING_SERVICE_WORKER'
  | 'MISSING_BACKGROUND_SCRIPT'
  | 'INVALID_MANIFEST'

export interface ExtensionValidationResult {
  valid: boolean
  name: string | null
  version: string | null
  error: string | null
  errorCode?: ExtensionValidationErrorCode
  manifest?: Mv3ManifestMetadata
}

export interface StageExtensionResult {
  name: string
  version: string
  stagedDir: string
  reused?: boolean
  usedLinks?: boolean
  manifest: Mv3ManifestMetadata
}

export interface RawMv3Manifest {
  manifest_version?: number
  name?: string
  version?: string
  description?: string
  default_locale?: string
  permissions?: string[]
  optional_permissions?: string[]
  host_permissions?: string[]
  content_scripts?: unknown[]
  content_security_policy?:
    | string
    | {
        extension_pages?: string
        [key: string]: unknown
      }
  background?: {
    service_worker?: string
    type?: string
    scripts?: string[]
    page?: string
  }
  side_panel?: {
    default_path?: string
  }
  action?: {
    default_popup?: string
    [key: string]: unknown
  }
  browser_action?: {
    default_popup?: string
    [key: string]: unknown
  }
  page_action?: {
    default_popup?: string
    [key: string]: unknown
  }
  options_ui?: {
    page?: string
  }
  options_page?: string
  devtools_page?: string
  [key: string]: unknown
}

function loadLocaleMessagesMap(
  sourceDir: string,
  defaultLocale?: string,
): Record<string, string> {
  const localesDir = path.join(sourceDir, '_locales')
  if (!fs.existsSync(localesDir)) return {}
  const localesRoot = path.resolve(localesDir)

  const candidates: string[] = []
  const trimmedDefault = typeof defaultLocale === 'string' ? defaultLocale.trim() : ''
  // `default_locale` comes from the extension manifest; a path separator or `..` here would
  // let the host read arbitrary `messages.json` files outside the extension.
  if (trimmedDefault && /^[A-Za-z0-9_-]{1,32}$/.test(trimmedDefault)) {
    candidates.push(trimmedDefault)
  }
  candidates.push('en', 'en_US', 'zh_CN', 'ja')
  try {
    for (const ent of fs.readdirSync(localesDir, { withFileTypes: true })) {
      if (ent.isDirectory() && !candidates.includes(ent.name)) {
        candidates.push(ent.name)
      }
    }
  } catch {
    return {}
  }

  for (const locale of candidates) {
    const messagesPath = path.resolve(localesRoot, locale, 'messages.json')
    const relCheck = path.relative(localesRoot, messagesPath)
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) continue
    if (!fs.existsSync(messagesPath)) continue
    try {
      const raw = JSON.parse(fs.readFileSync(messagesPath, 'utf8')) as Record<
        string,
        { message?: unknown }
      >
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(raw)) {
        if (v && typeof v.message === 'string') {
          out[k.toLowerCase()] = v.message
        }
      }
      return out
    } catch {
      // Try next locale fallback
    }
  }
  return {}
}

function resolveLocalePlaceholders(
  rawText: unknown,
  messages: Record<string, string>,
): string {
  if (typeof rawText !== 'string') return ''
  if (!rawText.includes('__MSG_')) return rawText
  return rawText.replace(/__MSG_([A-Za-z0-9_@]+)__/g, (full, key: string) => {
    const val = messages[key.toLowerCase()]
    return typeof val === 'string' && val.length > 0 ? val : full
  })
}

export function normalizeExtensionRelPath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  const basePart = trimmed.split(/[?#]/, 1)[0] ?? ''
  if (!basePart || basePart.includes('://') || /^[a-zA-Z]:/.test(basePart)) {
    return null
  }
  const clean = basePart.replace(/\\/g, '/').replace(/^(?:\.\/|\/)+/, '')
  if (!clean) return null
  const parts = clean.split('/').filter((segment) => segment.length > 0 && segment !== '.')
  if (parts.length === 0 || parts.some((segment) => segment === '..')) {
    return null
  }
  return parts.join('/')
}

/** Normalizes a relative extension page path while preserving any `?query` or `#hash` suffix. */
export function normalizeExtensionViewPath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null
  const trimmed = rawPath.trim()
  const relPath = normalizeExtensionRelPath(trimmed)
  if (!relPath) return null
  const suffixIdx = trimmed.search(/[?#]/)
  return suffixIdx === -1 ? relPath : `${relPath}${trimmed.slice(suffixIdx)}`
}

function isUrlMatchPermission(perm: string): boolean {
  return perm === '<all_urls>' || perm.includes('://')
}

export function extractMv3ManifestMetadata(
  raw: RawMv3Manifest,
  options?: { sourceDir?: string },
): Mv3ManifestMetadata {
  const manifestVersion: 2 | 3 = raw.manifest_version === 2 ? 2 : 3
  const localeMessages =
    options?.sourceDir &&
    ((typeof raw.name === 'string' && raw.name.includes('__MSG_')) ||
      (typeof raw.description === 'string' && raw.description.includes('__MSG_')))
      ? loadLocaleMessagesMap(options.sourceDir, raw.default_locale)
      : {}
  const resolvedName = resolveLocalePlaceholders(raw.name, localeMessages).trim()
  const resolvedDesc = resolveLocalePlaceholders(raw.description, localeMessages).trim()

  const rawPermissions = Array.isArray(raw.permissions)
    ? raw.permissions.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : []
  const rawHostPermissions = Array.isArray(raw.host_permissions)
    ? raw.host_permissions.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
    : []

  const mv2UrlHosts =
    manifestVersion === 2 ? rawPermissions.filter((p) => isUrlMatchPermission(p)) : []
  const permissions =
    manifestVersion === 2
      ? rawPermissions.filter((p) => !isUrlMatchPermission(p))
      : rawPermissions
  const hostPermissions =
    manifestVersion === 2
      ? Array.from(new Set([...rawHostPermissions, ...mv2UrlHosts]))
      : rawHostPermissions

  const unsupportedPermissions = Array.from(
    new Set(permissions.filter((p) => TRUE_UNSUPPORTED_PERMISSIONS.has(p))),
  )
  const capabilityGaps = detectExtensionCapabilityGaps(permissions)

  const serviceWorker =
    manifestVersion === 3 ? normalizeExtensionRelPath(raw.background?.service_worker) : null
  const backgroundScripts = Array.isArray(raw.background?.scripts)
    ? raw.background.scripts
        .map((s) => normalizeExtensionRelPath(s))
        .filter((s): s is string => Boolean(s))
    : []
  const backgroundPage = normalizeExtensionRelPath(raw.background?.page)

  return {
    manifestVersion,
    name: resolvedName || 'Extension',
    version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '0.0.0',
    description: resolvedDesc,
    permissions,
    hostPermissions,
    unsupportedPermissions,
    capabilityGaps,
    serviceWorker,
    serviceWorkerType: raw.background?.type === 'module' ? 'module' : 'classic',
    backgroundScripts,
    backgroundPage,
    hasContentScripts: Array.isArray(raw.content_scripts) && raw.content_scripts.length > 0,
    sidePanelPath: normalizeExtensionRelPath(raw.side_panel?.default_path),
    actionPopupPath:
      normalizeExtensionRelPath(raw.action?.default_popup) ??
      normalizeExtensionRelPath(raw.browser_action?.default_popup) ??
      normalizeExtensionRelPath(raw.page_action?.default_popup),
    optionsPath:
      normalizeExtensionRelPath(raw.options_ui?.page) ?? normalizeExtensionRelPath(raw.options_page),
    devtoolsPage: normalizeExtensionRelPath(raw.devtools_page),
  }
}

export function validateMv3ExtensionDir(
  dir: string,
  options?: { requireBackgroundJs?: boolean; allowMv2?: boolean; language?: AppLanguage },
): ExtensionValidationResult {
  const language = options?.language ?? 'zh'
  const requireBackgroundJs = options?.requireBackgroundJs ?? false
  const allowMv2 = options?.allowMv2 ?? false

  if (!dir || !fs.existsSync(dir)) {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'extensionHost.errDirNotFound'),
      errorCode: 'DIR_NOT_FOUND',
    }
  }

  const manifestPath = path.join(dir, 'manifest.json')
  if (!fs.existsSync(manifestPath)) {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'extensionHost.errMissingManifest'),
      errorCode: 'MISSING_MANIFEST',
    }
  }
  if (requireBackgroundJs && !fs.existsSync(path.join(dir, 'background.js'))) {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'extensionHost.errMissingManifest'),
      errorCode: 'MISSING_BACKGROUND_JS',
    }
  }

  try {
    const rawManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as RawMv3Manifest
    const mv = rawManifest.manifest_version
    const versionOk = mv === 3 || (allowMv2 && mv === 2)
    if (!versionOk) {
      return {
        valid: false,
        name: typeof rawManifest.name === 'string' ? rawManifest.name : null,
        version: typeof rawManifest.version === 'string' ? rawManifest.version : null,
        error: translate(
          language,
          allowMv2 ? 'extensionHost.errUnsupportedManifestVersion' : 'extensionHost.errMv3Only',
        ),
        errorCode: allowMv2 ? 'UNSUPPORTED_MANIFEST_VERSION' : 'MV3_ONLY',
      }
    }
    const meta = extractMv3ManifestMetadata(rawManifest, { sourceDir: dir })
    if (meta.serviceWorker && !fs.existsSync(path.join(dir, meta.serviceWorker))) {
      return {
        valid: false,
        name: meta.name,
        version: meta.version,
        error: `Missing service worker: ${meta.serviceWorker}`,
        errorCode: 'MISSING_SERVICE_WORKER',
      }
    }
    for (const bgScript of meta.backgroundScripts) {
      if (!fs.existsSync(path.join(dir, bgScript))) {
        return {
          valid: false,
          name: meta.name,
          version: meta.version,
          error: translate(language, 'extensionHost.errMissingBackgroundScript', { file: bgScript }),
          errorCode: 'MISSING_BACKGROUND_SCRIPT',
        }
      }
    }
    if (meta.backgroundPage && !fs.existsSync(path.join(dir, meta.backgroundPage))) {
      return {
        valid: false,
        name: meta.name,
        version: meta.version,
        error: translate(language, 'extensionHost.errMissingBackgroundScript', {
          file: meta.backgroundPage,
        }),
        errorCode: 'MISSING_BACKGROUND_SCRIPT',
      }
    }
    return {
      valid: true,
      name: meta.name,
      version: meta.version,
      error: null,
      manifest: meta,
    }
  } catch (err) {
    return {
      valid: false,
      name: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
      errorCode: 'INVALID_MANIFEST',
    }
  }
}

export async function validateMv3ExtensionDirAsync(
  dir: string,
  options?: { requireBackgroundJs?: boolean; allowMv2?: boolean; language?: AppLanguage },
): Promise<ExtensionValidationResult> {
  const language = options?.language ?? 'zh'
  const requireBackgroundJs = options?.requireBackgroundJs ?? false
  const allowMv2 = options?.allowMv2 ?? false

  if (!dir) {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'extensionHost.errDirNotFound'),
      errorCode: 'DIR_NOT_FOUND',
    }
  }
  try {
    await fs.promises.access(dir)
  } catch {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'extensionHost.errDirNotFound'),
      errorCode: 'DIR_NOT_FOUND',
    }
  }

  const manifestPath = path.join(dir, 'manifest.json')
  let manifestRaw: string
  try {
    manifestRaw = await fs.promises.readFile(manifestPath, 'utf8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        valid: false,
        name: null,
        version: null,
        error: translate(language, 'extensionHost.errMissingManifest'),
        errorCode: 'MISSING_MANIFEST',
      }
    }
    return {
      valid: false,
      name: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
      errorCode: 'INVALID_MANIFEST',
    }
  }

  if (requireBackgroundJs) {
    try {
      await fs.promises.access(path.join(dir, 'background.js'))
    } catch {
      return {
        valid: false,
        name: null,
        version: null,
        error: translate(language, 'extensionHost.errMissingManifest'),
        errorCode: 'MISSING_BACKGROUND_JS',
      }
    }
  }

  try {
    const rawManifest = JSON.parse(manifestRaw) as RawMv3Manifest
    const mv = rawManifest.manifest_version
    const versionOk = mv === 3 || (allowMv2 && mv === 2)
    if (!versionOk) {
      return {
        valid: false,
        name: typeof rawManifest.name === 'string' ? rawManifest.name : null,
        version: typeof rawManifest.version === 'string' ? rawManifest.version : null,
        error: translate(
          language,
          allowMv2 ? 'extensionHost.errUnsupportedManifestVersion' : 'extensionHost.errMv3Only',
        ),
        errorCode: allowMv2 ? 'UNSUPPORTED_MANIFEST_VERSION' : 'MV3_ONLY',
      }
    }
    const meta = extractMv3ManifestMetadata(rawManifest, { sourceDir: dir })
    if (meta.serviceWorker) {
      try {
        await fs.promises.access(path.join(dir, meta.serviceWorker))
      } catch {
        return {
          valid: false,
          name: meta.name,
          version: meta.version,
          error: `Missing service worker: ${meta.serviceWorker}`,
          errorCode: 'MISSING_SERVICE_WORKER',
        }
      }
    }
    for (const bgScript of meta.backgroundScripts) {
      try {
        await fs.promises.access(path.join(dir, bgScript))
      } catch {
        return {
          valid: false,
          name: meta.name,
          version: meta.version,
          error: translate(language, 'extensionHost.errMissingBackgroundScript', { file: bgScript }),
          errorCode: 'MISSING_BACKGROUND_SCRIPT',
        }
      }
    }
    if (meta.backgroundPage) {
      try {
        await fs.promises.access(path.join(dir, meta.backgroundPage))
      } catch {
        return {
          valid: false,
          name: meta.name,
          version: meta.version,
          error: translate(language, 'extensionHost.errMissingBackgroundScript', {
            file: meta.backgroundPage,
          }),
          errorCode: 'MISSING_BACKGROUND_SCRIPT',
        }
      }
    }
    return {
      valid: true,
      name: meta.name,
      version: meta.version,
      error: null,
      manifest: meta,
    }
  } catch (err) {
    return {
      valid: false,
      name: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
      errorCode: 'INVALID_MANIFEST',
    }
  }
}

/**
 * `.stage-meta.json` written by an older build has no `capabilityGaps`. Recompute it
 * instead of restaging: the value is a pure function of the manifest we already cached.
 */
export function withCapabilityGaps(meta: Mv3ManifestMetadata): Mv3ManifestMetadata {
  if (Array.isArray(meta.capabilityGaps)) return meta
  return { ...meta, capabilityGaps: detectExtensionCapabilityGaps(meta.permissions) }
}

export function patchCspForLocalBridge(policy: string): string {
  const BRIDGE_HTTP = 'http://127.0.0.1:*'
  const BRIDGE_WS = 'ws://127.0.0.1:*'
  const directives = policy
    .split(';')
    .map((d) => d.trim())
    .filter((d) => d.length > 0)

  let hasConnectSrc = false
  let defaultSrcTokens: string[] | null = null

  const updated: string[] = []
  for (const directive of directives) {
    const tokens = directive.split(/\s+/)
    const name = tokens[0]?.toLowerCase()
    if (name === 'default-src') {
      defaultSrcTokens = tokens.slice(1)
    }
    if (name === 'connect-src') {
      hasConnectSrc = true
      const existing = new Set(tokens.slice(1))
      const extra: string[] = []
      if (!existing.has(BRIDGE_HTTP) && !existing.has('http://127.0.0.1')) {
        extra.push(BRIDGE_HTTP)
      }
      if (!existing.has(BRIDGE_WS) && !existing.has('ws://127.0.0.1')) {
        extra.push(BRIDGE_WS)
      }
      updated.push(extra.length > 0 ? `${directive} ${extra.join(' ')}` : directive)
    } else {
      updated.push(directive)
    }
  }

  if (!hasConnectSrc && defaultSrcTokens) {
    const inherited = defaultSrcTokens.filter((tok) => tok !== "'none'")
    const connectValues = [...inherited, BRIDGE_HTTP, BRIDGE_WS]
    updated.push(`connect-src ${connectValues.join(' ')}`)
  }

  return updated.join('; ')
}
