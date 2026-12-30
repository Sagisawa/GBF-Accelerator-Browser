# <img src="build/icon.png" alt="GBF Accelerator Browser" width="48" height="48" align="absmiddle" /> GBF Accelerator Browser

<p align="center">
  <a href="README.md">简体中文</a> | <b>English</b> | <a href="README.ja.md">日本語</a>
</p>

A clean-room desktop browser shell for **Granblue Fantasy** built with **Electron 45.8.3 (Chromium 156) + Vue 3.5**, tightly integrated with the Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** local static asset cache / transparent proxy engine and a non-destructive MV3 host for the unpacked Tarou extension (plus opt-in experimental hosts for custom unpacked MV3 extensions and local `.user.js` userscripts, disabled by default).

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.8.3%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#sponsor--support)

Scope boundary: **The `main` branch hosts exclusively the browser shell, Go accelerator integration, MV3 extension host, native viewport clipping, and productivity tools.** It never alters game client logic, injects zero scripts/styles into the game main world by default, and provides zero gameplay automation.

> 📥 **Download Ready-to-Use Releases**: Visit [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases):
> - **Windows (`x64`)**: Available as both **NSIS Installer (`Setup.exe`)** and **Portable (`.zip`)**, bundled with the Go accelerator binary and supporting user-confirmed in-app updates.
> - **macOS (`Universal 2`)**: Available as **`.dmg`** (native support for both Apple Silicon and Intel Macs, with in-app streamed download and SHA-256 verification).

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

The browser enforces **strict physical separation between the host shell (Main / Vue UI) and the game sandbox (`WebContentsView`)**, ensuring acceleration routing, extension bridging, dual-mode tool panels, and overlay widgets execute strictly at the host or separate window layer without mutating the game page by default.

### Core Data Flow Diagram

```mermaid
flowchart TD
    User["Real Hardware Input (Mouse / Keyboard)"]
    Shell["Vue 3.5 Shell UI (shellPreload · sandbox)<br/>Main Window + Detached/Inline Tool Panel"]
    Main["Electron Main Process<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["Game WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    ExtPanel["Tarou / Custom Extension Views<br/>(SidePanel / WindowPanel / Popup)"]
    Overlays["Transparent Overlays & Auxiliary Windows<br/>(Bookmarks / Floating Ball / Gestures / Toast / Notifications / Updater / Diagnostics)"]

    subgraph Bridge ["Authenticated Local Bridge (127.0.0.1:0 · 24B Random Token)"]
        ExtHost["ExtensionRegistry + ExtensionHostBridge<br/>TarouHost · CustomExtensionHost (opt-in) · UserscriptHost (opt-in)"]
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
    ExtHost <-->|"chrome.* API Shims & Host Gate"| ExtPanel
```

<details>
<summary>Click to view ASCII architecture overview (fallback when diagrams are unavailable)</summary>

