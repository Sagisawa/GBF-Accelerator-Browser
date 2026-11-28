# GBF Accelerator Browser

<p align="center">
  <a href="README.md">简体中文</a> | <b>English</b> | <a href="README.ja.md">日本語</a>
</p>

A clean-room desktop browser shell for **Granblue Fantasy** built with **Electron 45.5.0 (Chromium 156) + Vue 3.5**, tightly integrated with the Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** static asset cache / transparent proxy engine and a non-destructive MV3 host for the unpacked Tarou extension.

[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)

---

## Key Features

- **Instant Integration with the Go Accelerator Engine (`attached` / `spawned`)**
  - Automatically probes for a running standalone `GBF-Accelerator` instance (default control port `:8125`) and attaches to it without disrupting your existing setup; otherwise launches the bundled sidecar with `-nogui -watch-stdin` while keeping `auto_system_proxy`, `auto_start`, and `clean_zombies` strictly disabled.
  - Game sessions (`persist:gbf-game*`) route directly to the local Go data plane with managed upstream proxy synchronization and a bounded real-time SSE telemetry/log stream (`<= 150` lines).
- **Zero Page Intrusion & Security Boundaries**
  - **Clean Main World**: Never injects `<style>` or `<script>` tags, mutates game DOM/styles, or exposes globals into the game page. `gamePreload.ts` runs strictly under `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
  - **Zero Automation / Synthetic Input**: No auto-clicking, rapid-fire macros, or synthetic input events are sent to the game view; all in-game interactions come from real hardware input.
  - **Pinned Local CA & Standard Session**: `certVerifier.ts` verifies leaf certificates solely for GBF / Mobage MITM domains against the local Go CA fetched from `127.0.0.1`; non-MITM hosts and WebSockets (`ws.game.*`) defer to system trust (`-3`). The User-Agent only strips the `Electron/...` suffix while keeping the authentic Chromium version.
- **Host Compositor Viewport Clipping (Windows & macOS Native Support)**
  - Hides the Mobage left bar (`64px`), GBF `#submenu`, and black borders exclusively through host container clipping (`gameClipView` on Windows; `BaseWindow` + transparent-hole `shellView` + universal Objective-C++ `mac_clip.node` AppKit/QuartzCore layer masking on macOS). Keeps game column width invariant to avoid `onresize` full-page reloads and automatically relaxes when large modal overlays or external OAuth pages appear.
  - **macOS Native Helper (`native/mac_clip.mm`)**: Provides hardware layer clipping, hit-test hole passthrough, and `NSTrackingArea` cursor-move forwarding so frameless transparent overlays work smoothly on macOS.
- **Non-Destructive MV3 Tarou Extension Host**
  - Discovers an unpacked Tarou directory (or lets you pick one / set `TAROU_EXTENSION_DIR`) and stages a runtime copy using a Windows directory junction or macOS symlink for `assets/`, leaving your source directory untouched.
  - Connects via an authenticated loopback WebSocket (`127.0.0.1:0` with a 24-byte random token), supporting the embedded right-hand SidePanel, pop-out `WindowPanel`, sound mute toggle, context menu entries, and desktop notification overlays.
- **Desktop Productivity Suite**
  - **Floating Bookmarks**: 15 localized (`zh` / `ja` / `en`) default GBF bookmarks (auto-translated on language switch unless user-customized), hover bar over the game viewport, keyboard bindings, and JSON import/export.
  - **Liquid-Glass Floating Balls**: Draggable quick-navigation shortcuts over the game area with per-ball saved URLs and positioning.
  - **Mouse Gestures**: Right-button drag gesture recognition (with macOS `mousedown` context-menu deferral until button release).
  - **Multi-Account & Companion Window (Dual-Box)**: Isolated per-profile sessions and same-account Companion Windows with smart left/right edge docking.
  - **Boss Key, Zoom & Data Management**: Global hide-and-mute Boss Key (`app.hide()`/`app.show()` for fullscreen on macOS), `50%–200%` zoom, Always-on-Top, full config backup/restore, per-profile session clearing, and factory reset.

---

## Architecture Overview

