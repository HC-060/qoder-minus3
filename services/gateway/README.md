# Gateway 核心逻辑层

本目录提供可独立单测的纯 TypeScript 决策函数，不包含 HTTP 路由、前端 localStorage、Cloud Agents 接入或部署逻辑。契约依据为 `docs/plan/07_接口与数据契约.md` 第 4、5 节及冻结的 `contracts/v0.1`。

## 导出函数

| 模块 | 完整 TypeScript 函数签名 | 用途 |
|---|---|---|
| `cacheKey` | `export function createDataVersion(sourceVersions: readonly string[]): string` | 将带标签版本维度排序后无歧义拼接，返回 SHA-256 的前 8 位十六进制字符。 |
| `cacheKey` | `export function createCacheKey(input: CacheKeyInput): string` | 将 `sceneId`、`revision`、规范化 AOI 哈希、带标签版本和 Field 内容摘要组合成稳定缓存键。 |
| `time` | `export function parseIsoToEpoch(iso: string): number \| null` | 严格解析带时区的 ISO 8601 输入，返回 epoch milliseconds；非法输入返回 `null`。 |
| `time` | `export function toIsoString(epochMs: number): string` | 将整秒 epoch milliseconds 确定性格式化为秒精度 UTC ISO 8601；非法或非整秒输入抛错。 |
| `idempotency` | `export function resolveIdempotency<TResult>(requestId: string, input: unknown, existing: IdempotencyRecord<TResult> \| null, now: number): IdempotencyDecision<TResult>` | 保留 24 小时；期内同 ID 同输入返回原结果，不同输入冲突，到期返回 `expired`。 |
| `rateLimit` | `export function validateSession(input: SessionValidationInput): SessionValidationDecision` | 接收外部匿名会话标识和 UTC 毫秒时间，按固定 7 天有效期校验；缺失值返回 `missingReason`。 |
| `rateLimit` | `export function checkRateLimit(input: RateLimitInput): RateLimitDecision` | 先校验会话；单会话总量上限 5，全局总量上限 30，不设时间窗或按天重置。 |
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
  /** Tagged dimensions such as source:, dataset:, model: and method:. */
  dataVersions: readonly string[];
  /** Field snapshots referenced by the scene; content changes invalidate the key. */
  fields: readonly JsonValue[];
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
  sessionLimit: 5;
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: 30;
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

- 输入必须是非空的带标签版本字符串数组；空数组、空值或缺少 `label:value` 的字符串会被拒绝，不用空哈希冒充缺失数据。
- 标签使用小写字母开头的 `[a-z][a-z0-9_]*`，值必须非空。约定标签：`model:` 表示模型版本，`method:` 表示方法/程序版本，`dataset:` 表示数据集版本，`source:` 表示来源版本，`fields:` 保留给 Field 集合摘要。
- 生成缓存键时强制要求至少一个 `model:` 和一个 `method:` 项；缺少任一前缀直接抛错。`dataset:` 与 `source:` 为可选维度，存在则参与计算，不强制。
- 模型与方法版本必须分别带标签，例如 `model:qmodel_38max@v1`、`method:temp-decay@v0.1`；标签来源为实际执行环境、数据目录或 B 冻结的方法版本，不得由核心猜测。
- 先复制并按 JavaScript 字符串顺序排序，不修改调用方数组；重复版本保留，以反映来源数量。
- 每个版本编码为 `UTF-16 长度:版本字符串` 后拼接，避免不同维度列表产生相同明文。
- 对 UTF-8 字节计算纯 JavaScript SHA-256，取前 8 位小写十六进制字符。实现不导入 Node `crypto`，也不调用 `crypto.subtle`。
- `createCacheKey` 会把 `fields:<Field集合SHA-256>` 作为额外版本维度并入 `dataVersions`，因此 Field 内容变化一定改变最终数据版本。
- SHA-256 辅助实现位于 `src/core/sha256.ts`，使用空串、`abc` 和双块消息的独立已知向量测试。

### 缓存键构成

当前键格式为 `v1:<sceneId>:<revision>:aoi-<16hex>:data-<8hex>`。各维度如下：

| 维度 | 在键中的表示 | 来源 | 为什么必须在键内 |
|---|---|---|---|
| 键结构版本 | `v1` | 核心常量 | 键编码变化时使旧缓存自然失效，避免不同结构误命中。 |
| 场景标识 | `sceneId` | `Scene.scene_id` | 不同场景的结果不能共享缓存。 |
| 场景修订 | `revision` | `Scene.revision` | 同一场景的时间窗、约束、假设或引用发生变化必须产生新 revision，防止旧结果覆盖新基线。 |
| AOI | 规范化 AOI 的 16 位十六进制 FNV-1a 哈希 | `Scene.aoi` | 空间范围决定计算输入；显式入键可在直接调用或适配层传错场景时避免错命中。 |
| 数据、模型与方法版本 | 带标签版本字符串集合的 SHA-256 前 8 位 | 调用方传入的 `dataVersions` | 数据、模型或方法变化会改变结果；标签防止不同维度互换后误命中。 |
| Field 集合 | Field 内容快照的 SHA-256，作为 `fields:` 版本维度并入数据版本 | `CacheKeyInput.fields` | 契约中的 `FieldRef` 只有 `field_id`，Field 本身没有 revision，不能假设 Field 变化必然触发 Scene revision。 |

对复核问题的明确回答：

