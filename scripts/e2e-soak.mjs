#!/usr/bin/env node
/**
 * On-demand headless Electron soak harness (not run on every PR).
 *
 * Simulates high-frequency Guild War reload bursts, secondary WebContentsView mount/unmount
 * churn, and ExtensionHostBridge event fan-out against a local mock GBF page to surface slow
 * memory leaks, process wake-up drift, or resize invariant regressions before releases.
 *
 * Usage:
 *   pnpm build && pnpm test:soak
 *   node scripts/e2e-soak.mjs --rounds 300
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT_DIR, 'out')
const PRELOAD_DIR = path.join(OUT_DIR, 'preload')
const DEFAULT_ROUNDS = 80

function parseRoundsArg(argv) {
  for (let i = 0; i < argv.length; i++) {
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

    const timeoutMs = Math.max(60_000, rounds * 400)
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
const { app, BaseWindow, View, WebContentsView } = require('electron')

const tmpDir = process.env.GBF_SOAK_TEMP_DIR
const helpersPath = process.env.GBF_SOAK_HELPERS_PATH
const rounds = Number.parseInt(process.env.GBF_SOAK_ROUNDS || String(DEFAULT_ROUNDS), 10)
assert.ok(tmpDir && helpersPath, 'Missing soak bootstrap env')

app.setPath('userData', path.join(tmpDir, 'soak-userdata'))
app.setPath('sessionData', path.join(tmpDir, 'soak-session'))
app.on('window-all-closed', () => {})

const { computeGameViewportLayout, ExtensionHostBridge } = require(helpersPath)

function startMockServer() {
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>GBF Soak</title></head>
<body style="margin:0;padding:0;">
  <div id="mobage-game-container" style="position:relative;left:64px;width:320px;height:600px;"></div>
  <div id="submenu" style="position:fixed;right:0;top:0;width:384px;height:600px;"></div>
  <script>
    window.__resizeCount = 0;
    window.addEventListener('resize', () => { window.__resizeCount += 1; });
  </script>
</body>
</html>`
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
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

function sampleMemory() {
  const mem = process.memoryUsage()
  const metrics = app.getAppMetrics()
  const totalWorkingSetMb = Number(
    (
      metrics.reduce((sum, item) => sum + (item.memory?.workingSetSize ?? 0), 0) / 1024
    ).toFixed(1),
  )
  const totalIdleWakeups = Math.round(
    metrics.reduce((sum, item) => sum + (item.cpu?.idleWakeupsPerSecond ?? 0), 0),
  )
  return {
    rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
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
  let mock = null
  let bridge = null
  let wsClient = null
  let win = null
  let gameView = null
  try {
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
      getGameWebContents: () => (gameView && !gameView.webContents.isDestroyed() ? gameView.webContents : null),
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
    const baseline = sampleMemory()
    let companionCycles = 0
    let clipToggles = 0

    for (let i = 0; i < rounds; i++) {
      await loadAndWait(gameView.webContents, `${mock.baseUrl}/?round=${i}#raid`)
      bridge.broadcastEvent({ type: 'soak.tick', round: i })

      // Exercise host compositor clipping toggles on the live document without changing gameView width.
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

      // Periodically exercise companion-like view creation and teardown.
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
    }

    // Exercise one more round-trip sidebar clip toggle on the final loaded document before measuring resizeCount.
    for (const collapsed of [true, false]) {
      const toggled = buildLayout(collapsed)
      clipView.setBounds(toggled.clipBounds)
      gameView.setBounds(toggled.gameBounds)
      clipToggles += 1
    }
    // Wait briefly for loopback WS frames and compositor layout flush.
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

    const finalSample = sampleMemory()
    const summary = {
      rounds,
      companionCycles,
      clipToggles,
      wsFramesReceived,
      durationMs: Math.round(performance.now() - startedAt),
      resizeCount,
      baseline,
      final: finalSample,
      rssDeltaMb: Number((finalSample.rssMb - baseline.rssMb).toFixed(1)),
      heapDeltaMb: Number((finalSample.heapUsedMb - baseline.heapUsedMb).toFixed(1)),
    }
    console.log(`[e2e:soak] PASS ${JSON.stringify(summary)}`)
    const shutdownGuard = setTimeout(() => app.exit(0), 2000)
    shutdownGuard.unref?.()
    wsClient.close()
    await bridge.stop()
    if (win && !win.isDestroyed()) win.destroy()
    mock.server.closeAllConnections?.()
    mock.server.close()
    app.exit(0)
  } catch (err) {
    console.error('[e2e:soak] FAIL:', err)
    const forceExit = setTimeout(() => app.exit(1), 2000)
    forceExit.unref?.()
    wsClient?.close()
    try {
      await bridge?.stop()
    } catch {
      // Ignore teardown errors
    }
    if (win && !win.isDestroyed()) win.destroy()
    mock?.server.closeAllConnections?.()
    mock?.server.close()
    app.exit(1)
  }
})