```text
======================================================================
1. Host Shell & Compositor Layer
   ├─ Windows: BrowserWindow (titleBarStyle: hidden + custom toolbar caption buttons, hidden cleanly in immersive mode)
   │           + parent View (gameClipView) offset clipping
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition; traffic lights hidden in immersive mode)
   │           + transparent-hole shellView + native/mac_clip.mm (CALayer masks & hitTest hole passthrough)
   ├─ Dual-Mode Tool Panel: detached (dockable ToolPanelWindow) / inline (right-hand pane with splitter)
   │                        Shares ToolPanelWorkspace.vue & extensionSidePanelView.ts with zero game-width drift
   └─ Overlays & Aux Windows: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TopToastOverlay
                              ExtensionNotificationOverlay / TabOverflowMenuWindow / UpdateDialog / Diagnostics
======================================================================
2. Game Sandbox Layer (WebContentsView - Zero Intrusion)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: Single-file bundle; NO contextBridge global exposure
   ├─ Startup-only observer for #mobage-game-container & #submenu (immediate disconnect on match/timeout)
   ├─ Never injects <style>/<script> or modifies style/class by default; never calls sendInputEvent on gameView
   └─ Explicitly authorized boundaries:
      • Disable expansion animations (off by default) / GREE SP root scrollbar hide: insertCSS({ cssOrigin: 'user' }) only
      • Click-to-paste Raid IDs (on by default, toggleable): native webContents.paste() only on hardware click in #quest/assist_entry_id
      • Local userscripts (.user.js) & custom unpacked extensions: off by default; require risk acknowledgement & host gating
======================================================================
3. Session & Certificate Verification Layer
   ├─ Partitioned Sessions: persist:gbf-game (and per-profile persist:gbf-game-<id>)
   ├─ Direct Proxy: fixed_servers -> 127.0.0.1:<proxyPort>, bypass: 127.0.0.1;localhost;<local>
   ├─ Local CA Pinning: Cross-checks SHA-256 of :8125/api/cert/status and :8124/ca.crt
   │                    Validates only isGBFMitmDomain hosts; non-MITM & ws.game.* return -3
   ├─ User-Agent: Desktop mode strips only Electron/... while keeping authentic Chromium version;
   │              Opt-in GREE mobile partitions apply standard Android Mobile Chrome UA with real Chromium version
   └─ Auth Compat: Strips USE_CHIPS / ; Partitioned only on https://*.mobage.jp/* (even without Go engine) & disables FedCM
======================================================================
4. Go Sidecar & MV3 Extension Host Layer
   ├─ EngineManager: Shows shell immediately, probes :8125 asynchronously; attaches if running or spawns -nogui -watch-stdin
   │                 Enforces clean_zombies=false, auto_system_proxy=false, auto_start=false
   └─ ExtensionHost: 127.0.0.1:0 + 24B random token; ExtensionRegistry isolates Tarou and custom extensions
                     Calls cleanStagedDirectorySafely() to unlink junctions/symlinks before cleanup; never edits sourceDir
======================================================================
```
</details>

### Security & Non-Intrusion Guarantees

| Boundary | Enforcement Details |
| :--- | :--- |
| **Clean Main World by Default** | No `<style>` or `<script>` injection, no DOM/attribute mutation, and no exposed globals inside the game page by default. Official `/ob/r` heartbeats, `/rest/error/js`, and Datadog RUM pass through untouched. Only the opt-in "Disable expansion animations" switch or an explicit `GREE` mobile SP profile applies pure CSS via Chromium `insertCSS(..., { cssOrigin: 'user' })` (never inserting DOM `<style>` nodes). |
| **Zero Automation & Synthetic Input** | Never calls `sendInputEvent`, CDP `Input.dispatch*`, or `.click()` macros on `gameView`. The built-in click-to-paste Raid ID helper (enabled by default, toggleable in Settings) activates only on real hardware clicks into an empty input on `#quest/assist_entry_id`, validates an 8-character Raid ID in the main process, and executes Chromium's native `webContents.paste()`—never auto-submitting the Join button. |
| **Viewport Width Invariant** | Hiding the Mobage left bar (`64px`), GBF `#submenu`, and black borders relies exclusively on host compositor clipping. Toggling sidebars, switching `detached`/`inline` panel modes, toggling immersive mode, or dragging splitters never changes `gameView` width (`GREE` mobile mode locks width to `320 * webZoomFactor`), preventing GBF `onresize` reloads. |
| **Opt-In Experimental Gating** | Both "Local Userscripts (`.user.js`)" and "Custom Unpacked Extensions" are **off by default** and require explicit risk acknowledgement recorded in main-process config (`riskAcknowledgedAt`, failing closed if absent). Userscripts are restricted to GBF game domains excluding auth/payment origins; custom extensions' `chrome.scripting` calls go through host permission gating (`host_permissions` / `activeTab`) and staged-path traversal checks, while Tarou remains audio-only. |
| **Strict Local CA Pinning** | `ignore-certificate-errors` is never used. Leaf certificates are verified via `X509Certificate` exclusively for GBF / Mobage MITM domains; all other hosts and WebSockets defer to system trust (`-3`), and invalid certs are rejected (`-2`). |
| **Single-File Preload Rule** | All **11** `src/preload/*.ts` entrypoints are validated at build time by `assertSingleFilePreloadsPlugin` to ensure zero shared `chunks/` or relative `require` calls under `sandbox: true`. |
| **Atomic Persistence & Quarantine** | All user JSON configs use `atomicFile.ts` (`writeJsonAtomicSync` / `readJsonFileWithQuarantine`). Corrupt files are quarantined to `.corrupt-<timestamp>` before falling back to defaults; if quarantine fails, writes freeze for the session to avoid overwriting user data. |
| **Anti-Detection Restraint** | Avoids superfluous hooks on `navigator.webdriver`, `plugins`, Canvas/WebGL/Audio fingerprints, TLS ordering, or artificial delays—keeping native Chromium as clean as possible. |

