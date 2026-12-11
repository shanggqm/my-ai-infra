# 跨仓库工作区契约

## 请求字段

请求以 UTF-8 JSON 保存，版本为 `1`。Agent 整理用户已提供的结构化输入，脚本将本地路径展开成绝对路径，并按统一规则生成 `<workspace>/workspace.request.json`。

| 字段 | 含义 |
|---|---|
| `version` | 固定为 `1` |
| `workspace` | 本次功能 workspace 的绝对路径 |
| `workspaceId` | 本次功能的稳定标识，用于默认分支和生成片段归属 |
| `title`、`goal` | 功能名称与共同目标 |
| `specs` | 共享资料来源及本次功能子目录 |
| `repositories` | 唯一仓库来源清单，字段为 `id`、`source` 和可选 `base` |
| `members` | 各成员及所属仓库、职责、分支、配置覆盖与复用选择 |
| `tools`、`skills` | 可选的 workspace 级显式配置选择，成员选择优先 |

`specs.kind` 支持 `directory`、`git`、`new`。`directory` 使用已有普通目录；`git` 使用本地 Git checkout 或 Git URL，并准备本次功能的 specs worktree；`new` 表达用户已选择创建共享目录。已有来源通过 `specs.source` 指定。`featurePath` 是 specs 内的相对子目录，按该路径读取本次资料并写总览。Git 来源可指定 `base`、`branch`。

`repositories` 按仓库登记，`members` 按参与方登记。backend-a 与 backend-b 使用相同 repository 标识时，从同一个 Git 来源创建各自 worktree。成员字段如下。

| 字段 | 含义 |
|---|---|
| `id` | 唯一成员名称，用作 `worktrees/<id>` 目录名 |
| `repository` | 对应 repositories 中的 id |
| `role` | 用户已明确的职责，可省略 |
| `branch` | 可选分支名，省略时采用包含 workspaceId 与成员名的默认值 |
| `tools`、`skills` | 可选成员配置覆盖 |
| `reuseExisting` | 用户明确选择复用已有分支或工作区时设为 true |

请求示例如下。

```json
{
  "version": 1,
  "workspace": "/Users/example/Documents/workspaces/order-cancel",
  "workspaceId": "order-cancel",
  "title": "订单取消",
  "goal": "完成订单取消的前后端开发",
  "specs": {
    "kind": "directory",
    "source": "/Users/example/Documents/order-specs",
    "featurePath": "features/order-cancel"
  },
  "repositories": [
    { "id": "frontend", "source": "/Users/example/code/order-web", "base": "main" },
    { "id": "backend", "source": "git@github.com:example/order-api.git", "base": "main" }
  ],
  "members": [
    { "id": "frontend-a", "repository": "frontend", "role": "前端" },
    { "id": "backend-a", "repository": "backend", "role": "后端接口" },
    { "id": "backend-b", "repository": "backend", "role": "后端数据处理" }
  ]
}
```

## 固定请求的含义与价值

`workspace.request.json` 保存本次工作区的准备目标，包括功能标识、共同目标、资料来源、仓库、成员及显式配置选择。固定名称和根目录位置便于用户审阅、后续会话发现和脚本重试。

- 脚本复用创建流程的输入校验与规范化函数，统一字段顺序、两空格缩进、末尾换行和默认值。同一规范化结构化输入生成相同文件内容及 SHA-256 哈希。
- 本地路径统一展开，workspace 根路径解析为实际路径。成员默认分支为 `codex/<workspaceId>-<memberId>`，省略 role 时以 member id 展示职责。仓库和成员数组保留输入顺序，tools/skills 去重并保留选择顺序。
- 功能标识、成员名称、仓库和业务职责由用户输入及 Agent 的整理结果决定。自然语言重新整理可能产生差异，已生成文件提供后续操作的稳定输入。
- 未显式指定的 tools/skills 继续遵循配置继承机制，未指定的 base 在实际创建时固定为提交。实际解析结果保存在执行登记中。跨机器重建时需要核对本地路径、配置和 Git 来源。
- `--prepare` 先执行预检，再在 workspace 锁内复核并生成文件。生成采用临时文件与原子发布，已有相同请求直接复用，已有不同请求返回冲突，用户原文和文件格式得以保留。
- 创建前核对固定请求与本次输入，执行期间保存状态时复核请求文件。规范化请求哈希写入 `.mai-workspace.json`，已有执行登记要求请求及个人库一致。

| 文件 | 保存内容 | 更新时机 |
|---|---|---|
| `workspace.request.json` | 本次准备目标与显式输入 | 首次准备或创建时由脚本生成，后续使用同一文件 |
| `.mai-workspace.json` | 请求快照和哈希、实际路径、基线提交、配置、进度、错误与恢复信息 | 创建过程中逐步骤保存 |
| `WORKSPACE.md` | 供用户和成员阅读的目标、成员清单、准备结果和启动材料 | 从本轮执行结果生成 |

固定请求便于确认准备目标、追溯执行依据和恢复中断任务。已有 workspace 缺少该文件时，从 `.mai-workspace.json` 的 `request` 字段取得原输入，再调用准备或创建流程恢复固定文件，原请求哈希及已完成步骤保持一致。

