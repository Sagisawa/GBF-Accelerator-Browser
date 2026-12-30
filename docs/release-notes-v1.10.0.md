## 更新内容

- **悬浮球自定义图片、动图与大尺寸**：支持独立调节尺寸（`24–200px`）与贴边半隐藏收起；除 23 款矢量图标与文字 / Emoji 外，支持上传本地图片（内置裁切）及动画 GIF（顶栏自动静帧缓存），长按进度环可贴合透明图轮廓。
- **悬浮球右键快捷键与书签自定义图标**：悬浮球支持单独绑定「右键单击」一键跳转，开启鼠标手势时自动共存并保留 `Shift+右键` 原生菜单；GBF 游戏内书签现支持自定义矢量图标。
- **浏览器缓存联动与强制刷新**：清理、修复或迁移加速缓存后自动同步清理游戏分区浏览器缓存（不影响登录态）；新增跨窗口与扩展侧栏的「强制刷新」（`Ctrl+Shift+R` / `Cmd+Shift+R` 或 `Shift+点击` 刷新按钮）。
- **游戏缩放 `5%` 步进与百分比直输**：全入口游戏缩放统一为 `5%` 步进，主窗口设置新增 `50%–200%`（`1%` 精度）数字输入框与一键重置。
- **沉浸模式热区对齐与自动隐藏延迟**：顶部悬停热区默认对齐主游戏区域（展开内嵌面板可切回整窗居中），并支持自定义顶栏自动隐藏延迟（`0–3000ms`）。
- **GPU 渲染体检与本地崩溃转储**：一键体检新增第 6 项「GPU 硬件渲染」检测，便于排查软解回退与异常重启；打包版默认启用纯本地崩溃转储（绝不上传、自动轮转）与异常摘要记录，方便定位闪退。
- **运行时与内置加速核心升级**：Electron 升级至 `45.8.3`（Chromium 156），内置 Go 加速核心同步至 `308b887`（支持直连自定义 DNS 解析与损坏缓存校验修复）。
- **后台降耗与稳定性优化**：非游戏外部伴随窗与纯界面面板保持标准后台节流、移除透明浮层无效模糊渲染并按需启停扩展心跳，降低长时间挂机占用并加固配置存储稳定性。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.10.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.10.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.10.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Floating Ball Images, GIFs & Larger Sizes**: Resize each ball from `24–200px` with edge tucking; alongside 23 vector icons and text/emoji badges, upload cropped local images or animated GIFs (cached as static frames in the toolbar), with contour-tracing long-press progress rings for transparent PNGs.
- **Right-Click Floating Ball Shortcut & Bookmark Icons**: Optionally bind bare right-click to jump with floating balls (coexists with mouse gestures; `Shift+Right-Click` keeps the native menu), and set custom vector icons for in-game GBF bookmarks.
- **Browser Cache Sync & Hard Reload**: Automatically clears game-partition Chromium HTTP cache (preserving logins) after accelerator cache maintenance or folder moves; added **Hard Reload** across windows and side panels (`Ctrl+Shift+R` / `Cmd+Shift+R` or `Shift+Click` Reload).
- **5% Game Zoom & Direct Input**: Unified zoom stepping to `5%` across all entry points and added a `50%–200%` (`1%` precision) percentage input with one-click reset.
- **Immersive Hotzone & Auto-Hide Delay**: Aligned the top hover hotzone to the main game column by default (switchable to full window when the inline panel is open) and added configurable auto-hide delay (`0–3000ms`).
- **GPU Health Check & Local Crash Dumps**: Added a 6th health-check item for GPU hardware rendering and enabled local-only rotating crash dumps (never uploaded) with passive crash summaries in packaged builds.
- **Runtime & Bundled Engine Upgrades**: Upgraded Electron to `45.8.3` (Chromium 156) and bundled Go core to `308b887` (optional custom DNS resolver for direct connections and corrupted cache repair).
- **Lower Background Overhead & Stability**: Kept standard background throttling on non-game companion tabs and UI-only tool panel shells, removed no-op overlay blur, started extension bridge heartbeats on demand, and hardened settings storage.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.9.0...v1.10.0
