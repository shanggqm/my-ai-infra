---
name: "my-create-workspace"
description: "为一个功能创建跨仓库 workspace，准备共享 specs、独立 worktree、继承各仓库 mai 配置并生成伙伴上下文。用于前后端分仓库协作、多仓库功能开发或创建功能工作区。"
compatibility: "需要 Node.js 22+、支持 worktree list --porcelain -z 的 Git、Bash 3.2+ 和当前 my-ai-infra 包；从已安装本 Skill 的仓库会话调用。"
metadata:
  author: "andy"
  source: "assets/skills/my-create-workspace/SKILL.md"
---

# 创建跨仓库功能工作区

围绕一个功能建立 workspace，为各成员创建独立 worktree、执行 mai 初始化，并把共同目标、伙伴路径和实际准备结果写入共享 specs。各成员在自己的 worktree 中沿用原有 mai 开发流程，按需读取共享 API、需求和方案。

## 解决的问题

多仓库下同一功能的参与方在各仓库并行开发时，共享规格、伙伴路径和共同目标没有统一落点：每个会话各自收集事实，人工对齐容易过时，上下文互相不可见。没有本 Skill 时，这些协作事实靠人工约定维护，成本高且容易出错。

本 Skill 以功能为单位建立 workspace，把共同目标、成员职责、伙伴路径和实际准备结果落到共享 specs 与各成员的本地上下文。各成员在自己的 worktree 沿用原有 mai 开发流程，按实际路径读取共享规格与伙伴信息，围绕同一功能在同一工作区协作——一个共享上下文替代多份人工对齐，开发更高效，也更精准。

## 职责边界

本 Skill 只负责工作区的准备，不承担准备之外的工作。

- 只创建与初始化：生成 worktree、执行 mai 初始化、写共享总览和成员上下文；不代写需求、方案、代码、测试或评审。
- 不进入后续阶段：各成员的业务 Feature、设计、实现、评审和测试沿各自原有 mai 流程独立进行，本 Skill 不编排也不自动触发。
- 不执行联调与验收：跨仓库集成、前后端联调和最终验收属于后续任务，以实际运行证据为准。
- 不自动修复失效工作区：路径移动或成员身份不匹配时只核验并报告，恢复、迁移和清理策略由用户决定。
- 不替成员合并或同步代码：分支与文档变更按各仓库自己的 Git 工作流处理。

## 准备输入

读取当前仓库的 README、适用规则和已有 workspace 约定，收拢以下输入。

- workspace 绝对路径、功能标识、名称和目标。
- specs 来源，可为已有普通目录、Git 仓库或用户明确选择的新目录；已有资料可指定本次功能的相对子目录。
- 仓库清单，每个仓库提供唯一标识、来源地址和可选基线。
- 成员清单，每个成员提供唯一名称、所属仓库和已明确的职责；同一仓库可以有多个成员。
- 本次显式工具或 Skill 选择、分支及复用选择。缺少显式选择时继承来源仓库有效 mai 配置。

来源支持本地 checkout 与 Git URL。Agent 将用户描述整理为契约规定的结构化输入，保留用户给出的仓库、基线和职责。脚本统一展开本地路径、补齐默认分支和职责展示值，使用固定字段顺序及格式生成 `<workspace>/workspace.request.json`。关键输入缺失时集中询问，已有信息充分时直接准备请求。完整字段和示例见[工作区契约](references/workspace-contract.md)。

## 创建与核验

