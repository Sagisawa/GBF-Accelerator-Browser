## 更新内容

- **Windows 便携版与 macOS 增量更新**：本次从旧版升级至 `v1.11.0` 仍需全量更新；自本版起，后续版本升级将支持按变更层增量下载并在本地复用重组（保留 `data` 与账号设置，macOS 需置于「应用程序」等可写目录，异常自动回退完整包）。
- **一键反馈与脱敏诊断导出**：「设置 → 更新与数据」新增「问题反馈与交流」（顶栏同步加「反馈」入口），支持预填环境提交 GitHub Issue、导出脱敏诊断 JSON（内置集成 Debug 开关）及邮箱 / QQ / NGA 联系。
- **Mobage Google 登录提示**：被动识别 Mobage 发起的 Google 登录流程，在顶部给出非阻塞提示与改用「邮箱 + 密码」登录的 3 步指引。
- **Windows 10 透明浮层修复与兼容模式**：修复 Win10 等环境下书签、悬浮球黑屏与屏闪问题；「设置 → 实验与扩展」新增「透明浮层渲染兼容（Windows）」开关（Win10 默认开启、Win11 默认关闭且可按需切换，更改后需重启）。
- **Debug 诊断窗口三语化**：独立 Debug 诊断窗口支持简中 / 英文 / 日文实时切换，并新增一键「去 GitHub 报 Bug」按钮。
- **内置加速核心与稳定性修复**：内置 Go 核心同步至 `c0225ca`（Go 升级至 `1.27.5`，含并发、证书与缓存加固）；修复 macOS 弹窗遮挡误关侧栏问题，加固共享调试会话与退出并发稳定性。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.11.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.11.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.11.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Incremental Updates (Windows Portable & macOS)**: Updating from an older version to `v1.11.0` still performs a full update; starting from `v1.11.0`, future updates download only changed layers and rebuild locally (preserving your `data` folder, accounts, and settings; requires a writable app folder such as `Applications` on macOS, with automatic fallback to full packages).
- **One-Click Feedback & Redacted Diagnostics**: Added **Feedback & Support** under **Settings → Updates & Data** (plus a **Feedback** hero button) with prefilled GitHub Issue links, redacted diagnostics JSON export (with an integrated Debug Mode toggle), and email / community contacts.
- **Mobage Google Sign-In Hint**: Passively shows a non-blocking banner during Mobage Google sign-in flows with a 3-step guide to switch to Mobage email + password.
- **Windows 10 Transparent Overlay Fixes & Compat Mode**: Fixed bookmark/floating-ball blackouts and flicker (primarily on Windows 10); added a **Transparent Overlay Compatibility** toggle under **Settings → Labs & Add-ons** (on by default on Windows 10, off by default on Windows 11, restart required).
- **Trilingual Debug Diagnostics Window**: Localized the diagnostics window across Chinese, English, and Japanese with live language switching and a direct **Report Bug on GitHub** button.
- **Engine & Stability Improvements**: Updated the bundled Go core to `c0225ca` (Go `1.27.5` toolchain upgrade plus concurrency, cert, and cache hardening), fixed macOS occlusion events closing side-panel popups, and hardened shared debugger and shutdown concurrency.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.10.0...v1.11.0
