# my-create-workspace 技术设计

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 状态 | 实现及隔离验收完成，实际宿主自动加载与跨平台验证见测试记录 |
| Profile | simple |
| 有效需求来源 | 当前用户请求与本文件“需求依据与验收” |
| 模板 | 按本次多仓库初始化任务定制 |

## 需求依据与验收

用户要求以一个功能为单位组织 workspace，由用户提供共享 specs 与前端、后端等仓库地址，为参与方创建 worktree、完成 mai init，并留下伙伴目录、共同目标和共享资料的上下文。一个仓库可以产生多个参与方，例如 backend-a 与 backend-b。用户随后明确授权开始实现。

用户进一步明确以下边界。

- specs 是本次 workspace 的全局资料目录，成员按需读取 API、方案和需求等文件。
- 每个成员在自己的 worktree 中沿用原有 mai 开发流程，本地 Feature 和阶段产物按原流程维护。
- 每个仓库继承自己的 mai 配置，Skill 代为在新 worktree 执行初始化。
- 创建结束后，workspace 的全局介绍、成员路径和实际初始化结果写入 specs。
- 工作区失效后的恢复策略待定，首版按实际路径核验和报告关联失败。

| AC | 可判定条件 |
|---|---|
| AC-01 | 根据共同功能、workspace 路径、specs 来源和成员清单生成创建计划，准确标出每个仓库来源、目标目录、分支和基线 |
| AC-02 | 支持本地仓库和 Git URL，同一后端仓库的多个参与方使用独立 worktree 与分支，并共享一个 Git 仓库来源 |
| AC-03 | 对每个参与 worktree 运行现有 mai 初始化能力，首次创建继承其来源仓库的有效 tools/skills 配置，本次显式选择优先，保留目标已有规则和用户定制并记录结果 |
| AC-04 | 各 worktree 的适用规则入口可发现本地 workspace 上下文，上下文列出共同目标、自身身份、共享 specs、全部伙伴及对应路径 |
| AC-05 | 成员上下文说明 specs 为全局资料来源，各成员沿用原有本地 mai 流程，现有项目装配保持根目录边界 |
| AC-06 | 再次执行相同请求时复用已完成且仍有效的步骤，遇到不同分支、路径占用、文件外部修改等差异时返回准确冲突 |
| AC-07 | 某成员失败后保留已完成成员与恢复信息，结果列出失败阶段和重试入口，全部必要条件满足后才报告工作区准备完成 |
| AC-08 | 在 specs 中生成 workspace 总览及各成员实际初始化结果，返回按成员生成的启动命令与首次任务提示，注明目录权限及验证状态 |
| AC-09 | 脚本生成固定 workspace.request.json，规范化内容与哈希稳定；预检、创建、重试使用同一请求；保护已有不同请求并支持旧执行登记恢复，同时说明请求与执行状态的含义 |

## 产品输入

Skill 名称为 `my-create-workspace`。description 聚焦“为一个功能建立跨仓库工作区，准备共享规格、独立 worktree、mai 初始化和伙伴上下文”。按用户描述收拢输入，缺少关键来源、目标或工具选择时集中询问。已有输入充分时直接生成计划。

必需输入如下。

- 本次功能名称、简短目标、workspace 根路径。
- specs 来源，可以是本地目录或 Git 仓库，也可以由用户明确选择新建目录。已有规格时可指定本次功能文档或 Feature 路径。
- 每个参与方的唯一名称、仓库地址和职责。仓库地址支持本地 checkout、HTTPS Git URL、SSH Git URL。
- 所用工具，可统一指定，也可按成员覆盖。已有项目选择优先保留，用户显式覆盖按请求执行。

可选输入包括基线 ref、分支名、现有 worktree、共同协调者及职责细分。成员名称用于路径，仓库身份用于复用 Git 来源，两者分别登记。角色与任务可以先记录用户已明确的部分，未明确的拆分留待开发安排。

示例自然语言调用如下。

