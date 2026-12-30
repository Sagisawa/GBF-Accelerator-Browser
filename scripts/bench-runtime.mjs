#!/usr/bin/env node
/**
 * Deterministic local runtime benchmark suite (Tier L1, offline loopback only).
 *
 * Measures three core runtime dimensions without ever touching real GBF accounts
 * or external servers:
 *   1. `startup`     - Full `out/main/index.js` cold-startup breakdown across
 *                      appReady / windowShown / shellLoaded / engineReady /
 *                      sessionReady / navigationCommitted / gameLoaded.
 *   2. `accel`       - End-to-end deterministic proxy & cache acceleration using
 *                      a local TLS mock upstream (fixed artificial RTT, default
 *                      120ms) + real `resources/engine/` Go sidecar + real
 *                      `certVerifier.ts` CA pinning + real Electron
 *                      `WebContentsView` (`directMock` vs `proxyColdMiss` vs
 *                      `proxyDiskHit` vs `proxyRamHit` vs `shellOverhead`).
 *   3. `multiwindow` - Real multi-window & hibernate memory ladder
 *                      (`singleWindow` -> `+detachedToolPanel` -> `+companion`
 *                      -> `+secondProfile` -> `afterHibernateSecondProfile`).
 *
 * Usage:
 *   pnpm build && pnpm bench:runtime
 *   pnpm bench:runtime --only accel --rtt 120
 *   pnpm bench:runtime --compare
 *   pnpm bench:runtime --record --label v1.9.0
 *   pnpm bench:runtime --json
 */
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import {
  compareMetricMaps,
  findLatestBaselineEntry,
  formatComparisonTable,
  round1,
  round2,
  summarizeSamples,
} from './bench-stats.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT_DIR, 'out')
const MAIN_ENTRY = path.join(OUT_DIR, 'main', 'index.js')
const PRELOAD_DIR = path.join(OUT_DIR, 'preload')
const DEFAULT_BASELINE_PATH = path.join(ROOT_DIR, 'benchmarks', 'baselines.json')

const BENCH_GAME_HOST = 'game.granbluefantasy.jp'
const BENCH_CDN_HOSTS = [
  'prd-game-a1-granbluefantasy.akamaized.net',
  'prd-game-a2-granbluefantasy.akamaized.net',
  'prd-game-a3-granbluefantasy.akamaized.net',
]
const ALLOWED_MOCK_HOSTS = new Set([BENCH_GAME_HOST, ...BENCH_CDN_HOSTS])

// ---------------------------------------------------------------------------
// Synthetic valid PNG generator (zero external dependencies)
// ---------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    tbl[n] = c >>> 0
  }
  return tbl
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

function createSyntheticPng(width, height, seed) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const rowStride = 1 + width * 4
  const raw = Buffer.alloc(rowStride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride
    raw[rowStart] = 0 // filter none
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4
      raw[idx] = (x * 7 + y * 3 + seed * 29) & 0xff
      raw[idx + 1] = (x * 11 + y * 5 + seed * 47) & 0xff
      raw[idx + 2] = (x * 13 + y * 17 + seed * 71) & 0xff
      raw[idx + 3] = 255
    }
  }
  // Low compression keeps realistic sprite payload sizes (~10-18 KB) while staying valid PNG.
  const idat = zlib.deflateSync(raw, { level: 1 })
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

// ---------------------------------------------------------------------------
// CLI arg parsing
// ---------------------------------------------------------------------------
function parseCliArgs(argv) {
  const opts = {
    suites: new Set(['startup', 'accel', 'multiwindow']),
    startupRuns: 3,
    accelRuns: 5,
    rttMs: 120,
    comparePath: null,
    recordPath: null,
    label: null,
    json: false,
    strict: false,
  }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const next = argv[i + 1]
    if (arg === '--json') {
      opts.json = true
    } else if (arg === '--strict') {
      opts.strict = true
    } else if (arg === '--compare') {
      if (next && !next.startsWith('--')) {
        opts.comparePath = path.resolve(ROOT_DIR, next)
        i += 1
      } else {
        opts.comparePath = DEFAULT_BASELINE_PATH
      }
    } else if (arg.startsWith('--compare=')) {
      opts.comparePath = path.resolve(ROOT_DIR, arg.slice('--compare='.length))
    } else if (arg === '--record') {
      if (next && !next.startsWith('--')) {
        opts.recordPath = path.resolve(ROOT_DIR, next)
        i += 1
      } else {
        opts.recordPath = DEFAULT_BASELINE_PATH
      }
    } else if (arg.startsWith('--record=')) {
      opts.recordPath = path.resolve(ROOT_DIR, arg.slice('--record='.length))
    } else if (arg === '--only' && next) {
      opts.suites = new Set(
        next
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
      i += 1
    } else if (arg.startsWith('--only=')) {
      opts.suites = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      )
    } else if (arg === '--startup-runs' && next) {
      const n = Number.parseInt(next, 10)
      if (Number.isFinite(n) && n >= 1 && n <= 15) opts.startupRuns = n
      i += 1
    } else if (arg.startsWith('--startup-runs=')) {
      const n = Number.parseInt(arg.slice('--startup-runs='.length), 10)
      if (Number.isFinite(n) && n >= 1 && n <= 15) opts.startupRuns = n
    } else if (arg === '--accel-runs' && next) {
      const n = Number.parseInt(next, 10)
      if (Number.isFinite(n) && n >= 1 && n <= 20) opts.accelRuns = n
      i += 1
    } else if (arg.startsWith('--accel-runs=')) {
      const n = Number.parseInt(arg.slice('--accel-runs='.length), 10)
      if (Number.isFinite(n) && n >= 1 && n <= 20) opts.accelRuns = n
    } else if (arg === '--rtt' && next) {
      const n = Number.parseInt(next, 10)
      if (Number.isFinite(n) && n >= 0 && n <= 1000) opts.rttMs = n
      i += 1
    } else if (arg.startsWith('--rtt=')) {
      const n = Number.parseInt(arg.slice('--rtt='.length), 10)
      if (Number.isFinite(n) && n >= 0 && n <= 1000) opts.rttMs = n
    } else if (arg === '--label' && next) {
      opts.label = next.trim()
      i += 1
    } else if (arg.startsWith('--label=')) {
      opts.label = arg.slice('--label='.length).trim()
    }
  }
  return opts
}

