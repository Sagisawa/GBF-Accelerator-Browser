<p align="center">
  <img src="build/icon.png" alt="GBF Accelerator Browser" width="72" height="72" />
</p>

<h1 align="center">GBF Accelerator Browser</h1>

<p align="center">
  <a href="README.md">简体中文</a> | <b>English</b> | <a href="README.ja.md">日本語</a>
</p>

A clean-room desktop browser shell for **Granblue Fantasy** built with **Electron 45.5.0 (Chromium 156) + Vue 3.5**, tightly integrated with the Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** local static asset cache / transparent proxy engine and a non-destructive MV3 host for the unpacked Tarou extension.

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#sponsor--support)

Scope boundary: **The `main` branch hosts exclusively the browser shell, Go accelerator integration, Tarou MV3 host, native viewport clipping, and productivity tools.** It never alters game logic, never injects scripts/styles into the game world, and provides zero gameplay automation.

> 📥 **Download Ready-to-Use Releases**: Visit [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases):
> - **Windows (`x64`)**: Available as both **NSIS Installer (`Setup.exe`)** and **Portable (`.zip`)**, bundled with the Go accelerator binary.
> - **macOS (`Universal 2`)**: Available as **`.dmg`** and **`.zip`** (native support for both Apple Silicon and Intel Macs).

---

## UI Preview

| Clean Gameplay Viewport | Same-Account Companion Window (Dual-Box) |
| :---: | :---: |
| <img src="docs/images/shared/gameplay.png" alt="Clean Gameplay Viewport" height="520" /> | <img src="docs/images/shared/companion.png" alt="Same-Account Companion Window" height="520" /> |

| First-Launch Onboarding | Integrated Go Engine & Telemetry |
| :---: | :---: |
| ![First-Launch Onboarding](docs/images/en/onboarding.png) | ![Integrated Go Engine & Telemetry](docs/images/en/accelerator.png) |

| Floating Bookmarks & Hotkeys | Liquid-Glass Floating Balls |
| :---: | :---: |
| ![Floating Bookmarks & Hotkeys](docs/images/en/bookmarks.png) | ![Liquid-Glass Floating Balls](docs/images/en/floating_ball.png) |

| Mouse Gestures | Multi-Account Profile Isolation |
| :---: | :---: |
| ![Mouse Gestures](docs/images/en/gestures.png) | ![Multi-Account Profile Isolation](docs/images/en/accounts.png) |

| Settings (Light Theme) | Settings (Dark Theme) |
| :---: | :---: |
| ![Settings Light Theme](docs/images/en/settings.png) | ![Settings Dark Theme](docs/images/shared/dark_mode.png) |

---

## Architecture & Security Boundaries

The browser enforces **strict physical separation between the host shell (Main / Vue UI) and the game sandbox (`WebContentsView`)**, ensuring acceleration routing, extension bridging, and overlay widgets execute strictly at the host or separate overlay-window layer without mutating the game page.

### Core Data Flow Diagram

```mermaid
flowchart TD
    User["Real Hardware Input (Mouse / Keyboard)"]
    Shell["Vue 3.5 Shell UI (shellPreload · sandbox)"]
    Main["Electron Main Process<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["Game WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    TarouPanel["Tarou SidePanel / WindowPanel<br/>(Isolated Extension View)"]
    Overlays["Transparent Click-Through Overlays<br/>(Bookmarks / Floating Ball / Gestures / Toast)"]

    subgraph Bridge ["Authenticated Local Bridge (127.0.0.1:0 · 24B Random Token)"]
        ExtHost["TarouExtensionHost + ExtensionHostBridge<br/>(Junction / Symlink Read-Only Mount for assets/)"]
    end

    subgraph GoSidecar ["Go Accelerator Sidecar (GBF-Accelerator)"]
        DataPlane["Data Plane (default :8124)<br/>RAM SLRU + SSD Cache + HTTP/2 Multiplexing + Passthrough"]
        CtrlPlane["Control Plane (default :8125)<br/>REST API / SSE Live Logs / /api/cert/status"]
    end

    User -->|"Physical Input"| GameView
    Shell <-->|"IPC (Never Touches Game DOM)"| Main
    Main -->|"Read-Only CDP 1.3 Network.enable (Bounded)"| GameView
    Main <-->|"Bounds Sync / Mouse Forwarding"| Overlays
    GameView -->|"HTTP/HTTPS + Pinned Local CA (MITM Domains)<br/>ws.game.* Defers to System Trust (-3)"| DataPlane
    Main -->|"attached Reuse / spawned (-nogui -watch-stdin)"| CtrlPlane
    Main <-->|"Authenticated WS"| ExtHost
    ExtHost <-->|"chrome.* API Shims"| TarouPanel
```

