import fs from 'node:fs'
import path from 'node:path'
import {
  detectExtensionCapabilityGaps,
  type ExtensionCapabilityGap,
} from '@shared/extensionCapability'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'

export const EXTENSION_SHIM_VERSION = 10
export const DEFAULT_WAKEUP_PORT_NAME = '__ext_host_wakeup__'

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

const STRIPPED_NATIVE_PERMISSIONS = new Set([
  ...BRIDGED_UNSUPPORTED_NATIVE_PERMISSIONS,
  ...TRUE_UNSUPPORTED_PERMISSIONS,
])

const FAST_RESOURCE_DIRS = new Set([
  'assets',
  'icons',
  'images',
  'img',
  'media',
  'audio',
  'sound',
  'sounds',
  'fonts',
  'font',
  '_locales',
])

const SKIPPED_TREE_DIRS = new Set(['.git', 'node_modules'])

const GENERATED_STAGING_ROOT_FILES = new Set([
  'manifest.json',
  'electron_shim.js',
  'bridge-config.json',
  'host-wakeup.html',
  'host-wakeup.js',
  '.stage-meta.json',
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

interface StageMeta {
  sourceSignature: string
  name: string
  version: string
  usedLinks?: boolean
  manifest?: Mv3ManifestMetadata
}

interface RawMv3Manifest {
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

  const candidates: string[] = []
  if (typeof defaultLocale === 'string' && defaultLocale.trim()) {
    candidates.push(defaultLocale.trim())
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
    const messagesPath = path.join(localesDir, locale, 'messages.json')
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
  const clean = rawPath
    .trim()
    .split(/[?#]/)[0]
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '')
  if (!clean) return null
  const parts = clean.split('/').filter((segment) => segment.length > 0 && segment !== '.')
  if (parts.length === 0 || parts.some((segment) => segment === '..')) {
    return null
  }
  return parts.join('/')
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

function unlinkSymlinksAndJunctionsRecursively(dir: string): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
    throw err
  }

  for (const ent of entries) {
    const fullPath = path.join(dir, ent.name)
    let stat: fs.Stats | null = null
    try {
      stat = fs.lstatSync(fullPath)
    } catch (err) {
      if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
        throw err
      }
    }
    if (!stat) continue

    if (stat.isSymbolicLink()) {
      try {
        fs.rmdirSync(fullPath)
      } catch {
        fs.unlinkSync(fullPath)
      }
      continue
    }

    if (stat.isDirectory()) {
      unlinkSymlinksAndJunctionsRecursively(fullPath)
    }
  }
}

/**
 * Unlinks every symlink / Windows directory junction BEFORE removing `stagedDir`
 * so `fs.rmSync(..., { recursive: true })` never traverses into user source directories.
 */
export function cleanStagedDirectorySafely(stagedDir: string): void {
  if (!fs.existsSync(stagedDir)) return
  unlinkSymlinksAndJunctionsRecursively(stagedDir)
  fs.rmSync(stagedDir, { recursive: true, force: true })
}

export function buildElectronShimScript(params: {
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
  wakeupPortName?: string
  interceptScriptingApi?: boolean
}): string {
  const initialTabJson = JSON.stringify(params.initialGameTabId)
  const tokenJson = JSON.stringify(params.bridgeToken)
  const wakeupPortJson = JSON.stringify(params.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME)
  const interceptScriptingJson = JSON.stringify(Boolean(params.interceptScriptingApi))

  return `(() => {
  const FALLBACK_PORT = ${params.bridgePort};
  const FALLBACK_TOKEN = ${tokenJson};
  const FALLBACK_GAME_TAB_ID = ${initialTabJson};
  const WAKEUP_PORT_NAME = ${wakeupPortJson};
  const INTERCEPT_SCRIPTING_API = ${interceptScriptingJson};
  const CLIENT_ROLE =
    typeof ServiceWorkerGlobalScope !== "undefined" && globalThis instanceof ServiceWorkerGlobalScope
      ? "sw"
      : "view";
  const getRuntimeExtensionId = () =>
    (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.id === "string" && chrome.runtime.id) || "";
  let cachedGameTabId = FALLBACK_GAME_TAB_ID;
  let tabIdSyncedFromEvent = false;
  let bridgeCfg = null;
  let bridgeCfgPromise = null;

  const parseBridgeConfig = (raw) => {
    const port = raw && typeof raw.port === "number" && raw.port > 0 ? raw.port : FALLBACK_PORT;
    const token = raw && typeof raw.token === "string" && raw.token ? raw.token : FALLBACK_TOKEN;
    const initialGameTabId =
      raw && typeof raw.initialGameTabId === "number" && raw.initialGameTabId > 0
        ? raw.initialGameTabId
        : FALLBACK_GAME_TAB_ID;
    return { port, token, initialGameTabId };
  };

  const loadBridgeConfig = async (force = false) => {
    if (!force && bridgeCfg) return bridgeCfg;
    if (!force && bridgeCfgPromise) return bridgeCfgPromise;
    const p = (async () => {
      try {
        if (typeof chrome !== "undefined" && chrome.runtime && typeof chrome.runtime.getURL === "function") {
          const cfgUrl = chrome.runtime.getURL("bridge-config.json") + "?t=" + Date.now();
          const resp = await fetch(cfgUrl, { cache: "no-store" });
          if (resp && resp.ok) {
            const parsed = parseBridgeConfig(await resp.json());
            bridgeCfg = parsed;
            if (!tabIdSyncedFromEvent && parsed.initialGameTabId) {
              cachedGameTabId = parsed.initialGameTabId;
            }
            return parsed;
          }
        }
      } catch {}
      const fallback = {
        port: FALLBACK_PORT,
        token: FALLBACK_TOKEN,
        initialGameTabId: FALLBACK_GAME_TAB_ID,
      };
      if (!bridgeCfg) bridgeCfg = fallback;
      return bridgeCfg;
    })().finally(() => {
      if (bridgeCfgPromise === p) bridgeCfgPromise = null;
    });
    bridgeCfgPromise = p;
    return p;
  };

  const makeEvent = () => {
    const listeners = new Set();
    return {
      addListener: (fn) => { if (typeof fn === "function") listeners.add(fn); },
      removeListener: (fn) => listeners.delete(fn),
      hasListener: (fn) => listeners.has(fn),
      _emit: (...args) => {
        for (const fn of Array.from(listeners)) {
          try { fn(...args); } catch (err) { console.error("[ExtShimEvent]", err); }
        }
      },
    };
  };

  const setProp = (obj, key, val) => {
    try {
      Object.defineProperty(obj, key, { configurable: true, writable: true, value: val });
    } catch {
      obj[key] = val;
    }
  };

  const rpc = async (method, ...args) => {
    const senderHref = typeof globalThis.location !== "undefined" ? globalThis.location.href : "";
    const extensionId = getRuntimeExtensionId();
    const postRpc = async (cfg) =>
      fetch("http://127.0.0.1:" + cfg.port + "/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Bridge-Token": cfg.token,
        },
        body: JSON.stringify({ method, args, senderHref, extensionId }),
      });

    let cfg = await loadBridgeConfig(false);
    let resp;
    try {
      resp = await postRpc(cfg);
      if (resp.status === 401) {
        cfg = await loadBridgeConfig(true);
        resp = await postRpc(cfg);
      }
    } catch {
      cfg = await loadBridgeConfig(true);
      resp = await postRpc(cfg);
    }

    const data = await resp.json();
    if (!data || !data.ok) {
      throw new Error((data && data.error) || ("Bridge RPC failed: " + method));
    }
    return data.result;
  };

  let lastErrMsg = null;
  const invoke = (promiseFn, cb) => {
    const p = promiseFn().then(
      (res) => {
        lastErrMsg = null;
        if (typeof cb === "function") {
          try { cb(res); } catch (e) { console.error(e); }
        }
        return res;
      },
      (err) => {
        lastErrMsg = err && err.message ? err.message : String(err);
        if (typeof cb === "function") {
          try { cb(undefined); } catch (e) { console.error(e); }
          return undefined;
        }
        throw err;
      }
    );
    return p;
  };

  if (typeof chrome === "undefined") return;

  // Electron declares chrome.runtime.onInstalled but never dispatches it, so the host replays
  // the event over the bridge and we own the listener object here.
  const runtimeOnInstalled = makeEvent();

  if (chrome.runtime) {
    try {
      Object.defineProperty(chrome.runtime, "lastError", {
        configurable: true,
        get: () => (lastErrMsg ? { message: lastErrMsg } : undefined),
      });
    } catch {}

    setProp(chrome.runtime, "onInstalled", runtimeOnInstalled);

    setProp(chrome.runtime, "getContexts", (filterOrCb, maybeCb) => {
      const hasFilter = typeof filterOrCb === "object" && filterOrCb !== null;
      const filter = hasFilter ? filterOrCb : {};
      const cb = typeof filterOrCb === "function" ? filterOrCb : maybeCb;
      return invoke(() => rpc("runtime.getContexts", filter), cb);
    });

    setProp(chrome.runtime, "openOptionsPage", (cb) =>
      invoke(() => rpc("runtime.openOptionsPage"), cb),
    );

    if (chrome.runtime.onConnect && typeof chrome.runtime.onConnect.addListener === "function") {
      const origAdd = chrome.runtime.onConnect.addListener.bind(chrome.runtime.onConnect);
      setProp(chrome.runtime.onConnect, "addListener", (fn) => {
        return origAdd((port) => {
          if (
            port &&
            (port.name === WAKEUP_PORT_NAME ||
              port.name === "__ext_host_wakeup__" ||
              port.name === "__tarou_host_wakeup__")
          ) {
            return;
          }
          try {
            if (port && (!port.sender || !port.sender.tab)) {
              const prevSender = port.sender || {};
              Object.defineProperty(port, "sender", {
                configurable: true,
                get: () => ({
                  ...prevSender,
                  tab: { id: cachedGameTabId, url: "https://game.granbluefantasy.jp/" },
                  frameId: prevSender.frameId ?? 0,
                }),
              });
            }
          } catch {}
          return fn(port);
        });
      });
    }
  }

  const dbgOnEvent = makeEvent();
  const dbgOnDetach = makeEvent();
  setProp(chrome, "debugger", {
    onEvent: dbgOnEvent,
    onDetach: dbgOnDetach,
    getTargets: (cb) => invoke(() => rpc("debugger.getTargets"), cb),
    attach: (target, version, cb) => invoke(() => rpc("debugger.attach", target, version), cb),
    detach: (target, cb) => invoke(() => rpc("debugger.detach", target), cb),
    sendCommand: (target, method, paramsOrCb, maybeCb) => {
      const hasParams = typeof paramsOrCb === "object" && paramsOrCb !== null;
      const params = hasParams ? paramsOrCb : {};
      const cb = typeof paramsOrCb === "function" ? paramsOrCb : maybeCb;
      return invoke(() => rpc("debugger.sendCommand", target, method, params), cb);
    },
  });

  setProp(chrome, "sidePanel", {
    open: (opts, cb) => invoke(() => rpc("sidePanel.open", opts), cb),
    setOptions: (opts, cb) => invoke(() => rpc("sidePanel.setOptions", opts), cb),
    setPanelBehavior: (opts, cb) => invoke(() => rpc("sidePanel.setPanelBehavior", opts), cb),
  });

  const ctxOnClicked = makeEvent();
  setProp(chrome, "contextMenus", {
    onClicked: ctxOnClicked,
    create: (opts, cb) => {
      void invoke(() => rpc("contextMenus.create", opts), cb);
      return (opts && opts.id) || "menu";
    },
    update: (id, updateProps, cb) =>
      invoke(() => rpc("contextMenus.update", id, updateProps), cb),
    remove: (menuItemId, cb) => invoke(() => rpc("contextMenus.remove", menuItemId), cb),
    removeAll: (cb) => invoke(() => rpc("contextMenus.removeAll"), cb),
  });

  const origAction = chrome.action && typeof chrome.action === "object" ? chrome.action : {};
  const actOnClicked = makeEvent();
  const actionApi = {
    ...origAction,
    onClicked: actOnClicked,
    setBadgeText: (opts, cb) => invoke(() => rpc("action.setBadgeText", opts), cb),
    getBadgeText: (detailsOrCb, maybeCb) => {
      const hasDetails = typeof detailsOrCb === "object" && detailsOrCb !== null;
      const details = hasDetails ? detailsOrCb : {};
      const cb = typeof detailsOrCb === "function" ? detailsOrCb : maybeCb;
      return invoke(() => rpc("action.getBadgeText", details), cb);
    },
    setBadgeBackgroundColor: (opts, cb) =>
      invoke(() => rpc("action.setBadgeBackgroundColor", opts), cb),
    setTitle: (opts, cb) => invoke(() => rpc("action.setTitle", opts), cb),
    getTitle: (detailsOrCb, maybeCb) => {
      const hasDetails = typeof detailsOrCb === "object" && detailsOrCb !== null;
      const details = hasDetails ? detailsOrCb : {};
      const cb = typeof detailsOrCb === "function" ? detailsOrCb : maybeCb;
      return invoke(() => rpc("action.getTitle", details), cb);
    },
    setPopup: (opts, cb) => invoke(() => rpc("action.setPopup", opts), cb),
    getPopup: (detailsOrCb, maybeCb) => {
      const hasDetails = typeof detailsOrCb === "object" && detailsOrCb !== null;
      const details = hasDetails ? detailsOrCb : {};
      const cb = typeof detailsOrCb === "function" ? detailsOrCb : maybeCb;
      return invoke(() => rpc("action.getPopup", details), cb);
    },
    openPopup: (optsOrCb, maybeCb) => {
      const hasOpts = typeof optsOrCb === "object" && optsOrCb !== null;
      const opts = hasOpts ? optsOrCb : {};
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("action.openPopup", opts), cb);
    },
  };
  setProp(chrome, "action", actionApi);
  if (!chrome.browserAction) {
    setProp(chrome, "browserAction", actionApi);
  }
  if (!chrome.pageAction) {
    setProp(chrome, "pageAction", actionApi);
  }

  const notifOnClicked = makeEvent();
  const notifOnClosed = makeEvent();
  setProp(chrome, "notifications", {
    onClicked: notifOnClicked,
    onClosed: notifOnClosed,
    create: (idOrOpts, optsOrCb, maybeCb) => {
      const hasId = typeof idOrOpts === "string";
      const opts = hasId ? optsOrCb : idOrOpts;
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("notifications.create", hasId ? idOrOpts : "", opts), cb);
    },
    update: (notificationId, opts, cb) =>
      invoke(() => rpc("notifications.update", notificationId, opts), cb),
    clear: (notificationId, cb) =>
      invoke(() => rpc("notifications.clear", notificationId), cb),
    getPermissionLevel: (cb) => invoke(() => Promise.resolve("granted"), cb),
  });

  const winBoundsChanged = makeEvent();
  const winRemoved = makeEvent();
  const winCreated = makeEvent();
  setProp(chrome, "windows", {
    onBoundsChanged: winBoundsChanged,
    onRemoved: winRemoved,
    onCreated: winCreated,
    getCurrent: (optsOrCb, maybeCb) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.getCurrent"), cb);
    },
    getLastFocused: (optsOrCb, maybeCb) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.getLastFocused"), cb);
    },
    getAll: (optsOrCb, maybeCb) => {
      const hasOpts = typeof optsOrCb === "object" && optsOrCb !== null;
      const opts = hasOpts ? optsOrCb : {};
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.getAll", opts), cb);
    },
    get: (id, optsOrCb, maybeCb) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.get", id), cb);
    },
    create: (opts, cb) => invoke(() => rpc("windows.create", opts), cb),
    update: (id, info, cb) => invoke(() => rpc("windows.update", id, info), cb),
    remove: (id, cb) => invoke(() => rpc("windows.remove", id), cb),
  });

  const sysApi = chrome.system && typeof chrome.system === "object" ? chrome.system : {};
  const sysDisplay = sysApi.display && typeof sysApi.display === "object" ? sysApi.display : {};
  setProp(sysApi, "display", {
    ...sysDisplay,
    getInfo: (cb) => invoke(() => rpc("system.display.getInfo"), cb),
  });
  setProp(chrome, "system", sysApi);

  // chrome.webNavigation has no Electron equivalent: the host derives events from webContents
  // lifecycle and we apply the listener's URL filter here, so the host stays filter-agnostic.
  const navigationUrlMatches = (filter, url) => {
    if (!filter || !Array.isArray(filter.url) || filter.url.length === 0) return true;
    if (!url) return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return false;
    }
    return filter.url.some((rule) => {
      if (!rule || typeof rule !== "object") return true;
      if (Array.isArray(rule.schemes) && rule.schemes.length > 0) {
        if (rule.schemes.indexOf(parsed.protocol.replace(":", "")) === -1) return false;
      }
      if (typeof rule.hostEquals === "string" && parsed.hostname !== rule.hostEquals) return false;
      if (typeof rule.hostSuffix === "string" && !parsed.hostname.endsWith(rule.hostSuffix)) return false;
      if (typeof rule.hostContains === "string" && parsed.hostname.indexOf(rule.hostContains) === -1) return false;
      if (typeof rule.pathPrefix === "string" && !parsed.pathname.startsWith(rule.pathPrefix)) return false;
      if (typeof rule.pathEquals === "string" && parsed.pathname !== rule.pathEquals) return false;
      if (typeof rule.urlMatches === "string") {
        try {
          if (!new RegExp(rule.urlMatches).test(url)) return false;
        } catch {
          return false;
        }
      }
      return true;
    });
  };

  const makeNavigationEvent = () => {
    const listeners = [];
    return {
      addListener: (fn, filter) => {
        if (typeof fn === "function") listeners.push({ fn, filter });
      },
      removeListener: (fn) => {
        for (let i = listeners.length - 1; i >= 0; i--) {
          if (listeners[i].fn === fn) listeners.splice(i, 1);
        }
      },
      hasListener: (fn) => listeners.some((entry) => entry.fn === fn),
      _emit: (details) => {
        for (const entry of listeners.slice()) {
          if (!navigationUrlMatches(entry.filter, details && details.url)) continue;
          try {
            entry.fn(details);
          } catch (err) {
            console.error("[ExtShimNav]", err);
          }
        }
      },
    };
  };

  const navEvents = {
    "webNavigation.onBeforeNavigate": makeNavigationEvent(),    "webNavigation.onCommitted": makeNavigationEvent(),
    "webNavigation.onDOMContentLoaded": makeNavigationEvent(),
    "webNavigation.onCompleted": makeNavigationEvent(),
    "webNavigation.onErrorOccurred": makeNavigationEvent(),
    "webNavigation.onHistoryStateUpdated": makeNavigationEvent(),
    "webNavigation.onReferenceFragmentUpdated": makeNavigationEvent(),
  };
  setProp(chrome, "webNavigation", {
    onBeforeNavigate: navEvents["webNavigation.onBeforeNavigate"],
    onCommitted: navEvents["webNavigation.onCommitted"],
    onDOMContentLoaded: navEvents["webNavigation.onDOMContentLoaded"],
    onCompleted: navEvents["webNavigation.onCompleted"],
    onErrorOccurred: navEvents["webNavigation.onErrorOccurred"],
    onHistoryStateUpdated: navEvents["webNavigation.onHistoryStateUpdated"],
    onReferenceFragmentUpdated: navEvents["webNavigation.onReferenceFragmentUpdated"],
    getFrame: (details, cb) => invoke(() => rpc("webNavigation.getFrame", details), cb),
    getAllFrames: (details, cb) => invoke(() => rpc("webNavigation.getAllFrames", details), cb),
  });

  // chrome.offscreen: Electron has no offscreen documents, so the host keeps a hidden window.
  setProp(chrome, "offscreen", {
    createDocument: (opts, cb) => invoke(() => rpc("offscreen.createDocument", opts), cb),
    closeDocument: (cb) => invoke(() => rpc("offscreen.closeDocument"), cb),
    hasDocument: (cb) => invoke(() => rpc("offscreen.hasDocument"), cb),
  });

  const origTabs = chrome.tabs && typeof chrome.tabs === "object" ? chrome.tabs : {};
  const tabCreated = makeEvent();
  const tabUpdated = makeEvent();
  const tabRemoved = makeEvent();
  const tabActivated = makeEvent();
  const tabsApi = {
    ...origTabs,
    onCreated: tabCreated,
    onUpdated: tabUpdated,
    onActivated: tabActivated,
    onRemoved: tabRemoved,
    query: (q, cb) => invoke(() => rpc("tabs.query", q), cb),
    get: (id, cb) => invoke(() => rpc("tabs.get", id), cb),
    create: (opts, cb) => invoke(() => rpc("tabs.create", opts), cb),
    update: (idOrProps, propsOrCb, maybeCb) => {
      const hasId = typeof idOrProps === "number";
      const id = hasId ? idOrProps : cachedGameTabId;
      const props = hasId ? propsOrCb : idOrProps;
      const cb = typeof propsOrCb === "function" ? propsOrCb : maybeCb;
      return invoke(() => rpc("tabs.update", id, props), cb);
    },
    reload: (idOrProps, propsOrCb, maybeCb) => {
      const hasId = typeof idOrProps === "number";
      const id = hasId ? idOrProps : cachedGameTabId;
      const hasProps = hasId
        ? typeof propsOrCb === "object" && propsOrCb !== null
        : typeof idOrProps === "object" && idOrProps !== null;
      const props = hasId ? (hasProps ? propsOrCb : {}) : (hasProps ? idOrProps : {});
      const cb = hasId
        ? (typeof propsOrCb === "function" ? propsOrCb : maybeCb)
        : (typeof idOrProps === "function" ? idOrProps : propsOrCb);
      if (typeof origTabs.reload === "function") {
        try {
          if (typeof cb === "function") {
            return origTabs.reload(id, props, cb);
          }
          return origTabs.reload(id, props);
        } catch {}
      }
      return invoke(() => rpc("tabs.reload", id, props), cb);
    },
    remove: (ids, cb) => invoke(() => rpc("tabs.remove", ids), cb),
  };
  setProp(chrome, "tabs", tabsApi);

  // Functions cannot cross the JSON RPC boundary, so serialize func into source text.
  // The host rebuilds and evaluates it inside the target page (MAIN or an isolated world).
  const normalizeScriptingInjection = (injection) => {
    if (!injection || typeof injection !== "object") return injection;
    const out = { ...injection };
    if (typeof out.func === "function") {
      try {
        out.funcSource = String(out.func);
      } catch {
        // Leave funcSource unset; the host reports a descriptive error.
      }
      delete out.func;
    }
    if (Array.isArray(out.files)) out.files = out.files.slice(0, 64);
    return out;
  };

  // Every scripting surface that can mutate a page goes through the host, so one permission
  // gate covers scripts and styles alike.
  if (INTERCEPT_SCRIPTING_API) {
    const origScripting = chrome.scripting && typeof chrome.scripting === "object" ? chrome.scripting : {};

    // Dynamic registrations keep using Chromium's implementation, but only after the host
    // confirms every match pattern is covered by the manifest's declared hosts.
    const collectMatchPatterns = (scripts) => {
      const patterns = [];
      if (!Array.isArray(scripts)) return patterns;
      for (const script of scripts) {
        if (!script || !Array.isArray(script.matches)) continue;
        for (const pattern of script.matches) {
          if (typeof pattern === "string" && pattern) patterns.push(pattern);
        }
      }
      return patterns;
    };
    const validateThenNative = (scripts, nativeFn) => {
      if (typeof nativeFn !== "function") {
        return Promise.reject(new Error("Dynamic content script registration is unavailable"));
      }
      return rpc("scripting.validateContentScripts", { matches: collectMatchPatterns(scripts) })
        .then(() => nativeFn.call(origScripting, scripts));
    };

    setProp(chrome, "scripting", {
      ...origScripting,
      executeScript: (injection, cb) =>
        invoke(() => rpc("scripting.executeScript", normalizeScriptingInjection(injection)), cb),
      insertCSS: (injection, cb) =>
        invoke(() => rpc("scripting.insertCSS", normalizeScriptingInjection(injection)), cb),
      removeCSS: (injection, cb) =>
        invoke(() => rpc("scripting.removeCSS", normalizeScriptingInjection(injection)), cb),
      registerContentScripts: (scripts, cb) =>
        invoke(() => validateThenNative(scripts, origScripting.registerContentScripts), cb),
      updateContentScripts: (scripts, cb) =>
        invoke(() => validateThenNative(scripts, origScripting.updateContentScripts), cb),
    });
  }

  if (typeof WebSocket === "function") {
    let bridgeShutdown = false;
    let consecutiveFailures = 0;
    let lastFailedKey = "";
    let reconnectTimer = null;

    const scheduleReconnect = (delayMs, failedKey) => {
      if (bridgeShutdown || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connectWs(failedKey);
      }, delayMs);
    };

    const connectWs = async (prevFailedKey = "") => {
      if (bridgeShutdown) return;
      let ws;
      let cfg;
      let cfgKey = "";
      let opened = false;
      try {
        cfg = await loadBridgeConfig(true);
        cfgKey = cfg.port + ":" + cfg.token;
        if (prevFailedKey && cfgKey === prevFailedKey && consecutiveFailures >= 3) {
          return;
        }
        if (cfgKey !== lastFailedKey) {
          consecutiveFailures = 0;
          lastFailedKey = "";
        }
        const extId = getRuntimeExtensionId();
        const wsUrl =
          "ws://127.0.0.1:" +
          cfg.port +
          "/ws?token=" +
          encodeURIComponent(cfg.token) +
          "&role=" +
          CLIENT_ROLE +
          (extId ? "&extensionId=" + encodeURIComponent(extId) : "");
        ws = new WebSocket(wsUrl);
      } catch {
        consecutiveFailures += 1;
        lastFailedKey = cfgKey || prevFailedKey;
        if (consecutiveFailures < 3) {
          scheduleReconnect(2000, lastFailedKey);
        }
        return;
      }
      ws.addEventListener("open", () => {
        opened = true;
        consecutiveFailures = 0;
        lastFailedKey = "";
      });
      ws.addEventListener("message", (ev) => {
        try {
          const msg = JSON.parse(String(ev.data || "{}"));
          if (msg.type === "bridge.shutdown") {
            bridgeShutdown = true;
            if (reconnectTimer) {
              clearTimeout(reconnectTimer);
              reconnectTimer = null;
            }
            try { ws.close(); } catch {}
          } else if (msg.type === "ping") {
            try { ws.send('{"type":"pong"}'); } catch {}
          } else if (msg.type === "debugger.onEvent") {
            dbgOnEvent._emit(msg.source, msg.method, msg.params);
          } else if (msg.type === "debugger.onDetach") {
            dbgOnDetach._emit(msg.source, msg.reason);
          } else if (Object.prototype.hasOwnProperty.call(navEvents, msg.type)) {
            navEvents[msg.type]._emit(msg.details);
          } else if (msg.type === "runtime.onInstalled") {
            runtimeOnInstalled._emit(msg.details || { reason: "install" });
          } else if (msg.type === "windows.onCreated") {
            winCreated._emit(msg.window);
          } else if (msg.type === "tabs.onCreated") {
            tabCreated._emit(msg.tab);
          } else if (msg.type === "tabs.onActivated") {
            tabActivated._emit(msg.activeInfo);
          } else if (msg.type === "tabs.onUpdated") {
            if (msg.tab && msg.tab.id) {
              cachedGameTabId = msg.tab.id;
              tabIdSyncedFromEvent = true;
            }
            tabUpdated._emit(msg.tabId, msg.changeInfo, msg.tab);
          } else if (msg.type === "tabs.onRemoved") {
            tabRemoved._emit(msg.tabId, {});
          } else if (msg.type === "contextMenus.onClicked") {
            ctxOnClicked._emit(msg.info, msg.tab);
          } else if (msg.type === "action.onClicked") {
            actOnClicked._emit(msg.tab);
          } else if (msg.type === "windows.onBoundsChanged") {
            winBoundsChanged._emit(msg.window);
          } else if (msg.type === "windows.onRemoved") {
            winRemoved._emit(msg.windowId);
          } else if (msg.type === "notifications.onClicked") {
            notifOnClicked._emit(msg.notificationId);
          } else if (msg.type === "notifications.onClosed") {
            notifOnClosed._emit(msg.notificationId, Boolean(msg.byUser));
          }
        } catch {}
      });
      ws.addEventListener("close", () => {
        if (bridgeShutdown) return;
        if (!opened) {
          consecutiveFailures += 1;
          lastFailedKey = cfgKey;
          if (consecutiveFailures >= 3) {
            scheduleReconnect(2000, cfgKey);
            return;
          }
        }
        scheduleReconnect(1500, "");
      });
      ws.addEventListener("error", () => {
        try { ws.close(); } catch {}
      });
    };
    void connectWs();
  }
})();
`
}

function injectShimIntoHtml(html: string): string {
  if (html.includes('/electron_shim.js')) {
    return html
  }
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, (match) => `${match}\n    <script src="/electron_shim.js"></script>`)
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, (match) => `${match}\n  <head><script src="/electron_shim.js"></script></head>`)
  }
  return `<script src="/electron_shim.js"></script>\n${html}`
}

