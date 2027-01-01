## 更新内容

- **修复 Windows 透明浮层导致的 GPU 渲染回退**：修复开启「透明浮层渲染兼容（Windows）」（Windows 10 默认开启、Windows 11 可手动开启）后，弹出扩展桌面通知或开启「主窗口始终置顶」时，整进程回退为软件渲染且重启前无法恢复的问题。
- **新游戏伴随窗默认声音设置**：多窗设置新增「新游戏伴随窗声音」（跟随主窗 / 默认静音 / 默认有声，默认跟随主窗），仅影响新打开的游戏伴随窗；同时修复老板键期间新开伴随窗或标签页恢复后静音状态异常的问题。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.11.1.exe`（安装版）/ `GBF-Accelerator-Browser-1.11.1-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.11.1-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Fixed Windows GPU Software Fallback with Transparent Overlays**: Fixed an Electron 45.8.3 / Chromium 156 issue where, with Transparent Overlay Compatibility enabled (on by default on Windows 10, optional on Windows 11), extension desktop notifications or main-window Always on Top degraded the entire process to software compositing until restart.
- **New Game Companion Audio Setting**: Added **New Game Companion Audio** (**Follow Main** / **Start Muted** / **Start Unmuted**, default **Follow Main**) for newly opened game companion windows, and preserved initial mute state for windows/tabs opened while Boss Key is active.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.11.0...v1.11.1
