import type { UserscriptItem } from '@shared/userscripts'
import { hasFineGrainedUrlRules } from './metadata'

export interface UserscriptRequireSource {
  url: string
  code: string
}

export function buildBackgroundScript(
  relayPort: number,
  relayToken: string,
  storageOptions?: {
    scriptStorageGenerations?: Record<string, number>
    validStorageKeys?: string[]
  },
): string {
  return `(() => {
  const STORAGE_PREFIX = 'us_gm:';
  const SCRIPT_STORAGE_GENS = ${JSON.stringify(storageOptions?.scriptStorageGenerations ?? {})};
  const VALID_STORAGE_KEYS = ${storageOptions?.validStorageKeys ? JSON.stringify(storageOptions.validStorageKeys) : 'null'};
  const RELAY_PORT = ${relayPort};
  const RELAY_TOKEN = ${JSON.stringify(relayToken)};
  const BLOCKED_HOST_RE = /^(localhost|127\\.\\d+\\.\\d+\\.\\d+|0\\.0\\.0\\.0|\\[::1\\]|::1)$/i;

  function getStorageKey(scriptId) {
    const id = String(scriptId || '');
    const gen = Number(SCRIPT_STORAGE_GENS[id] || 0);
    return STORAGE_PREFIX + id + (gen > 0 ? ':g' + gen : '');
  }

  if (Array.isArray(VALID_STORAGE_KEYS) && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    try {
      const validSet = new Set(VALID_STORAGE_KEYS);
      chrome.storage.local.get(null, (all) => {
        if (chrome.runtime.lastError || !all || typeof all !== 'object') return;
        const staleKeys = Object.keys(all).filter((k) => k.startsWith(STORAGE_PREFIX) && !validSet.has(k));
        if (staleKeys.length > 0) {
          chrome.storage.local.remove(staleKeys, () => {
            void chrome.runtime.lastError;
          });
        }
      });
    } catch {}
  }

  function isSafeExternalHttpUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''));
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return false;
      }
      if (BLOCKED_HOST_RE.test(parsed.hostname)) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }

  const activeControllers = new Map();
  const menuPorts = new Map();
  let menuWs = null;
  let menuWsConnected = false;
  let menuWsReconnectTimer = null;
  let menuWsPingTimer = null;

  function countTotalMenus() {
    let total = 0;
    for (const entry of menuPorts.values()) {
      total += entry.menus.size;
    }
    return total;
  }

  function sendMenuWsJson(payload) {
    if (menuWs && menuWs.readyState === 1) {
      try {
        menuWs.send(JSON.stringify(payload));
        return true;
      } catch {}
    }
    return false;
  }

  function syncAllMenusOverWs() {
    const pages = [];
    for (const [pageId, entry] of menuPorts.entries()) {
      if (entry.menus.size > 0) {
        pages.push({ pageId, menus: Array.from(entry.menus.values()) });
      }
    }
    sendMenuWsJson({ type: 'menu.syncAll', pages });
  }

  function closeMenuWs() {
    if (menuWsReconnectTimer) {
      clearTimeout(menuWsReconnectTimer);
      menuWsReconnectTimer = null;
    }
    if (menuWsPingTimer) {
      clearInterval(menuWsPingTimer);
      menuWsPingTimer = null;
    }
    const ws = menuWs;
    menuWs = null;
    menuWsConnected = false;
    if (ws) {
      try { ws.close(1000, 'idle'); } catch {}
    }
  }

  function ensureMenuWs() {
    if (!(RELAY_PORT > 0 && RELAY_TOKEN) || countTotalMenus() === 0) return;
    if (menuWs && (menuWs.readyState === 0 || menuWs.readyState === 1)) return;
    if (menuWsReconnectTimer) {
      clearTimeout(menuWsReconnectTimer);
      menuWsReconnectTimer = null;
    }
    try {
      const ws = new WebSocket(
        'ws://127.0.0.1:' + RELAY_PORT + '/menu-ws?token=' + encodeURIComponent(RELAY_TOKEN),
      );
      menuWs = ws;
      ws.addEventListener('open', () => {
        if (menuWs !== ws) return;
        menuWsConnected = true;
        if (countTotalMenus() === 0) {
          closeMenuWs();
          return;
        }
        syncAllMenusOverWs();
        if (menuWsPingTimer) clearInterval(menuWsPingTimer);
        menuWsPingTimer = setInterval(() => {
          if (countTotalMenus() === 0) {
            closeMenuWs();
            return;
          }
          sendMenuWsJson({ type: 'menu.ping' });
        }, 20000);
      });
      ws.addEventListener('message', (event) => {
        if (menuWs !== ws || typeof event.data !== 'string') return;
        let msg;
        try {
          msg = JSON.parse(event.data);
        } catch {
          return;
        }
        if (msg && msg.type === 'menu.invoke') {
          const target = menuPorts.get(String(msg.pageId || ''));
          if (target && target.port) {
            try {
              target.port.postMessage({
                type: 'menu.invoke',
                scriptId: msg.scriptId,
                menuId: msg.menuId,
              });
            } catch {}
          }
        }
      });
      const handleClose = () => {
        if (menuWs !== ws) return;
        menuWs = null;
        menuWsConnected = false;
        if (menuWsPingTimer) {
          clearInterval(menuWsPingTimer);
          menuWsPingTimer = null;
        }
        if (countTotalMenus() > 0 && !menuWsReconnectTimer) {
          menuWsReconnectTimer = setTimeout(() => {
            menuWsReconnectTimer = null;
            ensureMenuWs();
          }, 500);
        }
      };
      ws.addEventListener('close', handleClose);
      ws.addEventListener('error', handleClose);
    } catch {
      menuWs = null;
      menuWsConnected = false;
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    if (!port || typeof port.name !== 'string' || !port.name.startsWith('gbf-us-menu:')) return;
    const pageId = port.name.slice('gbf-us-menu:'.length);
    if (!pageId) return;

    const pageEntry = { port, menus: new Map() };
    menuPorts.set(pageId, pageEntry);

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'menu.register' && msg.item && typeof msg.item === 'object') {
        const key = String(msg.item.scriptId || '') + '\\0' + String(msg.item.menuId || '');
        pageEntry.menus.set(key, {
          scriptId: String(msg.item.scriptId || ''),
          scriptName: String(msg.item.scriptName || ''),
          pageId,
          menuId: String(msg.item.menuId || ''),
          caption: String(msg.item.caption || ''),
          title: String(msg.item.title || ''),
          accessKey: String(msg.item.accessKey || ''),
        });
        if (menuWsConnected) {
          sendMenuWsJson({ type: 'menu.register', pageId, item: pageEntry.menus.get(key) });
        } else {
          ensureMenuWs();
        }
      } else if (msg.type === 'menu.unregister') {
        const key = String(msg.scriptId || '') + '\\0' + String(msg.menuId || '');
        pageEntry.menus.delete(key);
        if (menuWsConnected) {
          sendMenuWsJson({
            type: 'menu.unregister',
            pageId,
            scriptId: String(msg.scriptId || ''),
            menuId: String(msg.menuId || ''),
          });
        }
        if (countTotalMenus() === 0) closeMenuWs();
      } else if (msg.type === 'menu.clearPage') {
        pageEntry.menus.clear();
        if (menuWsConnected) {
          sendMenuWsJson({ type: 'menu.clearPage', pageId });
        }
        if (countTotalMenus() === 0) closeMenuWs();
      }
    });

    port.onDisconnect.addListener(() => {
      if (menuPorts.get(pageId) === pageEntry) {
        menuPorts.delete(pageId);
        if (menuWsConnected) {
          sendMenuWsJson({ type: 'menu.clearPage', pageId });
        }
        if (countTotalMenus() === 0) closeMenuWs();
      }
    });
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;

    if (message.type === 'gm.storage.getAll') {
      const key = getStorageKey(message.scriptId);
      chrome.storage.local.get([key], (res) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
          return;
        }
        sendResponse({ ok: true, data: res[key] && typeof res[key] === 'object' ? res[key] : {} });
      });
      return true;
    }

    if (message.type === 'gm.storage.set') {
      const key = getStorageKey(message.scriptId);
      chrome.storage.local.get([key], (res) => {
        const current = res[key] && typeof res[key] === 'object' ? { ...res[key] } : {};
        current[String(message.name)] = message.value;
        chrome.storage.local.set({ [key]: current }, () => {
          sendResponse({ ok: !chrome.runtime.lastError });
        });
      });
      return true;
    }

    if (message.type === 'gm.storage.delete') {
      const key = getStorageKey(message.scriptId);
      chrome.storage.local.get([key], (res) => {
        const current = res[key] && typeof res[key] === 'object' ? { ...res[key] } : {};
        delete current[String(message.name)];
        chrome.storage.local.set({ [key]: current }, () => {
          sendResponse({ ok: !chrome.runtime.lastError });
        });
      });
      return true;
    }

    if (message.type === 'gm.xhr.abort') {
      const ctrl = activeControllers.get(String(message.reqId || ''));
      if (ctrl) {
        activeControllers.delete(String(message.reqId || ''));
        try { ctrl.abort(); } catch {}
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'gm.xhr') {
      const details = message.details || {};
      const reqId = String(message.reqId || '');
      if (!isSafeExternalHttpUrl(details.url)) {
        sendResponse({ ok: false, error: 'Blocked or unsupported URL' });
        return false;
      }

      const controller = new AbortController();
      if (reqId) activeControllers.set(reqId, controller);

      let timeoutId = null;
      const timeoutMs = typeof details.timeout === 'number' && details.timeout > 0 ? details.timeout : 0;
      let timedOut = false;
      if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          timedOut = true;
          try { controller.abort(); } catch {}
        }, timeoutMs);
      }

      if (RELAY_PORT > 0 && RELAY_TOKEN) {
        fetch('http://127.0.0.1:' + RELAY_PORT + '/fetch', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Userscript-Token': RELAY_TOKEN,
          },
          body: JSON.stringify({
            url: details.url,
            method: details.method,
            headers: details.headers,
            data: details.data,
            dataBase64: details.dataBase64,
            dataMimeType: details.dataMimeType,
            formData: details.formData,
            timeout: details.timeout,
            responseType: details.responseType,
            anonymous: Boolean(details.anonymous),
          }),
          signal: controller.signal,
        })
          .then(async (resp) => {
            const payload = await resp.json();
            if (!payload || !payload.ok) {
              sendResponse({
                ok: false,
                timedOut: Boolean(payload && payload.timedOut) || timedOut,
                error: (payload && payload.error) || ('Relay HTTP ' + resp.status),
              });
              return;
            }
            sendResponse({ ok: true, result: payload.result });
          })
          .catch((err) => {
            sendResponse({
              ok: false,
              timedOut,
              error: err && err.message ? err.message : String(err),
            });
          })
          .finally(() => {
            if (timeoutId) clearTimeout(timeoutId);
            if (reqId) activeControllers.delete(reqId);
          });
        return true;
      }

      const init = {
        method: typeof details.method === 'string' && details.method ? details.method.toUpperCase() : 'GET',
        signal: controller.signal,
        credentials: details.anonymous ? 'omit' : 'include',
      };
      const cleanHeaders = details.headers && typeof details.headers === 'object' ? { ...details.headers } : null;
      const canHaveBody = init.method !== 'GET' && init.method !== 'HEAD';
      if (canHaveBody && Array.isArray(details.formData)) {
        const fd = new FormData();
        for (const entry of details.formData) {
          if (!entry || typeof entry !== 'object' || typeof entry.name !== 'string' || !entry.name) continue;
          if (entry.kind === 'blob' && typeof entry.base64 === 'string') {
            const bin = atob(entry.base64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            fd.append(entry.name, new Blob([bytes], { type: entry.type || 'application/octet-stream' }), entry.filename || 'blob');
          } else {
            fd.append(entry.name, entry.value !== undefined && entry.value !== null ? String(entry.value) : '');
          }
        }
        if (cleanHeaders) {
          for (const k of Object.keys(cleanHeaders)) {
            if (k.toLowerCase() === 'content-type') delete cleanHeaders[k];
          }
        }
        init.body = fd;
      } else if (canHaveBody && typeof details.dataBase64 === 'string') {
        const bin = atob(details.dataBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        init.body = bytes;
      } else if (canHaveBody && details.data !== undefined && details.data !== null) {
        init.body = String(details.data);
      }
      if (cleanHeaders && Object.keys(cleanHeaders).length > 0) {
        init.headers = cleanHeaders;
      }

      fetch(details.url, init)
        .then(async (resp) => {
          const headerLines = [];
          resp.headers.forEach((value, name) => {
            headerLines.push(name + ': ' + value);
          });
          const responseHeaders = headerLines.join('\\r\\n');
          const responseType = typeof details.responseType === 'string' ? details.responseType.toLowerCase() : 'text';

          let responseText = '';
          let responseBase64 = null;
          if (responseType === 'arraybuffer' || responseType === 'blob') {
            const buf = await resp.arrayBuffer();
            responseBase64 = arrayBufferToBase64(buf);
          } else {
            responseText = await resp.text();
          }

          sendResponse({
            ok: true,
            result: {
              finalUrl: resp.url || details.url,
              status: resp.status,
              statusText: resp.statusText || '',
              responseHeaders,
              responseText,
              responseBase64,
              mimeType: resp.headers.get('content-type') || '',
              responseType,
            },
          });
        })
        .catch((err) => {
          sendResponse({
            ok: false,
            timedOut,
            error: err && err.message ? err.message : String(err),
          });
        })
        .finally(() => {
          if (timeoutId) clearTimeout(timeoutId);
          if (reqId) activeControllers.delete(reqId);
        });

      return true;
    }

    return false;
  });
})();
`
}