function statSignatureEntry(filePath: string): string {
  try {
    const st = fs.statSync(filePath)
    return `${st.size}:${Math.trunc(st.mtimeMs)}`
  } catch {
    return 'missing'
  }
}

function dirHasHtmlOrFile(dirPath: string, targetRelInsideDir: string | null): boolean {
  if (targetRelInsideDir) return true
  const entries = fs.readdirSync(dirPath, { withFileTypes: true })
  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const full = path.join(dirPath, ent.name)
    if (ent.isDirectory()) {
      if (dirHasHtmlOrFile(full, null)) return true
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.html')) {
      return true
    }
  }
  return false
}

function collectTreeSignatureEntries(rootDir: string, currentDir: string, out: string[]): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const full = path.join(currentDir, ent.name)
    if (ent.isDirectory()) {
      collectTreeSignatureEntries(rootDir, full, out)
    } else if (ent.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/')
      out.push(`${rel}=${statSignatureEntry(full)}`)
    }
  }
}

interface StagingPlan {
  copyDirs: string[]
  resourceCopyDirs: string[]
  linkDirs: string[]
  rootFiles: string[]
  signature: string
  manifestMeta: Mv3ManifestMetadata
  rawManifest: RawMv3Manifest
}

function createStagingPlan(
  sourceDir: string,
  rawManifest: RawMv3Manifest,
  options?: {
    copyResourceDirs?: boolean
    wakeupPortName?: string
    interceptScriptingApi?: boolean
  },
): StagingPlan {
  const copyResourceDirs = Boolean(options?.copyResourceDirs)
  const wakeupPortName = options?.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const interceptScripting = Boolean(options?.interceptScriptingApi)
  const resolved = path.resolve(sourceDir)
  const manifestMeta = extractMv3ManifestMetadata(rawManifest, { sourceDir: resolved })
  const declaredRelPaths = [
    manifestMeta.serviceWorker,
    manifestMeta.backgroundPage,
    ...manifestMeta.backgroundScripts,
    manifestMeta.sidePanelPath,
    manifestMeta.actionPopupPath,
    manifestMeta.optionsPath,
    manifestMeta.devtoolsPage,
  ].filter((p): p is string => Boolean(p))

  const entries = fs
    .readdirSync(resolved, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))

  const copyDirs: string[] = []
  const resourceCopyDirs: string[] = []
  const linkDirs: string[] = []
  const rootFiles: string[] = []
  const sigParts: string[] = [
    `shim=${EXTENSION_SHIM_VERSION}`,
    `wakeupPort=${wakeupPortName}`,
    ...(interceptScripting ? ['interceptScripting=1'] : []),
    ...(copyResourceDirs ? ['copyResourceDirs=1'] : []),
    `dir=${resolved}`,
    `manifest.json=${statSignatureEntry(path.join(resolved, 'manifest.json'))}`,
  ]

  for (const ent of entries) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    if (ent.isFile()) {
      if (GENERATED_STAGING_ROOT_FILES.has(ent.name)) continue
      rootFiles.push(ent.name)
      sigParts.push(`file:${ent.name}=${statSignatureEntry(path.join(resolved, ent.name))}`)
      continue
    }
    if (!ent.isDirectory()) continue

    const dirName = ent.name
    const prefix = `${dirName}/`
    const hasManifestEntryInside = declaredRelPaths.some((p) => p.startsWith(prefix))
    const lowerName = dirName.toLowerCase()
    const fullDir = path.join(resolved, dirName)

    if (FAST_RESOURCE_DIRS.has(lowerName) && !hasManifestEntryInside) {
      if (copyResourceDirs) {
        resourceCopyDirs.push(dirName)
        collectTreeSignatureEntries(resolved, fullDir, sigParts)
      } else {
        linkDirs.push(dirName)
        sigParts.push(`dirLink:${dirName}=present`)
      }
      continue
    }

    const swInside =
      manifestMeta.serviceWorker && manifestMeta.serviceWorker.startsWith(prefix)
        ? manifestMeta.serviceWorker.slice(prefix.length)
        : null
    if (hasManifestEntryInside || dirHasHtmlOrFile(fullDir, swInside)) {
      copyDirs.push(dirName)
      collectTreeSignatureEntries(resolved, fullDir, sigParts)
    } else if (copyResourceDirs) {
      resourceCopyDirs.push(dirName)
      collectTreeSignatureEntries(resolved, fullDir, sigParts)
    } else {
      linkDirs.push(dirName)
      sigParts.push(`dirLink:${dirName}=present`)
    }
  }

  return {
    copyDirs,
    resourceCopyDirs,
    linkDirs,
    rootFiles,
    signature: sigParts.join('\n'),
    manifestMeta,
    rawManifest,
  }
}

