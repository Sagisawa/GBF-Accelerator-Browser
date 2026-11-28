# GBF Accelerator Browser

<p align="center">
  <b>简体中文</b> | <a href="README.en.md">English</a> | <a href="README.ja.md">日本語</a>
</p>

基于 **Electron 45.5.0（Chromium 156）+ Vue 3.5** 构建的《碧蓝幻想（Granblue Fantasy）》专用桌面浏览器壳，深度集成 Go **[GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)** 本地静态资源缓存与透明代理引擎，并以非破坏性 MV3 宿主原生挂载解包版 Tarou 扩展。

[![Platform](https://img.shields.io/badge/Platform-Windows%20x64%20%7C%20macOS%20Universal%202-informational.svg)]()
[![Electron](https://img.shields.io/badge/Electron-45.5.0%20(Chromium%20156)-47848F.svg?logo=electron)](https://www.electronjs.org/)
[![Vue](https://img.shields.io/badge/Vue-3.5-4FC08D.svg?logo=vue.js)](https://vuejs.org/)
[![Build](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml/badge.svg)](https://github.com/Sagisawa/GBF-Accelerator-Browser/actions/workflows/release.yml)

---

## 核心特性

- **毫秒级接入 Go 加速引擎（`attached` / `spawned` 双模式）**
  - 启动时优先探测本地是否已运行独立的 `GBF-Accelerator` 实例（默认控制端口 `:8125`）并直接附着复用；未检测到时自动以 `-nogui -watch-stdin` 模式拉起内置侧车进程，严格禁用全局系统代理接管与僵尸清理副作用。
  - 游戏会话（`persist:gbf-game*`）直连本地 Go 数据面，支持自动同步上游代理、实时 SSE 日志流（有界队列 `<= 150`）与状态遥测面板。
- **高克制安全与页面零侵入**
  - **主世界零注入**：严禁向游戏页面注入 `<style>` / `<script>`、篡改 DOM 或挂载全局变量；`gamePreload.ts` 运行在 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` 沙箱中。
  - **零自动化与零合成输入**：不提供任何自动点击、连发宏或合成输入，所有游戏内操作均来自用户真实硬件输入。
  - **本地 CA 钉扎与标准会话**：`certVerifier.ts` 仅针对 GBF / Mobage MITM 域名校验从 `127.0.0.1` 获取的本地 CA，非 MITM 与 WebSocket（`ws.game.*`）交还系统证书链；UA 仅剥离 `Electron/...` 后缀并保留真实 Chromium 主次版本。
- **宿主合成器视图裁切（Windows & macOS 原生适配）**
  - 通过宿主窗口层偏移裁切隐藏 Mobage 左侧栏（`64px`）、GBF 右侧 `#submenu` 及黑边，保持游戏列宽稳定不触发 `onresize` 整页重载，并在检测到大模态弹窗或外部登录页时自动放宽裁切。
  - **macOS 原生合成器插件（`native/mac_clip.mm`）**：采用 `BaseWindow` + 透明挖洞 `shellView` + AppKit / QuartzCore 通用二进制插件（`mac_clip.node`，支持 Apple Silicon 与 Intel），配合 `NSTrackingArea` 鼠标事件转发确保透明浮窗与侧边栏精准裁切与点击穿透。
- **非破坏性 MV3 Tarou 扩展宿主**
  - 自动发现解包版 Tarou 目录（或手动选择 / 通过 `TAROU_EXTENSION_DIR` 指定），以只读方式通过目录 Junction（Windows）或符号链接（macOS）挂载 `assets/`，不修改源扩展目录任何文件。
  - 内置本地回环鉴权桥接（`127.0.0.1:0` + 24B 随机 Token），支持内嵌右侧 SidePanel、独立战斗窗（`WindowPanel`）、提示音开关、右键菜单项以及桌面通知浮窗。
- **高效桌面辅助工具集**
  - **悬浮书签**：内置 15 个中/日/英三语默认书签（切换界面语言时自动更新未改名预设），支持游戏区顶部悬停条、自定义快捷键与 JSON 导入导出。
  - **液态玻璃悬浮球**：可在游戏画面内自由拖放多个快捷导航球，支持保存当前页、一键直达与独立透明度/位置配置。
  - **鼠标手势**：基于右键拖拽的手势轨迹识别（macOS 下自动延迟 `context-menu` 触发至松开右键，兼顾手势与菜单）。
  - **多账号与同账号伴随窗（双开）**：支持多 Profile 独立 Session 隔离、多窗口左右智能吸附停靠。
  - **老板键、缩放与数据管理**：支持全局快捷键一键隐藏并静音（macOS 全屏态使用 `app.hide()`/`app.show()`）、`50%–200%` 画面缩放、置顶、整库配置备份/恢复与恢复出厂设置。

---

## 架构概览

```mermaid
flowchart LR
    subgraph Shell ["Electron 主进程 & 渲染壳"]
        Main["主进程 (EngineManager / WindowManager / TarouHost)"]
        ShellUI["Vue 3 外壳界面 (shellPreload)"]
        GameView["游戏 WebContentsView (gamePreload · sandbox)"]
        Overlays["透明浮窗 (书签 / 悬浮球 / 手势 / 通知)"]
    end

    subgraph Engine ["Go 加速侧车 (GBF-Accelerator)"]
        DataPlane["数据平面 (默认 :8124 · RAM/Disk 缓存 + 透明转发)"]
        CtrlPlane["控制平面 (默认 :8125 · 状态 / 日志 SSE / CA)"]
    end

    GameView -->|"HTTP/HTTPS + 本地 CA 钉扎"| DataPlane
    Main -->|"启停 / 状态 / 配置"| CtrlPlane
    ShellUI <-->|"IPC"| Main
    Main <-->|"127.0.0.1:0 + 24B Token"| Tarou["解包版 Tarou MV3 扩展"]
```

---

## 下载与使用

前往本仓库的 [GitHub Releases](https://github.com/Sagisawa/GBF-Accelerator-Browser/releases) 获取预构建包：

- **Windows（`x64`）**
  - **安装版（`Setup.exe`）**：标准 NSIS 安装包，支持应用内提示确认后自动下载更新。
  - **便携版（`.zip`）**：解压即用；当程序同级目录不存在 `Uninstall*.exe` 且可写时，程序会自动将 `userData` 与缓存重定向至 `<exeDir>\data`。
- **macOS（`Universal 2`：同时原生支持 Apple Silicon `arm64` 与 Intel `x86_64`）**
  - 提供 `.dmg` 与 `.zip`。
  - **未公证提示**：当前发布包未配置 Apple Developer 公证；首次打开若被 Gatekeeper 拦截，可在「系统设置 -> 隐私与安全性」点击“仍要打开”，或在终端执行：
    ```bash
    xattr -cr "/Applications/GBF Accelerator Browser.app"
    ```

> 💡 首次启动引导会协助确认**默认游戏入口（网页端 / Steam 端）**、**缓存目录**、**上游代理模式**与**解包版 Tarou 扩展目录**（Windows 默认扫描各盘符 `Chrome-Extension-Tarou`，macOS 默认探测用户目录 / 下载 / 文稿下的 `Chrome-Extension-Tarou`）。

---

## 本地开发与构建

### 环境要求

- **Node.js** `22+` 与 **pnpm**
- **macOS 额外要求**：Xcode Command Line Tools（提供 `clang++` 用于自动编译 `native/mac_clip.mm`）

### 常用命令

```bash
# 1. 安装依赖
pnpm install --frozen-lockfile

# 2. 同步 Go 加速引擎二进制到 resources/engine/
#    优先读取本地 ../go-Accelerator/bin，未找到时自动从 Sagisawa/GBF-Accelerator Release 拉取
pnpm engine:sync
# 若强制从 GitHub Release 拉取：
pnpm engine:sync:release

# 3. 启动开发模式（macOS 会自动增量编译 resources/native/mac_clip.node）
pnpm dev

# 4. 类型检查、单元测试与生产构建
pnpm typecheck
pnpm test
pnpm build

# 5. 打包产物
pnpm dist:dir   # 仅生成未打包目录（便于本地测试）
pnpm dist:win   # Windows x64 (NSIS + zip)
pnpm dist:mac   # macOS Universal 2 (dmg + zip)
```

> 提示：在 Windows PowerShell 5.1 中串联校验命令请使用 `$LASTEXITCODE` 检查，或逐条执行。macOS 上若仅需快速打包当前 Apple Silicon 架构测试，可执行 `pnpm exec electron-builder --mac --arm64 --dir`。

---

## 目录结构

```text
.
├── .github/workflows/   # Windows / macOS 双平台自动化构建与 Release 工作流
├── build/               # 应用图标资源 (icon.ico / icon.icns / icon-mac.png / icon.png)
├── native/              # macOS 原生合成器裁切与鼠标监听插件 (mac_clip.mm)
├── resources/           # 运行时附带资源 (engine/ Go 侧车二进制, native/ .node 插件)
├── scripts/             # sync-engine.mjs 与 build-mac-clip.mjs 构建辅助脚本
├── src/
│   ├── main/            # Electron 主进程（引擎管理、会话安全、视图裁切、Tarou 宿主、更新与数据管理）
│   ├── preload/         # 沙箱 Preload 入口（单文件打包，禁止跨入口 chunk）
│   ├── renderer/        # Vue 3.5 + Pinia + Tailwind CSS 4 桌面外壳与浮窗页面
│   └── shared/          # 主/渲染进程共享类型、三语 i18n、书签与手势规则
└── tests/unit/          # Vitest 单元测试
```

---

## 致谢与相关项目

- 加速核心引擎：[Sagisawa/GBF-Accelerator](https://github.com/Sagisawa/GBF-Accelerator)
- 本工具仅提供本地静态资源缓存、标准浏览器视图容器及扩展宿主兼容层，不修改游戏客户端逻辑或提供任何自动化脚本功能；使用第三方游戏辅助工具请自行评估相关风险。
