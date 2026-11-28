# Qoder Cloud Agents 最小链路探测记录

- 时间：2026-11-27 19:57
- API：https://api.qoder.com.cn
- 探测结果：五步全部通过，Agent 回复 `OK01`
- 实际 ID：
  - Environment：`env_00wra2vm67h1d5heqmyk`
  - Agent：`agent_00wra6e7nv8jk092ywxj`
  - Session：`sess_00wra6enwaakgdsqio9y`

## 可用模型

共 14 个，按本次清单顺序记录：

1. `auto`
2. `fast`
3. `qmodel_latest`
4. `qmodel_38max`
5. `qfmodel`
6. `dmodel`
7. `dfmodel`
8. `gmodel_latest`
9. `gmodel`
10. `gfmodel`
11. `kmodel_latest`
12. `kmodel`
13. `jmodel`
14. `mmodel`

说明：原探测控制台输出只打印了前 10 个模型 ID；其余 4 个由用户随后补全。探测脚本中的模型预览仍受 `ids[:10]` 限制。

## 已知限制

- 只验证发消息与收回复。
- 未验证长任务。
- 未接真实数据。
- 未接地图。
- 使用 `auto` 自动路由，成本未计量。

## 复现入口

探测脚本：`services/gateway/probe/cloud_probe.py`。仅依赖 Python 标准库；运行时需通过 `QODER_ACCESS_TOKEN` 环境变量提供凭据。

## Server Function 冒烟验证

- 站点：https://server-function-smoke-rnbqqpcb1da.qoder.zone
- 函数文件：`sites/server-function-smoke/functions/index.ts`
- 路由格式：`/functions/v1/app?name=...`
- 实测：首次 297ms，后续 105–178ms，无明显冷启动
- `deno check` 通过（Deno 2.9.8 LTS / TS 6.0.3）
- 结论：可用于网关适配层，但单次调用需控制在数百毫秒内，长任务必须异步化