```text
使用 my-create-workspace 创建订单取消功能工作区。
workspace 为 ~/Documents/workspaces/order-cancel。
specs 来自 ~/Documents/order-specs，本次资料为 features/order-cancel。
frontend-a 来自 ~/code/order-web，负责前端。
backend-a 和 backend-b 都来自 git@github.com:example/order-api.git。
两者分别负责接口与数据处理。
基线为 main，工具选择 codex 和 claudecode。
```

分支名遵循各仓库约定。没有指定时提出包含功能和成员名称的默认值，Codex 环境默认使用 `codex/` 前缀。执行前展示实际采用的默认值及基线提交。本地来源未指定 base 时采用调用 checkout 的 HEAD，保留现有 worktree Skill 的语义。远程来源先取得默认 checkout，再将其实际 HEAD 固定为基线，不凭仓库名字猜测 main/master。

## 生成目录

在 specs 采用独立 Git worktree 或新建目录的情况下，默认布局如下。

```text
order-workspace/
├── workspace.request.json
├── .mai-workspace.json
├── specs/
│   └── WORKSPACE.md
├── repos/
│   └── order-api/
└── worktrees/
    ├── frontend-a/
    │   ├── .agents/workspace-context.md
    │   ├── .my-ai-infra.json
    │   └── mai-specs/
    ├── backend-a/
    └── backend-b/
```

`repos/` 仅在需要克隆远程来源时创建。本地原仓库继续作为 Git 来源。两个后端成员从同一克隆仓库派生。各 worktree 的 Git 管理文件依赖该来源目录，后续移动工作区需要核验和修复 Git 登记。

specs 的处理由来源决定。

| 来源 | 处理 |
|---|---|
| 用户已有本地普通目录 | 直接登记实际路径并复用，可位于 workspace 外部 |
| 本地 Git 仓库 | 在 `specs/` 创建本次功能的独立 worktree，登记分支和基线 |
| Git URL | 克隆到 `repos/`，再在 `specs/` 创建独立 worktree |
| 用户明确选择新建 | 创建 `specs/` 目录，登记共同目标与已有素材，后续按授权编写规格 |

外部普通目录若需要复制到 workspace 内，作为用户明确选择的素材复制动作执行，并标明复制时间和来源。共享 specs 编辑职责交给指定协调者。specs 需要 mai 阶段能力时也可初始化为规格工作目录，所用工具和资产沿实际需要选择。

Git specs 的 worktree 只包含所选提交。用户指定资料含未提交修改或未追踪文件时，在计划中列出差异，按用户选择复用当前 specs checkout 或显式携带这些资料，创建后核对本次文档实际可读。

## 工作区产物

### 固定创建请求

为支持跨会话重试与恢复，固定保存本次准备目标，对应 AC-09。

由 `src/workspace.mjs` 复用现有规范化与预检实现，在 workspace 根目录生成 `workspace.request.json`。Agent 负责整理结构化输入，脚本负责字段顺序、JSON 格式、本地路径和默认分支。`--prepare --file -` 支持标准输入生成，随后对返回的 `requestPath` 预检和创建。原有文件输入及直接创建继续支持，并自动保存固定请求。

固定请求保存准备目标，执行登记保存实际配置、基线、进度和结果。准备过程只写入根目录和请求，预检保持只读。生成采用 workspace 锁与临时文件原子发布，已有相同请求保持原文，已有不同请求报告冲突。执行保存状态时复核请求快照，登记规范化哈希和请求路径。已有执行登记缺少请求文件时从其 request 快照恢复，保持原哈希及已完成步骤。

同一规范化结构化输入的生成结果确定。自然语言到仓库、成员及职责的整理仍由 Agent 按用户信息完成，已保存请求作为后续会话和重试的稳定依据。省略的配置与基线继续在实际创建中解析，并保存在执行登记里。

### workspace 清单

`.mai-workspace.json` 是成员与路径的执行登记源，使用 version 字段。包含 workspace ID、共同目标、specs 来源与实际路径、仓库来源、成员配置、执行进度和实际基线。供所有成员读取的介绍和初始化结果由它生成到 specs。下面展示关键字段，运行状态按执行过程填写。