<details>
<summary>Click to view ASCII architecture overview (fallback when diagrams are unavailable)</summary>

```text
======================================================================
1. Host Shell & Compositor Layer
   ├─ Windows: BrowserWindow (titleBarOverlay) + parent View (gameClipView) offset clipping
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition) + transparent-hole shellView
   │           + native/mac_clip.mm (AppKit/QuartzCore layer masks & hitTest hole passthrough)
   └─ Overlays: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TarouNotificationOverlay
                (Non-focusable transparent BrowserWindow; Win forward: true / macOS NSTrackingArea)
======================================================================
2. Game Sandbox Layer (WebContentsView - Zero Intrusion)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: Single-file bundle; NO contextBridge global exposure
   ├─ Startup-only observer for #mobage-game-container & #submenu (immediate disconnect on match/timeout)
   ├─ Never injects <style>/<script> or modifies style/class; never calls sendInputEvent on gameView
   └─ Optional opt-in experiment toggle uses insertCSS({ cssOrigin: 'user' }) only when enabled
======================================================================
3. Session & Certificate Verification Layer
   ├─ Partitioned Sessions: persist:gbf-game (and per-profile persist:gbf-game-<id>)
   ├─ Direct Proxy: fixed_servers -> 127.0.0.1:<proxyPort>, bypass: 127.0.0.1;localhost;<local>
   ├─ Local CA Pinning: Cross-checks SHA-256 of :8125/api/cert/status and :8124/ca.crt
   │                    Validates only isGBFMitmDomain hosts; non-MITM & ws.game.* return -3
   ├─ User-Agent: Strips only Electron/... suffix while keeping authentic Chromium major/minor version
   └─ Mobage Auth: Strips USE_CHIPS and ; Partitioned only for https://*.mobage.jp/*
======================================================================
4. Go Sidecar & Tarou MV3 Host Layer
   ├─ EngineManager: Attaches to :8125 if running; else spawns -nogui -watch-stdin sidecar
   │                 Enforces clean_zombies=false, auto_system_proxy=false, auto_start=false
   └─ TarouHost: 127.0.0.1:0 + 24B random token; stages assets/ via junction/symlink
                 Calls cleanStagedDirectorySafely() to unlink before cleanup; never edits sourceDir
======================================================================
```
</details>

### Security & Non-Intrusion Guarantees

| Boundary | Enforcement Details |
| :--- | :--- |
| **Clean Main World** | No `<style>` or `<script>` injection, no DOM/attribute mutation, and no exposed globals inside the game page. Official `/ob/r` heartbeats, `/rest/error/js`, and Datadog RUM pass through untouched. Only the opt-in "Disable expansion animations" switch (off by default) applies `insertCSS(..., { cssOrigin: 'user' })`. |
| **Zero Automation** | Never calls `sendInputEvent`, CDP `Input.dispatch*`, or `.click()` macros on `gameView`. All gameplay interactions originate from real user hardware input. |
| **Viewport Width Invariant** | Hiding the Mobage left bar (`64px`), GBF `#submenu`, and black borders relies exclusively on host compositor clipping. `gameView.width` tracks only the main content width so collapsing sidebars or dragging splitters never triggers GBF `onresize` page reloads. |
| **Strict Local CA Pinning** | `ignore-certificate-errors` is never used. Leaf certificates are verified via `X509Certificate` exclusively for GBF / Mobage MITM domains; all other hosts and WebSockets defer to system trust (`-3`), and invalid certs are rejected (`-2`). |
| **Single-File Preload Rule** | Every `src/preload/*.ts` entrypoint compiles to a standalone bundle with zero shared `chunks/`, guaranteeing compatibility with `sandbox: true`. |
| **Anti-Detection Restraint** | Avoids superfluous hooks on `navigator.webdriver`, `plugins`, Canvas/WebGL/Audio fingerprints, TLS ordering, or artificial delays—keeping native Chromium as clean as possible. |

