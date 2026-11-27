# Qoder 版本选择与三人协作操作
核实：2026-11-24。产品界面随版本变化；找不到入口时在 Qoder 本地任务选择 qoder-helper 查询，不用旧教程猜按钮。

## 1. 主流程与版本差异

推荐：三人独立 Qoder CN 个人账号 + 当前桌面客户端 + 同一 Git 远程仓库 + 每人独立本地副本。C 使用一个固定账号负责 Cloud Agents 与 Sites。

| 功能 | 国内版 | 国际版 | 对本队的决定 |
|---|---|---|---|
| 编程任务、工作区 | 当前桌面文档提供 | 当前桌面文档提供 | 各人打开自己的源码副本 |
| 智能体团队 | 个人与企业可用；CN VPC 暂不支持 | 个人与企业可用 | 每人先配 1 位负责人、1 位审查员 |
| 项目／讨论 | Teams、Enterprise；个人版无 | Teams、Enterprise；个人版无 | 用 Git 的 Issue/PR 协作，不依赖购买 |
| Skills | 桌面在扩展中创建/导入 | 桌面相应入口 | 技能来源文件进仓库，各自导入并检查 |
| Sites | 支持；Free 无数据库/存储 | 支持；Free 无数据库/存储 | C 实测自己套餐能力和公开访问 |
| Cloud Agents | 使用 CN 对应控制台与凭据 | 使用国际版对应控制台与凭据 | 统一一个区域；不假定会话或凭据可跨版复用 |

