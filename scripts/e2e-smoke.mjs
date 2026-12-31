#!/usr/bin/env node
/**
 * Real headless Electron E2E smoke suite & P1 baseline telemetry.
 *
 * Verifies against the built `out/` artifacts inside an actual Electron + Chromium runtime:
 *   1. Preload sandbox integrity (11 standalone files, zero `out/preload/chunks/`).
 *   2. Real `BaseWindow` + clip `View` + `WebContentsView` + `gamePreload.js` viewport invariant
 *      (`resizeCount === 0`, constant `innerWidth`, zero leaked globals on `window`).
 *   3. Real built `out/renderer/index.html` `TopToolbar` narrow-window non-overlap (`290/360/450/560px`).
 *   4. Real `Electron.session` + `CustomExtensionHost` fail-closed gate when `riskAcknowledgedAt`
 *      is absent.
 *   5. Real native platform addon ABI smoke (`win_snap.node` / `mac_clip.node`) against a hidden
 *      `BaseWindow`.
 *   6. P1 startup duration, bundle size summary, and RSS memory baseline metrics.
 *
 * Usage:
 *   pnpm build && pnpm test:e2e
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT_DIR, 'out')
const PRELOAD_DIR = path.join(OUT_DIR, 'preload')
const RENDERER_DIR = path.join(OUT_DIR, 'renderer')
const ELECTRON_TIMEOUT_MS = 90_000
const EXPECTED_PRELOAD_COUNT = 11

// ---------------------------------------------------------------------------
// 1. Node Launcher: verify build outputs, compile real helpers, spawn Electron
// ---------------------------------------------------------------------------
if (!process.versions.electron) {
  const requiredArtifacts = [
    path.join(OUT_DIR, 'main', 'index.js'),
    path.join(PRELOAD_DIR, 'gamePreload.js'),
    path.join(PRELOAD_DIR, 'shellPreload.js'),
    path.join(RENDERER_DIR, 'index.html'),
  ]
  for (const artifact of requiredArtifacts) {
    if (!fs.existsSync(artifact)) {
      console.error(`[e2e:smoke] Missing build artifact: ${artifact}. Run \`pnpm build\` first.`)
      process.exit(1)
    }
  }

  // Invariant: sandboxed preloads must stay standalone without shared chunks.
  const chunksDir = path.join(PRELOAD_DIR, 'chunks')
  assert.equal(fs.existsSync(chunksDir), false, 'out/preload/chunks must not exist')
  const preloadFiles = fs.readdirSync(PRELOAD_DIR).filter((name) => name.endsWith('.js'))
  assert.equal(
    preloadFiles.length,
    EXPECTED_PRELOAD_COUNT,
    `Expected ${EXPECTED_PRELOAD_COUNT} standalone preloads, found ${preloadFiles.length}`,
  )

  const require = createRequire(import.meta.url)
  const electronBin = require('electron')
  const evRequire = createRequire(require.resolve('electron-vite', { paths: [ROOT_DIR] }))
  const viteRequire = createRequire(evRequire.resolve('vite'))
  const esbuild = viteRequire('esbuild')

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-e2e-smoke-'))
  const helpersPath = path.join(tmpDir, 'e2e-helpers.cjs')
  const mockPreloadPath = path.join(tmpDir, 'e2e-shell-preload.cjs')
  const win32MockPreloadPath = path.join(tmpDir, 'e2e-shell-preload-win32.cjs')

  try {
    const entrySource = [
      `export { computeGameViewportLayout } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/gameViewport.ts'))};`,
      `export { CustomExtensionHost } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/customExtensionHost.ts'))};`,
      `export { ExtensionHostBridge } from ${JSON.stringify(path.join(ROOT_DIR, 'src/main/extensionHostBridge.ts'))};`,
    ].join('\n')

    esbuild.buildSync({
      stdin: {
        contents: entrySource,
        resolveDir: ROOT_DIR,
        loader: 'ts',
      },
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile: helpersPath,
      external: ['electron'],
      alias: {
        '@shared': path.join(ROOT_DIR, 'src/shared'),
      },
      logLevel: 'silent',
    })

    fs.writeFileSync(mockPreloadPath, buildMockShellPreloadSource(), 'utf8')
    fs.writeFileSync(win32MockPreloadPath, buildMockShellPreloadSource('win32'), 'utf8')

    const env = {
      ...process.env,
      GBF_E2E_TEMP_DIR: tmpDir,
      GBF_E2E_HELPERS_PATH: helpersPath,
      GBF_E2E_MOCK_PRELOAD_PATH: mockPreloadPath,
      GBF_E2E_MOCK_WIN32_PRELOAD_PATH: win32MockPreloadPath,
    }
    delete env.ELECTRON_RUN_AS_NODE

    const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
      cwd: ROOT_DIR,
      env,
      stdio: 'inherit',
      timeout: ELECTRON_TIMEOUT_MS,
    })
    if (res.error) {
      console.error('[e2e:smoke] Electron spawn error:', res.error)
      process.exit(1)
    }
    process.exit(res.status ?? 1)
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup of temp directory
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Inside Electron: real Chromium + Views + Session verification
// ---------------------------------------------------------------------------
const require = createRequire(import.meta.url)
const { app, BaseWindow, BrowserWindow, ipcMain, session, View, WebContentsView } = require('electron')

const tmpDir = process.env.GBF_E2E_TEMP_DIR
const helpersPath = process.env.GBF_E2E_HELPERS_PATH
const mockPreloadPath = process.env.GBF_E2E_MOCK_PRELOAD_PATH
const win32MockPreloadPath = process.env.GBF_E2E_MOCK_WIN32_PRELOAD_PATH
assert.ok(
  tmpDir && helpersPath && mockPreloadPath && win32MockPreloadPath,
  'Missing E2E bootstrap env paths',
)

app.setPath('userData', path.join(tmpDir, 'electron-userdata'))
app.setPath('sessionData', path.join(tmpDir, 'electron-session'))
app.on('window-all-closed', () => {})

const { computeGameViewportLayout, CustomExtensionHost, ExtensionHostBridge } = require(helpersPath)

const tStart = performance.now()

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function startMockGameServer() {
  const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>GBF Mock</title></head>
<body style="margin:0;padding:0;">
  <div id="mobage-game-container" style="position:relative;left:64px;width:320px;height:600px;">
    <input id="raid-input" type="text" />
  </div>
  <div id="submenu" style="position:fixed;right:0;top:0;width:384px;height:600px;"></div>
  <script>
    window.__resizeCount = 0;
    window.__innerWidths = [window.innerWidth];
    window.addEventListener('resize', () => {
      window.__resizeCount += 1;
      window.__innerWidths.push(window.innerWidth);
    });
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
      resolve({ server, url: `http://127.0.0.1:${addr.port}/#mypage` })
    })
  })
}

async function runGameViewportInvariantCheck(gameUrl) {
  const win = new BaseWindow({
    width: 1280,
    height: 800,
    show: false,
    paintWhenInitiallyHidden: true,
  })
  const clipView = new View()
  const gameView = new WebContentsView({
    webPreferences: {
      preload: path.join(PRELOAD_DIR, 'gamePreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: 'persist:e2e-viewport',
    },
  })

  try {
    win.contentView.addChildView(clipView)
    clipView.addChildView(gameView)

    const mockMetrics = {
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
    }

    const applyLayout = (overrides) => {
      const out = computeGameViewportLayout({
        contentWidth: 1280,
        contentHeight: 800,
        topBarHeight: 34,
        pinnedGameHeight: 766,
        leftSidebarWidth: 0,
        splitterWidth: 4,
        minCenterWidth: 320,
        rightWidth: 480,
        rightCollapsed: false,
        mobageBarVisible: false,
        gbfSubmenuVisible: false,
        mobileViewportMode: false,
        webZoomFactor: 1,
        metrics: mockMetrics,
        ...overrides,
      })
      clipView.setBounds(out.clipBounds)
      gameView.setBounds(out.gameBounds)
      return out
    }

    const initialLayout = applyLayout({})
    assert.equal(initialLayout.gameBounds.width, 1280)

    await gameView.webContents.loadURL(gameUrl)
    await delay(120)

    const transitions = [
      { rightWidth: 540, rightCollapsed: false },
      { rightWidth: 540, rightCollapsed: true },
      { rightWidth: 480, rightCollapsed: false, mobageBarVisible: true },
      { rightWidth: 480, rightCollapsed: false, gbfSubmenuVisible: true },
      { rightWidth: 480, rightCollapsed: true, mobageBarVisible: false },
    ]
    const widthsSeen = []
    for (const step of transitions) {
      const layout = applyLayout(step)
      widthsSeen.push(layout.gameBounds.width)
      await delay(60)
    }

    const probe = await gameView.webContents.executeJavaScript(`({
      resizeCount: window.__resizeCount,
      innerWidths: window.__innerWidths,
      finalInnerWidth: window.innerWidth,
      leakedGlobals: ['gbfShell', 'gbfGame', 'ipcRenderer', 'require', 'process'].filter(
        (key) => typeof window[key] !== 'undefined'
      ),
    })`)

    assert.equal(
      probe.resizeCount,
      0,
      `Expected zero resize events on gameView, got ${probe.resizeCount}: ${JSON.stringify(probe)}`,
    )
    assert.deepEqual(
      [...new Set(probe.innerWidths)],
      [1280],
      `Expected invariant innerWidth=1280 across transitions, got ${JSON.stringify(probe.innerWidths)}`,
    )
    assert.equal(probe.finalInnerWidth, 1280)
    assert.deepEqual(new Set(widthsSeen), new Set([1280]))
    assert.deepEqual(
      probe.leakedGlobals,
      [],
      `P0 preload must expose zero globals in main world, found: ${probe.leakedGlobals.join(', ')}`,
    )
  } finally {
    if (!win.isDestroyed()) {
      win.destroy()
    }
  }
}

async function runNarrowToolbarOverlapCheck(preloadPath = mockPreloadPath, label = process.platform) {
  const win = new BrowserWindow({
    width: 560,
    height: 480,
    useContentSize: true,
    show: false,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })

  const checkedWidths = []
  try {
    await win.loadFile(path.join(RENDERER_DIR, 'index.html'))
    // Wait until Vue mounts the integrated TopToolbar header and left nav controls.
    await win.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 5000;
      const tick = () => {
        if (document.querySelector('header button')) return resolve(true);
        if (Date.now() > deadline) return reject(new Error('TopToolbar did not mount in time'));
        setTimeout(tick, 30);
      };
      tick();
    })`)

    for (const width of [290, 360, 450, 560, 620]) {
      win.setContentSize(width, 480)
      // Wait for Chromium to commit the resized viewport, Vue's ResizeObserver pass to settle,
      // and TopToolbar's `transition-all duration-150` button size transitions to finish
      // (avoiding flakes on slower headless macOS CI runners where a fixed 120ms sleep races).
      await win.webContents.executeJavaScript(`new Promise((resolve) => {
        const deadline = Date.now() + 2000;
        const waitFrames = (n, cb) => {
          if (n <= 0) return cb();
          requestAnimationFrame(() => waitFrames(n - 1, cb));
        };
        const waitForWidth = () => {
          if (Math.abs(window.innerWidth - ${width}) <= 1 || Date.now() > deadline) {
            return waitFrames(2, () => {
              const header = document.querySelector('header');
              const anims =
                header && typeof header.getAnimations === 'function'
                  ? header.getAnimations({ subtree: true })
                  : [];
              if (anims.length === 0) {
                return waitFrames(1, () => resolve(true));
              }
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                waitFrames(1, () => resolve(true));
              };
              const guard = setTimeout(finish, 600);
              Promise.allSettled(anims.map((a) => a.finished)).then(() => {
                clearTimeout(guard);
                finish();
              });
            });
          }
          setTimeout(waitForWidth, 16);
        };
        waitForWidth();
      })`)
      const inspection = await win.webContents.executeJavaScript(`(() => {
        const header = document.querySelector('header');
        if (!header) return { error: 'missing header' };
        const headerRect = header.getBoundingClientRect();
        const buttons = Array.from(header.querySelectorAll('button')).filter((btn) => {
          const style = getComputedStyle(btn);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = btn.getBoundingClientRect();
          return rect.width > 0.5 && rect.height > 0.5;
        });
        const items = buttons.map((btn) => {
          const r = btn.getBoundingClientRect();
          return {
            title: btn.getAttribute('title') || btn.getAttribute('aria-label') || btn.textContent?.trim() || 'btn',
            left: r.left,
            right: r.right,
            top: r.top,
            bottom: r.bottom,
            width: r.width,
            height: r.height,
          };
        });
        const outOfBounds = items.filter((it) => it.left < -1 || it.right > headerRect.right + 1);
        const overlaps = [];
        for (let i = 0; i < items.length; i += 1) {
          for (let j = i + 1; j < items.length; j += 1) {
            const a = items[i];
            const b = items[j];
            const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (ox > 1 && oy > 1) {
              overlaps.push({ a: a.title, b: b.title, ox, oy });
            }
          }
        }
        return {
          headerWidth: headerRect.width,
          buttonCount: items.length,
          outOfBounds,
          overlaps,
        };
      })()`)

      assert.equal(inspection.error, undefined)
      assert.ok(inspection.buttonCount >= 4, `Expected visible toolbar buttons at ${width}px`)
      assert.deepEqual(
        inspection.outOfBounds,
        [],
        `[${label}] Toolbar buttons clipped at ${width}px: ${JSON.stringify(inspection.outOfBounds)}`,
      )
      assert.deepEqual(
        inspection.overlaps,
        [],
        `[${label}] Toolbar buttons overlapped at ${width}px: ${JSON.stringify(inspection.overlaps)}`,
      )
      checkedWidths.push({ label, width, buttonCount: inspection.buttonCount })
    }
  } finally {
    if (!win.isDestroyed()) {
      win.destroy()
    }
  }
  return checkedWidths
}

async function runGameSurfaceOverlayProbe() {
  ipcMain.handle('bookmark:getState', async () => ({
    list: [
      {
        id: 'probe-bm',
        name: 'Probe',
        url: '#mypage',
        background: '#297fc8',
        index: 1,
        parent: 0,
        keymap: '',
      },
    ],
    config: { enabled: true },
    overlayVisible: false,
    topSafeInsetPx: 34,
    stripWidthPx: 150,
  }))
  ipcMain.handle('floatingBall:getOverlaySnapshot', async () => ({
    state: { enabled: true, reloadOnSameUrl: false, balls: [] },
    theme: 'light',
    language: 'zh',
    viewportWidth: 480,
    viewportHeight: 700,
    balls: [],
    feedback: null,
    overlayVisible: false,
  }))

  const win = new BrowserWindow({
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

  try {
    await win.loadFile(path.join(RENDERER_DIR, 'gameSurfaceOverlay.html'))
    await delay(100)
    const probe = await win.webContents.executeJavaScript(`({
      hasApi: Boolean(window.gameSurfaceOverlay && window.gameSurfaceOverlay.bookmark && window.gameSurfaceOverlay.floatingBall && window.gameSurfaceOverlay.gesture),
      leakedGlobals: ['ipcRenderer', 'require', 'process', 'Buffer', 'bookmarkOverlay', 'floatingBallOverlay', 'gestureOverlay'].filter(
        (key) => typeof window[key] !== 'undefined'
      ),
      rootPointerEvents: {
        html: getComputedStyle(document.documentElement).pointerEvents,
        body: getComputedStyle(document.body).pointerEvents,
      },
      hiddenLayers: {
        bookmark: document.getElementById('bookmark-viewport')?.style.display,
        floatingBall: document.getElementById('floating-ball-root')?.style.display,
        gesture: document.getElementById('gesture-root')?.style.display,
      },
    })`)

    assert.equal(probe.hasApi, true, 'window.gameSurfaceOverlay must expose all 3 layer APIs')
    assert.deepEqual(
      probe.leakedGlobals,
      [],
      `gameSurfaceOverlayPreload leaked unexpected globals: ${probe.leakedGlobals.join(', ')}`,
    )
    assert.notEqual(
      probe.rootPointerEvents.html,
      'none',
      'html must keep default pointer-events so bookmark grace hover and mouseleave work',
    )
    assert.notEqual(
      probe.rootPointerEvents.body,
      'none',
      'body must keep default pointer-events so blank overlay moves/wheel work',
    )
    assert.deepEqual(probe.hiddenLayers, {
      bookmark: 'none',
      floatingBall: 'none',
      gesture: 'none',
    })

    // Verify real Chromium layer show -> single-layer hide -> all-hidden round trip.
    win.webContents.send('bookmark:stateChanged', {
      list: [
        {
          id: 'probe-bm',
          name: 'Probe',
          url: '#mypage',
          background: '#297fc8',
          index: 1,
          parent: 0,
          keymap: '',
        },
      ],
      config: {
        enabled: true,
        position: 'left',
        hideDelay: -1,
        opacity: 1,
        size: 2,
        customWidth: 62,
        customHeight: 24,
        align: 'left',
        margin: 8,
        mixed: 'yes',
        animation: true,
        scaleWithGame: false,
        showIcons: false,
        keymapEnabled: true,
        hoverBindEnabled: true,
        reloadOnSameUrl: false,
      },
      effectiveScale: 1,
      language: 'zh',
      overlayVisible: true,
      topSafeInsetPx: 34,
      stripWidthPx: 150,
    })
    win.webContents.send('floatingBall:overlaySnapshot', {
      state: { enabled: true, reloadOnSameUrl: false, balls: [] },
      theme: 'dark',
      language: 'zh',
      viewportWidth: 480,
      viewportHeight: 700,
      balls: [
        {
          item: {
            id: 'ball-1',
            name: 'Ball 1',
            enabled: true,
            displayMode: 'overlay',
            color: '#38bdf8',
            opacity: 0.85,
            keymap: '',
            savedUrl: null,
            savedAt: null,
            position: { xRatio: 0.9, yRatio: 0.7 },
          },
          pixelPos: { x: 400, y: 460 },
        },
      ],
      feedback: null,
      overlayVisible: true,
    })
    win.webContents.send('gesture:overlayFrame', {
      visible: true,
      points: [
        { x: 20, y: 40 },
        { x: 120, y: 40 },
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
    const readLayerDisplays = () =>
      win.webContents.executeJavaScript(`({
        bookmark: document.getElementById('bookmark-viewport')?.style.display,
        floatingBall: document.getElementById('floating-ball-root')?.style.display,
        gesture: document.getElementById('gesture-root')?.style.display,
      })`)
    const waitForLayerDisplays = async (expected, timeoutMs = 1500) => {
      const deadline = Date.now() + timeoutMs
      let actual = await readLayerDisplays()
      while (
        (actual.bookmark !== expected.bookmark ||
          actual.floatingBall !== expected.floatingBall ||
          actual.gesture !== expected.gesture) &&
        Date.now() < deadline
      ) {
        await delay(25)
        actual = await readLayerDisplays()
      }
      assert.deepEqual(actual, expected)
    }
    await waitForLayerDisplays({ bookmark: '', floatingBall: '', gesture: '' })

    win.webContents.send('floatingBall:overlaySnapshot', {
      state: { enabled: false, reloadOnSameUrl: false, balls: [] },
      theme: 'dark',
      language: 'zh',
      viewportWidth: 480,
      viewportHeight: 700,
      balls: [],
      feedback: null,
      overlayVisible: false,
    })
    await waitForLayerDisplays({ bookmark: '', floatingBall: 'none', gesture: '' })
  } finally {
    ipcMain.removeHandler('bookmark:getState')
    ipcMain.removeHandler('floatingBall:getOverlaySnapshot')
    if (!win.isDestroyed()) {
      win.destroy()
    }
  }
}

async function runCustomExtensionFailClosedCheck() {
  const userDataDir = path.join(tmpDir, 'ext-fail-closed')
  const dummyExtDir = path.join(tmpDir, 'dummy-mv3-ext')
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.mkdirSync(dummyExtDir, { recursive: true })
  fs.writeFileSync(
    path.join(dummyExtDir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'E2E Dummy Extension',
      version: '1.0.0',
    }),
    'utf8',
  )
  // Tampered/malformed persisted config enabling custom extensions without riskAcknowledgedAt.
  fs.writeFileSync(
    path.join(userDataDir, 'custom-extensions-host.json'),
    JSON.stringify({
      masterEnabled: true,
      extensions: [
        {
          id: '0123456789abcdef',
          sourceDir: dummyExtDir,
          enabled: true,
          addedAt: Date.now(),
          updatedAt: Date.now(),
        },
      ],
    }),
    'utf8',
  )

  const bridge = new ExtensionHostBridge({
    userDataDir,
    profileId: 'e2e-ext',
    getGameWebContents: () => null,
    getMainWindow: () => null,
  })
  const host = new CustomExtensionHost({ userDataDir, bridge })
  const extSession = session.fromPartition('persist:e2e-custom-ext-fail-closed')
  try {
    const initialStatus = await host.init(extSession, 1)
    assert.equal(
      initialStatus.masterEnabled,
      false,
      'CustomExtensionHost must fail closed when riskAcknowledgedAt is missing',
    )
    assert.equal(
      extSession.extensions.getAllExtensions().length,
      0,
      'Fail-closed gate must not load any unpacked extension into Chromium session',
    )

    const unackedAttempt = await host.setMasterEnabled(true, 1, { riskAcknowledged: false })
    assert.equal(unackedAttempt.ok, false)
    assert.equal(unackedAttempt.status.masterEnabled, false)
    assert.equal(extSession.extensions.getAllExtensions().length, 0)
  } finally {
    await host.dispose()
  }
}

async function runNativeAddonAbiSmoke() {
  if (process.platform === 'win32') {
    const addonPath = path.join(ROOT_DIR, 'resources', 'native', 'win_snap.node')
    assert.equal(fs.existsSync(addonPath), true, `Missing Windows native addon: ${addonPath}`)
    const mod = { exports: {} }
    process.dlopen(mod, addonPath)
    const addon = mod.exports
    for (const fnName of [
      'attachMaximizeHitTest',
      'setMaximizeHitRect',
      'detachMaximizeHitTest',
      'setDirectResizeMinContentWidth',
      'isWindowArranged',
      'getWindowFrameBounds',
      'isSecondaryMouseButtonPressed',
      'isShiftKeyPressed',
    ]) {
      assert.equal(
        typeof addon[fnName],
        'function',
        `win_snap.node missing expected export: ${fnName}`,
      )
    }

    const win = new BaseWindow({ width: 640, height: 480, show: false })
    try {
      const handle = win.getNativeWindowHandle()
      assert.ok(Buffer.isBuffer(handle) && handle.length > 0, 'Expected non-empty HWND buffer')
      const attached = addon.attachMaximizeHitTest(handle, () => {})
      assert.equal(attached, true, 'attachMaximizeHitTest should attach to a real BaseWindow HWND')
      const hitRectOk = addon.setMaximizeHitRect(handle, 46, 0, 46, 34, true)
      assert.equal(hitRectOk, true, 'setMaximizeHitRect should succeed on attached HWND')
      const clamped = addon.setDirectResizeMinContentWidth(handle, 320)
      assert.equal(clamped, true, 'setDirectResizeMinContentWidth should succeed on attached HWND')
      const arranged = addon.isWindowArranged(handle)
      assert.ok(
        arranged === false || arranged === true || arranged === undefined,
        'isWindowArranged must return boolean or undefined',
      )
      // Hidden windows intentionally short-circuit to `undefined` in win_snap.cc (`!IsWindowVisible`).
      const frame = addon.getWindowFrameBounds(handle)
      assert.equal(
        frame,
        undefined,
        'getWindowFrameBounds must return undefined on a hidden BaseWindow without crashing',
      )
      const detached = addon.detachMaximizeHitTest(handle)
      assert.equal(detached, true, 'detachMaximizeHitTest should cleanly detach')
      assert.equal(
        typeof addon.isShiftKeyPressed(),
        'boolean',
        'isShiftKeyPressed must return boolean',
      )
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
    return 'win_snap.node'
  }

  if (process.platform === 'darwin') {
    const addonPath = path.join(ROOT_DIR, 'resources', 'native', 'mac_clip.node')
    assert.equal(fs.existsSync(addonPath), true, `Missing macOS native addon: ${addonPath}`)
    const mod = { exports: {} }
    process.dlopen(mod, addonPath)
    const addon = mod.exports
    for (const fnName of [
      'listSubviewPointers',
      'wrapAddedSubview',
      'updateClipContainer',
      'removeClipContainer',
      'getWindowNumber',
      'setWindowExcludedFromWindowsMenu',
      'isPrimaryMouseButtonPressed',
      'isShiftKeyPressed',
    ]) {
      assert.equal(
        typeof addon[fnName],
        'function',
        `mac_clip.node missing expected export: ${fnName}`,
      )
    }

    const win = new BaseWindow({ width: 640, height: 480, show: false })
    try {
      const handle = win.getNativeWindowHandle()
      assert.ok(Buffer.isBuffer(handle) && handle.length > 0, 'Expected non-empty NSView handle')
      const subviews = addon.listSubviewPointers(handle)
      assert.ok(Array.isArray(subviews), 'listSubviewPointers must return string[]')
      const winNum = addon.getWindowNumber(handle)
      assert.equal(typeof winNum, 'number', 'getWindowNumber must return number')
      const excluded = addon.setWindowExcludedFromWindowsMenu(handle, true)
      assert.equal(typeof excluded, 'boolean', 'setWindowExcludedFromWindowsMenu must return boolean')
    } finally {
      if (!win.isDestroyed()) win.destroy()
    }
    return 'mac_clip.node'
  }

  return 'skipped'
}

function collectBundleSummaryKb() {
  const walkBytes = (dir, filterFn) => {
    if (!fs.existsSync(dir)) return 0
    let sum = 0
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        sum += walkBytes(full, filterFn)
      } else if (!filterFn || filterFn(entry.name)) {
        sum += fs.statSync(full).size
      }
    }
    return sum
  }
  const toKb = (bytes) => Number((bytes / 1024).toFixed(1))
  const mainIndexPath = path.join(OUT_DIR, 'main', 'index.js')
  const preloadCount = fs.readdirSync(PRELOAD_DIR).filter((name) => name.endsWith('.js')).length
  return {
    mainIndexKb: fs.existsSync(mainIndexPath) ? toKb(fs.statSync(mainIndexPath).size) : 0,
    preloadCount,
    rendererJsKb: toKb(walkBytes(RENDERER_DIR, (n) => n.endsWith('.js'))),
    rendererCssKb: toKb(walkBytes(RENDERER_DIR, (n) => n.endsWith('.css'))),
    rendererFontKb: toKb(walkBytes(RENDERER_DIR, (n) => n.endsWith('.woff2'))),
  }
}

app.whenReady().then(async () => {
  const startupMs = Math.round(performance.now() - tStart)
  const watchdog = setTimeout(() => {
    console.error('[e2e:smoke] Timed out after 25s')
    app.exit(1)
  }, 25_000)

  let mockServer = null
  try {
    mockServer = await startMockGameServer()
    await runGameViewportInvariantCheck(mockServer.url)
    const toolbarWidthsChecked = [
      ...(await runNarrowToolbarOverlapCheck(mockPreloadPath, process.platform)),
      ...(process.platform !== 'win32'
        ? await runNarrowToolbarOverlapCheck(win32MockPreloadPath, 'win32-sim')
        : []),
    ]
    await runGameSurfaceOverlayProbe()
    await runCustomExtensionFailClosedCheck()
    const nativeAddonSmoke = await runNativeAddonAbiSmoke()
    const bundleKb = collectBundleSummaryKb()

    const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1))
    const metrics = {
      startupMs,
      rssMb,
      appMetricsProcesses: app.getAppMetrics().length,
      viewportResizeCount: 0,
      toolbarWidthsChecked,
      gameSurfaceOverlayProbe: true,
      customExtensionsFailClosed: true,
      nativeAddonSmoke,
      bundleKb,
    }
    console.log(`[e2e:smoke] PASS ${JSON.stringify(metrics)}`)
    clearTimeout(watchdog)
    mockServer.server.close()
    app.exit(0)
  } catch (err) {
    console.error('[e2e:smoke] FAIL:', err)
    clearTimeout(watchdog)
    mockServer?.server.close()
    app.exit(1)
  }
})

function buildMockShellPreloadSource(platformOverride = null) {
  const platformExpr = platformOverride ? JSON.stringify(platformOverride) : 'process.platform'
  return `
const { contextBridge } = require('electron');
const mockPlatform = ${platformExpr};

const baseSettings = {
  onboardingCompleted: true,
  gameEntry: 'web',
  theme: 'light',
  language: 'zh',
  panelFontScale: 1,
  keepRunningInBackground: false,
  overlayPersistentWhenUnfocused: false,
  windowAutoSnapEnabled: true,
  raidIdAutoPasteEnabled: false,
  trackpadSwipeEnabled: true,
  trackpadSwipeBackDirection: 'left',
  toolPanelAttachment: 'inline',
  immersiveToolbarTrigger: 'hover',
  immersiveHoverDelayMs: 250,
  immersiveHoverArea: 'top',
  immersiveDragAreaHeightPx: 14,
  immersiveHandleOpacity: 0.7,
  windowOpacity: 1,
  windowOpacityOnlyWhenUnfocused: false,
  extensionInGameToastEnabled: true,
  extensionDesktopNotificationEnabled: false,
  addressBarVisible: true,
  addressBarSearchEngine: 'google',
  addressBarQuickSites: [],
  topChromeTier: 0,
  topChromeOrder: 'address-first',
  bossKey: { enabled: false, accelerator: 'Alt+H', muteOnHide: true },
  autoCheckUpdates: false,
  debugMode: false,
  homePage: { mode: 'mypage', customUrl: '' },
  companionStartPage: { mode: 'current', customUrl: '' },
  tarouToolbarButtonEnabled: true,
  userscriptsToolbarButtonEnabled: false,
  customExtensionsToolbarButtonEnabled: false,
};

const baseLayout = {
  rightWidth: 480,
  rightCollapsed: false,
  activeTab: 'accelerator',
  mobageBarVisible: false,
  gbfSubmenuVisible: false,
  tarouManageOpen: false,
  skipRaidAnimCss: false,
  greeTouchEmulation: 'off',
  greeFocusEmulation: true,
  gameZoomFactor: 1,
  alwaysOnTop: false,
  immersiveMode: false,
  immersiveToolbarRevealed: false,
  muted: false,
  devtoolsOpen: false,
  currentUrl: 'https://game.granbluefantasy.jp/#mypage',
  canGoBack: true,
  canGoForward: false,
  isMaximized: false,
  topChromeTier: 0,
  topChromeOrder: 'address-first',
  gameEntry: 'web',
  profileId: 'default',
  profileName: 'Default',
  profileColor: '#38bdf8',
  gameLoadError: null,
};

const noopUnsub = () => () => {};
const asyncNoop = async () => {};

contextBridge.exposeInMainWorld('gbfShell', {
  platform: mockPlatform,
  getEngineInfo: async () => ({
    mode: 'attached',
    binaryPath: null,
    controlPort: 24567,
    proxyPort: 24568,
    caFingerprint256: null,
    error: null,
    detectedCacheDir: null,
  }),
  onEngineInfoChanged: () => noopUnsub,
  controlRequest: async () => ({ ok: true, status: 200, data: null }),
  selectCacheDir: async () => ({ canceled: true, path: null }),
  checkCacheDirAccess: async () => ({ path: '', exists: false, readable: false, writable: false }),
  getGpuStatus: async () => ({
    infoLevel: 'complete',
    featureStatusReady: true,
    featureStatus: { gpu_compositing: 'enabled', '2d_canvas': 'enabled', webgl: 'enabled' },
    glRenderer: 'ANGLE (Mock, Mock Hardware GPU Direct3D11, D3D11)',
    glImplementationParts: '(gl=egl-angle,angle=d3d11)',
    devices: [{ vendorId: 0x10de, deviceId: 0x2805, active: true, deviceString: 'Mock Hardware GPU' }],
    gpuInfoUnavailable: false,
    gpuProcessCrashCount: 0,
    acknowledgedCrashCount: 0,
    sampledAt: Date.now(),
  }),
  openEngineConsole: async () => ({ ok: true }),
  getManagedProxyState: async () => ({
    followSystemProxy: false,
    appliedMode: 'direct',
    appliedUpstreamProxy: null,
    appliedDirectMode: 'direct',
    noteCode: null,
  }),
  setFollowSystemProxy: async () => ({
    followSystemProxy: false,
    appliedMode: 'direct',
    appliedUpstreamProxy: null,
    appliedDirectMode: 'direct',
    noteCode: null,
  }),
  refreshSystemProxy: async () => ({
    followSystemProxy: false,
    appliedMode: 'direct',
    appliedUpstreamProxy: null,
    appliedDirectMode: 'direct',
    noteCode: null,
  }),
  onManagedProxyStateChanged: () => noopUnsub,
  onSseStatus: () => noopUnsub,
  onSseLogs: () => noopUnsub,
  setEngineLogStreamActive: () => {},
  getLayoutState: async () => baseLayout,
  setRightWidth: async () => baseLayout,
  setActiveTab: async (tab) => ({ ...baseLayout, activeTab: tab }),
  toggleRightCollapse: async () => baseLayout,
  minimizeToolPanel: () => {},
  closeToolPanel: async () => baseLayout,
  toggleMobageBar: async () => baseLayout,
  toggleGbfSubmenu: async () => baseLayout,
  setTarouManageOpen: async () => baseLayout,
  setSkipRaidAnimCss: async () => baseLayout,
  setGreeTouchEmulation: async () => baseLayout,
  setGreeFocusEmulation: async () => baseLayout,
  setGameZoom: async () => baseLayout,
  toggleAlwaysOnTop: async () => baseLayout,
  toggleImmersiveMode: async () => baseLayout,
  setImmersiveToolbarRevealed: async () => baseLayout,
  setTopChromeDragPreview: () => {},
  onTopChromeMotion: () => noopUnsub,
  minimizeWindow: () => {},
  toggleMaximizeWindow: () => {},
  closeWindow: () => {},
  onWindowMaxButtonState: () => noopUnsub,
  startWindowDrag: () => {},
  moveWindowDrag: () => {},
  endWindowDrag: () => {},
  onGameStateChanged: () => noopUnsub,
  openCompanionUrl: asyncNoop,
  closeAllCompanions: asyncNoop,
  getAppMeta: async () => ({
    name: 'GBF Accelerator Browser',
    shortName: 'GBF Browser',
    version: '1.0.0',
    repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
    repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
    platform: mockPlatform,
  }),
  openAppRepo: async () => ({ ok: true }),
  getAppSettings: async () => baseSettings,
  completeOnboarding: async () => baseSettings,
  getTrackpadSwipeSystemStatus: async () => ({ systemSwipeBetweenPages: true }),
  getQuickSiteFavicons: async () => ({}),
  onQuickSiteFaviconsChanged: () => noopUnsub,
  onAppSettingsChanged: () => noopUnsub,
  getUpdateState: async () => ({
    phase: 'idle',
    currentVersion: '1.0.0',
    availableVersion: null,
    releaseDate: null,
    releaseNotes: null,
    progress: null,
    canAutoInstall: false,
    installMode: 'none',
    selectedAsset: null,
    availableAssets: [],
    platform: process.platform,
    downloadedFilePath: null,
    canOpenDownloadedFile: false,
    stageNote: null,
    isPackaged: false,
    dismissed: false,
    lastCheckedAt: null,
    error: null,
  }),
  onUpdateStateChanged: () => noopUnsub,
  listProfiles: async () => [],
  onProfileListChanged: () => noopUnsub,
  getDockState: async () => ({ toolPanelMode: 'none', extensionPopupMode: 'none', companionMode: 'none', profileWindowMode: 'none', placements: {} }),
  onDockStateChanged: () => noopUnsub,
  navigate: () => {},
  goBack: () => {},
  reload: () => {},
  focusGameView: () => {},
  setAddressBarFocused: () => {},
  onFocusAddressBar: () => noopUnsub,
  toggleMute: async () => baseLayout,
  toggleDevTools: async () => baseLayout,
  popupToolbarMoreMenu: asyncNoop,
  popupToolbarProfileMenu: asyncNoop,
  popupToolbarUserscriptsMenu: asyncNoop,
  popupToolbarCustomExtensionsMenu: asyncNoop,
  popupToolbarCompanionMenu: asyncNoop,
  popupQuickSitesMenu: asyncNoop,
  popupTopBookmarkMenu: asyncNoop,
  prewarmBookmarkOverflow: () => {},
  syncBookmarkOverflow: () => {},
  getDownloads: async () => ([{
    id: 'dl-1',
    filename: 'cache.zip',
    state: 'progressing',
    receivedBytes: 512,
    totalBytes: 1024,
    percent: 50,
    speedBytesPerSec: 256,
    savePath: '/tmp/cache.zip',
    startTime: Date.now(),
  }]),
  onDownloadsChanged: () => noopUnsub,
  popupDownloadsMenu: asyncNoop,
  openTabOverflowMenu: asyncNoop,
  setTabOverflowAvailable: () => {},
  getTarouStatus: async () => ({
    enabled: true,
    soundEnabled: false,
    autoScaleEnabled: false,
    loaded: true,
    sourceDir: '/tmp/tarou',
    sourceSource: 'custom',
    extensionId: 'tarou-e2e',
    name: 'Tarou',
    version: '1.0.0',
    sidePanelUrl: null,
    badgeText: '',
    error: null,
    capabilityGaps: [],
  }),
  onTarouStatusChanged: () => noopUnsub,
  onTarouNotification: () => noopUnsub,
  getUserscriptStatus: async () => ({
    masterEnabled: false,
    clipboardReadEnabled: false,
    loaded: false,
    extensionId: null,
    scripts: [],
    error: null,
  }),
  onUserscriptStatusChanged: () => noopUnsub,
  getCustomExtensionsStatus: async () => ({
    masterEnabled: false,
    extensions: [],
    error: null,
  }),
  onCustomExtensionsStatusChanged: () => noopUnsub,
  getGestureConfig: async () => ({
    enabled: false,
    showTrail: true,
    showHint: true,
    trailColor: '#38bdf8',
    trailWidth: 3,
    modifierTrigger: 'off',
    bindings: [],
  }),
  onGestureConfigChanged: () => noopUnsub,
  getBookmarkState: async () => ({
    list: [],
    config: { enabled: true, topBarOrder: [], hoverTrigger: true, triggerDelayMs: 0, keepOpenOnLeave: false, side: 'left', opacity: 0.9 },
  }),
  onBookmarkStateChanged: () => noopUnsub,
  onOpenBookmarkManager: () => noopUnsub,
  onFocusExperimentalSection: () => noopUnsub,
  getFloatingBallState: async () => ({ enabled: false, reloadOnSameUrl: false, balls: [] }),
  onFloatingBallStateChanged: () => noopUnsub,
});
`
}
