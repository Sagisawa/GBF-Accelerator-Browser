import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import { isIP, type AddressInfo, type Socket } from 'node:net'
import path from 'node:path'
import {
  isPlainJsonObject,
  readJsonFileWithQuarantine,
  writeJsonAtomicSync,
  type CorruptJsonFileReport,
} from './atomicFile'
import {
  buildWsHandshakeResponse,
  consumeWsFrames,
  DEFAULT_MAX_WS_BUFFER_BYTES,
  DEFAULT_MAX_WS_FRAME_BYTES,
  encodeWsFrame,
  encodeWsTextFrame,
} from './wsCodec'
import type { Extension, Session } from 'electron'
import { translate } from '@shared/i18n'
import type { AppLanguage } from '@shared/types'
import {
  ALLOWED_USERSCRIPT_ORIGIN_PATTERNS,
  EXCLUDED_USERSCRIPT_AUTH_PATTERNS,
  type ImportUserscriptResult,
  type UserscriptActionResult,
  type UserscriptHostStatus,
  type UserscriptItem,
  type UserscriptMenuCommand,
  type UserscriptMetadata,
  type UserscriptRunAt,
} from '@shared/userscripts'

export const MAX_USERSCRIPT_BYTES = 10 * 1024 * 1024
export const MAX_RELAY_RESPONSE_BYTES = 20 * 1024 * 1024
const SAFE_SCRIPT_ID_RE = /^[a-f0-9]{16}$/
const MAX_SAFE_REDIRECTS = 5
const MAX_MENU_COMMANDS_PER_SOCKET = 64

const GBF_SAMPLE_TARGETS: ReadonlyArray<{ pattern: (typeof ALLOWED_USERSCRIPT_ORIGIN_PATTERNS)[number]; sampleUrl: string }> = [
  { pattern: 'https://game.granbluefantasy.jp/*', sampleUrl: 'https://game.granbluefantasy.jp/#mypage' },
  { pattern: 'https://gbf.game.mbga.jp/*', sampleUrl: 'https://gbf.game.mbga.jp/#mypage' },
  { pattern: 'https://steam.granbluefantasy.com/*', sampleUrl: 'https://steam.granbluefantasy.com/#mypage' },
]

interface PersistedUserscriptsConfig {
  masterEnabled: boolean
  clipboardReadEnabled?: boolean
  scripts: UserscriptItem[]
}

function normalizeRunAt(raw: string | undefined): UserscriptRunAt {
  const val = (raw ?? '').trim().toLowerCase()
  if (val === 'document-start') return 'document-start'
  if (val === 'document-body') return 'document-body'
  if (val === 'document-idle') return 'document-idle'
  return 'document-end'
}

function mapRunAtToMv3(runAt: UserscriptRunAt): 'document_start' | 'document_end' | 'document_idle' {
  if (runAt === 'document-start' || runAt === 'document-body') return 'document_start'
  if (runAt === 'document-idle') return 'document_idle'
  return 'document_end'
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function matchesUserscriptPattern(rawPattern: string, targetUrl: string): boolean {
  const pattern = rawPattern.trim()
  if (!pattern) return false
  if (pattern === '<all_urls>' || pattern === '*') return true

  // Regex @include / @exclude form: /pattern/flags
  if (pattern.length >= 2 && pattern.startsWith('/')) {
    const lastSlash = pattern.lastIndexOf('/')
    if (lastSlash > 0) {
      const body = pattern.slice(1, lastSlash)
      const flags = pattern.slice(lastSlash + 1)
      try {
        return new RegExp(body, flags).test(targetUrl)
      } catch {
        return false
      }
    }
  }

  // Standard Chrome match pattern: scheme://host/path
  const matchScheme = /^(https?|wss?|\*):\/\/([^/]+)(\/.*)$/i.exec(pattern)
  if (matchScheme) {
    try {
      const parsed = new URL(targetUrl)
      const scheme = matchScheme[1].toLowerCase()
      const hostPattern = matchScheme[2].toLowerCase()
      const pathPattern = matchScheme[3]

      const urlProtocol = parsed.protocol.replace(/:$/, '').toLowerCase()
      if (scheme === '*') {
        if (urlProtocol !== 'http' && urlProtocol !== 'https') return false
      } else if (scheme !== urlProtocol) {
        return false
      }

      const targetHost = parsed.hostname.toLowerCase()
      if (hostPattern !== '*') {
        if (hostPattern.startsWith('*.')) {
          const suffix = hostPattern.slice(2)
          if (targetHost !== suffix && !targetHost.endsWith(`.${suffix}`)) {
            return false
          }
        } else if (targetHost !== hostPattern) {
          return false
        }
      }

      const fullPath = `${parsed.pathname}${parsed.search}${parsed.hash}`
      const pathRegex = new RegExp(`^${pathPattern.split('*').map(escapeRegExp).join('.*')}$`)
      return pathRegex.test(fullPath) || pathRegex.test(`${parsed.pathname}${parsed.search}`)
    } catch {
      return false
    }
  }

  // Fallback glob matching for @include / @exclude
  const globRegex = new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`, 'i')
  return globRegex.test(targetUrl)
}

export function parseUserscriptMetadata(sourceText: string, fallbackName = 'Unnamed Script'): UserscriptMetadata {
  const blockMatch = /\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/m.exec(sourceText)
  const singles: Record<string, string> = {}
  const multis: Record<string, string[]> = {
    match: [],
    include: [],
    exclude: [],
    grant: [],
    connect: [],
    require: [],
  }

  if (blockMatch) {
    const lines = blockMatch[1].split(/\r?\n/)
    for (const line of lines) {
      const m = /^\s*\/\/\s*@([a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)?)\s+(.*)$/.exec(line)
      if (!m) continue
      const key = m[1].toLowerCase()
      const value = m[2].trim()
      if (!value) continue

      if (key in multis) {
        if (!multis[key].includes(value)) {
          multis[key].push(value)
        }
      } else if (!(key in singles)) {
        singles[key] = value
      }
    }
  }

  const name = singles['name:zh-cn'] || singles['name:zh'] || singles.name || fallbackName
  const version = singles.version || '0.0.0'
  const description = singles['description:zh-cn'] || singles['description:zh'] || singles.description || ''
  const author = singles.author || ''
  const namespace = singles.namespace || ''
  const grants = multis.grant.length > 0 ? multis.grant : ['none']

  return {
    name,
    version,
    description,
    author,
    namespace,
    matches: multis.match,
    includes: multis.include,
    excludes: multis.exclude,
    grants,
    connects: multis.connect,
    requires: multis.require,
    runAt: normalizeRunAt(singles['run-at']),
  }
}

export function resolveUserscriptGbfScope(meta: UserscriptMetadata): {
  effectiveMatches: string[]
  warnings: string[]
} {
  const positiveRules = [...meta.matches, ...meta.includes]
  const effectiveMatches: string[] = []

  for (const target of GBF_SAMPLE_TARGETS) {
    const excluded = meta.excludes.some((pat) => matchesUserscriptPattern(pat, target.sampleUrl))
    if (excluded) continue
    const included = positiveRules.some((pat) => matchesUserscriptPattern(pat, target.sampleUrl))
    if (included) {
      effectiveMatches.push(target.pattern)
    }
  }

  const warnings: string[] = []
  const hasNonGbfMatch = positiveRules.some((pat) => {
    const lower = pat.trim().toLowerCase()
    return (
      lower === '<all_urls>' ||
      lower === '*' ||
      (!lower.includes('granbluefantasy.jp') &&
        !lower.includes('gbf.game.mbga.jp') &&
        !lower.includes('steam.granbluefantasy.com'))
    )
  })
  if (hasNonGbfMatch && effectiveMatches.length > 0) {
    warnings.push('broadScopeRestricted')
  }
  if (meta.requires.length > 0) {
    warnings.push('remoteRequireIgnored')
  }
  if (meta.connects.some((c) => c.trim() === '*')) {
    warnings.push('broadConnect')
  }
  const usesXhr = meta.grants.some(
    (g) => g === 'GM_xmlhttpRequest' || g === 'GM.xmlHttpRequest',
  )
  if (usesXhr && meta.connects.length === 0) {
    warnings.push('noConnectWhitelist')
  }

  return { effectiveMatches, warnings }
}

function buildConnectHostPermissions(scripts: UserscriptItem[]): string[] {
  const hosts = new Set<string>([...ALLOWED_USERSCRIPT_ORIGIN_PATTERNS, 'http://127.0.0.1/*'])
  let usesAnyXhr = false
  let allowAllHttp = false

  for (const item of scripts) {
    if (!item.enabled) continue
    const usesXhr = item.meta.grants.some(
      (g) => g === 'GM_xmlhttpRequest' || g === 'GM.xmlHttpRequest',
    )
    if (!usesXhr) continue
    usesAnyXhr = true

    for (const rawConnect of item.meta.connects) {
      const c = rawConnect.trim().toLowerCase()
      if (!c || c === 'localhost' || c === '127.0.0.1' || c === '::1') continue
      if (c === '*') {
        allowAllHttp = true
        continue
      }
      if (/^[a-z0-9.-]+$/i.test(c)) {
        hosts.add(`https://${c}/*`)
        hosts.add(`https://*.${c.replace(/^\*\./, '')}/*`)
      }
    }
  }

  if (usesAnyXhr) {
    hosts.add('https://*/*')
  }
  if (allowAllHttp) {
    hosts.add('http://*/*')
  }
  return Array.from(hosts)
}

