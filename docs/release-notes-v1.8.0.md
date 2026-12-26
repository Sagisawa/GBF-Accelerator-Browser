## 更新内容

- **自定义顶部栏与菜单图标**：支持增删、排序和调整顶部栏按钮，窄窗自动保留拖动区并将溢出项收进「···」；「···」及子菜单新增矢量图标与账号色点，并修复窄窗地址栏重叠。
- **多账号排序、弹窗新建与静音记忆**：支持拖拽或方向键自由排序账号（首位自动作为启动首选），新建账号改为浮层弹窗；各账号静音状态现可跨重启记住（不与老板键静音冲突）。
- **设置快速搜索与面板整理**：新增 `Ctrl+K`（macOS `Cmd+K`）快速搜索直达设置与常用操作；拆分窗口设置卡片，书签编辑改为浮层抽屉，首次启动引导升级为三步向导。
- **一键网络与加速体检**：加速页新增 5 项健康体检（引擎、证书、代理、缓存目录、扩展）并支持一键修复。
- **内置加速核心与 HTTPS 证书优化**：内置 Go 核心同步至 `bf89448`（含 HTTP/2 截断流复位、上游代理 TLS 校验、直连节点诊断、Windows CA 私钥保护及托管模式等修复），加快启动期本地证书校验，并新增证书信任状态展示、异常自动重试与一键重连恢复。
- **太郎启动时序与提示音修复**：修复启动偶发漏接副本/掉落记录的问题，延迟加载时提供一键刷新提示；修复关闭侧栏后提示音不响及首声被截断的问题。
- **伴随窗高度对齐与窗口修复**：停靠伴随窗自动对齐主窗高度（手动调整后保持当前高度），并修复老板键浮层恢复与分屏恢复边界问题。
- **性能与安装体验优化**：降低待机内存与界面渲染开销、加快无扩展场景启动，Windows 安装程序解压前自动检查目录写入权限。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.8.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.8.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.8.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Customizable Top Toolbar & Menu Icons**: Toggle, reorder, and arrange top-toolbar buttons while narrow windows keep a draggable area and fold overflow items into `···`; added vector icons and account color dots to menus and fixed narrow-toolbar overlap.
- **Account Reordering, Modal Creator & Mute Memory**: Reorder accounts freely via drag or arrow keys (first account launches at startup) with a redesigned modal creator; per-account mute state now persists across restarts without leaking boss-key muting.
- **Quick Search & Panel Polish**: Added `Ctrl+K` (`Cmd+K` on macOS) quick search in the tool panel, split Window settings into focused cards, moved the Bookmarks editor to a floating drawer, and upgraded onboarding to a 3-step wizard.
- **One-Click Network & Accelerator Health Check**: Added a 5-item health check (engine, certificate, proxy, cache folder, extensions) in the Accelerator tab with one-click fixes.
- **Bundled Engine & HTTPS Certificate Improvements**: Updated the bundled Go core to `bf89448` (including HTTP/2 truncated stream reset, upstream proxy TLS verification, direct peer diagnostics, Windows CA private key hardening, and managed sidecar mode), sped up startup certificate pinning, and added clearer in-app trust status, automatic retry, and one-click reconnect recovery.
- **Tarou Startup & Alert Audio Fixes**: Fixed Tarou occasionally missing initial page loads (with a one-click reload toast on late loads), and fixed alert sounds failing when the side panel is closed or clipping on first play.
- **Companion Auto-Height & Window Fixes**: Docked companion windows now automatically match the main window height until manually resized, alongside fixes for Boss Key overlay restoration and snapped-window bounds.
- **Performance & Windows Installer Polish**: Reduced idle memory and UI overhead, sped up startup when extensions are disabled, and added pre-extraction directory write-permission checks to the Windows installer.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.7.1...v1.8.0
