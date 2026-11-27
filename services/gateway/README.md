# Gateway 核心逻辑层

本目录提供可独立单测的纯 TypeScript 决策函数，不包含 HTTP 路由、Cloud Agents 接入或部署逻辑。契约依据为 `docs/plan/07_接口与数据契约.md` 第 4、5 节及冻结的 `contracts/v0.1`。

## 导出函数

| 模块 | 完整 TypeScript 函数签名 | 用途 |
|---|---|---|
| `cacheKey` | `export function createCacheKey(input: CacheKeyInput): string` | 将 `sceneId`、`revision`、规范化 AOI 的纯 JS 哈希和调用方提供的 `dataVersion` 组合成稳定缓存键。 |
| `idempotency` | `export function resolveIdempotency<TResult>(requestId: string, input: unknown, existing: IdempotencyRecord<TResult> \| null): IdempotencyDecision<TResult>` | 同 `request_id` 同输入返回原结果；同 ID 不同输入返回冲突；无记录时返回 `new`。 |
| `rateLimit` | `export function checkRateLimit(input: RateLimitInput): RateLimitDecision` | 单会话上限固定为 1；全局上限和两项计数全部由外部传入，不保存状态。 |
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
  dataVersion: string;
}

export interface IdempotencyRecord<TResult> {
  requestId: string;
  input: unknown;
  result: TResult;
}
export type IdempotencyDecision<TResult> =
  | { status: 'new' }
  | { status: 'replayed'; result: TResult }
  | { status: 'conflict'; reason: 'request_id_input_mismatch' };

export interface RateLimitInput {
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: number;
}
export interface RateLimitDecision {
  allowed: boolean;
  reason: 'within_limits' | 'session_limit' | 'global_limit';
  sessionLimit: 1;
  sessionRequestCount: number;
  globalRequestCount: number;
  globalLimit: number;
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

## 纯函数边界

- 不读取环境变量，不访问网络，不写文件，不调用系统时间，不引入运行时依赖。
- AOI 与幂等输入采用稳定 JSON 序列化：对象键排序、数组顺序保留、循环引用/非有限数/`undefined` 拒绝。
- AOI 哈希使用纯 JavaScript FNV-1a（UTF-16 码元），仅用于缓存标识，不用于安全校验或密码学场景。
- 幂等记录、会话范围、保留期限及存储均由调用方管理；函数不创建记录，也不修改传入记录。
- 限流窗口及计数由调用方管理；函数不递增计数。`globalLimit` 必须来自实测配置，测试中的数值仅为 synthetic 情景假设。
- 熔断仅实现手动两态切换，不擅自设置失败次数、时间窗或恢复阈值。
- 回退函数只返回选择与来源元数据，不生成温度、地块属性、阈值、路线或计算结果。预置数据分支固定标记 `presetDataKind: 'synthetic'`。
- 当前五个函数均无需时间参数；未来若引入窗口或过期逻辑，时间必须显式传参。

## 运行检查

```bash
cd services/gateway
npm install
npm run typecheck
npm run test
# 或一次执行两项：
npm run check
```

测试覆盖正常、边界、超限/不可用边界与重复调用。`cacheKey`、`idempotency`、`circuit`、`fallback` 没有业务配额阈值，因此以非法 revision、输入冲突、第三态拒绝和双不可用作为等价边界；`rateLimit` 直接覆盖等于/超过上限。

## 待确认

- `dataVersion` 由调用方提供；多数据源合并为单一版本字符串的规则尚未在契约中定义，本模块不自行猜测。
- 生产会话范围、幂等保留期限、限流窗口和全局上限需由 C 实测后配置。
