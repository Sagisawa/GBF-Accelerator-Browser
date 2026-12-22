## 更新内容

- **内置加速核心升级至 `v2.6.2`**：优化 304 与缓存热路径，减少磁盘重复开盘、写锁竞争与内存抖动，并加固大文件编码一致性校验。
- **窗口不透明度与一键恢复**：新增系统级窗口不透明度调节（`5%`–`100%`），同步覆盖所有窗口与悬浮层，支持「仅在窗口失焦时半透明」；可在设置或顶栏「更多」菜单调节，按 `Ctrl+Shift+O`（macOS `Cmd+Shift+O`）随时恢复 `100%`。
- **悬浮球跳转快捷键**：支持为每个悬浮球绑定键盘快捷键或鼠标中键/侧键，游戏画面聚焦时一键跳转，带书签冲突提示并支持配置导入导出。
- **太郎面板等比放大开关**：太郎设置与面板右键菜单新增「面板随宽度等比放大」开关（默认关闭，保持 `1:1` 原尺寸），切换实时生效无需刷新。
- **Windows 窗口缩放与最小化修复**：修复 Win11 直接拖动边框可缩窄至小于核心游戏宽度的问题，以及分屏窗口最小化恢复后尺寸回弹的问题。
- **macOS 文件夹权限弹窗优化**：减少桌面/文稿/下载目录的重复权限弹窗，升级时自动保留已有太郎目录配置，无需重新选择。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.6.2.exe`（安装版）/ `GBF-Accelerator-Browser-1.6.2-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.6.2-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Bundled Engine Upgraded to `v2.6.2`**: Tuned 304 and cache hot paths to reduce disk reopens, lock contention, and memory churn while hardening large-file encoding checks.
- **Window Opacity & Quick Restore**: Added native OS window opacity (`5%`–`100%`) synced across all windows and overlays, with an optional "Apply Only When Unfocused" mode; adjust in Settings or the toolbar More menu and press `Ctrl+Shift+O` (`Cmd+Shift+O` on macOS) anytime to restore `100%`.
- **Floating Ball Shortcuts**: Bind keyboard shortcuts or mouse middle/side buttons to floating balls for instant navigation while the game view is focused, with bookmark conflict hints and config import/export.
- **Tarou Panel Auto-Scale Toggle**: Added a "Scale Panel with Width" toggle in Tarou settings and the panel context menu (off by default to keep `1:1` size), applied live without reloading.
- **Windows Resize & Minimize Fixes**: Prevented Win11 direct border drags from shrinking below the core game width and preserved snapped window bounds across minimize and restore.
- **macOS Folder Permission Prompt Fixes**: Reduced repeated folder permission prompts for Desktop, Documents, and Downloads, and preserved existing Tarou folder configs automatically on upgrade.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.6.1...v1.6.2