---

## Core Feature Matrix

### ⚡ Dual-Mode Go Engine Integration & Proxy Sync
- **Seamless Attach, Fast First Paint & Sidecar Spawn**: Renders the shell immediately while probing the engine and pre-warming CA verification asynchronously. Attaches cleanly to an existing standalone `GBF-Accelerator` (`:8125`) without killing it on exit, or spawns the bundled sidecar (`-nogui -watch-stdin`) and releases file locks cleanly before quitting or updating.
- **System Proxy Sync & Local Proxy Benchmarking**: `ManagedProxyManager` resolves system proxy rules (filtering self-loop ports) and keeps the Go sidecar's upstream proxy synchronized. Built-in local proxy candidate cards provide one-click switching and parallel 3-sample latency comparison (distinguishing initial vs. reused connection latency and highlighting the fastest candidate).
- **Live Telemetry & Cache Management**: Real-time RAM/disk hit ratios, API P50 latency, connection reuse rate, and bounded SSE logs (pushed only to visible active panels, `<= 150` entries); one-click ACGPower cache discovery (with path normalization and localized permission checks), macOS cache migration, RAM clear, progress-tracked cache health repair, and old-version slimming.

### 🧩 Non-Destructive MV3 Extension Host, Custom Extensions & Userscripts
- **Tarou MV3 Extension Host**: Discovers or accepts an unpacked `Chrome-Extension-Tarou` directory (or `TAROU_EXTENSION_DIR`), validates `manifest_version: 3` + `background.js`, stages an isolated copy linking `assets/` via Windows junction / macOS symlink (falling back to copy if symlinks fail), and unlinks safely via `cleanStagedDirectorySafely()` without touching source files. Supports embedded SidePanel, standalone dockable `WindowPanel`, opt-in toolbar shortcut, independent sound mute, desktop notification overlays (`ExtensionNotificationOverlay`), and opening GBF links from Tarou in a companion window.
- **Experimental Custom Unpacked Extensions (Off by Default)**: Built on the decoupled `ExtensionRegistry` and `ExtensionHostBridge` to stage and load unpacked MV3 extensions per profile in read-only isolation. Supports `chrome.sidePanel`, `chrome.windows`, `chrome.tabs`, `chrome.contextMenus`, `chrome.webNavigation`, `chrome.offscreen`, `chrome.runtime.onInstalled`, content-sized action popups, toolbar icon menu previews, and host-gated `chrome.scripting` (`executeScript` / `insertCSS` / `removeCSS` / validated dynamic content scripts).
- **Experimental Local Userscripts (`.user.js`, Off by Default)**: Dynamically packages user-selected local `.user.js` files or user-confirmed HTTPS script URLs into read-only MV3 extensions (no bundled third-party scripts; optional community example quick-fill only), scoped to GBF game origins and excluding auth/payment pages. Supports cached `@require`, `GM_registerMenuCommand` (surfaced in the toolbar menu), `GM_addElement`, `FormData` uploads, an opt-in game-origin clipboard permission toggle (off by default), and a quick-toggle toolbar menu.

