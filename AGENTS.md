# GBF Accelerator Browser 核心规范 (AGENTS.md)

> **优先级**: **P0 安全与页面零侵入 > P1 极致速度与低延迟 > P2 反向克制**。违反 P0 或测试诚信法则必须立即回滚。

## 定位与分支边界
- **架构**: Electron 45.5.0 (Chromium 156) + Vue 3.5 桌面壳，直连 Go `GBF-Accelerator` 静态缓存/透明代理，通过非破坏性 MV3 宿主原生挂载解包版 Tarou 扩展。
- **分支边界**: `main` 仅承载“浏览器壳 + Go 加速集成 + Tarou 宿主”；战斗/掉落原型代码不属于该分支，未经明确指示严禁引入。

## P0 安全与页面零侵入（第一优先级）
- **主世界 DOM/CSS/全局零篡改**: GBF 开启 Datadog RUM Session Replay、`/rest/error/js` 与 `/ob/r` 心跳。严禁向 `gameView` 注入 `<style>`/`<script>`、改写任何元素 `style`/`class` 或增删节点；`gamePreload.ts` 保持 `contextIsolation: true, nodeIntegration: false, sandbox: true`，严禁 `contextBridge.exposeInMainWorld` 或挂载全局变量。扩展脚本执行（如 Tarou 提示音）仅限 `tarouSidePanelView`（唯一例外：④ 中经宿主权限门禁的 `chrome.scripting.executeScript` 通用执行器）。（用户显式授权例外：① 功能面板「设置」页“关闭展开动画（模拟旧版 Chrome）”开关默认关闭；仅当用户主动开启时，允许通过 `webContents.insertCSS(..., { cssOrigin: 'user' })` 对 GBF 游戏域注入纯 CSS 过渡缩时规则，仍严禁 DOM `<style>` 节点与任何 JS 注入。② 功能面板「设置」页实验性「本地用户脚本（`.user.js`）」开关默认关闭；仅当用户二次确认风险后启用，由宿主从用户自选本地 `.user.js` 或用户确认填入的 HTTPS 脚本直链动态生成只读 MV3 扩展并通过 `session.extensions.loadExtension` 挂载，作用域严格限定为 GBF 游戏域并排除认证/支付域名，不内置任何第三方脚本源码（UI 仅提供可选的社区示例直链一键填入，不承诺适配或维护）且不改动 `gamePreload.ts`；其子开关「允许游戏域剪贴板读写权限」（`clipboardReadEnabled`）默认关闭，仅当用户主动开启、本地用户脚本已启用且当前主框架为已启用脚本命中的 GBF `https` 游戏域时，`gameSession.ts` 才放行 `clipboard-read` 与 `clipboard-sanitized-write`（其余权限及认证/嵌入子框继续默认拒绝）。③ 内置「点击救援码输入框自动粘贴」（`raidIdAutoPasteEnabled`，默认开启且可在设置页关闭）：严格限定为 GBF 3 个游戏域上的 `#quest/assist_entry_id` 路由，仅在真实硬件左键点击/聚焦空文本输入框时由只读隔离世界向主进程上报无载荷信号；主进程复核页面 URL 并实时校验剪贴板为单个 8 位字母数字救援码后，仅执行 Chromium 原生编辑命令 `webContents.paste()`（若为含首尾空白的纯文本救援码则先 `trim` 写回再执行原生 `paste()`，若剪贴板含富文本/图片等非纯文本格式则回退 `insertText`，全程零 DOM 修改、零 `sendInputEvent`/CDP 合成输入，严禁自动点击「参戦」按钮）。④ 功能面板「设置」页实验性「开发者模式 · 自定义已解压扩展」开关默认关闭；仅当用户二次确认风险后启用，由宿主以只读方式将用户自选本地已解压 Chrome 扩展暂存到 `<profileDataDir>/custom-extensions-staged/<id>` 并通过 `session.extensions.loadExtension` 按账号分区挂载，不修改用户源扩展目录（移除/重置/删号前必经 `cleanStagedDirectorySafely` 解绑 Junction），不改动 `gamePreload.ts`，与 Tarou 共享 `ExtensionRegistry`/`ExtensionHostBridge` 且彼此隔离，关闭总开关后立即卸载全部自定义扩展。该模式下的 `chrome.scripting.executeScript` / `insertCSS` / `removeCSS` 统一由宿主通用执行器落地（`extensionHostBridge.executeScriptingInjection` / `executeScriptingInsertCss` / `executeScriptingRemoveCss`，三者共用 `resolveGatedScriptingTarget`；垫片 `electron_shim.js` 只负责把 `func` 序列化为源码），扩展自身永不直接获得注入通道：仅当扩展 manifest 声明了匹配目标页的 `host_permissions`/`<all_urls>`，或声明 `activeTab` 且用户本次主动调用（点击图标 / 打开弹窗，跨文档 `did-navigate` 即失效）时才允许执行；`world` 支持 `ISOLATED`（按扩展分配 1–998 稳定世界 ID）与 `MAIN`，`allFrames`/非 0 `frameIds` 一律显式拒绝；`files` 注入限定在暂存目录内并做路径穿越校验；`insertCSS` 按文本记录 Electron 返回的 key 供 `removeCSS` 精确撤销（每扩展上限 64 条）；Tarou 兼容配置固定 `allowGenericScriptingApi: false`，保持既有「仅播提示音、不执行」行为。开启该开关必须由渲染层显式携带风险确认（`riskAcknowledged`），主进程写入 `custom-extensions-host.json` 的 `riskAcknowledgedAt` 后才生效；落盘配置为 `masterEnabled: true` 但缺少该时间戳时一律 fail closed（按未开启处理）。）
- **零自动化与零合成输入**: 严禁对 `gameView` 调用 `sendInputEvent`、CDP `Input.dispatch*` 或脚本触发 `.click()`/连发/自动战斗宏，所有交互必须来自用户真实硬件输入。
- **宿主合成器裁切与宽度不变量**: 隐藏 Mobage 左栏 (`64px`)、GBF 右侧 `#submenu` 及黑边，必须且只能通过父容器 `gameClipView` (`View`) 偏移裁切 (`gameViewport.ts`)；`gameView.width` 仅随主窗口 `contentWidth` (`Math.max(785, contentWidth)`) 变化，切换侧栏、切换功能面板双模式（`detached` / `inline`，须共用 `ToolPanelWorkspace.vue` 与 `tarouSidePanelView.ts`）、切换沉浸模式或拖拽分割线时严禁改动，避免触发 GBF `onresize` 整页重载 (`resizeCount === 0`)。检测到大模态弹窗或非游戏域时自动放宽裁切；严禁向 `gameView` 注入 `window.scrollTo` 修正水平滚动，异常时仅提示原生重载。
- **标准 Chrome 会话与透明代理**: UA 仅剥离 `Electron/...` 后缀并保留真实 Chromium 主次版本，禁止跨代伪造或随机轮换。`/ob/r`、`/rest/error/js` 与 Datadog RUM 100% 透传；`onHeadersReceived` 仅限 `https://*.mobage.jp/*` 剥离 `USE_CHIPS`/`; Partitioned`，严禁修改 `*.granbluefantasy.jp` 请求/响应头、Cookie 或正文（网络转发同步遵守上游 Go `GBF-Accelerator` 仓库规范）。
- **CA 钉扎、本地鉴权与只读源目录**: `certVerifier.ts` 仅对 `isGBFMitmDomain` 放行经 `X509Certificate` 校验的本地 CA，非 MITM/WS 交还系统链 (`-3`)，异常一律拒绝 (`-2`)，严禁 `ignore-certificate-errors`。`ExtensionHostBridge` 仅绑 `127.0.0.1:0` 且强校验 24B 随机 Token，IPC 必检 `event.sender === gameView.webContents`。严禁修改用户 Tarou 源目录（如 `D:\Chrome-Extension-Tarou`），清理暂存目录前必须先调用 `cleanStagedDirectorySafely` 解绑 `assets` Junction。

