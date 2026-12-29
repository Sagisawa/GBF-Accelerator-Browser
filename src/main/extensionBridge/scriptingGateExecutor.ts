import fs from 'node:fs'
import path from 'node:path'
import type { WebContents } from 'electron'
import { isPathInsideRoot } from '../appIcon'
import { normalizeExtensionRelPath } from '../extensionStaging'
import { matchesChromeUrlPattern, patternCoversPattern } from './urlAndIconUtils'
import {
  MAX_INSERTED_CSS_PER_EXTENSION,
  MAX_SCRIPTING_SOURCE_BYTES,
  type BridgeExtensionState,
  type PopupWindowEntry,
  type ScriptingCssPayload,
  type ScriptingInjectionPayload,
  type ScriptingTargetPayload,
} from './types'

export interface ScriptingGateHostAdapter {
  getExtensions: () => Iterable<BridgeExtensionState>
  getGameTabInfo: () => { id: number; windowId: number; url: string; title: string }
  getGameWebContents: () => WebContents | null
  getPopupWindows: () => Iterable<PopupWindowEntry>
  canAccessPopupEntry: (entry: PopupWindowEntry, state: BridgeExtensionState) => boolean
}

/**
 * Host-enforced P0 ④ gatekeeper for `chrome.scripting` (`executeScript` / `insertCSS` / `removeCSS`).
 *
 * Extensions never receive a raw injection handle to the game view: every scripting request
 * passes through manifest `host_permissions` / `<all_urls>` / `activeTab` checks, top-frame
 * enforcement (`allFrames` and non-0 `frameIds` rejected), real-path traversal containment for
 * staged extension files, isolated world ID allocation (`1..998`), and bounded CSS key tracking.
 */
export class ScriptingGateExecutor {
  constructor(private readonly host: ScriptingGateHostAdapter) {}

  /**
   * Records that the user invoked `state` while the game tab `tabId` was active.
   * Mirrors Chrome's `activeTab` grant: it is per tab, and is dropped on cross-document navigation.
   */
  grantActiveTabAccess(state: BridgeExtensionState, tabId: number): void {
    if (!state.permissions.includes('activeTab')) return
    if (!Number.isInteger(tabId) || tabId <= 0) return
    state.scriptingActiveTabGrants.add(tabId)
  }

  revokeAllActiveTabGrants(): void {
    for (const state of this.host.getExtensions()) {
      state.scriptingActiveTabGrants.clear()
    }
  }

  /**
   * Generic `chrome.scripting` access gate: `<all_urls>`, a matching `host_permissions` pattern, or
   * `activeTab` plus a user invocation on that tab. Nothing else may touch a page.
   */
  hasScriptingAccess(
    state: BridgeExtensionState,
    tabId: number,
    targetUrl: string,
  ): boolean {
    if (state.permissions.includes('<all_urls>') || state.hostPermissions.includes('<all_urls>')) {
      return true
    }
    if (targetUrl && state.hostPermissions.some((pattern) => matchesChromeUrlPattern(targetUrl, pattern))) {
      return true
    }
    return state.permissions.includes('activeTab') && state.scriptingActiveTabGrants.has(tabId)
  }

  /**
   * Persistent content-script registrations must stay inside the manifest's declared hosts.
   * `activeTab` is deliberately excluded: it is a one-shot grant, not a standing permission.
   */
  isMatchPatternDeclared(state: BridgeExtensionState, requested: string): boolean {
    if (state.permissions.includes('<all_urls>') || state.hostPermissions.includes('<all_urls>')) {
      return true
    }
    return state.hostPermissions.some((declared) => patternCoversPattern(declared, requested))
  }

  resolveExtensionTab(
    state: BridgeExtensionState,
    tabId: number | undefined,
  ): { wc: WebContents; tabId: number; isExtensionPage: boolean } {
    const gameTab = this.host.getGameTabInfo()
    const requested = typeof tabId === 'number' && Number.isFinite(tabId) ? tabId : gameTab.id
    if (requested === gameTab.id) {
      const wc = this.host.getGameWebContents()
      if (!wc || wc.isDestroyed()) throw new Error(`No tab with id: ${requested}`)
      return { wc, tabId: requested, isExtensionPage: false }
    }
    for (const entry of this.host.getPopupWindows()) {
      if (entry.win.isDestroyed()) continue
      if (entry.win.webContents.id !== requested) continue
      if (!this.host.canAccessPopupEntry(entry, state)) break
      // Classify by the document actually loaded now: a popup created for this extension's
      // page may have navigated elsewhere, and then it is an ordinary page (or a foreign
      // extension's page) that must pass the regular host-permission gate.
      const liveUrl = entry.win.webContents.getURL()
      const isExtensionPage = Boolean(
        state.extOrigin && liveUrl && liveUrl.startsWith(`${state.extOrigin}/`),
      )
      return { wc: entry.win.webContents, tabId: requested, isExtensionPage }
    }
    throw new Error(`No tab with id: ${requested}`)
  }

