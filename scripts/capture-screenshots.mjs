#!/usr/bin/env node
/**
 * Deterministic offscreen Electron screenshot generator for README documentation.
 *
 * Renders the built Vue renderer (`out/renderer/index.html` and `out/renderer/toolPanel.html`)
 * against a 100% deterministic, zero-network, read-only Mock `window.gbfShell` preload,
 * capturing crisp 2x DPI PNGs across `zh`, `en`, and `ja` plus `shared/dark_mode.png`.
 *
 * Preserves `docs/images/wechat_sponsor.jpg`, `docs/images/shared/gameplay.png`, and
 * `docs/images/shared/companion.png` untouched.
 *
 * Usage:
 *   pnpm build && pnpm docs:screenshots
 *   node scripts/capture-screenshots.mjs --locale=zh --only=onboarding,accelerator
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT_DIR = path.resolve(__dirname, '..')
const RENDERER_DIR = path.join(ROOT_DIR, 'out', 'renderer')
const DOCS_IMAGES_DIR = path.join(ROOT_DIR, 'docs', 'images')
const VIEWPORT_WIDTH = 680
const VIEWPORT_HEIGHT = 720
const DEVICE_SCALE_FACTOR = 2
const ELECTRON_TIMEOUT_MS = 120_000

const ALL_LOCALES = ['zh', 'en', 'ja']
const PANEL_SHOTS = [
  { name: 'accelerator', tab: 'accelerator', readySelector: '[data-testid="network-healthcheck-card"]' },
  { name: 'bookmarks', tab: 'bookmarks', readySelector: '[data-testid="bookmarks-overlay-section"]' },
  { name: 'floating_ball', tab: 'floatingBall', readySelector: '[data-testid="floating-ball-delete-btn"]' },
  { name: 'gestures', tab: 'settings', readySelector: '[data-testid="gestures-reset-defaults-btn"]' },
  { name: 'accounts', tab: 'accounts', readySelector: '[data-testid="account-order-list"]' },
  { name: 'settings', tab: 'experimental', readySelector: '[data-settings-search-input]' },
]

function parseCliArgs(argv) {
  let locales = [...ALL_LOCALES]
  let localeExplicit = false
  let only = null
  for (const arg of argv) {
    if (arg.startsWith('--locale=')) {
      const parsed = arg
        .slice('--locale='.length)
        .split(',')
        .map((s) => s.trim())
        .filter((s) => ALL_LOCALES.includes(s))
      if (parsed.length > 0) {
        locales = parsed
        localeExplicit = true
      }
    } else if (arg.startsWith('--only=')) {
      only = new Set(
        arg
          .slice('--only='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      )
    }
  }
  return { locales, localeExplicit, only }
}

// ---------------------------------------------------------------------------
// 1. Plain Node launcher -> spawns Electron cleanly with isolated temp userData
// ---------------------------------------------------------------------------
if (!process.versions.electron) {
  const indexHtml = path.join(RENDERER_DIR, 'index.html')
  const toolPanelHtml = path.join(RENDERER_DIR, 'toolPanel.html')
  if (!fs.existsSync(indexHtml) || !fs.existsSync(toolPanelHtml)) {
    console.error('[docs:screenshots] Missing built renderer in out/renderer/. Run `pnpm build` first.')
    process.exit(1)
  }

  const require = createRequire(import.meta.url)
  const electronBin = require('electron')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE

  const res = spawnSync(electronBin, [__filename, ...process.argv.slice(2)], {
    cwd: ROOT_DIR,
    env,
    stdio: 'inherit',
    timeout: ELECTRON_TIMEOUT_MS,
  })
  if (res.error) {
    console.error('[docs:screenshots] Failed to spawn Electron:', res.error)
    process.exit(1)
  }
  process.exit(res.status ?? 1)
}

// ---------------------------------------------------------------------------
// 2. Electron Main Process -> deterministic mock IPC + offscreen capture
// ---------------------------------------------------------------------------
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'))
const APP_VERSION = typeof pkg.version === 'string' && pkg.version ? pkg.version : '1.7.1'

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gbf-docs-screenshots-'))

const { app, BrowserWindow, ipcMain } = await import('electron')

app.on('window-all-closed', () => {
  // Keep Electron alive while switching between capture windows
})

app.setPath('userData', path.join(tmpDir, 'userData'))
app.setPath('sessionData', path.join(tmpDir, 'sessionData'))
app.commandLine.appendSwitch('force-device-scale-factor', String(DEVICE_SCALE_FACTOR))
app.commandLine.appendSwitch('disable-gpu-vsync')
if (process.platform === 'linux') {
  app.commandLine.appendSwitch('no-sandbox')
}

function createLocalizedBookmarks(lang) {
  const presets = [
    {
      id: 'bm-mypage',
      url: '#mypage',
      index: 3,
      parent: 0,
      background: '#297fc8',
      keymap: 'Alt+1',
      showInOverlay: true,
      showInTopBar: true,
      names: { zh: '首页', ja: 'ホーム', en: 'Home' },
    },
    {
      id: 'bm-coop',
      url: '#coopraid/offer/null/0/1',
      index: 4,
      parent: 0,
      background: '#ffeb3b',
      keymap: '',
      showInOverlay: true,
      showInTopBar: true,
      names: { zh: '共斗', ja: '共闘', en: 'Co-op' },
    },
    {
      id: 'bm-unclaimed',
      url: '#quest/assist/unclaimed',
      index: 5,
      parent: 0,
      background: '#8dc3dd',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '未确认', ja: '未確認', en: 'Pending' },
    },
    {
      id: 'bm-raids',
      url: '#quest/assist',
      index: 7,
      parent: 0,
      background: '#c96883',
      keymap: 'Z',
      showInOverlay: true,
      showInTopBar: true,
      names: { zh: '副本列表', ja: '救援', en: 'Raids' },
    },
    {
      id: 'bm-raid-id',
      url: '#quest/assist_entry_id/0',
      index: 8,
      parent: 0,
      background: '#297fc8',
      keymap: 'Alt+2',
      showInOverlay: true,
      showInTopBar: true,
      names: { zh: '输入房间', ja: 'ID参戦', en: 'Raid ID' },
    },
    {
      id: 'bm-trial',
      url: '#trial_battle',
      index: 10,
      parent: 0,
      background: '#eee3c8',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '木桩', ja: '木人', en: 'Trial' },
    },
    {
      id: 'bm-arcarum',
      url: '#arcarum2',
      index: 11,
      parent: 0,
      background: '#259a80',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '塔罗首页', ja: '転世', en: 'Arcarum' },
    },
    {
      id: 'bm-sandbox',
      url: '#arcarum3',
      index: 12,
      parent: 0,
      background: '#cddc39',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '贤者肉鸽', ja: '砂箱', en: 'Sandbox' },
    },
    {
      id: 'bm-drops',
      url: '#shop/exchange/trajectory',
      index: 14,
      parent: 0,
      background: '#f1dfe4',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '水滴', ja: '軌跡の雫', en: 'Drops' },
    },
    {
      id: 'bm-history',
      url: '#quest/assist/history/1/0/0',
      index: 15,
      parent: 0,
      background: '#c96883',
      keymap: '',
      showInOverlay: true,
      showInTopBar: false,
      names: { zh: '履历', ja: '履歴', en: 'History' },
    },
  ]

  return {
    list: presets.map((p) => ({
      id: p.id,
      name: p.names[lang] ?? p.names.en,
      url: p.url,
      background: p.background,
      index: p.index,
      parent: p.parent,
      keymap: p.keymap,
      showInOverlay: p.showInOverlay,
      showInTopBar: p.showInTopBar,
    })),
    config: {
      enabled: true,
      position: 'left',
      hideDelay: -1,
      animation: true,
      margin: 13,
      size: 3,
      customWidth: 62,
      customHeight: 24,
      followGameZoom: true,
      scale: 1,
      align: 'left',
      mixed: 'no',
      opacity: 1,
      keymapEnabled: true,
      hoverBindEnabled: true,
      reloadOnSameUrl: true,
      showIcons: true,
    },
  }
}

function createLocalizedFloatingBalls(lang) {
  const names = {
    zh: ['古战场', '多人救援', '贤者肉鸽'],
    ja: ['古戦場', 'マルチ救援', '砂箱'],
    en: ['Guild War', 'Raids', 'Sandbox'],
  }[lang] ?? ['Guild War', 'Raids', 'Sandbox']

  return {
    enabled: true,
    reloadOnSameUrl: true,
    balls: [
      {
        id: 'ball-gw',
        name: names[0],
        enabled: true,
        displayMode: 'overlay',
        color: '#38bdf8',
        opacity: 0.82,
        keymap: 'Alt+F',
        savedUrl: 'https://game.granbluefantasy.jp/#event/teamraid',
        savedAt: 1735100000000,
        position: { xRatio: 0.94, yRatio: 0.62 },
      },
      {
        id: 'ball-raids',
        name: names[1],
        enabled: true,
        displayMode: 'overlay',
        color: '#34d399',
        opacity: 0.78,
        keymap: 'Alt+G',
        savedUrl: 'https://game.granbluefantasy.jp/#quest/assist',
        savedAt: 1735100060000,
        position: { xRatio: 0.94, yRatio: 0.74 },
      },
      {
        id: 'ball-sandbox',
        name: names[2],
        enabled: true,
        displayMode: 'toolbar',
        color: '#a78bfa',
        opacity: 0.78,
        keymap: '',
        savedUrl: 'https://game.granbluefantasy.jp/#arcarum3',
        savedAt: 1735100120000,
        position: { xRatio: 0.94, yRatio: 0.86 },
      },
    ],
  }
}

function createLocalizedProfiles(lang) {
  const labels = {
    zh: ['主账号', 'Steam 副号', 'GREE 移动号'],
    ja: ['メインアカウント', 'Steam サブ', 'GREE モバイル'],
    en: ['Main Account', 'Steam Alt', 'GREE Mobile'],
  }[lang] ?? ['Main Account', 'Steam Alt', 'GREE Mobile']

  return [
    {
      id: 'default',
      name: '主账号',
      partition: 'persist:gbf-game',
      color: '#38bdf8',
      isDefault: true,
      isPrimary: true,
      isRunning: true,
      isHibernated: false,
      createdAt: 1730000000000,
    },
    {
      id: 'profile-alt-steam',
      name: labels[1],
      partition: 'persist:gbf-game-alt-steam',
      color: '#34d399',
      gameEntry: 'steam',
      isDefault: false,
      isPrimary: false,
      isRunning: true,
      isHibernated: false,
      createdAt: 1731000000000,
    },
    {
      id: 'profile-alt-gree',
      name: labels[2],
      partition: 'persist:gbf-game-alt-gree',
      color: '#f59e0b',
      gameEntry: 'gree',
      isDefault: false,
      isPrimary: false,
      isRunning: false,
      isHibernated: true,
      createdAt: 1732000000000,
    },
  ]
}

const CACHE_DIR_MOCK = 'D:\\acgpower\\cache\\gbf\\https'
const CA_FP_MOCK = '87732778c10c03f49e2b65a1847cd901a3b7f824e6c9d102a5b4c3d2e1f0a9b8'

const SPARKLINE_SERIES = [
  { samples: 1180, p50: 84 },
  { samples: 1192, p50: 81 },
  { samples: 1201, p50: 78 },
  { samples: 1209, p50: 82 },
  { samples: 1217, p50: 75 },
  { samples: 1224, p50: 73 },
  { samples: 1230, p50: 71 },
  { samples: 1236, p50: 74 },
  { samples: 1242, p50: 70 },
  { samples: 1248, p50: 68 },
]

function buildRuntimeStatus(samplePoint) {
  const p50 = samplePoint?.p50 ?? 68
  const samples = samplePoint?.samples ?? 1248
  return {
    version: '2.6.0',
    platform: 'windows',
    proxy_running: true,
    listen_port: 8124,
    control_port: 8125,
    upstream_proxy: 'http://127.0.0.1:7890',
    direct_mode: false,
    uptime_seconds: 5420,
    requests: {
      total_apis: samples,
      total_assets: 4398,
      total_hits: 3930,
      ram_hits: 1420,
      disk_hits: 2510,
      cache_misses: 468,
      prefetch_requests: 196,
      prefetch_reused: 184,
      api_retries: 0,
    },
    cache: {
      ram_items: 1842,
      ram_mb: 112.4,
      cache_dir: CACHE_DIR_MOCK,
      is_standard_dir: true,
    },
    telemetry: {
      enabled: true,
      total_requests: samples,
      reused_connections: Math.round(samples * 0.96),
      new_connections: Math.max(1, samples - Math.round(samples * 0.96)),
      reuse_rate_percent: 96,
      retry_count: 0,
      percentiles: {
        p50_ms: p50,
        p95_ms: p50 + 64,
        p99_ms: p50 + 132,
        avg_ms: p50 + 6,
        samples,
      },
    },
  }
}

function buildSnapshot({ lang, theme, activeTab, onboardingCompleted }) {
  const runtimeStatus = buildRuntimeStatus(SPARKLINE_SERIES[0])
  return {
    appMeta: {
      name: 'GBF Accelerator Browser',
      shortName: 'GBF Accel Browser',
      version: APP_VERSION,
      repoSlug: 'Sagisawa/GBF-Accelerator-Browser',
      repoUrl: 'https://github.com/Sagisawa/GBF-Accelerator-Browser',
      platform: 'win32',
    },
    appSettings: {
      onboardingCompleted,
      gameEntry: 'web',
      theme,
      language: lang,
      panelFontScale: 1,
      keepRunningInBackground: false,
      bossKey: { enabled: true, accelerator: 'Alt+Q', muteOnHide: true },
      bossKeyRegistered: true,
      bossKeyError: null,
      autoCheckUpdates: true,
      ignoredUpdateVersion: null,
      debugMode: false,
      homePage: { mode: 'mypage', customUrl: '' },
      companionStartPage: { mode: 'current', customUrl: '' },
      tarouToolbarButtonEnabled: true,
      userscriptsToolbarButtonEnabled: false,
      customExtensionsToolbarButtonEnabled: false,
      overlayPersistentWhenUnfocused: true,
      windowAutoSnapEnabled: true,
      raidIdAutoPasteEnabled: true,
      trackpadSwipeEnabled: false,
      trackpadSwipeBackDirection: 'left',
      toolPanelAttachment: 'detached',
      immersiveToolbarTrigger: 'hover',
      immersiveHoverDelayMs: 180,
      immersiveHoverArea: 'center',
      immersiveDragAreaHeightPx: 12,
      immersiveHandleOpacity: 0.35,
      windowOpacity: 1,
      windowOpacityOnlyWhenUnfocused: false,
      extensionInGameToastEnabled: true,
      extensionDesktopNotificationEnabled: true,
      addressBarVisible: false,
      addressBarSearchEngine: 'google',
      addressBarQuickSites: [],
      topChromeTier: 0,
      topChromeOrder: 'address-first',
    },
    layout: {
      rightWidth: 420,
      activeTab,
      rightCollapsed: false,
      mobageBarVisible: false,
      gbfSubmenuVisible: false,
      isMuted: false,
      isDevToolsOpen: false,
      currentUrl: 'https://game.granbluefantasy.jp/#mypage',
      tarouManageOpen: false,
      skipRaidAnimCss: false,
      greeTouchEmulation: 'off',
      greeFocusEmulation: true,
      gameZoomFactor: 1,
      alwaysOnTop: false,
      immersiveMode: false,
      immersiveToolbarRevealed: false,
      isFullScreen: false,
      isMaximized: false,
      topChromeTier: 0,
      topChromeOrder: 'address-first',
      gameEntry: 'web',
      profileId: 'default',
      profileName: '主账号',
      profileColor: '#38bdf8',
      gameLoadError: null,
      isStarting: false,
    },
    engineInfo: {
      mode: 'attached',
      proxyPort: 8124,
      controlPort: 8125,
      binaryPath: null,
      baseDir: '',
      detectedCacheDir: CACHE_DIR_MOCK,
      cacheSource: 'attached-instance',
      caFingerprint256: CA_FP_MOCK,
      error: null,
    },
    runtimeStatus,
    goConfig: {
      upstream_proxy: 'http://127.0.0.1:7890',
      direct_mode: false,
      cache_dir: CACHE_DIR_MOCK,
      enable_ram_cache: true,
      ram_cache_max_mb: 512,
      enable_prefetch: true,
      enable_ram_warmup: true,
      ram_warmup_max_items: 500,
      shimakaze_mode: false,
      verify_upstream_tls: true,
    },
    managedProxyState: {
      supported: true,
      followSystemProxy: true,
      resolvedProxyUrl: 'http://127.0.0.1:7890',
      appliedMode: 'system',
      appliedUpstreamProxy: 'http://127.0.0.1:7890',
      appliedDirectMode: false,
      lastCheckedAt: 1735100000000,
      noteCode: null,
      noteDetail: null,
    },
    cacheDirAccess: {
      exists: true,
      readable: true,
      writable: true,
      path: CACHE_DIR_MOCK,
    },
    tarouStatus: {
      enabled: true,
      soundEnabled: true,
      autoScaleEnabled: false,
      loaded: true,
      sourceDir: 'D:\\Chrome-Extension-Tarou',
      sourceSource: 'default-drive-d',
      extensionId: 'mock-tarou-extension-id',
      name: 'Tarou',
      version: '4.0.7',
      sidePanelUrl: 'chrome-extension://mock-tarou-extension-id/sidepanel.html',
      badgeText: '',
      error: null,
      capabilityGaps: [],
    },
    userscriptStatus: {
      masterEnabled: false,
      clipboardReadEnabled: false,
      loaded: false,
      extensionId: null,
      scripts: [],
      error: null,
    },
    customExtensionsStatus: {
      masterEnabled: false,
      extensions: [],
      error: null,
    },
    updateState: {
      phase: 'idle',
      currentVersion: APP_VERSION,
      availableVersion: null,
      releaseDate: null,
      releaseNotes: null,
      progress: null,
      canAutoInstall: true,
      installMode: 'nsis',
      selectedAsset: null,
      availableAssets: [],
      platform: 'win32',
      downloadedFilePath: null,
      canOpenDownloadedFile: false,
      stageNote: null,
      isPackaged: true,
      dismissed: false,
      lastCheckedAt: 1735100000000,
      error: null,
    },
    profiles: createLocalizedProfiles(lang),
    dockState: {
      toolPanelMode: 'right',
      tarouPopupMode: 'none',
      profileWindowMode: 'right',
      companionMode: 'right',
      placements: {
        'profile:profile-alt-steam': { dockSide: 'right' },
      },
    },
    gestureConfig: {
      enabled: true,
      showTrail: true,
      showHint: true,
      trailColor: '#38bdf8',
      trailWidth: 3,
      modifierTrigger: 'alt',
      bindings: [
        { pattern: 'L', action: 'goBack' },
        { pattern: 'R', action: 'goForward' },
        { pattern: 'D', action: 'reload' },
        { pattern: 'UL', action: 'navAssist' },
        { pattern: 'UR', action: 'navHome' },
        { pattern: 'DR', action: 'openCompanionWindow' },
      ],
    },
    bookmarkState: createLocalizedBookmarks(lang),
    floatingBallState: onboardingCompleted
      ? createLocalizedFloatingBalls(lang)
      : { enabled: true, reloadOnSameUrl: true, balls: [] },
    downloads: [],
    quickSiteFavicons: {},
  }
}

const MOCK_PRELOAD_SOURCE = `'use strict';
const { contextBridge, ipcRenderer } = require('electron');

function sub(channel, cb) {
  const fn = (_ev, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const getSnap = () => ipcRenderer.invoke('__shot:snapshot');

const api = {
  platform: process.platform,
  getEngineInfo: () => getSnap().then((s) => s.engineInfo),
  onEngineInfoChanged: (cb) => sub('__shot:engine-info', cb),
  controlRequest: (req) => ipcRenderer.invoke('__shot:control', req),
  selectCacheDir: () => Promise.resolve({ canceled: true, path: null }),
  checkCacheDirAccess: () => getSnap().then((s) => s.cacheDirAccess),
  openEngineConsole: () => Promise.resolve({ ok: true }),
  getManagedProxyState: () => getSnap().then((s) => s.managedProxyState),
  setFollowSystemProxy: () => getSnap().then((s) => s.managedProxyState),
  refreshSystemProxy: () => getSnap().then((s) => s.managedProxyState),
  onManagedProxyStateChanged: (cb) => sub('__shot:managed-proxy', cb),
  onSseStatus: (cb) => sub('__shot:sse-status', cb),
  onSseLogs: (cb) => sub('__shot:sse-logs', cb),
  setEngineLogStreamActive: () => {},

  getLayoutState: () => getSnap().then((s) => s.layout),
  setRightWidth: () => getSnap().then((s) => s.layout),
  setActiveTab: (tab) => ipcRenderer.invoke('__shot:set-tab', tab),
  toggleRightCollapse: () => getSnap().then((s) => s.layout),
  minimizeToolPanel: () => {},
  closeToolPanel: () => getSnap().then((s) => s.layout),
  toggleMobageBar: () => getSnap().then((s) => s.layout),
  toggleGbfSubmenu: () => getSnap().then((s) => s.layout),
  setTarouManageOpen: () => getSnap().then((s) => s.layout),
  setSkipRaidAnimCss: () => getSnap().then((s) => s.layout),
  setGreeTouchEmulation: () => getSnap().then((s) => s.layout),
  setGreeFocusEmulation: () => getSnap().then((s) => s.layout),
  setGameZoom: () => getSnap().then((s) => s.layout),
  toggleAlwaysOnTop: () => getSnap().then((s) => s.layout),
  toggleImmersiveMode: () => getSnap().then((s) => s.layout),
  setImmersiveToolbarRevealed: () => getSnap().then((s) => s.layout),
  setTopChromeDragPreview: () => {},
  onTopChromeMotion: () => () => {},
  minimizeWindow: () => {},
  toggleMaximizeWindow: () => {},
  closeWindow: () => {},
  onWindowMaxButtonState: () => () => {},
  startWindowDrag: () => {},
  moveWindowDrag: () => {},
  endWindowDrag: () => {},
  onGameStateChanged: (cb) => sub('__shot:layout', cb),

  openCompanionUrl: () => Promise.resolve(),
  closeAllCompanions: () => Promise.resolve(),

  getAppMeta: () => getSnap().then((s) => s.appMeta),
  openAppRepo: () => Promise.resolve({ ok: true }),
  getAppSettings: () => getSnap().then((s) => s.appSettings),
  completeOnboarding: () => getSnap().then((s) => s.appSettings),
  setGameEntry: () => getSnap().then((s) => s.appSettings),
  setTheme: () => getSnap().then((s) => s.appSettings),
  setLanguage: () => getSnap().then((s) => s.appSettings),
  setPanelFontScale: () => getSnap().then((s) => s.appSettings),
  setKeepRunningInBackground: () => getSnap().then((s) => s.appSettings),
  setOverlayPersistentWhenUnfocused: () => getSnap().then((s) => s.appSettings),
  setWindowAutoSnapEnabled: () => getSnap().then((s) => s.appSettings),
  setRaidIdAutoPasteEnabled: () => getSnap().then((s) => s.appSettings),
  setTrackpadSwipeEnabled: () => getSnap().then((s) => s.appSettings),
  setTrackpadSwipeBackDirection: () => getSnap().then((s) => s.appSettings),
  getTrackpadSwipeSystemStatus: () => Promise.resolve({ systemSwipeBetweenPages: false }),
  setToolPanelAttachment: () => getSnap().then((s) => s.appSettings),
  setImmersiveToolbarTrigger: () => getSnap().then((s) => s.appSettings),
  setImmersiveHoverDelayMs: () => getSnap().then((s) => s.appSettings),
  setImmersiveHoverArea: () => getSnap().then((s) => s.appSettings),
  setImmersiveDragAreaHeightPx: () => getSnap().then((s) => s.appSettings),
  setImmersiveHandleOpacity: () => getSnap().then((s) => s.appSettings),
  setWindowOpacity: () => getSnap().then((s) => s.appSettings),
  setWindowOpacityOnlyWhenUnfocused: () => getSnap().then((s) => s.appSettings),
  setExtensionInGameToastEnabled: () => getSnap().then((s) => s.appSettings),
  setExtensionDesktopNotificationEnabled: () => getSnap().then((s) => s.appSettings),
  setAddressBarVisible: () => getSnap().then((s) => s.appSettings),
  setAddressBarSearchEngine: () => getSnap().then((s) => s.appSettings),
  setAddressBarQuickSites: () => getSnap().then((s) => s.appSettings),
  setTopChromeTier: () => getSnap().then((s) => s.appSettings),
  setTopChromeOrder: () => getSnap().then((s) => s.appSettings),
  updateBossKey: () => getSnap().then((s) => s.appSettings),
  setAutoCheckUpdates: () => getSnap().then((s) => s.appSettings),
  setDebugMode: () => getSnap().then((s) => s.appSettings),
  setHomePage: () => getSnap().then((s) => s.appSettings),
  setCompanionStartPage: () => getSnap().then((s) => s.appSettings),
  setTarouToolbarButtonEnabled: () => getSnap().then((s) => s.appSettings),
  setUserscriptsToolbarButtonEnabled: () => getSnap().then((s) => s.appSettings),
  setCustomExtensionsToolbarButtonEnabled: () => getSnap().then((s) => s.appSettings),
  onAppSettingsChanged: (cb) => sub('__shot:app-settings', cb),
  getQuickSiteFavicons: () => getSnap().then((s) => s.quickSiteFavicons),
  onQuickSiteFaviconsChanged: () => () => {},

  getUpdateState: () => getSnap().then((s) => s.updateState),
  checkForUpdates: () => getSnap().then((s) => s.updateState),
  downloadUpdate: () => getSnap().then((s) => s.updateState),
  cancelUpdateDownload: () => getSnap().then((s) => s.updateState),
  installUpdate: () => Promise.resolve({ ok: true }),
  openDownloadedUpdate: () => Promise.resolve({ ok: true }),
  revealDownloadedUpdate: () => Promise.resolve({ ok: true }),
  copyUpdateDownloadUrl: () => Promise.resolve({ ok: true }),
  openUpdateAssetUrl: () => Promise.resolve({ ok: true }),
  dismissUpdate: () => getSnap().then((s) => s.updateState),
  skipUpdateVersion: () => getSnap().then((s) => s.updateState),
  openUpdateDownloadPage: () => Promise.resolve({ ok: true }),
  openUpdateDialog: () => Promise.resolve({ ok: true }),
  onUpdateStateChanged: () => () => {},

  listProfiles: () => getSnap().then((s) => s.profiles),
  createProfile: () => Promise.resolve({ ok: true }),
  renameProfile: () => Promise.resolve({ ok: true }),
  reorderProfiles: () => Promise.resolve({ ok: true }),
  setProfileGameEntry: () => Promise.resolve({ ok: true }),
  deleteProfile: () => Promise.resolve({ ok: true }),
  openProfile: () => Promise.resolve({ ok: true }),
  switchProfile: () => Promise.resolve({ ok: true }),
  hibernateProfile: () => Promise.resolve({ ok: true }),
  clearProfileSession: () => Promise.resolve({ ok: true }),
  onProfileListChanged: (cb) => sub('__shot:profiles', cb),

  exportBrowserConfig: () => Promise.resolve({ ok: true, canceled: true }),
  importBrowserConfig: () => Promise.resolve({ ok: true, canceled: true }),
  resetBrowserSettings: () => Promise.resolve({ ok: true }),
  clearAllData: () => Promise.resolve({ ok: true }),

  getDockState: () => getSnap().then((s) => s.dockState),
  setToolPanelDockMode: () => getSnap().then((s) => s.dockState),
  setTarouPopupDockMode: () => getSnap().then((s) => s.dockState),
  setProfileWindowDockMode: () => getSnap().then((s) => s.dockState),
  setCompanionDockMode: () => getSnap().then((s) => s.dockState),
  onDockStateChanged: () => () => {},

  navigate: () => {},
  goBack: () => {},
  reload: () => {},
  focusGameView: () => {},
  setAddressBarFocused: () => {},
  onFocusAddressBar: () => () => {},
  toggleMute: () => getSnap().then((s) => s.layout),
  toggleDevTools: () => getSnap().then((s) => s.layout),
  copyCurrentUrl: () => Promise.resolve('https://game.granbluefantasy.jp/#mypage'),
  popupToolbarMoreMenu: () => Promise.resolve(),
  popupToolbarProfileMenu: () => Promise.resolve(),
  popupToolbarUserscriptsMenu: () => Promise.resolve(),
  popupToolbarCustomExtensionsMenu: () => Promise.resolve(),
  popupToolbarCompanionMenu: () => Promise.resolve(),
  popupQuickSitesMenu: () => Promise.resolve(),
  popupTopBookmarkMenu: () => Promise.resolve(),
  getDownloads: () => getSnap().then((s) => s.downloads),
  onDownloadsChanged: () => () => {},
  popupDownloadsMenu: () => Promise.resolve(),
  cancelDownload: () => Promise.resolve(true),
  openDownloadFile: () => Promise.resolve(true),
  showDownloadInFolder: () => Promise.resolve(true),
  clearFinishedDownloads: () => Promise.resolve([]),
  openTabOverflowMenu: () => Promise.resolve(),
  setTabOverflowAvailable: () => {},

  getTarouStatus: () => getSnap().then((s) => s.tarouStatus),
  selectTarouDir: () => getSnap().then((s) => ({ canceled: true, status: s.tarouStatus })),
  setTarouEnabled: () => getSnap().then((s) => s.tarouStatus),
  setTarouSoundEnabled: () => getSnap().then((s) => s.tarouStatus),
  setTarouAutoScaleEnabled: () => getSnap().then((s) => s.tarouStatus),
  reloadTarou: () => getSnap().then((s) => s.tarouStatus),
  openTarouView: () => Promise.resolve(),
  openTarouActionMenu: () => Promise.resolve(),
  onTarouStatusChanged: (cb) => sub('__shot:tarou', cb),
  onTarouNotification: () => () => {},

  getUserscriptStatus: () => getSnap().then((s) => s.userscriptStatus),
  setUserscriptsMasterEnabled: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  setUserscriptsClipboardReadEnabled: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  importUserscriptFile: () => getSnap().then((s) => ({ ok: false, canceled: true, status: s.userscriptStatus })),
  importUserscriptUrl: () => getSnap().then((s) => ({ ok: false, canceled: true, status: s.userscriptStatus })),
  setUserscriptEnabled: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  reloadUserscript: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  reloadAllUserscripts: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  clearUserscriptStorage: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  removeUserscript: () => getSnap().then((s) => ({ ok: true, status: s.userscriptStatus })),
  onUserscriptStatusChanged: () => () => {},

  getCustomExtensionsStatus: () => getSnap().then((s) => s.customExtensionsStatus),
  setCustomExtensionsMasterEnabled: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  importCustomExtensionDir: () => getSnap().then((s) => ({ ok: false, canceled: true, status: s.customExtensionsStatus })),
  setCustomExtensionEnabled: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  reloadCustomExtension: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  reloadAllCustomExtensions: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  removeCustomExtension: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  triggerCustomExtensionAction: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  openCustomExtensionView: () => getSnap().then((s) => ({ ok: true, status: s.customExtensionsStatus })),
  onCustomExtensionsStatusChanged: () => () => {},

  getGestureConfig: () => getSnap().then((s) => s.gestureConfig),
  updateGestureConfig: () => getSnap().then((s) => s.gestureConfig),
  resetGestureConfig: () => getSnap().then((s) => s.gestureConfig),
  onGestureConfigChanged: () => () => {},

  getBookmarkState: () => getSnap().then((s) => s.bookmarkState),
  activateBookmarkFromShell: () => Promise.resolve({ ok: true }),
  openBookmarkInCompanionFromShell: () => Promise.resolve({ ok: true }),
  reorderTopBarBookmark: () => getSnap().then((s) => s.bookmarkState),
  openBookmarkManager: () => Promise.resolve(),
  updateBookmarkConfig: () => getSnap().then((s) => s.bookmarkState),
  setBookmarkList: () => getSnap().then((s) => s.bookmarkState),
  resetBookmarkDefaults: () => getSnap().then((s) => s.bookmarkState),
  importBookmarkJson: () => Promise.resolve({ canceled: true }),
  exportBookmarkJson: () => Promise.resolve({ canceled: true }),
  onBookmarkStateChanged: (cb) => sub('__shot:bookmarks', cb),
  onOpenBookmarkManager: () => () => {},
  onFocusExperimentalSection: () => () => {},

  getFloatingBallState: () => getSnap().then((s) => s.floatingBallState),
  updateFloatingBallConfig: () => getSnap().then((s) => s.floatingBallState),
  addFloatingBall: () => getSnap().then((s) => s.floatingBallState),
  updateFloatingBall: () => getSnap().then((s) => s.floatingBallState),
  removeFloatingBall: () => getSnap().then((s) => s.floatingBallState),
  saveCurrentFloatingBallUrl: () => getSnap().then((s) => ({ ok: true, state: s.floatingBallState })),
  navigateFloatingBall: () => Promise.resolve({ ok: true, navigated: true }),
  clearFloatingBallUrl: () => getSnap().then((s) => s.floatingBallState),
  resetFloatingBallPosition: () => getSnap().then((s) => s.floatingBallState),
  popupFloatingBallToolbarContextMenu: () => Promise.resolve(),
  popupFloatingBallToolbarOverflowMenu: () => Promise.resolve(),
  onFloatingBallStateChanged: (cb) => sub('__shot:floating-balls', cb),
};

contextBridge.exposeInMainWorld('gbfShell', api);
`

const mockPreloadPath = path.join(tmpDir, 'mock-shell-preload.cjs')
fs.writeFileSync(mockPreloadPath, MOCK_PRELOAD_SOURCE, 'utf8')

let activeSnapshot = buildSnapshot({
  lang: 'zh',
  theme: 'light',
  activeTab: 'accelerator',
  onboardingCompleted: true,
})

ipcMain.handle('__shot:snapshot', () => activeSnapshot)
ipcMain.handle('__shot:set-tab', (_ev, tab) => {
  activeSnapshot = {
    ...activeSnapshot,
    layout: { ...activeSnapshot.layout, activeTab: tab },
  }
  return activeSnapshot.layout
})
ipcMain.handle('__shot:control', (_ev, req) => {
  const reqPath = typeof req?.path === 'string' ? req.path : ''
  if (reqPath === '/api/status') {
    return { ok: true, status: 200, data: activeSnapshot.runtimeStatus }
  }
  if (reqPath === '/api/config') {
    return { ok: true, status: 200, data: activeSnapshot.goConfig }
  }
  if (reqPath === '/api/cache/task-status') {
    return { ok: true, status: 200, data: {} }
  }
  if (reqPath === '/api/logs') {
    return { ok: true, status: 200, data: [] }
  }
  return { ok: true, status: 200, data: {} }
})

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForWindowSettled(win, extraMs = 350) {
  await win.webContents.executeJavaScript(
    `new Promise((resolve) => {
      const done = () => requestAnimationFrame(() => requestAnimationFrame(resolve));
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(done, done);
      } else {
        done();
      }
    })`,
    true,
  )
  await sleep(extraMs)
}

async function waitForSelector(win, selector, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = await win.webContents.executeJavaScript(
      `Boolean(document.querySelector(${JSON.stringify(selector)}))`,
      true,
    )
    if (found) return
    await sleep(60)
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${selector} (${label})`)
}

async function createCaptureWindow(htmlFile, snapshot, label) {
  activeSnapshot = snapshot
  const rendererErrors = []
  const win = new BrowserWindow({
    width: VIEWPORT_WIDTH,
    height: VIEWPORT_HEIGHT,
    useContentSize: true,
    show: false,
    paintWhenInitiallyHidden: true,
    frame: false,
    backgroundColor: snapshot.appSettings.theme === 'dark' ? '#080e1a' : '#f1f5f9',
    webPreferences: {
      preload: mockPreloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  })

  win.webContents.on('render-process-gone', (_ev, details) => {
    rendererErrors.push(`render-process-gone (${details.reason})`)
  })
  win.webContents.on('did-fail-load', (_ev, errorCode, errorDescription) => {
    rendererErrors.push(`did-fail-load (${errorCode}: ${errorDescription})`)
  })
  win.webContents.on('console-message', (ev) => {
    if (ev.level === 'error') {
      rendererErrors.push(`console error: ${ev.message}`)
    }
  })

  // Keep animations crisp and avoid half-faded captures
  win.webContents.on('did-finish-load', () => {
    void win.webContents.insertCSS(
      '*, *::before, *::after { animation-iteration-count: 1 !important; }',
    )
  })

  await win.loadFile(path.join(RENDERER_DIR, htmlFile))
  await waitForWindowSettled(win, 450)

  const assertHealthy = () => {
    if (rendererErrors.length > 0) {
      throw new Error(`Renderer error(s) in ${label}: ${rendererErrors.join('; ')}`)
    }
  }
  assertHealthy()
  return { win, assertHealthy }
}

async function capturePng(win, outPath) {
  await win.webContents.executeJavaScript(
    `document.querySelectorAll('.panel-scroll').forEach((el) => { el.scrollTop = 0; });`,
    true,
  )
  await waitForWindowSettled(win, 250)
  const image = await win.webContents.capturePage()
  const scales = image.getScaleFactors()
  const targetScale = scales.includes(DEVICE_SCALE_FACTOR)
    ? DEVICE_SCALE_FACTOR
    : Math.max(1, ...scales)
  const png = image.toPNG({ scaleFactor: targetScale })
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, png)
  const size = image.getSize(targetScale)
  const rel = path.relative(ROOT_DIR, outPath)
  console.log(
    `[docs:screenshots] Saved ${rel} (${size.width}x${size.height}, ${Math.round(png.length / 1024)} KB)`,
  )
}

async function captureSparklineFrames(win) {
  for (let i = 1; i < SPARKLINE_SERIES.length; i += 1) {
    const status = buildRuntimeStatus(SPARKLINE_SERIES[i])
    activeSnapshot = { ...activeSnapshot, runtimeStatus: status }
    win.webContents.send('__shot:sse-status', status)
    await sleep(20)
  }
  await waitForWindowSettled(win, 250)
}

async function run() {
  const { locales, localeExplicit, only } = parseCliArgs(process.argv.slice(2))
  const shouldRun = (name) => !only || only.has(name)

  // 1. Onboarding screenshots (index.html, light theme, per locale)
  if (shouldRun('onboarding')) {
    for (const lang of locales) {
      const label = `${lang}/onboarding`
      const snap = buildSnapshot({
        lang,
        theme: 'light',
        activeTab: 'accelerator',
        onboardingCompleted: false,
      })
      const { win, assertHealthy } = await createCaptureWindow('index.html', snap, label)
      try {
        await waitForSelector(win, '[data-testid="onboarding-panel-1"]', label)
        assertHealthy()
        await capturePng(win, path.join(DOCS_IMAGES_DIR, lang, 'onboarding.png'))
      } finally {
        win.destroy()
      }
    }
  }

  // 2. Tool Panel light-mode screenshots (toolPanel.html, per locale x 6 tabs)
  const wantedPanelShots = PANEL_SHOTS.filter((s) => shouldRun(s.name))
  for (const lang of locales) {
    for (const shot of wantedPanelShots) {
      const label = `${lang}/${shot.name}`
      const snap = buildSnapshot({
        lang,
        theme: 'light',
        activeTab: shot.tab,
        onboardingCompleted: true,
      })
      const { win, assertHealthy } = await createCaptureWindow('toolPanel.html', snap, label)
      try {
        await waitForSelector(win, shot.readySelector, label)
        if (shot.tab === 'accelerator') {
          await captureSparklineFrames(win)
        }
        assertHealthy()
        await capturePng(win, path.join(DOCS_IMAGES_DIR, lang, `${shot.name}.png`))
      } finally {
        win.destroy()
      }
    }
  }

  // 3. Shared dark-mode showcase (English, dark theme, Settings Center)
  const shouldRunDarkMode = only ? only.has('dark_mode') : !localeExplicit
  if (shouldRunDarkMode) {
    const label = 'shared/dark_mode'
    const snap = buildSnapshot({
      lang: 'en',
      theme: 'dark',
      activeTab: 'experimental',
      onboardingCompleted: true,
    })
    const { win, assertHealthy } = await createCaptureWindow('toolPanel.html', snap, label)
    try {
      await waitForSelector(win, '[data-settings-search-input]', label)
      assertHealthy()
      await capturePng(win, path.join(DOCS_IMAGES_DIR, 'shared', 'dark_mode.png'))
    } finally {
      win.destroy()
    }
  }
}

app.whenReady().then(async () => {
  let exitCode = 0
  try {
    await run()
  } catch (err) {
    console.error('[docs:screenshots] Capture failed:', err)
    exitCode = 1
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Ignore temp cleanup failure
    }
    app.exit(exitCode)
  }
})
