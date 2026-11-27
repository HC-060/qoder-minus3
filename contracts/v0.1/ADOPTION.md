# contracts/v0.1｜契约介绍、遵守与变更通道

状态：**v0.1 已采用（r4.1），供 A/B/C 遵守**。依据真人 2026-11-27 授权，豁免 `docs/plan/07_接口与数据契约.md` L2 的 A/B 评审门禁；这不是“A/B 已评审通过”。后续变更必须走本文件 §6 通道，不得静默改契约。

## 1. 六对象用途与必需字段速查

| 对象 | 一句话用途 | 原子必需内容条数 |
|---|---|---|
| Scene | 固定一次分析的区域、时间窗、田块、来源、约束与假设版本。 | 10 |
| Field | 描述一个田块的几何、面积、质量、作物/阶段及各自来源。 | 6 |
| WeatherSeries | 保存格点气象依据、原始元数据、温度序列与处理记录。 | 7 |
| Run | 记录一次异步执行的请求、场景版本、状态、执行窗口与环境。 | 7 |
| Result | 暴露输入摘要、空间/曲线/排程引用、指标、质量、求解状态与来源。 | 7 |
| Artifact | 描述大图层或文件产物的受控读取地址、校验和有效期。 | 8 |
| **合计** |  | **45** |

计数口径只有一种：**07 §1 的原子必需内容条数**。一行可映射多个 schema 路径，但不按路径数放大分母。固定基准见 `checks/required_content.json`，字段/单位/行号对照见 README §2。

## 2. 四条硬口径

### 2.1 单位

- 气温存储为 **°C**，时间间隔存储为 **秒**，长度存储为 **米**，面积存储为 **m²**。
- 显示亩/公顷只做转换，不改存储值；不得把显示换算值写回契约字段。
- 积分、插值、阈值比较和面积计算方法必须来自固定程序或真实输入，并保留方法/版本/CRS。

### 2.2 时间

- 所有时间使用 ISO 8601，必须带 `Z` 或 `±HH:MM`。
- 天气的 `issued_at`、`retrieved_at`、`available_at`、`valid_times` 不得混同。
- Run 的 `started_at`/`ended_at` 是规划执行窗口；当日作业时间只留在 Result 的 `preparation_tasks`。
- queued Run 的 started_at/ended_at **必须为 null**；fetching/computing/validating/completed 必须有 started_at；failed 可尚未开始；completed/failed/cancelled 必须有 ended_at；尚未开始的 cancelled 可保留 started_at=null。

### 2.3 缺失值

- 缺失数值使用 `null` 并附原因；**0 不代替缺失**。
- Field、Artifact、Result metrics、Weather 元数据使用 schema 强制配对；Weather 温度数组使用元素就地 `missing_reason`。
- 集中式 `missing_reasons` 无法寻址数组元素；Result 任务沿用点键，Weather 温度已用元素就地原因。Result 任务配对由检查脚本的夹具级检查覆盖。

### 2.4 来源

- 来源条目 `data_kind` 只能取六值：`observation`、`forecast`、`reanalysis`、`remote_sensing_inference`、`user_input`、`synthetic`。
- `cached` 只是获取方式，不是数据类别；缓存仍保留原始日期、有效期和来源。
- synthetic 必须显式标记，不得把合成数据写成观测或验证。
- Scene / Field / WeatherSeries / Result 的 `data_kind` 不得替代 sources；Run / Artifact 的 `data_kind` 仅夹具标记，生产来源由 `run_id` / `scene_id+revision` 串联。
- `$schema` 的 `https://json-schema.org/draft/2020-12/schema` 是标准标识符，豁免占位域名限制；数据/来源字段只允许 `.invalid` 占位。

## 3. A/B/C 遵守清单

### A（前端/交互）

必须：