---

## Core Feature Matrix

### ⚡ Dual-Mode Go Engine Integration & Proxy Sync
- **Seamless Attach or Sidecar Spawn**: Probes `127.0.0.1:8125` on launch. If a standalone `GBF-Accelerator` instance is active, attaches to it (`attached`) without killing it on browser exit; otherwise spawns the bundled sidecar (`spawned`) with `-watch-stdin` lifecycle binding and clean lock release before quitting or updating.
- **Managed Upstream Proxy (`ManagedProxyManager`)**: Resolves system proxy rules (filtering self-loop ports) and keeps the Go sidecar's upstream proxy setting in sync.
- **Live Telemetry & Cache Tools**: Displays real-time RAM/disk hit ratios, API P50 latency, connection reuse rate, and bounded SSE logs (`<= 150` entries), plus one-click ACGPower cache discovery, RAM clear, cache health repair, and old-version slimming.

### 🧩 Non-Destructive Tarou MV3 Extension Host
- **Read-Only Source Handling**: Discovers an unpacked `Chrome-Extension-Tarou` directory (or accepts user selection / `TAROU_EXTENSION_DIR`), validates `manifest_version: 3` + `background.js`, and stages an isolated runtime copy linking `assets/` via Windows junction or macOS symlink. `cleanStagedDirectorySafely()` always unlinks `assets/` before removing staged directories.
- **Authenticated Local MV3 Bridge**: Exposes `chrome.sidePanel`, `chrome.windows`, `chrome.tabs`, `chrome.contextMenus`, `chrome.scripting`, and read-only `chrome.debugger` (`Network.enable` bounded to `16MB/4MB/64KB`) over a `127.0.0.1:0` WebSocket protected by a 24-byte random token.
- **Flexible Extension Surfaces**: Supports an embedded right-hand SidePanel (deferred mount to avoid conflicts with pop-out mode), standalone dockable `WindowPanel`, independent Tarou notification sound mute, and desktop toast overlays (`TarouNotificationOverlay`).

### 🖥️ Windows & macOS Native Compositing & Multi-Window
- **Native macOS Support**:
  - **Compositor Clipping (`native/mac_clip.mm`)**: Works around Electron macOS `View` non-clipping behavior using `BaseWindow` + transparent-hole `shellView` + universal Objective-C++ `mac_clip.node` (`arm64` + `x86_64`) applying `CALayer` masks and `hitTest` hole passthrough.
  - **Overlay Cursor Forwarding**: Uses AppKit `NSTrackingArea (NSTrackingActiveAlways)` and local cursor monitoring so focusless transparent overlays retain accurate hover/leave detection.
  - **Localized Native Menus & UX**: Provides localized `zh` / `ja` / `en` macOS application menus (`Cmd+C/V/X/A/Z/Q/W`), traffic-light titlebar insets (automatically collapsed in fullscreen), Squircle Dock icon, and `Option` modifier labels for the Boss Key.
- **Multi-Account Profiles & Companion Window (Dual-Box)**:
  - Isolated per-profile sessions (`persist:gbf-game-*`) with per-account game entry overrides (`Web` / `Steam`) and window/switch launching.
  - **Companion Window**: Opens additional game windows sharing the active account session, with smart left/right edge snapping and docking (`WindowDockManager`).