```mermaid
flowchart LR
    subgraph Shell ["Electron Main Process & Shell"]
        Main["Main Process (EngineManager / WindowManager / TarouHost)"]
        ShellUI["Vue 3 Shell UI (shellPreload)"]
        GameView["Game WebContentsView (gamePreload · sandbox)"]
        Overlays["Transparent Overlays (Bookmarks / Floating Ball / Gestures / Toast)"]
    end

    subgraph Engine ["Go Accelerator Sidecar (GBF-Accelerator)"]
        DataPlane["Data Plane (default :8124 · RAM/Disk Cache + Passthrough)"]
        CtrlPlane["Control Plane (default :8125 · Status / SSE Logs / CA)"]
    end

    GameView -->|"HTTP/HTTPS + Pinned Local CA"| DataPlane
    Main -->|"Lifecycle / Status / Config"| CtrlPlane
    ShellUI <-->|"IPC"| Main
    Main <-->|"127.0.0.1:0 + 24B Token"| Tarou["Unpacked Tarou MV3 Extension"]
```

---

## Downloads & Usage

Download pre-built binaries from [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases):

- **Windows (`x64`)**
  - **Installer (`Setup.exe`)**: Standard NSIS installer supporting user-confirmed in-app updates.
  - **Portable (`.zip`)**: Extract and run; when no `Uninstall*.exe` is present alongside the executable and `<exeDir>\data` is writable, `userData` and session caches are automatically stored in `<exeDir>\data`.
- **macOS (`Universal 2`: Native Apple Silicon `arm64` + Intel `x86_64`)**
  - Available as `.dmg` and `.zip`.
  - **Unsigned Build Notice**: Releases are currently not Apple-notarized. If macOS Gatekeeper blocks the first launch, allow it in **System Settings -> Privacy & Security** or run:
    ```bash
    xattr -cr "/Applications/GBF Accelerator Browser.app"
    ```

> 💡 On first launch, the onboarding wizard guides you through choosing your **default game entry (Web / Steam)**, **cache directory**, **upstream proxy mode**, and **unpacked Tarou extension directory**.

---

## Development & Build

### Prerequisites

- **Node.js** `22+` and **pnpm**
- **macOS**: Xcode Command Line Tools (`clang++` is required to compile `native/mac_clip.mm`)

### Commands

```bash
# 1. Install dependencies
pnpm install --frozen-lockfile

# 2. Sync the Go Accelerator binary into resources/engine/
#    Uses ../go-Accelerator/bin if available, otherwise downloads from Sagisawa/GBF-Accelerator releases
pnpm engine:sync
# Force download from GitHub Release:
pnpm engine:sync:release

# 3. Start in development mode (automatically compiles mac_clip.node on macOS)
pnpm dev

# 4. Typecheck, unit tests, and production build
pnpm typecheck
pnpm test
pnpm build

# 5. Package deliverables
pnpm dist:dir   # Unpacked output directory for quick local verification
pnpm dist:win   # Windows x64 (NSIS + zip)
pnpm dist:mac   # macOS Universal 2 (dmg + zip)
```

> On Apple Silicon Macs, you can run `pnpm exec electron-builder --mac --arm64 --dir` for faster local `.app` packaging during development.

---

## Project Structure

```text
.
├── .github/workflows/   # GitHub Actions CI/CD workflow for Windows & macOS releases
├── build/               # Application icons (icon.ico / icon.icns / icon-mac.png / icon.png)
├── native/              # macOS native compositor clipping & cursor monitor addon (mac_clip.mm)
├── resources/           # Bundled extra resources (engine/ Go binary, native/ .node addon)
├── scripts/             # sync-engine.mjs & build-mac-clip.mjs build helpers
├── src/
│   ├── main/            # Electron main process (engine, session security, viewport, Tarou host, updater)
│   ├── preload/         # Sandboxed single-file preload scripts
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 shell UI & overlay views
│   └── shared/          # Shared types, zh/ja/en i18n dictionaries, bookmarks & gesture logic
└── tests/unit/          # Vitest unit test suite
```

---

## Credits & Disclaimer

- Core acceleration engine: [Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- This project only provides local static asset caching, a clean browser viewport shell, and an extension host compatibility layer. It does not alter game logic or automate gameplay; please evaluate any third-party extension usage at your own discretion.