- 按 README §2 和 schema 读取字段；数据不足时显式显示，不用精细渲染暗示精细准确率。
- 显示时间注明时区；显示单位换算不得回写存储值。
- 将 synthetic、缓存回放、真实调用明确区分。
- 只展示有证明的 `optimal`；`completed` 不等于预测准确或全部任务可完成。

禁止：

- 编造观测、阈值、产量、减产金额、挽回金额或保险收益。
- 把 `unknown` 显示为已确认作物/阶段。
- 把凭据、令牌、私人路径或原始私密日志放入公共对象、前端或截图。

### B（计算/数据）

必须：

- 数值来自固定程序或真实输入；保留原始分辨率、高程处理、缺失值和方法版本。
- 按 °C、秒、米、m² 存储；面积另存方法与 CRS。
- 记录来源、处理类型、版本、获取时间；不得重复降尺度。
- 无求解器证明不得标 `optimal`；历史预报验证核对当时可获得版本。

禁止：

- 用 0 代替缺失，或为凑齐元数据编造值。
- 把合成案例的 20/40/30 分钟当作农事常数。
- 把敏感性试验称为置信区间，或把准备完成称为免受冻害。

### C（契约/网关/集成）

必须：

- 用 `python contracts/v0.1/checks/validate.py` 验证契约改动。
- 保持 `scene_id + revision + run_id` 串联；新 revision 不覆盖基线。
- Artifact 通过受控地址按需读取，不把巨型图层塞进 Agent 回复。
- 结构统一、字段增删、语义变化走本文件 §6 变更通道。

禁止：

- 静默改 schema、样例或单位口径。
- 在未验证前声称云端接入、求解或文件生成成功。
- 将开发中的任意代码执行权直接暴露给访客。

## 3A. 给 A/B 的嵌套 AGENTS.md 片段

可将以下原文粘入未来 `apps/AGENTS.md` 或 `services/compute/AGENTS.md`；本卡不替 A/B 创建这些文件。

```text
## 契约遵守（v0.1 已采用）

- 契约以 contracts/v0.1 为准；字段速查见 README §2 的 45 条，采用与变更流程见 ADOPTION.md。
- 单位存 °C / 秒 / 米 / m²，显示换算不改存储值；时间一律 ISO 8601 带时区；发布/抓取/有效时间不混同，Run 执行窗口与作业窗口不混同。
- 缺失用 null + 原因，0 不代替缺失；来源按 data_kind 六值标记，synthetic 必须显式标，不得当真实数据引用。
- 无求解器证明不标 optimal；completed 不等于预测准确或任务全完成；数据不足必须显式显示。
- 改契约或消费契约的代码，前后都要跑 python contracts/v0.1/checks/validate.py 并贴真实输出；不得静默改契约，不够用走 ADOPTION 变更通道。
```

## 4. 如何跑检查

从仓库根执行：

```bash
python -m pip install -r contracts/v0.1/checks/requirements.txt
python contracts/v0.1/checks/validate.py
```

依赖与版本：

- **Python 最低 3.9**；脚本实测 Python 3.14.0。
- `jsonschema==4.26.0`，固定在本机实测版本。
- JSON 解析使用纯 Python `json.load`；**Node 不是依赖**。
- 这些是开发检查工具，不新增项目运行时依赖。
- jsonschema 缺失时脚本打印安装提示并非零退出，不抛 traceback。

两种跑法：

- **本地**：按上面两条命令执行。
- **GitHub Actions**：`.github/workflows/contracts.yml` 在 `pull_request`、`push:main` 和手动触发时，用固定 Python 3.12 安装同一 requirements，再运行同一 `validate.py`。Python 3.12 满足脚本 ≥3.9 要求，且是 ubuntu-latest runner 的常用稳定版本。首次真实 Actions 运行需提交/推送并获真人授权；本地复现不等于 CI 已运行。

可当证据的输出：