function buildBackgroundScript(relayPort: number, relayToken: string): string {
  return `(() => {
  const STORAGE_PREFIX = 'us_gm:';
  const RELAY_PORT = ${relayPort};
  const RELAY_TOKEN = ${JSON.stringify(relayToken)};
  const BLOCKED_HOST_RE = /^(localhost|127\\.\\d+\\.\\d+\\.\\d+|0\\.0\\.0\\.0|\\[::1\\]|::1)$/i;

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
      const key = STORAGE_PREFIX + String(message.scriptId || '');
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
      const key = STORAGE_PREFIX + String(message.scriptId || '');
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
      const key = STORAGE_PREFIX + String(message.scriptId || '');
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
      if (details.headers && typeof details.headers === 'object') {
        init.headers = details.headers;
      }
      if (details.data !== undefined && details.data !== null && init.method !== 'GET' && init.method !== 'HEAD') {
        init.body = String(details.data);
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

function buildIsolatedBridgeScript(reqEvent: string, resEvent: string): string {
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

function buildUserscriptRunner(params: {
  item: UserscriptItem
  sourceText: string
  reqEvent: string
  resEvent: string
}): string {
  const { item, sourceText, reqEvent, resEvent } = params
  const scriptIdJson = JSON.stringify(item.id)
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
  const REQ_EVENT = ${JSON.stringify(reqEvent)};
  const RES_EVENT = ${JSON.stringify(resEvent)};
  const STORAGE_KEY = '__gbf_us_gm_' + SCRIPT_ID;
  const SCRIPT_META = ${metaJson};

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

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  let xhrSeq = 0;
  function GM_xmlhttpRequest(details) {
    const opts = details && typeof details === 'object' ? details : {};
    xhrSeq += 1;
    const reqId = SCRIPT_ID + ':xhr:' + xhrSeq;
    let aborted = false;

    const serializedData =
      typeof opts.data === 'string'
        ? opts.data
        : typeof URLSearchParams !== 'undefined' && opts.data instanceof URLSearchParams
          ? opts.data.toString()
          : undefined

    const cleanDetails = {
      url: opts.url,
      method: opts.method,
      headers: opts.headers,
      data: serializedData,
      timeout: opts.timeout,
      responseType: opts.responseType,
      anonymous: Boolean(opts.anonymous),
    };

    const promise = sendBridgeRpc({ type: 'gm.xhr', reqId, details: cleanDetails }).then((res) => {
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
      } else if (r.responseType === 'arraybuffer' && r.responseBase64) {
        parsedResponse = base64ToUint8Array(r.responseBase64).buffer;
      } else if (r.responseType === 'blob' && r.responseBase64) {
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

    return {
      abort: () => {
        aborted = true;
        void sendBridgeRpc({ type: 'gm.xhr.abort', reqId });
      },
      then: promise.then.bind(promise),
      catch: promise.catch.bind(promise),
    };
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
          const bodyData =
            typeof opts.body === 'string'
              ? opts.body
              : typeof URLSearchParams !== 'undefined' && opts.body instanceof URLSearchParams
                ? opts.body.toString()
                : undefined;

          return sendBridgeRpc({
            type: 'gm.xhr',
            reqId,
            details: {
              url: resolved.toString(),
              method: opts.method || (input && input.method) || 'GET',
              headers: reqHeaders,
              data: bodyData,
              timeout: 20000,
              responseType: 'arraybuffer',
              anonymous: opts.credentials === 'omit',
            },
          }).then((res) => {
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
            return new Response(bytes, {
              status: r.status || 200,
              statusText: r.statusText || '',
              headers: respHeaders,
            });
          });
        }
      }
    } catch {}
    return nativeFetch(input, init);
  }

  function runUserScriptBody() {
    try {
      (function (
        window,
        unsafeWindow,
        fetch,
        GM,
        GM_info,
        GM_addStyle,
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
      ) {
${sourceText}
      }).call(
        window,
        window,
        unsafeWindow,
        userscriptFetch,
        GM,
        GM_info,
        GM_addStyle,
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
      );
    } catch (err) {
      console.error('[ExperimentalUserscript:' + SCRIPT_META.name + '] Runtime error:', err);
    }
  }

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
})();
//# sourceURL=userscript://${encodeURIComponent(item.fileName)}
`
}

