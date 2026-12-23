> **升级提示（GREE 移动模式）**：GREE 触摸仿真升级为「常驻开启 / 自动 / 关闭」三档并默认「常驻开启」。首次从旧版升级时会自动迁移为「常驻开启」，后续手动切回「自动」或「关闭」会持久保留。

## 更新内容

- **内置工具面板字号缩放**：「外观」新增 `90%`–`150%` 字号缩放，仅作用于内置工具面板，不影响顶栏与游戏画面。
- **GREE 三档触摸仿真与手势恢复**：移至「设置 → 常规」，支持「常驻开启 / 自动 / 关闭」三档，并恢复触摸仿真期间的右键手势与右键菜单。
- **顶栏固定悬浮球**：每个悬浮球可独立选择「悬浮窗」或「顶栏」显示，主窗与伴随窗同步生效，保留长按保存、右键菜单、快捷键与溢出折叠。
- **中键 / 修饰键在伴随窗打开**：在游戏页、伴随窗、扩展面板及书签中按中键或 `Ctrl`+左键（macOS `Cmd`+左键），可在同账号伴随窗打开链接与书签。
- **低不透明度恢复提示**：有效窗口不透明度低于 `30%` 时，顶部弹出提醒并提供快捷键提示与一键恢复按钮。
- **数字快捷键统一**：书签与悬浮球快捷键统一映射主键盘与小键盘 `0`–`9`，自动兼容旧版 `Num0`–`Num9` 绑定。
- **Windows 后台保活与窗口修复**：最小化或窗口被挡住时保持游戏正常渲染；修复透明浮层鼠标穿透闪烁，以及已关闭的停靠面板随主窗恢复弹回的问题。
- **侧栏与页面交互修复**：修复内嵌侧栏收起或切页后点不动、GREE 模式首次点击救援码框不自动粘贴，以及刷新时左侧栏短暂闪现的问题。
- **书签显示修复**：修复悬浮书签子项遮挡父级书签并分开滚动，补齐顶栏书签菜单的图标与快捷键显示。
- **用户脚本 `@require` 沙箱修复**：带 `@grant` 的本地用户脚本加载 jQuery 等 UMD `@require` 依赖时临时隔离 `define` / `module` / `exports`，避免干扰游戏页面加载（`#11`）。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.7.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.7.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.7.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

> **Upgrade Note (GREE Mobile Mode)**: GREE touch emulation is now a 3-mode setting (`Always On` / `Auto` / `Off`) defaulting to `Always On`. Upgrading from an older version promotes existing configs to `Always On` once; later changes to `Auto` or `Off` persist.

- **Tool Panel Font Scaling**: Added `90%`–`150%` font scaling in Appearance settings, scoped only to built-in tool panels.
- **3-Mode GREE Touch Emulation & Gestures**: Moved to Settings → General with `Always On` / `Auto` / `Off` modes, restoring right-button mouse gestures and context menus while active.
- **Pin Floating Balls to Top Toolbar**: Each floating ball can now use `Overlay` or `Toolbar` mode across main and companion windows, keeping long-press save, context menus, shortcuts, and overflow folding.
- **Open Links & Bookmarks in Companion**: Middle-click or `Ctrl`/`Cmd`+click links and bookmarks across game views, companion windows, extension panels, and bookmark bars to open them in a same-account companion window.
- **Low-Opacity Restore Toast**: Displays a readable reminder toast with a one-click restore button when effective window opacity drops below `30%`.
- **Unified Digit Shortcuts**: Unified top-row and numpad `0`–`9` bindings for bookmarks and floating balls with automatic migration from `Num0`–`Num9`.
- **Windows Keep-Alive & Window Fixes**: Kept the game view rendering while minimized or covered; fixed click-through cursor flicker over transparent overlays and closed docked panels reopening on window restore.
- **Side-Panel & Page Interaction Fixes**: Fixed inline side-panel clicks stopping after collapsing or switching tabs, restored first-click raid-ID auto-paste in GREE mode, and reduced transient left-bar flicker on page reload.
- **Bookmark Display Fixes**: Prevented child floating bookmarks from covering parent items with independent scrolling, and fixed icons and shortcut labels in the top bookmark menu.
- **Userscript `@require` UMD Sandbox Fix**: Temporarily isolate `define` / `module` / `exports` while running `@require` libraries in non-`none` `@grant` sandboxes so UMD packages like jQuery do not interfere with GBF's page loader (`#11`).

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.6.2...v1.7.0