- `B2`：全部 JSON 纯 Python 解析。
- `B3/C3`：schema 元校验、正例通过、invalid 的 errors 数与 JSON Pointer。
- `C4`：queued+null、failed+null start 接受，completed+null end 拒绝。
- `B6/B7/C7`：provenance、geometry/crop/stage 来源绑定与条件必填。
- `B8/B9`：开放占位可扩展、Run 时间顺序。
- `B11`：固定 45 条基准与 README 双向覆盖、漏项自测。
- `A7`：六顺序独立枚举与排程基准。
- `A5 SELFTEST`：真实 URL、凭据样式字符串、本机路径三类内存副本均走同一条 `scan_value` 路径并被检出。

只是提示或上下文的输出：

- `TOOLS`：工具版本，不证明业务正确。
- `A6 COUNT_NOTE`：记录任务卡 17 项笔误；07 L32 为 16 项，CR-010 已关闭。
- `A8 STATUS partial...`：明确报告原“全部关闭”未完全达标，两个占位按决定开放。
- `ALL_DECLARED_CHECKS_OK`：总结行，不能替代上述分项证据。

## 5. 已决口径表（r4）

以下四项是 **lead 在真人豁免 A/B 评审后做的临时决定**，不是 A/B 评审结论。

| 编号 | 决定 | 理由 | 依据 |
|---|---|---|---|
| J4 | 任务级 null 原因继续用集中式点键正则；不给 PreparationTask 加就地 `missing_reason`。 | 避免两套原因语义并行；集中式原因无法寻址数组元素，Result 任务由夹具级检查覆盖，Weather 温度已用元素就地原因。 | 07 L24、L52；N4/P2 正反例。 |
| J5 | Field 增加可选 `geometry_source`，显式引用 sources 的 source_id。 | 不让“未被引用”隐式代表几何来源。 | 07 L9、L19、L22。 |
| J6 | 本卡不统一 Scene/Field/WeatherSeries/Result 的 Source 形状。 | 避免顺手扩大范围；按对象读取，结构统一走变更通道。 | 07 L22；下表。 |
| J12 | crop/stage 为 `unknown` 时可不提供来源；非 unknown 时条件必填。 | 按 07 L9“与其来源或 unknown”的字面结构处理。 | 07 L9。 |

### J6：四对象 Source 字段对照

| 对象 | source_id | data_kind | processing_type | version | retrieved_at | 绑定用途 |
|---|---|---|---|---|---|---|
| Scene | 有 | 有 | 有 | 有 | 有 | `constraint_provenance.source_id` |
| Field | 有 | 有 | 有 | 有 | 有 | `geometry_source` / `crop_source` / `stage_source` |
| WeatherSeries | 无 | 有 | 有 | 有 | 有 | 当前无来源 ID 绑定 |
| Result | 无 | 有 | 有 | 有 | 有 | 当前无来源 ID 绑定 |

## 6. 变更通道

### 6.1 触发条件

出现以下任一情况必须发起变更请求：

- 开发中发现字段不够用、形状不对或类型不符。
- 两个模块对同一字段的语义冲突。
- 需要新增/删除/重命名字段，或改变 required/conditional 规则。
- 需要改变单位、时间、缺失值、来源或版本判据。
- 需要统一 Source 形状或容器键名、调整任务级原因机制或关闭/开放占位容器。

### 6.2 变更请求模板

```text
变更请求 ID：
触发场景：
影响对象与字段（schema 路径）：
当前行为 / 期望行为：
兼容性影响（新增可选 / 破坏性 / 数据迁移）：
需要重跑哪些检查（B2/B3/B11、C3/C4/C7、A3–A9）：
涉及样例（synthetic / invalid）：
依据（07 行号 / 真实日志 / 固定程序输出）：
批准人：
记录位置（README §9 / ADOPTION.md / 其他）：
```

### 6.3 版本判据与批准链

优先级从高到低：

