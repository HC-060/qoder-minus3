# contracts/v0.1｜六对象契约与合成夹具

状态：v0.1 已采用（r4.1），供 A/B/C 遵守。依据真人 2026-11-27 授权，豁免 07 L2 的 A/B 评审门禁；后续变更走 `ADOPTION.md` 变更通道。本目录只定义 JSON Schema（draft 2020-12）、样例和契约检查脚本，不实现业务逻辑。所有样例均明确标记 `data_kind: "synthetic"`；几何、温度、时间、任务时长和排程只用于软件契约检查，不是真实农户资料、实测温度或田间效果验证。

证据文件：`docs/plan/07_接口与数据契约.md`（下称 **07**）；协作规则：`AGENTS.md`。下列行号均指当前工作区这两份文件。

## 1. 范围与文件

| 对象 | Schema | 有效 synthetic 样例 | 至少一个无效样例 |
|---|---|---|---|
| Scene | `schemas/scene.schema.json` | `samples/synthetic/scene.json` | `samples/invalid/scene.missing-revision.json` |
| Field | `schemas/field.schema.json` | `samples/synthetic/field.json` | `samples/invalid/field.bad-geometry.json` |
| WeatherSeries | `schemas/weather-series.schema.json` | `samples/synthetic/weather-series.json` | `samples/invalid/weather-series.bad-time.json` |
| Run | `schemas/run.schema.json` | `samples/synthetic/run.json` | `samples/invalid/run.bad-status.json` |
| Result | `schemas/result.schema.json` | `samples/synthetic/result.json` | `samples/invalid/result.missing-id.json` |
| Artifact | `schemas/artifact.schema.json` | `samples/synthetic/artifact.json` | `samples/invalid/artifact.extra-property.json` |

机制反例 N1–N4 与机制/状态正例见 §7。`.gitkeep` 保留。没有独立 Constraints schema；Constraints 是 Scene 内的片段，**不是第七个对象**。GoalProposal 不在本卡范围。

### 1.1 顶层 `data_kind` 规则（r4.1）

六个 schema 的顶层 `data_kind` 均为可选字符串。对 **Scene / Field / WeatherSeries / Result** 这四个含 sources 的对象，它**仅为夹具/获取标记，不得替代 sources；数据来源判定以 sources 为准**。对 **Run / Artifact**，`data_kind` 仅夹具标记，生产来源由 `run_id` / `scene_id+revision` 串联。synthetic 样例继续显式填写 `data_kind: "synthetic"`。

## 2. 六对象必需内容对照（E-01）

计数基准：下表每一行视为 07 §1 的一条原子必需内容，共 **45 条**；一行可映射多个 schema 路径，但不按路径数放大分母。`checks/validate.py` 逐行解析并验证所有路径。