```json
{
  "version": 1,
  "workspaceId": "order-cancel",
  "title": "订单取消",
  "goal": "支持符合条件的订单取消并完成前后端联调",
  "specs": {
    "source": "/Users/example/Documents/order-specs",
    "path": "/Users/example/Documents/order-specs",
    "featurePath": "features/order-cancel",
    "overviewPath": "features/order-cancel/WORKSPACE.md",
    "owner": "coordinator"
  },
  "repositories": [
    { "id": "frontend", "source": "/Users/example/code/order-web" },
    { "id": "backend", "source": "git@github.com:example/order-api.git" }
  ],
  "members": [
    {
      "id": "frontend-a",
      "repository": "frontend",
      "path": "worktrees/frontend-a",
      "branch": "codex/order-cancel-frontend-a",
      "role": "前端",
      "tools": ["codex", "claudecode"]
    },
    {
      "id": "backend-a",
      "repository": "backend",
      "path": "worktrees/backend-a",
      "branch": "codex/order-cancel-backend-a",
      "role": "后端接口",
      "tools": ["codex", "claudecode"]
    },
    {
      "id": "backend-b",
      "repository": "backend",
      "path": "worktrees/backend-b",
      "branch": "codex/order-cancel-backend-b",
      "role": "后端数据处理",
      "tools": ["codex", "claudecode"]
    }
  ]
}
```

workspace 内路径优先记录相对路径，外部来源记录经检查的实际绝对路径。Git URL 中的凭据不得写入清单或日志。远程 origin、Git common directory 与实际 commit 用于来源核验，仓库路径和短名称用于展示，不能单凭 URL 合并项目记忆身份。

### workspace 总览

总览默认写入 `specs/WORKSPACE.md`。用户指定了 specs 中的功能子目录时，写到该目录的 `WORKSPACE.md`，在清单中登记 `overviewPath`。例如共享 specs 仓库包含多个功能时，本次总览可为 `specs/features/order-cancel/WORKSPACE.md`。已有同名文档需要核对生成归属，保留用户内容。

总览供所有成员和用户读取，包含共同目标、共享资料、成员职责、仓库与 worktree 路径、分支与基线、继承的 mai 配置、创建和初始化结果、失败及恢复入口、实际检查与启动方式。这里记录的是本次 create-workspace 的执行情况。各成员的业务开发进度沿原有 mai 记录维护。

每个成员的结果至少区分已创建 worktree、mai 初始化完成、上下文已建立和待处理问题。失败或部分完成也写入总览。specs 尚不可写时，执行清单和终端报告保留结果并标记总览待同步，重试核验后补写。

### 各成员本地上下文

每个 worktree 创建普通文件 `.agents/workspace-context.md`，示例内容如下。

```markdown
# 本次功能工作区

共同目标为订单取消。本成员为 frontend-a，负责前端。

路径以本 worktree 根目录为基准。

- workspace 总览位于 /Users/example/Documents/order-specs/features/order-cancel/WORKSPACE.md。
- workspace 登记源位于 ../../.mai-workspace.json。
- 共享规格位于 /Users/example/Documents/order-specs/features/order-cancel。
- backend-a 位于 ../backend-a，负责后端接口。
- backend-b 位于 ../backend-b，负责后端数据处理。

开始任务时读取本仓库规则、workspace 总览和本次相关共享规格。
默认修改本成员 worktree 内的文件，伙伴代码用于接口核对与联调参考。
共同规格由 coordinator 维护，需要变更时回传依据并由协调者同步。
伙伴 worktree 展示该分支当前文件，跨仓库集成使用已约定提交版本验证。
任务交付关联共同验收条件，分别回传产物、实际检查、接口变更与待验项。
```

在 mai 初始化形成的实际规则源中，追加一个带 workspace ID 的短入口，要求开始本次功能时读取 `.agents/workspace-context.md`，注明相对路径基准为 worktree 根目录。Codex 的 AGENTS 与 Claude Code 的 CLAUDE 可能共用规则源，需去重写入。独立规则源分别处理。保留规则正文和现有入口软链接关系。