1. 调用本 Skill 的[创建脚本](scripts/create-workspace.mjs)，通过 `--prepare --file -` 传入结构化 JSON，由脚本校验并生成固定请求文件。准备结果包含实际路径和请求哈希。已有请求时读取并复用，差异按具体冲突处理。随后对返回的 `requestPath` 执行 `--check`，核对目录、成员、来源、分支、配置继承和远程来源的待检查项。
2. 预检通过后，用同一固定请求文件执行创建，失败重试继续使用该文件。脚本解析实际 mai 包与 worktree helper，创建来源和 worktree，再逐成员调用已有 mai 初始化能力。保持本次个人库与包来源一致。
3. 已有目录、分支、Git 登记或 workspace 绑定有实质冲突时，回传具体对象和可用选项。已有明确复用选择时通过 `reuseExisting` 表达。保留现场，按选择重试。
4. 核对返回的成员状态、错误和恢复入口，以及 specs 中的 `WORKSPACE.md`、各成员 `.agents/workspace-context.md` 和适用规则入口。部分完成时说明已完成成员和待处理步骤，再按已有授权继续可恢复工作。
5. 返回实际 workspace、specs 总览和成员路径，附固定请求文件路径、执行登记路径、所选工具的启动命令及首次任务提示。首次提示要求读取本地规则、成员上下文、specs 总览和本次相关资料，随后在自己的 worktree 按原有 mai 流程开发。

最终答复使用独立的“工作区准备完成”或“工作区部分完成”标题，紧接着展示 workspace 和 specs 的绝对路径、可点击的 WORKSPACE.md 链接、本次计划与已确认创建的 worktree 数量。按返回的 `worktrees` 输出“成员、职责、仓库来源、分支、worktree 绝对路径、准备状态”表，Git specs 的独立 worktree 也列入其中。普通目录或新建目录 specs 按实际类型说明。附对应成员的启动命令和首次任务提示，部分完成时列出错误、恢复入口及总览待同步状态。

```bash
# 结构化输入字段见工作区契约，将 JSON 经标准输入传给生成器
node <本Skill目录>/scripts/create-workspace.mjs --prepare --file - < /path/to/input.json
node <本Skill目录>/scripts/create-workspace.mjs --file /path/to/workspace/workspace.request.json --check
node <本Skill目录>/scripts/create-workspace.mjs --file /path/to/workspace/workspace.request.json
```

`--prepare` 只准备根目录和固定请求文件，`--check` 保持只读。请求记录本次准备目标，`.mai-workspace.json` 记录实际创建进度、配置和错误，两者通过规范化请求哈希关联。已有请求的同义输入会复用原文件，实质变化会报告冲突。旧 workspace 缺少请求文件时，使用执行登记中的 `request` 作为输入恢复文件。

`--home` 可指定本次个人库，`--mai` 可指定实际包的 `bin/my-ai-infra.mjs` 入口。移除动作按目标项目规则与已有授权处理，只有明确授权覆盖这些动作时传 `--allow-removals`。具体参数与重试规则见[工作区契约](references/workspace-contract.md)。

## 协作上下文

- specs 总览写入共同目标、成员职责、仓库与 worktree 路径、分支与基线、采用的配置、创建和初始化结果、错误、检查状态及启动方式。
- 本地上下文声明自身成员身份、伙伴路径和共享资料位置。项目规则追加简短读取入口，保留已有正文和链接关系。
- 各成员的本地 Feature、设计、实现、评审和测试沿原有 mai 流程维护，分支文档变更按项目 Git 工作流处理。
- 使用前核验共享资料路径与成员身份。目录移动或身份不匹配时报告具体关联失败，恢复策略按用户后续选择处理。

目录权限由宿主配置决定。Codex 的 `--add-dir` 可增加额外可写目录，启动材料需要说明其实际含义；成员写入职责按本次任务约定执行。宿主真实加载情况与文件链接检查分别记录。

## 完成条件

仅在必要成员的 worktree、mai 初始化、伙伴上下文和 specs 总览均已完成且检查通过时，报告工作区准备完成。记录 `mai` 的 skipped、恢复路径和未完成规则提示。业务构建、前后端联调和最终验收按后续任务取得实际证据。

维护本 Skill 时执行[行为案例](evals/cases.md)及 workspace 回归。资源校验与装配通过只支持相应检查结论，宿主是否正确理解伙伴和职责需要独立行为验证。
