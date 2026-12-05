import fs from 'node:fs'
import path from 'node:path'
import type { ExtensionLoadFailure, ExtensionLoadFailureCode } from '@shared/extensionLoadFailure'
import { normalizeExtensionRelPath } from './extensionStaging'

/**
 * Structured attribution for MV3 extension load failures.
 *
 * Design constraints (deliberate, do not relax):
 * - Only ever invoked on the failure path, after `loadExtension` has already
 *   rejected. A successful load must pay exactly zero extra filesystem cost.
 * - Strictly read-only against the user's extension directory. This module
 *   never creates, renames or deletes anything (P0: 严禁修改用户源目录).
 * - Never throws: a broken manifest or unreadable directory degrades to
 *   `UNKNOWN` rather than masking the original Chromium error.
 * - Extension-agnostic: nothing here knows about Tarou. `ExtensionRegistry`
 *   attaches the result to any load failure, so every host gets it for free.
 */
export type { ExtensionLoadFailure, ExtensionLoadFailureCode }

const MAX_MISSING_RESOURCES = 4

const FAILURE_ATTRIBUTE = '__extensionLoadFailure'

const FAILURE_PATTERNS: ReadonlyArray<{ code: ExtensionLoadFailureCode; pattern: RegExp }> = [
  { code: 'MISSING_ICON', pattern: /Could not load icon '([^']+)'/i },
  {
    code: 'MISSING_CONTENT_SCRIPT',
    pattern: /Could not load javascript '([^']+)' for content script/i,
  },
  {
    code: 'MISSING_BACKGROUND_SCRIPT',
    pattern: /Could not load (?:background script|background page) '([^']+)'/i,
  },
  {
    code: 'MISSING_MANIFEST',
    pattern: /(?:Manifest file is missing or unreadable|Could not load manifest)/i,
  },
]

function toManifestRecord(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return raw as Record<string, unknown>
}

/**
 * Collects extension-relative paths that the manifest declares as literal
 * resources. Glob patterns (`*`), URLs and `__MSG_` placeholders are skipped:
 * they cannot be probed with a plain existence check and guessing would only
 * produce false "missing" reports.
 */
export function collectDeclaredResourcePaths(rawManifest: unknown): string[] {
  const manifest = toManifestRecord(rawManifest)
  if (!manifest) return []

  const out: string[] = []
  const push = (value: unknown): void => {
    if (typeof value !== 'string') return
    const trimmed = value.trim()
    if (!trimmed || trimmed.includes('*') || trimmed.includes('://') || trimmed.includes('__MSG_')) {
      return
    }
    const rel = normalizeExtensionRelPath(trimmed)
    if (rel) out.push(rel)
  }
  const pushIconSet = (value: unknown): void => {
    if (typeof value === 'string') {
      push(value)
      return
    }
    const record = toManifestRecord(value)
    if (!record) return
    for (const entry of Object.values(record)) push(entry)
  }

  pushIconSet(manifest.icons)
  for (const actionKey of ['action', 'browser_action', 'page_action'] as const) {
    const action = toManifestRecord(manifest[actionKey])
    if (action) pushIconSet(action.default_icon)
  }

  const background = toManifestRecord(manifest.background)
  if (background) {
    push(background.service_worker)
    push(background.page)
    if (Array.isArray(background.scripts)) background.scripts.forEach(push)
  }

  if (Array.isArray(manifest.content_scripts)) {
    for (const entry of manifest.content_scripts) {
      const contentScript = toManifestRecord(entry)
      if (!contentScript) continue
      if (Array.isArray(contentScript.js)) contentScript.js.forEach(push)
      if (Array.isArray(contentScript.css)) contentScript.css.forEach(push)
    }
  }

  push(manifest.options_page)
  push(toManifestRecord(manifest.options_ui)?.page)
  push(toManifestRecord(manifest.side_panel)?.default_path)
  push(manifest.devtools_page)

  if (Array.isArray(manifest.web_accessible_resources)) {
    for (const entry of manifest.web_accessible_resources) {
      if (typeof entry === 'string') {
        push(entry)
        continue
      }
      const resources = toManifestRecord(entry)?.resources
      if (Array.isArray(resources)) resources.forEach(push)
    }
  }

  return out
}

/**
 * Lists manifest-declared resources that are absent on disk. Used to explain a
 * load failure that Chromium only reports one file at a time, so the user does
 * not have to fix, reload and fail repeatedly.
 */
export function collectMissingDeclaredResources(
  sourceDir: string,
  exclude?: string | null,
  limit: number = MAX_MISSING_RESOURCES,
): string[] {
  try {
    const rawManifest: unknown = JSON.parse(
      fs.readFileSync(path.join(sourceDir, 'manifest.json'), 'utf8'),
    )
    const seen = new Set<string>()
    const missing: string[] = []
    for (const rel of collectDeclaredResourcePaths(rawManifest)) {
      if (rel === exclude || seen.has(rel)) continue
      seen.add(rel)
      if (fs.existsSync(path.join(sourceDir, rel))) continue
      missing.push(rel)
      if (missing.length >= limit) break
    }
    return missing
  } catch {
    return []
  }
}

export function diagnoseExtensionLoadFailure(
  message: string,
  sourceDir: string | null,
): ExtensionLoadFailure {
  const text = typeof message === 'string' ? message : ''
  let code: ExtensionLoadFailureCode = 'UNKNOWN'
  let file: string | null = null

  for (const entry of FAILURE_PATTERNS) {
    const match = entry.pattern.exec(text)
    if (!match) continue
    code = entry.code
    file = match[1] ? (normalizeExtensionRelPath(match[1]) ?? match[1].trim()) : null
    break
  }

  let fileExists = false
  if (file && sourceDir) {
    try {
      fileExists = fs.existsSync(path.join(sourceDir, file))
    } catch {
      fileExists = false
    }
  }

  return {
    code,
    file,
    fileExists,
    missingResources: sourceDir ? collectMissingDeclaredResources(sourceDir, file) : [],
  }
}

/**
 * Attaches the diagnosis to a load error without altering it, so the generic
 * loader can annotate failures once and every host can read the result instead
 * of re-parsing Chromium messages.
 */
export function attachLoadFailure(err: unknown, sourceDir: string | null): unknown {
  try {
    if (!err || typeof err !== 'object') return err
    const message = err instanceof Error ? err.message : String(err)
    ;(err as Record<string, unknown>)[FAILURE_ATTRIBUTE] = diagnoseExtensionLoadFailure(
      message,
      sourceDir,
    )
  } catch {
    // Never mask the original load error.
  }
  return err
}

export function readLoadFailure(err: unknown): ExtensionLoadFailure | null {
  try {
    if (!err || typeof err !== 'object') return null
    const value = (err as Record<string, unknown>)[FAILURE_ATTRIBUTE]
    return value && typeof value === 'object' ? (value as ExtensionLoadFailure) : null
  } catch {
    return null
  }
}