export function buildIsolatedBridgeScript(reqEvent: string, resEvent: string): string {
  return `(() => {
  const REQ_EVENT = ${JSON.stringify(reqEvent)};
  const RES_EVENT = ${JSON.stringify(resEvent)};
  const PAGE_ID = (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
    ? crypto.randomUUID()
    : ('page-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));

  const activeMenus = new Map();
  let menuPort = null;
  let reconnectTimer = null;
  let pageUnloading = false;

  function connectMenuPort() {
    if (pageUnloading || menuPort || activeMenus.size === 0) return menuPort;
    try {
      const port = chrome.runtime.connect({ name: 'gbf-us-menu:' + PAGE_ID });
      menuPort = port;
      port.onMessage.addListener((msg) => {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'menu.invoke') {
          window.dispatchEvent(new CustomEvent(RES_EVENT, {
            detail: JSON.stringify({
              type: 'gm.menu.invoke',
              scriptId: msg.scriptId,
              menuId: msg.menuId,
            }),
          }));
        }
      });
      port.onDisconnect.addListener(() => {
        if (menuPort === port) menuPort = null;
        if (!pageUnloading && activeMenus.size > 0 && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            const reconnected = connectMenuPort();
            if (reconnected) {
              for (const item of activeMenus.values()) {
                try { reconnected.postMessage({ type: 'menu.register', pageId: PAGE_ID, item }); } catch {}
              }
            }
          }, 500);
        }
      });
      return port;
    } catch {
      menuPort = null;
      return null;
    }
  }

  function disconnectMenuPort() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    const port = menuPort;
    menuPort = null;
    if (port) {
      try { port.postMessage({ type: 'menu.clearPage', pageId: PAGE_ID }); } catch {}
      try { port.disconnect(); } catch {}
    }
  }

  window.addEventListener('pagehide', () => {
    pageUnloading = true;
    disconnectMenuPort();
  });

  window.addEventListener('pageshow', (event) => {
    if (pageUnloading) {
      pageUnloading = false;
    }
    if (event && event.persisted && activeMenus.size > 0) {
      const port = connectMenuPort();
      if (port) {
        for (const item of activeMenus.values()) {
          try { port.postMessage({ type: 'menu.register', pageId: PAGE_ID, item }); } catch {}
        }
      }
    }
  });

  window.addEventListener(REQ_EVENT, (event) => {
    if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
    let payload;
    try {
      payload = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!payload || typeof payload !== 'object' || !payload.message) return;

    const msg = payload.message;
    if (msg.type === 'gm.menu.register') {
      const key = String(msg.scriptId || '') + '\\0' + String(msg.menuId || '');
      const item = {
        scriptId: String(msg.scriptId || ''),
        scriptName: String(msg.scriptName || ''),
        menuId: String(msg.menuId || ''),
        caption: String(msg.caption || ''),
        title: String(msg.title || ''),
        accessKey: String(msg.accessKey || ''),
      };
      activeMenus.set(key, item);
      const port = connectMenuPort();
      if (port) {
        try { port.postMessage({ type: 'menu.register', pageId: PAGE_ID, item }); } catch {}
      }
      return;
    }
    if (msg.type === 'gm.menu.unregister') {
      const key = String(msg.scriptId || '') + '\\0' + String(msg.menuId || '');
      activeMenus.delete(key);
      if (menuPort) {
        try {
          menuPort.postMessage({
            type: 'menu.unregister',
            pageId: PAGE_ID,
            scriptId: String(msg.scriptId || ''),
            menuId: String(msg.menuId || ''),
          });
        } catch {}
      }
      if (activeMenus.size === 0) {
        disconnectMenuPort();
      }
      return;
    }

    if (typeof payload.rpcId !== 'string') return;

    chrome.runtime.sendMessage(msg, (response) => {
      const err = chrome.runtime.lastError ? chrome.runtime.lastError.message : null;
      const reply = {
        rpcId: payload.rpcId,
        response: err ? { ok: false, error: err } : (response || { ok: false, error: 'Empty response' }),
      };
      window.dispatchEvent(new CustomEvent(RES_EVENT, { detail: JSON.stringify(reply) }));
    });
  });
})();
`
}

