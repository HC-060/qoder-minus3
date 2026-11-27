# Gateway 核心逻辑层

本目录提供可独立单测的纯 TypeScript 决策函数，不包含 HTTP 路由、前端 localStorage、Cloud Agents 接入或部署逻辑。契约依据为 `docs/plan/07_接口与数据契约.md` 第 4、5 节及冻结的 `contracts/v0.1`。

## 导出函数

| 模块 | 完整 TypeScript 函数签名 | 用途 |
|---|---|---|
| `cacheKey` | `export function createDataVersion(sourceVersions: readonly string[]): string` | 将各来源版本字符串排序后无歧义拼接，返回 SHA-256 的前 8 位十六进制字符。 |
| `cacheKey` | `export function createCacheKey(input: CacheKeyInput): string` | 将 `sceneId`、`revision`、规范化 AOI 哈希和派生的 `dataVersion` 组合成稳定缓存键。 |
| `idempotency` | `export function resolveIdempotency<TResult>(requestId: string, input: unknown, existing: IdempotencyRecord<TResult> \| null, now: number): IdempotencyDecision<TResult>` | 保留 24 小时；期内同 ID 同输入返回原结果，不同输入冲突，到期返回 `expired`。 |
| `rateLimit` | `export function validateSession(input: SessionValidationInput): SessionValidationDecision` | 接收外部匿名会话标识和 UTC 毫秒时间，按固定 7 天有效期校验；缺失值返回 `missingReason`。 |
| `rateLimit` | `export function checkRateLimit(input: RateLimitInput): RateLimitDecision` | 先校验会话；单会话总量上限 1，全局总量上限 20，不设时间窗或按天重置。 |
| `circuit` | `export function setCircuitState(currentState: CircuitState, requestedState: CircuitState): CircuitDecision` | 在 `normal` / `open` 两态间手动切换；不推断自动熔断阈值。 |
| `fallback` | `export function chooseFallback(input: FallbackInput): FallbackDecision` | 优先选择真实计算；不可用时仅在预置数据可用且原因明确时选择明确标记为 `synthetic` 的预置数据。 |

### 参数与返回类型

```ts
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonPrimitive = string | number | boolean | null;

export interface CacheKeyInput {
  sceneId: string;
  revision: number;
  aoi: JsonValue;
  dataVersions: readonly string[];
}

export interface IdempotencyRecord<TResult> {
  requestId: string;
  input: unknown;
  result: TResult;
  createdAt: number;
}
export type IdempotencyDecision<TResult> =
  | { status: 'new' }
  | { status: 'replayed'; result: TResult }
  | { status: 'conflict'; reason: 'request_id_input_mismatch' }
  | { status: 'expired'; reason: 'retention_elapsed'; expiredAt: number };

export interface SessionValidationInput {
  sessionId: string | null;
  issuedAt: number | null;
  expiresAt: number | null;
  now: number | null;
}
export interface SessionValidationDecision {
  valid: boolean;
  reason:
    | 'valid'
    | 'missing_session_id'
    | 'missing_issued_at'
    | 'missing_expires_at'
    | 'missing_now'
    | 'invalid_time'
    | 'invalid_expiry'
    | 'not_yet_valid'
    | 'expired';
  expiresAt: number | null;
  missingReason: string | null;
}

export interface RateLimitInput {
  session: SessionValidationInput;
  sessionRequestCount: number;
  globalRequestCount: number;
}
export interface RateLimitDecision {
  allowed: boolean;
  reason: 'invalid_session' | 'session_limit' | 'global_limit' | 'within_limits';
  session: SessionValidationDecision;
  sessionLimit: 1;
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: 20;
}

export type CircuitState = 'normal' | 'open';
export interface CircuitDecision {
  previousState: CircuitState;
  state: CircuitState;
  changed: boolean;
  reason: 'manual_open' | 'manual_close' | 'already_normal' | 'already_open';
}

export interface FallbackInput {
  computationAvailable: boolean;
  computationUnavailableReason: string | null;
  presetAvailable: boolean;
}
export type FallbackDecision =
  | {
      choice: 'real_computation';
      label: '真实计算';
      reason: string;
      presetDataKind: null;
    }
  | {
      choice: 'preset_data';
      label: '预置数据';
      reason: string;
      presetDataKind: 'synthetic';
    };
```