上下文文件由清单生成，写入前校验快照或 hash，外部修改时合并核对。生成器登记自己管理的片段，重复执行更新对应片段。文件链接检查证明路径可达，真实宿主是否加载仍通过启动会话读取验证。桌面会话的访问能力由宿主配置决定。

## 共享 specs 与本地 mai 的衔接

specs 提供本次功能的全局文档，包括已有需求、API、设计和 workspace 执行总览。每个成员保留自己的 `mai-specs/`，在自己的 worktree 内沿用原有 Feature 创建、设计、实现、评审和测试流程。成员上下文指引其读取本次相关的全局资料，并按现有阶段契约在本地产物中登记实际使用的来源。

同一后端仓库的 backend-a、backend-b 可以独立运行 mai。各自分支上的文档变更按现有 Git 工作流处理。成员初始化与伙伴发现基于 workspace/member 身份，Feature 编号沿既有 mai 机制分配。

本次创建负责关联路径、初始化和全局介绍。跨仓库任务调度和业务联调在后续任务中按授权安排，共享文档的具体维护职责可记录用户已确认的部分。

## 每个仓库的 mai 配置继承

首次创建成员时，读取其实际来源 checkout 的有效 mai 配置，例如 `mai config --project <来源仓库> --home <本次个人库>`，登记 tools/skills 和来源目录。新 worktree 创建后，使用这些选择调用现有 CLI。

```bash
mai init --project /path/to/worktree \
  --tools codex,claudecode \
  --skills my-create-feature,my-create-design,my-implement-code \
  --home /path/to/personal-store --yes
```

示例参数以该成员实际读取到的选择替换。本次用户显式选择优先。同一仓库的多个成员分别继承该仓库的有效配置。远程 URL 来源使用克隆后的配置，缺少仓库配置时沿 mai 的个人默认规则生成选择并记录来源。

读取 tools/skills 与写入安装状态分别处理，安装状态由新 worktree 的 mai init 建立。个人 Skill 使用同一个人库，projectId 按现有 worktree 身份规则处理。规则和资产内容由当前版本 mai 装配，来源目录的未提交定制如需携带，在计划中列出对应资料和处理方式。

恢复未完成的初次初始化时采用登记配置。已经初始化的成员重试时读取目标当前有效配置，保留其通过正常 mai 操作作出的后续选择；doctor 健康时继续核验上下文。历史初始化报告保留，本轮完成判断使用当前检查证据。

## 预览与执行

workspace 外层计划展示成员、来源、目录、分支、基线和采用的 mai 配置。逐成员调用现有 mai init，由该调用生成文件级计划、处理冲突并将内部 revision 传给 apply。apply 的加锁、写入前复核和异常恢复沿既有实现执行。

workspace 默认向 init 传 --no-removals，apply 在锁内对实际计划检查移除动作。已有明确移除授权时，--allow-removals 省略该限制。普通 init/sync 调用沿原有默认行为执行。

独立文件级 plan 可用于查看当前情况，其返回值属于读取时快照。首版执行采用 init 当时的有效资产。若以后增加用户确认整批文件预览、延迟执行且严格保持该预览内容的流程，再将外层 revision 贯穿到 apply。

## 执行流程

1. 从已安装该 Skill 的当前仓库会话收拢输入，读取来源仓库的 README、AGENTS/CLAUDE、mai 配置和 worktree 约定，识别同仓库的多个成员。校验目录重叠、分支和现有 Git 登记，展示有效配置来源及准备动作。
2. 写入请求清单及步骤状态，在 workspace 范围加锁。远程来源按请求克隆，本地来源解析 HEAD，固定实际基线。网络读取失败记录原始原因，认证由用户已有 Git 凭据机制处理。
3. 创建 specs 和各成员 worktree。采用稳定成员 ID，已存在的目录只有在 Git 来源、分支、登记和清单一致时复用。有冲突时保留现场并收拢需要选择的差异。
4. 将继承的 tools/skills 传给各成员的 mai init，复用内部文件级计划、revision 和恢复能力。沿用相同个人库和包版本，并记录 complete、skipped、恢复路径与 nextSteps。
5. 对完成初始化的成员生成上下文和规则入口，把 workspace 全局介绍与每个成员的实际创建结果写入 specs 中的总览。规则尚为空时记录需依据仓库事实补全的部分，入口生成和完整规则准备分别报告。
6. 检查 Git 状态、mai doctor、成员路径、共享文件可读性和规则入口，返回启动命令及首次任务提示。仍有冲突、初始化缺口或关联路径错误时保持部分完成状态。

