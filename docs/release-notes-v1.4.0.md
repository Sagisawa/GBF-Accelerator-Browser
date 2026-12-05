## 更新内容

- **沉浸模式顶栏可自定义**：呼出方式支持顶部拉手 / 顶部悬停 / 仅快捷键，悬停范围、停留时间、顶部拖动带高度与拉手不透明度均可调，最大化或全屏时自动关闭。
- **macOS 双指轻扫导航**：在游戏画面上双指左右轻扫即可后退或前进，无需按压，轻扫方向可在设置中反转。
- **功能面板标签栏改为悬浮玻璃**：滚动内容从标签栏后方穿过，并新增跟随指针的高光与选中态亮边。
- **扩展能力缺口提示**：扩展声明了宿主不支持的接口（如 `chrome.webRequest`）时，提示「部分功能不可用」并建议升级到 4.0.x 及以上。
- **修复 Windows 沉浸态下内嵌面板被遮挡**：面板改由独立的同层视图承载，切换、拖拽分割线与 `F5` 刷新均恢复正常。

## 下载与安装

- **Windows（`x64`）**：`GBF-Accelerator-Browser-Setup-1.4.0.exe`（安装版）/ `GBF-Accelerator-Browser-1.4.0-win.zip`（便携版）。
- **macOS（`Universal 2`）**：`GBF-Accelerator-Browser-1.4.0-universal.dmg`。首次被拦截可运行 `xattr -cr "/Applications/GBF Accelerator Browser.app"`。

<details>
<summary>English Notes</summary>

- **Customizable Immersive Top Bar**: Trigger the toolbar by handle, hover, or shortcut only, with adjustable hover area, dwell delay, drag band height, and handle opacity; disabled while maximized or fullscreen.
- **macOS Two-Finger Swipe**: Swipe left or right on the game view to go back or forward without pressing, with a reversible direction in settings.
- **Floating Glass Tab Bar**: Content now scrolls behind the tab bar, with a pointer-following highlight and a bright rim on the selected tab.
- **Extension Capability Warnings**: Extensions declaring APIs the host does not provide (e.g. `chrome.webRequest`) now show "some features unavailable" with a 4.0.x+ upgrade hint.
- **Fixed Inline Panel Occlusion on Windows**: The panel is now hosted in a dedicated sibling view, so switching, splitter dragging, and `F5` reload work in immersive mode.

</details>

**Full Changelog**: https://github.com/Sagisawa/GBF-Accelerator-Browser/compare/v1.3.1...v1.4.0