function getServiceWorkerWrapperPaths(serviceWorkerRel: string): {
  origRel: string
  shimImport: string
  origImport: string
} {
  const normalized = serviceWorkerRel.replace(/\\/g, '/')
  const parsed = path.posix.parse(normalized)
  const origFileName = `${parsed.name}_orig${parsed.ext || '.js'}`
  const origRel = parsed.dir ? `${parsed.dir}/${origFileName}` : origFileName
  const shimImport = parsed.dir ? '/electron_shim.js' : './electron_shim.js'
  const origImport = `./${origFileName}`
  return { origRel, shimImport, origImport }
}

function copyDirectoryWithHtmlShim(
  srcDir: string,
  dstDir: string,
  rootRelPrefix: string,
  serviceWorkerRel: string | null,
): void {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIPPED_TREE_DIRS.has(ent.name)) continue
    const srcPath = path.join(srcDir, ent.name)
    const dstPath = path.join(dstDir, ent.name)
    const relPath = rootRelPrefix ? `${rootRelPrefix}/${ent.name}` : ent.name
    if (ent.isDirectory()) {
      copyDirectoryWithHtmlShim(srcPath, dstPath, relPath, serviceWorkerRel)
    } else if (ent.isFile()) {
      if (serviceWorkerRel && relPath === serviceWorkerRel) {
        continue
      }
      if (ent.name.toLowerCase().endsWith('.html')) {
        const html = injectShimIntoHtml(fs.readFileSync(srcPath, 'utf8'))
        fs.writeFileSync(dstPath, html, 'utf8')
      } else {
        fs.copyFileSync(srcPath, dstPath)
      }
    }
  }
}