依赖顺序按仓库和成员处理，mai 写入仍使用现有锁。首版串行准备各成员便于准确恢复。实际开发会话可以并行执行。

## 与现有实现的接入

| 位置 | 设计动作 |
|---|---|
| `assets/skills/my-create-workspace/SKILL.md` | 输入收拢、过程编排、差异处理与结果说明 |
| 同 Skill 的 `scripts/create-workspace.mjs` | Node.js 22+ 脚本处理清单、Git 调用、CLI 调用、状态和上下文生成，运行时使用标准库 |
| 同 Skill 的 `references/workspace-contract.md` | 清单字段、路径、写入片段和重试契约 |
| `assets/skills/my-create-worktree/scripts/create-worktree.sh` | 增加显式 `--path` 目标路径，和 `--dir` 互斥；保留原调用默认值、冲突行为与 Git 校验 |
| `src/cli.mjs` 与 `src/project.mjs` | 复用 plan/init/doctor，增加可选 --no-removals 与 apply 锁内移除检查 |
| `catalog/skills.json`、`manifest.yml`、相关资源文档 | 实现时登记新辅助 Skill、附属资源及使用入口 |

用户从已通过 mai init 安装该 Skill 的当前仓库会话调用 my-create-workspace，Skill 代为对新成员执行 mai init。新 Skill 脚本通过已安装 mai CLI 执行装配，源码开发环境使用实际包入口；显式传项目和个人库，避免从错误 cwd 初始化。解析实际 CLI 所属包中的 worktree helper 并核对所需能力，在克隆前检查 Git/Node.js，使用同一可执行来源。Git 和 CLI 命令使用结构化参数调用，保留带空格、中文和特殊字符的合法路径。

worktree helper 扩展是本方案的实现依赖。当前 helper 的 `--dir` 仅接受 primary checkout 旁的单个目录名，无法直接表示 `workspace/worktrees/member`。增加 `--path` 后，统一复用现有分支、基线、目录占用与登记检查，新增目标父目录检查。新 Skill 要求该能力存在，缺失时准确报告资源版本。

初始化已有 worktree 时，执行 mai init/sync 保持当前配置。代码仓库与个人库分别登记，两个后端 worktree 可按现有 projectId 规则共享同仓库偏好，前端与后端保持各自项目身份。workspace 身份属于功能协作上下文。

## 文件一致性与失败恢复

多仓库创建涉及 Git 登记、文件装配和共享登记，各步骤按成员保存结果与 hash。已有请求清单和 workspace 锁用于防止同一工作区被同时初始化。文件使用临时文件原子替换，更新前复核读取 revision，保留外部修改。

某成员 init 失败时，沿用 mai 自身恢复路径，已成功成员保留。若 worktree 已创建而上下文写入中断，重试先核验来源、分支与路径，再从缺失步骤继续。恢复信息包括仓库 commit、branch、mai 输出、生成文件、错误和下一步。Git 失败若留下分支或目录，先登记实际现场再决定继续方式。

用户或适用项目规则限制删除时，创建流程保留现有文件，涉及删除的装配动作在执行前明确列出并取得相应授权。分支、仓库、已有文件和用户配置的冲突保持现有保护语义。

根规则可能已由 Git 追踪，新上下文追加会表现为当前 worktree 的修改，应在交付中列出。workspace 路径与临时分支信息具有本机、本功能属性，提交到团队公共规则前按项目约定处理。首版将本地上下文留在 workspace 准备结果中，提交决策由当前任务授权决定。

失效指的是记录的路径或成员身份与实际现场不匹配。例如 specs 目录被移动后旧地址无法读取，或另一个 checkout 读取了此前成员的绑定。上下文中要求使用前核验路径和自身成员关联，异常时报告具体失效位置。自动修复、迁移和清理策略留为用户待决事项。

