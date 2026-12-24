# P0 安全与零侵入显式授权例外细则

本文档承载 `AGENTS.md` 中 P0「主世界 DOM/CSS/全局零篡改」与「标准 Chrome 会话」各项显式授权例外的完整技术约束与门禁边界。修改下列任一能力前必先通读对应章节，严禁突破门禁范围。

---

## ① 关闭展开动画 & GREE 隐藏根经典滚动条

- **关闭展开动画（模拟旧版 Chrome）**：功能面板「设置」页开关默认关闭；仅当用户主动开启时，允许通过 `webContents.insertCSS(..., { cssOrigin: 'user' })` 对 GBF 游戏域注入纯 CSS 过渡缩时规则。
- **GREE 移动 SP 入口根经典滚动条隐藏**：仅当账号显式启用 `gree` 移动 SP 入口时，允许对该 `gree` 视图的 GBF 游戏域通过 `webContents.insertCSS(..., { cssOrigin: 'user' })` 隐藏根经典滚动条（`html, body { scrollbar-width: none }`），避免 ~15px 经典滚动条占用 `clientWidth` 导致 SP 页面横向溢出出现双滚动条。
- **红线**：以上均严禁注入 DOM `<style>` 节点或任何 JS；GREE 滚动条样式绝不影响 `web` / `steam` 分区。

---

## ② 实验性本地用户脚本（`.user.js`）与游戏域剪贴板权限

- **主开关**：功能面板「设置」页开关默认关闭；仅当用户二次确认风险后启用。
- **加载方式与作用域**：由宿主从用户自选本地 `.user.js` 或用户确认填入的 HTTPS 脚本直链动态生成只读 MV3 扩展，并通过 `session.extensions.loadExtension` 挂载；作用域严格限定为 GBF 游戏域并排除认证/支付域名，不内置任何第三方脚本源码（UI 仅提供可选的社区示例直链一键填入，不承诺适配或维护），且不改动 `gamePreload.ts`。
- **剪贴板子开关（`clipboardReadEnabled`）**：默认关闭；仅当用户主动开启、本地用户脚本已启用且当前主框架为已启用脚本命中的 GBF `https` 游戏域时，`gameSession.ts` 才放行 `clipboard-read` 与 `clipboard-sanitized-write`（其余权限及认证/嵌入子框继续默认拒绝）。

---

## ③ 内置点击救援码输入框自动粘贴（`raidIdAutoPasteEnabled`）

- **路由与触发条件**：默认开启且可在设置页关闭；严格限定为 GBF 3 个游戏域上的 `#quest/assist_entry_id` 路由。仅在真实硬件左键点击/聚焦空文本输入框时，由只读隔离世界向主进程上报无载荷信号。
- **主进程复核与原生粘贴**：主进程复核页面 URL 并实时校验剪贴板为单个 8 位字母数字救援码后，仅执行 Chromium 原生编辑命令 `webContents.paste()`（若为含首尾空白的纯文本救援码则先 `trim` 写回再执行原生 `paste()`；若剪贴板含富文本/图片等非纯文本格式则回退 `insertText`）。
- **红线**：全程零 DOM 修改、零 `sendInputEvent` / CDP 合成输入，严禁自动点击「参戦」按钮。

---

## ④ 实验性自定义已解压扩展与宿主 `chrome.scripting` 门禁