| 对象 | 07 §1 必需内容 | schema 属性路径 | 依据 |
|---|---|---|---|
| Scene | schema_version | `/schema_version` | 07 L8 |
| Scene | scene_id | `/scene_id` | 07 L8 |
| Scene | revision | `/revision` | 07 L8、L15 |
| Scene | parent_revision | `/parent_revision` | 07 L8、L15 |
| Scene | aoi | `/aoi` | 07 L8、L19 |
| Scene | 时间窗 | `/time_window/start_at`、`/time_window/end_at` | 07 L8、L21 |
| Scene | 田块集引用 | `/field_refs` | 07 L8 |
| Scene | 数据来源 | `/data_sources` | 07 L8、L22 |
| Scene | 用户约束 | `/constraints` | 07 L8、L45–47、L86–92 |
| Scene | 假设 | `/assumptions` | 07 L8 |
| Field | field_id | `/field_id` | 07 L9 |
| Field | geometry | `/geometry`、`/geometry_source`（可选） | 07 L9、L19 |
| Field | area_m2 | `/area_m2`、`/area_method`、`/area_crs` | 07 L9、L19–20、L24 |
| Field | 来源 | `/sources` | 07 L9、L22 |
| Field | 质量说明 | `/quality/quality_note` | 07 L9 |
| Field | crop/stage 与来源或 unknown | `/crop`、`/crop_source`（条件必填）、`/stage`、`/stage_source`（条件必填）、`/sources` | 07 L9 |
| WeatherSeries | 格点 ID/位置 | `/series_id`、`/native_grid_id`、`/native_grid_location` | 07 L10、L19、L32 |
| WeatherSeries | 原始分辨率 | `/native_grid_resolution_m` | 07 L10、L20、L32 |
| WeatherSeries | 模型/版本 | `/dataset`、`/dataset_version`、`/method_version` | 07 L10、L32 |
| WeatherSeries | 发布时间 | `/issued_at` | 07 L10、L21、L32 |
| WeatherSeries | 可用时间 | `/available_at` | 07 L10、L21、L32–34 |
| WeatherSeries | 有效时间 | `/valid_times`、`/temperatures/*/valid_at` | 07 L10、L21、L32 |
| WeatherSeries | 温度与处理记录 | `/temperature_variable`、`/temperatures`、`/processing_history` | 07 L10、L22、L35 |
| Run | run_id | `/run_id` | 07 L11 |
| Run | request_id | `/request_id` | 07 L11、L74 |
| Run | scene_id/revision | `/scene_id`、`/revision` | 07 L11、L129 |
| Run | 操作 | `/operation` | 07 L11、L85 |
| Run | 状态 | `/status` | 07 L11、L70–71 |
| Run | 开始/结束时间 | `/started_at`、`/ended_at`（键必须存在，而非非空） | 07 L11、L21 |
| Run | 实际执行环境与版本 | `/execution_environment/runtime`、`/execution_environment/version` | 07 L11 |
| Result | result_id | `/result_id` | 07 L12 |
| Result | 输入摘要 | `/input_summary` | 07 L12 |
| Result | 空间层/曲线/排程引用 | `/spatial_layers`、`/curves`、`/schedule/artifact_ref` | 07 L12、L25 |
| Result | 指标 | `/metrics` | 07 L12、L49–50 |
| Result | 质量 | `/quality` | 07 L12 |
| Result | 求解状态 | `/solver/solver_status` | 07 L12、L53 |
| Result | 假设与来源 | `/assumptions`、`/sources` | 07 L12、L22 |
| Artifact | artifact_id | `/artifact_id` | 07 L13 |
| Artifact | 用途 | `/purpose` | 07 L13 |
| Artifact | 格式 | `/format` | 07 L13、L25 |
| Artifact | 受控读取地址 | `/controlled_read_url` | 07 L13、L27、L66 |
| Artifact | 字节数 | `/byte_count` | 07 L13 |
| Artifact | 校验摘要 | `/checksum/algorithm`、`/checksum/value` | 07 L13 |
| Artifact | 来源 run_id | `/source_run_id` | 07 L13、L129 |
| Artifact | 有效期 | `/valid_until` | 07 L13、L66 |

## 3. 单位、时间与缺失值（E-02）

| 字段 | 存储单位/形状 | 依据与说明 |
|---|---|---|
| `/aoi`、Field `/geometry` | WGS84 GeoJSON Polygon；坐标顺序 `[longitude, latitude]`；顶点闭合 | 07 L19。Schema 检查坐标数量/类型，首尾相等由静态检查补充。 |
| Field `/area_m2` | 平方米（m²） | 07 L19–20；样例未计算，`null + missing_reasons.area_m2`，不用 0。 |
| Field `/area_method`、`/area_crs` | 方法/CRS 字符串或 null | 07 L19 要求另存；样例均为 null 并各有原因。 |
| Weather `/native_grid_resolution_m` | 米（m） | 07 L20、L32。 |
| Weather `/native_grid_elevation_m`、`/target_elevation_m` | 米（m） | 07 L20、L32–35；服务不提供时 `null + missing_reasons`。 |
| Weather `/temperatures/*/temperature_c` | 摄氏度（°C） | 07 L20、L24；synthetic 固定值 -2.5/-3，不是观测。null 时必须就地带 `missing_reason`。 |
| Result `/metrics/t_min_c`、`/metrics/threshold_c` | 摄氏度（°C） | 07 L20、L49；样例无温度评估/无有依据阈值，均为 `null`。 |
| Scene `/constraints/task_durations_s` 的值 | 秒（s） | 07 L20；synthetic 案例 20/40/30 分钟固定换算为 1200/2400/1800 秒（L113–115），不是农事常数（L123）。 |
| Scene `/constraints/travel_time_matrix_s` 的值 | 秒（s） | 07 L20；synthetic 矩阵分钟固定换算为秒（L104–109）。 |
| Result `/metrics/below_threshold_duration_s` | 秒（s） | 07 L20、L49–50；积分方法由 B 固定，样例无计算，为 `null`。 |
| Result `/preparation_tasks/*/slack_s` | 秒（s） | 07 L20、L52；A=1800、B=600；未排程为 `null + task_id.slack_s` 原因。 |
| Artifact `/byte_count` | 字节 | 07 L13；未生成实际文件，样例为 `null + missing_reasons`。 |
| 所有时间字段 | ISO 8601，必须带 `Z` 或 `±HH:MM` | 07 L21。正则：`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$`。样例使用 `+08:00`。 |
| Weather 三类时间 | `issued_at` / `retrieved_at` / `valid_times` 分开 | 07 L21、L32；`available_at` 未知为 `null + missing_reasons.available_at`。 |
| 所有缺失数值 | `null`，不得以 0 代替 | 07 L24、L34。r4 对 Field、Artifact、Result metrics、Weather 元数据使用 `if/then` 强制原因配对。 |
| 来源 | `data_kind` 六值枚举 + `processing_type`、`version`、`retrieved_at` | 07 L22；cached 只是获取方式（L23）。顶层 `data_kind` 不替代 sources。 |
| 凭据/地址 | 凭据、令牌、私人路径不进入公共对象 | 07 L26–27；样例 URL 仅 `example.invalid`。 |