### 🖥️ Windows & macOS Native Compositing, Dual-Mode Panel & Multi-Account
- **Dual-Mode Tool Panel (`detached` / `inline`)**: Ships with a freely movable, edge-dockable standalone `ToolPanelWindow` by default, with a one-click setting to switch back to an inline right-hand pane with a drag splitter—both sharing `ToolPanelWorkspace` with zero `gameView` width drift.
- **Immersive Mode & Visual Themes**: Toggle and persist immersive mode via `Cmd/Ctrl+Shift+F` with top-edge hover toolbar reveal; Windows uses custom toolbar caption buttons instead of `titleBarOverlay` so immersive mode never overlaps the game's top-right Menu button, while macOS hides traffic lights automatically. Features radial light/dark theme transitions and synchronized nightcap app/Dock/taskbar icons.
- **Web / Steam / GREE Entries & Multi-Account Isolation**: Choose **Web (Mobage/DMM)**, **Steam**, or **GREE Mobile SP** globally or per account (`GREE` runs in an isolated partition with a mobile UA and locked `320px` SP viewport). Supports isolated `persist:gbf-game-*` sessions, **Profile Hibernation** (releasing windows/views while preserving login state), and **Same-Account Companion Windows** with smart edge docking and native theme sync.
- **Native macOS Engineering**: `BaseWindow` + transparent-hole `shellView` + universal Objective-C++ `native/mac_clip.mm` (`arm64` + `x86_64`) for `CALayer` clipping and `hitTest` passthrough; `NSTrackingArea` overlay mouse forwarding; trilingual native menus; `Option` Boss Key; trackpad overscroll navigation guard; and optional background throttling prevention (App Nap mitigation).

### 🔖 Desktop Productivity Suite, Downloads & Diagnostics
- **Floating Bookmarks (`BookmarkOverlay`)**: 15 localized (`zh` / `ja` / `en`) default GBF bookmarks (auto-translating untouched presets on language switch), top-edge hover bar, viewport scaling & custom tag size slider, keyboard + mouse side-button shortcuts, default reload on same-page re-click, keep-visible-when-unfocused option, and JSON import/export.
- **Liquid-Glass Floating Balls (`FloatingBallOverlay`)**: Multiple draggable transparent shortcuts inside the game viewport (click to open saved URL, long-press `0.55s` to save current page, global reload-on-same-URL toggle, custom tint and opacity).
- **Built-In Click-to-Paste Raid IDs (On by Default, Toggleable)**: Clicking an empty text input on `#quest/assist_entry_id` validates a single 8-character Raid ID in the clipboard and pastes it via Chromium's native `webContents.paste()`, with zero DOM edits and zero auto-submit.
- **Mouse Gestures (`GestureOverlay`)**: Right-button drag gesture recognition for custom actions/URLs, with macOS `deferContextMenuIfTracking` preventing right-click menu conflicts.
- **Downloads Pill, Shortcuts & Data Management**: Session download progress pill in both the top toolbar and detached tool panel (collapsing cleanly into the More menu on narrow windows and syncing OS taskbar progress); configurable startup page (Top / My Page / custom GBF URL); built-in Windows `F5` game reload; opt-in "Keep running in background"; Boss Key hide & mute; `50%–200%` zoom; Always-on-Top; and full atomic config backup/restore.
- **Opt-In Diagnostics Window (Debug Mode)**: Disabled by default; when enabled, captures redacted startup timings, session/engine events, and per-process CPU, memory, and idle wakeup stats, with one-click JSON export for troubleshooting.

### 🔄 Restrained Cross-Platform In-App Updates & Portable Storage
- **User-Confirmed Updates Across All Targets**: `autoDownload` and `autoInstallOnAppQuit` are strictly disabled. A dedicated light/dark Vue update dialog (supporting "Update now", "Not now", "Skip this version", and collapsible direct links) guides updates:
  - **Windows NSIS Installer**: Downloads in-app and releases Go sidecar file locks cleanly before launching the installer.
  - **Windows Portable (`.zip`)**: Streams download in-app with SHA-256 verification and runs a detached PowerShell swapper script that updates binaries in place while preserving `<exeDir>\data`.
  - **macOS (`.dmg`)**: Streams download in-app with SHA-256 verification and opens the `.dmg` so you can drag the app into **Applications**.
- **Windows Portable Isolation**: In packaged Windows builds without `Uninstall*.exe` and with a writable `<exeDir>\data` folder, `userData` and `sessionData` automatically redirect to `<exeDir>\data`; NSIS installs, dev builds, and macOS keep standard OS paths.

---

## Quick Start

### Option 1: Pre-Built Releases (Recommended)

#### Windows (`x64`)
1. Download from [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases):
   - **Installer**: `GBF-Accelerator-Browser-Setup-<version>.exe` (supports user-confirmed in-app updates).
   - **Portable**: `GBF-Accelerator-Browser-<version>-win.zip` (extract and run; settings and caches are stored in `<exeDir>\data`, with in-app verified self-updates that preserve `data/`).
