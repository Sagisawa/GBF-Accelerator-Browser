import fs from 'node:fs'
import path from 'node:path'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'

export const EXTENSION_SHIM_VERSION = 5
export const DEFAULT_WAKEUP_PORT_NAME = '__ext_host_wakeup__'

const UNSUPPORTED_PERMISSIONS = new Set([
  'notifications',
  'debugger',
  'contextMenus',
  'sidePanel',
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
  name: string
  version: string
  serviceWorker: string | null
  serviceWorkerType: 'module' | 'classic'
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
  | 'MISSING_SERVICE_WORKER'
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
  permissions?: string[]
  host_permissions?: string[]
  background?: {
    service_worker?: string
    type?: string
  }
  side_panel?: {
    default_path?: string
  }
  action?: {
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

export function extractMv3ManifestMetadata(raw: RawMv3Manifest): Mv3ManifestMetadata {
  const serviceWorker = normalizeExtensionRelPath(raw.background?.service_worker)
  return {
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Extension',
    version: typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '0.0.0',
    serviceWorker,
    serviceWorkerType: raw.background?.type === 'module' ? 'module' : 'classic',
    sidePanelPath: normalizeExtensionRelPath(raw.side_panel?.default_path),
    actionPopupPath: normalizeExtensionRelPath(raw.action?.default_popup),
    optionsPath:
      normalizeExtensionRelPath(raw.options_ui?.page) ?? normalizeExtensionRelPath(raw.options_page),
    devtoolsPage: normalizeExtensionRelPath(raw.devtools_page),
  }
}

export function validateMv3ExtensionDir(
  dir: string,
  options?: { requireBackgroundJs?: boolean; language?: AppLanguage },
): ExtensionValidationResult {
  const language = options?.language ?? 'zh'
  const requireBackgroundJs = options?.requireBackgroundJs ?? false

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
    if (rawManifest.manifest_version !== 3) {
      return {
        valid: false,
        name: rawManifest.name ?? null,
        version: rawManifest.version ?? null,
        error: translate(language, 'extensionHost.errMv3Only'),
        errorCode: 'MV3_ONLY',
      }
    }
    const meta = extractMv3ManifestMetadata(rawManifest)
    if (meta.serviceWorker && !fs.existsSync(path.join(dir, meta.serviceWorker))) {
      return {
        valid: false,
        name: meta.name,
        version: meta.version,
        error: `Missing service worker: ${meta.serviceWorker}`,
        errorCode: 'MISSING_SERVICE_WORKER',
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
  options?: { requireBackgroundJs?: boolean; language?: AppLanguage },
): Promise<ExtensionValidationResult> {
  const language = options?.language ?? 'zh'
  const requireBackgroundJs = options?.requireBackgroundJs ?? false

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
    if (rawManifest.manifest_version !== 3) {
      return {
        valid: false,
        name: rawManifest.name ?? null,
        version: rawManifest.version ?? null,
        error: translate(language, 'extensionHost.errMv3Only'),
        errorCode: 'MV3_ONLY',
      }
    }
    const meta = extractMv3ManifestMetadata(rawManifest)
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
}): string {
  const initialTabJson = JSON.stringify(params.initialGameTabId)
  const tokenJson = JSON.stringify(params.bridgeToken)
  const wakeupPortJson = JSON.stringify(params.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME)

  return `(() => {
  const FALLBACK_PORT = ${params.bridgePort};
  const FALLBACK_TOKEN = ${tokenJson};
  const FALLBACK_GAME_TAB_ID = ${initialTabJson};
  const WAKEUP_PORT_NAME = ${wakeupPortJson};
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

  if (chrome.runtime) {
    try {
      Object.defineProperty(chrome.runtime, "lastError", {
        configurable: true,
        get: () => (lastErrMsg ? { message: lastErrMsg } : undefined),
      });
    } catch {}

    setProp(chrome.runtime, "getContexts", (filterOrCb, maybeCb) => {
      const hasFilter = typeof filterOrCb === "object" && filterOrCb !== null;
      const filter = hasFilter ? filterOrCb : {};
      const cb = typeof filterOrCb === "function" ? filterOrCb : maybeCb;
      return invoke(() => rpc("runtime.getContexts", filter), cb);
    });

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
    removeAll: (cb) => invoke(() => rpc("contextMenus.removeAll"), cb),
  });

  const actOnClicked = makeEvent();
  setProp(chrome, "action", {
    onClicked: actOnClicked,
    setBadgeText: (opts, cb) => invoke(() => rpc("action.setBadgeText", opts), cb),
    setBadgeBackgroundColor: (opts, cb) => invoke(() => rpc("action.setBadgeBackgroundColor", opts), cb),
    setPopup: (opts, cb) => invoke(() => rpc("action.setPopup", opts), cb),
  });

  setProp(chrome, "notifications", {
    create: (idOrOpts, optsOrCb, maybeCb) => {
      const hasId = typeof idOrOpts === "string";
      const opts = hasId ? optsOrCb : idOrOpts;
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("notifications.create", hasId ? idOrOpts : "", opts), cb);
    },
    getPermissionLevel: (cb) => invoke(() => Promise.resolve("granted"), cb),
  });

  const winBoundsChanged = makeEvent();
  setProp(chrome, "windows", {
    onBoundsChanged: winBoundsChanged,
    getCurrent: (optsOrCb, maybeCb) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.getCurrent"), cb);
    },
    get: (id, optsOrCb, maybeCb) => {
      const cb = typeof optsOrCb === "function" ? optsOrCb : maybeCb;
      return invoke(() => rpc("windows.get", id), cb);
    },
    create: (opts, cb) => invoke(() => rpc("windows.create", opts), cb),
    update: (id, info, cb) => invoke(() => rpc("windows.update", id, info), cb),
  });

  const tabCreated = makeEvent();
  const tabUpdated = makeEvent();
  const tabRemoved = makeEvent();
  const tabsApi = {
    onCreated: tabCreated,
    onUpdated: tabUpdated,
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
    remove: (ids, cb) => invoke(() => rpc("tabs.remove", ids), cb),
  };
  setProp(chrome, "tabs", tabsApi);

  setProp(chrome, "scripting", {
    executeScript: (injection, cb) => invoke(() => rpc("scripting.executeScript", injection), cb),
  });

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
  options?: { copyResourceDirs?: boolean; wakeupPortName?: string },
): StagingPlan {
  const copyResourceDirs = Boolean(options?.copyResourceDirs)
  const wakeupPortName = options?.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const resolved = path.resolve(sourceDir)
  const manifestMeta = extractMv3ManifestMetadata(rawManifest)
  const declaredRelPaths = [
    manifestMeta.serviceWorker,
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
      manifest: meta.manifest ?? plan.manifestMeta,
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

export function stageMv3Extension(options: {
  sourceDir: string
  stagedDir: string
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
  requireBackgroundJs?: boolean
  copyResourceDirs?: boolean
  wakeupPortName?: string
}): StageExtensionResult {
  const wakeupPortName = options.wakeupPortName ?? DEFAULT_WAKEUP_PORT_NAME
  const check = validateMv3ExtensionDir(options.sourceDir, {
    requireBackgroundJs: options.requireBackgroundJs,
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
  })

  const reusableMeta = canReuseStagedExtension(options.stagedDir, plan)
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
    }),
    'utf8',
  )

  const sanitizedManifest: RawMv3Manifest = { ...rawManifest }
  sanitizedManifest.permissions = (rawManifest.permissions ?? []).filter(
    (p) => !UNSUPPORTED_PERMISSIONS.has(p),
  )
  const hosts = new Set(rawManifest.host_permissions ?? [])
  hosts.add('http://127.0.0.1/*')
  sanitizedManifest.host_permissions = Array.from(hosts)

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
