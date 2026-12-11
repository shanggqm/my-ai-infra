# my-create-workspace 方案评审

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 当前结论 | 修订设计、实现回归及安装包验收通过，真实宿主自动加载等未验证项见测试记录 |
| 初次发现 | 3 项 P1，2 项 P2，下文保留历史依据，当前处置见末尾 |
| 评审对象 | [技术设计草案](../design/TECH_DESIGN.md) |

## 总体判断

用户明确各成员沿原有 mai 流程独立开发，specs 提供全局资料，来源仓库配置直接继承，初始化总览写入 specs。修订方案按这些要求收敛，文件级校验复用现有 mai init；统一仓库级 Feature 与新增 CLI revision 参数的要求撤回。下文记录初次评审事实和建议，末尾记录当前处置。

## P1-01 同一仓库多个 worktree 的 Feature 归属尚未确定

设计允许 backend-a 和 backend-b 来自同一后端仓库，并在各成员开始开发时分别创建本地 Feature。现有 Feature 编号器按调用目录下的 mai-specs 与 ROADMAP 分配编号，没有跨 worktree 的统一分配入口。

隔离验证中，backend-a 和 backend-b 独立初始化相同 slug 后，都生成了 `999-order-cancel`。两者会分别写 `BRIEF.md`、`design/TECH_DESIGN.md` 和默认评审路径。合并时可能出现同名文件不同内容，若采用不同 slug，仍可能出现一个编号对应多个 Feature 的情况，现有编号检查会报告冲突。

影响发生在本方案已经支持的“同一后端仓库两个成员”路径中。共同功能、repository、member 和本地 Feature 需要明确关联，否则各成员的阶段产物归属与最终合并方式无法确定。

修正要求如下。

- 在 workspace 登记中区分共同功能身份、仓库级本地 Feature 与成员任务，记录实际 Feature 路径。
- 同一仓库的多个成员共用一个逻辑 Feature，明确共享规格、设计、索引的写入者，以及各成员的任务或局部结果路径。
- 定义本地 Feature 的建立和传播时点，让后续阶段调用能够沿用登记的路径。现有自动 Feature 创建发生前必须能识别已有绑定。
- 增加同仓库双成员完成任务后合并分支的验证，核对 Feature 编号、文档路径及唯一有效来源。

这些规则可以在首次开发任务时建立，初始化阶段至少需要留下明确的接续约定。 [设计中的本地 Feature 建立方式](../design/TECH_DESIGN.md) · [编号器读取范围](../../../assets/skills/my-create-feature/scripts/init-feature.mjs:231) · [编号与目录生成](../../../assets/skills/my-create-feature/scripts/init-feature.mjs:263)

## P1-02 “保留已有配置”的继承来源不明确

设计承诺保留已有工具、Skill 选择和项目定制，但新 worktree 会检出所选提交。来源 checkout 中未提交或未追踪的配置、规则和 Skill 定制可能没有出现在目标 worktree。当前 projectConfig 只读取传入目录的 `.my-ai-infra.json`，缺少时使用个人默认配置。

隔离验证将源 checkout 的未提交配置设为 Claude Code 和 1 个 Skill。创建新 worktree 后读取配置，得到默认 Codex 和 16 个 Skill。单独对新 worktree 调用 mai init 无法实现来源配置的自动继承。

修正要求如下。

- 明确配置优先级，例如本次显式选择、目标已有配置、用户选择继承的来源配置、个人默认值。
- 在创建前读取和登记各成员最终采用的 tools/skills，以及对应来源。再次执行使用已登记的有效选择，并对用户新要求和外部变更进行核对。
- 来源配置涉及当前包不存在的个人 Skill 时，报告具体依赖和可做部分。
- 对未提交规则和 Skill 定制列出是否携带的差异。保留源 checkout 与将内容带入新 worktree分别记录。
- projectId 沿既有项目身份规则处理，避免通过整份配置复制误绑定独立仓库。

