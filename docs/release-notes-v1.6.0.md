## 更新内容

- **下拉式地址栏与顶部书签栏**：顶栏可下拉展开独立地址栏和顶部书签栏，支持自定义编排、拖拽排序与上下顺序调整，导入旧版侧边书签时自动保留顶部栏定制。
- **外站伴随窗多标签与网页标题/图标**：外站伴随窗支持轻量多标签浏览（最多 12 个）并显示真实网页标题和站点图标，游戏伴随窗保持单行紧凑。
- **全局置顶快捷键与 macOS 触控板手势**：各窗口新增 `Alt+T`（macOS `Cmd+T`）一键置顶；macOS 支持按住 `Option` / `Control` 在触控板滑动触发手势。
- **双平台停靠、分屏与视口优化**：Windows 改用原生分屏检测与精确停靠，macOS 停靠子窗锁步跟随并适配原生平铺；修复维护页展宽与非游戏页误裁切。
- **界面与性能打磨**：设置子标签吸顶，加速页新增延迟趋势图与日志筛选，优化 `300px` 窄面板与 Windows 中文字体回落，并降低待机开销。
- **内核升级、更新器与协议变更**：升级至 Electron 45.8.2（Chromium 156），修复便携版更新与 GitHub 限流回退，加固扩展与 IPC 安全；本版起开源协议切换为 AGPL-3.0。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.6.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.6.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.6.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Pull-Down Address & Top Bookmark Bars**: Drag or double-click the top handle to expand dedicated Address and Top Bookmark bars with custom curation, drag-to-reorder, and row ordering, while preserving top-bar items on legacy side-bookmark imports.
- **Multi-Tab External Companion Windows**: External companion windows now support up to 12 lightweight tabs with real page titles and cached site favicons, while game companion windows stay single-row.
- **Always-on-Top Shortcut & macOS Trackpad Gestures**: Added `Alt+T` (`Cmd+T` on macOS) across windows for always-on-top, and `Option`/`Control` trackpad glide gestures on macOS.
- **Docking, Window Tiling & Viewport Fixes**: Improved Windows native Snap detection and precise docking, macOS lockstep child-window docking and native Window Tiling, and fixed maintenance-page width flashes and non-game page clipping.
- **UI & Runtime Polish**: Added sticky Settings sub-tabs, latency sparkline and log filtering, `300px` narrow panel and Windows CJK font fixes, and lower idle overhead.
- **Electron Upgrade, Updater & License**: Upgraded to Electron 45.8.2 (Chromium 156), fixed portable updates and GitHub rate-limit fallbacks, hardened extension/IPC security, and switched the license to AGPL-3.0 starting with `v1.6.0`.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.5.0...v1.6.0