## 配置与基线

首次创建从来源 checkout 读取有效 mai 配置。成员显式 tools/skills 优先，其次使用 workspace 级显式选择，再使用来源仓库有效选择。没有仓库配置时，沿 mai 的个人默认机制读取，并在结果中标明来源。

调用 mai init 时显式传入本成员实际采用的 tools/skills，安装状态由目标 worktree 的 mai 初始化建立。来源配置中的 projectId 按现有 worktree 身份逻辑处理。个人 Skill 从同一个人库取得。

本地仓库省略 base 时固定调用 checkout 的 HEAD。Git URL 来源克隆后固定实际基线提交。worktree 检出所选提交，来源目录未提交的规则或资产定制如需携带，按用户指定资料与授权单独处理。

## 产物与路径

```text
workspace/
├── workspace.request.json # 固定创建请求
├── .mai-workspace.json     # 实际执行登记
├── specs/                 # Git specs 或新建 specs
│   └── WORKSPACE.md
├── repos/                 # 按需创建的远程来源
└── worktrees/
    ├── frontend-a/
    │   ├── .agents/workspace-context.md
    │   └── mai-specs/
    └── backend-a/
```

已有普通 specs 目录可以位于 workspace 外部，按实际路径引用。总览位置为实际 specs 目录下的 `featurePath/WORKSPACE.md`；省略 featurePath 时使用 `WORKSPACE.md`。生成器核对文档归属并保留用户内容。

`.mai-workspace.json` 登记请求和实际步骤结果，包括来源、配置、分支、提交、成员路径、错误与恢复信息。总览将这些结果转为所有成员可读的介绍。各成员上下文记录自身身份、specs 总览、伙伴目录和已确认职责。

规则入口以 worktree 根目录为路径基准，要求读取 `.agents/workspace-context.md`。实际 AGENTS 与 CLAUDE 共用正文时去重写入，独立规则源分别处理。

## 脚本参数与执行

```bash
# 也可用带引号的 heredoc 将结构化 JSON 直接传入标准输入
node scripts/create-workspace.mjs --prepare --file - < /path/to/input.json
node scripts/create-workspace.mjs --file /path/to/workspace/workspace.request.json --check
node scripts/create-workspace.mjs --file /path/to/workspace/workspace.request.json --home /path/to/personal-store
node scripts/create-workspace.mjs --file /path/to/workspace/workspace.request.json --mai /path/to/package/bin/my-ai-infra.mjs
```

`--prepare` 接受输入文件或 `--file -` 标准输入，执行校验并生成固定请求，返回 `requestPath`、`requestHash` 和规范化 `input`。此步骤只创建 workspace 根目录和请求文件。`--prepare` 与 `--check` 互斥。原有任意 `--file` 输入仍可使用，默认创建流程也会保存固定请求。

`--check` 执行只读预检并输出计划。远程来源的实际配置和基线在取得来源后核验，预检中保留待检查状态。创建使用同一请求，逐成员执行现有 mai init 的内部计划、revision、冲突与恢复流程。

`--allow-removals` 表达已有明确授权覆盖目标项目预览中的移除动作。相关项目规则要求确认时，先列出具体动作及影响。默认冲突处理沿 mai 的 merge 机制，实际 skipped 或未完成状态保留在结果中。

已有路径、分支或登记与请求不一致时，报告冲突。对已确认复用的成员，仍核验 Git 来源、实际分支和路径。通过固定请求文件重试时复用已完成且仍有效的步骤，目标外部修改需要重新核对。

成员已经初始化后，重试读取目标当前有效配置，保留成员通过正常 mai 操作作出的后续选择。doctor 健康时继续核验上下文，历史初始化报告保留在登记中。初始化需要恢复时，使用当前目标配置。脚本默认给实际 init 传 `--no-removals`，由 apply 在锁内检查最终计划；`--allow-removals` 表达移除授权并省略该限制。

Git specs 的未提交资料在预检中列出。需要直接使用这些资料时选 `kind: directory`；明确指定 `base` 时按该提交准备 specs worktree。

## 状态与交付

成员准备结果按实际执行记录，至少区分 worktree 创建、mai 初始化、成员上下文和规则入口。失败时保留已完成成员，记录失败步骤及下一次可继续的入口。specs 尚不可写时在清单和终端记录总览待同步。

交付包含 workspace 路径、固定请求和执行登记路径、specs 总览、成员配置与路径、实际检查、错误和启动材料。文件检查与宿主真实加载分别记录，尚未运行的宿主验证标为未验证。各成员业务 Feature 与开发进度由其原有 mai 工作流维护。

创建脚本在 stdout 返回 JSON，在 stderr 展示工作区摘要和完整 worktree 表。JSON 的 `members` 登记代码成员，`specs` 登记共享资料类型、路径及实际准备状态，`worktrees` 列出本次计划的代码和 Git specs worktree，并通过 `created` 记录已确认创建的结果。`overviewWritten` 表示本轮总览实际写入成功。总览同步保存同一摘要与清单，Git specs 还记录来源 checkout 和基线提交。最终用户答复展示上述绝对路径、可点击的总览链接、数量与清单，并附启动材料。