2. On first launch, follow the onboarding wizard to confirm your **game entry**, **cache folder**, **upstream proxy (with local proxy discovery)**, and **unpacked Tarou folder**.

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. Download `GBF-Accelerator-Browser-<version>-universal.dmg` from [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases).
2. Drag `GBF Accelerator Browser.app` into **Applications**.
3. **Unsigned Build Notice**: Releases are not Apple-notarized. If Gatekeeper blocks first launch, allow it in **System Settings -> Privacy & Security** or run:
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### Option 2: Run & Build from Source

#### Prerequisites
- **Node.js** `22+` and **pnpm** `10+`
- **macOS**: Xcode Command Line Tools (`clang++` to compile `native/mac_clip.mm`)

#### Clone, Sync Engine & Launch
```bash
# 1. Clone and install dependencies
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. Sync the Go Accelerator binary into resources/engine/
#    Checks ../go-Accelerator/bin first, otherwise resolves via engine-ref.txt / GitHub Releases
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
- Click **Auto Detect** or **Select Folder** during onboarding or in the **Accelerator** tab and point it to your existing cache root (e.g. `D:\acgpower\cache\gbf\https`, Windows `Program Files` ACGPower paths, or `~/Library/Application Support/ACGPower/cache/gbf`). Path normalization and write-permission checks run automatically. If a standalone Go instance is already attached, the browser inherits its active cache directory.

### Q4: Where are user data and settings stored on Windows Installer vs Portable `.zip`?
- **NSIS Installer** (when `Uninstall*.exe` exists alongside the executable): `%APPDATA%\gbf-accelerator-browser`.
- **Portable `.zip`** (packaged Windows build without `Uninstall*.exe` and writable `<exeDir>\data`): `<exeDir>\data`.
- **Migration**: Use **Settings -> Data Management** to export or import a complete configuration bundle (bookmarks, floating balls, gestures, profiles, layout, and app settings).

### Q5: Do Windows Portable and macOS support in-app updates?
- **Yes—both support user-confirmed in-app streamed downloads with SHA-256 verification**:
  - **Windows Portable**: After verification, a detached PowerShell swapper updates the application binaries in place while keeping `<exeDir>\data` intact.
  - **macOS**: Because unsigned open-source builds cannot use Squirrel.Mac silent in-place replacement, the app downloads and verifies the `.dmg` in-app and opens it for drag-and-drop replacement in **Applications** (direct GitHub Release links are also available in the dialog).

### Q6: How do I switch between Web (Mobage/DMM), Steam, and GREE Mobile entries, or fix login issues?
- Switch globally under **Settings**, or override the entry per account in the **Accounts** tab (`GREE` runs in an isolated mobile partition with a mobile UA and `320px` SP viewport, leaving other accounts untouched).
- The session layer automatically strips `USE_CHIPS` and `; Partitioned` on `https://*.mobage.jp/*` responses (even without the Go engine running) and disables FedCM for smooth OAuth handoffs. If stale cookies persist, clear that profile's session in **Accounts** and sign in again. Developers can refer to [docs/login-regression.md](docs/login-regression.md).

### Q7: Right-click gestures or transparent overlays behave unexpectedly on macOS?
- `GestureManager` defers `context-menu` events on `mousedown` until button release (`deferContextMenuIfTracking`), and `native/mac_clip.mm` forwards cursor tracking via `NSTrackingArea` so focusless overlays regain click-through cleanly on mouse leave.

### Q8: Do experimental toggles (Disable animations, Local Userscripts, Custom Extensions) or Raid ID click-to-paste violate zero-intrusion?
- **Disable expansion animations** (off by default): Applies pure CSS via Chromium `webContents.insertCSS(..., { cssOrigin: 'user' })` only when explicitly enabled; never inserts `<style>` nodes or JavaScript.
- **Local Userscripts (`.user.js`) & Custom Unpacked Extensions** (both off by default): Require explicit risk confirmation before activation, mount read-only MV3 extensions per profile under host scope/permission gating, never modify `gamePreload.ts`, and unload immediately when turned off.
- **Click-to-paste Raid IDs** (on by default, toggleable): Triggers only on a hardware click into an empty input on `#quest/assist_entry_id`, validates an 8-char Raid ID, and uses Chromium's native `webContents.paste()`—zero DOM edits, zero synthetic input, and never clicks Join.