export function buildUserscriptRunner(params: {
  item: UserscriptItem
  sourceText: string
  requireSources?: UserscriptRequireSource[]
  reqEvent: string
  resEvent: string
}): string {
  const { item, sourceText, requireSources = [], reqEvent, resEvent } = params
  const scriptIdJson = JSON.stringify(item.id)
  const storageGen = Math.max(0, Math.floor(item.storageGeneration ?? 0))
  const fineGrainedUrlRules = hasFineGrainedUrlRules(item.meta)
  const hasSandboxGrants = item.meta.grants.some((g) => g !== 'none')
  const requiresBlock = requireSources
    .map(
      (req, idx) =>
        `/* @require [${idx}] ${req.url.replace(/\*\//g, '* /')} */\n${req.code}\n;`,
    )
    .join('\n')
  const combinedSourceBody =
    requiresBlock.length > 0
      ? hasSandboxGrants
        ? `with (__usRequireScope) {\n__usUmdGuard.enter();\n${requiresBlock}\n__usUmdGuard.exit();\n${sourceText}\n}`
        : `${requiresBlock}\n${sourceText}`
      : sourceText
  const metaJson = JSON.stringify({
    name: item.meta.name,
    version: item.meta.version,
    description: item.meta.description,
    author: item.meta.author,
    namespace: item.meta.namespace,
    matches: item.meta.matches,
    includes: item.meta.includes,
    excludes: item.meta.excludes,
    grants: item.meta.grants,
    connects: item.meta.connects,
    'run-at': item.meta.runAt,
  })

  return `(() => {
  const SCRIPT_ID = ${scriptIdJson};
  const STORAGE_GEN = ${JSON.stringify(storageGen)};
  const REQ_EVENT = ${JSON.stringify(reqEvent)};
  const RES_EVENT = ${JSON.stringify(resEvent)};
  const STORAGE_KEY = '__gbf_us_gm_' + SCRIPT_ID + (STORAGE_GEN > 0 ? '_g' + STORAGE_GEN : '');
  const SCRIPT_META = ${metaJson};
  const HAS_SANDBOX_GRANTS = ${JSON.stringify(hasSandboxGrants)};
  const rawWindow = window;
  const rawGlobalThis = typeof globalThis !== 'undefined' ? globalThis : window;

  const pendingRpcs = new Map();
  let rpcCounter = 0;
  const menuRegistry = new Map();
  let menuSeq = 0;

  window.addEventListener(RES_EVENT, (event) => {
    if (!(event instanceof CustomEvent) || typeof event.detail !== 'string') return;
    let reply;
    try {
      reply = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (!reply || typeof reply !== 'object') return;
    if (reply.type === 'gm.menu.invoke' && reply.scriptId === SCRIPT_ID) {
      const entry = menuRegistry.get(String(reply.menuId || ''));
      if (entry && typeof entry.callback === 'function') {
        try {
          const clickEvt = typeof MouseEvent === 'function' ? new MouseEvent('click') : undefined;
          entry.callback(clickEvt);
        } catch (err) {
          console.error('[Userscript:' + SCRIPT_META.name + ']', err);
        }
      }
      return;
    }
    if (typeof reply.rpcId !== 'string') return;
    const resolve = pendingRpcs.get(reply.rpcId);
    if (resolve) {
      pendingRpcs.delete(reply.rpcId);
      resolve(reply.response);
    }
  });

  function postBridgeNotice(message) {
    window.dispatchEvent(new CustomEvent(REQ_EVENT, {
      detail: JSON.stringify({ message }),
    }));
  }

  function sendBridgeRpc(message) {
    return new Promise((resolve) => {
      rpcCounter += 1;
      const rpcId = SCRIPT_ID + ':' + rpcCounter;
      pendingRpcs.set(rpcId, resolve);
      window.dispatchEvent(new CustomEvent(REQ_EVENT, {
        detail: JSON.stringify({ rpcId, message }),
      }));
    });
  }

  if (STORAGE_GEN > 0) {
    try {
      const legacyKey = '__gbf_us_gm_' + SCRIPT_ID;
      const genPrefix = legacyKey + '_g';
      const staleLocalKeys = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && k !== STORAGE_KEY && (k === legacyKey || k.startsWith(genPrefix))) {
          staleLocalKeys.push(k);
        }
      }
      for (let i = 0; i < staleLocalKeys.length; i++) {
        window.localStorage.removeItem(staleLocalKeys[i]);
      }
    } catch {}
  }

  let memStore = {};
  try {
    const cached = window.localStorage.getItem(STORAGE_KEY);
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        memStore = parsed;
      }
    }
  } catch {}

  const valueListeners = new Map();
  let listenerSeq = 0;

  function persistLocalCache() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(memStore));
    } catch {}
  }

  function notifyValueListeners(name, oldValue, newValue, remote) {
    for (const entry of valueListeners.values()) {
      if (entry.name === name) {
        try {
          entry.cb(name, oldValue, newValue, remote);
        } catch (err) {
          console.error('[Userscript:' + SCRIPT_META.name + ']', err);
        }
      }
    }
  }

  void sendBridgeRpc({ type: 'gm.storage.getAll', scriptId: SCRIPT_ID }).then((res) => {
    if (!res || !res.ok || !res.data || typeof res.data !== 'object') return;
    let changed = false;
    for (const [k, v] of Object.entries(res.data)) {
      if (!(k in memStore)) {
        memStore[k] = v;
        changed = true;
      }
    }
    if (changed) persistLocalCache();
  });

  function GM_getValue(name, defaultValue) {
    const key = String(name);
    return Object.prototype.hasOwnProperty.call(memStore, key) ? memStore[key] : defaultValue;
  }

  function GM_setValue(name, value) {
    const key = String(name);
    const prev = memStore[key];
    memStore[key] = value;
    persistLocalCache();
    notifyValueListeners(key, prev, value, false);
    void sendBridgeRpc({ type: 'gm.storage.set', scriptId: SCRIPT_ID, name: key, value });
  }

  function GM_deleteValue(name) {
    const key = String(name);
    const prev = memStore[key];
    delete memStore[key];
    persistLocalCache();
    notifyValueListeners(key, prev, undefined, false);
    void sendBridgeRpc({ type: 'gm.storage.delete', scriptId: SCRIPT_ID, name: key });
  }

  function GM_listValues() {
    return Object.keys(memStore);
  }

  function GM_addValueChangeListener(name, cb) {
    if (typeof cb !== 'function') return 0;
    listenerSeq += 1;
    valueListeners.set(listenerSeq, { name: String(name), cb });
    return listenerSeq;
  }

  function GM_removeValueChangeListener(id) {
    valueListeners.delete(id);
  }

  function GM_addStyle(css) {
    const style = document.createElement('style');
    style.textContent = String(css || '');
    const target = document.head || document.documentElement;
    if (target) target.appendChild(style);
    return style;
  }

  const HEAD_PREFERRED_TAGS = new Set(['style', 'link', 'meta', 'base', 'title', 'script']);
  function GM_addElement(arg1, arg2, arg3) {
    let parentNode = null;
    let tagName;
    let attributes;
    if (typeof arg1 === 'string') {
      tagName = arg1;
      attributes = arg2;
    } else {
      parentNode = arg1;
      tagName = arg2;
      attributes = arg3;
    }
    if (typeof tagName !== 'string' || !tagName.trim()) {
      throw new TypeError('GM_addElement requires a valid tag name');
    }
    const cleanTag = tagName.trim();
    const el = document.createElement(cleanTag);
    if (attributes && typeof attributes === 'object') {
      for (const [attrKey, attrVal] of Object.entries(attributes)) {
        if (attrVal === undefined || attrVal === null) continue;
        if (attrKey === 'textContent') {
          el.textContent = String(attrVal);
        } else {
          el.setAttribute(attrKey, String(attrVal));
        }
      }
    }
    const targetParent =
      parentNode && typeof parentNode.appendChild === 'function'
        ? parentNode
        : HEAD_PREFERRED_TAGS.has(cleanTag.toLowerCase())
          ? (document.head || document.documentElement || document.body)
          : (document.body || document.head || document.documentElement);
    if (targetParent && typeof targetParent.appendChild === 'function') {
      targetParent.appendChild(el);
    }
    return el;
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function uint8ArrayToBase64(bytes) {
    const chunkSize = 0x8000;
    const chunks = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      chunks.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
    }
    return btoa(chunks.join(''));
  }

  function serializeRequestBody(rawBody) {
    if (rawBody === undefined || rawBody === null) {
      return { sync: true, payload: {} };
    }
    if (typeof rawBody === 'string') {
      return { sync: true, payload: { data: rawBody } };
    }
    if (typeof URLSearchParams !== 'undefined' && rawBody instanceof URLSearchParams) {
      return { sync: true, payload: { data: rawBody.toString() } };
    }
    if (typeof ArrayBuffer !== 'undefined' && rawBody instanceof ArrayBuffer) {
      return { sync: true, payload: { dataBase64: uint8ArrayToBase64(new Uint8Array(rawBody)) } };
    }
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(rawBody)) {
      return {
        sync: true,
        payload: {
          dataBase64: uint8ArrayToBase64(new Uint8Array(rawBody.buffer, rawBody.byteOffset, rawBody.byteLength)),
        },
      };
    }
    if (typeof FormData !== 'undefined' && rawBody instanceof FormData) {
      const rawEntries = Array.from(rawBody.entries());
      const hasBlob = rawEntries.some((pair) => typeof Blob !== 'undefined' && pair[1] instanceof Blob);
      if (!hasBlob) {
        return {
          sync: true,
          payload: {
            formData: rawEntries.map((pair) => ({
              name: String(pair[0]),
              kind: 'text',
              value: String(pair[1]),
            })),
          },
        };
      }
      return {
        sync: false,
        promise: Promise.all(
          rawEntries.map(async (pair) => {
            const name = String(pair[0]);
            const val = pair[1];
            if (typeof Blob !== 'undefined' && val instanceof Blob) {
              const buf = await val.arrayBuffer();
              return {
                name,
                kind: 'blob',
                base64: uint8ArrayToBase64(new Uint8Array(buf)),
                type: val.type || 'application/octet-stream',
                filename: typeof val.name === 'string' && val.name ? val.name : 'blob',
              };
            }
            return { name, kind: 'text', value: String(val) };
          }),
        ).then((formData) => ({ formData })),
      };
    }
    if (typeof Blob !== 'undefined' && rawBody instanceof Blob) {
      return {
        sync: false,
        promise: rawBody.arrayBuffer().then((buf) => ({
          dataBase64: uint8ArrayToBase64(new Uint8Array(buf)),
          dataMimeType: rawBody.type || '',
        })),
      };
    }
    return { sync: true, payload: {} };
  }

  let xhrSeq = 0;
  function GM_xmlhttpRequest(details) {
    const opts = details && typeof details === 'object' ? details : {};
    xhrSeq += 1;
    const reqId = SCRIPT_ID + ':xhr:' + xhrSeq;
    let aborted = false;

    let targetUrl = opts.url;
    if (typeof opts.url === 'string' && opts.url) {
      try {
        targetUrl = new URL(opts.url, rawWindow.location.href).toString();
      } catch {
        targetUrl = opts.url;
      }
    }

    const baseDetails = {
      url: targetUrl,
      method: opts.method,
      headers: opts.headers,
      timeout: opts.timeout,
      responseType: opts.responseType,
      anonymous: Boolean(opts.anonymous),
    };

    const bodySpec = serializeRequestBody(opts.data);
    const rpcPromise = bodySpec.sync
      ? sendBridgeRpc({
          type: 'gm.xhr',
          reqId,
          details: Object.assign({}, baseDetails, bodySpec.payload),
        })
      : bodySpec.promise.then((bodyPayload) => {
          if (aborted) return null;
          return sendBridgeRpc({
            type: 'gm.xhr',
            reqId,
            details: Object.assign({}, baseDetails, bodyPayload),
          });
        });

    const promise = rpcPromise.then((res) => {
      if (aborted) return;
      if (!res || !res.ok || !res.result) {
        const errPayload = {
          readyState: 4,
          status: 0,
          statusText: '',
          responseHeaders: '',
          responseText: '',
          response: null,
          error: (res && res.error) || 'Request failed',
          context: opts.context,
        };
        if (res && res.timedOut && typeof opts.ontimeout === 'function') {
          opts.ontimeout(errPayload);
        } else if (typeof opts.onerror === 'function') {
          opts.onerror(errPayload);
        }
        if (typeof opts.onloadend === 'function') opts.onloadend(errPayload);
        return errPayload;
      }

      const r = res.result;
      let parsedResponse = r.responseText;
      if (r.responseType === 'json') {
        try {
          parsedResponse = JSON.parse(r.responseText);
        } catch {
          parsedResponse = null;
        }
      } else if (r.responseType === 'arraybuffer' && typeof r.responseBase64 === 'string') {
        parsedResponse = base64ToUint8Array(r.responseBase64).buffer;
      } else if (r.responseType === 'blob' && typeof r.responseBase64 === 'string') {
        parsedResponse = new Blob([base64ToUint8Array(r.responseBase64)], {
          type: r.mimeType || 'application/octet-stream',
        });
      }

      const okPayload = {
        readyState: 4,
        finalUrl: r.finalUrl,
        status: r.status,
        statusText: r.statusText,
        responseHeaders: r.responseHeaders,
        responseText: r.responseText || '',
        response: parsedResponse,
        context: opts.context,
      };
      if (typeof opts.onreadystatechange === 'function') opts.onreadystatechange(okPayload);
      if (typeof opts.onload === 'function') opts.onload(okPayload);
      if (typeof opts.onloadend === 'function') opts.onloadend(okPayload);
      return okPayload;
    });

    promise.abort = () => {
      aborted = true;
      void sendBridgeRpc({ type: 'gm.xhr.abort', reqId });
    };
    return promise;
  }

  function GM_openInTab(url) {
    if (typeof url === 'string' && /^https?:/i.test(url)) {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  function GM_setClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(String(text ?? '')).catch(() => {});
    }
  }

  function GM_registerMenuCommand(caption, callback, optionsOrAccessKey) {
    if (typeof callback !== 'function') return 0;
    const cleanCaption = String(caption ?? '');
    if (!cleanCaption.trim()) return 0;

    let explicitId = null;
    let title = '';
    let accessKey = '';
    if (typeof optionsOrAccessKey === 'string') {
      accessKey = optionsOrAccessKey;
    } else if (optionsOrAccessKey && typeof optionsOrAccessKey === 'object') {
      if (optionsOrAccessKey.id !== undefined && optionsOrAccessKey.id !== null) {
        explicitId = String(optionsOrAccessKey.id);
      }
      if (typeof optionsOrAccessKey.title === 'string') {
        title = optionsOrAccessKey.title;
      }
      if (typeof optionsOrAccessKey.accessKey === 'string') {
        accessKey = optionsOrAccessKey.accessKey;
      }
    }

    let targetEntry = null;
    for (const existing of menuRegistry.values()) {
      if (explicitId !== null) {
        if (existing.explicitId === explicitId) {
          targetEntry = existing;
          break;
        }
      } else if (existing.explicitId === null && existing.caption === cleanCaption) {
        targetEntry = existing;
        break;
      }
    }

    if (targetEntry) {
      targetEntry.caption = cleanCaption;
      targetEntry.title = title;
      targetEntry.accessKey = accessKey;
      targetEntry.callback = callback;
    } else {
      menuSeq += 1;
      const menuId = SCRIPT_ID + ':menu:' + menuSeq;
      targetEntry = {
        menuId,
        explicitId,
        caption: cleanCaption,
        title,
        accessKey,
        callback,
      };
      menuRegistry.set(menuId, targetEntry);
    }

    postBridgeNotice({
      type: 'gm.menu.register',
      scriptId: SCRIPT_ID,
      scriptName: SCRIPT_META.name,
      menuId: targetEntry.menuId,
      caption: targetEntry.caption,
      title: targetEntry.title,
      accessKey: targetEntry.accessKey,
    });
    return targetEntry.menuId;
  }

  function GM_unregisterMenuCommand(menuCmdId) {
    const key = String(menuCmdId ?? '');
    if (!key) return;
    let target = menuRegistry.get(key) || null;
    if (!target) {
      for (const entry of menuRegistry.values()) {
        if (entry.explicitId === key) {
          target = entry;
          break;
        }
      }
    }
    if (!target) return;
    menuRegistry.delete(target.menuId);
    postBridgeNotice({
      type: 'gm.menu.unregister',
      scriptId: SCRIPT_ID,
      menuId: target.menuId,
    });
  }

  function GM_notification() {}
  function GM_log(...args) { console.log('[Userscript:' + SCRIPT_META.name + ']', ...args); }

  const GM_info = {
    script: SCRIPT_META,
    scriptHandler: 'GBF-Accelerator-Experimental',
    version: '1.0.0',
  };

  const GM = {
    info: GM_info,
    getValue: async (k, d) => GM_getValue(k, d),
    setValue: async (k, v) => GM_setValue(k, v),
    deleteValue: async (k) => GM_deleteValue(k),
    listValues: async () => GM_listValues(),
    addStyle: async (css) => GM_addStyle(css),
    addElement: async (...args) => GM_addElement(...args),
    xmlHttpRequest: (details) => GM_xmlhttpRequest(details),
    openInTab: (url) => GM_openInTab(url),
    setClipboard: async (text) => GM_setClipboard(text),
    registerMenuCommand: async (caption, callback, optionsOrAccessKey) =>
      GM_registerMenuCommand(caption, callback, optionsOrAccessKey),
    unregisterMenuCommand: async (menuCmdId) => GM_unregisterMenuCommand(menuCmdId),
    notification: async () => {},
  };

  const unsafeWindow = window;
  const nativeFetch = window.fetch.bind(window);

  function isGbfGameOrAuthHost(rawHost) {
    const h = String(rawHost || '').toLowerCase();
    return (
      h === 'granbluefantasy.jp' ||
      h.endsWith('.granbluefantasy.jp') ||
      h === 'granbluefantasy.com' ||
      h.endsWith('.granbluefantasy.com') ||
      h === 'gbf.game.mbga.jp' ||
      h === 'mobage.jp' ||
      h.endsWith('.mobage.jp') ||
      h === 'mbga.jp' ||
      h.endsWith('.mbga.jp') ||
      h === 'gree.net' ||
      h.endsWith('.gree.net') ||
      h === 'gree.jp' ||
      h.endsWith('.gree.jp') ||
      h.endsWith('.akamaized.net')
    );
  }

  function userscriptFetch(input, init) {
    try {
      const rawUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      if (rawUrl) {
        const resolved = new URL(rawUrl, window.location.href);
        if (
          (resolved.protocol === 'https:' || resolved.protocol === 'http:') &&
          !isGbfGameOrAuthHost(resolved.hostname)
        ) {
          const opts = init && typeof init === 'object' ? init : {};
          const reqHeaders = {};
          if (opts.headers) {
            if (typeof Headers !== 'undefined' && opts.headers instanceof Headers) {
              opts.headers.forEach((v, k) => { reqHeaders[k] = v; });
            } else if (Array.isArray(opts.headers)) {
              for (const pair of opts.headers) {
                if (Array.isArray(pair) && pair.length >= 2) reqHeaders[String(pair[0])] = String(pair[1]);
              }
            } else if (typeof opts.headers === 'object') {
              for (const [k, v] of Object.entries(opts.headers)) {
                reqHeaders[k] = String(v);
              }
            }
          }
          xhrSeq += 1;
          const reqId = SCRIPT_ID + ':fetch:' + xhrSeq;
          const bodySpec = serializeRequestBody(opts.body);
          const baseFetchDetails = {
            url: resolved.toString(),
            method: opts.method || (input && input.method) || 'GET',
            headers: reqHeaders,
            timeout: 20000,
            responseType: 'arraybuffer',
            anonymous: opts.credentials === 'omit',
          };
          const fetchRpc = bodySpec.sync
            ? sendBridgeRpc({
                type: 'gm.xhr',
                reqId,
                details: Object.assign({}, baseFetchDetails, bodySpec.payload),
              })
            : bodySpec.promise.then((bodyPayload) =>
                sendBridgeRpc({
                  type: 'gm.xhr',
                  reqId,
                  details: Object.assign({}, baseFetchDetails, bodyPayload),
                }),
              );

          return fetchRpc.then((res) => {
            if (!res || !res.ok || !res.result) {
              throw new TypeError((res && res.error) || 'Failed to fetch');
            }
            const r = res.result;
            const respHeaders = new Headers();
            if (Array.isArray(r.responseHeadersArray)) {
              for (const pair of r.responseHeadersArray) {
                if (Array.isArray(pair) && pair.length >= 2) {
                  try { respHeaders.append(pair[0], pair[1]); } catch {}
                }
              }
            } else if (typeof r.responseHeaders === 'string' && r.responseHeaders) {
              for (const line of r.responseHeaders.split(/\\r?\\n/)) {
                const idx = line.indexOf(':');
                if (idx > 0) {
                  try { respHeaders.append(line.slice(0, idx).trim(), line.slice(idx + 1).trim()); } catch {}
                }
              }
            }
            const bytes = r.responseBase64 ? base64ToUint8Array(r.responseBase64) : new TextEncoder().encode(r.responseText || '');
            const status = r.status || 200;
            const isNullBody = status === 204 || status === 205 || status === 304;
            return new Response(isNullBody ? null : bytes, {
              status,
              statusText: r.statusText || '',
              headers: respHeaders,
            });
          });
        }
      }
    } catch {}
    return nativeFetch(input, init);
  }

  function createSandboxEnv() {
    if (!HAS_SANDBOX_GRANTS || typeof Proxy !== 'function') {
      return {
        execWindow: rawWindow,
        execSelf: rawWindow,
        execGlobalThis: rawGlobalThis,
        requireScope: Object.create(null),
        umdGuard: { enter() {}, exit() {} },
      };
    }

    const sandboxOwn = Object.create(null);
    sandboxOwn.unsafeWindow = rawWindow;
    sandboxOwn.fetch = userscriptFetch;
    sandboxOwn.GM = GM;
    sandboxOwn.GM_info = GM_info;
    sandboxOwn.GM_addStyle = GM_addStyle;
    sandboxOwn.GM_addElement = GM_addElement;
    sandboxOwn.GM_getValue = GM_getValue;
    sandboxOwn.GM_setValue = GM_setValue;
    sandboxOwn.GM_deleteValue = GM_deleteValue;
    sandboxOwn.GM_listValues = GM_listValues;
    sandboxOwn.GM_addValueChangeListener = GM_addValueChangeListener;
    sandboxOwn.GM_removeValueChangeListener = GM_removeValueChangeListener;
    sandboxOwn.GM_xmlhttpRequest = GM_xmlhttpRequest;
    sandboxOwn.GM_openInTab = GM_openInTab;
    sandboxOwn.GM_setClipboard = GM_setClipboard;
    sandboxOwn.GM_registerMenuCommand = GM_registerMenuCommand;
    sandboxOwn.GM_unregisterMenuCommand = GM_unregisterMenuCommand;
    sandboxOwn.GM_notification = GM_notification;
    sandboxOwn.GM_log = GM_log;

    const reservedScopeNames = new Set([
      'window',
      'self',
      'globalThis',
      'unsafeWindow',
      'fetch',
      'GM',
      'GM_info',
      'GM_addStyle',
      'GM_addElement',
      'GM_getValue',
      'GM_setValue',
      'GM_deleteValue',
      'GM_listValues',
      'GM_addValueChangeListener',
      'GM_removeValueChangeListener',
      'GM_xmlhttpRequest',
      'GM_openInTab',
      'GM_setClipboard',
      'GM_registerMenuCommand',
      'GM_unregisterMenuCommand',
      'GM_notification',
      'GM_log',
      '__usRequireScope',
      '__usUmdGuard',
    ]);
    const UMD_GLOBAL_NAMES = ['define', 'module', 'exports'];
    let shadowedUmd = null;
    const umdGuard = {
      enter() {
        if (shadowedUmd) return;
        shadowedUmd = [];
        for (let i = 0; i < UMD_GLOBAL_NAMES.length; i++) {
          const name = UMD_GLOBAL_NAMES[i];
          if (!Object.prototype.hasOwnProperty.call(sandboxOwn, name)) {
            sandboxOwn[name] = undefined;
            shadowedUmd.push(name);
          }
        }
      },
      exit() {
        if (!shadowedUmd) return;
        const names = shadowedUmd;
        shadowedUmd = null;
        for (let i = 0; i < names.length; i++) {
          const name = names[i];
          if (sandboxOwn[name] === undefined) {
            delete sandboxOwn[name];
          }
        }
      },
    };
    const requireScope = new Proxy(sandboxOwn, {
      has(target, prop) {
        if (prop === Symbol.unscopables || reservedScopeNames.has(prop)) return false;
        return Object.prototype.hasOwnProperty.call(target, prop);
      },
      get(target, prop) {
        if (prop === Symbol.unscopables) return undefined;
        return target[prop];
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    });

    const boundFnCache = new WeakMap();
    const passthroughSetProps = new Set(['location', 'name', 'status', 'opener']);

    let sandboxWindow;
    const createSandboxProxy = (baseObj, isWindowBase) => new Proxy(baseObj, {
      get(target, prop) {
        if (prop === 'window' || prop === 'self' || (prop === 'globalThis' && isWindowBase)) {
          return sandboxWindow;
        }
        if ((prop === 'top' || prop === 'parent') && Reflect.get(target, prop, target) === rawWindow) {
          return sandboxWindow;
        }
        if (Object.prototype.hasOwnProperty.call(sandboxOwn, prop)) {
          return sandboxOwn[prop];
        }
        const val = Reflect.get(target, prop, target);
        if (
          typeof val === 'function' &&
          !('prototype' in val) &&
          val !== rawWindow.Proxy &&
          val !== rawWindow.eval
        ) {
          let bound = boundFnCache.get(val);
          if (!bound) {
            bound = val.bind(target);
            boundFnCache.set(val, bound);
          }
          return bound;
        }
        return val;
      },
      set(target, prop, value) {
        if (prop === 'window' || prop === 'self' || prop === 'globalThis' || prop === 'unsafeWindow') {
          return false;
        }
        if (
          isWindowBase &&
          (passthroughSetProps.has(prop) || (typeof prop === 'string' && prop.startsWith('on') && prop in target))
        ) {
          return Reflect.set(target, prop, value, target);
        }
        if (!isWindowBase) {
          return Reflect.set(target, prop, value, target);
        }
        sandboxOwn[prop] = value;
        return true;
      },
      has(target, prop) {
        return (
          prop === 'window' ||
          prop === 'self' ||
          (prop === 'globalThis' && isWindowBase) ||
          Object.prototype.hasOwnProperty.call(sandboxOwn, prop) ||
          Reflect.has(target, prop)
        );
      },
      getOwnPropertyDescriptor(target, prop) {
        const targetDesc = Object.getOwnPropertyDescriptor(target, prop);
        const isSelfRef = prop === 'window' || prop === 'self' || (prop === 'globalThis' && isWindowBase);
        if (isSelfRef || Object.prototype.hasOwnProperty.call(sandboxOwn, prop)) {
          if (targetDesc && !targetDesc.configurable) return targetDesc;
          return {
            value: isSelfRef ? sandboxWindow : sandboxOwn[prop],
            writable: true,
            enumerable: true,
            configurable: true,
          };
        }
        return targetDesc;
      },
      ownKeys(target) {
        const keys = new Set(Reflect.ownKeys(target));
        for (const k of Reflect.ownKeys(sandboxOwn)) keys.add(k);
        return Array.from(keys);
      },
      deleteProperty(_target, prop) {
        if (Object.prototype.hasOwnProperty.call(sandboxOwn, prop)) {
          delete sandboxOwn[prop];
          return true;
        }
        return false;
      },
    });

    sandboxWindow = createSandboxProxy(rawWindow, true);
    const sandboxGlobalThis =
      rawGlobalThis === rawWindow ? sandboxWindow : createSandboxProxy(rawGlobalThis, false);

    return {
      execWindow: sandboxWindow,
      execSelf: sandboxWindow,
      execGlobalThis: sandboxGlobalThis,
      requireScope,
      umdGuard,
    };
  }

  function runUserScriptBody() {
    const { execWindow, execSelf, execGlobalThis, requireScope, umdGuard } = createSandboxEnv();
    try {
      (function (
        window,
        self,
        globalThis,
        unsafeWindow,
        fetch,
        GM,
        GM_info,
        GM_addStyle,
        GM_addElement,
        GM_getValue,
        GM_setValue,
        GM_deleteValue,
        GM_listValues,
        GM_addValueChangeListener,
        GM_removeValueChangeListener,
        GM_xmlhttpRequest,
        GM_openInTab,
        GM_setClipboard,
        GM_registerMenuCommand,
        GM_unregisterMenuCommand,
        GM_notification,
        GM_log,
        __usRequireScope,
        __usUmdGuard,
      ) {
${combinedSourceBody}
      }).call(
        execWindow,
        execWindow,
        execSelf,
        execGlobalThis,
        unsafeWindow,
        userscriptFetch,
        GM,
        GM_info,
        GM_addStyle,
        GM_addElement,
        GM_getValue,
        GM_setValue,
        GM_deleteValue,
        GM_listValues,
        GM_addValueChangeListener,
        GM_removeValueChangeListener,
        GM_xmlhttpRequest,
        GM_openInTab,
        GM_setClipboard,
        GM_registerMenuCommand,
        GM_unregisterMenuCommand,
        GM_notification,
        GM_log,
        requireScope,
        umdGuard,
      );
    } catch (err) {
      console.error('[ExperimentalUserscript:' + SCRIPT_META.name + '] Runtime error:', err);
    } finally {
      umdGuard.exit();
    }
  }

${
  fineGrainedUrlRules
    ? `  function escapeRuntimeRegExp(text) {
    return String(text).replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&');
  }
  function matchesRuntimePattern(rawPattern, targetUrl) {
    const pattern = String(rawPattern || '').trim();
    if (!pattern) return false;
    if (pattern === '<all_urls>' || pattern === '*') return true;
    if (pattern.length >= 2 && pattern.startsWith('/')) {
      const lastSlash = pattern.lastIndexOf('/');
      if (lastSlash > 0) {
        try {
          return new RegExp(pattern.slice(1, lastSlash), pattern.slice(lastSlash + 1)).test(targetUrl);
        } catch {
          return false;
        }
      }
    }
    const matchScheme = /^(https?|wss?|\\*):\\/\\/([^/#?]+)(\\/.*|[#?].*)$/i.exec(pattern);
    if (matchScheme) {
      try {
        const parsed = new URL(targetUrl);
        const scheme = matchScheme[1].toLowerCase();
        const hostPattern = matchScheme[2].toLowerCase();
        const pathPattern = matchScheme[3].startsWith('/') ? matchScheme[3] : '/' + matchScheme[3];
        const urlProtocol = parsed.protocol.replace(/:$/, '').toLowerCase();
        if (scheme === '*') {
          if (urlProtocol !== 'http' && urlProtocol !== 'https') return false;
        } else if (scheme !== urlProtocol) {
          return false;
        }
        const targetHost = parsed.hostname.toLowerCase();
        if (hostPattern !== '*') {
          let hostMatched = false;
          if (hostPattern.startsWith('*.')) {
            const suffix = hostPattern.slice(2);
            if (targetHost === suffix || targetHost.endsWith('.' + suffix)) {
              hostMatched = true;
            }
          }
          if (!hostMatched) {
            if (hostPattern.includes('*')) {
              const hostRegex = new RegExp('^' + hostPattern.split('*').map(escapeRuntimeRegExp).join('.*') + '$', 'i');
              hostMatched = hostRegex.test(targetHost);
            } else {
              hostMatched = targetHost === hostPattern;
            }
          }
          if (!hostMatched) return false;
        }
        const fullPath = parsed.pathname + parsed.search + parsed.hash;
        const pathRegex = new RegExp('^' + pathPattern.split('*').map(escapeRuntimeRegExp).join('.*') + '$');
        return pathRegex.test(fullPath) || pathRegex.test(parsed.pathname + parsed.search);
      } catch {
        return false;
      }
    }
    const globRegex = new RegExp('^' + pattern.split('*').map(escapeRuntimeRegExp).join('.*') + '$', 'i');
    return globRegex.test(targetUrl);
  }
  function matchesCurrentUrl() {
    const href = String((rawWindow.location && rawWindow.location.href) || '');
    if (!href) return false;
    const excludes = Array.isArray(SCRIPT_META.excludes) ? SCRIPT_META.excludes : [];
    for (let i = 0; i < excludes.length; i++) {
      if (matchesRuntimePattern(excludes[i], href)) return false;
    }
    const positives = []
      .concat(Array.isArray(SCRIPT_META.matches) ? SCRIPT_META.matches : [])
      .concat(Array.isArray(SCRIPT_META.includes) ? SCRIPT_META.includes : []);
    for (let i = 0; i < positives.length; i++) {
      if (matchesRuntimePattern(positives[i], href)) return true;
    }
    return false;
  }
  let scriptStarted = false;
  function scheduleRunOnce() {
    if (scriptStarted) return;
    scriptStarted = true;
    if (SCRIPT_META['run-at'] === 'document-body' && !document.body) {
      let executed = false;
      const triggerOnce = () => {
        if (executed) return;
        executed = true;
        observer.disconnect();
        document.removeEventListener('DOMContentLoaded', triggerOnce);
        runUserScriptBody();
      };
      const observer = new MutationObserver(() => {
        if (document.body) triggerOnce();
      });
      observer.observe(document.documentElement || document, { childList: true, subtree: true });
      document.addEventListener('DOMContentLoaded', triggerOnce, { once: true });
    } else {
      runUserScriptBody();
    }
  }
  if (matchesCurrentUrl()) {
    scheduleRunOnce();
  } else {
    const onHashChange = () => {
      if (!matchesCurrentUrl()) return;
      rawWindow.removeEventListener('hashchange', onHashChange);
      scheduleRunOnce();
    };
    rawWindow.addEventListener('hashchange', onHashChange);
  }`
    : `  if (SCRIPT_META['run-at'] === 'document-body' && !document.body) {
    let executed = false;
    const triggerOnce = () => {
      if (executed) return;
      executed = true;
      observer.disconnect();
      document.removeEventListener('DOMContentLoaded', triggerOnce);
      runUserScriptBody();
    };
    const observer = new MutationObserver(() => {
      if (document.body) triggerOnce();
    });
    observer.observe(document.documentElement || document, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', triggerOnce, { once: true });
  } else {
    runUserScriptBody();
  }`
}
})();
//# sourceURL=userscript://${encodeURIComponent(item.fileName)}
`
}