1. **凡触及 Source 结构（记录形状或容器键名）一律 v0.2**，不适用“新增可选字段走 rN”的宽松口径。
2. **v0.1 内 rN 修订**：新增可选字段、新增样例、修复校验脚本、补充说明、不改变既有字段语义或存储单位，且现有调用方可在不迁移数据的情况下继续工作。**rN 修订由 lead 批准；C 不自批。**
3. **必须升 v0.2 并通知 A/B/C**：删除/重命名字段、改变 required、改变单位/时间/缺失值语义、破坏既有样例、改变 Source 结构或容器键名、改变任务原因机制、改变排程基准。**v0.2 由 lead + 真人批准。**
4. 任何变更都要更新 README §9；破坏性变更还要在 ADOPTION.md 记录迁移影响。

### 6.4 不得静默改契约

- 未提交变更请求前，不修改 schema 或让样例“迁就”实现。
- 不用删除反例、放宽既有约束或写死成功文案的方式凑绿。
- 变更批准后，先改契约与样例，再跑全量检查，最后通知 A/B/C。

### 6.5 已登记待确认项 → 变更请求种子

| 种子 | 状态（OPEN/CLOSED） | 触发场景 | 影响对象/字段 | 建议检查 |
|---|---|---|---|---|
| CR-001 | OPEN | 需要跨日/开闭区间语义 | Scene `/time_window` | B2/B3/B11、A4 |
| CR-002 | OPEN | 需要田块 revision 引用完整性 | Scene `/field_refs` | B3/B11 |
| CR-003 | OPEN | 输入摘要需要哈希或更多字段 | Result `/input_summary` | B3/B11 |
| CR-004 | OPEN | 排程引用与内联边界调整 | Result `/schedule` | B3/B11 |
| CR-005 | OPEN | `missing_fraction` 改用百分比或明确分母 | Weather/Result `missing_fraction` | B3、A4/A6 |
| CR-006 | OPEN | material_capacity 或 Run error 需要正式结构 | Scene/Run 开放占位 | B3/B8/A8 |
| CR-007 | OPEN | 统一四对象 Source 记录形状及容器键名（`data_sources` vs `sources`） | Scene/Field/WeatherSeries/Result | B3/A5/B11；必须升 v0.2 |
| CR-008 | OPEN | 任务级 null 原因改为就地结构 | Result PreparationTask | B3/A4/A9；必须升 v0.2 |
| CR-009 | OPEN | intervals 需要阈值绑定/积分语义 | Result `/metrics/intervals` | B3/B11；必须升 v0.2 |
| CR-010 | CLOSED | lead 任务卡“17 项”为笔误，07 L32 确为 16 项，无需变更 | WeatherSeries 元数据数量 | A6 |
| CR-011 | OPEN | J3：`solver.objective_value` 可空却无原因键/条件配对 | Result `/solver/objective_value` | B3/A4；改 conditional → v0.2 |
| CR-012 | CLOSED | B11 分母已改固定清单并补根属性断言 | `checks/required_content.json`、README §2、validate.py B11 | B11；扩展需求另开 CR |
| CR-013 | OPEN | I-12：约束字段改名对照表与 `duration_source` 可选化 | Scene `/constraints` | 文档 rN；可选化 v0.2 |
| CR-014 | OPEN | I-13：`valid_times` 与 `temperatures[].valid_at` 双真源一致性 | WeatherSeries | B3/A6；v0.2 |
| CR-015 | OPEN | I-16：`spatial_layers`/`curves` 空数组语义 | Result | 先 rN 文档；加字段则 v0.2 |
| CR-016 | CLOSED | README 字段归属已修正 | README §5 | rN 文档 |

CR-010 CLOSED：07 L32 为 16 项，lead 任务卡笔误已确认。CR-012 CLOSED：修复位置为 `checks/required_content.json` 与 `checks/validate.py` 的 B11。CR-016 CLOSED：修复位置为 README §5。其余未关闭项均为 OPEN。
