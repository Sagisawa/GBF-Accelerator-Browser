# <img src="build/icon.png" alt="GBF Accelerator Browser" width="48" height="48" align="absmiddle" /> GBF Accelerator Browser

<p align="center">
  <b>简体中文</b> | <a href="README.en.md">English</a> | <a href="README.ja.md">日本語</a>
</p>

基于 **Electron 45.5.0（Chromium 156）+ Vue 3.5** 构建的《碧蓝幻想（Granblue Fantasy）》专用桌面浏览器壳，直连 Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** 本地静态资源缓存与透明代理引擎，并以非破坏性 MV3 宿主原生挂载解包版 Tarou 扩展。

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#赞助与支持)

定位边界：**`main` 分支仅承载“浏览器壳 + Go 加速集成 + Tarou MV3 宿主 + 原生视图裁切与辅助工具”**，不修改游戏客户端逻辑，不注入主世界脚本/样式，也不提供任何自动化操作功能。

> 📥 **下载开箱即用版**：前往 [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 获取预构建包：
> - **Windows (`x64`)**：提供 **NSIS 安装包（`Setup.exe`）** 与 **便携版（`.zip`）**，均内置 Go 加速核心二进制。
> - **macOS (`Universal 2`)**：提供 **`.dmg`**（原生双兼容 Apple Silicon M 系列与 Intel Mac）。

---

## 界面预览

| 纯净游戏视图模式 | 同账号伴随窗双开与停靠 |
| :---: | :---: |
| <img src="docs/images/shared/gameplay.png" alt="纯净游戏视图模式" height="520" /> | <img src="docs/images/shared/companion.png" alt="同账号伴随窗双开与停靠" height="520" /> |

| 首次启动引导 | 内置 Go 加速引擎与遥测 |
| :---: | :---: |
| ![首次启动引导](docs/images/zh/onboarding.png) | ![内置 Go 加速引擎与遥测](docs/images/zh/accelerator.png) |

| 悬浮书签与快捷键 | 液态玻璃悬浮球 |
| :---: | :---: |
| ![悬浮书签与快捷键](docs/images/zh/bookmarks.png) | ![液态玻璃悬浮球](docs/images/zh/floating_ball.png) |

| 右键鼠标手势 | 多账号 Profile 隔离管理 |
| :---: | :---: |
| ![右键鼠标手势](docs/images/zh/gestures.png) | ![多账号 Profile 隔离管理](docs/images/zh/accounts.png) |

| 设置中心（浅色模式） | 设置中心（深色模式） |
| :---: | :---: |
| ![设置中心浅色模式](docs/images/zh/settings.png) | ![设置中心深色模式](docs/images/shared/dark_mode.png) |

---

## 架构设计与安全边界

本项目采用**宿主外壳（Main / Vue Shell）与游戏沙箱（`WebContentsView`）严格物理隔离**的多进程架构，使加速代理、扩展桥接与辅助浮窗全部运转在宿主或独立窗口层，做到对游戏主世界零篡改。

### 核心数据流向图

```mermaid
flowchart TD
    User["用户真实硬件输入 (鼠标 / 键盘)"]
    Shell["Vue 3.5 外壳 UI (shellPreload · sandbox)"]
    Main["Electron 主进程<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["游戏 WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    TarouPanel["Tarou SidePanel / WindowPanel<br/>(独立扩展视图)"]
    Overlays["透明穿透浮窗群<br/>(书签 / 悬浮球 / 手势 / 通知)"]

    subgraph Bridge ["本地鉴权桥接 (127.0.0.1:0 · 24B 随机 Token)"]
        ExtHost["TarouExtensionHost + ExtensionHostBridge<br/>(Junction / Symlink 只读挂载 assets/)"]
    end

    subgraph GoSidecar ["Go 加速侧车 (GBF-Accelerator)"]
        DataPlane["数据平面 (默认 :8124)<br/>RAM SLRU + SSD 缓存 + HTTP/2 多路复用 + 透明转发"]
        CtrlPlane["控制平面 (默认 :8125)<br/>REST API / SSE 实时日志流 / /api/cert/status"]
    end

    User -->|"直接硬件交互"| GameView
    Shell <-->|"IPC (严禁触碰游戏 DOM)"| Main
    Main -->|"只读 CDP 1.3 Network.enable (带缓冲上限)"| GameView
    Main <-->|"同步边界 / 鼠标穿透"| Overlays
    GameView -->|"HTTP/HTTPS + 本地 CA 钉扎 (MITM 域名)<br/>ws.game.* 走系统信任链 (-3)"| DataPlane
    Main -->|"attached 复用 / spawned (-nogui -watch-stdin)"| CtrlPlane
    Main <-->|"Authenticated WS"| ExtHost
    ExtHost <-->|"chrome.* API 兼容垫片"| TarouPanel
```

<details>
<summary>点击查看 ASCII 字符全景图（无图形渲染时备用）</summary>

```text
======================================================================
1. 宿主外壳与视图合成层 (Host Shell & Compositor)
   ├─ Windows: BrowserWindow (titleBarOverlay) + 父容器 View (gameClipView) 偏移裁切
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition) + 透明挖洞 shellView
   │           + native/mac_clip.mm (AppKit/QuartzCore 图层遮罩 & hitTest 穿透)
   └─ 透明浮窗: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TarouNotificationOverlay
                (独立无焦点透明 BrowserWindow，Windows forward: true / macOS NSTrackingArea 转发)
======================================================================
2. 游戏沙箱层 (Game WebContentsView - 零侵入红线)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: 单文件无 chunk 打包；严禁 contextBridge 暴露全局对象
   ├─ 仅启动期观察 #mobage-game-container 与 #submenu（命中或超时立即 disconnect，稳态无 subtree）
   ├─ 严禁注入 <style>/<script> 或修改元素 style/class；严禁对 gameView 发送 sendInputEvent
   └─ 仅在用户主动开启实验开关时，通过 insertCSS({ cssOrigin: 'user' }) 注入纯 CSS 过渡缩时规则
======================================================================
3. 会话与证书安全层 (GameSessionController & certVerifier)
   ├─ 独立 Partition: persist:gbf-game（及多账号 persist:gbf-game-<id>）
   ├─ 代理直连: fixed_servers -> 127.0.0.1:<proxyPort>，bypass: 127.0.0.1;localhost;<local>
   ├─ CA 钉扎: 启动时核对 :8125/api/cert/status 与 :8124/ca.crt 的 SHA-256 指纹
   │           仅对 isGBFMitmDomain 校验本地 CA（非 MITM 与 ws.game.* 返回 -3 交还系统链）
   ├─ UA 规范: 仅剥离 Electron/... 后缀并保留真实 Chromium 主次版本，不做跨代伪造或指纹 Hook
   └─ Mobage 兼容: 仅对 https://*.mobage.jp/* 剥离 USE_CHIPS / ; Partitioned
======================================================================
4. Go 引擎与 Tarou MV3 宿主层
   ├─ EngineManager: 优先 attached 复用 :8125；否则 spawn 内置侧车 (-nogui -watch-stdin)
   │                 强制 clean_zombies=false, auto_system_proxy=false, auto_start=false
   └─ TarouHost: 127.0.0.1:0 + 24B 随机 Token 鉴权；暂存目录通过 junction/symlink 挂载 assets/
                 清理前先调用 cleanStagedDirectorySafely() 解绑，绝不触碰用户源目录
======================================================================
```
</details>

### 关键安全与零侵入约束

| 维度 | 实现边界 |
| :--- | :--- |
| **主世界零篡改** | 游戏页默认无任何 `<style>` / `<script>` 注入、无全局属性挂载；`/ob/r` 心跳、`/rest/error/js` 与 Datadog RUM 100% 透传。仅当用户主动开启设置中实验项「关闭展开动画」时，才通过 Chromium `insertCSS(..., { cssOrigin: 'user' })` 施加纯 CSS 规则。 |
| **零自动化与合成输入** | 绝不对 `gameView` 调用 `sendInputEvent`、CDP `Input.dispatch*` 或脚本 `.click()`，所有游戏交互均来自用户真实物理硬件输入。 |
| **视图宽度不变量** | 隐藏 Mobage 左栏（`64px`）、GBF `#submenu` 与两侧黑边完全依靠宿主合成器裁切；`gameView.width` 仅随窗口主内容宽变化，侧栏折叠或拖拽分割线时不改写游戏视口宽度，避免触发 GBF `onresize` 整页重载。 |
| **本地 CA 钉扎** | 禁止使用 `ignore-certificate-errors`。仅针对 GBF / Mobage 加速域名校验经 `X509Certificate` 签名链验证的本地 Go CA，其余域名与 WebSocket 交还系统证书信任链（`-3`），异常一律拒绝（`-2`）。 |
| **Preload 单文件沙箱** | 所有 `src/preload/*.ts` 禁止产生跨入口共享 `chunks/`，满足 Electron `sandbox: true` 对同步 `require` 的约束。 |
| **反检测克制原则** | 不做多余的 `navigator.webdriver`、`plugins`、Canvas/WebGL/Audio 指纹 Hook，也不篡改浏览器 TLS 或 Header 顺序，保持原生 Chromium 最干净的会话特征。 |

---

## 核心功能矩阵

### ⚡ Go 加速引擎双模式集成与代理协同
- **无感附着与自启动**：若本机已运行独立版 `GBF-Accelerator`（`:8125`），自动以 `attached` 模式复用并在浏览器退出时保留该独立实例不被误杀；否则以 `spawned` 模式拉起内置侧车，使用 `-watch-stdin` 绑定父子生命周期，并在退出或更新安装前协调释放进程锁。
- **系统上游代理联动（`ManagedProxyManager`）**：自动解析系统代理（过滤自身回环端口避免死循环），并与 Go 侧车上游代理配置实时同步。
- **实时遥测与缓存管理**：内置控制面板实时展示 RAM / 磁盘命中率、API P50 耗时、连接复用率与有界 SSE 日志流（`<= 150` 条），支持就地探测 ACGPower 历史缓存、内存清理、缓存体检修复与旧版缓存瘦身。

### 🧩 非破坏性 Tarou MV3 扩展宿主
- **源目录零污染**：自动扫描本地 `Chrome-Extension-Tarou`（或用户手动选择 / 通过 `TAROU_EXTENSION_DIR` 指定），校验 `manifest_version: 3` 与 `background.js` 后生成隔离暂存目录，通过 Windows Junction 或 macOS Symlink 挂载 `assets/`；清理时调用 `cleanStagedDirectorySafely()` 先解绑符号链接，绝不删改源目录文件。
- **完整 MV3 API 垫片与鉴权桥接**：通过绑定 `127.0.0.1:0` 且强制校验 24 字节随机 Token 的 WebSocket 桥接 `chrome.sidePanel`、`chrome.windows`、`chrome.tabs`、`chrome.contextMenus`、`chrome.scripting`（脚本/样式注入与动态内容脚本注册均经宿主权限门禁）、`chrome.webNavigation`、`chrome.offscreen`、`chrome.runtime.onInstalled` 等 Electron 原生缺失的生命周期事件，以及只读 `chrome.debugger`（仅开启有内存上限的 `Network.enable`: `16MB/4MB/64KB`）。
- **多形态扩展视图**：支持右侧边栏内嵌面板（延迟挂载避免与独立窗冲突）、独立可停靠战斗窗（`WindowPanel`）、Tarou 专属提示音独立静音控制，以及右下角桌面通知浮窗（`TarouNotificationOverlay`）。

### 🖥️ Windows & macOS 原生窗口合成与多开
- **macOS 原生深度适配**：
  - **合成器硬件裁切（`native/mac_clip.mm`）**：针对 macOS 上 Electron `View` 不裁切超宽子视图的问题，使用 `BaseWindow` + 透明挖洞 `shellView` + 通用二进制原生插件 `mac_clip.node`（`arm64` + `x86_64`）对 `WebContentsViewCocoa` 施加 `CALayer` 遮罩与 `hitTest` 挖洞穿透。
  - **无焦点透明浮窗鼠标转发**：通过 AppKit `NSTrackingArea (NSTrackingActiveAlways)` 与本地事件监听，精准恢复 macOS 下无焦点浮窗的 `hover` / `mouseLeave` 穿透切换。
  - **三语原生菜单与交互习惯**：提供 `zh` / `ja` / `en` 原生应用菜单（`Cmd+C/V/X/A/Z/Q/W` 等快捷键）、红绿灯标题栏自动避让（全屏自动收起留白）、Squircle 圆角 Dock 图标，以及 `Option` 老板键修饰符适配。
- **多账号隔离与同账号伴随窗（双开）**：
  - 支持创建多个独立账号 Profile（各自独立的 `persist:gbf-game-*` Cookie 与缓存分区），并可为每个账号单独指定入口（网页端 / Steam 端）及独立窗口/切换打开。
  - **同账号伴随窗（Companion Window）**：一键打开共享同一登录态的双开窗口，支持自由移动或左/右智能边缘吸附停靠（`WindowDockManager`）。

### 🔖 桌面效率辅助工具
- **悬浮书签（`BookmarkOverlay`）**：内置 15 个中/日/英三语默认书签（切换语言时自动更新未自定义的预设，保留用户改名书签），支持游戏区域顶部悬停唤出、键盘快捷键（游戏输入框聚焦时自动避让）、自定义排序与 JSON 导入导出。
- **液态玻璃悬浮球（`FloatingBallOverlay`）**：支持在游戏窗口内添加多个可拖放透明悬浮球，短按跳转已存网页、长按 0.55 秒保存当前网址，并支持多色调与透明度调节。
- **鼠标手势（`GestureOverlay`）**：右键拖拽识别方向手势（支持自定义动作与跳转网址）；macOS 下采用 `deferContextMenuIfTracking` 在右键松开后再决定弹出右键菜单还是执行手势。
- **老板键、缩放与数据管理**：全局快捷键一键隐藏所有窗口并静音（macOS 全屏态自动调用 `app.hide()`/`app.show()`）、`50%–200%` 画面缩放、置顶、整套浏览器配置导入/导出、按账号清理缓存与一键恢复出厂设置。

### 🔄 克制的更新与数据目录分流
- **用户完全主导更新**：严格关闭 `autoDownload` 与 `autoInstallOnAppQuit`，发现新版本时仅通过标题栏徽标、设置页与原生对话框通知（支持“立即更新”“暂不更新”“跳过此版本”）；`quitAndInstall` 前自动释放 Go 侧车文件锁。
- **Windows 便携分流**：仅在 Windows 打包态、同级目录无 `Uninstall*.exe` 且 `<exeDir>\data` 可写时，自动将 `userData` 与 `sessionData` 重定向至 `<exeDir>\data`；安装版、开发态及 macOS 均保持系统默认目录。

---

## 快速上手

### 方式一：下载预构建包（推荐）

#### Windows (`x64`)
1. 前往 [Releases 页面](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 下载：
   - **安装版**：`GBF Accelerator Browser Setup x.y.z.exe`（支持应用内确认自动更新）。
   - **便携版**：`GBF Accelerator Browser-x.y.z-win.zip`（解压后即可直接运行，配置与缓存自动保存在同目录 `data/` 文件夹）。
2. 双击启动后，按首次引导确认：**默认游戏入口**、**静态缓存目录**、**上游代理模式**与 **Tarou 扩展解包目录**。

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. 前往 [Releases 页面](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 下载 `.dmg`。
2. 打开 `.dmg`，将 `GBF Accelerator Browser.app` 拖入「应用程序」目录。
3. **未公证提示**：由于未配置付费 Apple Developer 公证证书，首次打开若被 Gatekeeper 拦截，请在「系统设置 -> 隐私与安全性」点击“仍要打开”，或在终端执行：
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### 方式二：从源码运行与构建

#### 环境要求
- **Node.js** `22+` 与 **pnpm**
- **macOS 额外要求**：Xcode Command Line Tools（提供 `clang++` 以自动编译 `native/mac_clip.mm`）

#### 拉取、同步引擎与启动
```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. 同步 Go 加速引擎二进制到 resources/engine/
#    优先查找本地同级 ../go-Accelerator/bin；未找到时自动从 Sagisawa/GBF-Accelerator Release 拉取
pnpm engine:sync
# 若需强制从 GitHub Release 拉取：
pnpm engine:sync:release

# 3. 启动开发模式（macOS 会自动增量编译 resources/native/mac_clip.node）
pnpm dev
```

#### 常用环境变量
- `GBF_ACCELERATOR_BIN`：显式指定本地 `GBF_Accelerator`（或 `Chrome`）可执行文件路径。
- `TAROU_EXTENSION_DIR`：显式指定解包版 Tarou 扩展目录路径。
- `GBF_UPDATE_FEED_URL`：仅用于本地模拟升级测试的静态更新源地址。

---

## 常见问题排查 (Practical FAQ)

### Q1: 无法加载 Tarou 扩展，或者直接选择 `.zip` / `.crx` 提示失败？
- **原因**：MV3 扩展宿主需要读取 `manifest.json`（要求 `manifest_version: 3`）和 `background.js` 等解包源文件，无法直接挂载压缩包。
- **解决**：请先将 Tarou 扩展解压为普通文件夹（确保根目录下直接包含 `manifest.json` 和 `background.js`），再在引导页或「太郎 -> 目录管理」中选择该目录。Windows 默认会扫描各盘符根目录的 `Chrome-Extension-Tarou`，macOS 默认会探测 `~/Chrome-Extension-Tarou`、`~/Downloads/Chrome-Extension-Tarou` 与 `~/Documents/Chrome-Extension-Tarou`。

### Q2: 我电脑上已经单独打开了独立版 `GBF-Accelerator`，再开本浏览器会端口冲突吗？
- **不会冲突**。启动时 `EngineManager` 会先探测 `127.0.0.1:8125`，若检测到运行中的 Go 引擎实例，会自动以 **`attached` 模式**直接附着复用其代理与控制端口；关闭本浏览器时也不会误杀你独立打开的加速器进程。

### Q3: 如何复用 ACGPower 或旧版加速器的数十 GB 历史缓存？
- 在首次引导页或右侧「加速」面板点击**【自动探测】**或**【选择目录】**，指向原本的缓存目录（如 `D:\acgpower\cache\gbf\https` 或 macOS 下 `~/Library/Application Support/ACGPower/cache/gbf`）。若启动前已运行独立版 Go 引擎，浏览器会直接继承该实例的当前缓存目录。

### Q4: Windows 安装版和便携版的数据分别保存在哪里？如何迁移？
- **安装版**（检测到同目录存在 `Uninstall*.exe`）：保存在系统 `%APPDATA%\gbf-accelerator-browser`。
- **便携版**（Windows 打包态、无 `Uninstall*.exe` 且程序目录可写）：自动保存在 `<exeDir>\data`。
- **配置迁移**：在「设置 -> 数据管理」中支持一键**导出 / 导入整套浏览器配置**（包含书签、悬浮球、手势、账号元数据与常规设置）。

### Q5: 为什么 macOS 端无法像 Windows 安装版那样直接应用内覆盖更新？
- macOS 的 Squirrel.Mac 原地自更新要求完整的 Apple Developer 代码签名与公证（Notarization）。当前开源构建未配置商业签名证书，因此 macOS 端在检测到新版本时会提示并一键跳转至 GitHub Releases 页面由用户下载覆盖。

### Q6: 网页版（Mobage / DMM）和 Steam 版怎么切换？遇到 Mobage 无法静默登录怎么办？
- 可在「设置 -> 窗口 -> 默认游戏入口」全局切换 `网页端` / `Steam`，也可在「账号」页为**单个账号单独覆盖**游戏入口。
- 浏览器会话已内置 `Mobage` CHIPS Cookie 清理与 `USE_CHIPS` / `Partitioned` 剥离策略以兼容跨站登录弹窗；如历史缓存 Cookie 仍异常，可在「账号」页对该 Profile 执行单账号清理会话后重新登录。

### Q7: macOS 上鼠标手势会弹出右键菜单，或者浮窗悬浮卡住怎么办？
- 已内置 `deferContextMenuIfTracking` 机制：按下右键时暂存菜单回调，若拖动触发了手势则自动丢弃菜单，原地松开再弹出右键菜单；同时通过 `native/mac_clip.mm` 内的 `NSTrackingArea` 转发鼠标移动/离开事件给透明浮窗。如遇到外接多屏或极端场景边界异常，可在「设置」或对应面板切换开关重载视图。

### Q8: 实验页的“关闭展开动画（模拟旧版 Chrome）”是否违反零侵入原则？
- 该开关**默认关闭**。仅当用户主动开启时，才通过 Electron 原生 `webContents.insertCSS(..., { cssOrigin: 'user' })` 对游戏域应用纯 CSS 过渡缩时规则，不向页面插入 `<style>` 节点，也不执行任何 JS 注入。

---

## 开发、测试与验证边界

### 校验与打包命令

**Windows PowerShell 5.1**：
```powershell
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 打包目录 / Windows 安装包与便携包
pnpm dist:dir
pnpm dist:win
```

**macOS**：
```bash
pnpm typecheck && pnpm test && pnpm build

# 打包 Universal 2 (.dmg)
pnpm dist:mac

# 本地 Apple Silicon 快速验证打包（仅 arm64 目录）
pnpm exec electron-builder --mac --arm64 --dir
```

### 自动化测试矩阵 (Automated Test Matrix)

仓库配备了 **25 个 Vitest 单元测试文件（共 157 个用例）** 以及 Electron 构建产物校验：

| 测试项 | 覆盖范围 | 状态 |
| :--- | :--- | :---: |
| `pnpm typecheck` | 主进程 / Preload (`tsconfig.node.json`) + Vue 渲染层 (`tsconfig.web.json`) 严格类型检查 | **PASS** |
| `certPinning.test.ts` (14) | GBF / Mobage MITM 域名匹配、CA 签名校验、过期拦截与 `ws.game.*` 放行 (`-3`) | **PASS** |
| `gamePreload.test.ts` (2) | 启动期 DOM 观察器自动断连、零全局变量暴露与安全边界 | **PASS** |
| `gameViewport.test.ts` (14) | 视口裁切布局、`gameView` 宽度不变量、大弹窗与外部域自动放宽 | **PASS** |
| `extensionHostBridge.test.ts` (4) | 本地 Bridge IPC 清理、`ENGINE_CONTROL_REQUEST` 方法/路径校验与鉴权 | **PASS** |
| `tarouExtensionHost.test.ts` (14) | 解包目录校验、Win/Mac 跨平台探测、`cleanStagedDirectorySafely` 符号链接安全清理 | **PASS** |
| `engineManager.test.ts` / `cacheDiscovery.test.ts` (14) | `attached` / `spawned` 启动参数、`-watch-stdin` 回退、跨平台缓存路径发现 | **PASS** |
| `managedProxyManager.test.ts` (7) | Chromium 系统代理字符串解析、自环端口防死循环过滤 | **PASS** |
| `gestureManager.test.ts` / `gestures.test.ts` (11) | 方向识别、macOS 右键按下延迟上下文菜单逻辑 | **PASS** |
| `transparentOverlayWindow.test.ts` / `windowDockManager.test.ts` (12) | 透明浮窗穿透状态与多窗口吸附停靠计算 | **PASS** |
| `bookmarks.test.ts` / `floatingBall.test.ts` (15) | 三语默认书签本地化与自定义保留、悬浮球状态校验 | **PASS** |
| `appSettings.test.ts` / `profileManager.test.ts` / `dataManagement.test.ts` (20) | 老板键、多账号隔离、配置导出/导入/重置与原子写入 (`atomicFile.test.ts`) | **PASS** |
| `portableUserData.test.ts` / `updaterManager.test.ts` / `appMenu.test.ts` / `platform.test.ts` / `i18n.test.ts` (18) | Windows 便携数据分流、克制更新策略、macOS 三语菜单、首帧同步平台识别 | **PASS** |
| `raidNoAnimCss.test.ts` / `tarouPanelStyle.test.ts` (8) | 实验性 CSS 规则与侧边栏样式规范化 | **PASS** |
| Sandboxed Preload & 无头探针 | `out/preload/` 6 个独立单文件无 `chunks/`；Windows `spawnSync` 无头加载探针退出码 `0` | **PASS** |

### 验证边界 (Verification Boundaries)

- **已验证 (Verified)**：
  - **Windows x64**：完整完成 `typecheck`、`vitest`（25 文件 / 157 用例）、`electron-vite build`、`electron-builder --dir` 解包打包、无头 Electron `sandbox: true` Preload 探针以及 Windows 实机启动与核心 UI/游戏运行验证。
  - **macOS (`feat/macos-compatibility` 合入 `main`)**：已在 Apple Silicon 实机完成 `BaseWindow` + `mac_clip.mm` 合成器裁切、透明浮窗鼠标追踪、Option 老板键、三语菜单及右键手势延迟适配的开发与提交。
- **需随版本/环境持续复核 (Environment-Dependent)**：
  - **最新首帧同步平台识别提交（`7167378`）** 已在 Windows 完成全量编译、单测与探针验证，macOS 真机冷启动视觉效果建议在 Mac 端 `git pull` 后顺手复核。
  - **未签名 macOS `.dmg`**：受各版本 macOS Gatekeeper 策略影响，首次安装需按文档清除隔离属性。

---

## 目录结构

```text
.
├── .github/workflows/   # Windows / macOS 双平台自动化构建与 Release 工作流
├── build/               # 应用图标资源 (icon.ico / icon.icns / icon-mac.png / icon.png)
├── docs/images/         # 中/日/英三语界面截图与赞赏图片
├── native/              # macOS 原生合成器裁切与鼠标监听插件 (mac_clip.mm)
├── resources/           # 运行时附带资源 (engine/ Go 侧车二进制, native/ .node 插件)
├── scripts/             # sync-engine.mjs 与 build-mac-clip.mjs 构建辅助脚本
├── src/
│   ├── main/            # Electron 主进程（引擎、CA 钉扎、视图裁切、Tarou 宿主、停靠、更新、数据管理）
│   ├── preload/         # 沙箱 Preload 入口（单文件打包，严格无 chunks/）
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 桌面外壳与透明浮窗页面
│   └── shared/          # 共享类型、平台识别、三语 i18n、书签与手势规则
└── tests/unit/          # Vitest 单元测试套件（25 个文件 / 157 个用例）
```

---

## 致谢与免责声明

- 核心加速引擎：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- 本工具仅提供本地静态资源缓存、标准桌面浏览器视图容器及扩展宿主兼容层，不修改游戏数据、前端脚本或内存，亦不提供任何自动化操作功能。请遵守 Cygames 最终用户许可协议，使用第三方扩展与辅助工具请自行评估风险。

---

## 赞助与支持

如果 **GBF Accelerator Browser** 让你的骑空士之旅更加顺畅，欢迎通过微信赞赏请作者喝杯咖啡 ☕（祝天天出金！）：

<details>
  <summary>☕ <b>点击展开微信赞赏码 (WeChat Pay)</b></summary>
  <br/>
  <div align="center">
    <img src="docs/images/wechat_sponsor.jpg" alt="WeChat Sponsor" width="240" />
    <p><i>感谢每一位骑空士的支持与陪伴 ~</i></p>
  </div>
</details>