### Q9: The extension mounts, but drop tracking / result notifications do nothing?
- **Cause**: Those features rely on `chrome.webRequest` (network request monitoring). Electron does not provide that API, so the extension loads without an error and only the dependent feature fails silently at runtime.
- **Detect**: If "Some features will not work" appears in Tarou → Directory or in the custom extension list, the mounted build depends on an API this host does not provide.
- **Fix**: Update to a build that no longer relies on it (Tarou needs 4.0.x; 3.x drives drop tracking and result notifications entirely through `chrome.webRequest`). The check only looks at declared manifest permissions, so it applies to any extension, not just Tarou.

### Q10: Signing in to Mobage with Google shows "This browser or app may not be secure" or prompts for a security key?
- **Cause**: Google restricts OAuth sign-ins inside embedded Electron browsers and has WebAuthn (passkey / security key) compatibility issues on Windows, which may trigger a Windows Security key prompt on the email screen or block sign-in outright.
- **Fix**: Set an email address and standalone Mobage password for your Mobage account (this does not change your Google password):
  1. Sign in to Mobage with Google using your system Chrome (press `F12` and toggle mobile device emulation if the page renders abnormally) or a mobile browser, then open `https://connect.mobage.jp/account_setting`.
  2. Link an email address and set a standalone Mobage password (if an email is already linked, simply set or reset the password).
  3. Return to this browser and sign in to Mobage with that email and password instead.

---

## Development, Testing & Verification Boundaries

### Build & Packaging Commands

**Windows PowerShell 5.1**:
```powershell
pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# When touching persistence code, also verify the >= 70% coverage floor
pnpm test:coverage

pnpm dist:dir
pnpm dist:win
```

**macOS**:
```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build

# Universal 2 (.dmg)
pnpm dist:mac

# Fast local Apple Silicon build
pnpm exec electron-builder --mac --arm64 --dir
```

### Automated Test Matrix

The repository includes a **comprehensive Vitest test suite (covering `src/shared`, `src/main`, and Vue renderer components & stores)**, ESLint + strict `tsc`/`vue-tsc` checks, a `70%` coverage floor, a build-time single-file preload guard, and a headless Electron E2E smoke suite (including native addon ABI checks):

| Area | Coverage | Status |
| :--- | :--- | :---: |
| Static Checks (`pnpm lint` & `pnpm typecheck`) | ESLint + main/preload (`tsconfig.node.json`) + Vue renderer (`tsconfig.web.json`) | **PASS** |
| Session, Certs & Auth Security | Local CA pinning (`certPinning`), Mobage CHIPS sanitization & baselines (`gameSession*`), GREE auth readiness, IPC auth (`ipcAuth`), sandboxed `gamePreload` | **PASS** |
| Viewport, Compositing & Multi-Window | Clipping bounds & width invariant (`gameViewport`), dual-mode tool panel & layout (`windowManagerLayout` / `toolPanelWindow`), companion entry switching, edge docking, `mac_clip`, mobile scrollbar CSS | **PASS** |
| Go Engine, Cache & Proxy Sync | `attached`/`spawned` lifecycle (`engineManager`), ACGPower cache discovery & validation (`cacheDiscovery`), system proxy & loop filtering (`managedProxyManager`), bounded SSE logs | **PASS** |
| MV3 Extensions & Userscripts | `ExtensionRegistry` / `ExtensionHostBridge` decoupling, Tarou host, custom unpacked extension host & gated `chrome.scripting`, local userscript host (`userscriptHost`) | **PASS** |
| Productivity, Downloads & Theming | Bookmarks, floating balls, mouse gestures, transparent overlays, top toast, Raid ID click-to-paste, download manager, nightcap icons & theme transitions | **PASS** |
| Updater, Atomic Storage & Diagnostics | NSIS / Windows portable / macOS updaters (`updaterManager` / `portableUpdater`), portable routing, atomic writes & corruption quarantine (`atomicFile` / `storageQuarantine`), backup/restore, diagnostics | **PASS** |
| Renderer Components & Store (`tests/unit/renderer/`) | Covers `TopToolbar`, `TopAddressBar`, `TopBookmarkBar`, `CompanionTitlebarApp`, `ToolPanelWorkspace`, `AppInlinePanel`, `BookmarksTab`, `AccountsTab`, `AcceleratorTab`, `ProxyStrategyCard`, `EngineLogsCard`, `UserscriptsCard`, `CustomExtensionsCard`, `ExtensionNotificationsCard`, `UpdateCard`, `WindowBehaviorCard`, `SettingsCenterTab`, `OnboardingOverlay`, `TarouHostPanel`, `shellStore`, `engineActions`, etc. | **PASS** |
| Sandboxed Preload Guard | `electron.vite.config.mts` enforces all **11** `out/preload/*.js` bundles have zero shared `chunks/` | **PASS** |
| Headless Electron E2E Smoke (`pnpm test:e2e`) | Real Chromium viewport clipping & `resizeCount === 0`, narrow toolbar non-overlap, shared overlay probe, custom extension fail-closed gate, and native `.node` addon ABI smoke | **PASS** |