function isDirectoryReadable(dirPath: string): boolean {
  try {
    fs.readdirSync(dirPath)
    return true
  } catch {
    return false
  }
}

function removeStagedSubtreeSafely(targetPath: string): void {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(targetPath)
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') return
    throw err
  }
  if (stat.isSymbolicLink()) {
    try {
      fs.rmdirSync(targetPath)
    } catch {
      fs.unlinkSync(targetPath)
    }
    return
  }
  fs.rmSync(targetPath, { recursive: true, force: true })
}

function copyResourceDirectory(srcSub: string, dstSub: string): void {
  fs.cpSync(srcSub, dstSub, { recursive: true })
}

/**
 * `.stage-meta.json` written by an older build has no `capabilityGaps`. Recompute it
 * instead of restaging: the value is a pure function of the manifest we already cached.
 */
function withCapabilityGaps(meta: Mv3ManifestMetadata): Mv3ManifestMetadata {
  if (Array.isArray(meta.capabilityGaps)) return meta
  return { ...meta, capabilityGaps: detectExtensionCapabilityGaps(meta.permissions) }
}

function canReuseStagedExtension(
  stagedDir: string,
  plan: StagingPlan,
): StageMeta | null {
  const metaPath = path.join(stagedDir, '.stage-meta.json')
  if (!fs.existsSync(metaPath)) return null
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<StageMeta>
    if (
      meta.sourceSignature !== plan.signature ||
      typeof meta.name !== 'string' ||
      typeof meta.version !== 'string'
    ) {
      return null
    }
    const requiredFiles = [
      'manifest.json',
      'electron_shim.js',
      'host-wakeup.html',
      'host-wakeup.js',
    ]
    if (plan.manifestMeta.serviceWorker) {
      const { origRel } = getServiceWorkerWrapperPaths(plan.manifestMeta.serviceWorker)
      requiredFiles.push(plan.manifestMeta.serviceWorker, origRel)
    }
    for (const file of requiredFiles) {
      if (!fs.existsSync(path.join(stagedDir, file))) {
        return null
      }
    }
    for (const linkDir of plan.linkDirs) {
      if (!isDirectoryReadable(path.join(stagedDir, linkDir))) {
        return null
      }
    }
    for (const copyDir of plan.resourceCopyDirs) {
      if (!isDirectoryReadable(path.join(stagedDir, copyDir))) {
        return null
      }
    }
    return {
      sourceSignature: meta.sourceSignature,
      name: meta.name,
      version: meta.version,
      usedLinks: typeof meta.usedLinks === 'boolean' ? meta.usedLinks : plan.linkDirs.length > 0,
      manifest: meta.manifest ? withCapabilityGaps(meta.manifest) : plan.manifestMeta,
    }
  } catch {
    return null
  }
}

