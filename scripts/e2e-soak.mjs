#!/usr/bin/env node
/**
 * On-demand headless Electron soak harness (Tier L2, offline loopback only).
 *
 * Simulates high-frequency Guild War reload bursts with real PNG decoding,
 * 2D canvas redraws, auxiliary WebContentsView mount/unmount churn (full
 * `CompanionWindowManager` lifecycle is covered by `bench:runtime`), shared
 * game-surface overlay frame updates, and ExtensionHostBridge WS fan-out to
 * surface slow memory leaks (via second-half linear slope), main-process event
 * loop delay spikes, wake-up drift, or resize invariant regressions.
 *
 * Strictly enforces `resizeCount === 0` and WS frame completeness; memory slope,
 * wake-up, and event-loop metrics are emitted as informational `REPORT` output
 * pending machine-specific thresholds.
 *
 * Usage:
 *   pnpm build && pnpm test:soak
 *   node scripts/e2e-soak.mjs --rounds 150
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import { computeLinearSlope, round1, round2 } from './bench-stats.mjs'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT_DIR, 'out')
const PRELOAD_DIR = path.join(OUT_DIR, 'preload')
const RENDERER_DIR = path.join(OUT_DIR, 'renderer')
const DEFAULT_ROUNDS = 80

function parseRoundsArg(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    let raw = null
    if (arg === '--rounds' && argv[i + 1]) {
      raw = argv[i + 1]
    } else if (arg.startsWith('--rounds=')) {
      raw = arg.slice('--rounds='.length)
    }
    if (raw !== null) {
      const parsed = Number.parseInt(raw, 10)
      if (Number.isFinite(parsed) && parsed >= 5 && parsed <= 2000) {
        return parsed
      }
    }
  }
  return DEFAULT_ROUNDS
}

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
  ihdr[8] = 8
  ihdr[9] = 6
  const rowStride = 1 + width * 4
  const raw = Buffer.alloc(rowStride * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride
    raw[rowStart] = 0
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 4
      raw[idx] = (x * 5 + y * 9 + seed * 31) & 0xff
      raw[idx + 1] = (x * 11 + y * 3 + seed * 53) & 0xff
      raw[idx + 2] = (x * 13 + y * 7 + seed * 79) & 0xff
      raw[idx + 3] = 255
    }
  }
  const idat = zlib.deflateSync(raw, { level: 1 })
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

if (!process.versions.electron) {
  const gamePreloadPath = path.join(PRELOAD_DIR, 'gamePreload.js')
  if (!fs.existsSync(gamePreloadPath)) {
    console.error(`[e2e:soak] Missing ${gamePreloadPath}. Run \`pnpm build\` first.`)
    process.exit(1)
  }

  const rounds = parseRoundsArg(process.argv.slice(2))
  const require = createRequire(import.meta.url)
  const electronBin = require('electron')
  const evRequire = createRequire(require.resolve('electron-vite', { paths: [ROOT_DIR] }))
  const viteRequire = createRequire(evRequire.resolve('vite'))
  const esbuild = viteRequire('esbuild')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-e2e-soak-'))
  const helpersPath = path.join(tmpDir, 'soak-helpers.cjs')
  try {
    const entrySource = [
      `export { computeGameViewportLayout } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/gameViewport.ts'))};`,
      `export { ExtensionHostBridge } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/extensionHostBridge.ts'))};`,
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
      GBF_SOAK_TEMP_DIR: tmpDir,
      GBF_SOAK_HELPERS_PATH: helpersPath,
      GBF_SOAK_ROUNDS: String(rounds),
    }
    delete env.ELECTRON_RUN_AS_NODE

    const timeoutMs = Math.max(90_000, rounds * 600)
    const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit',
      timeout: timeoutMs,
    })
    if (res.error) {
      console.error('[e2e:soak] Electron spawn error:', res.error)
      process.exit(1)
    }
    process.exit(res.status ?? 1)
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup
    }
  }
}

const require = createRequire(import.meta.url)
const { app, BaseWindow, BrowserWindow, ipcMain, View, WebContentsView } = require('electron')

const tmpDir = process.env.GBF_SOAK_TEMP_DIR
const helpersPath = process.env.GBF_SOAK_HELPERS_PATH
const rounds = Number.parseInt(process.env.GBF_SOAK_ROUNDS || String(DEFAULT_ROUNDS), 10)
assert.ok(tmpDir && helpersPath, 'Missing soak bootstrap env')

app.setPath('userData', path.join(tmpDir, 'soak-userdata'))
app.setPath('sessionData', path.join(tmpDir, 'soak-session'))
app.on('window-all-closed', () => {})

const { computeGameViewportLayout, ExtensionHostBridge } = require(helpersPath)

function startMockServer() {
  const sprites = Array.from({ length: 6 }, (_, i) => createSyntheticPng(64, 64, i + 1))
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>GBF Soak</title></head>
<body style="margin:0;padding:0;background:#111;">
  <div id="mobage-game-container" style="position:relative;left:64px;width:320px;height:600px;">
    <canvas id="soak-canvas" width="320" height="220"></canvas>
    <div id="soak-sprites">
      ${sprites.map((_, i) => `<img src="/sprite-${i}.png" width="48" height="48" />`).join('')}
    </div>
  </div>
  <div id="submenu" style="position:fixed;right:0;top:0;width:384px;height:600px;"></div>
  <script>
    window.__resizeCount = 0;
    window.addEventListener('resize', () => { window.__resizeCount += 1; });
    const canvas = document.getElementById('soak-canvas');
    const ctx = canvas && canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, 320, 220);
      for (let i = 0; i < 8; i += 1) {
        ctx.fillStyle = i % 2 === 0 ? '#38bdf8' : '#34d399';
        ctx.fillRect(10 + i * 36, 20 + (i % 3) * 40, 28, 28);
      }
    }
  </script>
</body>
</html>`
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const m = /^\/sprite-(\d+)\.png$/.exec(req.url || '')
      if (m) {
        const idx = Number.parseInt(m[1], 10)
        const buf = sprites[idx % sprites.length]
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': String(buf.length),
          'Cache-Control': 'no-store',
        })
        res.end(buf)
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(html)
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      assert.ok(addr && typeof addr === 'object')
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` })
    })
  })
}

function sampleMemory(round) {
  const mem = process.memoryUsage()
  const metrics = app.getAppMetrics()
  const totalWorkingSetMb = round1(
    metrics.reduce((sum, item) => sum + (item.memory?.workingSetSize ?? 0), 0) / 1024,
  )
  const totalIdleWakeups = Math.round(
    metrics.reduce((sum, item) => sum + (item.cpu?.idleWakeupsPerSecond ?? 0), 0),
  )
  return {
    round,
    rssMb: round1(mem.rss / (1024 * 1024)),
    heapUsedMb: round1(mem.heapUsed / (1024 * 1024)),
    processCount: metrics.length,
    totalWorkingSetMb,
    totalIdleWakeups,
  }
}

function connectMockWsClient(port, token) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port })
    let handshakeDone = false
    let pending = Buffer.alloc(0)
    let tickCount = 0

    const consumeFrames = () => {
      while (pending.length >= 2) {
        const opcode = pending[0] & 0x0f
        const lenByte = pending[1] & 0x7f
        let headerLen = 2
        let payloadLen = lenByte
        if (lenByte === 126) {
          if (pending.length < 4) return
          payloadLen = pending.readUInt16BE(2)
          headerLen = 4
        } else if (lenByte === 127) {
          if (pending.length < 10) return
          payloadLen = Number(pending.readBigUInt64BE(2))
          headerLen = 10
        }
        if (pending.length < headerLen + payloadLen) return
        const payload = pending.subarray(headerLen, headerLen + payloadLen)
        pending = pending.subarray(headerLen + payloadLen)
        if (opcode === 0x1) {
          try {
            const parsed = JSON.parse(payload.toString('utf8'))
            if (parsed?.type === 'soak.tick') {
              tickCount += 1
            }
          } catch {
            // Ignore malformed test frame
          }
        }
      }
    }

    sock.once('error', reject)
    sock.once('connect', () => {
      sock.write(
        `GET /ws?token=${encodeURIComponent(token)}&role=sw HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          `Upgrade: websocket\r\n` +
          `Connection: Upgrade\r\n` +
          `Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n` +
          `Sec-WebSocket-Version: 13\r\n\r\n`,
      )
    })
    sock.on('data', (chunk) => {
      if (!handshakeDone) {
        pending = Buffer.concat([pending, chunk])
        const headerEnd = pending.indexOf('\r\n\r\n')
        if (headerEnd < 0) return
        const headerText = pending.subarray(0, headerEnd).toString('utf8')
        assert.ok(headerText.startsWith('HTTP/1.1 101'), `Expected WS 101 handshake, got: ${headerText}`)
        pending = pending.subarray(headerEnd + 4)
        handshakeDone = true
        consumeFrames()
        resolve({
          getTickCount: () => tickCount,
          close: () => {
            if (!sock.destroyed) sock.destroy()
          },
        })
        return
      }
      pending = Buffer.concat([pending, chunk])
      consumeFrames()
    })
  })
}

function loadAndWait(wc, url) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out loading ${url}`)), 10_000)
    wc.loadURL(url).then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

app.whenReady().then(async () => {
  const startedAt = performance.now()
  const elDelay = monitorEventLoopDelay({ resolution: 20 })
  elDelay.enable()

  let mock = null
  let bridge = null
  let wsClient = null
  let win = null
  let overlayWin = null
  let gameView = null
  try {
    ipcMain.handle('bookmark:getState', async () => ({
      list: [],
      config: { enabled: true },
      overlayVisible: false,
      topSafeInsetPx: 34,
      stripWidthPx: 150,
    }))
    ipcMain.handle('floatingBall:getOverlaySnapshot', async () => ({
      state: { enabled: true, reloadOnSameUrl: false, balls: [] },
      theme: 'dark',
      language: 'zh',
      viewportWidth: 480,
      viewportHeight: 700,
      balls: [],
      feedback: null,
      overlayVisible: false,
    }))

    mock = await startMockServer()
    win = new BaseWindow({ width: 1280, height: 800, show: false, paintWhenInitiallyHidden: true })
    const clipView = new View()
    gameView = new WebContentsView({
      webPreferences: {
        preload: path.join(PRELOAD_DIR, 'gamePreload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: 'persist:e2e-soak',
      },
    })
    win.contentView.addChildView(clipView)
    clipView.addChildView(gameView)

    const overlayHtmlPath = path.join(RENDERER_DIR, 'gameSurfaceOverlay.html')
    if (fs.existsSync(overlayHtmlPath)) {
      overlayWin = new BrowserWindow({
        width: 480,
        height: 700,
        show: false,
        transparent: true,
        frame: false,
        focusable: false,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          preload: path.join(PRELOAD_DIR, 'gameSurfaceOverlayPreload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      })
      await overlayWin.loadFile(overlayHtmlPath)
    }

    const buildLayout = (rightCollapsed) =>
      computeGameViewportLayout({
        contentWidth: 1280,
        contentHeight: 800,
        topBarHeight: 34,
        pinnedGameHeight: 766,
        leftSidebarWidth: 0,
        splitterWidth: 4,
        minCenterWidth: 320,
        rightWidth: 480,
        rightCollapsed,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        mobileViewportMode: false,
        webZoomFactor: 1,
        metrics: {
          hasGameColumn: true,
          hasMobageBar: true,
          leftOffsetPx: 64,
          gameWidthPx: 320,
          hasSubmenu: true,
          submenuOpen: false,
          submenuWidthPx: 384,
          hasModalOverlay: false,
          zoom: 1,
          scrollX: 0,
        },
      })

    let rightCollapsed = false
    const initialLayout = buildLayout(rightCollapsed)
    clipView.setBounds(initialLayout.clipBounds)
    gameView.setBounds(initialLayout.gameBounds)

    bridge = new ExtensionHostBridge({
      userDataDir: path.join(tmpDir, 'soak-userdata'),
      profileId: 'soak',
      getGameWebContents: () =>
        gameView && !gameView.webContents.isDestroyed() ? gameView.webContents : null,
      getMainWindow: () => (win && !win.isDestroyed() ? win : null),
      getGameTabInfo: () => ({
        id: gameView.webContents.id,
        windowId: win.id,
        url: gameView.webContents.getURL(),
        title: 'GBF Soak',
      }),
    })
    const { port, token } = await bridge.start()
    bridge.attachToGameWebContents(gameView.webContents)
    wsClient = await connectMockWsClient(port, token)

    await loadAndWait(gameView.webContents, `${mock.baseUrl}/?round=init#raid`)
    const baseline = sampleMemory(0)
    const series = [baseline]
    const sampleInterval = Math.max(5, Math.floor(rounds / 8))
    let companionCycles = 0
    let clipToggles = 0
    let overlayFramesSent = 0

    for (let i = 0; i < rounds; i += 1) {
      await loadAndWait(gameView.webContents, `${mock.baseUrl}/?round=${i}#raid`)
      bridge.broadcastEvent({ type: 'soak.tick', round: i })

      if (overlayWin && !overlayWin.isDestroyed() && i % 4 === 0) {
        overlayWin.webContents.send('gesture:overlayFrame', {
          visible: i % 8 === 0,
          points: [
            { x: 20, y: 40 },
            { x: 100 + (i % 40), y: 40 },
          ],
          pattern: 'R',
          arrowsText: '→',
          actionLabel: '前进',
          matched: true,
          trailColor: '#38bdf8',
          trailWidth: 3,
          showTrail: true,
          showHint: true,
        })
        overlayFramesSent += 1
      }

      if (i % 10 === 0 || i === rounds - 1) {
        rightCollapsed = !rightCollapsed
        const nextLayout = buildLayout(rightCollapsed)
        assert.equal(
          nextLayout.gameBounds.width,
          initialLayout.gameBounds.width,
          'gameView.width must stay constant when toggling sidebar clip bounds',
        )
        clipView.setBounds(nextLayout.clipBounds)
        gameView.setBounds(nextLayout.gameBounds)
        clipToggles += 1
      }

      if (i > 0 && i % 15 === 0) {
        const secondary = new WebContentsView({
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            partition: 'persist:e2e-soak',
          },
        })
        win.contentView.addChildView(secondary)
        secondary.setBounds({ x: 0, y: 0, width: 320, height: 600 })
        await loadAndWait(secondary.webContents, `${mock.baseUrl}/?companion=${i}#raid`)
        win.contentView.removeChildView(secondary)
        secondary.webContents.close()
        companionCycles += 1
      }

      if ((i + 1) % sampleInterval === 0 && i + 1 < rounds) {
        series.push(sampleMemory(i + 1))
      }
    }

    for (const collapsed of [true, false]) {
      const toggled = buildLayout(collapsed)
      clipView.setBounds(toggled.clipBounds)
      gameView.setBounds(toggled.gameBounds)
      clipToggles += 1
    }

    const deadline = Date.now() + 3000
    while (wsClient.getTickCount() < rounds && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15))
    }

    const resizeCount = await gameView.webContents.executeJavaScript('window.__resizeCount')
    assert.equal(resizeCount, 0, 'Viewport width invariant must stay resizeCount === 0 during soak')
    const wsFramesReceived = wsClient.getTickCount()
    assert.equal(
      wsFramesReceived,
      rounds,
      `Expected WS soak client to receive all ${rounds} broadcast frames, got ${wsFramesReceived}`,
    )

    const finalSample = sampleMemory(rounds)
    series.push(finalSample)
    elDelay.disable()

    // Fit linear slope over the second half of the soak to isolate steady-state drift from cold warm-up.
    const secondHalfStart = Math.max(1, Math.floor(series.length / 2))
    const steadySeries = series.slice(secondHalfStart)
    const rssSlopePerRound = computeLinearSlope(
      steadySeries.map((s) => ({ x: s.round, y: s.rssMb })),
    )
    const wsSlopePerRound = computeLinearSlope(
      steadySeries.map((s) => ({ x: s.round, y: s.totalWorkingSetMb })),
    )

    const peakWorkingSetMb = round1(Math.max(...series.map((s) => s.totalWorkingSetMb)))
    const peakIdleWakeups = Math.max(...series.map((s) => s.totalIdleWakeups))
    const eventLoopDelayP99Ms = round1(elDelay.percentile(99) / 1e6)
    const eventLoopDelayMaxMs = round1(elDelay.max / 1e6)

    const summary = {
      invariantsPassed: true,
      perfThresholdsEnforced: false,
      rounds,
      auxiliaryViewCycles: companionCycles,
      clipToggles,
      overlayFramesSent,
      wsFramesReceived,
      durationMs: Math.round(performance.now() - startedAt),
      resizeCount,
      baseline,
      final: finalSample,
      rssDeltaMb: round1(finalSample.rssMb - baseline.rssMb),
      heapDeltaMb: round1(finalSample.heapUsedMb - baseline.heapUsedMb),
      workingSetDeltaMb: round1(finalSample.totalWorkingSetMb - baseline.totalWorkingSetMb),
      rssSlopeMbPer100Rounds:
        rssSlopePerRound !== null ? round2(rssSlopePerRound * 100) : null,
      workingSetSlopeMbPer100Rounds:
        wsSlopePerRound !== null ? round2(wsSlopePerRound * 100) : null,
      peakWorkingSetMb,
      peakIdleWakeups,
      eventLoopDelayP99Ms,
      eventLoopDelayMaxMs,
      sampleCount: series.length,
    }
    console.log(`[e2e:soak] REPORT ${JSON.stringify(summary)}`)

    const shutdownGuard = setTimeout(() => app.exit(0), 2000)
    shutdownGuard.unref?.()
    ipcMain.removeHandler('bookmark:getState')
    ipcMain.removeHandler('floatingBall:getOverlaySnapshot')
    wsClient.close()
    await bridge.stop()
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
    if (win && !win.isDestroyed()) win.destroy()
    mock.server.closeAllConnections?.()
    mock.server.close()
    app.exit(0)
  } catch (err) {
    console.error('[e2e:soak] FAIL:', err)
    elDelay.disable()
    const forceExit = setTimeout(() => app.exit(1), 2000)
    forceExit.unref?.()
    try {
      ipcMain.removeHandler('bookmark:getState')
      ipcMain.removeHandler('floatingBall:getOverlaySnapshot')
    } catch {
      // Ignore
    }
    wsClient?.close()
    try {
      await bridge?.stop()
    } catch {
      // Ignore teardown errors
    }
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.destroy()
    if (win && !win.isDestroyed()) win.destroy()
    mock?.server.closeAllConnections?.()
    mock?.server.close()
    app.exit(1)
  }
})