## 已落实决策

### 数据版本

- 输入必须是非空的来源版本字符串数组；空数组或空版本字符串会被拒绝，不用空哈希冒充缺失数据。
- 先复制并按 JavaScript 字符串顺序排序，不修改调用方数组；重复版本保留，以反映来源数量。
- 每个版本编码为 `UTF-16 长度:版本字符串` 后拼接，避免 `['a', 'bc']` 与 `['ab', 'c']` 产生相同明文。
- 对 UTF-8 字节计算纯 JavaScript SHA-256，取前 8 位小写十六进制字符。实现不导入 Node `crypto`，也不调用 `crypto.subtle`。
- SHA-256 辅助实现位于 `src/core/sha256.ts`，使用空串、`abc` 和双块消息的独立已知向量测试。

### 限流

- 会话级上限固定为 1 次，全局上限固定为 20 次，均为累计总量，不设时间窗、不按天重置。
- `sessionRequestCount` 与 `globalRequestCount` 必须由调用方传入；模块不创建、持有或递增计数。
- 验收边界：会话 `0` 通过、`1` 拒绝；全局 `19` 通过、`20` 拒绝，超过 20 也拒绝。

### 会话范围

- 前端负责用 localStorage 生成匿名 UUID、保存 7 天有效期并随请求头传递；本目录不实现这些前端或 HTTP 行为。
- 网关核心只接收外部 `sessionId`、`issuedAt`、`expiresAt` 和显式 `now`，不生成 UUID、不读写 localStorage。
- 时间参数统一为 UTC epoch milliseconds。`expiresAt` 必须恰好等于 `issuedAt + 7 天`，防止调用方自行延长有效期。
- 签发时刻有效；`now < issuedAt` 为 `not_yet_valid`；`now >= expiresAt` 为 `expired`。
- 会话标识或时间为 `null` 时保留 `null` 语义并返回对应 `missingReason`，不以 0 代替。

### 幂等保留

- 调用方创建记录时提供 `createdAt`，每次解析提供显式 `now`，均为 UTC epoch milliseconds。
- 保留期固定为 24 小时；`createdAt + 24 小时 - 1ms` 仍可回放，恰好到达 24 小时返回 `expired`。
- 过期记录由调用方删除或替换；核心函数不写存储。`now` 早于 `createdAt` 或时间非法时拒绝猜测。

## 纯函数边界

- 不读取环境变量，不访问网络，不写文件，不调用系统时间，不引入运行时依赖。
- AOI 与幂等输入采用稳定 JSON 序列化：对象键排序、数组顺序保留、循环引用/非有限数/`undefined` 拒绝。
- AOI 哈希使用纯 JavaScript FNV-1a（UTF-16 码元），仅用于缓存标识，不用于安全校验或密码学场景。
- 数据版本 SHA-256 为纯 JavaScript 实现；所有时间、会话标识、记录和计数均由调用方提供。
- 熔断仅实现手动两态切换，不擅自设置失败次数、时间窗或恢复阈值。
- 回退函数只返回选择与来源元数据，不生成温度、地块属性、阈值、路线或计算结果。预置数据分支固定标记 `presetDataKind: 'synthetic'`。

## 运行检查

```bash
cd services/gateway
npm install
npm run typecheck
npm run test
# 或一次执行两项：
npm run check
```

测试覆盖正常、边界、超限/不可用边界与重复调用。`cacheKey`、`idempotency`、`circuit`、`fallback` 没有业务配额阈值，因此以非法 revision、输入冲突、第三态拒绝和双不可用作为等价边界；`rateLimit` 直接覆盖会话与全局的 `limit-1`、`count==limit` 和超限。

## 待确认

- 前端匿名 UUID 的存储键、请求头名称及存储失败降级由 A/C 在集成任务中确认；本模块不猜测。
- 会话与幂等记录的持久化、原子递增、过期清理和并发控制由集成层实现，纯函数不持有这些状态。
