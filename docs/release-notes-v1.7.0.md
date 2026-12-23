> **升级提示（GREE 移动模式）**：自本版本起，GREE 触摸仿真升级为「常驻开启 / 自动 / 关闭」三档，并默认设为「常驻开启」。首次从旧版升级时，现有配置会被一次性迁移为「常驻开启」（包括此前手动关闭的用户）；升级后再切回「自动」或「关闭」会持久保留，备份导入也会保留备份中的选择。

## 更新内容

- **GREE 三档触摸仿真与手势恢复**：将 GREE 触摸仿真移至「设置 → 常规」，支持「常驻开启 / 自动 / 关闭」三档（「常驻开启」覆盖非认证游戏页并统一使用触摸圆圈光标；「自动」仅覆盖已知 canvas 演出页，排除 `#quest` / `#quest/index` 中心页），同时恢复触摸仿真期间的右键手势与右键菜单。
- **顶栏悬浮球固定**：每个悬浮球现在可独立选择「悬浮窗」或「顶栏」显示模式，主窗与游戏伴随窗顶栏同步生效；保留长按保存、右键菜单、快捷键与溢出折叠，无悬浮窗模式球时不创建悬浮层窗口。
- **内置工具面板字号缩放**：在「外观」设置新增 `90%`–`150%`（步进 `10%`）字号缩放，仅作用于内置工具面板，不影响顶栏、独立弹窗、浮层与游戏画面。
- **中键 / 修饰键在伴随窗打开**：支持在游戏画面、伴随窗、扩展侧栏/弹窗、顶部书签栏及悬浮书签中通过中键或 `Ctrl`+左键（macOS `Cmd`+左键）于同账号伴随窗打开链接与书签；认证/OAuth 弹窗保持原生行为。
- **低不透明度恢复提示**：当有效窗口不透明度低于 `30%`（`25%` 及以下）时，顶部会以 `100%` 可读不透明度弹出提醒，显示恢复快捷键并提供一键恢复按钮（支持悬停暂停自动隐藏）。
- **快捷键统一**：书签与悬浮球快捷键将小键盘 `0`–`9` 与主键盘数字键统一映射，自动兼容迁移旧版 `Num0`–`Num9` 绑定。
- **内嵌侧栏与 GREE / 视口修复**：修复内嵌主侧栏折叠或切页后点击失效的问题；修复 GREE 移动 SP `#quest/assist_entry_id` 救援码输入框（仅限 `.frm-battle-key` 初始 `type="password"`）首击自动粘贴；刷新期间保留预刷新 Mobage 左栏裁切偏移以减少短暂闪现。
- **用户脚本 `@require` UMD 沙箱隔离修复**：带非 `none` `@grant` 的实验性本地用户脚本在执行 `@require` 期间临时遮蔽 `define` / `module` / `exports`（进入脚本主体前恢复），防止 jQuery 等 UMD 依赖向页面 RequireJS 注册模块进而干扰游戏加载（`#11`）；同时保持 `@require` 与脚本主体共享同一块级作用域（`const` / `let` / `class` / `var` 均可见）。
- **Windows 后台保活、穿透光标与停靠修复**：最小化或被遮挡时保持 Windows 游戏视图渲染（禁用原生遮挡节流，并通过隐藏非最小化宿主窗口托管游戏视图，维持 `resizeCount === 0`）；透明浮层改用主进程命中测试 / IPC 转发以避免穿透光标闪烁；加固最小化状态下 Boss Key、停靠子窗同步及恢复边界，防止已关闭的停靠工具面板在主窗恢复时弹回；修复顶栏书签菜单快捷键显示并补齐语义图标；修复悬浮书签同槽位子项遮挡父级书签并隔离主/子列表滚动。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.7.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.7.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.7.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

> **Upgrade Note (GREE Mobile Mode)**: GREE touch emulation is now a 3-mode setting (`Always On` / `Auto` / `Off`) defaulting to `Always On`. Upgrading from an older version promotes existing layouts to `Always On` once (including users who previously disabled it); subsequent changes to `Auto` or `Off` persist across restarts, and imported backups keep their saved choice.

- **3-Mode GREE Touch Emulation & Gestures**: Moved GREE touch emulation to Settings → General with `Always On` (non-auth GBF game pages), `Auto` (known createjs canvas routes, excluding the `#quest` / `#quest/index` hub), and `Off`. Restored right-button mouse gestures and deferred context menus while touch emulation is active.
- **Pin Floating Balls to Top Toolbar**: Each floating ball can now be individually set to `Overlay` or `Toolbar` mode across main and game companion windows, preserving long-press save, context menus, shortcuts, and overflow folding while avoiding creating an overlay window when unused.
- **Tool Panel Font Scaling**: Added a `90%`–`150%` (`10%` step) font scale option scoped strictly to built-in tool panel views without affecting top chrome, dialogs, overlays, or the game view.
- **Open Links & Bookmarks in Companion**: Added middle-click and `Ctrl`/`Cmd`+click opening in same-account companion windows across game views, companion windows, extension side panels/popups, top bookmark bars, and floating bookmarks, while keeping auth/OAuth popups native.
- **Low-Opacity Restore Toast**: Lowering effective window opacity below `30%` now displays a crisp `100%`-opacity reminder toast with the restore shortcut and a clickable restore button (pausing auto-hide on hover).
- **Unified Digit Shortcuts**: Unified `Numpad0`–`Numpad9` with top-row `0`–`9` shortcuts for bookmarks and floating balls, automatically migrating legacy `Num0`–`Num9` bindings.
- **Inline Side-Panel, GREE & Viewport Fixes**: Fixed inline primary side-panel clicks after collapsing or switching tabs, restored first-click raid-ID auto-paste on GREE mobile SP (strictly scoped to initial `type="password"` `.frm-battle-key` inputs), and deferred transient Mobage left-bar drops during page reload.
- **Userscript `@require` UMD Sandbox Fix**: Temporarily shadow `define` / `module` / `exports` while executing cached `@require` dependencies inside non-`none` `@grant` sandboxes (restoring before the script body runs) so UMD libraries such as jQuery do not register into GBF's RequireJS loader and stall page initialization (`#11`), while keeping `@require` and script body in the same lexical block scope.
- **Windows Keep-Alive, Cursor Flicker & Docking Fixes**: Kept Windows game views rendering when minimized or occluded (disabling native occlusion throttling and parking clip views in a hidden non-minimized host window while preserving `resizeCount === 0`), to avoid click-through cursor flicker over the game view via main-process hit-testing / IPC forwarding, hardened minimized Boss Key / dock restore / closed tool-panel suppression, fixed Windows bookmark menu shortcut glyphs with semantic icons, and prevented same-slot child bookmarks from covering parent items while isolating scroll positions.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.6.2...v1.7.0
