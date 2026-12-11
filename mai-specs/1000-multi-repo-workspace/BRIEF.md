# 1000: 跨仓库功能工作区 Skill

| 项 | 值 |
|---|---|
| Phase | done |
| Profile | simple |
| 优先级 | P1 |
| 负责人 | dingjian04 |
| 目标日期 | 待填 |
| 涉及子系统 | Skill、Git worktree、项目初始化、共享规格 |

## 一句话描述

设计 my-create-workspace，按功能创建多仓库 worktree、完成 mai 初始化并建立伙伴上下文

## 背景

前后端等参与方分属独立仓库，同一功能并行开发时各仓库上下文互相不可见，共享规格、伙伴路径和共同目标没有统一落点。本 Skill 以一个功能为单位建立 workspace，提供共享 specs、独立 worktree 和成员伙伴上下文，让多仓库协作共享一个上下文，减少人工对齐与重复收集。

## 关键决策

- 本次已完成 Skill、脚本、分发登记与隔离验收，真实宿主自动加载和跨平台验证见测试记录。
- 一个 workspace 对应一个功能，成员可以来自不同仓库，也可以来自同一仓库的不同 worktree。
- 每个成员继承自己的来源仓库 mai 配置，Skill 代为执行初始化。
- specs 提供全局资料，各成员在自己的 worktree 中沿原有 mai 流程独立开发。
- workspace 全局介绍、伙伴路径和实际创建/初始化结果写入 specs，根清单登记执行状态。
- 文件级预览和并发校验复用 mai init 的内部 revision/apply。
- 本地普通 specs 目录可直接复用，Git 来源默认创建本次功能 worktree。
- 现有 worktree helper 需要增加显式目标路径，以支持 workspace 内的目录布局。
- 工作区失效后的自动修复策略待用户后续决定。
- 已初始化成员重试时保留其当前有效 mai 配置，健康成员继续核验上下文。
- 移除限制通过实际 init 的 --no-removals 在 apply 锁内检查。
- 脚本生成固定 workspace.request.json，准备目标与执行登记分别保存，通过规范化哈希关联。

## 阶段产物

- [技术设计草案](design/TECH_DESIGN.md)，包含有效需求依据、AC、输入、上下文产物、创建流程与验证计划。
- [方案评审](review/design_review.md)，保留初次发现与用户澄清后的处置。
- [实现评审](review/code_review.md)，记录独立审查发现及复核。
- [测试与交付记录](test/TEST_PLAN.md)，记录当前通过证据、行为验证与未验证项。

## 上下文索引

- [素材索引](context/_INDEX.md)
