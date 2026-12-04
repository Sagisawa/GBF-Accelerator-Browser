# 登录回归清单（人工）

适用场景：升级 Electron/Chromium、改动登录 / Cookie / 权限 / 代理相关代码后。
频率很低，日常发版不需要做。

单元测试覆盖不到这些——它们只验证我们的逻辑，验证不了 Chromium 与 Mobage 的真实行为。

## 必做（约 3 分钟）

1. **正常登录**：打开应用 → 完成 Mobage 登录 → 进入游戏 `#top`，且不再跳回登录页。
2. **切换账号**：切到另一个账号再切回，两边都保持已登录。

## 建议做（出问题时优先看这几项）

3. **Mypage**：导航到 `#mypage` 正常加载。
4. **引擎不可用时登录**：设置里停用/退出 Go 引擎（或让引擎显示“未连接”）后重开应用，仍能登录。
5. **清洗生效**：开启 Debug 模式，登录过程中诊断里出现 `mobage-set-cookie-sanitized`，且 `removedCount > 0`。

## 判定与上报

- 任一步失败：先导出诊断 JSON（Debug 模式 → 保存 JSON），再对照 `session` 类事件判断是 FedCM、Cookie 还是证书问题。
- 通过后在 PR / 提交说明里写明「登录回归：必做 2 项通过」。

## 平台专项：GREE 移动模式（改动 GREE / UA / 视口时必做）

1. **GREE 正常登录与刷新持久**：将某个独立账号（或全局入口）设为 `GREE` → 进入 `game.granbluefantasy.jp` 确认出现 GREE 登录按钮并完成登录 → 进入 `#mypage` 后连续刷新 3 次、重启应用，均保持已登录且不出现 `/od/query` 500 踢出。
2. **Mobage + GREE 双开隔离**：同时打开主号（`网页端` / Mobage 桌面）与副号（`GREE` 移动），确认两边登录态互不干扰；在 GREE 账号打开伴随窗仍保持移动登录态。
3. **SP 缩放与无引擎直连**：在 GREE 窗口中折叠/展开面板、缩放画面无 4 倍爆放大且不触发整页重载；停用 Go 引擎直连下仍能完成 GREE 登录；开启 Debug 模式确认诊断中无 `storage-access-*-denied` 或 `certificate-rejected`。