## P1 极致速度与低延迟（第二优先级）
- **热路径零中间层**: `persist:gbf-game` 直连 Go 数据面（RAM SLRU + 磁盘缓存 + HTTP/2 多路复用），`proxyBypassRules` 保留 `'127.0.0.1;localhost;<local>'`，严禁在 Node 层二次代理、缓冲或阻塞落盘。
- **引擎毫秒级附着**: 优先 `attached` 复用本地运行中 Go 引擎（退出时不误杀）；自启动 `spawned` 必设 `clean_zombies: false, auto_system_proxy: false, auto_start: false` 并使用 `-nogui -watch-stdin`。
- **战斗帧零抢占**: `gamePreload.ts` 仅在捕获 `#mobage-game-container` 与 `#submenu` 前短暂使用启动期观察器，命中或超时后立即 `disconnect()`，稳态严禁 `subtree: true`，并用 `queueMicrotask` 合批。CDP (`1.3`) 仅开带上限的 `Network.enable` (`16MB/4MB/64KB`)，严禁开 `DOM`/`CSS`/`Screencast` 或高频 `Runtime.evaluate`。
- **渲染隔离与有界内存**: 拖拽分割线通过 `setDragging(true)` 避免逐帧重排；主进程壳广播须经 `sendToShell` / `broadcastToAllShells` 同时覆盖主窗与独立功能窗；SSE 日志队列上限 `<= 150` 且仅向可见并激活面板的 `WebContents` 推送；副号休眠（`hibernateProfile`）仅释放运行时窗口与视图，严禁清理对应分区登录态。
- **Sandboxed Preload 单文件铁律**: `sandbox: true` 禁止 `require('./chunks/...')`，`src/preload/*.ts` 严禁产生跨入口共享 chunk，构建后须核查 `out/preload/` 无 `chunks/`。

## P2 反向克制与表述边界
- **严禁多余“防检测”补丁**: 禁止 Hook `navigator.webdriver`、`plugins`、Canvas/WebGL/Audio 指纹、`Function.prototype.toString`，禁止在浏览器层改写 TLS/Header 顺序或注入人工操作延迟（保持原生 Chromium 最干净），禁止重复实现 Tarou 已有功能。
- **表述红线**: 严禁宣称“100% 不封号”、“绝对不可检测”或营销夸张词；严格区分 `Implemented` / `Automated Verified` / `Live Verified`，不编造未实测结果。