  /**
   * Generic `chrome.scripting.executeScript` executor. Extensions never get raw access to the game
   * page: every call is resolved, permission-checked, and run through the host.
   */
  async executeScript(
    state: BridgeExtensionState,
    injection: ScriptingInjectionPayload,
  ): Promise<Array<Record<string, unknown>>> {
    const { wc } = this.resolveGatedScriptingTarget(state, injection.target)
    const code = this.buildScriptingSource(state, injection)
    const useMainWorld = injection.world === 'MAIN'
    let value: unknown
    try {
      value = useMainWorld
        ? await wc.executeJavaScript(code, false)
        : await wc.executeJavaScriptInIsolatedWorld(this.getExtensionWorldId(state), [{ code }])
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : String(err))
    }
    if (value === undefined) return [{ frameId: 0 }]
    try {
      JSON.stringify(value)
    } catch {
      throw new Error('The result of the script execution is not JSON-serializable')
    }
    return [{ frameId: 0, result: value }]
  }

  /** Generic `chrome.scripting.insertCSS`, gated exactly like `executeScript`. */
  async insertCss(
    state: BridgeExtensionState,
    payload: ScriptingCssPayload,
  ): Promise<void> {
    const { wc, tabId } = this.resolveGatedScriptingTarget(state, payload.target)
    const css = this.readScriptingCssSource(state, payload)
    let total = 0
    for (const entries of state.insertedCssKeys.values()) total += entries.length
    if (total >= MAX_INSERTED_CSS_PER_EXTENSION) {
      throw new Error('Too many injected stylesheets for this extension')
    }
    const key = await wc.insertCSS(css, {
      cssOrigin: payload.origin === 'user' ? 'user' : 'author',
    })
    const existing = state.insertedCssKeys.get(css) ?? []
    state.insertedCssKeys.set(css, [...existing, { tabId, key }])
  }

  /** Generic `chrome.scripting.removeCSS`, matched by CSS text like Chrome does. */
  async removeCss(
    state: BridgeExtensionState,
    payload: ScriptingCssPayload,
  ): Promise<void> {
    const { wc, tabId } = this.resolveGatedScriptingTarget(state, payload.target)
    const css = this.readScriptingCssSource(state, payload)
    const entries = state.insertedCssKeys.get(css)
    if (!entries || entries.length === 0) return
    const remaining = entries.filter((entry) => entry.tabId !== tabId)
    if (remaining.length > 0) {
      state.insertedCssKeys.set(css, remaining)
    } else {
      state.insertedCssKeys.delete(css)
    }
    for (const entry of entries) {
      if (entry.tabId !== tabId) continue
      try {
        await wc.removeInsertedCSS(entry.key)
      } catch {
        // The target window may have gone away; nothing left to clean up.
      }
    }
  }

  /**
   * Best-effort removal of every stylesheet this extension injected into the game tab.
   * Chrome drops injected CSS when an extension unloads; leaving styles on the game page after the
   * user disables an extension would be exactly the kind of residue we must not leave behind.
   */
  releaseInsertedCssForGameTab(state: BridgeExtensionState): void {
    if (state.insertedCssKeys.size === 0) return
    const gameTabId = this.host.getGameTabInfo().id
    const wc = this.host.getGameWebContents()
    for (const [css, entries] of Array.from(state.insertedCssKeys.entries())) {
      const remaining = entries.filter((entry) => entry.tabId !== gameTabId)
      for (const entry of entries) {
        if (entry.tabId !== gameTabId) continue
        if (!wc || wc.isDestroyed()) continue
        void wc.removeInsertedCSS(entry.key).catch(() => {})
      }
      if (remaining.length > 0) {
        state.insertedCssKeys.set(css, remaining)
      } else {
        state.insertedCssKeys.delete(css)
      }
    }
  }

  private getExtensionWorldId(state: BridgeExtensionState): number {
    if (state.scriptingWorldId !== null) return state.scriptingWorldId
    const taken = new Set<number>()
    for (const other of this.host.getExtensions()) {
      if (other.scriptingWorldId !== null) taken.add(other.scriptingWorldId)
    }
    // 1..998 only: 0 is the page's main world and 999 belongs to Electron's contextIsolation.
    for (let id = 1; id < 999; id += 1) {
      if (!taken.has(id)) {
        state.scriptingWorldId = id
        return id
      }
    }
    throw new Error('No isolated world ID available for extension scripting')
  }

  /** Builds the page-side source for one `chrome.scripting.executeScript` call. */
  private buildScriptingSource(
    state: BridgeExtensionState,
    injection: ScriptingInjectionPayload,
  ): string {
    const files = Array.isArray(injection.files)
      ? injection.files.filter((f): f is string => typeof f === 'string' && f.length > 0)
      : []
    const funcSource =
      typeof injection.funcSource === 'string' && injection.funcSource.trim() ? injection.funcSource : null
    if (funcSource && files.length > 0) {
      throw new Error('Cannot specify both "files" and "func"')
    }
    if (!funcSource && files.length === 0) {
      throw new Error('Either "files" or "func" must be specified')
    }

    const chunks: string[] = []
    let totalBytes = 0
    for (const rawFile of files) {
      const code = this.readExtensionAssetFile(state, rawFile)
      totalBytes += Buffer.byteLength(code, 'utf8')
      if (totalBytes > MAX_SCRIPTING_SOURCE_BYTES) {
        throw new Error('Script source exceeds the size limit')
      }
      chunks.push(code)
    }
    if (funcSource) {
      const argsJson = JSON.stringify(Array.isArray(injection.args) ? injection.args : [])
      chunks.push(
        [
          '(async () => {',
          `  const __hostExtArgs = ${argsJson};`,
          `  const __hostExtFn = (${funcSource});`,
          '  return await __hostExtFn.apply(undefined, __hostExtArgs);',
          '})()',
        ].join('\n'),
      )
    }
    return chunks.join('\n;\n')
  }

  /** Reads one extension-relative text asset (script or stylesheet) from the staged directory. */
  private readExtensionAssetFile(state: BridgeExtensionState, rawFile: string): string {
    const rel = normalizeExtensionRelPath(rawFile)
    const baseDir = state.extDir
    if (!rel || !baseDir) throw new Error(`Invalid script file: ${String(rawFile)}`)
    const abs = path.resolve(baseDir, rel)
    const relCheck = path.relative(baseDir, abs)
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error(`Invalid script file: ${String(rawFile)}`)
    }
    try {
      // A symlink inside the staged extension could point anywhere on disk; resolve the real
      // path and require it to stay inside the staged directory (or the read-only source dir
      // the staging junctions point at) before reading it.
      const realBaseDir = fs.realpathSync(baseDir)
      const realAbs = fs.realpathSync(abs)
      const allowedRoots = [realBaseDir]
      if (state.extSourceDir) {
        try {
          allowedRoots.push(fs.realpathSync(path.resolve(state.extSourceDir)))
        } catch {
          // A missing source dir cannot authorise anything.
        }
      }
      const contained = allowedRoots.some((root) => isPathInsideRoot(root, realAbs))
      if (!contained) {
        throw new Error(`Invalid script file: ${String(rawFile)}`)
      }
      const stat = fs.statSync(realAbs)
      if (!stat.isFile() || stat.size > MAX_SCRIPTING_SOURCE_BYTES) {
        throw new Error(`Invalid script file: ${String(rawFile)}`)
      }
      return fs.readFileSync(realAbs, 'utf8')
    } catch {
      throw new Error(`Failed to read extension file: ${rel}`)
    }
  }

  /**
   * Resolves a `chrome.scripting` target and enforces the shared access gate.
   * Used by both script and stylesheet injection so there is exactly one way in.
   */
  private resolveGatedScriptingTarget(
    state: BridgeExtensionState,
    target: ScriptingTargetPayload | undefined,
  ): { wc: WebContents; tabId: number } {
    if (!state.permissions.includes('scripting')) {
      throw new Error('The "scripting" permission is required to inject scripts')
    }
    const descriptor = target ?? {}
    const frameIds = Array.isArray(descriptor.frameIds) ? descriptor.frameIds : []
    if (descriptor.allFrames === true || frameIds.some((id) => id !== 0)) {
      throw new Error('allFrames/frameIds injection is not supported by this host')
    }
    const resolved = this.resolveExtensionTab(state, descriptor.tabId)
    if (!resolved.isExtensionPage) {
      const url = resolved.wc.getURL()
      let parsed: URL | null = null
      try {
        parsed = new URL(url)
      } catch {
        parsed = null
      }
      // Scripting into an arbitrary `chrome-extension://` page (including another extension's)
      // or any other non-web scheme is never allowed, even with broad host patterns.
      if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
        throw new Error(
          `Cannot access contents of url "${url}". Only http(s) pages can be scripted from this host.`,
        )
      }
      if (!this.hasScriptingAccess(state, resolved.tabId, url)) {
        throw new Error(
          `Cannot access contents of url "${url}". Extension manifest must request permission to access this host.`,
        )
      }
    }
    return { wc: resolved.wc, tabId: resolved.tabId }
  }

  private readScriptingCssSource(
    state: BridgeExtensionState,
    payload: ScriptingCssPayload,
  ): string {
    const files = Array.isArray(payload.files)
      ? payload.files.filter((f): f is string => typeof f === 'string' && f.length > 0)
      : []
    const css = typeof payload.css === 'string' ? payload.css : ''
    if (css && files.length > 0) {
      throw new Error('Cannot specify both "files" and "css"')
    }
    if (!css && files.length === 0) {
      throw new Error('Either "files" or "css" must be specified')
    }
    const parts = files.map((file) => this.readExtensionAssetFile(state, file))
    if (css) parts.push(css)
    const joined = parts.join('\n')
    if (Buffer.byteLength(joined, 'utf8') > MAX_SCRIPTING_SOURCE_BYTES) {
      throw new Error('CSS source exceeds the size limit')
    }
    return joined
  }
}