- **主开关与 Fail-Closed 门禁**：功能面板「设置」页开关默认关闭；仅当用户二次确认风险后启用。开启开关必须由渲染层显式携带风险确认（`riskAcknowledged`），主进程写入 `custom-extensions-host.json` 的 `riskAcknowledgedAt` 后才生效；落盘配置为 `masterEnabled: true` 但缺少该时间戳时一律 fail closed（按未开启处理）。关闭总开关后立即卸载全部自定义扩展。
- **只读暂存与隔离**：由宿主以只读方式将用户自选本地已解压 Chrome 扩展暂存到 `<profileDataDir>/custom-extensions-staged/<id>`，并通过 `session.extensions.loadExtension` 按账号分区挂载，不修改用户源扩展目录（移除/重置/删号前必经 `cleanStagedDirectorySafely` 解绑 Junction），不改动 `gamePreload.ts`，与 Tarou 共享 `ExtensionRegistry` / `ExtensionHostBridge` 且彼此隔离。
- **宿主 `chrome.scripting` 通用执行器**：`chrome.scripting.executeScript` / `insertCSS` / `removeCSS` 统一由宿主通用执行器落地（`extensionHostBridge.executeScriptingInjection` / `executeScriptingInsertCss` / `executeScriptingRemoveCss`，三者共用 `resolveGatedScriptingTarget`；垫片 `electron_shim.js` 只负责把 `func` 序列化为源码），扩展自身永不直接获得注入通道：
  - 仅当扩展 manifest 声明了匹配目标页的 `host_permissions` / `<all_urls>`，或声明 `activeTab` 且用户本次主动调用（点击图标 / 打开弹窗，跨文档 `did-navigate` 即失效）时才允许执行；
  - `world` 支持 `ISOLATED`（按扩展分配 `1–998` 稳定世界 ID）与 `MAIN`；`allFrames` / 非 `0` `frameIds` 一律显式拒绝；
  - `files` 注入限定在暂存目录内并做路径穿越校验；
  - `insertCSS` 按文本记录 Electron 返回的 key 供 `removeCSS` 精确撤销（每扩展上限 `64` 条）；
  - Tarou 兼容配置固定 `allowGenericScriptingApi: false`，保持既有「仅播提示音、不执行」行为。

---

## ⑤ 内置 GREE 触摸适配（`maxTouchPoints=0`、`LayoutState.greeTouchEmulation`）与后台焦点仿真（`LayoutState.greeFocusEmulation`）

- **按视图 `maxTouchPoints=0` 参数**：实现于 `src/main/mobileTouchEmulation.ts`（`buildGameViewAdditionalArguments`），仅在创建 `gree` 游戏视图（主视图 `gameViewController.ts` 与 `windowKind === 'game'` 副号窗口 `companionWindow.ts`）时传入 `webPreferences.additionalArguments: ['--blink-settings=maxTouchPoints=0']`，保持与标准 Mac / 无触控 Windows 一致，使 GBF 官方 `util/touch` 转换器正常生效、全程保持原生鼠标箭头且零 JS/DOM 注入。外部副号窗口与 `web` / `steam` 视图严禁传入；该参数仅在视图创建时生效，运行中热切入口需重启窗口或临时切到 CDP 兜底模式。后续升级 Electron 时须复测此 Chromium 内部参数行为。
- **模块与入口限制**：可选 CDP 触摸仿真实现于 `src/main/mobileTouchEmulation.ts`，仅 `gree` 入口在设置页「常规」可见；`web` / `steam` 分区严禁下发任何 `Emulation.*`。提供三档模式（`GreeTouchEmulationMode`: `'off' | 'auto' | 'always'`，默认 `'off'`，旧版本升级后一次性迁移至 `'off'`（`greeTouchOffDefaultMigrated`）并持久化用户后续修改，兼容读取旧版持久化布尔值 `true -> 'always'`、`false -> 'off'`）。
- **触发范围**：
  - `'off'`（默认）：完全关闭 CDP 触摸仿真，依靠按视图 `--blink-settings=maxTouchPoints=0` 保持系统原生鼠标，不下发任何 `Emulation.*`。
  - `'auto'`：当 `isMobileGameEntry(entry) === true` 且目标 URL 命中 `src/main/mobileTouchEmulation.ts` 中 `TOUCH_ONLY_SURFACES` 收录的已知 createjs canvas 演出/互动路由（抽卡、转盘、结算、解放/觉醒/LB/转职、转世/散步、登录奖励、活动演出与主线地图等，排除日常纯 DOM 页面）时启用，其余页面保持系统原生光标。
  - `'always'`：当 `isMobileGameEntry(entry) === true` 且目标 URL 位于 GBF 游戏域（`isGBFGameApiHost`）且排除认证路由（`#authentication` 及其子路径/查询）时常驻生效，统一使用 Chromium 原生触摸圆圈光标，兜底覆盖多指操作或未来强制校验 `isTrusted` / `TouchEvent` 的页面；非 GBF 域名（如 `link.gree.net` / `gree.net` / 外部网页）及 `#authentication` 不启用。