## 打包、数据目录与自动更新
- **Windows 分发与数据目录分流**: `electron-builder.yml` 同时产出 NSIS `Setup.exe` 与便携 `.zip`。`portableUserData.ts` 仅在 Windows 打包态、程序目录无 `Uninstall*.exe` 且 `<exeDir>\data` 可写时，于 `app.requestSingleInstanceLock()` 与 `app.whenReady()` 前将 `userData` 与 `sessionData` 重定向至 `<exeDir>\data`；Setup 安装版、开发态（`!app.isPackaged`）及 macOS 保持系统默认 `userData`。
- **依赖分层与 `app.asar` 体积控制**: 仅在 `src/renderer/` 使用并由 Vite 打包进 `out/renderer/` 的前端库（如 `vue`、`pinia`、`lucide-vue-next` 及后续 UI/图标/工具库）必须装入 `devDependencies`（`pnpm add -D`），严禁放入 `dependencies`（否则 `electron-builder` 会将整套 `node_modules` 重复打入 `app.asar` 导致体积剧增）；`dependencies` 仅保留主进程运行期 `require()` 所需的最小依赖（当前仅 `electron-updater`），增删依赖后须同步更新 `pnpm-lock.yaml`。
- **自动更新克制与退出协调**: `updaterManager.ts` 严禁开启 `autoDownload` 或 `autoInstallOnAppQuit`；发现新版本与重启安装必须由用户确认（支持“暂不更新”与“跳过此版本”），提示仅走独立自绘更新窗口（或回退原生对话框）与外壳工具栏/设置页（严禁遮挡或隐藏 `gameView`）。`electron-builder.yml` 各打包目标须显式配置无空格连字符 `artifactName`，避免 GitHub 上传将空格转为 `.` 后与 `latest*.yml` 脱节导致 404；`quitAndInstall` 前须先执行 `shutdown({ keepUpdaterAlive: true })` 释放 `engineManager` (`Chrome.exe`) 文件锁并置位 `isQuitting` 与 `isInstallingUpdate`，防止 `before-quit` 中的 `app.exit(0)` 或 `window-all-closed` 在安装器拉起前提前退出进程。
- **更新测试隔离**: 本地模拟升级仅通过环境变量 `GBF_UPDATE_FEED_URL` 指向临时静态服务验证，严禁将测试 URL 或私有仓库 `GH_TOKEN` 硬编码进源码或 `electron-builder.yml`。

## 测试、校验与提交规范
- **测试诚信**: 严禁删改、跳过或放宽测试断言来迁就错误实现；修改前先通读真实源码再最小改动。
- **配置持久化**：`userData` 下自有 JSON（`profiles.json`、`layout.json`、`dock-state.json`、`bookmarks.json`、`gestures.json`、`floating-ball.json`、`app-settings.json`、`tarou-host.json`、`userscripts-host.json`、`custom-extensions-host.json`、`managed-proxy.json`）的写入必须走 `atomicFile.ts` 的 `writeJsonAtomicSync` / `AtomicJsonWriter`；读取必须走 `readJsonFileWithQuarantine`。损坏文件先改名为 `<name>.corrupt-<时间戳>` 再回落默认值；**改名失败时该路径会被冻结，本次会话内任何 atomic 写入都会抛 `StorageReadOnlyError` 而拒绝执行**（唯一豁免：用户显式触发的导入/重置可传 `{ force: true }`）。严禁用裸 `fs.writeFileSync` 覆盖用户配置，也严禁隔离 `engine/config.json` 等 Go 引擎自有文件。
- **Windows PowerShell 5.1 校验**（无 `&&`，用 `$LASTEXITCODE` 串联）:
  `pnpm lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; pnpm build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`
  涉及持久化改动时改跑 `pnpm test:coverage`（`vitest.config.mts` 已设 statements/branches/functions/lines ≥ 55% 门槛）。
  改动 `gamePreload.ts` / 视图裁切 / 扩展宿主时，须补跑带 `timeout` 的 `spawnSync` 无头 Electron 探针（不留后台进程）；若联动改动 `go-Accelerator`，在 `engine/` 补跑 `go test -count=1 ./...` 与 `go vet ./...`。
- **登录回归（人工，必做）**: 单元测试无法覆盖真实 Mobage 登录。凡升级 Electron/Chromium，或改动登录、Cookie 清洗、权限、代理相关代码，必须按 `docs/login-regression.md` 让用户手动回归至少「正常登录 + 切换账号」两项，并在汇报中明确写出回归结果；未回归前不得宣称登录已修复。禁止用合成输入或脚本代替（P0 零自动化）。
- **Commit 与汇报**: Git Commit（Title + Body）100% 英文 Conventional Commits（禁止中文）；用户汇报、Release Notes 与本规范保持客观严谨中文并 `git diff` 自检。