function allocateFreePort(exclude = 0) {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => {
        if (port && port !== exclude) resolve(port)
        else reject(new Error('Failed to allocate loopback port'))
      })
    })
  })
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ===========================================================================
// PART A: Electron Worker for Suite 2 (`accel` - Go Sidecar + Local RTT Mock)
// ===========================================================================
if (process.versions.electron && process.env.GBF_BENCH_WORKER === 'accel') {
  const require = createRequire(import.meta.url)
  const { app, BaseWindow, session, WebContentsView } = require('electron')

  const tmpDir = process.env.GBF_BENCH_ACCEL_TMP
  const helpersPath = process.env.GBF_BENCH_ACCEL_HELPERS
  const outputPath = process.env.GBF_BENCH_ACCEL_OUT
  const rttMs = Number.parseInt(process.env.GBF_BENCH_ACCEL_RTT_MS || '120', 10)
  const accelRuns = Number.parseInt(process.env.GBF_BENCH_ACCEL_RUNS || '5', 10)
  const dbg = (...args) => {
    if (process.env.GBF_BENCH_DEBUG === '1') {
      console.error('[bench:accel:dbg]', ...args)
    }
  }

  assert.ok(tmpDir && helpersPath && outputPath, 'Missing accel worker env')
  app.setPath('userData', path.join(tmpDir, 'electron-userdata'))
  app.setPath('sessionData', path.join(tmpDir, 'electron-session'))
  app.on('window-all-closed', () => {})

  const {
    discoverEngineBootstrapConfigAsync,
    loadAndVerifyLocalCa,
    verifyPinnedLocalCert,
    buildSyntheticX509Pem,
  } = require(helpersPath)

  function buildAccelWorkload() {
    const sprites = new Map()
    const spriteUrls = []
    for (let i = 0; i < 36; i += 1) {
      const host = BENCH_CDN_HOSTS[i % BENCH_CDN_HOSTS.length]
      const relPath = `/assets_en/img/sp/bench/sprite_${String(i).padStart(2, '0')}.png`
      sprites.set(relPath, createSyntheticPng(64, 64, i + 1))
      spriteUrls.push(`https://${host}${relPath}`)
    }

    const scripts = new Map()
    const scriptUrls = []
    for (let i = 1; i <= 2; i += 1) {
      const relPath = `/assets_en/js/bench_app_${i}.js`
      const padding = '/*gbf-bench-js*/'.repeat(1200)
      const body = `window.__benchScripts = (window.__benchScripts || 0) + 1;\n${padding}\n`
      scripts.set(relPath, Buffer.from(body, 'utf8'))
      scriptUrls.push(`https://${BENCH_CDN_HOSTS[0]}${relPath}`)
    }

    const audios = new Map()
    const audioUrls = []
    for (let i = 0; i < 4; i += 1) {
      const relPath = `/assets_en/sound/bench_se_${i}.mp3`
      const body = Buffer.alloc(24 * 1024, 0x41 + i)
      audios.set(relPath, body)
      audioUrls.push(`https://${BENCH_CDN_HOSTS[1]}${relPath}`)
    }

    const apiUrls = []
    for (let i = 0; i < 5; i += 1) {
      apiUrls.push(`https://${BENCH_GAME_HOST}/rest/bench/api_${i}`)
    }

    const pageHtml = `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>GBF Local Deterministic Bench</title>
  ${scriptUrls.map((u) => `<script src="${u}"></script>`).join('\n  ')}
</head>
<body style="margin:0;padding:0;background:#111;">
  <div id="mobage-game-container" style="position:relative;left:64px;width:320px;height:600px;">
    <canvas id="bench-canvas" width="320" height="240"></canvas>
    <div id="sprites"></div>
  </div>
  <div id="submenu" style="position:fixed;right:0;top:0;width:384px;height:600px;"></div>
  <script>
    window.__benchDonePromise = (async () => {
      const t0 = performance.now();
      const spriteUrls = ${JSON.stringify(spriteUrls)};
      const audioUrls = ${JSON.stringify(audioUrls)};
      const apiUrls = ${JSON.stringify(apiUrls)};
      const container = document.getElementById('sprites');
      const canvas = document.getElementById('bench-canvas');
      const ctx = canvas.getContext('2d');

      const imgPromises = spriteUrls.map((url, idx) => new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.width = 32;
        img.height = 32;
        img.onload = () => {
          if (ctx && idx < 12) {
            ctx.drawImage(img, (idx % 6) * 48, Math.floor(idx / 6) * 48, 44, 44);
          }
          resolve({ ok: img.naturalWidth === 64 });
        };
        img.onerror = () => resolve({ ok: false });
        img.src = url;
        container.appendChild(img);
      }));

      const audioPromises = audioUrls.map((url) =>
        fetch(url, { mode: 'cors' })
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('HTTP ' + r.status))))
          .then((buf) => ({ ok: buf.byteLength === 24 * 1024 }))
          .catch(() => ({ ok: false }))
      );

      const apiPromises = apiUrls.map((url) =>
        fetch(url)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))))
          .then((data) => ({ ok: Boolean(data && data.ok) }))
          .catch(() => ({ ok: false }))
      );

      const [imgs, auds, staticDoneMs] = await Promise.all([
        Promise.all(imgPromises),
        Promise.all(audioPromises),
      ]).then(([imgRes, audRes]) => [imgRes, audRes, Math.round(performance.now() - t0)]);

      const apis = await Promise.all(apiPromises);

      return {
        scriptsLoaded: window.__benchScripts || 0,
        imgOk: imgs.filter((x) => x.ok).length,
        imgTotal: imgs.length,
        audioOk: auds.filter((x) => x.ok).length,
        audioTotal: auds.length,
        apiOk: apis.filter((x) => x.ok).length,
        apiTotal: apis.length,
        staticAssetsMs: staticDoneMs,
        pageScriptMs: Math.round(performance.now() - t0),
      };
    })();
  </script>
</body>
</html>`

    return {
      sprites,
      scripts,
      audios,
      pageHtml: Buffer.from(pageHtml, 'utf8'),
      staticAssetCount: sprites.size + scripts.size + audios.size,
      dynamicApiCount: apiUrls.length,
      totalRequestsPerLoad: 1 + sprites.size + scripts.size + audios.size + apiUrls.length,
    }
  }

  function startMockUpstreamProxy(workload, simulatedRttMs) {
    const caKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const leafKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
    const now = Date.now()
    const notBefore = new Date(now - 24 * 60 * 60 * 1000)
    const notAfter = new Date(now + 30 * 24 * 60 * 60 * 1000)

    const caPem = buildSyntheticX509Pem({
      commonName: 'GBF Bench Mock Origin CA',
      issuerName: 'GBF Bench Mock Origin CA',
      issuerPrivateKey: caKeys.privateKey,
      subjectPublicKey: caKeys.publicKey,
      notBefore,
      notAfter,
      isCa: true,
      serial: 1,
    })
    const leafPem = buildSyntheticX509Pem({
      commonName: BENCH_GAME_HOST,
      issuerName: 'GBF Bench Mock Origin CA',
      issuerPrivateKey: caKeys.privateKey,
      subjectPublicKey: leafKeys.publicKey,
      notBefore,
      notAfter,
      sanDnsNames: Array.from(ALLOWED_MOCK_HOSTS),
      serial: 2,
    })
    const leafKeyPem = leafKeys.privateKey.export({ type: 'pkcs8', format: 'pem' })
    const caCert = new crypto.X509Certificate(caPem)

    const stats = {
      staticRequests: 0,
      dynamicRequests: 0,
      blockedConnects: 0,
    }

    const innerHttps = https.createServer(
      {
        key: leafKeyPem,
        cert: leafPem,
        ALPNProtocols: ['http/1.1'],
      },
      (req, res) => {
        const parsed = new URL(req.url || '/', `https://${BENCH_GAME_HOST}`)
        const pathname = parsed.pathname
        const sendWithRtt = (statusCode, headers, body) => {
          const respond = () => {
            if (res.destroyed) return
            res.writeHead(statusCode, {
              'Content-Length': String(body.length),
              Connection: 'keep-alive',
              ...headers,
            })
            res.end(body)
          }
          if (simulatedRttMs > 0) {
            setTimeout(respond, simulatedRttMs)
          } else {
            respond()
          }
        }

        if (pathname === '/bench/page.html') {
          stats.dynamicRequests += 1
          sendWithRtt(
            200,
            {
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store',
            },
            workload.pageHtml,
          )
          return
        }

        if (pathname.startsWith('/rest/bench/')) {
          stats.dynamicRequests += 1
          const payload = Buffer.from(
            JSON.stringify({ ok: true, endpoint: pathname, ts: Date.now() }),
            'utf8',
          )
          sendWithRtt(
            200,
            {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
            },
            payload,
          )
          return
        }

        if (workload.sprites.has(pathname)) {
          stats.staticRequests += 1
          sendWithRtt(
            200,
            {
              'Content-Type': 'image/png',
              'Cache-Control': 'public, max-age=31536000',
              'Access-Control-Allow-Origin': `https://${BENCH_GAME_HOST}`,
              'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
              ETag: `"${pathname}"`,
            },
            workload.sprites.get(pathname),
          )
          return
        }

        if (workload.scripts.has(pathname)) {
          stats.staticRequests += 1
          sendWithRtt(
            200,
            {
              'Content-Type': 'application/javascript; charset=utf-8',
              'Cache-Control': 'public, max-age=31536000',
              'Access-Control-Allow-Origin': `https://${BENCH_GAME_HOST}`,
              'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
              ETag: `"${pathname}"`,
            },
            workload.scripts.get(pathname),
          )
          return
        }

        if (workload.audios.has(pathname)) {
          stats.staticRequests += 1
          sendWithRtt(
            200,
            {
              'Content-Type': 'audio/mpeg',
              'Cache-Control': 'public, max-age=31536000',
              'Access-Control-Allow-Origin': `https://${BENCH_GAME_HOST}`,
              'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
              ETag: `"${pathname}"`,
            },
            workload.audios.get(pathname),
          )
          return
        }

        sendWithRtt(404, { 'Content-Type': 'text/plain' }, Buffer.from('Not Found'))
      },
    )
    innerHttps.on('tlsClientError', () => {})

    const activeSockets = new Set()
    const proxyServer = http.createServer((_req, res) => {
      res.writeHead(403, { 'Content-Type': 'text/plain' })
      res.end('Bench mock upstream only allows CONNECT to local synthetic bench hosts')
    })

    proxyServer.on('connect', (req, clientSocket, head) => {
      const targetHost = String(req.url || '').split(':')[0].trim().toLowerCase()
      if (!ALLOWED_MOCK_HOSTS.has(targetHost)) {
        stats.blockedConnects += 1
        clientSocket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        clientSocket.destroy()
        return
      }
      activeSockets.add(clientSocket)
      clientSocket.on('close', () => activeSockets.delete(clientSocket))
      clientSocket.on('error', () => {
        if (!clientSocket.destroyed) clientSocket.destroy()
      })
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n', () => {
        if (head && head.length > 0) {
          clientSocket.unshift(head)
        }
        innerHttps.emit('connection', clientSocket)
      })
    })

    return new Promise((resolve, reject) => {
      proxyServer.once('error', reject)
      proxyServer.listen(0, '127.0.0.1', () => {
        const addr = proxyServer.address()
        assert.ok(addr && typeof addr === 'object')
        resolve({
          port: addr.port,
          caCert,
          getStats: () => ({ ...stats }),
          resetStats: () => {
            stats.staticRequests = 0
            stats.dynamicRequests = 0
          },
          close: async () => {
            for (const s of activeSockets) {
              if (!s.destroyed) s.destroy()
            }
            proxyServer.closeAllConnections?.()
            innerHttps.closeAllConnections?.()
            await new Promise((r) => proxyServer.close(() => r()))
          },
        })
      })
    })
  }

  async function spawnIsolatedGoEngine(binaryPath, baseDir, cacheDir, mockUpstreamPort) {
    const proxyPort = await allocateFreePort()
    const controlPort = await allocateFreePort(proxyPort)
    fs.mkdirSync(baseDir, { recursive: true })
    fs.mkdirSync(cacheDir, { recursive: true })

    const cfg = {
      listen_host: '127.0.0.1',
      listen_port: proxyPort,
      control_port: controlPort,
      allow_lan: false,
      direct_mode: false,
      upstream_proxy: `http://127.0.0.1:${mockUpstreamPort}`,
      verify_upstream_tls: false,
      cache_dir: cacheDir,
      enable_ram_cache: true,
      ram_cache_max_mb: 256,
      enable_browser_cache: true,
      enable_auto_repair: false,
      enable_prefetch: false,
      enable_ram_warmup: false,
      enable_api_telemetry: true,
      clean_zombies: false,
      auto_system_proxy: false,
      auto_start: false,
    }
    fs.writeFileSync(path.join(baseDir, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8')

    const trySpawn = (extraFlags) =>
      new Promise((resolve, reject) => {
        const args = [
          '-nogui',
          ...extraFlags,
          '-base-dir',
          baseDir,
          '-proxy-port',
          String(proxyPort),
          '-control-port',
          String(controlPort),
        ]
        const child = spawn(binaryPath, args, {
          cwd: path.dirname(binaryPath),
          stdio: ['pipe', 'ignore', 'pipe'],
          windowsHide: true,
        })
        let stderr = ''
        child.stderr?.on('data', (chunk) => {
          stderr += chunk.toString('utf8')
        })
        let settled = false
        child.once('error', (err) => {
          if (!settled) {
            settled = true
            reject(err)
          }
        })
        child.once('exit', (code) => {
          if (!settled) {
            settled = true
            reject(new Error(`Go sidecar exited early (code=${code}): ${stderr.slice(0, 300)}`))
          }
        })

        const deadline = Date.now() + 12_000
        const poll = async () => {
          while (!settled && Date.now() < deadline) {
            try {
              const resp = await fetch(`http://127.0.0.1:${controlPort}/api/config`, {
                signal: AbortSignal.timeout(800),
              })
              if (resp.ok) {
                settled = true
                resolve(child)
                return
              }
            } catch {
              // Wait for Go control listener
            }
            await delay(40)
          }
          if (!settled) {
            settled = true
            try {
              child.kill()
            } catch {
              // Best effort
            }
            reject(new Error(`Timed out waiting for Go sidecar on :${controlPort}`))
          }
        }
        void poll()
      })

    let child
    try {
      child = await trySpawn(['-watch-stdin', '-managed'])
    } catch {
      try {
        child = await trySpawn(['-watch-stdin'])
      } catch {
        child = await trySpawn([])
      }
    }

    const fetchStatus = async () => {
      const resp = await fetch(`http://127.0.0.1:${controlPort}/api/status`, {
        signal: AbortSignal.timeout(3000),
      })
      assert.equal(resp.ok, true, `/api/status returned ${resp.status}`)
      return resp.json()
    }

    const clearRamOnly = async () => {
      const resp = await fetch(
        `http://127.0.0.1:${controlPort}/api/cache/clear?ram_only=true`,
        { method: 'POST', signal: AbortSignal.timeout(5000) },
      )
      assert.equal(resp.ok, true, `/api/cache/clear?ram_only=true returned ${resp.status}`)
      return resp.json()
    }

    const stop = async () => {
      if (!child || child.killed) return
      const exitPromise = new Promise((resolve) => {
        child.once('exit', () => resolve())
      })
      try {
        child.stdin?.end()
      } catch {
        // Ignore
      }
      await Promise.race([exitPromise, delay(1500)])
      if (child.exitCode === null) {
        try {
          child.kill()
        } catch {
          // Ignore
        }
        await Promise.race([exitPromise, delay(1500)])
      }
    }

    return { proxyPort, controlPort, fetchStatus, clearRamOnly, stop }
  }

  async function runSinglePageLoad(view, sess, url, expectedWorkload) {
    // Always clear Chromium's own HTTP cache and navigate via about:blank first so
    // every subresource truly exercises the proxy / Go cache hierarchy instead of
    // Chromium's in-memory Blink cache.
    const withTimeout = (promise, label, ms = 15_000) =>
      Promise.race([
        promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Timed out (${ms}ms) at ${label} for ${url}`)), ms),
        ),
      ])

    // Swap SiteInstance via a data: document before clearing Chromium's HTTP cache so
    // neither Blink's in-renderer MemoryCache nor Chromium's disk cache short-circuits
    // the proxy / Go cache hierarchy on repeated loads.
    await withTimeout(
      view.webContents.loadURL('data:text/html,<!doctype html><title>reset</title>'),
      'reset-site-instance',
      8000,
    )
    await withTimeout(sess.clearCache(), 'clearCache', 8000)
    const t0 = performance.now()
    await withTimeout(view.webContents.loadURL(url), 'loadURL', 15_000)
    const pageMetrics = await withTimeout(
      view.webContents.executeJavaScript('window.__benchDonePromise'),
      'benchDonePromise',
      15_000,
    )
    const wallMs = round1(performance.now() - t0)
    assert.equal(
      pageMetrics.scriptsLoaded,
      2,
      `Expected 2 bench scripts loaded, got ${JSON.stringify(pageMetrics)}`,
    )
    assert.equal(
      pageMetrics.imgOk,
      expectedWorkload.sprites.size,
      `Expected all ${expectedWorkload.sprites.size} sprites loaded, got ${JSON.stringify(pageMetrics)}`,
    )
    assert.equal(
      pageMetrics.audioOk,
      expectedWorkload.audios.size,
      `Expected all ${expectedWorkload.audios.size} audio blobs loaded, got ${JSON.stringify(pageMetrics)}`,
    )
    assert.equal(
      pageMetrics.apiOk,
      expectedWorkload.dynamicApiCount,
      `Expected all ${expectedWorkload.dynamicApiCount} dynamic APIs loaded, got ${JSON.stringify(pageMetrics)}`,
    )
    return {
      wallMs,
      staticAssetsMs: pageMetrics.staticAssetsMs,
      pageScriptMs: pageMetrics.pageScriptMs,
    }
  }

  function attachReadOnlyCdpNetwork(wc) {
    wc.debugger.attach('1.3')
    return wc.debugger.sendCommand('Network.enable', {
      maxTotalBufferSize: 16 * 1024 * 1024,
      maxResourceBufferSize: 4 * 1024 * 1024,
      maxPostDataSize: 64 * 1024,
    })
  }

  app.whenReady().then(async () => {
    let mockUpstream = null
    let goEngine = null
    let win = null
    try {
      const discovery = await discoverEngineBootstrapConfigAsync({
        userDataDir: path.join(tmpDir, 'discover'),
        appRootDir: ROOT_DIR,
        skipHeuristicScan: true,
      })

      if (!discovery.binaryPath || !fs.existsSync(discovery.binaryPath)) {
        const skipped = {
          skipped: true,
          reason: 'Go engine binary not found in resources/engine (run `pnpm engine:sync` first)',
        }
        fs.writeFileSync(outputPath, JSON.stringify(skipped, null, 2), 'utf8')
        app.exit(0)
        return
      }

      const workload = buildAccelWorkload()
      dbg('starting mock upstream')
      mockUpstream = await startMockUpstreamProxy(workload, rttMs)
      dbg('mock upstream ready on', mockUpstream.port, 'spawning go', discovery.binaryPath)
      goEngine = await spawnIsolatedGoEngine(
        discovery.binaryPath,
        path.join(tmpDir, 'go-base'),
        path.join(tmpDir, 'go-cache'),
        mockUpstream.port,
      )
      dbg('go engine ready proxy=', goEngine.proxyPort, 'control=', goEngine.controlPort)

      const goCaBundle = await loadAndVerifyLocalCa(goEngine.proxyPort, goEngine.controlPort)
      dbg('ca pinned sha256=', goCaBundle.sha256.slice(0, 12))

      win = new BaseWindow({
        width: 960,
        height: 700,
        show: false,
        paintWhenInitiallyHidden: true,
      })

      // 1. Direct baseline against the local mock upstream (no Go sidecar)
      const directSession = session.fromPartition('persist:bench-direct')
      await directSession.setProxy({
        mode: 'fixed_servers',
        proxyRules: `http=127.0.0.1:${mockUpstream.port};https=127.0.0.1:${mockUpstream.port}`,
        proxyBypassRules: '127.0.0.1;localhost;<local>',
      })
      directSession.setCertificateVerifyProc((req, cb) => {
        const code = verifyPinnedLocalCert(
          {
            hostname: req.hostname,
            certificateData: req.certificate.data,
            certificateFingerprint: req.certificate.fingerprint,
            errorCode: req.errorCode,
            verificationResult: req.verificationResult,
          },
          mockUpstream.caCert,
        )
        cb(code)
      })
      const directView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          partition: 'persist:bench-direct',
        },
      })
      win.contentView.addChildView(directView)
      directView.setBounds({ x: 0, y: 0, width: 960, height: 700 })

      const directSamples = []
      const directStaticSamples = []
      for (let i = 0; i < 2; i += 1) {
        dbg('direct run', i)
        mockUpstream.resetStats()
        const res = await runSinglePageLoad(
          directView,
          directSession,
          `https://${BENCH_GAME_HOST}/bench/page.html?mode=direct&run=${i}`,
          workload,
        )
        dbg('direct run done', i, res)
        directSamples.push(res.wallMs)
        directStaticSamples.push(res.staticAssetsMs)
      }
      const directUpstream = mockUpstream.getStats()
      assert.equal(
        directUpstream.staticRequests,
        workload.staticAssetCount,
        `Direct mock must fetch all ${workload.staticAssetCount} static assets from upstream, got ${directUpstream.staticRequests}`,
      )
      win.contentView.removeChildView(directView)
      directView.webContents.close()

      // 2. Real Go Sidecar + real CA pinning + real gamePreload + real CDP Network.enable
      const proxySession = session.fromPartition('persist:bench-proxy')
      await proxySession.setProxy({
        mode: 'fixed_servers',
        proxyRules: `http=127.0.0.1:${goEngine.proxyPort};https=127.0.0.1:${goEngine.proxyPort}`,
        proxyBypassRules: '127.0.0.1;localhost;<local>',
      })
      proxySession.setCertificateVerifyProc((req, cb) => {
        const code = verifyPinnedLocalCert(
          {
            hostname: req.hostname,
            certificateData: req.certificate.data,
            certificateFingerprint: req.certificate.fingerprint,
            errorCode: req.errorCode,
            verificationResult: req.verificationResult,
          },
          goCaBundle.caCert,
        )
        cb(code)
      })

      const proxyView = new WebContentsView({
        webPreferences: {
          preload: path.join(PRELOAD_DIR, 'gamePreload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          partition: 'persist:bench-proxy',
        },
      })
      win.contentView.addChildView(proxyView)
      proxyView.setBounds({ x: 0, y: 0, width: 960, height: 700 })
      await proxyView.webContents.loadURL('about:blank')
      await attachReadOnlyCdpNetwork(proxyView.webContents)

      const readGoCounters = async () => {
        const st = await goEngine.fetchStatus()
        return {
          ramHits: st?.requests?.ram_hits ?? 0,
          diskHits: st?.requests?.disk_hits ?? 0,
          cacheMisses: st?.requests?.cache_misses ?? 0,
          totalApis: st?.requests?.total_apis ?? 0,
          version: st?.version ?? null,
        }
      }

      // Phase B: Cold cache miss (empty Go cache)
      dbg('phase B: cold miss')
      const beforeCold = await readGoCounters()
      mockUpstream.resetStats()
      const coldRes = await runSinglePageLoad(
        proxyView,
        proxySession,
        `https://${BENCH_GAME_HOST}/bench/page.html?mode=cold&run=0`,
        workload,
      )
      dbg('phase B done', coldRes)
      // Give Go async cache writer a brief beat to flush disk writes before clearing RAM.
      await delay(250)
      const afterCold = await readGoCounters()
      const coldUpstream = mockUpstream.getStats()

      // Phase C: Disk cache hit (evict RAM only, keep SSD cache)
      dbg('phase C: disk hit')
      await goEngine.clearRamOnly()
      const beforeDisk = await readGoCounters()
      mockUpstream.resetStats()
      const diskRes = await runSinglePageLoad(
        proxyView,
        proxySession,
        `https://${BENCH_GAME_HOST}/bench/page.html?mode=disk&run=0`,
        workload,
      )
      dbg('phase C done', diskRes)
      const afterDisk = await readGoCounters()
      const diskUpstream = mockUpstream.getStats()

      // Phase D: RAM SLRU hit (warm RAM, multiple measured iterations)
      dbg('phase D: ram hit')
      const ramSamples = []
      const ramStaticSamples = []
      const beforeRam = await readGoCounters()
      mockUpstream.resetStats()
      for (let i = 0; i < accelRuns; i += 1) {
        const res = await runSinglePageLoad(
          proxyView,
          proxySession,
          `https://${BENCH_GAME_HOST}/bench/page.html?mode=ram&run=${i}`,
          workload,
        )
        ramSamples.push(res.wallMs)
        ramStaticSamples.push(res.staticAssetsMs)
      }
      dbg('phase D done', ramSamples)
      const afterRam = await readGoCounters()
      const ramUpstream = mockUpstream.getStats()

      try {
        proxyView.webContents.debugger.detach()
      } catch {
        // Ignore
      }
      win.contentView.removeChildView(proxyView)
      proxyView.webContents.close()

      // Phase E: Bare WebContentsView (no gamePreload, no CDP) on the same warm RAM cache
      // to isolate shell instrumentation overhead.
      const bareView = new WebContentsView({
        webPreferences: {
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          partition: 'persist:bench-proxy',
        },
      })
      win.contentView.addChildView(bareView)
      bareView.setBounds({ x: 0, y: 0, width: 960, height: 700 })

      const bareRamSamples = []
      const beforeBare = await readGoCounters()
      mockUpstream.resetStats()
      for (let i = 0; i < accelRuns; i += 1) {
        const res = await runSinglePageLoad(
          bareView,
          proxySession,
          `https://${BENCH_GAME_HOST}/bench/page.html?mode=bare&run=${i}`,
          workload,
        )
        bareRamSamples.push(res.wallMs)
      }
      const afterBare = await readGoCounters()
      const bareUpstream = mockUpstream.getStats()
      win.contentView.removeChildView(bareView)
      bareView.webContents.close()

      // Enforce cache-hit validity so a broken proxy or cache miss cannot masquerade as a speedup.
      const coldMissDelta = afterCold.cacheMisses - beforeCold.cacheMisses
      const diskHitDelta = afterDisk.diskHits - beforeDisk.diskHits
      const diskRamHitDelta = afterDisk.ramHits - beforeDisk.ramHits
      const diskMissDelta = afterDisk.cacheMisses - beforeDisk.cacheMisses
      const ramHitDelta = afterRam.ramHits - beforeRam.ramHits
      const ramDiskHitDelta = afterRam.diskHits - beforeRam.diskHits
      const ramMissDelta = afterRam.cacheMisses - beforeRam.cacheMisses
      const bareRamHitDelta = afterBare.ramHits - beforeBare.ramHits
      const bareMissDelta = afterBare.cacheMisses - beforeBare.cacheMisses
      const expectedRamHits = workload.staticAssetCount * accelRuns

      assert.equal(
        coldUpstream.staticRequests,
        workload.staticAssetCount,
        `Cold miss must fetch all ${workload.staticAssetCount} static assets from upstream, got ${coldUpstream.staticRequests}`,
      )
      assert.equal(
        coldMissDelta,
        workload.staticAssetCount,
        `Cold miss must record ${workload.staticAssetCount} Go cache misses, got ${coldMissDelta}`,
      )
      assert.equal(
        diskUpstream.staticRequests,
        0,
        `Disk hit must send 0 static requests to upstream, got ${diskUpstream.staticRequests}`,
      )
      assert.equal(
        diskMissDelta,
        0,
        `Disk hit must record 0 Go cache misses, got ${diskMissDelta}`,
      )
      assert.equal(
        diskRamHitDelta,
        0,
        `Disk hit (after RAM clear) must record 0 Go RAM hits, got ${diskRamHitDelta}`,
      )
      assert.equal(
        diskHitDelta,
        workload.staticAssetCount,
        `Disk hit must record ${workload.staticAssetCount} Go disk hits, got ${diskHitDelta}`,
      )
      assert.equal(
        ramUpstream.staticRequests,
        0,
        `RAM hit must send 0 static requests to upstream, got ${ramUpstream.staticRequests}`,
      )
      assert.equal(
        ramMissDelta,
        0,
        `RAM hit must record 0 Go cache misses, got ${ramMissDelta}`,
      )
      assert.equal(
        ramDiskHitDelta,
        0,
        `RAM hit must record 0 Go disk hits, got ${ramDiskHitDelta}`,
      )
      assert.equal(
        ramHitDelta,
        expectedRamHits,
        `RAM hit must record ${expectedRamHits} Go RAM hits across ${accelRuns} runs, got ${ramHitDelta}`,
      )
      assert.equal(
        bareUpstream.staticRequests,
        0,
        `Bare RAM hit control must send 0 static requests to upstream, got ${bareUpstream.staticRequests}`,
      )
      assert.equal(
        bareMissDelta,
        0,
        `Bare RAM hit control must record 0 Go cache misses, got ${bareMissDelta}`,
      )
      assert.equal(
        bareRamHitDelta,
        expectedRamHits,
        `Bare RAM hit control must record ${expectedRamHits} Go RAM hits across ${accelRuns} runs, got ${bareRamHitDelta}`,
      )

      const directSummary = summarizeSamples(directSamples)
      const directStaticSummary = summarizeSamples(directStaticSamples)
      const ramSummary = summarizeSamples(ramSamples)
      const ramStaticSummary = summarizeSamples(ramStaticSamples)
      const bareSummary = summarizeSamples(bareRamSamples)
      const shellOverheadMs =
        ramSummary.p50 !== null && bareSummary.p50 !== null
          ? round1(ramSummary.p50 - bareSummary.p50)
          : null
      const ramSpeedupRatio =
        directSummary.p50 !== null && ramSummary.p50 && ramSummary.p50 > 0
          ? round2(directSummary.p50 / ramSummary.p50)
          : null
      const diskSpeedupRatio =
        directSummary.p50 !== null && diskRes.wallMs > 0
          ? round2(directSummary.p50 / diskRes.wallMs)
          : null

      const report = {
        skipped: false,
        electronVersion: process.versions.electron ?? 'unknown',
        chromiumVersion: process.versions.chrome ?? 'unknown',
        engineBinary: path.basename(discovery.binaryPath),
        engineVersion: afterRam.version,
        simulatedRttMs: rttMs,
        workload: {
          staticAssetCount: workload.staticAssetCount,
          dynamicApiCount: workload.dynamicApiCount,
          totalRequestsPerLoad: workload.totalRequestsPerLoad,
        },
        directMock: {
          ...directSummary,
          staticAssetsP50Ms: directStaticSummary.p50,
          samplesMs: directSamples,
          upstreamStaticHits: directUpstream.staticRequests,
          upstreamDynamicHits: directUpstream.dynamicRequests,
        },
        proxyColdMiss: {
          wallMs: coldRes.wallMs,
          staticAssetsMs: coldRes.staticAssetsMs,
          goCacheMissDelta: coldMissDelta,
          upstreamStaticHits: coldUpstream.staticRequests,
          upstreamDynamicHits: coldUpstream.dynamicRequests,
        },
        proxyDiskHit: {
          wallMs: diskRes.wallMs,
          staticAssetsMs: diskRes.staticAssetsMs,
          goDiskHitDelta: diskHitDelta,
          goRamHitDelta: diskRamHitDelta,
          goCacheMissDelta: diskMissDelta,
          upstreamStaticHits: diskUpstream.staticRequests,
          upstreamDynamicHits: diskUpstream.dynamicRequests,
          speedupVsDirect: diskSpeedupRatio,
        },
        proxyRamHit: {
          ...ramSummary,
          staticAssetsP50Ms: ramStaticSummary.p50,
          samplesMs: ramSamples,
          goRamHitDelta: ramHitDelta,
          goDiskHitDelta: ramDiskHitDelta,
          goCacheMissDelta: ramMissDelta,
          upstreamStaticHits: ramUpstream.staticRequests,
          upstreamDynamicHits: ramUpstream.dynamicRequests,
          speedupVsDirect: ramSpeedupRatio,
        },
        shellOverhead: {
          withShellP50Ms: ramSummary.p50,
          bareP50Ms: bareSummary.p50,
          overheadMs: shellOverheadMs,
          bareSamplesMs: bareRamSamples,
          bareGoRamHitDelta: bareRamHitDelta,
          bareUpstreamStaticHits: bareUpstream.staticRequests,
        },
        blockedExternalConnects: mockUpstream.getStats().blockedConnects,
      }

      fs.writeFileSync(outputPath, JSON.stringify(report, null, 2), 'utf8')
      if (win && !win.isDestroyed()) win.destroy()
      await goEngine.stop()
      await mockUpstream.close()
      app.exit(0)
    } catch (err) {
      fs.writeFileSync(
        outputPath,
        JSON.stringify({ skipped: false, error: err instanceof Error ? err.stack || err.message : String(err) }, null, 2),
        'utf8',
      )
      if (win && !win.isDestroyed()) win.destroy()
      await goEngine?.stop().catch(() => {})
      await mockUpstream?.close().catch(() => {})
      app.exit(1)
    }
  })
}

