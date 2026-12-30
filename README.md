# <img src="build/icon.png" alt="GBF Accelerator Browser" width="48" height="48" align="absmiddle" /> GBF Accelerator Browser

<p align="center">
  <b>简体中文</b> | <a href="README.en.md">English</a> | <a href="README.ja.md">日本語</a>
</p>

基于 **Electron 45.8.3（Chromium 156）+ Vue 3.5** 构建的《碧蓝幻想（Granblue Fantasy）》专用桌面浏览器壳，直连 Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** 本地静态资源缓存与透明代理引擎，并以非破坏性 MV3 宿主原生挂载解包版 Tarou 扩展（同时提供默认关闭的实验性自定义已解压扩展与本地 `.user.js` 用户脚本宿主）。

[![Release](https://img.shields.io/github/v/release/Sagisawa/GBF-Accelerator-Browser?color=blue&logo=github)](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases)
[![Electron](https://img.shields.io/badge/Electron-45.8.3%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-☕-ea4aaa.svg)](#赞助与支持)

定位边界：**`main` 分支仅承载“浏览器壳 + Go 加速集成 + MV3 扩展宿主 + 原生视图裁切与辅助工具”**，不修改游戏客户端逻辑，默认不向游戏主世界注入脚本或样式，也不提供任何自动化操作功能。

> 📥 **下载开箱即用版**：前往 [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 获取预构建包：
> - **Windows (`x64`)**：提供 **NSIS 安装包（`Setup.exe`）** 与 **便携版（`.zip`）**，均内置 Go 加速核心二进制并支持用户确认的应用内更新。
> - **macOS (`Universal 2`)**：提供 **`.dmg`**（原生双兼容 Apple Silicon M 系列与 Intel Mac，支持应用内流式下载与 SHA-256 校验）。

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

本项目采用**宿主外壳（Main / Vue Shell）与游戏沙箱（`WebContentsView`）严格物理隔离**的多进程架构，使加速代理、扩展桥接、独立功能面板与辅助浮窗全部运转在宿主或独立窗口层，做到对游戏主世界默认零篡改。

### 核心数据流向图

```mermaid
flowchart TD
    User["用户真实硬件输入 (鼠标 / 键盘)"]
    Shell["Vue 3.5 外壳 UI (shellPreload · sandbox)<br/>主窗口 + 独立/内嵌双模式功能面板"]
    Main["Electron 主进程<br/>(EngineManager / WindowManager / ProfileManager)"]
    GameView["游戏 WebContentsView<br/>(persist:gbf-game* · gamePreload · sandbox)"]
    ExtPanel["Tarou / 自定义扩展视图<br/>(SidePanel / WindowPanel / Popup)"]
    Overlays["透明穿透浮窗与辅助窗<br/>(书签 / 悬浮球 / 手势 / 通知 / 顶部 Toast / 更新 / 诊断)"]

    subgraph Bridge ["本地鉴权桥接 (127.0.0.1:0 · 24B 随机 Token)"]
        ExtHost["ExtensionRegistry + ExtensionHostBridge<br/>TarouHost · CustomExtensionHost(可选) · UserscriptHost(可选)"]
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
    ExtHost <-->|"chrome.* API 兼容垫片与权限门禁"| ExtPanel
```

<details>
<summary>点击查看 ASCII 字符全景图（无图形渲染时备用）</summary>

```text
======================================================================
1. 宿主外壳与视图合成层 (Host Shell & Compositor)
   ├─ Windows: BrowserWindow (titleBarStyle: hidden + 工具栏自绘窗控按钮，沉浸态完整隐藏)
   │           + 父容器 View (gameClipView) 偏移裁切
   ├─ macOS:   BaseWindow (hidden + trafficLightPosition，沉浸态自动隐藏红绿灯)
   │           + 透明挖洞 shellView + native/mac_clip.mm (CALayer 遮罩 & hitTest 穿透)
   ├─ 双模式功能面板: detached (独立可停靠 ToolPanelWindow) / inline (窗口右侧内嵌分栏)
   │                 共用 ToolPanelWorkspace.vue 与 extensionSidePanelView.ts，零游戏宽度漂移
   └─ 浮窗与辅助窗: BookmarkOverlay / FloatingBallOverlay / GestureOverlay / TopToastOverlay
                   ExtensionNotificationOverlay / TabOverflowMenuWindow / UpdateDialog / Diagnostics
======================================================================
2. 游戏沙箱层 (Game WebContentsView - 零侵入红线)
   ├─ contextIsolation: true, nodeIntegration: false, sandbox: true
   ├─ gamePreload.ts: 单文件无 chunk 打包；严禁 contextBridge 暴露全局对象
   ├─ 仅启动期观察 #mobage-game-container 与 #submenu（命中或超时立即 disconnect，稳态无 subtree）
   ├─ 默认严禁注入 <style>/<script> 或修改元素 style/class；严禁对 gameView 发送 sendInputEvent
   └─ 显式授权边界:
      • 关闭展开动画 (默认关) / GREE SP 隐藏经典根滚动条: 仅走 insertCSS({ cssOrigin: 'user' })
      • 点击救援码输入框自动粘贴 (默认开、可关): 仅 #quest/assist_entry_id 硬件点击后调用原生 paste()
      • 本地用户脚本 (.user.js) & 自定义已解压扩展: 默认关闭，须经二次风险确认与宿主权限门禁
======================================================================
3. 会话与证书安全层 (GameSessionController & certVerifier)
   ├─ 独立 Partition: persist:gbf-game（及多账号 persist:gbf-game-<id>）
   ├─ 代理直连: fixed_servers -> 127.0.0.1:<proxyPort>，bypass: 127.0.0.1;localhost;<local>
   ├─ CA 钉扎: 启动时核对 :8125/api/cert/status 与 :8124/ca.crt 的 SHA-256 指纹
   │           仅对 isGBFMitmDomain 校验本地 CA（非 MITM 与 ws.game.* 返回 -3 交还系统链）
   ├─ UA 规范: 桌面模式仅剥离 Electron/... 保留真实 Chromium 版本；
   │           仅显式设为 gree 入口的账号分区应用保留真实 Chromium 版本的标准 Android Mobile UA
   └─ 登录兼容: 仅对 https://*.mobage.jp/* 剥离 USE_CHIPS / ; Partitioned（无引擎直连亦生效）并禁用 FedCM
======================================================================
4. Go 引擎与 MV3 扩展宿主层
   ├─ EngineManager: 先展壳再异步探测，优先 attached 复用 :8125；否则 spawn 内置侧车 (-nogui -watch-stdin)
   │                 强制 clean_zombies=false, auto_system_proxy=false, auto_start=false
   └─ ExtensionHost: 127.0.0.1:0 + 24B 随机 Token 鉴权；ExtensionRegistry 统一管理 Tarou 与自定义扩展
                     清理暂存目录前先调用 cleanStagedDirectorySafely() 解绑 Junction/Symlink，绝不修改源目录
======================================================================
```
</details>

### 关键安全与零侵入约束

| 维度 | 实现边界 |
| :--- | :--- |
| **主世界默认零篡改** | 游戏页默认无 `<style>` / `<script>` 注入、无 DOM/属性改写、无全局属性挂载；`/ob/r` 心跳、`/rest/error/js` 与 Datadog RUM 100% 透传。仅当用户开启「关闭展开动画」或启用 `GREE` 移动 SP 入口时，才通过 Chromium `insertCSS(..., { cssOrigin: 'user' })` 施加纯 CSS 规则（绝不插入 `<style>` 节点）。 |
| **零自动化与零合成输入** | 绝不对 `gameView` 调用 `sendInputEvent`、CDP `Input.dispatch*` 或脚本 `.click()`。内置「点击救援码输入框自动粘贴」（默认开启、设置可关闭）仅在 `#quest/assist_entry_id` 收到真实硬件点击空框时，由主进程校验 8 位救援码后执行 Chromium 原生 `webContents.paste()`，严禁自动点击「参戦」。 |
| **视图宽度不变量** | 隐藏 Mobage 左栏（`64px`）、GBF `#submenu` 与两侧黑边完全依靠宿主合成器裁切；切换侧栏、切换 `detached`/`inline` 面板、切换沉浸模式或拖拽分割线均不改写 `gameView` 宽度（`GREE` 移动模式按 `320 * webZoomFactor` 锁宽），避免触发 GBF `onresize` 整页重载。 |
| **实验能力显式授权与门禁** | 「本地用户脚本（`.user.js`）」与「自定义已解压扩展」均**默认关闭**且需二次风险确认（主进程记录 `riskAcknowledgedAt`，缺失则 fail closed）。用户脚本严格限定 GBF 游戏域并排除认证/支付页；自定义扩展的 `chrome.scripting` 经宿主权限门禁（`host_permissions` / `activeTab`）与路径穿越校验执行，Tarou 保持「仅播提示音、不执行通用脚本」。 |
| **本地 CA 钉扎** | 禁止使用 `ignore-certificate-errors`。仅针对 GBF / Mobage 加速域名校验经 `X509Certificate` 签名链验证的本地 Go CA，其余域名与 WebSocket 交还系统证书信任链（`-3`），异常一律拒绝（`-2`）。 |
| **Preload 单文件沙箱** | 全部 **11 个** `src/preload/*.ts` 入口在构建期由 `assertSingleFilePreloadsPlugin` 强制校验无共享 `chunks/` 与相对 `require`，严格满足 Electron `sandbox: true` 约束。 |
| **配置原子持久化与损坏隔离** | 所有用户 JSON 配置经 `atomicFile.ts`（`writeJsonAtomicSync` / `readJsonFileWithQuarantine`）读写；损坏配置会先隔离为 `.corrupt-<时间戳>` 再回落默认值，若隔离改名失败则本次会话冻结写入，避免静默覆盖用户数据。 |
| **反检测克制原则** | 不做多余的 `navigator.webdriver`、`plugins`、Canvas/WebGL/Audio 指纹 Hook，也不篡改浏览器 TLS 或 Header 顺序，保持原生 Chromium 最干净的会话特征。 |

---

## 核心功能矩阵

### ⚡ Go 加速引擎双模式集成与代理协同
- **无感附着、极速首屏与自启动**：启动时优先呈现外壳并异步并行探测引擎与 CA 预热；若本机已运行独立版 `GBF-Accelerator`（`:8125`），自动以 `attached` 模式复用并在退出时不误杀；否则以 `spawned` 模式拉起内置侧车（`-nogui -watch-stdin`），并在退出或更新前释放进程锁。
- **系统代理联动与本地代理测速优选**：`ManagedProxyManager` 自动解析系统代理（过滤自身回环端口避免死循环），并与 Go 侧车上游代理实时同步；内置本地代理候选探测卡片，支持一键切换与并发测速对比（3 次采样，区分首次连接 / 复用连接耗时并标出最快节点）。
- **实时遥测与缓存管理**：实时展示 RAM / 磁盘命中率、API P50 耗时、连接复用率与有界 SSE 日志流（仅向可见激活面板推送，`<= 150` 条）；支持 ACGPower 历史缓存自动探测（含路径标准化与权限本地化提示）、macOS 缓存迁移、内存清理、带进度的缓存体检修复与旧版缓存瘦身。

### 🧩 非破坏性 MV3 扩展宿主、自定义扩展与用户脚本
- **Tarou MV3 扩展宿主**：自动扫描或手动指定解包版 `Chrome-Extension-Tarou`（或 `TAROU_EXTENSION_DIR`），校验 `manifest_version: 3` 与 `background.js` 后生成隔离暂存目录，通过 Junction / Symlink 挂载 `assets/`（不支持符号链接时自动降级复制），清理前经 `cleanStagedDirectorySafely()` 解绑，绝不触碰用户源目录。支持右侧边栏内嵌、独立可停靠 `WindowPanel`、工具栏快捷按钮、独立提示音静音、桌面通知浮窗（`ExtensionNotificationOverlay`），以及从 Tarou 直接在伴随窗打开 GBF 页面链接。
- **实验性自定义已解压扩展（默认关闭）**：基于解耦的 `ExtensionRegistry` 与 `ExtensionHostBridge`，按账号分区只读暂存并挂载用户本地 MV3 扩展；支持 `chrome.sidePanel`、`chrome.windows`、`chrome.tabs`、`chrome.contextMenus`、`chrome.webNavigation`、`chrome.offscreen`、`chrome.runtime.onInstalled`、按内容自适应尺寸的弹窗以及经宿主权限门禁受控执行的 `chrome.scripting`（`executeScript` / `insertCSS` / `removeCSS` / 动态内容脚本校验），并在工具栏提供带图标预览的扩展入口菜单。
- **实验性本地用户脚本（`.user.js`，默认关闭）**：由用户自选本地 `.user.js` 或确认填入的 HTTPS 直链动态打包为只读 MV3 扩展（不内置第三方脚本源码，UI 仅提供可选社区示例直链一键填入），作用域限定 GBF 游戏域并排除认证/支付页；支持 `@require` 本地缓存、`GM_registerMenuCommand`（接入工具栏菜单）、`GM_addElement`、`FormData` 上传、可选游戏域剪贴板权限子开关（默认关闭）与工具栏快捷开关菜单。

### 🖥️ Windows & macOS 原生合成、双模式面板与三入口多开
- **双模式功能面板（`detached` / `inline`）**：默认提供可自由移动和吸附停靠的独立功能面板窗（`ToolPanelWindow`），也可在设置中一键切回主窗口右侧内嵌分栏（带平滑拖拽分割线），两种模式共用同一套工作区且绝不触发游戏视口宽度漂移。
- **沉浸模式与视觉主题**：通过 `Cmd/Ctrl+Shift+F` 切换并持久化沉浸模式，鼠标移至顶部边缘自动唤出工具栏；Windows 端采用自绘标题栏窗控按钮替代系统 `titleBarOverlay` 避免遮挡游戏右上角菜单，macOS 沉浸态自动隐藏红绿灯；支持浅色/深色主题径向过渡与夜间应用图标 / Dock / 任务栏同步。
- **网页端 / Steam / GREE 三入口与多账号隔离**：支持为全局或单个账号独立指定入口（**网页端 Mobage/DMM**、**Steam 端**、**GREE 移动 SP 端**）；多账号彼此隔离 `persist:gbf-game-*` 会话，支持**副号休眠**（释放运行窗口与视图同时完整保留登录态）与**同账号伴随窗双开**（智能左/右边缘吸附停靠与主题同步）。
- **macOS 原生深度适配**：`BaseWindow` + 透明挖洞 `shellView` + 通用二进制原生插件 `native/mac_clip.mm`（`arm64` + `x86_64`）实现 `CALayer` 裁切与 `hitTest` 穿透；`NSTrackingArea` 保障无焦点浮窗鼠标转发；内置三语原生应用菜单、`Option` 老板键修饰符、禁用触控板左右滑误触返回，以及可选防休眠/禁用后台节流（规避 macOS App Nap）。

### 🔖 桌面效率辅助工具、下载管理与诊断
- **悬浮书签（`BookmarkOverlay`）**：内置 15 个中/日/英三语默认书签（切换语言自动更新未改名预设），支持游戏顶部悬停唤出、视口缩放与自定义标签尺寸滑块、键盘与鼠标侧键快捷键、重复点击同页默认刷新、失焦保持显示选项与 JSON 导入导出。
- **液态玻璃悬浮球（`FloatingBallOverlay`）**：可在游戏区域放置多个可拖放透明悬浮球，短按跳转已存网页、长按 `0.55` 秒保存当前网址，支持全局同页点击刷新选项与多色调/透明度调节。
- **点击救援码自动粘贴（默认开启、可关闭）**：在 `#quest/assist_entry_id` 真实点击空文本输入框时，实时校验剪贴板中的单个 8 位救援码并通过 Chromium 原生 `paste()` 填入，零 DOM 注入、绝不自动点「参戦」。
- **右键鼠标手势（`GestureOverlay`）**：右键拖拽识别方向手势（支持自定义动作与跳转网址）；macOS 通过 `deferContextMenuIfTracking` 防止右键菜单与手势冲突。
- **macOS 触控板修饰键滑动（默认 `Option ⌥`）**：按住单一修饰键（`⌥` / `⌃`，可关闭）在触控板上单指轻滑即可复用现有全部方向绑定，主游戏窗与贴边伴随窗同时生效，滑入贴边工具窗/伴随窗也不会中断；由 `native/mac_clip.mm` 的 `NSEvent` 本地监听（只观测、不消费事件）上报起止边界，滑动不足 `10px`、点击、滚轮、按下其他按键（含叠加修饰键，含松键顺序不当时）或切换窗口即刻取消，文本输入框聚焦时完全不触发。
- **下载进度、快捷键与数据管理**：主工具栏与独立功能窗均内置下载进度胶囊（窄窗自动收敛至更多菜单并同步系统任务栏进度条）；支持自定义启动主页（主页 / My Page / 自定义 GBF 地址）、Windows 内置 `F5` 刷新游戏页、可选「后台保持运行」（关闭后台节流）、全局老板键隐藏并静音、`50%–200%` 缩放、置顶、整套配置导入/导出与按账号清理缓存。
- **可选内置诊断窗口（Debug 模式）**：默认关闭；开启后可实时查看脱敏启动时序、引擎/会话事件及分进程 CPU、内存与空闲唤醒统计，并支持一键导出单文件诊断 JSON 便于定位问题。

### 🔄 克制的全平台应用内更新与数据目录分流
- **用户完全主导更新**：严格关闭 `autoDownload` 与 `autoInstallOnAppQuit`，通过独立浅/深色自绘更新弹窗（支持“立即更新”“暂不更新”“跳过此版本”与折叠直链）向用户确认：
  - **Windows 安装版（NSIS）**：应用内下载，退出前协调释放 Go 侧车文件锁后拉起安装器。
  - **Windows 便携版（`.zip`）**：应用内流式下载 + SHA-256 校验，通过独立 PowerShell 替换脚本安全原地升级并完整保留 `<exeDir>\data` 目录。
  - **macOS（`.dmg`）**：应用内流式下载 + SHA-256 校验，完成后一键打开 `.dmg` 供用户拖入「应用程序」覆盖更新。
- **Windows 便携分流**：仅在 Windows 打包态、同级目录无 `Uninstall*.exe` 且 `<exeDir>\data` 可写时，自动将 `userData` 与 `sessionData` 重定向至 `<exeDir>\data`；安装版、开发态及 macOS 均保持系统默认目录。

---

## 快速上手

### 方式一：下载预构建包（推荐）

#### Windows (`x64`)
1. 前往 [Releases 页面](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 下载：
   - **安装版**：`GBF-Accelerator-Browser-Setup-<version>.exe`（支持应用内确认自动更新）。
   - **便携版**：`GBF-Accelerator-Browser-<version>-win.zip`（解压即用，配置与缓存自动保存在同目录 `data/`，同样支持应用内校验并保留 `data/` 原地升级）。
2. 双击启动后，按首次引导确认：**默认游戏入口**、**静态缓存目录**、**上游代理模式（含本地代理探测）**与 **Tarou 扩展解包目录**。

#### macOS (`Universal 2`: Apple Silicon & Intel)
1. 前往 [Releases 页面](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 下载 `GBF-Accelerator-Browser-<version>-universal.dmg`。
2. 打开 `.dmg`，将 `GBF Accelerator Browser.app` 拖入「应用程序」目录。
3. **未公证提示**：由于未配置付费 Apple Developer 公证证书，首次打开若被 Gatekeeper 拦截，请在「系统设置 -> 隐私与安全性」点击“仍要打开”，或在终端执行：
   ```bash
   xattr -cr "/Applications/GBF Accelerator Browser.app"
   ```

---

### 方式二：从源码运行与构建

#### 环境要求
- **Node.js** `22+` 与 **pnpm** `10+`
- **macOS 额外要求**：Xcode Command Line Tools（提供 `clang++` 以自动编译 `native/mac_clip.mm`）

#### 拉取、同步引擎与启动
```bash
# 1. 克隆仓库并安装依赖
git clone https://github.com/Sagisawa/GBF-Accelerator-Browser.git
cd GBF-Accelerator-Browser
pnpm install --frozen-lockfile

# 2. 同步 Go 加速引擎二进制到 resources/engine/
#    优先查找本地同级 ../go-Accelerator/bin；未找到时按 engine-ref.txt / Release 自动拉取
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
- 在首次引导页或「加速」面板点击**【自动探测】**或**【选择目录】**，指向原本的缓存目录（如 Windows 下 `D:\acgpower\cache\gbf\https` / `Program Files` 目录，或 macOS 下 `~/Library/Application Support/ACGPower/cache/gbf`），系统会自动规范化目录层级并检查写权限。若启动前已运行独立版 Go 引擎，浏览器会直接继承该实例的当前缓存目录。

### Q4: Windows 安装版和便携版的数据分别保存在哪里？如何迁移？
- **安装版**（检测到同目录存在 `Uninstall*.exe`）：保存在系统 `%APPDATA%\gbf-accelerator-browser`。
- **便携版**（Windows 打包态、无 `Uninstall*.exe` 且程序目录可写）：自动保存在 `<exeDir>\data`。
- **配置迁移**：在「设置 -> 数据管理」中支持一键**导出 / 导入整套浏览器配置**（包含书签、悬浮球、手势、账号元数据、面板布局与常规设置）。

### Q5: Windows 便携版和 macOS 端支持应用内更新吗？
- **均支持应用内流式下载与 SHA-256 校验**（且全程由用户确认，严禁静默下载或后台静默安装）：
  - **Windows 便携版**：下载校验后通过独立 PowerShell 脚本替换程序文件并保留 `data/` 目录。
  - **macOS 端**：因开源构建未配置付费 Apple Developer 签名与公证，无法走 Squirrel.Mac 原地静默替换；应用内完成下载与 SHA-256 校验后会直接打开 `.dmg`，拖入「应用程序」覆盖即可（弹窗内同样保留 GitHub Releases 折叠直链）。

### Q6: 网页版（Mobage / DMM）、Steam 版与 GREE 移动版怎么切换？遇到登录异常怎么办？
- 可在「设置 -> 外观/入口」全局切换 `网页端` / `Steam` / `GREE`，也可在「账号」页为**单个账号单独覆盖**游戏入口（每个账号使用独立分区，`GREE` 移动 UA 与 `320px` 视口隔离，不影响其他账号）。
- 会话层已内置 `Mobage` CHIPS Cookie 清洗（含无引擎直连场景）与 FedCM 禁用以兼容跨站登录弹窗；如历史 Cookie 仍异常，可在「账号」页对该 Profile 执行单账号清理会话后重新登录。开发自测登录请参考 [docs/login-regression.md](docs/login-regression.md)。

### Q7: macOS 上鼠标手势会弹出右键菜单，或者浮窗悬浮卡住怎么办？
- 已内置 `deferContextMenuIfTracking` 机制：按下右键时暂存菜单回调，若拖动触发了手势则自动丢弃菜单，原地松开再弹出右键菜单；同时通过 `native/mac_clip.mm` 内的 `NSTrackingArea` 转发鼠标移动/离开事件给透明浮窗。如遇到外接多屏或极端场景边界异常，可在「设置」或对应面板切换开关重载视图。

### Q8: 实验开关（关闭展开动画、本地用户脚本、自定义已解压扩展）与救援码自动粘贴是否违反零侵入原则？
- **关闭展开动画**（默认关闭）：开启后仅通过 Electron 原生 `webContents.insertCSS(..., { cssOrigin: 'user' })` 应用纯 CSS 过渡缩时规则，不插入 DOM `<style>` 节点，不执行 JS 注入。
- **本地用户脚本（`.user.js`）与自定义已解压扩展**（均默认关闭）：需用户二次风险确认后才会启用，由宿主按账号分区以只读方式通过标准 MV3 扩展机制挂载，作用域与权限受宿主门禁约束，关闭总开关即卸载；不改动 `gamePreload.ts`。
- **点击救援码自动粘贴**（默认开启、可在设置中关闭）：仅在 `#quest/assist_entry_id` 收到真实硬件点击空框时校验 8 位救援码并执行原生 `webContents.paste()`，零 DOM 修改、零合成输入、绝不自动点「参戦」。

### Q9: 扩展挂载成功，但掉落统计 / 结算提示等功能不生效？
- **原因**：这类功能依赖扩展声明的 `chrome.webRequest`（网络请求监听）。Electron 宿主不提供该接口，扩展加载时不会报错，只在运行时静默失效。
- **识别**：挂载后若「太郎 -> 目录管理」或设置页的自定义扩展列表出现「部分功能不可用」提示，即表示当前版本依赖了本宿主不提供的接口。
- **解决**：升级到不再依赖该接口的扩展版本（太郎需 4.0.x；3.x 的掉落统计与结算提示均基于 `chrome.webRequest`，无法工作）。该判定只看 manifest 声明的权限，与扩展名称无关，自定义扩展同样适用。

### Q10: Mobage 登录选择 Google 账号时提示「此浏览器或应用可能不安全」或弹出「需要安全密钥」无法登录？
- **原因**：Google 对 Electron 等嵌入式浏览器直接进行 Google 账号登录存在安全风控限制与 WebAuthn（通行密钥 / 安全密钥）兼容问题，可能会在输入邮箱页触发 Windows 安全密钥弹窗，或直接拦截登录。
- **解决**：建议为 Mobage 账号设置独立邮箱和密码登录（不影响原 Google 密码）：
  1. 先使用系统 Chrome（如页面显示异常可按 `F12` 切换手机模式）或手机浏览器，通过 Google 账号登录 Mobage，然后打开 `https://connect.mobage.jp/account_setting`。
  2. 在账号设置中绑定邮箱并设置一个 Mobage 独立密码（若邮箱已绑定，直接设置或重置密码即可）。
  3. 回到本浏览器，在 Mobage 登录页改用「邮箱 + 密码」登录即可。

---

## 开发、测试与验证边界

### 校验与打包命令

**Windows PowerShell 5.1**：
```powershell
pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

# 涉及持久化逻辑改动时，额外校验覆盖率门槛 (>= 70%)
pnpm test:coverage

# 打包目录 / Windows 安装包与便携包
pnpm dist:dir
pnpm dist:win
```

**macOS**：
```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build

# 打包 Universal 2 (.dmg)
pnpm dist:mac

# 本地 Apple Silicon 快速验证打包（仅 arm64 目录）
pnpm exec electron-builder --mac --arm64 --dir
```

### 自动化测试矩阵 (Automated Test Matrix)

仓库配备 **Vitest 全栈单元测试套件（覆盖 `src/shared`、`src/main` 与 Vue 渲染层组件/Store）**、`eslint` / `tsc` / `vue-tsc` 静态检查、`70%` 覆盖率门槛、构建期沙箱 Preload 守卫以及无头 Electron E2E 烟雾套件（含原生插件 ABI 校验）：

| 验证维度 | 覆盖范围 | 状态 |
| :--- | :--- | :---: |
| 静态检查 (`pnpm lint` & `pnpm typecheck`) | ESLint + 主进程/Preload (`tsconfig.node.json`) + Vue 渲染层 (`tsconfig.web.json`) | **PASS** |
| 会话、证书与登录安全 | 本地 CA 钉扎 (`certPinning`)、Mobage CHIPS 清洗与基线 (`gameSession*`)、GREE 鉴权就绪 (`greeAuthReadiness`)、IPC 鉴权 (`ipcAuth`)、沙箱 `gamePreload` | **PASS** |
| 视口、窗口合成与多开 | 视口裁切与宽度不变量 (`gameViewport`)、双模式工具面板与布局 (`windowManagerLayout` / `toolPanelWindow`)、伴随窗入口切换、边缘停靠 (`windowDockManager`)、`mac_clip` 与移动滚动条 CSS | **PASS** |
| Go 引擎、缓存与代理协同 | `attached`/`spawned` 生命周期 (`engineManager`)、ACGPower 缓存发现与路径校验 (`cacheDiscovery`)、系统代理与自环过滤 (`managedProxyManager`)、有界 SSE 日志流 (`ipcSseLogStream`) | **PASS** |
| MV3 扩展宿主与用户脚本 | `ExtensionRegistry` / `ExtensionHostBridge` 解耦、Tarou 宿主、自定义扩展宿主与受控 `chrome.scripting` 门禁 (`extensionScripting` / `customExtensionHost`)、本地用户脚本宿主 (`userscriptHost`) | **PASS** |
| 效率工具、下载与主题图标 | 书签、悬浮球、鼠标手势、透明浮窗、顶部 Toast、救援码点击自动粘贴 (`raidIdAutoPaste`)、下载管理 (`downloadManager`)、夜间图标与主题过渡 (`appIcon` / `themeTransition`) | **PASS** |
| 更新、原子持久化与诊断 | NSIS / Windows 便携 / macOS 更新流程 (`updaterManager` / `portableUpdater`)、便携数据分流、原子写入与损坏隔离 (`atomicFile` / `storageQuarantine`)、数据备份、诊断采集 | **PASS** |
| 渲染层组件与 Store (`tests/unit/renderer/`) | 覆盖 `TopToolbar`、`TopAddressBar`、`TopBookmarkBar`、`CompanionTitlebarApp`、`ToolPanelWorkspace`、`AppInlinePanel`、`BookmarksTab`、`AccountsTab`、`AcceleratorTab`、`ProxyStrategyCard`、`EngineLogsCard`、`UserscriptsCard`、`CustomExtensionsCard`、`ExtensionNotificationsCard`、`UpdateCard`、`WindowBehaviorCard`、`SettingsCenterTab`、`OnboardingOverlay`、`TarouHostPanel`、`shellStore`、`engineActions` 等 | **PASS** |
| Sandboxed Preload 单文件与产物预算 (`pnpm bundle:budget:check`) | `electron.vite.config.mts` 与 `scripts/perf-baseline.mjs` 强校验 `out/preload/` 全部 **11 个** 入口零共享 `chunks/` 及静态包体积预算 | **PASS** |
| 无头 Electron E2E 烟雾 (`pnpm test:e2e`) | 真实 Chromium 视口裁切与 `resizeCount === 0`、窄工具栏不重叠、共享浮层探针、自定义扩展 fail-closed、以及原生 `.node` 插件 ABI 冒烟 | **PASS** |
| 本地运行期基准与长时压测 (`pnpm bench:runtime` / `pnpm test:soak`) | 离线回环冷启动分段、120ms 模拟 RTT + 真实 Go 侧车缓存加速（Miss / Disk / RAM / 壳开销，含缓存命中有效性断言）、多窗/副号休眠内存阶梯，以及高频重载（含辅助 `WebContentsView` 启停）稳态斜率 `REPORT`（发版前按需运行，基线见 [benchmarks/README.md](benchmarks/README.md)） | **On-Demand** |

### 验证边界 (Verification Boundaries)

- **自动化已验证 (`Automated Verified`)**：
  - CI 与发布流水线均执行 `pnpm lint`、`pnpm typecheck`、`pnpm test:coverage`（各指标 `>= 70%`）、`pnpm build`、`out/preload/` 11 个独立单文件核查以及 `pnpm test:e2e` 无头 Electron 烟雾套件。
- **需随环境 / 人工复核 (`Environment-Dependent / Manual`)**：
  - **真实登录回归**：单元测试无法替代真实 Chromium 与 Mobage / GREE 认证流程；升级 Electron 或改动登录/Cookie/代理/GREE 相关逻辑后，需按 [docs/login-regression.md](docs/login-regression.md) 执行人工回归。
  - **未签名 macOS `.dmg`**：受各版本 macOS Gatekeeper 策略影响，首次安装需按文档在系统设置放行或执行 `xattr -cr`。

---

## 目录结构

```text
.
├── .github/workflows/       # Windows / macOS 双平台自动化校验与 Release 工作流
├── benchmarks/              # 本地确定性运行期性能基线说明与版本趋势摘要 (baselines.json)
├── build/                   # 应用图标资源 (icon.ico / icon.icns / icon-mac*.png / icon.png)
├── docs/
│   ├── images/              # 中/日/英三语界面截图与赞赏图片
│   └── login-regression.md  # Mobage / GREE 人工登录回归清单
├── engine-ref.txt           # 锁定的上游 Go 加速引擎参考版本
├── native/                  # 原生平台插件（macOS mac_clip.mm 裁切/停靠/手势 & Windows win_snap.cc 贴靠与拖动）
├── resources/               # 运行时附带资源 (engine/ Go 侧车二进制, native/ .node 插件, 浅/深图标)
├── scripts/                 # sync-engine、build-mac-clip/win-snap、e2e-smoke、perf-baseline (bundle budget)、bench-runtime 与 e2e-soak 辅助脚本
├── src/
│   ├── main/                # Electron 主进程（引擎、CA 钉扎、视口、多入口、MV3 扩展/用户脚本宿主、停靠、更新、诊断、原子存储）
│   ├── preload/             # 11 个沙箱 Preload 入口（单文件打包，构建期强校验零 chunks/）
│   ├── renderer/            # Vue 3.5 + Pinia + Tailwind CSS 4 桌面外壳、双模式工具面板与透明浮窗页面
│   └── shared/              # 共享类型、平台识别、三语 i18n、书签/悬浮球/手势/扩展与备份规范
└── tests/unit/              # Vitest 单元测试套件（含主进程、共享层与 renderer/ 组件及 Store 测试）
```

---

## 致谢与免责声明

- 核心加速引擎：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- Windows 端内嵌中文字体：华为 [HarmonyOS Sans](https://developer.huawei.com/consumer/cn/design/resource/)（免费可商用）；西文与等宽字体：Inter、JetBrains Mono
- 本工具仅提供本地静态资源缓存、标准桌面浏览器视图容器及扩展宿主兼容层，不修改游戏数据、前端脚本或内存，亦不提供任何自动化操作功能。请遵守 Cygames 最终用户许可协议，使用第三方扩展、用户脚本与辅助工具请自行评估风险。

---

## 开源协议

- 自本次许可证更新起（包含后续版本），**GBF Accelerator Browser** 本体代码采用 **GNU Affero General Public License v3.0 (AGPL-3.0)** 协议开源，完整条款见 [LICENSE](LICENSE)。历史 `v1.5.0` 及此前已发布版本继续适用原 `MIT` 协议；随软件分发的第三方字体许可仍以 [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt) 为准。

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
