# GBF Accelerator Browser 核心规范 (AGENTS.md)

> **优先级**: **P0 安全与页面零侵入 > P1 极致速度与低延迟 > P2 反向克制**。违反 P0 或测试诚信法则必须立即回滚。

## 定位与分支边界
- **架构**: Electron 45.5.0 (Chromium 156) + Vue 3.5 桌面壳，直连 Go `GBF-Accelerator` 静态缓存/透明代理，通过非破坏性 MV3 宿主原生挂载解包版 Tarou 扩展。
- **分支边界**: `main` 仅承载“浏览器壳 + Go 加速集成 + Tarou 宿主”；战斗/掉落原型代码不属于该分支，未经明确指示严禁引入。
- **扩展通用层与 Tarou 预设边界**: 通用扩展/窗口基础设施（`extensionStaging/`、`extensionCompatProfile.ts`、`extensionHostBridge.ts`、`windowDockManager.ts`、`windowManager.ts`、`toolPanelWindow.ts`、`companionWindow.ts`、`shellStore.ts`）严禁新增 Tarou 硬编码，Tarou 专属逻辑仅收口于 `tarouCompatProfile.ts` / `tarouExtensionHost.ts` / `tarouPanelStyle.ts` / `stores/shell/tarouActions.ts`；新代码调用通用槽位方法（`PrimarySidePanel` / `ExtensionPopup`），同时保留既有持久化键与 `@deprecated` 别名以兼容升级。