### 🔖 Desktop Productivity Suite
- **Floating Bookmarks (`BookmarkOverlay`)**: 15 localized (`zh` / `ja` / `en`) default GBF bookmarks (auto-translating untouched presets on language change while preserving custom names), top-edge hover bar, keyboard shortcuts (auto-paused when game inputs are focused), and JSON import/export.
- **Liquid-Glass Floating Balls (`FloatingBallOverlay`)**: Multiple draggable floating shortcuts inside the game area (click to navigate saved URL, long-press `0.55s` to save current page, customizable tint and opacity).
- **Mouse Gestures (`GestureOverlay`)**: Right-button drag gesture recognition with customizable bindings and URL navigation; includes macOS `mousedown` context-menu deferral (`deferContextMenuIfTracking`) so gestures never conflict with right-click menus.
- **Boss Key, Zoom & Data Management**: Global hide-and-mute Boss Key (`app.hide()`/`app.show()` for macOS fullscreen), `50%–200%` viewport zoom, Always-on-Top, full browser config export/import, per-profile session reset, and factory reset.

### 🔄 Restrained Updates & Portable Storage
- **User-Confirmed Updates**: `autoDownload` and `autoInstallOnAppQuit` are strictly disabled. Update availability and install prompts occur only with explicit user confirmation (supporting "Not now" and "Skip this version"), releasing Go sidecar file locks before `quitAndInstall`.
- **Windows Portable Isolation**: In packaged Windows builds without `Uninstall*.exe` and with a writable `<exeDir>\data` folder, `userData` and `sessionData` automatically redirect to `<exeDir>\data`; NSIS installs, dev builds, and macOS keep standard OS paths.

---

## Quick Start

### Option 1: Pre-Built Releases (Recommended)

#### Windows (`x64`)
1. Download from [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases):
   - **Installer**: `GBF Accelerator Browser Setup x.y.z.exe` (supports user-confirmed in-app updates).
   - **Portable**: `GBF Accelerator Browser-x.y.z-win.zip` (extract and run; settings and caches are stored in `<exeDir>\data`).
2. On first launch, follow the onboarding wizard to confirm your **game entry**, **cache folder**, **upstream proxy**, and **unpacked Tarou folder**.

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. Download the `.dmg` or `.zip` from [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases).
2. Drag `GBF Accelerator Browser.app` into **Applications**.
3. **Unsigned Build Notice**: Releases are not Apple-notarized. If Gatekeeper blocks first launch, allow it in **System Settings -> Privacy & Security** or run:
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### Option 2: Run & Build from Source

#### Prerequisites
- **Node.js** `22+` and **pnpm**
- **macOS**: Xcode Command Line Tools (`clang++` to compile `native/mac_clip.mm`)

#### Clone, Sync Engine & Launch
```bash
# 1. Clone and install dependencies
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. Sync the Go Accelerator binary into resources/engine/
#    Checks ../go-Accelerator/bin first, otherwise downloads from Sagisawa/GBF-Accelerator releases
pnpm engine:sync
# Force download from GitHub Release:
pnpm engine:sync:release

# 3. Run in development mode (auto-compiles resources/native/mac_clip.node on macOS)
pnpm dev
```

#### Useful Environment Variables
- `GBF_ACCELERATOR_BIN`: Explicit path to a local `GBF_Accelerator` / `Chrome` binary.
- `TAROU_EXTENSION_DIR`: Explicit path to the unpacked Tarou extension folder.
- `GBF_UPDATE_FEED_URL`: Local static feed URL for isolated update testing only.

---

## Practical FAQ

### Q1: Why does Tarou fail to load, or why can't I select a `.zip` / `.crx` archive?
- **Cause**: The MV3 host mounts unpacked extension source files (`manifest_version: 3` + `background.js`) directly.
- **Solution**: Extract the Tarou extension archive into a regular directory containing `manifest.json` and `background.js`, then select that directory in onboarding or **Tarou -> Manage**. On Windows, the app automatically scans `Chrome-Extension-Tarou` across drives; on macOS, it probes `~/Chrome-Extension-Tarou`, `~/Downloads/Chrome-Extension-Tarou`, and `~/Documents/Chrome-Extension-Tarou`.

### Q2: Will this conflict if I already have standalone `GBF-Accelerator` running?
- **No**. `EngineManager` probes `127.0.0.1:8125` on startup. When a standalone Go instance is detected, the browser switches to **`attached` mode** and reuses its proxy/control ports cleanly without terminating it when the browser exits.

