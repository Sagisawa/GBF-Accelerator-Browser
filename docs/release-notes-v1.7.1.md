> **升级提示（GREE 移动模式）**：现已**无需全局圆圈光标**。GREE 触摸仿真默认切回「始终关闭」并恢复原生鼠标，从 `v1.7.0` 升级时会自动迁移一次，后续手动调整会保留。同时，「GREE 后台声音保持」现默认开启（老板键静音仍有效），可随时关闭。

## 更新内容

- **GREE 告别全局圆圈光标**：已定位根因并修复了部分电脑（如带触控屏/数位板）上 GREE 演出页无法用鼠标点击的问题；现默认使用正常鼠标即可直接操作，不再需要开启圆圈光标（「按需切换 / 始终开启」保留兜底）。
- **GREE 后台声音保持**：新增「GREE 后台声音保持」（设置 → 常规，默认开启），失焦、点击黑边或最小化时继续出声，切换无需刷新，不影响老板键静音。
- **岛风 GO / ACGPower 兼容提醒**：代理上游指向 `8099`（岛风 GO）或 `8123`（ACGPower）且开启 TLS 校验时，自动提示并支持一键开启「岛风 Go 兼容模式」。
- **最小化恢复后浮层修复**：修复 Windows 与 macOS 上窗口最小化恢复后，悬浮书签和悬浮球无法触发悬停或出现残影的问题。
- **贴靠窗口与焦点修复**：重启后保留已贴靠窗口的尺寸直到手动调整或重置；改善超高窗口拖拽边界，点击主窗空白侧边边框时自动重新聚焦游戏。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.7.1.exe`（安装版）/ `GBF-Accelerator-Browser-1.7.1-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.7.1-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

> **Upgrade Note (GREE Mobile Mode)**: A global circle cursor is **no longer required**. GREE touch emulation now defaults back to `Off` with the native mouse cursor. Upgrading from `v1.7.0` migrates existing configs once; later changes persist. `GREE Background Audio` is now also enabled by default (boss-key mute still works) and can be turned off anytime.

- **No More Global Circle Cursor in GREE**: Identified the root cause and fixed GREE canvas screens failing to register mouse clicks on some PCs (such as those with touchscreens or drawing tablets); normal mouse clicks now work directly without forcing a circle cursor (`Auto` / `Always On` remain as fallbacks).
- **GREE Background Audio**: Added a default-on `GREE Background Audio` toggle (Settings → General) so audio keeps playing while unfocused, clicking side borders, or minimized; applies without reloading and keeps boss-key mute working.
- **Shimakaze GO / ACGPower Prompt**: Suggests and enables `Shimakaze Go Compatibility` in one click when the active upstream uses port `8099` or `8123` with TLS verification enabled.
- **Overlay Fixes After Minimize/Restore**: Fixed floating bookmarks and floating balls losing hover tracking or leaving ghosts after minimize/restore on Windows and macOS.
- **Snapped Window & Focus Fixes**: Preserved snapped window bounds across restarts until adjusted or reset, relaxed tall-window vertical clamping, and refocused the game view when clicking blank side borders.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.7.0...v1.7.1