没有核实的账号互通、额度继承、免费云计算时长不做承诺；这不影响使用 Git 交换代码。
国际版与 CN 的模型列表、SDK 包名、凭据路径可能不同，按对应版本文档与锁定版本安装。不能把国际版 SDK 示例替换域名后就假定可用于 CN。
依据：[CN 智能体团队](https://docs.qoder.cn/qoder/custom-agent-teams)、[国际版 Agent Team](https://docs.qoder.com/qoder/custom-agent-teams)、[CN 项目](https://docs.qoder.cn/qoder/projects)、[国际版 Project](https://docs.qoder.com/qoder/projects)、[CN Sites](https://docs.qoder.cn/qoder/sites)、[国际版 Sites](https://docs.qoder.com/qoder/sites)。

## 2. 三种协作分清楚

1. 真人协作：A/B/C 独立账号、独立副本、通过仓库共享代码与文档。
2. 开发智能体协作：每个人控制的负责人和审查员，帮助实现与检查本模块。跨设备列表不代表可以把三个独立个人账号无条件组成一个团队。
3. 应用运行时：终端用户在沙盘提出目标，Cloud Agent 组织计算。这个 Agent 不承担随意修改生产代码的工作。

三人的聊天不会因为使用相同文件夹名称而自动共享。共同事实写进仓库；交接提供提交号与文件，不只发聊天截图。

## 3. 开工前 30–60 分钟（内部建议）

全员：
- 更新客户端，记录“Qoder CN 桌面 / Qoder IDE / CLI”等准确产品名称和版本。
- 验证账号可用模型、Sites、Cloud Agents、智能体团队入口。个人账号看不到“项目”属于已知功能范围。
- 由 C 记录 capability-check：功能、账号区域、实测步骤、结果、日期、下一步。
- 确认实名认证、大学生认证与天池组队信息；证明材料私下保管。
- 不共享个人登录或 PAT；正式站点账号的接管与费用由团队内部事先约定。

C：
- 建立源码仓库与 .gitignore；排除密钥、个人配置、原始隐私截图、大型数据和构建缓存。
- 选定统一运行版本与包管理器，实际安装成功后固定锁文件。
- 复制 docs/plan，建立根 AGENTS.md、contracts/、docs/handoffs/、docs/evidence/。
- 给 A/B 仓库访问权限，由他们各自克隆。此步骤由你们操作，本包没有替你们创建或邀请。

## 4. 目录所有权

| 路径（建议） | 主维护人 |
|---|---|
| apps/web/src/map、interaction、research、components、styles | A |
| services/compute、data/catalog、docs/methods | B |
| services/gateway、cloud、tests/integration、docs/release | C |
| contracts、根配置、依赖锁文件、AGENTS.md | C 统筹，变更须通知 A/B |
| docs/handoffs、docs/evidence | 各人写自己文件，C 汇总 |

A/B 需要新依赖或接口变化时先发一条明确变更请求；C 合入公共部分后，双方更新。不要各自维护一份名字相同而字段不同的 Scene。

## 5. 日常 Git 协作

每人用自己的仓库副本。以下为操作示例，仓库地址使用团队实际地址。

~~~text
git clone <团队仓库地址> minus3-app
cd minus3-app
git switch main
git pull --ff-only
git switch -c feat/a-map-shell
~~~

B 用 feat/b-scene-compute；C 用 feat/c-cloud-bridge。完成小任务后：
~~~text
git status
git diff
git add <本任务具体文件>
git commit -m "feat: 完成一个明确变化"
git push -u origin <当前分支名>
~~~

在仓库平台创建 PR/MR，附目标、改动、真实验证、未完成项与证据编号。C 检查后合并 main。A/B 下一项任务从更新后的 main 建新分支。

不使用覆盖式压缩包互传，不在同一共享目录同时运行多个写代码任务，不强制推送公共 main。发现未提交改动先保存和说明，不用 reset --hard 清理。
分支过期或冲突时把冲突文件交给其主维护人协商处理；合并后运行受影响的检查。C 是集成人，不代表其提交免审。

## 6. Qoder 中如何开始

桌面主流程：
1. 选择“编程”，关联自己的源码目录。
2. 检查执行位置、分支和目录。
3. 加入 01、07、自己的 03/04/05 文档；需要时加入 08、09。
4. 上方执行者选择自己的智能体团队，输入本轮具体任务。
5. 检查实际读取的约定，执行后看差异、产物和验证输出。
6. 取证、写交接，再提交仓库。

若同一人在同一仓库同时启动两个会修改代码的任务，使用独立 Worktree。桌面任务输入区的执行模式中选择 Worktree 和起始分支；仓库需要已有提交。三人已经使用独立克隆时，不必再为“协作”额外创建 Worktree。[新任务](https://docs.qoder.cn/qoder/new-task)、[Worktree](https://docs.qoder.cn/qoder/execution-environments)

IDE 备选：
- Editor 中使用 Agent/Experts；不照搬旧版 Quest 操作，当前文档已有不同入口。
- 用文件引用加入上述规划；项目规则可经设置中的 Rules 配置。
- Experts 会先规划，再根据当前界面确认执行。[Experts 文档](https://docs.qoder.cn/user-guide/editor/experts-mode)
- AGENTS.md 与 Rules 的自动加载以对应客户端文档及实际读取结果为准；初次启动显式要求读文件，避免误认为规则已生效。[IDE Rules](https://docs.qoder.com/user-guide/rules)

## 7. 可复用深度使用：三个小能力

建议由对应负责人让 Qoder 创建并验证：
- A：minus3-ui-check，检查地图操作、图层状态和研究面板联动。
- B：minus3-science-check，检查来源、单位、缺失值、阈值、网格与可重复性。
- C：minus3-release-check，检查契约、真实云端链路、公开访问和证据索引。

桌面在“扩展 → 技能 → 添加技能”创建或上传，然后在任务中输入 / 选择并做一次小任务。源码版本放进仓库，每人导入后确认实际加载版本。普通项目文件和已安装技能是两个概念，不假定 Git 拉取后客户端已经自动安装。[桌面 Skills](https://docs.qoder.cn/qoder/skills)

IDE/CLI 有项目级 .qoder/skills 路径支持，但同名优先规则随产品文档不同。本队使用唯一名称并只保留一份有效版本，不用重复安装来试优先级。[IDE Skills](https://docs.qoder.cn/user-guide/skills)

Cloud Agents 中的 Skill 需单独上传并绑定，记录其真实版本；本地安装不会自动等于云端已配置。[Cloud Skills](https://docs.qoder.cn/cloud-agents/agent-skills)

## 8. 每天两次对齐（团队建议）

开始前 10 分钟：说明当前提交、今天交付物、公共接口变化、依赖谁。
结束前 15 分钟：A/B/C 各演示一个实际结果；C 合并可用部分，记录新的集成版本。
每次交接必须含：输入版本、改动路径、接口变化、测试实际结果、证据编号、下一项阻塞。见 09。

评审轮换：B 核对 A 的数据表达，C 独立检查 B 的计算，A 从用户操作检查 C 的链路。正式合并仍由 C 操作。

## 9. 有企业空间时怎样升级

可选增强，不是本队启动前提：
项目中新建“零下三度”，关联仓库，用项目邀请链接加入成员；把 09 的任务做成 Issue，分别设置真人 owner 和 Agent/Team 执行者。需要讨论时从 Issue 发起，决定回写 Issue。项目关联仓库不会自动克隆或授予所有任务访问权。代码仍通过分支和 PR/MR 合并。[CN 项目操作](https://docs.qoder.cn/qoder/projects)

站点的“允许访问”不等于共同编辑权；发布仍由 C 统一操作。若账号实际支持更多编辑协作，以其权限页面为准。

