# 证据评审（project-evidence-review）

status: 实现

<!-- 线程生命周期。 可选值：立项、规划、实现、完成。 -->

## 目标

<!-- kanban:field=goal -->
<!-- 创建时填写：这条线程要达成的笼统目标（如实现某模块、验证某想法）。 -->

构建并迭代 project-evidence-review 技能：从真实项目运行记录中收集质量、成本证据，支持费用估算 fallback 与逐 Run 评估导出（HTML 折叠明细）。

## 已完成的工作

<!-- kanban:field=completed -->
<!-- 每完成一段工作，在此追加一条记录（含日期与概要），小需求一句话即可，无需关联 change。若使用 OpenSpec：属于本线程的 change 归档后，其蒸馏总结也追加在这里。 -->

- 2026-12-01：为 project-evidence-review 技能添加费用估算 fallback——从 models.dev 拉取 20 个常用提供商 366 个模型的刊例价，随技能分发 `prices/model-prices.json`，附查询脚本 `lookup-price.mjs`（支持 `--calc` 按 token 估算）与更新脚本 `update-prices.mjs`（支持 `--from` 离线生成）；SKILL.md 新增“费用估算 fallback”小节指引 Agent 使用，并修正命令示例的技能目录路径（原写法在项目根目录下会 MODULE_NOT_FOUND）。
- 2026-12-02：改进 project-evidence-review 逐 Run 产物——新增 Harness 会话标题、token 加权缓存命中率、Kanban 工具/错误与工具/模型耗时、线程文档读取及后续探索和目标偏移纠正统计；完成后通过 QA 确认导出，确认后在当前线程目录生成带时间戳的 CSV 并更新 schema 的 file 引用。新增综合评估用例，JSON、17 列表格结构、字段顺序、缓存公式及导出引用规则静态校验通过。
- 2026-12-02：将评估导出由 CSV 改为 UTF-8 自包含 HTML，支持表格、CSS/SVG 图表与时间线；所有次数类指标改为 `<details>/<summary>` 折叠栏，逐次展示脱敏参数、正文摘录、结果或错误及来源，并处理 M/N 部分恢复、零次与未知状态。综合用例扩充至 13 条断言，HTML 与折叠规则静态校验通过。

## 决策

<!-- kanban:field=decisions -->
<!-- 每条决策 MUST 同时包含“决定了什么”与“为什么”，格式：
- **决定**：……
  **原因**：…… -->

- **决定**：费用估算 fallback 采用 models.dev 刊例价（白名单制收录常用提供商），凡按刊例价得出的费用必须标注“按 models.dev 刊例价估算（抓取日期）”，与实测账单分开报告，跨版本对比必须同一价格口径。
  **原因**：运行记录常缺实际计费数据，需要可追溯的估算来源；刊例价可能滞后于官方调价，不标注口径会把估算冒充实测、污染成本基线。
- **决定**：评估产物由 CSV 改为自包含 HTML，所有次数类指标采用原生折叠栏并逐次呈现脱敏事件内容与来源；只恢复部分明细时标注 M/N，核心阅读和折叠不依赖 JavaScript。
  **原因**：HTML 能承载表格、图表和时间线等更丰富的展示形式，逐事件折叠既保持摘要紧凑，又能回查每次工具调用、文档读取、探索或纠正的实际内容，避免次数成为无法核验的黑箱。

## 文档

<!-- kanban:field=docs -->
<!-- （可选）本线程涉及到的文档。一行一条 -->

## Changes

<!-- kanban:field=changes -->
<!-- （可选）关联的 OpenSpec change 名字列表，仅当本线程使用 OpenSpec 工作流时才登记；不使用时留空即可。一行一条（仅名字，松耦合引用），例如：
- add-xxx -->

## 依赖

<!-- kanban:field=dependencies -->
<!-- （可选）本线程依赖的其他线程：纯序号、一行一条，仅记录关系，不约束状态流转或完成。 -->

- 0008