此项需要明确继承语义，用户可以选择新 worktree 采用独立配置。 [设计的配置保留承诺](../design/TECH_DESIGN.md) · [初始化配置选择](../design/TECH_DESIGN.md) · [配置读取与默认值](../../../src/project.mjs:96) · [worktree 已有行为测试](../../../test/worktree.test.mjs:203)

## P1-03 独立预览的 revision 没有传到执行阶段

设计脚本先运行 mai 只读预览，再执行 init。当前 CLI 的 plan 返回 revision，但 init/sync 接受的参数中没有预览 revision。init 内部重新计算计划，随后将这次内部预览的 revision 传给 apply。

如果 workspace 预览后项目文件、工具选择或个人资产发生变化，后续 init 会基于新现场执行。现有 apply 能保护本次 CLI 调用内部的预览到写入过程，workspace 外层已经展示的计划尚未和这次调用绑定。

修正要求是将已确认的成员 revision 传到实际 apply，并保持重新预览后才能执行变化计划的行为。可以增加一个受校验的 CLI 参数复用现有 apply，避免在 workspace 脚本中重建装配逻辑。新增测试应在外层 plan 和 init 之间修改受管文件或资产，确认旧计划执行被拒绝且变更得到保留。

这属于单项目装配接入的必要改动，应加入设计的实现任务。 [设计的预览与执行流程](../design/TECH_DESIGN.md) · [CLI 参数清单](../../../src/cli.mjs:90) · [CLI 内部预览与 apply](../../../src/cli.mjs:175) · [apply 的 revision 校验](../../../src/project.mjs:293)

## P2-04 Skill 的首次调用方式和 helper 解析需要落到具体入口

设计提出调用已有 mai CLI 和扩展后的 worktree helper，但新 Skill 的最初安装作用域、独立导入场景和 helper 查找方式尚未确定。新 Skill 位于某成员目录时，不能假设同作用域也已选择安装 my-create-worktree。现有全局 setup 的固定 Skill 集合也没有包含这类辅助 Skill。

建议明确一个首版可用入口，例如从已安装该 Skill 的项目或用户 Skill 目录调用，启动时解析实际 mai 可执行文件、包版本与随包 helper，并固定本次使用的来源。将所需 helper 能力的检查放在克隆前，精确报告缺失资源。

本机默认 Git 2.33.1 不支持 `worktree list --porcelain -z`，使用系统 Git 2.39.5 后 worktree 测试通过。此结果说明应检测实际 Git 能力，启动 Node.js 的环境与其派生 Bash 环境采用相同 Git 路径。 [设计的 helper 依赖](../design/TECH_DESIGN.md) · [现有 helper 的能力要求](../../../assets/skills/my-create-worktree/SKILL.md:15) · [全局入口选择](../../../src/store.mjs:240)

## P2-05 本机上下文的 Git 生命周期需要一个明确默认值

设计会在项目规则源写 workspace 入口，并创建包含本机路径和成员角色的上下文文件。设计已说明规则可能被 Git 追踪，但将后续处理交给项目约定，尚未定义新文件的默认提交属性、复用 worktree 的旧绑定处理和 workspace 失效后的读取行为。

如果开发者执行 git add -A，本机绝对路径和某个成员的角色可能进入提交。后续克隆或功能合并后，Agent 可能读取已经失效的路径和身份。

建议规则中采用可长期保留的通用读取入口，本地上下文记录并校验当前 workspace 与 member 绑定。缺失或身份不匹配时报告关联失效。明确上下文文件的本地保存方式，以及用户选择提交可移植协作材料时的路径转换方式。一个 worktree 的活跃绑定发生变化时展示差异，并按已有用户选择处理。

验证应覆盖成员分支合并后的规则入口、共享规则源去重、旧 workspace 路径失效及重绑定。 [上下文文件与入口](../design/TECH_DESIGN.md) · [设计已有的提交注意事项](../design/TECH_DESIGN.md)