### 3.1 缺失原因的可寻址规则

- Field：`area_m2`、`area_method`、`area_crs` 为 null 时，`missing_reasons` 必须分别含同名键。
- Artifact：`byte_count`、`checksum.value`、`valid_until` 为 null 时，分别要求 `byte_count`、`checksum_value`、`valid_until` 原因键。
- Result metrics：八个可空指标为 null 时，`missing_reasons` 必须含对应具名键。
- Result 任务：`planned_start`、`planned_end`、`slack_s` 的点键格式为 `task_id.planned_start|planned_end|slack_s`；`patternProperties` 拒绝未匹配键。任务点键与 null 的逐任务配对由 `checks/validate.py` 静态检查。
- Weather 元数据：十五个可空元数据为 null 时，`missing_reasons` 必须含同名键。
- Weather 温度数组：`temperature_c` 为 null 时，该元素必须就地含 `missing_reason`；集中式原因不能冒充数组元素寻址。
- Run：`started_at`/`ended_at` 按 status 条件化；queued 两者均为 null，可提供可选 `missing_reasons`；fetching/computing/validating/completed 必须已有 started_at；failed 可尚未开始；completed/failed/cancelled 必须有 ended_at；尚未开始的 cancelled 可保留 started_at=null。

## 4. WeatherSeries 元数据核对（E-03）

07 L32 实际逐项列出 **16 项**。本目录完整保留这 16 项，并把 §1 的“处理记录”作为额外一项列出；不把额外项冒充为 §3 明列项。**CR-010 CLOSED**：lead 任务卡“17 项”为笔误，07 原文即 16 项，无需变更。

| # | 项目 | schema 路径 | 07 行号 | synthetic 样例处理 |
|---:|---|---|---|---|
| 1 | provider | `/provider` | L32 | 固定 synthetic 字符串 |
| 2 | dataset | `/dataset` | L32 | 固定 synthetic 字符串 |
| 3 | dataset_version | `/dataset_version` | L32、L10 | `0.1.0` |
| 4 | source_url | `/source_url` | L32、L27 | `example.invalid` 占位 |
| 5 | license_ref | `/license_ref` | L32 | `example.invalid` 占位 |
| 6 | retrieved_at | `/retrieved_at` | L32、L21 | `2026-11-25T17:05:00+08:00` |
| 7 | issued_at | `/issued_at` | L32、L21 | `2026-11-25T17:00:00+08:00` |
| 8 | available_at | `/available_at` | L32–34 | `null`；原始 synthetic 服务不提供 |
| 9 | valid_times | `/valid_times` | L32、L21 | 18:00、19:00，带 `+08:00` |
| 10 | native_grid_id | `/native_grid_id` | L32 | `synthetic-grid-001` |
| 11 | native_grid_resolution_m | `/native_grid_resolution_m` | L32、L20 | 1000 m，synthetic 固定值 |
| 12 | native_grid_elevation_m | `/native_grid_elevation_m` | L32–35 | `null`；服务不提供 |
| 13 | target_elevation_m | `/target_elevation_m` | L32–35 | `null`；夹具未指定 |
| 14 | elevation_processing | `/elevation_processing` | L32、L35 | 明示未做高程处理/降尺度 |
| 15 | missing_fraction | `/missing_fraction` | L32、L24 | 0，synthetic 夹具完整；0–1 口径待确认 |
| 16 | method_version | `/method_version` | L32 | `synthetic-method-0.1` |
| 额外 | 温度与处理记录 | `/temperatures`、`/processing_history` | L10、L22、L35 | 不冒充 §3 明列项 |

