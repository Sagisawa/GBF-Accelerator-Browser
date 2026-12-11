import fs from 'node:fs'
import path from 'node:path'

export const EXTENSION_SHIM_VERSION = 11
export const DEFAULT_WAKEUP_PORT_NAME = '__ext_host_wakeup__'

/** Port names the injected shim must never surface to extension listeners. */
export const LEGACY_WAKEUP_PORT_NAMES = ['__ext_host_wakeup__', '__tarou_host_wakeup__'] as const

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
  const legacyPortsJson = JSON.stringify(LEGACY_WAKEUP_PORT_NAMES)

  return `(() => {
  const FALLBACK_PORT = ${params.bridgePort};
  const FALLBACK_TOKEN = ${tokenJson};
  const FALLBACK_GAME_TAB_ID = ${initialTabJson};
  const WAKEUP_PORT_NAME = ${wakeupPortJson};
  const INTERCEPT_SCRIPTING_API = ${interceptScriptingJson};
  const LEGACY_WAKEUP_PORT_NAMES = ${legacyPortsJson};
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
          if (port && (port.name === WAKEUP_PORT_NAME || LEGACY_WAKEUP_PORT_NAMES.indexOf(port.name) !== -1)) {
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

export function injectShimIntoHtml(html: string): string {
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

export function getServiceWorkerWrapperPaths(serviceWorkerRel: string): {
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

export function writeBridgeConfigFile(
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