- **CDP 行为与生命周期**：允许 attach 调试器并仅下发 `Emulation.setTouchEmulationEnabled`（`maxTouchPoints: 5`）与 `Emulation.setEmitTouchEventsForMouse`（`configuration: 'desktop'`，保留原生鼠标事件不替换）。整页跳转或刷新离开目标范围后撤销 overrides，同文档 hash 导航只允许开启、不允许关闭（防止已按触摸绑定监听的文档中途丢事件不可点）。
- **调试器共享与双视图协同**：严禁 detach 会话（`ExtensionHostBridge` 共用同一调试器做 `Network.enable`，detach 会静默中断扩展流量）；该行为只改变鼠标输入的派发形态、不注入合成输入，仍严禁 `Input.dispatch*` / `sendInputEvent` / 脚本点击。主视图与每个副号窗口各自持有一个控制器（`gameViewController` / `companionWindow`），同一模式同时约束两者；副号窗口在设置变更或入口切换时统一重算，关闭/降级导致当前文档撤销仿真时仅在设置变更或导入布局路径重载该窗口（入口切换已由 UA 同步负责导航，避免二次重载打断在途跳转）。控制器内部对 `apply` / `release` 的 CDP 命令做单链串行，并在每次 `sync` 时校验调试器仍处于 attach 状态，被外部 detach 后自动重挂。
- **GREE 后台焦点仿真（`LayoutState.greeFocusEmulation`）**：实现于 `src/main/mobileFocusEmulation.ts`，仅 `gree` 入口在设置页「常规」可见，默认开启（`true`，无升级迁移；用户已于真实 `gree` 账号实测通过后调整为默认开启，用户可随时关闭并持久化 `false`），不影响 `web` / `steam` 分区或老板键静音（浏览器级 `setAudioMuted`）。仅当 `isMobileGameEntry(entry) === true` 且目标 URL 位于 `isGBFGameApiHost` 并排除 `#authentication*`（复用 `isGreeEmulationBaseGameUrl`）时，在共享 CDP `1.3` 会话上仅下发 `Emulation.setFocusEmulationEnabled`（`{ enabled: true }` / `{ enabled: false }`），零主世界 JS/DOM/CSS 注入，不修改 `gamePreload.ts`，绝不 `detach` 调试器，且与 `greeTouchEmulation` 共同保护 `ExtensionHostBridge` 的 `canDetachDebugger`；与触摸仿真不同，同文档 hash 导航允许关闭（进入 `#authentication*` 即撤销），开关切换无需刷新页面。开启期间页面 `blur` / `visibilitychange` 被抑制，依赖它们的输入框/菜单/省电逻辑可能受影响，且页面遥测可见焦点状态与窗口实际失焦不一致；开关 DevTools 导致外部 detach 后需待下次导航（含 hash 导航）或重新切换开关才重挂。

---

## ⑥ GREE 移动 SP 入口 User-Agent 例外

- 仅当全局或单账号入口显式设为 `gree` 时，对该账号独立分区在构造/会话层应用保留真实 Electron 内置 Chromium 版本号的标准 Android Mobile Chrome UA（`buildMobileChromeUserAgent`）。
- 在 `gree` 移动模式下，仅对 `https://*.gree.net/*` / `https://*.gree.jp/*` 通过 `onBeforeSendHeaders` 对齐 `User-Agent`，并在 `did-create-window` 向弹窗继承父视图 UA，规避 Electron `window.open` 首跳请求回落桌面 UA 的问题。
- 严禁跨代伪造、随机轮换、JS 指纹 Hook 或影响 `web` / `steam` 分区。
