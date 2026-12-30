# Performance & Runtime Benchmarks

本目录用于记录发版前的**确定性本地运行期性能基线**，采用 4 层轻量化验证策略（无外部监控平台、0 额外 npm 依赖、全自动化层 100% 离线回环且不触碰真实 GBF 账号或外网）：

| 层级 | 命令 | 覆盖目标 | 执行时机 |
| :--- | :--- | :--- | :--- |
| **L0 产物预算** | `pnpm bundle:budget:check`（兼容别名 `pnpm perf:baseline:check`） | `out/` 主进程/渲染层 JS/CSS 体积预算 + 11 个单文件 Preload 无 `chunks/` 守卫 | 每次 PR / CI 必跑 |
| **L1 运行期基准** | `pnpm bench:runtime` / `pnpm bench:runtime:compare` | ① 完整 `out/main/index.js` 冷启动分段；② 本地 `120ms` RTT Mock 上游 + 真实 Go 侧车 + 真实 CA 钉扎端到端缓存收益与壳附加开销；③ 多窗口与副号休眠内存阶梯 | 发版前 / 启动、代理、窗口架构改动后本地跑 |
| **L2 长时压测** | `pnpm test:soak`（支持 `--rounds 150`） | 高频重载（含 PNG 解码、2D Canvas、共享浮层帧刷新、辅助 `WebContentsView` 启停循环、WS 广播）下的稳态内存斜率、Working Set 峰值、空闲唤醒与主进程事件循环 P99 延迟（仅硬断言视口不变量与 WS 完整性，性能指标输出为 `REPORT` 供人工判读；完整伴随窗由 `bench:runtime` 覆盖） | 发版前按需跑 |
| **L3 实机遥测抽检** | 人工（见 [docs/login-regression.md](../docs/login-regression.md)） | 真实 GBF 游玩下的 Go 引擎 RAM/Disk 命中率、API P50/P95、连接复用率与静置内存 | 发版前随登录回归顺带抄录 |

## 安全边界（P0）

- L1 / L2 全部运行在隔离临时 `userData` / `sessionData` 与本地回环 `127.0.0.1`：
  - `src/main/benchProbe.ts` 在正式打包态（`app.isPackaged === true`）下**完全禁用**；
  - 仅接受 `127.0.0.1` / `localhost` 测试 URL，且 Go 侧车上游指向本地 Mock 代理（拒绝非基准域名 `403`），**0 字节流量发往 Cygames / Mobage / GREE / GitHub**；
  - 严禁对真实 GBF 账号执行自动化刷页或性能脚本压测。

## 常用用法

```bash
# 构建后运行全部 L1 套件（冷启动 + Go 侧车缓存加速 + 多窗休眠）
pnpm build && pnpm bench:runtime

# 与 benchmarks/baselines.json 中最近一次同平台基线对比
pnpm bench:runtime:compare

# 仅跑端到端 Go 侧车缓存加速对比（自定义模拟 RTT）
node scripts/bench-runtime.mjs --only accel --rtt 120 --accel-runs 5

# 发版确认无退化后，记录一条新基线到 benchmarks/baselines.json
node scripts/bench-runtime.mjs --record --label v1.9.0
```

> **说明**：`baselines.json` 默认保持空模板，避免将单台开发机的硬件特征与背景负载混入跨设备对比。建议在安静环境下于本机首次运行 `--record` 建立基线，后续发版或架构改动前执行 `pnpm bench:runtime:compare` 观察同机纵向趋势；所有数据均为离线可控回环的 `Automated Verified` 趋势参考，不等同于真实外网 `Live Verified` 加速倍率。