### Verification Boundaries

- **Automated Verified**:
  - CI and release workflows run `pnpm lint`, `pnpm typecheck`, `pnpm test:coverage` (`>= 70%` floor), `pnpm build`, verification of all 11 standalone preload bundles in `out/preload/`, and `pnpm test:e2e`.
- **Environment-Dependent / Manual**:
  - **Real Login Regression**: Unit tests cannot cover live Chromium + Mobage/GREE authentication flows; follow [docs/login-regression.md](docs/login-regression.md) after Electron upgrades or auth/cookie/proxy/GREE changes.
  - **Unsigned macOS `.dmg`**: First-launch behavior depends on local macOS Gatekeeper settings (`xattr -cr` or System Settings approval).

---

## Repository Structure

```text
.
├── .github/workflows/       # Dual-platform Windows & macOS CI and release workflows
├── build/                   # Application icons (icon.ico / icon.icns / icon-mac*.png / icon.png)
├── docs/
│   ├── images/              # Trilingual UI screenshots & sponsor QR image
│   └── login-regression.md  # Manual Mobage / GREE login regression checklist
├── engine-ref.txt           # Pinned upstream Go accelerator reference
├── native/                  # Native platform addons (macOS mac_clip.mm clipping/dock/gestures & Windows win_snap.cc snap/drag)
├── resources/               # Bundled extra resources (engine/ Go sidecar, native/ .node addon, light/dark icons)
├── scripts/                 # sync-engine, build-mac-clip/win-snap, e2e-smoke, perf-baseline & e2e-soak helpers
├── src/
│   ├── main/                # Electron main process (engine, CA pinning, viewport, entries, MV3/userscript hosts, dock, updater, diagnostics, atomic storage)
│   ├── preload/             # 11 sandboxed single-file preload scripts (build-verified zero chunks/)
│   ├── renderer/            # Vue 3.5 + Pinia + Tailwind CSS 4 shell UI, dual-mode tool panel & overlays
│   └── shared/              # Shared types, platform detection, zh/ja/en i18n, bookmarks, gestures, extensions & backup schemas
└── tests/unit/              # Vitest unit test suite (main, shared, and renderer/ component & store suites)
```

---

## Credits & Disclaimer

- Core acceleration engine: [Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- Bundled Windows CJK font: Huawei [HarmonyOS Sans](https://developer.huawei.com/consumer/cn/design/resource/) (free for commercial use); Latin & monospace fonts: Inter, JetBrains Mono
- This software provides only local static asset caching, a clean browser viewport container, and a non-destructive extension host compatibility layer. It does not modify game data, scripts, or memory, nor does it automate gameplay. Please comply with the Cygames End User License Agreement and use third-party extensions, userscripts, and auxiliary tools at your own discretion.

---

## License

- Effective from this license update onward (including subsequent releases), **GBF Accelerator Browser** is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**; see [LICENSE](LICENSE) for full terms. Previously released versions up to `v1.5.0` remain available under the `MIT` License, and bundled third-party font notices remain governed by [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).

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