### Q3: How can I reuse my existing ACGPower or legacy accelerator cache?
- Click **Auto Detect** or **Select Folder** during onboarding or in the **Accelerator** tab and point it to your existing cache root (e.g. `D:\acgpower\cache\gbf\https` or `~/Library/Application Support/ACGPower/cache/gbf`). If a standalone Go instance is already attached, the browser inherits its active cache directory automatically.

### Q4: Where are user data and settings stored on Windows Installer vs Portable `.zip`?
- **NSIS Installer** (when `Uninstall*.exe` exists alongside the executable): `%APPDATA%\gbf-accelerator-browser`.
- **Portable `.zip`** (packaged Windows build without `Uninstall*.exe` and writable `<exeDir>\data`): `<exeDir>\data`.
- **Migration**: Use **Settings -> Data Management** to export or import a complete configuration bundle (bookmarks, floating balls, gestures, profiles, and app settings).

### Q5: Why does macOS open GitHub Releases instead of auto-installing updates in-app?
- Squirrel.Mac requires paid Apple Developer code signing and notarization for in-place self-updates. Unsigned open-source builds automatically fall back to opening the release download page after user confirmation.

### Q6: How do I switch between Web (Mobage/DMM) and Steam entries, or fix Mobage login issues?
- Switch globally under **Settings -> Window -> Default Game Entry**, or override the entry per account in the **Accounts** tab.
- The browser automatically strips `USE_CHIPS` and `; Partitioned` on `https://*.mobage.jp/*` responses. If stale cookies persist from an older session, clear the session for that profile in **Accounts** and sign in again.

### Q7: Right-click gestures or transparent overlays behave unexpectedly on macOS?
- `GestureManager` defers `context-menu` events on `mousedown` until button release (`deferContextMenuIfTracking`), and `native/mac_clip.mm` forwards cursor tracking via `NSTrackingArea` so focusless overlays regain click-through cleanly on mouse leave.

### Q8: Does the experimental "Disable expansion animations" toggle break the zero-intrusion rule?
- The switch is **off by default**. Only when explicitly enabled by the user does the browser call `webContents.insertCSS(..., { cssOrigin: 'user' })` on game domains; it never inserts DOM `<style>` nodes or executes injected JavaScript.

---

## Development, Testing & Verification Boundaries

### Build & Packaging Commands

**Windows PowerShell 5.1**:
```powershell
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

pnpm dist:dir
pnpm dist:win
```

**macOS**:
```bash
pnpm typecheck && pnpm test && pnpm build

# Universal 2 (.dmg + .zip)
pnpm dist:mac

# Fast local Apple Silicon build
pnpm exec electron-builder --mac --arm64 --dir
```

### Automated Test Matrix

The repository includes **25 Vitest unit test files (157 tests)** plus build/sandbox verification:

