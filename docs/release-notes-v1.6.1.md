> 本版本为针对多屏/混合 DPI 窗口吸附问题的维护更新（#10）。已更新至 `v1.6.0` 的单屏用户若无此困扰可按需更新；从 `v1.5.0` 及更早版本升级的用户，本版已完整包含 `v1.6.0` 的全部更新。

## v1.6.1 更新内容

- **多屏与混合 DPI 窗口吸附修复（#10）**：禁止伴随窗与独立功能面板跨显示器缝隙吸附到另一块屏的主窗口；目标侧剩余空间不足导致严重遮挡时避免叠放并优先翻转到对侧；修复跨屏混合 DPI 拖拽及页面加载期间副窗回弹吸回的问题。
- **新增「拖动时自动吸附窗口」开关**：可在「设置 → 窗口行为」中关闭拖动自动吸附（适配 PowerToys FancyZones 等第三方分屏工具）。关闭后拖动副窗会立即解除吸附、新建副窗默认自由放置，仍可在窗口菜单中手动吸附。

## 包含的 v1.6.0 主要更新（供 v1.5.0 及更早版本升级参考）

- **下拉式地址栏与顶部书签栏**：顶栏可下拉展开独立地址栏和顶部书签栏，支持自定义编排与拖拽排序。
- **外站伴随窗多标签与网页标题/图标**：外站伴随窗支持轻量多标签浏览（最多 12 个）并显示真实网页标题与站点图标。
- **全局置顶快捷键与 macOS 触控板手势**：各窗口新增 `Alt+T`（macOS `Cmd+T`）一键置顶，macOS 支持按住 `Option` / `Control` 触控板滑动触发手势。
- **双平台停靠、内核升级与协议变更**：升级至 Electron 45.8.2（Chromium 156），优化双平台停靠/分屏、视口裁切、便携版更新与待机开销；自 `v1.6.0` 起开源协议切换为 AGPL-3.0。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.6.1.exe`（安装版）/ `GBF-Accelerator-Browser-1.6.1-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.6.1-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

> Maintenance release for multi-monitor / mixed-DPI window docking (#10). Single-monitor users already on `v1.6.0` can update as needed; users upgrading from `v1.5.0` or earlier receive all `v1.6.0` updates as well.

### v1.6.1 Changes

- **Multi-Monitor & Mixed-DPI Window Docking Fixes (#10)**: Prevented companion windows and detached panels from auto-snapping across monitor seams onto a main window on another display, blocked severe overlap onto the main window by flipping to the opposite side when space allows, and fixed windows snapping back during mixed-DPI drags or companion page loads.
- **Drag Auto-Snap Toggle**: Added "Auto-snap windows when dragging" under Settings → Window Behavior for compatibility with tiling tools such as PowerToys FancyZones. When disabled, dragging immediately detaches child windows and newly opened windows default to undocked while manual menu docking remains available.

### Included from v1.6.0 (for users upgrading from v1.5.0 or earlier)

- **Pull-Down Address & Top Bookmark Bars**: Dedicated expandable address bar and customizable top bookmark bar with drag-to-reorder.
- **Multi-Tab External Companion Windows**: Up to 12 lightweight tabs with real page titles and cached favicons for external sites.
- **Always-on-Top Shortcut & macOS Trackpad Gestures**: Added `Alt+T` (`Cmd+T` on macOS) across windows and `Option`/`Control` trackpad glide gestures on macOS.
- **Electron 45.8.2, Docking & License**: Upgraded to Electron 45.8.2 (Chromium 156), improved Windows/macOS docking, tiling, viewport clipping, portable updates, and idle overhead; license switched to AGPL-3.0 starting with `v1.6.0`.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.6.0...v1.6.1
