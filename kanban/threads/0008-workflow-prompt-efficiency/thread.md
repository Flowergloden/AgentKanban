# 逻辑优化

status: 实现

<!-- 线程生命周期。 可选值：立项、规划、实现、完成。 -->

## 目标

<!-- kanban:field=goal -->
<!-- 创建时填写：这条线程要达成的笼统目标（如实现某模块、验证某想法）。 -->

优化工作流与提示词，减少工作用时与成本

## 已完成的工作

<!-- kanban:field=completed -->
<!-- 每完成一段工作，在此追加一条记录（含日期与概要），小需求一句话即可，无需关联 change。若使用 OpenSpec：属于本线程的 change 归档后，其蒸馏总结也追加在这里。 -->

- 2026-12-03：证据评审（project-evidence-review）相关已完成工作与决策整体迁移至线程 0010（证据评审），本线程保留工作流与提示词效率优化的主线目标。
- 2026-12-03：线程校准改为一次 shell 调用合并读取 `current` 与卷宗，其他线程及文件引用同样合并定位、必要校验与正文读取；`current` 兼容纯四位序号并在重复匹配时明确报错，同步更新服务、操作手册、主规格和回归测试。相关测试 5/5、OpenSpec 非严格校验 3/3 通过；全量测试 274/279，其余 5 项为未修改的符号链接/文件越界用例在 Windows 上的 `realpath UNKNOWN` 失败。
- 2026-12-03：卷宗 init 能力落地：schema 字段说明与 select 选项写为文档注释，`read-context.mjs` 读取线程前自动补充/修复段落并写回，Agent 无需再读取 schema；新增 `kanban-init` skill 与 `scripts/init-thread.mjs` 手动入口，同步更新 `SYSTEM.md`、操作手册、发布白名单与回归测试。相关测试 13/13 通过；全量测试 275/282，其中 5 项为既有 Windows 符号链接 `realpath UNKNOWN` 失败，另 2 项服务/项目测试并发失败、单独重跑通过。

## 决策

<!-- kanban:field=decisions -->
<!-- 每条决策 MUST 同时包含“决定了什么”与“为什么”，格式：
- **决定**：……
  **原因**：…… -->

## Changes

<!-- kanban:field=changes -->
<!-- （可选）关联的 OpenSpec change 名字列表，仅当本线程使用 OpenSpec 工作流时才登记；不使用时留空即可。一行一条（仅名字，松耦合引用），例如：
- add-xxx -->

## 依赖

<!-- kanban:field=dependencies -->