同一 `native_grid_id` 与发布时间可被多田块共用，不表示各自独立观测（07 L36）。历史预报验证需核对当时可获得版本，重分析只能称重建/回放（07 L37）；本卡不实现该验证。

## 5. Result 固定案例、Run 时间与求解状态（E-04、E-06）

`samples/synthetic/result.json` 的排程与 `samples/synthetic/scene.json` 的 `constraints.departure_time` 共同对应 07 L100–123 的 synthetic 案例：

- `metrics.team_count = 1`；`constraints.departure_time = 2026-11-25T18:00:00+08:00`。
- 路线 O→A→B：A `18:30` 完成，B `19:20` 完成，均带 `+08:00`，与 07 L118 一致。
- C 为 `unscheduled`；`planned_start`、`planned_end`、`slack_s` 为 `null` 且各有点键原因。B 完成后最早 19:40 到 C、20:10 完成，超过 19:00 截止。
- `completed_task_count = 2`、`on_time_task_count = 2`、`solver.objective_value = 2`。
- `solver.solver_status` 按 07 L53 的“例如”处理为普通字符串，**不设 enum**。已知四值为 `feasible`、`optimal`、`infeasible`、`timeout`，列举非穷尽。
- 样例使用 `feasible`，未运行求解器且无最优性证明，`solver_version` 与 `proof_reference` 为 `null`；不标 `optimal`。
- 温度阈值、积分、空间代表性没有真实输入/固定程序输出，保留 `null + missing_reasons`，不编造。
- `intervals` 允许非空，仅定义带时区的 `start_at`/`end_at`；区间语义、阈值绑定和积分口径待 B 确认。P1 只证明结构不再被阻塞，不声称完成温度评估。

### 5.1 两类时间不混同（r4.1）

已完成 Run 的 `started_at`/`ended_at` 是**规划执行窗口**：`17:30–17:40+08:00`。它晚于 Weather `retrieved_at = 17:05+08:00`，早于 Scene `departure_time = 18:00+08:00`。当日 18:00 之后的作业时间只留在 `preparation_tasks`，不写回 Run 执行窗口。queued Run 的执行时间**必须为 null**，并可带原因；completed Run 必须有结束时间；failed 可入队后、开始前失败，不伪造 started_at。

## 6. 严格性、开放占位与待确认（A8）

**A8 实际结论：部分达标，不是原“每层 object 均关闭”的全部达标。** 07 已给出字段结构的 object 仍设置 `additionalProperties: false`；按既有明确例外，仅以下两个形状未定义且已登记的占位容器保持开放：

| 开放占位 | schema 路径 | 为何不关闭 |
|---|---|---|
| `material_capacity` | Scene `/$defs/Constraints/properties/material_capacity` | 07 L46 只说“若实现”，未给结构；不能以空封闭对象宣称永不可实现。 |
| `error` | Run `/properties/error` | 07 L62 提到错误但未给结构；保留扩展空间并登记待确认。 |

`intervals` 元素采用可追溯到 07 L21/L49 的最小 `start_at`/`end_at` 结构，保持 `additionalProperties: false`，不是开放占位。动态字段名映射使用 `patternProperties` 限制值类型，同时关闭未匹配属性。

