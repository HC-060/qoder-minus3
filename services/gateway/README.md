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
| `fallback` | `export function chooseFallback<TValue = unknown>(input: FallbackInput<TValue>): FallbackDecision<TValue>` | 优先选择真实计算；不可用时返回调用方提供的预置项，并逐项保留契约 `data_kind`。 |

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

export type DataKind =
  | 'observation'
  | 'forecast'
  | 'reanalysis'
  | 'remote_sensing_inference'
  | 'user_input'
  | 'synthetic';

export interface PresetDataItem<TValue = unknown> {
  data_kind: DataKind;
  value: TValue;
}

export interface FallbackInput<TValue = unknown> {
  computationAvailable: boolean;
  computationUnavailableReason: string | null;
  presetItems: readonly PresetDataItem<TValue>[];
}
export type FallbackDecision<TValue = unknown> =
  | {
      choice: 'real_computation';
      label: '真实计算';
      reason: string;
      presetItems: null;
    }
  | {
      choice: 'preset_data';
      label: '预置数据';
      reason: string;
      presetItems: readonly PresetDataItem<TValue>[];
    };
```

## 已落实决策

### 数据版本

- 输入必须是非空的来源版本字符串数组；空数组或空版本字符串会被拒绝，不用空哈希冒充缺失数据。
- 先复制并按 JavaScript 字符串顺序排序，不修改调用方数组；重复版本保留，以反映来源数量。
- 每个版本编码为 `UTF-16 长度:版本字符串` 后拼接，避免 `['a', 'bc']` 与 `['ab', 'c']` 产生相同明文。
- 对 UTF-8 字节计算纯 JavaScript SHA-256，取前 8 位小写十六进制字符。实现不导入 Node `crypto`，也不调用 `crypto.subtle`。
- SHA-256 辅助实现位于 `src/core/sha256.ts`，使用空串、`abc` 和双块消息的独立已知向量测试。

### 缓存键构成

当前键格式为 `v1:<sceneId>:<revision>:aoi-<16hex>:data-<8hex>`。各维度如下：

| 维度 | 在键中的表示 | 来源 | 为什么必须在键内 |
|---|---|---|---|
| 键结构版本 | `v1` | 核心常量 | 键编码变化时使旧缓存自然失效，避免不同结构误命中。 |
| 场景标识 | `sceneId` | `Scene.scene_id` | 不同场景的结果不能共享缓存。 |
| 场景修订 | `revision` | `Scene.revision` | 同一场景的时间窗、约束、假设或引用发生变化必须产生新 revision，防止旧结果覆盖新基线。 |
| AOI | 规范化 AOI 的 16 位十六进制 FNV-1a 哈希 | `Scene.aoi` | 空间范围决定计算输入；显式入键可在直接调用或适配层传错场景时避免错命中。 |
| 数据与模型版本 | 版本字符串集合的 SHA-256 前 8 位 | 调用方传入的 `dataVersions` | 数据、模型或方法变化会改变结果；版本进入键后才能安全复用。 |

对复核问题的明确回答：

- **时间窗**：不作为独立字段直接出现在键字符串中，由不可变的 `Scene.revision` 间接绑定。`time_window` 变化必须生成新 revision；适配层不得跨 revision 复用缓存。
- **模型与方法版本**：在键内，通过 `dataVersions` 进入 SHA-256。调用方必须传入带维度标签的版本字符串，例如 `dataset=<dataset_version>`、`model=<model_version>`、`method=<method_version>`、`source=<source.version>`，以免不同维度互换后形成相同版本集合。
- **关键参数（温度、时长、作物）**：不单独展开成键字段，而由 `Scene.revision` 对其输入快照负责。温度阈值/方法假设、任务时长和约束必须随 Scene 修订；作物及地块属性必须通过 Scene 引用并触发新 revision。若适配层允许这些输入在 Scene 之外变化，则必须先把它们纳入 revision 或版本维度，否则不得命中缓存。
- **为什么可以忽略独立字段**：因为仓库约定“修改生成新 revision”，且 `dataVersions` 可携带全部数据/模型/方法版本。键的职责是识别输入快照，不是复制 Scene 的全部字段；本轮未发现需要修改代码的确定缺维度。
- **缓存真实结果的来源**：`fallback` 的每个预置项必须保留各自 `data_kind`；缓存是获取方式，不会把真实观测、预报或再分析改成 `synthetic`。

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

### 时间口径定界

- 核心逻辑的所有时间字段统一为 **epoch milliseconds（`number`）**：`issuedAt`、`expiresAt`、`now`、`createdAt` 均不携带时区。
- 核心不导入 `Date`，不调用 `Date.now`/`Date.parse`，不解析 ISO 8601，也不输出时区或本地时间字符串。
- ISO 8601 与 epoch 的互转属于适配层职责，本轮不实现。适配层必须使用输入字符串自带的偏移量完成转换，不得依赖服务器本地时区。
- 同一个 epoch 数值就是同一个时刻，与进程时区无关。测试使用固定 epoch，并分别在 `TZ=UTC` 与 `TZ=Asia/Shanghai` 下运行；核心侧只验证 epoch 边界和“拒绝 ISO 字符串”，不承担时区转换。
- 时间值缺失时使用 `null` 并返回 `missingReason`；非法数字返回 `invalid_time`，不使用 0 代替缺失。

## 纯函数边界

- 不读取环境变量，不访问网络，不写文件，不调用系统时间，不引入运行时依赖。
- AOI 与幂等输入采用稳定 JSON 序列化：对象键排序、数组顺序保留、循环引用/非有限数/`undefined` 拒绝。
- AOI 哈希使用纯 JavaScript FNV-1a（UTF-16 码元），仅用于缓存标识，不用于安全校验或密码学场景。
- 数据版本 SHA-256 为纯 JavaScript 实现；所有时间、会话标识、记录和计数均由调用方提供。
- 熔断仅实现手动两态切换，不擅自设置失败次数、时间窗或恢复阈值。
- 回退函数只返回选择与来源元数据，不生成温度、地块属性、阈值、路线或计算结果。预置项逐项返回契约 `data_kind`；只有真正合成的数据才标 `synthetic`，缓存的真实结果保留原始来源。

## 运行检查

```bash
cd services/gateway
npm install
npm run typecheck
npm run test
# 或一次执行两项：
npm run check
```

测试覆盖正常、边界、超限/不可用边界与重复调用。`cacheKey`、`idempotency`、`circuit`、`fallback` 没有业务配额阈值，因此以非法 revision、输入冲突、第三态拒绝和双不可用作为等价边界；`rateLimit` 直接覆盖会话与全局的 `limit-1`、`count==limit` 和超限。时间边界测试使用固定 epoch，并在 UTC 与 Asia/Shanghai 两种进程时区下重复运行。

## 待确认

- 前端匿名 UUID 的存储键、请求头名称及存储失败降级由 A/C 在集成任务中确认；本模块不猜测。
- 会话与幂等记录的持久化、原子递增、过期清理和并发控制由集成层实现，纯函数不持有这些状态。
- 适配层必须保证时间窗、关键参数、作物/地块引用变化时生成新 Scene revision，并把模型与方法版本以带标签字符串纳入 `dataVersions`；相关风险登记在 `docs/gateway-todo.md`。