// ===========================================================================
// PART B: Node Orchestrator (runs outside Electron)
// ===========================================================================
if (!process.versions.electron) {
  const opts = parseCliArgs(process.argv.slice(2))

  if (!fs.existsSync(MAIN_ENTRY)) {
    console.error(`[bench:runtime] Missing ${MAIN_ENTRY}. Run \`pnpm build\` first.`)
    process.exit(1)
  }

  const require = createRequire(import.meta.url)
  const electronBin = require('electron')
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'))

  function getGitShortSha() {
    const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      timeout: 5000,
    })
    return res.status === 0 ? res.stdout.trim() : 'unknown'
  }

  function startLocalLoopbackPageServer() {
    const spritePng = createSyntheticPng(64, 64, 7)
    const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>GBF Bench Loopback Page</title></head>
<body style="margin:0;padding:0;background:#111;">
  <div id="mobage-game-container" style="position:relative;left:64px;width:320px;height:600px;">
    <img src="/sprite.png" width="64" height="64" alt="sprite" />
    <canvas id="c" width="320" height="200"></canvas>
  </div>
  <div id="submenu" style="position:fixed;right:0;top:0;width:384px;height:600px;"></div>
  <script>
    const ctx = document.getElementById('c').getContext('2d');
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, 0, 320, 200);
  </script>