## 启动与权限

为各成员生成明确 cwd 的命令，例如下面的前端会话。

```bash
cd /path/to/order-workspace/worktrees/frontend-a
codex --sandbox workspace-write \
  --add-dir /path/to/order-workspace/specs \
  --add-dir /path/to/order-workspace/worktrees/backend-a \
  --add-dir /path/to/order-workspace/worktrees/backend-b

claude --add-dir /path/to/order-workspace/specs \
  --add-dir /path/to/order-workspace/worktrees/backend-a \
  --add-dir /path/to/order-workspace/worktrees/backend-b
```

实际命令按登记的 specs 路径生成。Codex sandbox 参数按用户选定权限模式生成，示例采用 workspace-write。CLI 的 add-dir 可带来额外可写权限，目录授权与任务职责分别说明。用户仅要求读取伙伴代码时，根据宿主实际支持的权限配置准备命令；跨目录读取是否需要额外声明通过当前配置核验。上下文中的写入约定属于 Agent 指令，操作系统限制由宿主沙箱实现。

需要会话读取 workspace 根清单和总览时，核验根目录读取权限，受限环境显式增加相应目录权限。共享工作区并发修改同一文件仍需指定写入者。

首次任务提示要求读取本地规则、本地 workspace 上下文、specs 中的 workspace 总览和相关全局资料，按需读取伙伴接口文件，复述自身职责后沿原有 mai 流程执行。初始化 Skill 生成启动材料，启动多个会话需遵循宿主能力和实际授权。

## 实现任务与验证

| 顺序 | 任务 | 对应 AC |
|---|---|---|
| 1 | 完成输入清单、来源去重、路径预检和只读计划 | AC-01、AC-02 |
| 2 | 扩展 worktree helper 并保持旧调用兼容 | AC-02、AC-06 |
| 3 | 完成来源配置读取、可重试创建脚本及现有 mai init 调用 | AC-03、AC-06、AC-07 |
| 4 | 在 specs 生成执行总览，并生成成员上下文和规则入口 | AC-04、AC-05、AC-08 |
| 5 | 输出启动材料，登记 Skill 与分发资源 | AC-08 |
| 6 | 执行隔离集成测试、Skill 行为案例和分发验证 | 全部 |

回归覆盖本地双仓库、远程源在本地测试仓库模拟、同仓库双成员、中文空格路径、规则共享与独立规则、已有配置、未提交源修改、路径和分支占用、中途失败与重复执行。新测试针对跨仓库恢复和上下文入口的具体回归风险，并复用现有 Git/mai 隔离测试设施。

实现阶段执行 `npm run verify`、分发资源变化后的 `npm run release:check` 和新增 Skill 的行为案例。实际 Codex/Claude 会话验证需检查它能发现自身身份、全部伙伴、有效共享规格并遵循职责，人工或宿主验证结果单独保存。开发环境准备、业务代码实现和联调属于后续任务，验收状态按实际证据分别记录。

## 当前验证与待决项

设计采用以下默认选择供用户核对。

- 一个 workspace 对应一个跨仓库功能。
- 各成员 worktree 继承各自来源仓库的 mai 配置并分别初始化。
- specs 提供全局资料和 workspace 执行总览，各成员独立沿用原有 mai 开发流程。
- 外层展示 workspace 创建计划，文件级并发校验复用 mai init 内部的 revision/apply。
- 本地普通 specs 目录可直接复用，Git specs 来源默认创建本次功能 worktree。
- 本次职责以初始化与上下文准备为范围，后续开发调度按具体任务授权安排。
- 工作区失效后的自动修复策略待用户后续决定。

当前已完成脚本、Skill 资产和登记。全量回归（343 项）、分发验收、安装包中的 workspace 创建与已安装 Skill 解析通过；独立 Agent 执行 Skill 并沿规则入口读取伙伴资料通过。具体证据及实际宿主自动加载、Windows、真实远程认证等未验证项见 [测试与交付记录](../test/TEST_PLAN.md)。