| Check | Coverage | Status |
| :--- | :--- | :---: |
| `pnpm typecheck` | Strict TypeScript checks across main/preload (`tsconfig.node.json`) and Vue renderer (`tsconfig.web.json`) | **PASS** |
| `certPinning.test.ts` (14) | GBF / Mobage MITM host matching, X.509 local CA chain verification, expiry checks, `ws.game.*` passthrough (`-3`) | **PASS** |
| `gamePreload.test.ts` (2) | Startup-only DOM observer teardown and zero global exposure | **PASS** |
| `gameViewport.test.ts` (14) | Host clipping bounds, `gameView` width invariant, modal/auth relaxation | **PASS** |
| `extensionHostBridge.test.ts` (4) | Dead IPC channel cleanup, `ENGINE_CONTROL_REQUEST` validation, authenticated bridge | **PASS** |
| `tarouExtensionHost.test.ts` (14) | Unpacked manifest validation, Win/Mac source discovery, `cleanStagedDirectorySafely` junction/symlink unlinking | **PASS** |
| `engineManager.test.ts` / `cacheDiscovery.test.ts` (14) | `attached` / `spawned` args, `-watch-stdin` fallback, cross-platform cache scanning | **PASS** |
| `managedProxyManager.test.ts` (7) | System proxy directive parsing and self-loop port filtering | **PASS** |
| `gestureManager.test.ts` / `gestures.test.ts` (11) | Gesture pattern recognition and macOS `mousedown` context-menu deferral | **PASS** |
| `transparentOverlayWindow.test.ts` / `windowDockManager.test.ts` (12) | Overlay mouse passthrough state and multi-window edge docking math | **PASS** |
| `bookmarks.test.ts` / `floatingBall.test.ts` (15) | Trilingual default bookmark localization/migration and floating ball state sanitization | **PASS** |
| `appSettings.test.ts` / `profileManager.test.ts` / `dataManagement.test.ts` (20) | Boss Key, profile isolation, config export/import/reset, and atomic file writes (`atomicFile.test.ts`) | **PASS** |
| `portableUserData.test.ts` / `updaterManager.test.ts` / `appMenu.test.ts` / `platform.test.ts` / `i18n.test.ts` (18) | Windows portable routing, restrained updater, macOS localized menus, synchronous initial platform resolution | **PASS** |
| `raidNoAnimCss.test.ts` / `tarouPanelStyle.test.ts` (8) | Opt-in user CSS rules and Tarou side panel style normalization | **PASS** |
| Sandboxed Preload & Headless Probe | Verified 6 standalone bundles in `out/preload/` (zero `chunks/`); Windows `spawnSync` headless Electron probe exited `0` | **PASS** |

### Verification Boundaries

- **Verified**:
  - **Windows x64**: Full `typecheck`, `vitest` (25 files / 157 tests), `electron-vite build`, `electron-builder --dir`, headless Electron `sandbox: true` preload probe, and live desktop launch verification.
  - **macOS (`feat/macos-compatibility` merged into `main`)**: Apple Silicon implementation and verification of `BaseWindow` + `mac_clip.mm` compositor clipping, transparent overlay cursor tracking, Option Boss Key, trilingual native menu, and right-click gesture deferral.
- **Environment-Dependent**:
  - Synchronous initial platform resolution (`7167378`) has been verified across build, unit tests, and Electron preload probe on Windows; cold-start visual check on macOS should be reconfirmed after pulling `main`.
  - Unsigned macOS `.dmg` / `.zip` launch behavior depends on local macOS Gatekeeper settings.

---

## Repository Structure

```text
.
├── .github/workflows/   # Dual-platform Windows & macOS release workflow
├── build/               # Application icons (icon.ico / icon.icns / icon-mac.png / icon.png)
├── docs/images/         # Trilingual UI screenshots & sponsor QR image
├── native/              # macOS native compositor clipping & cursor monitor addon (mac_clip.mm)
├── resources/           # Bundled extra resources (engine/ Go sidecar, native/ .node addon)
├── scripts/             # sync-engine.mjs & build-mac-clip.mjs build helpers
├── src/
│   ├── main/            # Electron main process (engine, CA pinning, viewport, Tarou host, dock, updater)
│   ├── preload/         # Sandboxed single-file preload scripts (zero chunks/)
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 shell UI & overlay windows
│   └── shared/          # Shared types, platform detection, zh/ja/en i18n, bookmarks & gestures
└── tests/unit/          # Vitest unit test suite (25 files / 157 tests)
```

---

## Credits & Disclaimer

- Core acceleration engine: [Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- This software provides only local static asset caching, a clean browser viewport container, and a non-destructive extension host compatibility layer. It does not modify game data, scripts, or memory, nor does it automate gameplay. Please comply with the Cygames End User License Agreement and use third-party extensions at your own discretion.

---

## Sponsor & Support

If **GBF Accelerator Browser** helps streamline your Granblue Fantasy sessions, feel free to buy the author a coffee via WeChat Pay ☕:

<details>
  <summary>☕ <b>Click to expand WeChat Pay QR Code</b></summary>
  <br/>
  <div align="center">
    <img src="docs/images/wechat_sponsor.jpg" alt="WeChat Sponsor" width="240" />
    <p><i>Thank you for your support ~</i></p>
  </div>
</details>