const REMOTE_FETCH_TIMEOUT_MS = 30_000

function isBlockedIpv4Tuple(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  return false
}

function parseIpv4Parts(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  const nums: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const val = Number(part)
    if (val < 0 || val > 255) return null
    nums.push(val)
  }
  return [nums[0], nums[1], nums[2], nums[3]]
}

function expandIpv6ToWords(raw: string): number[] | null {
  const zoneIdx = raw.indexOf('%')
  const ip = zoneIdx >= 0 ? raw.slice(0, zoneIdx) : raw
  const halves = ip.split('::')
  if (halves.length > 2) return null

  const parseSide = (side: string): number[] | null => {
    if (!side) return []
    const tokens = side.split(':')
    const words: number[] = []
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]
      if (tok.includes('.')) {
        if (i !== tokens.length - 1) return null
        const v4 = parseIpv4Parts(tok)
        if (!v4) return null
        words.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3])
      } else {
        if (!/^[0-9a-f]{1,4}$/i.test(tok)) return null
        words.push(parseInt(tok, 16))
      }
    }
    return words
  }

  const left = parseSide(halves[0])
  if (!left) return null
  if (halves.length === 1) {
    return left.length === 8 ? left : null
  }
  const right = parseSide(halves[1])
  if (!right) return null
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

export function isBlockedRemoteHostname(rawHost: string): boolean {
  let host = String(rawHost || '').trim().toLowerCase()
  if (!host) return true
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1)
  }
  while (host.endsWith('.')) {
    host = host.slice(0, -1)
  }
  if (!host) return true

  if (host === 'localhost' || host.endsWith('.localhost')) {
    return true
  }

  const ipVersion = isIP(host)
  if (ipVersion === 4) {
    const v4 = parseIpv4Parts(host)
    return v4 ? isBlockedIpv4Tuple(v4[0], v4[1]) : true
  }
  if (ipVersion === 6 || host.includes(':')) {
    const words = expandIpv6ToWords(host)
    if (!words) return true
    const allZeroPrefix = words.slice(0, 7).every((w) => w === 0)
    if (allZeroPrefix && (words[7] === 0 || words[7] === 1)) {
      return true
    }
    // IPv4-mapped IPv6 (::ffff:a.b.c.d / ::ffff:7f00:1) and compatible (::a.b.c.d)
    const isV4Mapped = words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff
    const isV4Compatible = words.slice(0, 6).every((w) => w === 0)
    if (isV4Mapped || isV4Compatible) {
      const a = (words[6] >> 8) & 0xff
      const b = words[6] & 0xff
      return isBlockedIpv4Tuple(a, b)
    }
    // Unique local (fc00::/7) and link-local (fe80::/10)
    if ((words[0] & 0xfe00) === 0xfc00 || (words[0] & 0xffc0) === 0xfe80) {
      return true
    }
  }

  return false
}

async function readResponseBytesLimited(resp: Response, maxBytes: number): Promise<Buffer> {
  const lenHeader = Number(resp.headers?.get?.('content-length') ?? 0)
  if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
    throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
  }
  const body = resp.body as ReadableStream<Uint8Array> | null | undefined
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader()
    const chunks: Buffer[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value && value.byteLength > 0) {
          total += value.byteLength
          if (total > maxBytes) {
            await reader.cancel().catch(() => {})
            throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
          }
          chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
        }
      }
    } finally {
      reader.releaseLock?.()
    }
    return Buffer.concat(chunks, total)
  }
  const buf = Buffer.from(await resp.arrayBuffer())
  if (buf.byteLength > maxBytes) {
    throw new Error(`Response exceeds maximum size (${maxBytes} bytes)`)
  }
  return buf
}

async function fetchWithSafeRedirects(
  fetcher: (url: string, init?: RequestInit) => Promise<Response>,
  initialUrl: string,
  init: RequestInit,
  options: { allowHttp: boolean },
): Promise<Response> {
  let currentUrl = initialUrl
  let currentInit: RequestInit = { ...init, redirect: 'manual' }

  for (let hop = 0; hop <= MAX_SAFE_REDIRECTS; hop += 1) {
    const parsed = new URL(currentUrl)
    const protocolOk = options.allowHttp
      ? parsed.protocol === 'https:' || parsed.protocol === 'http:'
      : parsed.protocol === 'https:'
    if (!protocolOk || isBlockedRemoteHostname(parsed.hostname)) {
      throw new Error('Blocked redirect target')
    }

    const resp = await fetcher(currentUrl, currentInit)
    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers?.get?.('location')
      if (!location) return resp
      if (hop >= MAX_SAFE_REDIRECTS) {
        throw new Error('Too many redirects')
      }
      const nextUrl = new URL(location, currentUrl)
      currentUrl = nextUrl.toString()
      const method = (currentInit.method || 'GET').toUpperCase()
      if (resp.status === 303 || ((resp.status === 301 || resp.status === 302) && method === 'POST')) {
        currentInit = { ...currentInit, method: 'GET', body: undefined }
      }
      continue
    }
    return resp
  }
  throw new Error('Too many redirects')
}

function getElectronNetFetch(): ((url: string, init?: RequestInit) => Promise<Response>) | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      net?: { fetch?: (url: string, init?: RequestInit) => Promise<Response> }
    }
    return typeof electron?.net?.fetch === 'function' ? electron.net.fetch.bind(electron.net) : null
  } catch {
    return null
  }
}

export function sanitizeUserscriptSourceUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed || trimmed.length > 2048) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return null
    if (isBlockedRemoteHostname(parsed.hostname)) return null
    return parsed.toString()
  } catch {
    return null
  }
}