</body>
</html>`
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        if (req.url === '/sprite.png') {
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': String(spritePng.length) })
          res.end(spritePng)
          return
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
        res.end(html)
      })
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address()
        assert.ok(addr && typeof addr === 'object')
        resolve({
          url: `http://127.0.0.1:${addr.port}/#mypage`,
          close: () =>
            new Promise((r) => {
              server.closeAllConnections?.()
              server.close(() => r())
            }),
        })
      })
    })
  }

  /** Local reject-all HTTP proxy used as Go upstream during startup/multiwindow bench so 0 packets escape externally. */
  function startLocalRejectProxy() {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((_req, res) => {
        res.writeHead(403)
        res.end('offline-bench')
      })
      srv.on('connect', (_req, socket) => {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
        socket.destroy()
      })
      srv.once('error', reject)
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address()
        assert.ok(addr && typeof addr === 'object')
        resolve({
          port: addr.port,
          close: () =>
            new Promise((r) => {
              srv.closeAllConnections?.()
              srv.close(() => r())
            }),
        })
      })
    })
  }

  function seedIsolatedUserData(userDataDir, rejectProxyPort, extra = {}) {
    fs.mkdirSync(path.join(userDataDir, 'engine'), { recursive: true })
    fs.mkdirSync(path.join(userDataDir, 'cache'), { recursive: true })
    fs.writeFileSync(
      path.join(userDataDir, 'app-settings.json'),
      JSON.stringify({
        onboardingCompleted: true,
        autoCheckUpdates: false,
        debugMode: false,
        toolPanelAttachment: 'detached',
      }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(userDataDir, 'managed-proxy.json'),
      JSON.stringify({ followSystemProxy: false }),
      'utf8',
    )
    fs.writeFileSync(
      path.join(userDataDir, 'engine', 'config.json'),
      JSON.stringify({
        listen_host: '127.0.0.1',
        allow_lan: false,
        direct_mode: false,
        upstream_proxy: `http://127.0.0.1:${rejectProxyPort}`,
        verify_upstream_tls: false,
        cache_dir: path.join(userDataDir, 'cache'),
        enable_ram_cache: true,
        ram_cache_max_mb: 128,
        enable_ram_warmup: false,
        enable_prefetch: false,
        clean_zombies: false,
        auto_system_proxy: false,
        auto_start: false,
      }),
      'utf8',
    )
    if (extra.layout) {
      fs.writeFileSync(
        path.join(userDataDir, 'layout.json'),
        JSON.stringify(extra.layout),
        'utf8',
      )
    }
  }

  function spawnAsync(command, args, options) {
    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: options.cwd,
        env: options.env,
        stdio: options.stdio,
      })
      const stderrChunks = []
      if (child.stderr && options.stdio === 'pipe') {
        child.stderr.on('data', (chunk) => stderrChunks.push(chunk))
      }
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        try {
          child.kill()
        } catch {
          // Best effort
        }
      }, options.timeout)
      timer.unref?.()

      child.once('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
      child.once('exit', (code, signal) => {
        clearTimeout(timer)
        if (timedOut) {
          reject(new Error(`Timed out after ${options.timeout}ms`))
          return
        }
        resolve({
          status: code,
          signal,
          stderr: Buffer.concat(stderrChunks),
        })
      })
    })
  }

  async function runAppBenchScenario({
    scenario,
    startUrl,
    rejectProxyPort,
    settleMs = 1500,
    layout = null,
  }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), `gbf-bench-${scenario}-`))
    const userDataDir = path.join(tmpDir, 'userdata')
    const reportPath = path.join(tmpDir, 'report.json')
    try {
      seedIsolatedUserData(userDataDir, rejectProxyPort, { layout })
      const env = {
        ...process.env,
        GBF_BENCH_REPORT_PATH: reportPath,
        GBF_BENCH_USER_DATA_DIR: userDataDir,
        GBF_BENCH_SCENARIO: scenario,
        GBF_BENCH_START_URL: startUrl,
        GBF_BENCH_DISABLE_ATTACH: '1',
        GBF_BENCH_SETTLE_MS: String(settleMs),
      }
      delete env.ELECTRON_RUN_AS_NODE

      const t0 = performance.now()
      const res = await spawnAsync(electronBin, [ROOT_DIR], {
        cwd: ROOT_DIR,
        env,
        stdio: process.env.GBF_BENCH_DEBUG === '1' ? 'inherit' : 'pipe',
        timeout: scenario === 'multiwindow' ? 90_000 : 45_000,
      })
      const wallMs = round1(performance.now() - t0)
      if (!fs.existsSync(reportPath)) {
        const stderr = res.stderr?.toString('utf8').slice(0, 600) || ''
        throw new Error(`Scenario ${scenario} exited (${res.status}) without report. stderr: ${stderr}`)
      }
      const parsed = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
      if (parsed.error) {
        throw new Error(`Scenario ${scenario} reported error: ${parsed.error}`)
      }
      return { ...parsed, spawnWallMs: wallMs }
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup
      }
    }
  }

  function runAccelSuite() {
    const evRequire = createRequire(require.resolve('electron-vite', { paths: [ROOT_DIR] }))
    const viteRequire = createRequire(evRequire.resolve('vite'))
    const esbuild = viteRequire('esbuild')

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-bench-accel-'))
    const helpersPath = path.join(tmpDir, 'accel-helpers.cjs')
    const outPath = path.join(tmpDir, 'accel-report.json')
    try {
      const entrySource = [
        `export { discoverEngineBootstrapConfigAsync } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/cacheDiscovery.ts'))};`,
        `export { loadAndVerifyLocalCa, verifyPinnedLocalCert } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/certVerifier.ts'))};`,
        `export { buildSyntheticX509Pem } from ${JSON.stringify(path.join(ROOT_DIR, 'tests/unit/helpers/x509TestHelper.ts'))};`,
      ].join('\n')

      esbuild.buildSync({
        stdin: { contents: entrySource, resolveDir: ROOT_DIR, loader: 'ts' },
        bundle: true,
        platform: 'node',
        format: 'cjs',
        outfile: helpersPath,
        external: ['electron'],
        alias: { '@shared': path.join(ROOT_DIR, 'src/shared') },
        logLevel: 'silent',
      })

      const env = {
        ...process.env,
        GBF_BENCH_WORKER: 'accel',
        GBF_BENCH_ACCEL_TMP: tmpDir,
        GBF_BENCH_ACCEL_HELPERS: helpersPath,
        GBF_BENCH_ACCEL_OUT: outPath,
        GBF_BENCH_ACCEL_RTT_MS: String(opts.rttMs),
        GBF_BENCH_ACCEL_RUNS: String(opts.accelRuns),
      }
      delete env.ELECTRON_RUN_AS_NODE

      const res = spawnSync(electronBin, [__filename], {
        cwd: ROOT_DIR,
        env,
        stdio: process.env.GBF_BENCH_DEBUG === '1' ? 'inherit' : 'pipe',
        timeout: 120_000,
      })
      if (res.error) throw res.error
      if (!fs.existsSync(outPath)) {
        const stderr = res.stderr?.toString('utf8').slice(0, 600) || ''
        throw new Error(`Accel worker exited (${res.status}) without report. stderr: ${stderr}`)
      }
      const report = JSON.parse(fs.readFileSync(outPath, 'utf8'))
      if (report.error) {
        throw new Error(`Accel worker failed: ${report.error}`)
      }
      return report
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {
        // Best-effort cleanup
      }
    }
  }

  function flattenMetrics(result) {
    const m = {}
    const put = (key, val) => {
      if (typeof val === 'number' && Number.isFinite(val)) {
        m[key] = round2(val)
      }
    }
    if (result.startup) {
      put('startup.appReadyP50Ms', result.startup.summary.appReadyMs.p50)
      put('startup.windowsCreatedP50Ms', result.startup.summary.windowsCreatedMs.p50)
      put('startup.windowShownP50Ms', result.startup.summary.windowShownMs.p50)
      put('startup.shellLoadedP50Ms', result.startup.summary.shellLoadedMs.p50)
      put('startup.engineReadyP50Ms', result.startup.summary.engineReadyMs.p50)
      put('startup.navigationCommittedP50Ms', result.startup.summary.navigationCommittedMs.p50)
      put('startup.gameLoadedP50Ms', result.startup.summary.gameLoadedMs.p50)
    }
    if (result.accel && !result.accel.skipped) {
      put('accel.directMockP50Ms', result.accel.directMock.p50)
      put('accel.coldMissMs', result.accel.proxyColdMiss.wallMs)
      put('accel.diskHitMs', result.accel.proxyDiskHit.wallMs)
      put('accel.ramHitP50Ms', result.accel.proxyRamHit.p50)
      put('accel.staticDiskHitMs', result.accel.proxyDiskHit.staticAssetsMs)
      put('accel.staticRamHitP50Ms', result.accel.proxyRamHit.staticAssetsP50Ms)
      put('accel.diskSpeedupRatio', result.accel.proxyDiskHit.speedupVsDirect)
      put('accel.ramSpeedupRatio', result.accel.proxyRamHit.speedupVsDirect)
      put('accel.shellOverheadMs', result.accel.shellOverhead.overheadMs)
    }
    if (result.multiwindow) {
      const byStep = Object.fromEntries(
        (result.multiwindow.multiWindowSteps ?? []).map((s) => [s.step, s.metrics]),
      )
      put('multiwindow.singleWindowMb', byStep.singleWindow?.totalWorkingSetMb)
      put('multiwindow.withDetachedToolPanelMb', byStep.withDetachedToolPanel?.totalWorkingSetMb)
      put('multiwindow.withCompanionWindowMb', byStep.withCompanionWindow?.totalWorkingSetMb)
      put('multiwindow.withSecondProfileMb', byStep.withSecondProfile?.totalWorkingSetMb)
      put(
        'multiwindow.afterHibernateMb',
        byStep.afterHibernateSecondProfile?.totalWorkingSetMb,
      )
      put(
        'multiwindow.hibernateReclaimedMb',
        result.multiwindow.multiWindowDeltas?.hibernateReclaimedMb,
      )
      put(
        'multiwindow.hibernateReclaimedProcesses',
        result.multiwindow.multiWindowDeltas?.hibernateReclaimedProcesses,
      )
    }
    return m
  }

  async function main() {
    const pageServer = await startLocalLoopbackPageServer()
    const rejectProxy = await startLocalRejectProxy()
    try {
      const cpus = os.cpus()
      const output = {
        mode: 'local-deterministic-loopback',
        recordedAt: new Date().toISOString(),
        appVersion: pkg.version,
        gitSha: getGitShortSha(),
        platform: process.platform,
        arch: process.arch,
        cpuModel: cpus[0]?.model?.trim() || 'unknown',
        cpuCount: cpus.length,
        totalMemoryGb: round1(os.totalmem() / (1024 * 1024 * 1024)),
        electronVersion: null,
        chromiumVersion: null,
        startup: null,
        accel: null,
        multiwindow: null,
      }

      if (opts.suites.has('startup')) {
        if (!opts.json) {
          console.log(
            `[bench:runtime] Running Suite 1/3: Cold Startup (1 warm-up + ${opts.startupRuns} measured runs)...`,
          )
        }
        const warmup = await runAppBenchScenario({
          scenario: 'startup',
          startUrl: pageServer.url,
          rejectProxyPort: rejectProxy.port,
          settleMs: 300,
        })
        output.electronVersion = warmup.electronVersion
        output.chromiumVersion = warmup.chromiumVersion

        const runs = []
        for (let i = 0; i < opts.startupRuns; i += 1) {
          runs.push(
            await runAppBenchScenario({
              scenario: 'startup',
              startUrl: pageServer.url,
              rejectProxyPort: rejectProxy.port,
              settleMs: 300,
            }),
          )
        }

        output.startup = {
          engineMode: runs[0]?.engineMode ?? warmup.engineMode,
          warmupGameLoadedMs: warmup.startupSummary?.gameLoadedMs ?? null,
          measuredRuns: runs.length,
          summary: {
            appReadyMs: summarizeSamples(runs.map((r) => r.milestonesMs.appReadyMs)),
            windowsCreatedMs: summarizeSamples(
              runs.map((r) => r.startupSummary?.windowsCreatedMs),
            ),
            windowShownMs: summarizeSamples(runs.map((r) => r.startupSummary?.windowShownMs)),
            shellLoadedMs: summarizeSamples(runs.map((r) => r.startupSummary?.shellLoadedMs)),
            engineReadyMs: summarizeSamples(runs.map((r) => r.milestonesMs.engineReadyMs)),
            sessionReadyMs: summarizeSamples(runs.map((r) => r.milestonesMs.sessionReadyMs)),
            navigationCommittedMs: summarizeSamples(
              runs.map((r) => r.startupSummary?.navigationCommittedMs),
            ),
            gameLoadedMs: summarizeSamples(runs.map((r) => r.startupSummary?.gameLoadedMs)),
            spawnWallMs: summarizeSamples(runs.map((r) => r.spawnWallMs)),
          },
          lastProcessMetrics: runs[runs.length - 1]?.processMetrics ?? null,
        }
      }

      if (opts.suites.has('accel')) {
        if (!opts.json) {
          console.log(
            `[bench:runtime] Running Suite 2/3: Deterministic Go Sidecar Acceleration (RTT=${opts.rttMs}ms, ${opts.accelRuns} RAM-hit runs)...`,
          )
        }
        output.accel = runAccelSuite()
        if (output.accel && !output.accel.skipped) {
          output.electronVersion ??= output.accel.electronVersion
          output.chromiumVersion ??= output.accel.chromiumVersion
        }
      }

      if (opts.suites.has('multiwindow')) {
        if (!opts.json) {
          console.log(
            '[bench:runtime] Running Suite 3/3: Multi-Window & Hibernate Memory Ladder...',
          )
        }
        const multi = await runAppBenchScenario({
          scenario: 'multiwindow',
          startUrl: pageServer.url,
          rejectProxyPort: rejectProxy.port,
          settleMs: 1500,
          layout: { rightCollapsed: true },
        })
        output.electronVersion ??= multi.electronVersion
        output.chromiumVersion ??= multi.chromiumVersion
        output.multiwindow = {
          engineMode: multi.engineMode,
          multiWindowSteps: multi.multiWindowSteps ?? [],
          multiWindowDeltas: multi.multiWindowDeltas ?? null,
        }
      }

      const flatMetrics = flattenMetrics(output)
      output.flatMetrics = flatMetrics

      let comparison = null
      let baselineEntry = null
      if (opts.comparePath && fs.existsSync(opts.comparePath)) {
        const baselineDoc = JSON.parse(fs.readFileSync(opts.comparePath, 'utf8'))
        baselineEntry = findLatestBaselineEntry(baselineDoc, output.platform, output.arch)
        if (baselineEntry) {
          comparison = compareMetricMaps(flatMetrics, baselineEntry.metrics)
          output.comparison = {
            baselineId: baselineEntry.id,
            warningCount: comparison.warningCount,
            rows: comparison.rows,
          }
        }
      }

      if (opts.recordPath) {
        let doc = {
          schemaVersion: 1,
          note: 'Local deterministic runtime benchmark baselines (offline loopback mock + real Go sidecar; not live GBF network telemetry).',
          entries: [],
        }
        if (fs.existsSync(opts.recordPath)) {
          try {
            const existing = JSON.parse(fs.readFileSync(opts.recordPath, 'utf8'))
            if (existing && Array.isArray(existing.entries)) {
              doc = existing
            }
          } catch {
            // Recreate fresh baseline doc
          }
        }
        const id =
          opts.label || `v${output.appVersion}-${output.gitSha}-${output.platform}-${output.arch}`
        const entry = {
          id,
          recordedAt: output.recordedAt,
          appVersion: output.appVersion,
          gitSha: output.gitSha,
          platform: output.platform,
          arch: output.arch,
          cpuModel: output.cpuModel,
          cpuCount: output.cpuCount,
          electronVersion: output.electronVersion,
          chromiumVersion: output.chromiumVersion,
          rttMs: opts.rttMs,
          metrics: flatMetrics,
        }
        const idx = doc.entries.findIndex((e) => e.id === id)
        if (idx >= 0) {
          doc.entries[idx] = entry
        } else {
          doc.entries.push(entry)
        }
        // Keep last 20 entries per baseline file so Git history stays concise.
        if (doc.entries.length > 20) {
          doc.entries = doc.entries.slice(-20)
        }
        fs.mkdirSync(path.dirname(opts.recordPath), { recursive: true })
        fs.writeFileSync(opts.recordPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
      }

      if (opts.json) {
        console.log(JSON.stringify(output, null, 2))
      } else {
        console.log('\n[bench:runtime] Summary (Offline Deterministic Loopback)')
        console.log(
          `  Host: ${output.platform}/${output.arch} · ${output.cpuModel} (${output.cpuCount} cores, ${output.totalMemoryGb} GB) · Electron ${output.electronVersion ?? 'n/a'}`,
        )
        if (output.startup) {
          const s = output.startup.summary
          console.log(
            `  Startup (${output.startup.engineMode}, n=${output.startup.measuredRuns}, warmup=${output.startup.warmupGameLoadedMs}ms):`,
          )
          const shownSegment =
            s.windowShownMs.p50 !== null ? `windowShown=${s.windowShownMs.p50}ms | ` : ''
          console.log(
            `    appReady=${s.appReadyMs.p50}ms | winCreated=${s.windowsCreatedMs.p50}ms | ${shownSegment}shellLoaded=${s.shellLoadedMs.p50}ms | engineReady=${s.engineReadyMs.p50}ms | navCommit=${s.navigationCommittedMs.p50}ms | gameLoaded=${s.gameLoadedMs.p50}ms (P95=${s.gameLoadedMs.p95}ms)`,
          )
        }
        if (output.accel) {
          if (output.accel.skipped) {
            console.log(`  Accel: SKIPPED (${output.accel.reason})`)
          } else {
            const a = output.accel
            console.log(
              `  Accel (${a.engineBinary} v${a.engineVersion ?? '?'}, simulated RTT=${a.simulatedRttMs}ms, ${a.workload.staticAssetCount} static + ${a.workload.dynamicApiCount} API):`,
            )
            console.log(
              `    Direct Mock P50:  ${a.directMock.p50} ms (static=${a.directMock.staticAssetsP50Ms}ms, upstream static=${a.directMock.upstreamStaticHits})`,
            )
            console.log(
              `    Go Cold Miss:     ${a.proxyColdMiss.wallMs} ms (static=${a.proxyColdMiss.staticAssetsMs}ms, go misses=+${a.proxyColdMiss.goCacheMissDelta}, upstream static=${a.proxyColdMiss.upstreamStaticHits})`,
            )
            console.log(
              `    Go Disk Hit:      ${a.proxyDiskHit.wallMs} ms (static=${a.proxyDiskHit.staticAssetsMs}ms, ${a.proxyDiskHit.speedupVsDirect}x vs direct, go diskHits=+${a.proxyDiskHit.goDiskHitDelta}, upstream static=${a.proxyDiskHit.upstreamStaticHits})`,
            )
            console.log(
              `    Go RAM Hit P50:   ${a.proxyRamHit.p50} ms (static=${a.proxyRamHit.staticAssetsP50Ms}ms, P95=${a.proxyRamHit.p95} ms, ${a.proxyRamHit.speedupVsDirect}x vs direct, go ramHits=+${a.proxyRamHit.goRamHitDelta}, upstream static=${a.proxyRamHit.upstreamStaticHits})`,
            )
            console.log(
              `    Shell Overhead:   ${a.shellOverhead.overheadMs >= 0 ? '+' : ''}${a.shellOverhead.overheadMs} ms (with preload+CDP=${a.shellOverhead.withShellP50Ms}ms vs bare=${a.shellOverhead.bareP50Ms}ms)`,
            )
          }
        }
        if (output.multiwindow) {
          console.log('  Multi-Window & Hibernate Footprint:')
          for (const st of output.multiwindow.multiWindowSteps) {
            console.log(
              `    ${st.step.padEnd(28)} ${String(st.metrics.totalWorkingSetMb).padStart(7)} MB  (${st.metrics.processCount} procs, wakeups=${st.metrics.totalIdleWakeups}/s)`,
            )
          }
          const d = output.multiwindow.multiWindowDeltas
          if (d) {
            console.log(
              `    Deltas: +ToolPanel=${d.detachedToolPanelMb}MB | +Companion=${d.companionWindowMb}MB | +2ndProfile=${d.secondProfileMb}MB | HibernateReclaimed=${d.hibernateReclaimedMb}MB (${d.hibernateReclaimedProcesses} procs)`,
            )
          }
        }
        if (comparison && baselineEntry) {
          console.log('\n' + formatComparisonTable(comparison, baselineEntry))
        } else if (opts.comparePath) {
          console.log(
            `\n[bench:runtime] No prior ${output.platform}/${output.arch} baseline found in ${opts.comparePath}. Run with --record to create one.`,
          )
        }
        if (opts.recordPath) {
          console.log(`\n[bench:runtime] Recorded baseline to ${opts.recordPath}`)
        }
      }

      if (opts.strict && comparison && comparison.warningCount > 0) {
        console.error(
          `[bench:runtime] FAIL: ${comparison.warningCount} metric regression warning(s) under --strict`,
        )
        process.exit(1)
      }
    } finally {
      await pageServer.close()
      await rejectProxy.close()
    }
  }

  main().catch((err) => {
    console.error('[bench:runtime] FAIL:', err)
    process.exit(1)
  })
}
