import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import { BrowserWindow, type Extension, type Session } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage, TarouHostStatus } from '@shared/types'
import type { TarouContextMenuItem, ExtensionHostBridge } from './extensionHostBridge'

export const TAROU_SHIM_VERSION = 3

export interface TarouValidationResult {
  valid: boolean
  name: string | null
  version: string | null
  error: string | null
}

interface PersistedHostConfig {
  sourceDir: string | null
  enabled: boolean
  soundEnabled?: boolean
  shimVersion?: number
  contextMenus?: TarouContextMenuItem[]
}

function getDefaultTarouContextMenus(language: AppLanguage = 'zh'): TarouContextMenuItem[] {
  return [
    { id: 'openSidePanel', title: translate(language, 'tarou.ctxOpenSidePanel'), contexts: ['all'] },
    { id: 'openWindowPanel', title: translate(language, 'tarou.ctxOpenWindowPanel'), contexts: ['all'] },
    { id: 'pushInTargetItem', title: translate(language, 'tarou.ctxPushInTargetItem'), contexts: ['image'] },
  ]
}

const UNSUPPORTED_PERMISSIONS = new Set([
  'notifications',
  'debugger',
  'contextMenus',
  'sidePanel',
])

const REQUIRED_ROOT_SCRIPTS = ['inject.js', 'content_script.js', 'content_script.mjs']

export function validateTarouDir(dir: string, language: AppLanguage = 'zh'): TarouValidationResult {
  if (!dir || !fs.existsSync(dir)) {
    return { valid: false, name: null, version: null, error: translate(language, 'tarou.errDirNotFound') }
  }
  const manifestPath = path.join(dir, 'manifest.json')
  const bgPath = path.join(dir, 'background.js')
  if (!fs.existsSync(manifestPath) || !fs.existsSync(bgPath)) {
    return {
      valid: false,
      name: null,
      version: null,
      error: translate(language, 'tarou.errMissingManifestOrBg'),
    }
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      manifest_version?: number
      name?: string
      version?: string
    }
    if (manifest.manifest_version !== 3) {
      return {
        valid: false,
        name: manifest.name ?? null,
        version: manifest.version ?? null,
        error: translate(language, 'tarou.errMv3Only'),
      }
    }
    return {
      valid: true,
      name: manifest.name ?? 'Tarou',
      version: manifest.version ?? '0.0.0',
      error: null,
    }
  } catch (err) {
    return {
      valid: false,
      name: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

export async function validateTarouDirAsync(
  dir: string,
  language: AppLanguage = 'zh',
): Promise<TarouValidationResult> {
  if (!dir) {
    return { valid: false, name: null, version: null, error: translate(language, 'tarou.errDirNotFound') }
  }
  try {
    await fs.promises.access(dir)
  } catch {
    return { valid: false, name: null, version: null, error: translate(language, 'tarou.errDirNotFound') }
  }
  const manifestPath = path.join(dir, 'manifest.json')
  const bgPath = path.join(dir, 'background.js')
  try {
    const [manifestRaw] = await Promise.all([
      fs.promises.readFile(manifestPath, 'utf8'),
      fs.promises.access(bgPath),
    ])
    const manifest = JSON.parse(manifestRaw) as {
      manifest_version?: number
      name?: string
      version?: string
    }
    if (manifest.manifest_version !== 3) {
      return {
        valid: false,
        name: manifest.name ?? null,
        version: manifest.version ?? null,
        error: translate(language, 'tarou.errMv3Only'),
      }
    }
    return {
      valid: true,
      name: manifest.name ?? 'Tarou',
      version: manifest.version ?? '0.0.0',
      error: null,
    }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        valid: false,
        name: null,
        version: null,
        error: translate(language, 'tarou.errMissingManifestOrBg'),
      }
    }
    return {
      valid: false,
      name: null,
      version: null,
      error: err instanceof Error ? err.message : String(err),
    }
  }
}