- **时间窗**：不作为独立字段直接出现在键字符串中，由不可变的 `Scene.revision` 间接绑定。`time_window` 变化必须生成新 revision；适配层不得跨 revision 复用缓存。
- **模型与方法版本**：在键内，通过带标签的 `dataVersions` 进入 SHA-256。生成缓存键时 `model:` 与 `method:` 均为必需项；`dataset:` 与 `source:` 可选，存在时参与计算。标签与值共同参与哈希，模型标签或值不同都会生成不同键。
- **关键参数（温度、时长、作物）**：Scene 约束中的阈值、任务时长和假设随 Scene revision 变化；作物及地块属性通过 Field 内容摘要入键。若适配层允许这些输入在 Scene 之外变化，必须先把它们纳入 revision 或版本维度，否则不得命中缓存。
- **Field 变化是否必然产生新 Scene revision**：契约不保证。`Scene.field_refs` 仅含 `field_id`，`Field` schema 没有 revision/version 字段，因此不能把 Field 变化寄托在 Scene revision 上。本轮将引用 Field 的完整内容快照按 `field_id` 排序后计算 SHA-256，并把 `fields:<摘要>` 并入 `dataVersions`；同一 Scene 只改一个 Field 的测试已验证键一定不同。
- **Field 快照输入**：核心只要求每个快照是非空 `field_id` 的 JSON 对象，不重复实现 Field schema 校验；适配层必须传入已经通过契约校验的完整 Field 快照。
- **为什么可以忽略部分独立字段**：Scene 级输入由不可变 revision 绑定，Field 级输入由内容摘要绑定，数据/模型/方法版本由带标签字符串绑定。键的职责是识别完整输入快照，不是复制 Scene 与 Field 的全部字段。
- **缓存真实结果的来源**：`fallback` 的每个预置项必须保留各自 `data_kind`；缓存是获取方式，不会把真实观测、预报或再分析改成 `synthetic`。

### 限流

- 会话级上限固定为 5 次，全局上限固定为 30 次，均为累计总量，不设时间窗、不按天重置。
- `sessionRequestCount` 与 `globalRequestCount` 必须由调用方传入；模块不创建、持有或递增计数。
- 验收边界：会话 `4` 通过、`5` 拒绝；全局 `29` 通过、`30` 拒绝，超过 30 也拒绝。
- 匿名会话可被清缓存重置，5 次是体验上限，不是防刷。
- 一次性启用时间为 `2026-11-30T18:00:00+08:00`（交件截止）；生效前不计数并直接放行，生效后才按上述累计上限执行。该时间不是每日重置点。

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

### 时间转换与口径

- 本卡覆盖 GW-CORE-003 的“核心不解析/不输出 ISO”边界：核心现在提供确定性的 ISO ↔ epoch 转换纯函数。
- `parseIsoToEpoch(iso)` 只接受带 `Z` 或 `±HH:mm` 时区的 ISO 8601 字符串，返回 epoch milliseconds；缺少时区、非法日期、非法偏移或非字符串返回 `null`，不会静默返回 0。
- `toIsoString(epochMs)` 只接受可整除 1000 的安全整数，输出固定 UTC 秒精度格式 `YYYY-MM-DDTHH:mm:ssZ`，不带毫秒；非法、非整秒或超出四位年份范围的值抛错，避免静默截断亚秒精度。
- 允许使用 `Date`，但仅对显式传入的 ISO 字符串或 epoch 值做确定性解析/格式化；不调用 `Date.now()`，不读取系统当前时间，不依赖服务器本地时区。
- 同一时刻的不同偏移输入必须得到相同 epoch；相同钟点但不同偏移必须得到不同 epoch。验证以转换函数输入输出为准，不用切换进程 `TZ` 代替。
- 会话与幂等时间字段继续只使用 epoch milliseconds；ISO 字符串由调用方在边界显式转换。

## 纯函数边界

- 不读取环境变量，不访问网络，不写文件，不调用系统时间，不引入运行时依赖。
- AOI 与幂等输入采用稳定 JSON 序列化：对象键排序、数组顺序保留、循环引用/非有限数/`undefined` 拒绝。
- AOI 哈希使用纯 JavaScript FNV-1a（UTF-16 码元），仅用于缓存标识，不用于安全校验或密码学场景。
- 数据版本 SHA-256 为纯 JavaScript 实现；所有时间、会话标识、记录和计数均由调用方提供。
- 时间转换允许确定性的 `Date` 解析/格式化，但禁止 `Date.now()` 或任何系统当前时间读取；ISO 输入必须自带时区，输出固定为 UTC。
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

测试覆盖正常、边界、超限/不可用边界与重复调用。`cacheKey`、`idempotency`、`circuit`、`fallback` 没有业务配额阈值，因此以非法 revision、输入冲突、第三态拒绝和双不可用作为等价边界；`rateLimit` 直接覆盖会话与全局的 `limit-1`、`count==limit` 和超限。时间转换直接验证同一时刻、8 小时差、非法输入与 epoch 往返，不以进程时区切换作为证明。

## 待确认

- 前端匿名 UUID 的存储键、请求头名称及存储失败降级由 A/C 在集成任务中确认；本模块不猜测。
- 会话与幂等记录的持久化、原子递增、过期清理和并发控制由集成层实现，纯函数不持有这些状态。
- 适配层必须保证时间窗与 Scene 级关键参数变化时生成新 Scene revision；Field 内容已通过摘要直接入键，模型与方法版本必须使用 `model:`、`method:` 等标签。
- `docs/gateway-todo.md` 未在本轮修改；其中关于“核心不解析 ISO”和“Field 变化触发 Scene revision”的旧待办需由负责人授权后同步，以本 README 的 GW-CORE-004 边界为准。
