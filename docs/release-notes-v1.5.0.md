## 更新内容

- **顶栏地址栏与外站伴随浏览**：支持常驻或 `Alt+D`（macOS `Cmd+D`）唤出地址栏，输入网址、`#hash` 或搜索词；外部网站自动在伴随窗打开，不打断游戏。
- **常用网址收藏与攻略站预设**：支持收藏常用外站（伴随窗点 `☆` 一键保存），内置 GBF Wiki / 灰机 Wiki / GameWith / Kamigame / NGA 一键填入。
- **设置页重组为三标签页**：拆分为「常规」「实验与扩展」「更新与数据」三栏，顶部展示更新横幅并折叠次要开关。
- **扩展通知开关与右下角弹窗优化**：可分别开关「游戏内顶部提醒」与「桌面右下角弹窗」（不影响提示音）；同时让右下角通知卡片更紧凑（收窄宽度与边距、字号不变），并按屏幕高度限制同时显示数量。
- **Win11 贴靠与窄窗置顶**：适配 Win11 贴靠与三栏拖拽以保持核心游戏宽度，`320px` 以上窄窗即可直接显示置顶（Pin）按钮。
- **提示气泡换行与更新检查修复**：顶部提示气泡支持最多 3 行自动换行；修复检查更新在 GitHub API 限流（403/429）或命中缓存时无法及时获取新版的问题，并优化日/英文文案。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.5.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.5.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.5.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Address Bar & Companion External Browsing**: Show an optional toolbar address bar or open it with `Alt+D` (`Cmd+D` on macOS) for URLs, `#hash` routes, and search; external sites auto-open in a companion window.
- **Quick Sites & Guide Presets**: Save favorite sites (one-click `☆` in companion windows) or auto-fill GBF Wiki / Huiji Wiki / GameWith / Kamigame / NGA presets from Settings.
- **Three-Tab Settings Layout**: Reorganized Settings into General, Labs & Add-ons, and Updates & Data with a compact top update banner and collapsible secondary controls.
- **Extension Notification Toggles & Popup Density**: Toggle In-Window Top Toast and Bottom-Right Desktop Popup independently (without affecting sound alerts), made desktop cards more compact (narrower width and tighter padding with readable text preserved), and capped stacked cards by screen height.
- **Win11 Snap & Narrow Pin Button**: Preserved core game width across Win11 Snap Layouts and 3-column divider drags, and kept the Pin button visible down to `320px` width.
- **Multi-Line Toasts & Updater Fixes**: Enabled up to 3-line wrapping for top toasts, added a `github.com/releases/latest` fallback on 403/429 rate limits with `no-cache` checks, and refined Japanese/English copy.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.4.1...v1.5.0