function writeBridgeConfigFile(
  stagedDir: string,
  params: { bridgePort: number; bridgeToken: string; initialGameTabId: number },
): void {
  fs.writeFileSync(
    path.join(stagedDir, 'bridge-config.json'),
    JSON.stringify({
      port: params.bridgePort,
      token: params.bridgeToken,
      initialGameTabId: params.initialGameTabId,
    }),
    'utf8',
  )
}

function patchCspForLocalBridge(policy: string): string {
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

export function stageMv3Extension(options: {
  sourceDir: string
  stagedDir: string
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
  requireBackgroundJs?: boolean
  allowMv2?: boolean
  interceptScriptingApi?: boolean
  copyResourceDirs?: boolean
  forceRestage?: boolean
  wakeupPortName?: string
}): StageExtensionResult {
  const wakeupPortName = options.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const check = validateMv3ExtensionDir(options.sourceDir, {
    requireBackgroundJs: options.requireBackgroundJs,
    allowMv2: options.allowMv2,
  })
  if (!check.valid) {
    throw new Error(check.error ?? 'Invalid MV3 extension directory')
  }

  const rawManifest = JSON.parse(
    fs.readFileSync(path.join(options.sourceDir, 'manifest.json'), 'utf8'),
  ) as RawMv3Manifest
  const plan = createStagingPlan(options.sourceDir, rawManifest, {
    copyResourceDirs: options.copyResourceDirs,
    wakeupPortName,
    interceptScriptingApi: options.interceptScriptingApi,
  })

  const reusableMeta = options.forceRestage ? null : canReuseStagedExtension(options.stagedDir, plan)
  if (reusableMeta) {
    writeBridgeConfigFile(options.stagedDir, options)
    return {
      name: reusableMeta.name,
      version: reusableMeta.version,
      stagedDir: options.stagedDir,
      reused: true,
      usedLinks: reusableMeta.usedLinks,
      manifest: reusableMeta.manifest ?? plan.manifestMeta,
    }
  }

  cleanStagedDirectorySafely(options.stagedDir)
  fs.mkdirSync(options.stagedDir, { recursive: true })

  // Symlink/junction static subtrees without copying large trees, falling back to copy if unreadable
  let usedLinks = false
  for (const dirName of plan.linkDirs) {
    const srcSub = path.resolve(options.sourceDir, dirName)
    const dstSub = path.join(options.stagedDir, dirName)
    if (!fs.existsSync(srcSub)) continue
    let linked = false
    try {
      fs.symlinkSync(srcSub, dstSub, process.platform === 'win32' ? 'junction' : 'dir')
      linked = isDirectoryReadable(dstSub)
    } catch {
      linked = false
    }
    if (linked) {
      usedLinks = true
    } else {
      removeStagedSubtreeSafely(dstSub)
      copyResourceDirectory(srcSub, dstSub)
    }
  }

  for (const dirName of plan.resourceCopyDirs) {
    const srcSub = path.resolve(options.sourceDir, dirName)
    const dstSub = path.join(options.stagedDir, dirName)
    if (fs.existsSync(srcSub)) {
      copyResourceDirectory(srcSub, dstSub)
    }
  }

  for (const dirName of plan.copyDirs) {
    copyDirectoryWithHtmlShim(
      path.join(options.sourceDir, dirName),
      path.join(options.stagedDir, dirName),
      dirName,
      plan.manifestMeta.serviceWorker,
    )
  }

  for (const fileName of plan.rootFiles) {
    if (plan.manifestMeta.serviceWorker && fileName === plan.manifestMeta.serviceWorker) {
      continue
    }
    const srcFile = path.join(options.sourceDir, fileName)
    const dstFile = path.join(options.stagedDir, fileName)
    if (fileName.toLowerCase().endsWith('.html')) {
      fs.writeFileSync(dstFile, injectShimIntoHtml(fs.readFileSync(srcFile, 'utf8')), 'utf8')
    } else {
      fs.copyFileSync(srcFile, dstFile)
    }
  }

  if (plan.manifestMeta.serviceWorker) {
    const swRel = plan.manifestMeta.serviceWorker
    const { origRel, shimImport, origImport } = getServiceWorkerWrapperPaths(swRel)
    const swWrapperPath = path.join(options.stagedDir, swRel)
    const swOrigPath = path.join(options.stagedDir, origRel)
    fs.mkdirSync(path.dirname(swWrapperPath), { recursive: true })
    fs.copyFileSync(path.join(options.sourceDir, swRel), swOrigPath)
    const wrapperSource =
      plan.manifestMeta.serviceWorkerType === 'module'
        ? `import '${shimImport}';\nimport '${origImport}';\n`
        : `importScripts('${shimImport}', '${origImport}');\n`
    fs.writeFileSync(swWrapperPath, wrapperSource, 'utf8')
  }

  writeBridgeConfigFile(options.stagedDir, options)
  fs.writeFileSync(
    path.join(options.stagedDir, 'host-wakeup.js'),
    [
      'try {',
      `  const p = chrome.runtime.connect({ name: ${JSON.stringify(wakeupPortName)} });`,
      '  setTimeout(() => { try { p.disconnect(); } catch {} }, 400);',
      '} catch {}',
      '',
    ].join('\n'),
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'host-wakeup.html'),
    '<!doctype html><html><head><meta charset="utf-8"><script src="/host-wakeup.js"></script></head><body></body></html>\n',
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'electron_shim.js'),
    buildElectronShimScript({
      bridgePort: options.bridgePort,
      bridgeToken: options.bridgeToken,
      initialGameTabId: options.initialGameTabId,
      wakeupPortName,
      interceptScriptingApi: options.interceptScriptingApi,
    }),
    'utf8',
  )

  const sanitizedManifest: RawMv3Manifest = { ...rawManifest }
  sanitizedManifest.permissions = (rawManifest.permissions ?? []).filter(
    (p) => !STRIPPED_NATIVE_PERMISSIONS.has(p),
  )
  if (Array.isArray(rawManifest.optional_permissions)) {
    sanitizedManifest.optional_permissions = rawManifest.optional_permissions.filter(
      (p) => !STRIPPED_NATIVE_PERMISSIONS.has(p),
    )
  }

  if (plan.manifestMeta.manifestVersion === 2) {
    const permsSet = new Set(sanitizedManifest.permissions)
    permsSet.add('http://127.0.0.1/*')
    sanitizedManifest.permissions = Array.from(permsSet)

    if (
      rawManifest.background &&
      Array.isArray(rawManifest.background.scripts) &&
      rawManifest.background.scripts.length > 0
    ) {
      const nextScripts = [...rawManifest.background.scripts]
      if (!nextScripts.some((s) => s.replace(/^[./]+/, '') === 'electron_shim.js')) {
        // MV2 `background.scripts` entries are extension-root-relative; a leading slash is
        // not part of the spec and is rejected by some Chromium versions.
        nextScripts.unshift('electron_shim.js')
      }
      sanitizedManifest.background = {
        ...rawManifest.background,
        scripts: nextScripts,
      }
    }

    if (typeof rawManifest.content_security_policy === 'string') {
      sanitizedManifest.content_security_policy = patchCspForLocalBridge(
        rawManifest.content_security_policy,
      )
    }
  } else {
    const hosts = new Set(rawManifest.host_permissions ?? [])
    hosts.add('http://127.0.0.1/*')
    sanitizedManifest.host_permissions = Array.from(hosts)

    if (
      rawManifest.content_security_policy &&
      typeof rawManifest.content_security_policy === 'object' &&
      typeof rawManifest.content_security_policy.extension_pages === 'string'
    ) {
      sanitizedManifest.content_security_policy = {
        ...rawManifest.content_security_policy,
        extension_pages: patchCspForLocalBridge(
          rawManifest.content_security_policy.extension_pages,
        ),
      }
    }
  }

  fs.writeFileSync(
    path.join(options.stagedDir, 'manifest.json'),
    JSON.stringify(sanitizedManifest, null, 2),
    'utf8',
  )

  const { name, version } = plan.manifestMeta
  fs.writeFileSync(
    path.join(options.stagedDir, '.stage-meta.json'),
    JSON.stringify({
      sourceSignature: plan.signature,
      name,
      version,
      usedLinks,
      manifest: plan.manifestMeta,
    }),
    'utf8',
  )

  return {
    name,
    version,
    stagedDir: options.stagedDir,
    reused: false,
    usedLinks,
    manifest: plan.manifestMeta,
  }
}
