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
- 2026-12-04：`read-context.mjs` 按无活跃线程、线程或卷宗缺失、线程 ID 非法/冲突、文件缺失/越界/非普通文件等场景输出专用状态码或错误码，仅未预期异常保留通用读取错误；无活跃线程保持零退出，其余可预期失败非零退出。同步主规格与回归测试；相关测试 6/6、全量测试 289/294 通过，其余 5 项因 Windows 符号链接环境限制跳过；OpenSpec CLI 不可用，未执行规格校验。
- 2026-12-16：完成并归档 `flatten-dependency-context`（`openspec/changes/archive/2026-12-16-flatten-dependency-context`）。动机是将依赖递归、去重与环路控制从提示词移入读取脚本，降低多轮 `meta`/`goal` 调用成本，并把目标从可配置字段中解耦。关键决定：标题（首个 H1）与目标（固定 `## 目标`）改为程序内置结构，可配置核心字段缩减为五个，存量 `goal` 配置归一化兼容且不回写；`read-context.mjs` 复用服务端 `parseDocument`，以显式栈按书写顺序深度优先遍历核心依赖，`active` 与新增 `deps` 一次性输出固定 `id`/`title`/`goal`/`chain` 平铺清单（共享节点去重、悬空与环路可表达且退出码为 0）。已完成 10/10 任务，同步 `kanban-threads` 与 `kanban-viewer` 主规格并更新常驻约定。
- 2026-12-16：完成并归档 `isolate-windows-service-launch`（`openspec/changes/archive/2026-12-16-isolate-windows-service-launch`）。动机是解决 Windows 上 T3 Code 会话 Settle 时终止进程 Job Object，导致以 `detached` 启动的共享看板服务被一并结束的问题。关键决定：新增 `viewer/server/windows-launch.mjs`，通过本地 PowerShell 调用 WMI `Win32_Process.Create`（`[wmiclass]` 配合 `ShowWindow = 0` 隐藏窗口）建立独立进程树，以 `-EncodedCommand` 传递编码配置并按白名单显式恢复 `AGENT_KANBAN_*`、`KIMI_CODE_HOME`、`PATH` 与 P4 环境；`manager.mjs` 保留启动锁、健康检查与版本协调，独立启动失败直接报错而不回退直接 `spawn`，新模块纳入三宿主发布白名单，`protocolVersion` 保持 1。已完成 7/7 任务并同步 `kanban-viewer` 主规格；真实 T3 Code Settle 验收（隔离端口 65287）确认 Settle 后同会话普通哨兵进程被终止而看板服务 PID 不变、跨项目复用正常，证据记录于 `docs/manual-acceptance.md`。
- 2026-12-18：默认 schema 与当前工作区配置同步，在 `decisions` 与 `changes` 之间新增非核心 `docs` 文件字段，并保留默认三视图；新建线程默认生成文档引用小节。同步 `kanban-threads`、`kanban-viewer` 规格、操作手册和回归测试；默认配置与工作区 JSON 一致性校验通过，针对性测试 68/68、全量测试 323/323、OpenSpec 校验 3/3 通过。

## 决策

<!-- kanban:field=decisions -->
<!-- 每条决策 MUST 同时包含“决定了什么”与“为什么”，格式：
- **决定**：……
  **原因**：…… -->

## Changes

<!-- kanban:field=changes -->
<!-- （可选）关联的 OpenSpec change 名字列表，仅当本线程使用 OpenSpec 工作流时才登记；不使用时留空即可。一行一条（仅名字，松耦合引用），例如：
- add-xxx -->

- flatten-dependency-context
- isolate-windows-service-launch

## 依赖

<!-- kanban:field=dependencies -->
<!-- （可选）本线程依赖的其他线程：纯序号、一行一条，仅记录关系，不约束状态流转或完成。 -->

## 文档

<!-- kanban:field=docs -->
<!-- （可选）本线程涉及到的文档。一行一条 -->