export class UserscriptHost {
  private readonly configPath: string
  private readonly scriptsDir: string
  private readonly stagedDir: string
  private readonly customFetchFn?: (url: string, init?: RequestInit) => Promise<Response>
  private readonly onCorruptStorage?: (report: CorruptJsonFileReport) => void
  private gameSession: Session | null = null
  private loadedExtension: Extension | null = null
  private relayServer: http.Server | null = null
  private relayPort = 0
  private relayStartPromise: Promise<number> | null = null
  private syncChain: Promise<UserscriptHostStatus> = Promise.resolve({
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  })
  private readonly relayToken = crypto.randomBytes(24).toString('hex')
  private getLanguage: () => AppLanguage
  private config: PersistedUserscriptsConfig = {
    masterEnabled: false,
    clipboardReadEnabled: false,
    scripts: [],
  }
  private status: UserscriptHostStatus = {
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  }
  private onStatusChange?: (status: UserscriptHostStatus) => void
  private menuSockets = new Set<Socket>()
  private menuCommandsBySocket = new Map<Socket, Map<string, UserscriptMenuCommand>>()

  constructor(options: {
    userDataDir: string
    getLanguage?: () => AppLanguage
    fetchFn?: (url: string, init?: RequestInit) => Promise<Response>
    onCorruptStorage?: (report: CorruptJsonFileReport) => void
  }) {
    this.onCorruptStorage = options.onCorruptStorage
    this.configPath = path.join(options.userDataDir, 'userscripts-host.json')
    this.scriptsDir = path.join(options.userDataDir, 'userscripts')
    this.stagedDir = path.join(options.userDataDir, 'userscripts-staged')
    this.customFetchFn = options.fetchFn
    this.getLanguage = options.getLanguage ?? (() => 'zh')
    this.loadConfig()
  }

  setGetLanguage(cb: () => AppLanguage): void {
    this.getLanguage = cb
  }

  setOnStatusChange(cb: (status: UserscriptHostStatus) => void): void {
    this.onStatusChange = cb
  }

  private t(key: string, params?: Record<string, string | number>): string {
    return translate(this.getLanguage(), key, params)
  }

  getStatus(): UserscriptHostStatus {
    return {
      ...this.status,
      scripts: this.status.scripts.map((s) => ({
        ...s,
        meta: { ...s.meta },
        effectiveMatches: [...s.effectiveMatches],
        warnings: [...s.warnings],
      })),
    }
  }

  private resolveSafeScriptFilePath(scriptId: string): string | null {
    if (typeof scriptId !== 'string' || !SAFE_SCRIPT_ID_RE.test(scriptId)) {
      return null
    }
    const baseDir = path.resolve(this.scriptsDir)
    const candidate = path.resolve(baseDir, `${scriptId}.user.js`)
    if (!candidate.startsWith(baseDir + path.sep)) {
      return null
    }
    return candidate
  }

  private loadConfig(): void {
    const result = readJsonFileWithQuarantine<Partial<PersistedUserscriptsConfig>>(
      this.configPath,
      { isValid: isPlainJsonObject },
    )
    if (result.status === 'corrupt') {
      this.onCorruptStorage?.(result.report)
      this.config = { masterEnabled: false, clipboardReadEnabled: false, scripts: [] }
      return
    }
    if (result.status !== 'ok') return
    try {
      const raw = result.value
      this.config = {
        masterEnabled: Boolean(raw.masterEnabled),
        clipboardReadEnabled: Boolean(raw.clipboardReadEnabled),
        scripts: Array.isArray(raw.scripts)
          ? raw.scripts.filter(
              (item): item is UserscriptItem =>
                Boolean(item && typeof item.id === 'string' && SAFE_SCRIPT_ID_RE.test(item.id)),
            )
          : [],
      }
      this.status = {
        masterEnabled: this.config.masterEnabled,
        clipboardReadEnabled: Boolean(this.config.clipboardReadEnabled),
        loaded: false,
        extensionId: null,
        scripts: this.config.scripts,
        error: null,
      }
    } catch {
      this.config = { masterEnabled: false, clipboardReadEnabled: false, scripts: [] }
    }
  }

  private saveConfig(): void {
    try {
      writeJsonAtomicSync(this.configPath, this.config)
    } catch {
      // Ignore write error
    }
  }

  private emitStatus(error: string | null = this.status.error): UserscriptHostStatus {
    this.status = {
      masterEnabled: this.config.masterEnabled,
      clipboardReadEnabled: Boolean(this.config.clipboardReadEnabled),
      loaded: Boolean(this.loadedExtension),
      extensionId: this.loadedExtension?.id ?? null,
      scripts: this.config.scripts,
      error,
    }
    const snap = this.getStatus()
    this.onStatusChange?.(snap)
    return snap
  }

  async init(gameSession: Session): Promise<UserscriptHostStatus> {
    this.gameSession = gameSession
    return this.syncExtension()
  }

  async setMasterEnabled(enabled: boolean): Promise<UserscriptActionResult> {
    this.config.masterEnabled = Boolean(enabled)
    this.saveConfig()
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async setClipboardReadEnabled(enabled: boolean): Promise<UserscriptActionResult> {
    this.config.clipboardReadEnabled = Boolean(enabled)
    this.saveConfig()
    const status = this.emitStatus(this.status.error)
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  canAllowClipboardAccess(
    rawUrl: string,
    details?: { embeddingOrigin?: string; isMainFrame?: boolean },
  ): boolean {
    if (!this.config.masterEnabled || !this.config.clipboardReadEnabled || !this.loadedExtension) {
      return false
    }
    if (details?.isMainFrame === false) {
      return false
    }
    let parsed: URL
    try {
      parsed = new URL(String(rawUrl || ''))
    } catch {
      return false
    }
    if (parsed.protocol !== 'https:') {
      return false
    }
    if (details?.embeddingOrigin) {
      try {
        const embedParsed = new URL(details.embeddingOrigin)
        if (embedParsed.protocol !== 'https:' || embedParsed.origin !== parsed.origin) {
          return false
        }
      } catch {
        return false
      }
    }
    const originHome = `${parsed.origin}/`
    return this.config.scripts.some(
      (script) =>
        script.enabled &&
        script.effectiveMatches.some((pattern) => matchesUserscriptPattern(pattern, originHome)),
    )
  }

  private async fetchTextWithTimeout(
    fetcher: (url: string, init?: RequestInit) => Promise<Response>,
    url: string,
  ): Promise<{ ok: true; status: number; contentType: string; text: string } | { ok: false; error: string }> {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, REMOTE_FETCH_TIMEOUT_MS)

    try {
      const resp = await fetchWithSafeRedirects(
        fetcher,
        url,
        {
          method: 'GET',
          signal: controller.signal,
        },
        { allowHttp: false },
      )
      if (!resp.ok) {
        return {
          ok: false,
          error: this.t('settings.userscripts.errDownloadFailed', {
            detail: `HTTP ${resp.status}`,
          }),
        }
      }
      const lenHeader = Number(resp.headers?.get?.('content-length') ?? 0)
      if (Number.isFinite(lenHeader) && lenHeader > MAX_USERSCRIPT_BYTES) {
        return { ok: false, error: this.t('settings.userscripts.errFileTooLarge') }
      }
      const contentType = String(resp.headers?.get?.('content-type') ?? '').toLowerCase()
      const buf = await readResponseBytesLimited(resp, MAX_USERSCRIPT_BYTES)
      const text = buf.toString('utf8')
      return { ok: true, status: resp.status, contentType, text }
    } catch (err) {
      if (timedOut) {
        return {
          ok: false,
          error: this.t('settings.userscripts.errDownloadFailed', { detail: 'Timeout (30s)' }),
        }
      }
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        error: this.t('settings.userscripts.errDownloadFailed', { detail: msg }),
      }
    } finally {
      clearTimeout(timer)
    }
  }