function buildTarouSourceCandidates(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): Array<{ resolved: string; label: string; isDriveScan: boolean }> {
  const candidates: Array<{ dir: string; label: string; isDriveScan: boolean }> = []
  const platform = options.platform ?? process.platform
  const homeDir = options.homeDir ?? os.homedir()

  if (options.persistedDir) {
    candidates.push({ dir: options.persistedDir, label: 'saved-config', isDriveScan: false })
  }
  if (options.envDir) {
    candidates.push({ dir: options.envDir, label: 'env:TAROU_EXTENSION_DIR', isDriveScan: false })
  }

  if (options.drives !== undefined) {
    for (const drive of options.drives) {
      const normalizedDrive = drive.replace(/[:\\/]+$/, '')
      if (!normalizedDrive) continue
      candidates.push({
        dir: `${normalizedDrive}:\\Chrome-Extension-Tarou`,
        label: `scan:${normalizedDrive}`,
        isDriveScan: true,
      })
    }
  } else if (platform === 'win32') {
    candidates.push({ dir: 'D:\\Chrome-Extension-Tarou', label: 'default-drive-d', isDriveScan: false })
    for (let code = 67; code <= 90; code++) {
      const drive = String.fromCharCode(code)
      if (drive === 'D') continue
      candidates.push({ dir: `${drive}:\\Chrome-Extension-Tarou`, label: `scan:${drive}`, isDriveScan: true })
    }
  } else if (platform === 'darwin' && homeDir) {
    candidates.push(
      { dir: path.join(homeDir, 'Chrome-Extension-Tarou'), label: 'default-mac-home', isDriveScan: false },
      { dir: path.join(homeDir, 'Downloads', 'Chrome-Extension-Tarou'), label: 'mac-downloads', isDriveScan: false },
      { dir: path.join(homeDir, 'Documents', 'Chrome-Extension-Tarou'), label: 'mac-documents', isDriveScan: false },
      {
        dir: path.join(homeDir, 'Library', 'Application Support', 'GBF Accelerator Browser', 'extensions', 'tarou'),
        label: 'mac-app-support',
        isDriveScan: false,
      },
    )
  }
  candidates.push({
    dir: path.join(options.appRootDir, 'extensions', 'tarou'),
    label: 'bundled-extensions',
    isDriveScan: false,
  })

  const checked = new Set<string>()
  const out: Array<{ resolved: string; label: string; isDriveScan: boolean }> = []
  for (const item of candidates) {
    const resolved = path.resolve(item.dir)
    if (checked.has(resolved)) continue
    checked.add(resolved)
    out.push({ resolved, label: item.label, isDriveScan: item.isDriveScan })
  }
  return out
}

export function discoverTarouSourceDir(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): { path: string | null; source: string } {
  const candidates = buildTarouSourceCandidates(options)
  for (const item of candidates) {
    if (validateTarouDir(item.resolved).valid) {
      return { path: item.resolved, source: item.label }
    }
  }

  return { path: null, source: 'not-found' }
}

export async function discoverTarouSourceDirAsync(options: {
  persistedDir?: string | null
  envDir?: string | null
  appRootDir: string
  drives?: string[]
  platform?: NodeJS.Platform
  homeDir?: string
}): Promise<{ path: string | null; source: string }> {
  const candidates = buildTarouSourceCandidates(options)
  const priorityEnd = candidates.findIndex((item) => item.isDriveScan)
  const priorityCandidates = priorityEnd === -1 ? candidates : candidates.slice(0, priorityEnd)
  const deferredCandidates = priorityEnd === -1 ? [] : candidates.slice(priorityEnd)

  for (const item of priorityCandidates) {
    if ((await validateTarouDirAsync(item.resolved)).valid) {
      return { path: item.resolved, source: item.label }
    }
  }

  if (deferredCandidates.length > 0) {
    const results = await Promise.all(
      deferredCandidates.map(async (item) => (await validateTarouDirAsync(item.resolved)).valid),
    )
    const matchedIdx = results.indexOf(true)
    if (matchedIdx !== -1) {
      const matched = deferredCandidates[matchedIdx]
      return { path: matched.resolved, source: matched.label }
    }
  }

  return { path: null, source: 'not-found' }
}

/**
 * Unlinks any Windows directory junction (`assets`) BEFORE removing `stagedDir`
 * so `fs.rmSync(..., { recursive: true })` never traverses into `D:\Chrome-Extension-Tarou\assets`.
 */