## P0 安全与页面零侵入（第一优先级）
- **主世界 DOM/CSS/全局零篡改**: GBF 开启 Datadog RUM Session Replay、`/rest/error/js` 与 `/ob/r` 心跳。严禁向 `gameView` 注入 `<style>`/`<script>`、改写任何元素 `style`/`class` 或增删节点；`gamePreload.ts` 保持 `contextIsolation: true, nodeIntegration: false, sandbox: true`，严禁 `contextBridge.exposeInMainWorld` 或挂载全局变量。扩展脚本执行（如 Tarou 提示音）仅限扩展侧栏视图（`extensionSidePanelView`）。仅以下 5 项用户显式授权例外（详细门禁与参数上限见 [docs/p0-exceptions.md](docs/p0-exceptions.md)，改动前必先通读）：① `insertCSS(..., { cssOrigin: 'user' })` 关闭展开动画（默认关闭）或 `gree` 视图隐藏根经典滚动条；② 实验性本地用户脚本（`.user.js`，默认关闭、需二次风险确认）及 `clipboardReadEnabled` 剪贴板权限；③ 救援码输入框原生 `paste()` 自动粘贴（`raidIdAutoPasteEnabled`，零 DOM 修改且严禁自动点击「参戦」）；④ 实验性自定义已解压扩展（默认关闭、需 `riskAcknowledgedAt` 且 fail closed）及宿主 `chrome.scripting` 门禁执行器；⑤ `gree` SP 抽卡/演出路由的 `Emulation.*` 触摸仿真（`LayoutState.greeTouchEmulation`，绝不 detach 调试器、不影响 `web`/`steam`）。
- **零自动化与零合成输入**: 严禁对 `gameView` 调用 `sendInputEvent`、CDP `Input.dispatch*` 或脚本触发 `.click()`/连发/自动战斗宏，所有交互必须来自用户真实硬件输入（`gree` 触摸仿真仅改变派发形态，不产生合成输入）。
- **宿主合成器裁切与宽度不变量**: 隐藏 Mobage 左栏 (`64px`)、GBF 右侧 `#submenu` 及黑边仅能通过父容器 `gameClipView` (`View`) 偏移裁切 (`gameViewport.ts`)；`gameView.width` 仅随主窗口 `contentWidth` (`Math.max(785, contentWidth)`) 变化（`gree` 移动 SP 按 `320 * webZoomFactor` 保持 CSS `innerWidth ≡ 320` 恒定），切换侧栏、切换功能面板双模式（`detached` / `inline`，须共用 `ToolPanelWorkspace.vue` 与 `extensionSidePanelView.ts`，`tarouSidePanelView.ts` 仅保留为兼容包装）、切换沉浸模式或拖拽分割线时严禁改动，避免触发 `onresize` 重载 (`resizeCount === 0`)。检测到大模态弹窗或非游戏域时自动放宽裁切；严禁注入 `window.scrollTo`，异常仅提示原生重载。
- **标准 Chrome 会话与透明代理**: UA 仅剥离 `Electron/...` 后缀并保留真实 Chromium 主次版本，禁止跨代伪造或随机轮换（`gree` 入口 `buildMobileChromeUserAgent` 例外见 [docs/p0-exceptions.md](docs/p0-exceptions.md#⑥-gree-移动-sp-入口-user-agent-例外)）。`/ob/r`、`/rest/error/js` 与 Datadog RUM 100% 透传；`onHeadersReceived` 仅限 `https://*.mobage.jp/*` 剥离 `USE_CHIPS`/`; Partitioned`，严禁修改 `*.granbluefantasy.jp` 请求/响应头、Cookie 或正文（同步遵守上游 Go `GBF-Accelerator` 规范）。
- **CA 钉扎、本地鉴权与只读源目录**: `certVerifier.ts` 仅对 `isGBFMitmDomain` 放行经 `X509Certificate` 校验的本地 CA，非 MITM/WS 交还系统链 (`-3`)，异常一律拒绝 (`-2`)，严禁 `ignore-certificate-errors`。`ExtensionHostBridge` 仅绑 `127.0.0.1:0`（经 `pickSafePort` 避开 Chromium 禁用端口）且强校验 24B 随机 Token，IPC 必检 `event.sender === gameView.webContents`。严禁修改用户 Tarou 源目录（如 `D:\Chrome-Extension-Tarou`），清理暂存目录前必经 `cleanStagedDirectorySafely` 解绑 Junction。
- **IPC 发送者鉴权边界**: 管理与写配置通道（`APP_SET_*` / `APP_OPEN_REPO` / `APP_COMPLETE_ONBOARDING` / `BOOKMARK_SET_LIST` / `BOOKMARK_IMPORT_JSON` / `BOOKMARK_EXPORT_JSON` / `GESTURE_UPDATE_CONFIG` / `COMPANION_*` / `FLOATING_BALL_*` 管理类、`DATA_*`、`UPDATE_*`、Tarou/用户脚本/自定义扩展宿主）必须经 `ctx.isShellSender`（仅主壳 + 内嵌功能面板 + 独立功能窗三入口）。严禁对 overlay/game 自有通道套用该断言：`floatingBallOverlayPreload`（`saveCurrentUrl` / `navigateSaved` / `getOverlaySnapshot` / `commitPosition` / `setInteractive` / `contextMenu`）、`bookmarkOverlayPreload`（`getState` / `activateIndex` / hover / context menu）、`gamePreload`（`metricsChanged` / `gesture:pointerEvent` / `bookmark:mouseInput` / `raidIdInputClicked` / `inputFocusChanged`）错加即功能失效，回归由 `tests/unit/ipcAuth.test.ts` 守护。

## P1 极致速度与低延迟（第二优先级）
- **热路径零中间层**: `persist:gbf-game` 直连 Go 数据面（RAM SLRU + 磁盘缓存 + HTTP/2 多路复用），`proxyBypassRules` 保留 `'127.0.0.1;localhost;<local>'`，严禁 Node 层二次代理、缓冲或阻塞落盘。
- **引擎毫秒级附着**: 优先 `attached` 复用本地运行中 Go 引擎（退出时不误杀）；自启动 `spawned` 必设 `clean_zombies: false, auto_system_proxy: false, auto_start: false` 并用 `-nogui -watch-stdin`。
- **战斗帧零抢占**: `gamePreload.ts` 仅在捕获 `#mobage-game-container` 与 `#submenu` 前短暂使用启动期观察器，命中或超时后立即 `disconnect()`，稳态严禁 `subtree: true`，并用 `queueMicrotask` 合批。CDP (`1.3`) 仅开带上限的 `Network.enable` (`16MB/4MB/64KB`)，严禁开 `DOM`/`CSS`/`Screencast` 或高频 `Runtime.evaluate`（`gree` 触摸仿真见 P0 ⑤）。
- **渲染隔离与有界内存**: 拖拽分割线通过 `setDragging(true)` 避免逐帧重排；主进程壳广播经 `sendToShell` / `broadcastToAllShells` 覆盖主窗与独立功能窗；SSE 日志队列上限 `<= 150` 且仅向可见并激活面板推送；`hibernateProfile` 仅释放运行时窗口与视图，严禁清理分区登录态。
- **Windows 分数 DPI 窗口几何不变量**: 非整数缩放（125%/150%/175%）下 `getBounds()` ↔ `setBounds()`（含 `setPosition()`）往返存在 `+1~2 DIP` 膨胀。主进程重复移动/同步路径严禁调用 `win.setPosition()`（`eslint.config.mjs` 已在 `src/main/**/*.ts` 禁用）或把 `getBounds()` 宽高写回 `setBounds()`；吸附窗口由 `WindowDockManager` 维护独立 `desiredSize` 并过滤同步回声，程序化改尺寸后须同步更新。
- **Windows 贴靠布局与分屏态不变量**: OS `setMinimumSize` 在游戏态保留当前缩放下的核心游戏列宽（排除内嵌侧栏与可折叠 `#submenu`，Win11 扣除 `28px` Snap Group 分隔条额外开销），但严格受当前屏最窄贴靠槽位上限约束（`workArea >= 1920` 取 `floor(w/4) - 4`，`< 1920` 高 DPI 屏必须取 `floor(w/3) - 4` 而非 `w/2`，避免 3/4 栏校验失败），非游戏/弹窗/引导页保持 `<= 320px`（`MAX_OS_MIN_WINDOW_CONTENT_WIDTH`）。Windows 10 1903+/11 分屏态判定以 `native/win_snap.cc` 暴露的原生 `IsWindowArranged(HWND)`（`queryWinWindowArranged`）为权威源，`isWindowSnappedToWorkArea` 仅作 macOS/旧版 Win10/无原生插件兜底，严禁在 `WindowBoundsController` 中重新引入猜测式分屏锁存状态机。
- **macOS 停靠子窗与拖拽结算不变量**: macOS 停靠窗稳态经 AppKit `addChildWindow`（`native/mac_clip.mm`）由 WindowServer 原子锁步跟随，遇到屏边夹紧（`isClamped`）、全屏、隐藏/最小化/关闭、置顶切换以及子窗获焦 / `LeftMouseDown` / 标题栏顶部 `48pt` 悬停预脱附时必须解除原生父子绑定；非附着态纯平移走 `NSWindow setFrameOrigin:`（AppKit `+Y` 取反）而非 `setBounds`。子窗吸附/脱离仅在拖拽释放后结算（macOS 依 `[NSEvent pressedMouseButtons]` / 释放监控与 `32ms` 轮询，Windows 依 `WM_ENTERSIZEMOVE` / `WM_EXITSIZEMOVE`（`setTimeout(..., 0)` 退栈结算）与 `moved`），严禁拖拽进行中靠固定防抖定时器抢跑吸回。
- **Sandboxed Preload 单文件铁律**: `sandbox: true` 禁止 `require('./chunks/...')`，`src/preload/*.ts` 严禁产生跨入口共享 chunk，构建后核查 `out/preload/` 无 `chunks/`。

## P2 反向克制与表述边界
- **严禁多余“防检测”补丁**: 禁止 Hook `navigator.webdriver`、`plugins`、Canvas/WebGL/Audio 指纹、`Function.prototype.toString`，禁止在浏览器层改写 TLS/Header 顺序或注入人工延迟，禁止重复实现 Tarou 已有功能。
- **表述红线**: 严禁宣称“100% 不封号”、“绝对不可检测”等夸张词；严格区分 `Implemented` / `Automated Verified` / `Live Verified`，不编造未实测结果。

## 打包、数据目录与自动更新
- **Windows 分发与数据目录分流**: `electron-builder.yml` 产出 NSIS `Setup.exe` 与便携 `.zip`。`portableUserData.ts` 仅在 Windows 打包态、程序目录无 `Uninstall*.exe` 且 `<exeDir>\data` 可写时，于 `requestSingleInstanceLock()` 与 `whenReady()` 前将 `userData` / `sessionData` 重定向至 `<exeDir>\data`；Setup、开发态（`!app.isPackaged`）及 macOS 保持默认 `userData`。
- **依赖分层与 `app.asar` 体积控制**: 仅在 `src/renderer/` 使用的库（`vue`、`pinia`、`lucide-vue-next` 等）必须放入 `devDependencies`（`pnpm add -D`），严禁放入 `dependencies`；`dependencies` 仅保留主进程运行期 `require()` 所需依赖（当前仅 `electron-updater`），增删依赖须同步更新 `pnpm-lock.yaml`。
- **跨平台壳字体与渲染隔离**: Windows 经 `virtual:platform-fonts` 仅在 win32 构建内嵌 `@luzixu/harmonyos-sans`（macOS 保持原生 SF Pro/苹方且 0 体积增量）；新增独立渲染窗/浮层入口须引入 `virtual:platform-fonts`、挂 `platform-win`/`platform-mac`、CSP 允许 `font-src 'self' data:`，新 UI 优先使用整数字号。
- **自动更新克制与退出协调**: `updaterManager.ts` 严禁开启 `autoDownload` / `autoInstallOnAppQuit`，提示仅走独立更新窗或外壳栏/设置页（严禁遮挡 `gameView`）。`electron-builder.yml` 各目标须配无空格连字符 `artifactName`；`quitAndInstall` 前须先 `shutdown({ keepUpdaterAlive: true })` 释放引擎文件锁并置位 `isQuitting` / `isInstallingUpdate`。本地测试仅用环境变量 `GBF_UPDATE_FEED_URL`，严禁硬编码测试 URL 或 `GH_TOKEN`。`isTrustedGithubDownloadUrl` 仅在该 feed 已配置时放行额外 origin，且回环 `http://127.0.0.1|localhost` 资产仅在 feed 自身为回环时可信（本地跨端口自测保留，正式 GitHub 用户无回环放行）。

## 测试、校验与提交规范
- **测试诚信**: 严禁删改、跳过或放宽测试断言；修改前先通读源码再最小改动。
- **配置持久化**: `userData` 下自有 JSON（`profiles.json`、`layout.json`、`dock-state.json`、`bookmarks.json`、`gestures.json`、`floating-ball.json`、`app-settings.json`、`tarou-host.json`、`userscripts-host.json`、`custom-extensions-host.json`、`managed-proxy.json`）写入必须走 `atomicFile.ts`（`writeJsonAtomicSync` / `AtomicJsonWriter`），读取必须走 `readJsonFileWithQuarantine`。损坏文件改名 `<name>.corrupt-<时间戳>` 后回落默认值，改名失败则冻结路径抛 `StorageReadOnlyError`（仅用户显式导入/重置可传 `{ force: true }`）。严禁用裸 `fs.writeFileSync` 覆盖用户配置，严禁隔离 `engine/config.json` 等 Go 引擎文件。
- **Windows PowerShell 5.1 校验**（无 `&&`，用 `$LASTEXITCODE` 串联）:
  `pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
  持久化改动跑 `pnpm test:coverage`（各指标 ≥ 55%）；改动 `gamePreload.ts` / 视图裁切 / 扩展宿主须补跑带 `timeout` 的 `spawnSync` 无头 Electron 探针；联动改动 `go-Accelerator` 时在 `engine/` 补跑 `go test -count=1 ./...` 与 `go vet ./...`。
- **登录回归（人工，必做）**: 凡升级 Electron/Chromium，或改动登录、Cookie 清洗、权限、代理代码，必须按 `docs/login-regression.md` 让用户手动回归至少「正常登录 + 切换账号」两项并在汇报写明结果；未回归前不得宣称登录已修复。
- **Commit 与汇报**: Git Commit（Title + Body）100% 英文 Conventional Commits（禁止中文）；用户汇报、Release Notes 与本规范保持客观严谨中文并 `git diff` 自检。