| 待确认项 | 当前处理 | 需要谁确认 |
|---|---|---|
| `/time_window` | 仅 `start_at`/`end_at`，闭合并要求带时区 | A/B：时区、开闭区间与跨日语义 |
| `/field_refs` | 仅 `field_id` 引用 | A/B/C：是否绑定 Field revision、引用完整性规则 |
| `/input_summary` | 仅 request/scene/revision/operation | A/B：摘要字段与稳定性要求 |
| `/schedule` 包装 | 仅 `artifact_ref`，排程详情另见 preparation_tasks | A/B/C：包装是否保留、引用与内联边界 |
| `missing_fraction` 的 0–1 口径 | schema 暂按 0–1 比例校验，README 明示未定 | B：比例/百分比口径与计算分母 |
| `/constraints` 容器形状 | 明列字段 + `constraint_provenance`；depot 只存 ID | A/B：depot、任务映射、边、材料容量正式形状 |
| `/constraints/material_capacity` | 开放 object/null 占位；样例 null | A/B/C：是否实现及结构 |
| `constraint_provenance` 结构 | 每项 `source_id + is_demo_assumption` | A/B/C：provenance 正式结构、来源引用校验 |
| `/assumptions` | 临时字符串数组 | A/B：结构化假设字段 |
| `/metrics` | 明列 L49 字段与 §7 排程计数 | A/B：指标命名、温度变量词表、目标值语义 |
| `/metrics/intervals` | 非空允许；仅带时区起止时间 | B：区间语义、阈值绑定、积分口径 |
| `/preparation_tasks` | 明列 L52 字段；team_id/时间/slack 可空 | A/B：未排程字段语义与原因词表 |
| `/quality` | 仅 status + note，状态值未枚举 | A/B：质量状态与结构化指标 |
| `/sources` 的 processing_type | 字符串，不自造受控词表 | A/B/C：处理类型词表 |
| Field `source_id` 词表与跨对象引用 | geometry_source 显式绑定；crop/stage 非 unknown 时条件必填 | A/B/C：ID 词表与跨对象引用规则 |
| Field 面积算法与 CRS | 已补可空 `area_method`/`area_crs` 并强制原因 | B/C：正式方法/CRS 词表 |
| `/execution_environment` | 仅 runtime/version | B/C：真实环境字段 |
| Run `error` | 开放 object/null 占位 | C/B：错误结构、敏感信息边界 |
| `/series_id` | 临时格点序列引用 | A/B/C：是否与 native_grid_id 合并 |
| `/temperature_variable` | 字符串，不限定词表 | B：变量名与高度统计口径 |
| Artifact URL/checksum/purpose/format | 基础类型；URL 为 `.invalid` | C：访问实现与词表 |
| 操作词表、GoalProposal、独立 Constraints | 本卡不实现 | lead：后续卡范围 |

### 6.1 已决口径与已知道限制（r4）

- **J4 已决**：`/missing_reasons` 点键约定继续使用集中式点键正则，不给 PreparationTask 增加就地 `missing_reason`。集中式 `missing_reasons` 无法寻址数组元素；Result 任务沿用点键，Weather 温度已用元素就地原因。Result 任务配对由 `checks/validate.py` 的夹具级检查覆盖，并纳入 ADOPTION.md 变更通道。
- **J5 已决**：Field `geometry_source` 为可选显式绑定；不采用“未被引用即几何来源”的隐式约定。
- **J6 已决**：本卡不统一四个对象的 Source 形状；ADOPTION.md 给出字段对照，结构统一走变更通道。
- **J12 已决**：crop/stage 为 `unknown` 时可不提供来源；非 `unknown` 时 `crop_source`/`stage_source` 条件必填。
- 以上为 lead 在真人豁免 A/B 评审后做的临时决定，不是“A/B 已评审通过”。

## 7. 无效反例与机制正例（A9、B4、B5）

### 7.1 基础与条件反例（8 个）

| 文件 → schema | 违反规则 | 期望错误 JSON Pointer |
|---|---|---|
| `samples/invalid/scene.missing-revision.json` → Scene | 缺少 root `required` 中的 `revision` | `/revision` |
| `samples/invalid/field.bad-geometry.json` → Field | `/geometry/coordinates` 必须是数组 | `/geometry/coordinates` |
| `samples/invalid/weather-series.bad-time.json` → WeatherSeries | `/issued_at` 不带时区且不是 ISO T 格式 | `/issued_at` |
| `samples/invalid/run.bad-status.json` → Run | `/status = done` 不在 07 L70 状态枚举 | `/status` |
| `samples/invalid/result.missing-id.json` → Result | 缺少 root `required` 中的 `result_id` | `/result_id` |
| `samples/invalid/artifact.extra-property.json` → Artifact | root `additionalProperties: false` 拒绝 `unexpected_field` | `/unexpected_field` |
| `samples/invalid/run.completed-no-end.json` → Run | completed 状态但 `ended_at=null` | `/ended_at` |
| `samples/invalid/field.crop-no-source.json` → Field | crop 非 unknown 但缺少 `crop_source` | `/crop_source` |

### 7.2 新增反例 N1–N4