export function cleanStagedDirectorySafely(stagedDir: string): void {
  if (!fs.existsSync(stagedDir)) return
  const stagedAssets = path.join(stagedDir, 'assets')
  let stat: fs.Stats | null = null
  try {
    stat = fs.lstatSync(stagedAssets)
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') {
      throw err
    }
  }
  if (stat && (stat.isSymbolicLink() || stat.isDirectory())) {
    try {
      fs.rmdirSync(stagedAssets)
    } catch {
      fs.unlinkSync(stagedAssets)
    }
  }
  fs.rmSync(stagedDir, { recursive: true, force: true })
}

export function buildElectronShimScript(params: {
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
}): string {
  const initialTabJson = JSON.stringify(params.initialGameTabId)
  const tokenJson = JSON.stringify(params.bridgeToken)

  return `(() => {
  const FALLBACK_PORT = ${params.bridgePort};
  const FALLBACK_TOKEN = ${tokenJson};
  const FALLBACK_GAME_TAB_ID = ${initialTabJson};
  const CLIENT_ROLE =
    typeof ServiceWorkerGlobalScope !== "undefined" && globalThis instanceof ServiceWorkerGlobalScope
      ? "sw"
      : "view";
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
          try { fn(...args); } catch (err) { console.error("[TarouShimEvent]", err); }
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
    const postRpc = async (cfg) =>
      fetch("http://127.0.0.1:" + cfg.port + "/rpc", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Bridge-Token": cfg.token,
        },
        body: JSON.stringify({ method, args, senderHref }),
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
          if (port && port.name === "__tarou_host_wakeup__") return;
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

  // Connect WS event channel only in background SW and extension UI pages (not content script if injected there)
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
        const wsUrl =
          "ws://127.0.0.1:" +
          cfg.port +
          "/ws?token=" +
          encodeURIComponent(cfg.token) +
          "&role=" +
          CLIENT_ROLE;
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

function copyViewsWithShim(srcDir: string, dstDir: string): void {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, ent.name)
    const dstPath = path.join(dstDir, ent.name)
    if (ent.isDirectory()) {
      copyViewsWithShim(srcPath, dstPath)
    } else if (ent.name.endsWith('.html')) {
      let html = fs.readFileSync(srcPath, 'utf8')
      if (!html.includes('/electron_shim.js')) {
        html = html.replace('<head>', '<head>\n    <script src="/electron_shim.js"></script>')
      }
      fs.writeFileSync(dstPath, html, 'utf8')
    } else {
      fs.copyFileSync(srcPath, dstPath)
    }
  }
}

function statSignatureEntry(filePath: string): string {
  try {
    const st = fs.statSync(filePath)
    return `${st.size}:${Math.trunc(st.mtimeMs)}`
  } catch {
    return 'missing'
  }
}

function collectTreeSignatureEntries(rootDir: string, currentDir: string, out: string[]): void {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
  for (const ent of entries) {
    const full = path.join(currentDir, ent.name)
    if (ent.isDirectory()) {
      collectTreeSignatureEntries(rootDir, full, out)
    } else if (ent.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/')
      out.push(`${rel}=${statSignatureEntry(full)}`)
    }
  }
}

function computeTarouSourceSignature(sourceDir: string): string {
  const resolved = path.resolve(sourceDir)
  const parts: string[] = [
    `shim=${TAROU_SHIM_VERSION}`,
    `dir=${resolved}`,
    `manifest=${statSignatureEntry(path.join(resolved, 'manifest.json'))}`,
    `background=${statSignatureEntry(path.join(resolved, 'background.js'))}`,
    `assets=${fs.existsSync(path.join(resolved, 'assets')) ? 'present' : 'missing'}`,
  ]
  for (const fileName of REQUIRED_ROOT_SCRIPTS) {
    parts.push(`${fileName}=${statSignatureEntry(path.join(resolved, fileName))}`)
  }
  const srcViewsDir = path.join(resolved, 'src')
  if (fs.existsSync(srcViewsDir)) {
    collectTreeSignatureEntries(resolved, srcViewsDir, parts)
  }
  return parts.join('\n')
}

interface StageMeta {
  sourceSignature: string
  name: string
  version: string
}

function canReuseStagedExtension(
  stagedDir: string,
  sourceDir: string,
  expectedSignature: string,
): StageMeta | null {
  const metaPath = path.join(stagedDir, '.stage-meta.json')
  if (!fs.existsSync(metaPath)) return null
  try {
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as Partial<StageMeta>
    if (
      meta.sourceSignature !== expectedSignature ||
      typeof meta.name !== 'string' ||
      typeof meta.version !== 'string'
    ) {
      return null
    }
    const requiredFiles = [
      'manifest.json',
      'background.js',
      'background_orig.js',
      'electron_shim.js',
      'host-wakeup.html',
      'host-wakeup.js',
    ]
    for (const file of requiredFiles) {
      if (!fs.existsSync(path.join(stagedDir, file))) {
        return null
      }
    }
    if (fs.existsSync(path.join(sourceDir, 'assets')) && !fs.existsSync(path.join(stagedDir, 'assets'))) {
      return null
    }
    return {
      sourceSignature: meta.sourceSignature,
      name: meta.name,
      version: meta.version,
    }
  } catch {
    return null
  }
}

export function stageTarouExtension(options: {
  sourceDir: string
  stagedDir: string
  bridgePort: number
  bridgeToken: string
  initialGameTabId: number
}): { name: string; version: string; stagedDir: string; reused?: boolean } {
  const check = validateTarouDir(options.sourceDir)
  if (!check.valid) {
    throw new Error(check.error ?? 'Invalid Tarou extension directory')
  }

  const sourceSignature = computeTarouSourceSignature(options.sourceDir)
  const reusableMeta = canReuseStagedExtension(options.stagedDir, options.sourceDir, sourceSignature)
  if (reusableMeta) {
    fs.writeFileSync(
      path.join(options.stagedDir, 'bridge-config.json'),
      JSON.stringify({
        port: options.bridgePort,
        token: options.bridgeToken,
        initialGameTabId: options.initialGameTabId,
      }),
      'utf8',
    )
    return {
      name: reusableMeta.name,
      version: reusableMeta.version,
      stagedDir: options.stagedDir,
      reused: true,
    }
  }

  cleanStagedDirectorySafely(options.stagedDir)
  fs.mkdirSync(options.stagedDir, { recursive: true })

  // Junction assets/ without copying thousands of files or modifying sourceDir
  const srcAssets = path.resolve(options.sourceDir, 'assets')
  const dstAssets = path.join(options.stagedDir, 'assets')
  if (fs.existsSync(srcAssets)) {
    fs.symlinkSync(srcAssets, dstAssets, process.platform === 'win32' ? 'junction' : 'dir')
  }

  // Copy content scripts & inject helper
  for (const fileName of REQUIRED_ROOT_SCRIPTS) {
    const srcFile = path.join(options.sourceDir, fileName)
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(options.stagedDir, fileName))
    }
  }

  // Stage background_orig.js + wrapper importing electron_shim.js first
  fs.copyFileSync(
    path.join(options.sourceDir, 'background.js'),
    path.join(options.stagedDir, 'background_orig.js'),
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'bridge-config.json'),
    JSON.stringify({
      port: options.bridgePort,
      token: options.bridgeToken,
      initialGameTabId: options.initialGameTabId,
    }),
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'host-wakeup.js'),
    [
      'try {',
      '  const p = chrome.runtime.connect({ name: "__tarou_host_wakeup__" });',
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
    }),
    'utf8',
  )
  fs.writeFileSync(
    path.join(options.stagedDir, 'background.js'),
    "import './electron_shim.js';\nimport './background_orig.js';\n",
    'utf8',
  )

  // Sanitize manifest permissions for Electron 34 + allow loopback bridge
  const rawManifest = JSON.parse(
    fs.readFileSync(path.join(options.sourceDir, 'manifest.json'), 'utf8'),
  ) as {
    name?: string
    version?: string
    permissions?: string[]
    host_permissions?: string[]
    [key: string]: unknown
  }

  rawManifest.permissions = (rawManifest.permissions ?? []).filter(
    (p) => !UNSUPPORTED_PERMISSIONS.has(p),
  )
  const hosts = new Set(rawManifest.host_permissions ?? [])
  hosts.add('http://127.0.0.1/*')
  rawManifest.host_permissions = Array.from(hosts)

  fs.writeFileSync(
    path.join(options.stagedDir, 'manifest.json'),
    JSON.stringify(rawManifest, null, 2),
    'utf8',
  )

  const srcViewsDir = path.join(options.sourceDir, 'src')
  if (fs.existsSync(srcViewsDir)) {
    copyViewsWithShim(srcViewsDir, path.join(options.stagedDir, 'src'))
  }

  const name = rawManifest.name ?? check.name ?? 'Tarou'
  const version = rawManifest.version ?? check.version ?? '0.0.0'
  fs.writeFileSync(
    path.join(options.stagedDir, '.stage-meta.json'),
    JSON.stringify({ sourceSignature, name, version }),
    'utf8',
  )

  return {
    name,
    version,
    stagedDir: options.stagedDir,
    reused: false,
  }
}

export class TarouExtensionHost {
  private readonly configPath: string
  private readonly stagedDir: string
  private readonly appRootDir: string
  private readonly bridge: ExtensionHostBridge
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private gameSession: Session | null = null
  private loadedExtension: Extension | null = null
  private wakePromise: Promise<void> | null = null
  private contextMenuFallbackTimer: NodeJS.Timeout | null = null
  private wakeWorkerTimer: NodeJS.Timeout | null = null
  private getLanguage: () => AppLanguage
  private config: PersistedHostConfig = { sourceDir: null, enabled: true, soundEnabled: false }
  private status: TarouHostStatus = {
    enabled: true,
    soundEnabled: false,
    loaded: false,
    sourceDir: null,
    sourceSource: 'not-found',
    extensionId: null,
    name: null,
    version: null,
    sidePanelUrl: null,
    badgeText: '',
    error: null,
  }
  private onStatusChange?: (status: TarouHostStatus) => void
  private reloadChain: Promise<TarouHostStatus> = Promise.resolve({ ...this.status })

  constructor(options: {
    userDataDir: string
    appRootDir: string
    bridge: ExtensionHostBridge
    getLanguage?: () => AppLanguage
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.onCorruptStorage = options.onCorruptStorage
    this.configPath = path.join(options.userDataDir, 'tarou-host.json')
    this.stagedDir = path.join(options.userDataDir, 'tarou-staged')
    this.appRootDir = options.appRootDir
    this.bridge = options.bridge
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadConfig()
    this.status.soundEnabled = this.isSoundEnabled()
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  private t(key: string): string {
    return translate(this.getLanguage(), key)
  }

  private clearPendingTimers(): void {
    if (this.contextMenuFallbackTimer) {
      clearTimeout(this.contextMenuFallbackTimer)
      this.contextMenuFallbackTimer = null
    }
    if (this.wakeWorkerTimer) {
      clearTimeout(this.wakeWorkerTimer)
      this.wakeWorkerTimer = null
    }
  }

  setOnStatusChange(cb: (status: TarouHostStatus) => void): void {
    this.onStatusChange = cb
  }

  setBadgeText(badgeText: string): void {
    if (this.status.badgeText === badgeText) return
    this.status = { ...this.status, badgeText }
    this.onStatusChange?.(this.getStatus())
  }

  saveContextMenuItems(items: TarouContextMenuItem[]): void {
    if (!this.status.loaded || !this.config.enabled) return
    this.config.contextMenus = items.map((item) => ({
      id: item.id,
      title: item.title,
      contexts: [...item.contexts],
    }))
    this.saveConfig()
  }

  isSoundEnabled(): boolean {
    return Boolean(this.config.soundEnabled)
  }

  setSoundEnabled(enabled: boolean): TarouHostStatus {
    const next = Boolean(enabled)
    if (this.isSoundEnabled() === next && this.status.soundEnabled === next) {
      return this.getStatus()
    }
    this.config.soundEnabled = next
    this.saveConfig()
    this.status = { ...this.status, soundEnabled: next }
    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  getStatus(): TarouHostStatus {
    return { ...this.status }
  }

  async init(gameSession: Session, initialGameTabId: number): Promise<TarouHostStatus> {
    this.gameSession = gameSession
    return this.loadOrReload(initialGameTabId)
  }

  async setEnabled(enabled: boolean, initialGameTabId: number): Promise<TarouHostStatus> {
    this.config.enabled = Boolean(enabled)
    this.saveConfig()
    return this.loadOrReload(initialGameTabId)
  }

  async setSourceDir(dir: string, initialGameTabId: number): Promise<TarouHostStatus> {
    const check = validateTarouDir(dir, this.getLanguage())
    if (!check.valid) {
      this.status = {
        ...this.status,
        error: check.error ?? this.t('tarou.errInvalidDir'),
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }
    this.config.sourceDir = path.resolve(dir)
    this.config.enabled = true
    this.saveConfig()
    return this.loadOrReload(initialGameTabId)
  }

  async reload(initialGameTabId: number): Promise<TarouHostStatus> {
    return this.loadOrReload(initialGameTabId)
  }

  async resetConfig(initialGameTabId: number): Promise<TarouHostStatus> {
    this.clearPendingTimers()
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error during reset
      }
      this.loadedExtension = null
    }
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)

    cleanStagedDirectorySafely(this.stagedDir)
    this.config = { sourceDir: null, enabled: false, soundEnabled: false }
    try {
      if (fs.existsSync(this.configPath)) {
        fs.rmSync(this.configPath, { force: true })
      }
    } catch {
      this.saveConfig()
    }
    this.status = {
      enabled: false,
      soundEnabled: false,
      loaded: false,
      sourceDir: null,
      sourceSource: 'not-found',
      extensionId: null,
      name: null,
      version: null,
      sidePanelUrl: null,
      badgeText: '',
      error: null,
    }
    this.onStatusChange?.(this.getStatus())
    void initialGameTabId
    return this.getStatus()
  }

  dispose(): void {
    this.clearPendingTimers()
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error during shutdown
      }
    }
    this.loadedExtension = null
    this.gameSession = null
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)
  }

  private loadOrReload(initialGameTabId: number): Promise<TarouHostStatus> {
    const run = this.reloadChain.then(() => this.loadOrReloadSerialized(initialGameTabId))
    this.reloadChain = run.catch(() => this.getStatus())
    return run
  }

  private async loadOrReloadSerialized(initialGameTabId: number): Promise<TarouHostStatus> {
    this.clearPendingTimers()
    if (!this.gameSession) {
      return this.getStatus()
    }

    if (this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error
      }
      this.loadedExtension = null
    }
    this.bridge.setWakeExtensionWorker(null)
    this.bridge.closeAllPopups()
    this.bridge.clearExtensionRegistrationState()
    this.bridge.setExtensionMeta(null)

    const discovered = await discoverTarouSourceDirAsync({
      persistedDir: this.config.sourceDir,
      envDir: process.env.TAROU_EXTENSION_DIR,
      appRootDir: this.appRootDir,
    })

    if (!this.gameSession) {
      return this.getStatus()
    }

    if (!this.config.enabled) {
      this.status = {
        enabled: false,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: null,
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    if (!discovered.path) {
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: null,
        sourceSource: 'not-found',
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: this.t('tarou.errAutoDetectFailed'),
      }
      this.onStatusChange?.(this.getStatus())
      return this.getStatus()
    }

    try {
      const staged = stageTarouExtension({
        sourceDir: discovered.path,
        stagedDir: this.stagedDir,
        bridgePort: this.bridge.getPort(),
        bridgeToken: this.bridge.getToken(),
        initialGameTabId,
      })

      let ext = await this.gameSession.extensions.loadExtension(staged.stagedDir, {
        allowFileAccess: true,
      })
      if (!this.gameSession) {
        return this.getStatus()
      }
      if (this.config.shimVersion !== TAROU_SHIM_VERSION) {
        // Purge legacy Service Worker ScriptCache holding hardcoded port/token while keeping chrome.storage.local intact
        try {
          this.gameSession.extensions.removeExtension(ext.id)
        } catch {
          // Ignore removal error during one-time shim migration
        }
        ext = await this.gameSession.extensions.loadExtension(staged.stagedDir, {
          allowFileAccess: true,
        })
        if (!this.gameSession) {
          return this.getStatus()
        }
        this.config.shimVersion = TAROU_SHIM_VERSION
        this.saveConfig()
      }
      this.loadedExtension = ext
      this.bridge.setExtensionMeta(ext.url, {
        extensionDir: staged.stagedDir,
        extensionName: ext.name || staged.name,
      })
      this.bridge.setWakeExtensionWorker(() => this.wakeServiceWorker())

      const sidePanelUrl = `${ext.url}src/views/sidePanel/main.html`
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: true,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: ext.id,
        name: ext.name || staged.name,
        version: ext.version || staged.version,
        sidePanelUrl,
        badgeText: '',
        error: null,
      }

      if (Array.isArray(this.config.contextMenus) && this.config.contextMenus.length > 0) {
        this.bridge.restoreContextMenuItems(this.config.contextMenus)
      } else if ((ext.name || staged.name).toLowerCase().includes('tarou')) {
        // Already-installed extensions do not re-emit chrome.runtime.onInstalled across restarts;
        // allow a brief window for fresh-install SW registration, then fall back to Tarou defaults.
        this.contextMenuFallbackTimer = setTimeout(() => {
          this.contextMenuFallbackTimer = null
          if (this.status.loaded && this.bridge.getContextMenuItems().length === 0) {
            const defaults = getDefaultTarouContextMenus(this.getLanguage())
            this.bridge.restoreContextMenuItems(defaults)
            this.saveContextMenuItems(defaults)
          }
        }, 700)
      }

      this.wakeWorkerTimer = setTimeout(() => {
        this.wakeWorkerTimer = null
        if (this.status.loaded && !this.bridge.hasBackgroundWorkerClient()) {
          void this.wakeServiceWorker().catch(() => {})
        }
      }, 400)
    } catch (err) {
      this.status = {
        enabled: true,
        soundEnabled: this.isSoundEnabled(),
        loaded: false,
        sourceDir: discovered.path,
        sourceSource: discovered.source,
        extensionId: null,
        name: null,
        version: null,
        sidePanelUrl: null,
        badgeText: '',
        error: err instanceof Error ? err.message : String(err),
      }
    }

    this.onStatusChange?.(this.getStatus())
    return this.getStatus()
  }

  async wakeServiceWorker(): Promise<void> {
    if (!this.gameSession || !this.loadedExtension || !this.status.loaded) return
    if (this.bridge.hasBackgroundWorkerClient()) return
    if (this.wakePromise) return this.wakePromise

    const session = this.gameSession
    const wakeupUrl = `${this.loadedExtension.url}host-wakeup.html`

    const p = (async () => {
      const wakeWin = new BrowserWindow({
        show: false,
        width: 16,
        height: 16,
        webPreferences: {
          session,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      try {
        await wakeWin.loadURL(wakeupUrl).catch(() => {})
        await this.bridge.waitForBackgroundWorkerClient(1500)
      } finally {
        if (!wakeWin.isDestroyed()) {
          wakeWin.destroy()
        }
      }
    })().finally(() => {
      if (this.wakePromise === p) {
        this.wakePromise = null
      }
    })

    this.wakePromise = p
    return p
  }

  private loadConfig(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedHostConfig>>(this.configPath, {
      isValid: isPlainJsonObject,
    })
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      return
    }
    if (result.status !== 'ok') return
    try {
      const parsed = result.value
      if (typeof parsed.sourceDir === 'string') {
        this.config.sourceDir = parsed.sourceDir
      }
      if (typeof parsed.enabled === 'boolean') {
        this.config.enabled = parsed.enabled
      }
      if (typeof parsed.soundEnabled === 'boolean') {
        this.config.soundEnabled = parsed.soundEnabled
      }
      if (typeof parsed.shimVersion === 'number' && Number.isInteger(parsed.shimVersion)) {
        this.config.shimVersion = parsed.shimVersion
      }
      if (Array.isArray(parsed.contextMenus)) {
        this.config.contextMenus = parsed.contextMenus.filter(
          (item): item is TarouContextMenuItem =>
            Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string',
        )
      }
    } catch {
      // Ignore corrupt config
    }
  }

  private saveConfig(): void {
    try {
      writeJsonAtomicSync(this.configPath, this.config)
    } catch {
      // Ignore write error
    }
  }
}
