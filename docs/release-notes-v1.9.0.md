> **升级提示（Windows 安装版缓存路径）**：使用默认目录或独立缓存目录的用户可直接正常升级。由于 Windows 安装版覆盖安装历来会清理安装目录，近期排查发现极少数用户此前手动将缓存设在了安装目录内（如 `D:\GBF Accelerator Browser`），因此本版已新增目录防护、更新提醒与一键迁移。若您此前刚好将缓存放在安装目录内，本次从旧版升级前请先手动移出：
>
> 1. 完全退出浏览器；
> 2. 将缓存项（`assets` / `assets_en` / `assets_jp`、`hosts`、`.gbf_cache`、`.gbf_meta_index.v1`，或自建缓存子目录）剪切到独立目录（如 `D:\GBF-Cache`），**勿动** `*.exe`、`resources`、`locales` 等程序文件；
> 3. 更新后打开浏览器，在「加速 → 静态资源缓存与维护」重新选择新目录。
>
> （便携版 `.zip` 用户只要未放进 `resources` / `locales` 或更新临时目录，不受影响。）

## 更新内容

- **悬浮层架构合并与内存/GPU 降耗**：将侧边书签、悬浮球与鼠标手势合并为单个共享悬浮层，每个游戏窗（含伴随窗）的悬浮层渲染进程与透明合成窗由 3 个减至 1 个，空闲时自动释放高分屏画布，降低多窗与长时间运行的内存及 GPU 合成开销；修复 macOS 最小化误弹与 Windows 静止指针点击穿透问题。
- **托管模式直开完整控制台与内置引擎升级**：内置托管引擎现可在「加速」页直开完整版 GBF-Accelerator Web 控制台（无需另开独立版，即可使用高级配置与 Android 加速补丁等功能），关键选项受宿主保护且切回自动同步；内置 Go 核心同步至 `v2.7.0`（产物收纳至应用数据目录，优化局域网 IP 缓存、并发探测与 Steam 证书预热）。
- **顶部书签栏折叠与溢出弹窗**：默认启用「自动折叠」（超出项收进 `>>`，可切回「横向滚动」），收紧间距并补齐菜单图标；重做 `>>` 与文件夹弹窗，支持中键 / `Ctrl+左键`（macOS `Cmd+左键`）在伴随窗打开、右键菜单不收起及菜单内拖拽排序。
- **侧边悬浮书签尺寸与角标开关**：自定义尺寸放宽至宽 `16–240px`、高 `10–96px`（字号 `6–32px`）；新增「侧边悬浮书签显示快捷键」开关，隐藏角标但不影响快捷键触发。
- **缓存目录安全防护与一键迁移**：禁止将缓存设在 Windows 安装目录或便携版受管目录，校验实际读写权限并在更新可能清空缓存时二次确认；支持白名单安全迁移缓存（同盘快移、跨盘可取消、失败回滚，不触碰程序文件）。
- **启动与代理热路径提速**：启动期并行解析系统代理并预建 GBF 入口与 CDN 连接，减少聚焦重复探测与桌面会话冗余钩子，优化证书指纹缓存。
- **诊断增强与检查元素修复**：调试模式新增卡顿/帧停滞探针、伴随窗无响应追踪与冻结进程快照（关闭零开销）；右键「检查元素」改为先开独立 DevTools 窗口，避免挤压游戏宽度或在 macOS 裁切下异常。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.9.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.9.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.9.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

> **Upgrade Note (Windows Installer Cache Path)**: Users on the default or a separate cache folder can update normally. Because the Windows installer has always cleared its install directory during upgrades, a small number of users who previously placed their cache inside it (e.g. `D:\GBF Accelerator Browser`) could lose cached files—this release adds path guards, pre-update warnings, and one-click migration to prevent that going forward. If your cache is currently inside the install folder, move it out once before upgrading from an older version:
>
> 1. Quit the browser completely;
> 2. Move only the cache entries (`assets` / `assets_en` / `assets_jp`, `hosts`, `.gbf_cache`, `.gbf_meta_index.v1`, or your custom cache subfolder) to a separate folder (e.g. `D:\GBF-Cache`) — **do not touch** `*.exe`, `resources`, or `locales`;
> 3. After updating, re-select the new folder under **Boost → Asset Cache & Maintenance**.
>
> (Portable `.zip` users are unaffected unless the cache is inside `resources`, `locales`, or temporary update directories.)

- **Shared Overlay Architecture & Lower Memory/GPU Overhead**: Merged side bookmarks, floating balls, and mouse gestures into a single shared overlay, cutting overlay renderer processes and transparent compositing windows from 3 to 1 per game window (including companion windows) with idle HiDPI canvas release to reduce memory and GPU overhead; also fixed macOS minimize/hide leaks and Windows stationary-cursor click-through resync.
- **Managed Web Console & Bundled Engine Update**: Open the full GBF-Accelerator Web Console directly from **Boost** with the built-in engine (access advanced controls and tools like Android Patcher without a standalone instance), with host-guarded ports/system options and auto-refresh on return; bundled Go core updated to `v2.7.0` (app-data output routing, LAN IP caching, concurrent upstream probing, and Steam cert prewarming).
- **Top Bookmark Bar Folding & Overflow Popup**: Added default `Collapse` overflow mode (with a `Scroll` fallback), tighter spacing, and vector menu icons; rebuilt the `>>` and folder popup with middle/`Ctrl`/`Cmd`+click companion open, non-dismissing right-click menus, and drag-to-reorder.
- **Floating Bookmark Bounds & Badge Toggle**: Widened custom tag bounds to `16–240px` × `10–96px` (`6–32px` font) and added a toggle to hide corner shortcut badges without disabling shortcuts.
- **Cache Directory Guards & One-Click Migration**: Blocked unsafe Windows install/portable-managed paths with read/write checks and destructive-update confirmation; added whitelisted cache migration (atomic same-drive move, cancellable cross-drive copy, rollback on failure).
- **Startup & Proxy Hot-Path Speedups**: Parallelized startup proxy resolution, added local MITM preconnect for GBF entry and CDN shards, trimmed redundant probes/hooks, and tightened certificate caching.
- **Diagnostics & Inspect Fixes**: Added opt-in event-loop/compositor stall probes, companion unresponsive tracking, and freeze snapshots (zero overhead when off); opened DevTools detached before Inspect to prevent layout shrinking or macOS clipping issues.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.8.0...v1.9.0