## 复用现有能力的判断

- 保留按成员执行 mai 初始化与现有加锁、备份和恢复能力。
- 保留 worktree helper 的基线和冲突行为，通过显式目标路径扩展完成嵌套布局。
- 保留共享 specs 与本地 mai-specs 的根目录边界，外部文档采用实际引用路径。
- 初始化阶段给出工作区准备结果与下一步提示，开发环境和业务集成状态按实际任务验证。

执行状态字段在实现前需要补到 workspace-contract 中，至少包括实际来源目录、基线提交、成员配置、worktree/init/context 各步骤结果、revision 和恢复入口。直接沿现有逐步骤恢复方案补齐即可。

## 初次评审时执行的验证

1. 静态检查设计、CLI 参数与执行入口、项目配置读取、规则源、worktree helper 和 Feature 编号器。
2. 在 `/tmp` 隔离目录运行 Feature 双成员创建验证，确认两个目录都分配 `999-order-cancel`。
3. 在 `/tmp` 隔离 Git 仓库运行配置继承验证，确认未提交来源配置没有随 worktree 出现。
4. 运行 `node --test test/worktree.test.mjs test/existing-project.test.mjs test/infra.test.mjs`，为测试进程选择系统 Git 2.39.5 后通过。
5. 中文路径用例改用 `fileURLToPath` 解析 CLI 实际路径后，在隔离目录执行等价 CLI 初始化成功，工具选择为 claudecode/copilot。

Git 选择仅作用于测试进程环境，隔离材料保存在临时目录并清理。本次运行验证支持评审发现及现有基础能力判断。

## 当前处置与复核

| 初次项 | 当前处置 | 依据 |
|---|---|---|
| P1-01 | 收敛为现有 Git 文档合并行为，撤回统一本地 Feature 的要求 | 用户明确每个成员在自己的 worktree 独立运行 mai，specs 作为全局可读资料 |
| P1-02 | 已明确设计方案 | 首次读取来源仓库有效 tools/skills，将实际选择传给新 worktree 的 mai init；同一次恢复采用登记配置 |
| P1-03 | 通过流程简化解决，撤回新增 CLI 参数的要求 | 外层展示 workspace 成员/路径/配置计划，直接调用现有 mai init，内部继续使用 revision/apply |
| P2-04 | 已明确调用流程 | 从已经安装该 Skill 的当前仓库会话调用，由 Skill 执行各成员 mai init；helper 路径和 Git 能力在创建前检查 |
| P2-05 | 用户保留自动恢复策略待决 | 说明目录移动或成员身份变化引起的失效，首版使用前检查并报告关联失败 |

总览路径同步调整为 specs 中的 `WORKSPACE.md`，多功能资料目录可使用本次功能子目录。总览包含共同目标、全部成员及路径、采用的配置、worktree/init/context 实际结果、失败与恢复入口、检查状态和启动方式。成员上下文引用该总览。

对 revision 方案进行了独立只读复核。已有 CLI 在 init 调用内部生成计划并将 revision 传给 apply，apply 加锁重算并逐文件复核。外层计划只描述 workspace 创建与配置选择时，可以直接复用该能力。若后续产品要求确认整批文件预览后延迟且严格按该预览执行，再引入外层 revision 绑定。

本次静态复核确认当前设计覆盖用户澄清，Feature 路径、规则链接、实际 helper 依赖和来源配置行为沿既有机制处理。实现时仍需验证配置继承、specs 总览输出、重复执行与宿主加载。初次隔离验证和现有测试结果保留为实现参考。

## 实现后的记录

上述修订已实现，当前验证见 [测试与交付记录](../test/TEST_PLAN.md)，独立实现审查发现及修复见 [代码评审](code_review.md)。实际移除限制通过 init 的可选 --no-removals 在 apply 锁内检查，外层文件预览流程沿用户澄清的范围处理。