| 文件 → schema | 违反规则 | 期望错误 JSON Pointer |
|---|---|---|
| `samples/invalid/field.null-area-no-reason.json` → Field | `area_m2=null` 但 `missing_reasons.area_m2` 缺失 | `/missing_reasons/area_m2` |
| `samples/invalid/artifact.null-byte-count-no-reason.json` → Artifact | `byte_count=null` 但 `missing_reasons.byte_count` 缺失 | `/missing_reasons/byte_count` |
| `samples/invalid/weather.null-temperature-no-reason.json` → WeatherSeries | `temperatures[0].temperature_c=null` 但就地 `missing_reason` 缺失 | `/temperatures/0/missing_reason` |
| `samples/invalid/result.unknown-missing-reason-key.json` → Result | `task-c.unknown` 不匹配点键 `patternProperties` | `/missing_reasons/task-c.unknown` |

### 7.3 机制与状态正例（5 个）

| 文件 → schema | 证明内容 |
|---|---|
| `samples/synthetic/result.nonempty-intervals.json` → Result | 非空 `intervals` 整体通过，未放宽其他 required、时间或来源约束。 |
| `samples/synthetic/result.other-unscheduled-task.json` → Result | `task-d` 未排程，使用 `task-d.planned_start`、`task-d.planned_end`、`task-d.slack_s` 点键原因，整体通过。**仅结构正例**：field-d/task-d 不属于 fixture-three-fields，不得当数据样例抄用。 |
| `samples/synthetic/run.queued.json` → Run | queued 状态允许 started_at/ended_at 均为 null，并提供可选原因。 |
| `samples/synthetic/run.failed-before-start.json` → Run | failed 可尚未开始，started_at=null，ended_at 有值。 |
| `samples/synthetic/field.unknown-crop.json` → Field | crop/stage 均为 unknown 时，可同时不提供 crop_source/stage_source。 |

## 8. 离线检查方式

仓库不新增项目运行时依赖。检查脚本使用 Python 3.9+ 与 `jsonschema`，JSON 解析为纯 Python `json.load`；**Node 不是依赖**。本机实测 Python 3.14.0、jsonschema 4.26.0。安装检查依赖：

```bash
python -m pip install -r contracts/v0.1/checks/requirements.txt
python contracts/v0.1/checks/validate.py
```

`checks/required_content.json` 固化 07 §1 的 45 条原子必需内容与行号；B11 以该清单为分母，并与 README §2 双向比对。`$schema` 的 `https://json-schema.org/draft/2020-12/schema` 是标准标识符，豁免占位域名限制；数据/来源字段只允许 `.invalid` 占位。

## 9. 接口变更记录（E-07）

| 版本/日期 | 变更 | 兼容性 | 状态 |
|---|---|---|---|
| v0.1 / 2026-11-27 | 新增六对象 draft 2020-12 Schema、synthetic 有效样例、每对象无效样例、字段/单位/来源对照与变更记录 | 首次建立；未冻结 | 待 A/B 评审（已被真人豁免取代） |
| v0.1 r2 / 2026-11-27 | 修复缺失原因配对、温度元素就地原因、crop/stage 来源、面积方法/CRS、约束 provenance、点键正则、非空 intervals、Run 时间语义；开放两个已登记占位并新增 N1–N4/P1–P2 与可重跑检查 | 破坏性草案修订；生产接入前需按 r2 重新校验 | 已被 r3 取代 |
| v0.1 r3 / 2026-11-27 | Run 时间按 status 条件化；Field 增加显式 geometry_source 与 crop/stage 条件来源；证据脚本改真实计数、self-test 与 Node 容错；新增 ADOPTION.md 并记录真人授权豁免 | v0.1 内收口；采用后变更走 ADOPTION.md 通道 | 已被 r4 取代 |
| v0.1 r4 / 2026-11-27 | 统一 45 条文档口径与 CR 种子；批准链/source 优先级固化；检查脚本去 Node、可捕获 jsonschema 缺失、新增 requirements/固定基准/真 self-test/退出码探针；failed 允许未开始，unknown 夹具覆盖 crop/stage 两条件 | v0.1 内修订；Source 结构变更仍须升 v0.2 | 已被 r4.1 取代 |
| v0.1 r4.1 / 2026-11-27 | 删除 unknown-crop 的 stage 来源条目，sources 2→1，A5 来源条目总数 17→16；新增 AGENTS 契约入口、A/B 嵌套片段与 GitHub Actions 门禁；A5 固定来源条目 16 并加漂移探针；B11/A6 改真实 OK 并加重复行探针；queued 时间、CR 状态与文档口径收口 | v0.1 内修订；未提交、未推送、未运行真实 CI | 已采用，供 A/B/C 遵守 |

以 `scene_id + revision + run_id` 串联 UI、研究视图、导出与证据索引（07 L129）。本卡未实现路由、云端调用、求解或文件生成。
