# 零下三度正式 API 站

本站只实现 Cloud Agents action 适配，不包含地图、DEM、预置数据集或产品前端。

## Endpoint

`POST /functions/v1/app`

```json
{
  "action": "create_run",
  "request_id": "synthetic-request-001",
  "aoi": {
    "type": "Polygon",
    "coordinates": [[[110, 30], [111, 30], [111, 31], [110, 30]]]
  },
  "parameters": {
    "scenario": "synthetic-acceptance"
  }
}
```

`create_run` 需要以下请求头：

- `X-Minus3-Session-Id`：外部匿名会话标识
- `X-Minus3-Session-Issued-At`：签发时间，epoch milliseconds
- `X-Minus3-Session-Expires-At`：签发时间 + 7 天，epoch milliseconds

成功返回 HTTP 202：

```json
{ "run_id": "sess_...", "status": "queued" }
```

查询：

```json
{
  "action": "get_run",
  "run_id": "sess_..."
}
```

## Security and reliability

- PAT 仅从 `Deno.env.get("MINUS3_PAT")` 读取，不写日志。
- 会话计数和全局计数使用进程内
  `Map`，**不可靠**，重启丢失且多实例不共享；必须替换为持久化原子存储。
- 熔断状态也为进程内状态；云端 5xx/网络失败时打开。
- 所有错误均为 `{error, code, message}`。

## Build

可维护源码位于
`functions/src/index.ts`，通过相对导入使用冻结的网关核心。发布入口
`functions/index.ts` 是本地打包产物：

```bash
deno bundle --platform=deno --minify \
  sites/minus3-app/functions/src/index.ts \
  --output sites/minus3-app/functions/index.ts
```

Deno 2.9.8 实测通过，5 modules / 约 11KB。

浏览器验收截图保存在 `evidence/browser-acceptance.png`。