  private async fetchRemoteScript(
    url: string,
  ): Promise<{ ok: true; status: number; contentType: string; text: string } | { ok: false; error: string }> {
    if (this.customFetchFn) {
      return this.fetchTextWithTimeout(this.customFetchFn, url)
    }

    const candidates: Array<(u: string, init?: RequestInit) => Promise<Response>> = []
    const electronNetFetch = getElectronNetFetch()
    if (electronNetFetch) {
      candidates.push(electronNetFetch)
    }
    if (this.gameSession && typeof this.gameSession.fetch === 'function') {
      candidates.push((u, init) => this.gameSession!.fetch(u, init as never) as unknown as Promise<Response>)
    }
    if (candidates.length === 0) {
      candidates.push((u, init) => fetch(u, init))
    }

    let lastError = 'Network request failed'
    for (const candidate of candidates) {
      const res = await this.fetchTextWithTimeout(candidate, url)
      if (res.ok) return res
      lastError = res.error
    }
    return { ok: false, error: lastError }
  }

  private async importSourceText(params: {
    sourceText: string
    fileName: string
    sourcePath: string | null
    sourceUrl: string | null
  }): Promise<ImportUserscriptResult> {
    const { sourceText, fileName, sourcePath, sourceUrl } = params
    const sizeBytes = Buffer.byteLength(sourceText, 'utf8')
    if (sizeBytes <= 0) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errEmptyFile') }
    }
    if (sizeBytes > MAX_USERSCRIPT_BYTES) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errFileTooLarge') }
    }

    const meta = parseUserscriptMetadata(sourceText, fileName.replace(/\.user\.js$/i, ''))
    const { effectiveMatches, warnings } = resolveUserscriptGbfScope(meta)
    if (effectiveMatches.length === 0) {
      return { ok: false, status: this.getStatus(), error: this.t('settings.userscripts.errNotTargetGbf') }
    }

    const existing = this.config.scripts.find(
      (s) =>
        (sourcePath && s.sourcePath && path.resolve(s.sourcePath) === path.resolve(sourcePath)) ||
        (sourceUrl && s.sourceUrl && s.sourceUrl === sourceUrl),
    )
    const id = existing?.id ?? crypto.randomBytes(8).toString('hex')
    fs.mkdirSync(this.scriptsDir, { recursive: true })
    fs.writeFileSync(path.join(this.scriptsDir, `${id}.user.js`), sourceText, 'utf8')

    const item: UserscriptItem = {
      id,
      fileName,
      sourcePath: sourcePath ? path.resolve(sourcePath) : null,
      sourceUrl,
      enabled: existing ? existing.enabled : true,
      meta,
      effectiveMatches,
      warnings,
      sizeBytes,
      updatedAt: Date.now(),
    }

    if (existing) {
      this.config.scripts = this.config.scripts.map((s) => (s.id === id ? item : s))
    } else {
      this.config.scripts = [...this.config.scripts, item]
    }
    this.saveConfig()

    const status = await this.syncExtension()
    return {
      ok: !status.error,
      item,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async importFile(filePath: string): Promise<ImportUserscriptResult> {
    try {
      if (!filePath || !fs.existsSync(filePath)) {
        const err = this.t('settings.userscripts.errFileNotFound')
        return { ok: false, status: this.getStatus(), error: err }
      }
      const stat = fs.statSync(filePath)
      if (!stat.isFile() || stat.size <= 0) {
        const err = this.t('settings.userscripts.errEmptyFile')
        return { ok: false, status: this.getStatus(), error: err }
      }
      if (stat.size > MAX_USERSCRIPT_BYTES) {
        const err = this.t('settings.userscripts.errFileTooLarge')
        return { ok: false, status: this.getStatus(), error: err }
      }

      const sourceText = fs.readFileSync(filePath, 'utf8')
      return this.importSourceText({
        sourceText,
        fileName: path.basename(filePath),
        sourcePath: path.resolve(filePath),
        sourceUrl: null,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false, status: this.getStatus(), error: msg }
    }
  }

  async importUrl(rawUrl: string): Promise<ImportUserscriptResult> {
    const normalizedUrl = sanitizeUserscriptSourceUrl(rawUrl)
    if (!normalizedUrl) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errInvalidUrl'),
      }
    }

    try {
      const fetched = await this.fetchRemoteScript(normalizedUrl)
      if (!fetched.ok) {
        return {
          ok: false,
          status: this.getStatus(),
          error: fetched.error,
        }
      }

      const contentType = fetched.contentType
      const sourceText = fetched.text
      const headSnippet = sourceText.trimStart().slice(0, 64).toLowerCase()
      if (
        contentType.includes('text/html') ||
        headSnippet.startsWith('<!doctype html') ||
        headSnippet.startsWith('<html')
      ) {
        return {
          ok: false,
          status: this.getStatus(),
          error: this.t('settings.userscripts.errNotScriptContent'),
        }
      }

      const parsedPathName = path.posix.basename(new URL(normalizedUrl).pathname || '')
      const fileName =
        parsedPathName && parsedPathName !== '/'
          ? parsedPathName
          : 'remote.user.js'

      return this.importSourceText({
        sourceText,
        fileName,
        sourcePath: null,
        sourceUrl: normalizedUrl,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errDownloadFailed', { detail: msg }),
      }
    }
  }

  async setScriptEnabled(scriptId: string, enabled: boolean): Promise<UserscriptActionResult> {
    const found = this.config.scripts.find((s) => s.id === scriptId)
    if (!found) {
      return { ok: false, status: this.getStatus(), error: 'Script not found' }
    }
    this.config.scripts = this.config.scripts.map((s) =>
      s.id === scriptId ? { ...s, enabled: Boolean(enabled) } : s,
    )
    this.saveConfig()
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async reloadScriptFromSource(scriptId: string): Promise<UserscriptActionResult> {
    const found = this.config.scripts.find((s) => s.id === scriptId)
    if (!found || (!found.sourcePath && !found.sourceUrl)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: this.t('settings.userscripts.errSourceMissing'),
      }
    }
    const res = found.sourcePath
      ? await this.importFile(found.sourcePath)
      : await this.importUrl(found.sourceUrl!)
    return {
      ok: res.ok,
      status: res.status,
      ...(res.error ? { error: res.error } : {}),
    }
  }

  async removeScript(scriptId: string): Promise<UserscriptActionResult> {
    const safePath = this.resolveSafeScriptFilePath(scriptId)
    if (!safePath) {
      return { ok: false, status: this.getStatus(), error: 'Invalid script id' }
    }
    this.config.scripts = this.config.scripts.filter((s) => s.id !== scriptId)
    this.saveConfig()
    try {
      fs.rmSync(safePath, { force: true })
    } catch {
      // Ignore cleanup errors
    }
    const status = await this.syncExtension()
    return {
      ok: !status.error,
      status,
      ...(status.error ? { error: status.error } : {}),
    }
  }

  async resetConfig(): Promise<UserscriptHostStatus> {
    this.unloadExtension()
    this.stopRelayServer()
    this.cleanStagedDir()
    try {
      fs.rmSync(this.scriptsDir, { recursive: true, force: true })
      fs.rmSync(this.configPath, { force: true })
    } catch {
      // Ignore cleanup errors
    }
    this.config = { masterEnabled: false, clipboardReadEnabled: false, scripts: [] }
    return this.emitStatus(null)
  }

  dispose(): void {
    this.unloadExtension()
    this.stopRelayServer()
    this.gameSession = null
  }

  getRelayInfo(): { port: number; token: string } {
    return { port: this.relayPort, token: this.relayToken }
  }

  getMenuCommands(): UserscriptMenuCommand[] {
    if (!this.config.masterEnabled) return []
    const enabledOrder = new Map<string, number>()
    this.config.scripts.forEach((script, idx) => {
      if (script.enabled) {
        enabledOrder.set(script.id, idx)
      }
    })
    if (enabledOrder.size === 0) return []

    const commands: UserscriptMenuCommand[] = []
    for (const socketMap of this.menuCommandsBySocket.values()) {
      for (const cmd of socketMap.values()) {
        if (enabledOrder.has(cmd.scriptId)) {
          commands.push({ ...cmd })
        }
      }
    }
    commands.sort((a, b) => {
      const orderDiff = (enabledOrder.get(a.scriptId) ?? 0) - (enabledOrder.get(b.scriptId) ?? 0)
      if (orderDiff !== 0) return orderDiff
      return a.updatedAt - b.updatedAt
    })
    return commands
  }

  invokeMenuCommand(pageId: string, scriptId: string, menuId: string): boolean {
    if (!this.config.masterEnabled) return false
    const key = this.makeMenuKey(pageId, scriptId, menuId)
    for (const [socket, socketMap] of this.menuCommandsBySocket.entries()) {
      if (!socketMap.has(key)) continue
      if (socket.destroyed || !socket.writable) return false
      try {
        socket.write(
          encodeWsTextFrame(
            JSON.stringify({
              type: 'menu.invoke',
              pageId,
              scriptId,
              menuId,
            }),
          ),
        )
        return true
      } catch {
        return false
      }
    }
    return false
  }

  private makeMenuKey(pageId: string, scriptId: string, menuId: string): string {
    return `${pageId}\0${scriptId}\0${menuId}`
  }

  private closeAllMenuSockets(): void {
    for (const socket of this.menuSockets) {
      try {
        socket.destroy()
      } catch {
        // Ignore socket destroy error
      }
    }
    this.menuSockets.clear()
    this.menuCommandsBySocket.clear()
  }

  private upsertMenuCommandForSocket(
    socket: Socket,
    rawPageId: unknown,
    rawItem: unknown,
  ): void {
    if (!this.config.masterEnabled) return
    if (!rawItem || typeof rawItem !== 'object') return
    const item = rawItem as Record<string, unknown>
    const pageId = typeof rawPageId === 'string' ? rawPageId.trim().slice(0, 128) : ''
    const scriptId = typeof item.scriptId === 'string' ? item.scriptId.trim() : ''
    const menuId = typeof item.menuId === 'string' ? item.menuId.trim().slice(0, 128) : ''
    const caption = typeof item.caption === 'string' ? item.caption.slice(0, 120) : ''
    if (!pageId || !scriptId || !menuId || !caption.trim()) return

    const script = this.config.scripts.find((s) => s.id === scriptId && s.enabled)
    if (!script) return

    let socketMap = this.menuCommandsBySocket.get(socket)
    if (!socketMap) {
      socketMap = new Map()
      this.menuCommandsBySocket.set(socket, socketMap)
    }

    const key = this.makeMenuKey(pageId, scriptId, menuId)
    const existing = socketMap.get(key)
    if (!existing && socketMap.size >= MAX_MENU_COMMANDS_PER_SOCKET) {
      return
    }

    socketMap.set(key, {
      scriptId,
      scriptName: script.meta.name || String(item.scriptName || scriptId),
      pageId,
      menuId,
      caption,
      title: typeof item.title === 'string' ? item.title.slice(0, 240) : '',
      accessKey: typeof item.accessKey === 'string' ? item.accessKey.slice(0, 16) : '',
      updatedAt: existing?.updatedAt ?? Date.now(),
    })
  }

  private handleMenuWsMessage(socket: Socket, rawText: string): void {
    let parsed: Record<string, unknown>
    try {
      const obj = JSON.parse(rawText) as unknown
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return
      parsed = obj as Record<string, unknown>
    } catch {
      return
    }

    const msgType = parsed.type
    if (msgType === 'menu.ping') return

    const socketMap = this.menuCommandsBySocket.get(socket)
    if (!socketMap) return

    if (msgType === 'menu.syncAll') {
      socketMap.clear()
      const pages = Array.isArray(parsed.pages) ? parsed.pages : []
      for (const page of pages) {
        if (!page || typeof page !== 'object') continue
        const p = page as { pageId?: unknown; menus?: unknown }
        const menus = Array.isArray(p.menus) ? p.menus : []
        for (const item of menus) {
          this.upsertMenuCommandForSocket(socket, p.pageId, item)
        }
      }
      return
    }

    if (msgType === 'menu.register') {
      this.upsertMenuCommandForSocket(socket, parsed.pageId, parsed.item)
      return
    }

    if (msgType === 'menu.unregister') {
      const pageId = typeof parsed.pageId === 'string' ? parsed.pageId.trim() : ''
      const scriptId = typeof parsed.scriptId === 'string' ? parsed.scriptId.trim() : ''
      const menuId = typeof parsed.menuId === 'string' ? parsed.menuId.trim() : ''
      if (pageId && scriptId && menuId) {
        socketMap.delete(this.makeMenuKey(pageId, scriptId, menuId))
      }
      return
    }

    if (msgType === 'menu.clearPage') {
      const pageId = typeof parsed.pageId === 'string' ? parsed.pageId.trim() : ''
      if (!pageId) return
      for (const [key, cmd] of socketMap.entries()) {
        if (cmd.pageId === pageId) {
          socketMap.delete(key)
        }
      }
    }
  }

  private handleRelayUpgrade(req: http.IncomingMessage, socket: Socket): void {
    let reqUrl: URL
    try {
      reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1')
    } catch {
      socket.destroy()
      return
    }
    if (reqUrl.pathname !== '/menu-ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const key = req.headers['sec-websocket-key']
    if (
      !this.verifyRelayToken(reqUrl.searchParams.get('token') ?? undefined) ||
      typeof key !== 'string'
    ) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      socket.destroy()
      return
    }

    socket.write(buildWsHandshakeResponse(key))
    this.menuSockets.add(socket)
    this.menuCommandsBySocket.set(socket, new Map())

    let buf: Buffer = Buffer.alloc(0)
    socket.on('data', (chunk: Buffer) => {
      const parsed = consumeWsFrames(buf, chunk, {
        maxFrameBytes: DEFAULT_MAX_WS_FRAME_BYTES,
        maxBufferBytes: DEFAULT_MAX_WS_BUFFER_BYTES,
      })
      buf = parsed.nextBuffer
      if (parsed.overflow || parsed.closed) {
        buf = Buffer.alloc(0)
        socket.destroy()
        return
      }
      for (const pingPayload of parsed.pingPayloads) {
        socket.write(encodeWsFrame(0xA, pingPayload))
      }
      for (const text of parsed.textMessages) {
        this.handleMenuWsMessage(socket, text)
      }
    })

    const cleanup = () => {
      buf = Buffer.alloc(0)
      this.menuSockets.delete(socket)
      this.menuCommandsBySocket.delete(socket)
    }
    socket.on('close', cleanup)
    socket.on('error', cleanup)
  }

  private async ensureRelayServer(): Promise<number> {
    if (this.relayServer && this.relayPort > 0) {
      return this.relayPort
    }
    if (this.relayStartPromise) {
      return this.relayStartPromise
    }
    this.relayStartPromise = (async () => {
      const server = http.createServer((req, res) => {
        void this.handleRelayRequest(req, res)
      })
      server.on('upgrade', (req, socket) => {
        this.handleRelayUpgrade(req, socket as Socket)
      })
      server.unref()
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          server.removeListener('error', reject)
          resolve()
        })
      })
      this.relayServer = server
      this.relayPort = (server.address() as AddressInfo).port
      return this.relayPort
    })()
    try {
      return await this.relayStartPromise
    } finally {
      this.relayStartPromise = null
    }
  }

  private stopRelayServer(): void {
    this.closeAllMenuSockets()
    const srv = this.relayServer
    this.relayServer = null
    this.relayPort = 0
    if (srv) {
      try {
        srv.closeAllConnections?.()
        srv.close()
      } catch {
        // Ignore close error
      }
    }
  }

  private verifyRelayToken(headerVal: string | string[] | undefined): boolean {
    const provided = Array.isArray(headerVal) ? headerVal[0] : headerVal
    if (typeof provided !== 'string' || !provided) return false
    const a = Buffer.from(provided, 'utf8')
    const b = Buffer.from(this.relayToken, 'utf8')
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  private async handleRelayRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const writeJson = (statusCode: number, body: unknown) => {
      if (res.writableEnded) return
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(body))
    }

    if (req.method !== 'POST' || req.url !== '/fetch') {
      writeJson(404, { ok: false, error: 'Not found' })
      return
    }
    if (!this.verifyRelayToken(req.headers['x-userscript-token'])) {
      writeJson(401, { ok: false, error: 'Unauthorized' })
      return
    }

    const chunks: Buffer[] = []
    let totalBytes = 0
    const MAX_REQ_BYTES = 2 * 1024 * 1024
    try {
      for await (const chunk of req) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        totalBytes += buf.length
        if (totalBytes > MAX_REQ_BYTES) {
          writeJson(413, { ok: false, error: 'Payload too large' })
          return
        }
        chunks.push(buf)
      }
    } catch (err) {
      writeJson(400, { ok: false, error: err instanceof Error ? err.message : String(err) })
      return
    }

    let parsed: {
      url?: unknown
      method?: unknown
      headers?: unknown
      data?: unknown
      timeout?: unknown
      responseType?: unknown
      anonymous?: unknown
    }
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof parsed
    } catch {
      writeJson(400, { ok: false, error: 'Invalid JSON' })
      return
    }

    const rawUrl = typeof parsed.url === 'string' ? parsed.url.trim() : ''
    let targetUrl: URL
    try {
      targetUrl = new URL(rawUrl)
    } catch {
      writeJson(400, { ok: false, error: 'Invalid URL' })
      return
    }
    if (
      (targetUrl.protocol !== 'http:' && targetUrl.protocol !== 'https:') ||
      isBlockedRemoteHostname(targetUrl.hostname)
    ) {
      writeJson(403, { ok: false, error: 'Blocked URL' })
      return
    }

    const method =
      typeof parsed.method === 'string' && parsed.method.trim()
        ? parsed.method.trim().toUpperCase()
        : 'GET'
    const timeoutMs =
      typeof parsed.timeout === 'number' && parsed.timeout > 0
        ? Math.min(60_000, parsed.timeout)
        : REMOTE_FETCH_TIMEOUT_MS
    const responseType =
      typeof parsed.responseType === 'string' ? parsed.responseType.toLowerCase() : 'text'

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)

    try {
      const fetchInit: RequestInit = {
        method,
        signal: controller.signal,
        credentials: parsed.anonymous ? 'omit' : 'include',
      }
      if (parsed.headers && typeof parsed.headers === 'object' && !Array.isArray(parsed.headers)) {
        const cleanHeaders: Record<string, string> = {}
        for (const [k, v] of Object.entries(parsed.headers as Record<string, unknown>)) {
          if (typeof v === 'string' || typeof v === 'number') {
            cleanHeaders[k] = String(v)
          }
        }
        fetchInit.headers = cleanHeaders
      }
      if (parsed.data !== undefined && parsed.data !== null && method !== 'GET' && method !== 'HEAD') {
        fetchInit.body = String(parsed.data)
      }

      const fetcher =
        this.customFetchFn ??
        getElectronNetFetch() ??
        (this.gameSession && typeof this.gameSession.fetch === 'function'
          ? (u: string, init?: RequestInit) =>
              this.gameSession!.fetch(u, init as never) as unknown as Promise<Response>
          : fetch)

      const resp = await fetchWithSafeRedirects(fetcher, targetUrl.toString(), fetchInit, {
        allowHttp: true,
      })
      const responseHeadersArray: Array<[string, string]> = []
      const headerLines: string[] = []
      resp.headers.forEach((value, name) => {
        responseHeadersArray.push([name, value])
        headerLines.push(`${name}: ${value}`)
      })

      const bodyBuf = await readResponseBytesLimited(resp, MAX_RELAY_RESPONSE_BYTES)
      let responseText = ''
      let responseBase64: string | null = null
      if (responseType === 'arraybuffer' || responseType === 'blob') {
        responseBase64 = bodyBuf.toString('base64')
      } else {
        responseText = bodyBuf.toString('utf8')
      }

      writeJson(200, {
        ok: true,
        result: {
          finalUrl: resp.url || targetUrl.toString(),
          status: resp.status,
          statusText: resp.statusText || '',
          responseHeaders: headerLines.join('\r\n'),
          responseHeadersArray,
          responseText,
          responseBase64,
          mimeType: resp.headers.get('content-type') || '',
          responseType,
        },
      })
    } catch (err) {
      writeJson(200, {
        ok: false,
        timedOut,
        error: timedOut ? 'Timeout' : err instanceof Error ? err.message : String(err),
      })
    } finally {
      clearTimeout(timer)
    }
  }

  private unloadExtension(): void {
    this.closeAllMenuSockets()
    if (this.gameSession && this.loadedExtension) {
      try {
        this.gameSession.extensions.removeExtension(this.loadedExtension.id)
      } catch {
        // Ignore removal error
      }
    }
    this.loadedExtension = null
  }

  private cleanStagedDir(): void {
    try {
      fs.rmSync(this.stagedDir, { recursive: true, force: true })
    } catch {
      // Ignore cleanup error
    }
  }

  private syncExtension(): Promise<UserscriptHostStatus> {
    const run = this.syncChain.then(() => this.syncExtensionSerialized())
    this.syncChain = run.catch(() => this.getStatus())
    return run
  }

  private async syncExtensionSerialized(): Promise<UserscriptHostStatus> {
    this.unloadExtension()
    this.cleanStagedDir()

    if (!this.config.masterEnabled) {
      this.stopRelayServer()
      return this.emitStatus(null)
    }

    const activeScripts = this.config.scripts.filter((s) => {
      if (!s.enabled || s.effectiveMatches.length === 0) return false
      const safePath = this.resolveSafeScriptFilePath(s.id)
      return Boolean(safePath && fs.existsSync(safePath))
    })
    if (activeScripts.length === 0 || !this.gameSession) {
      this.stopRelayServer()
      return this.emitStatus(null)
    }

    try {
      await this.ensureRelayServer()
      this.stageExtensionFiles(activeScripts)
      const ext = await this.gameSession.extensions.loadExtension(this.stagedDir, {
        allowFileAccess: false,
      })
      if (!this.gameSession || !this.config.masterEnabled) {
        try {
          this.gameSession?.extensions.removeExtension(ext.id)
        } catch {
          // Ignore
        }
        this.stopRelayServer()
        return this.emitStatus(null)
      }
      this.loadedExtension = ext
      return this.emitStatus(null)
    } catch (err) {
      this.stopRelayServer()
      const msg = err instanceof Error ? err.message : String(err)
      return this.emitStatus(msg)
    }
  }

  private stageExtensionFiles(activeScripts: UserscriptItem[]): void {
    fs.mkdirSync(path.join(this.stagedDir, 'scripts'), { recursive: true })

    const channelSecret = crypto.randomBytes(12).toString('hex')
    const reqEvent = `__gbf_us_req_${channelSecret}`
    const resEvent = `__gbf_us_res_${channelSecret}`

    const allMatches = Array.from(
      new Set(activeScripts.flatMap((s) => s.effectiveMatches)),
    )

    const contentScripts: Array<{
      matches: string[]
      exclude_matches: string[]
      js: string[]
      run_at: 'document_start' | 'document_end' | 'document_idle'
      world: 'ISOLATED' | 'MAIN'
      all_frames: boolean
    }> = [
      {
        matches: allMatches,
        exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
        js: ['bridge.js'],
        run_at: 'document_start',
        world: 'ISOLATED',
        all_frames: false,
      },
    ]

    for (const item of activeScripts) {
      const scriptFile = this.resolveSafeScriptFilePath(item.id)
      if (!scriptFile) continue
      const sourceText = fs.readFileSync(scriptFile, 'utf8')
      const relRunner = `scripts/${item.id}.runner.js`
      fs.writeFileSync(
        path.join(this.stagedDir, relRunner),
        buildUserscriptRunner({ item, sourceText, reqEvent, resEvent }),
        'utf8',
      )
      contentScripts.push({
        matches: [...item.effectiveMatches],
        exclude_matches: [...EXCLUDED_USERSCRIPT_AUTH_PATTERNS],
        js: [relRunner],
        run_at: mapRunAtToMv3(item.meta.runAt),
        world: 'MAIN',
        all_frames: false,
      })
    }

    fs.writeFileSync(
      path.join(this.stagedDir, 'background.js'),
      buildBackgroundScript(this.relayPort, this.relayToken),
      'utf8',
    )
    fs.writeFileSync(
      path.join(this.stagedDir, 'bridge.js'),
      buildIsolatedBridgeScript(reqEvent, resEvent),
      'utf8',
    )
    fs.writeFileSync(
      path.join(this.stagedDir, 'manifest.json'),
      JSON.stringify(
        {
          manifest_version: 3,
          name: 'GBF Experimental Userscript Host',
          version: '1.0.0',
          permissions: ['storage'],
          host_permissions: buildConnectHostPermissions(activeScripts),
          background: { service_worker: 'background.js' },
          content_scripts: contentScripts,
        },
        null,
        2,
      ),
      'utf8',
    )
  }
}
