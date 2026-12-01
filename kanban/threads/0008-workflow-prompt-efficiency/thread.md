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

- 2026-12-01：为 project-evidence-review 技能添加费用估算 fallback——从 models.dev 拉取 20 个常用提供商 366 个模型的刊例价，随技能分发 `prices/model-prices.json`，附查询脚本 `lookup-price.mjs`（支持 `--calc` 按 token 估算）与更新脚本 `update-prices.mjs`（支持 `--from` 离线生成）；SKILL.md 新增“费用估算 fallback”小节指引 Agent 使用，并修正命令示例的技能目录路径（原写法在项目根目录下会 MODULE_NOT_FOUND）。

## 决策

<!-- kanban:field=decisions -->
<!-- 每条决策 MUST 同时包含“决定了什么”与“为什么”，格式：
- **决定**：……
  **原因**：…… -->

- **决定**：费用估算 fallback 采用 models.dev 刊例价（白名单制收录常用提供商），凡按刊例价得出的费用必须标注“按 models.dev 刊例价估算（抓取日期）”，与实测账单分开报告，跨版本对比必须同一价格口径。
  **原因**：运行记录常缺实际计费数据，需要可追溯的估算来源；刊例价可能滞后于官方调价，不标注口径会把估算冒充实测、污染成本基线。

## Changes

<!-- kanban:field=changes -->
<!-- （可选）关联的 OpenSpec change 名字列表，仅当本线程使用 OpenSpec 工作流时才登记；不使用时留空即可。一行一条（仅名字，松耦合引用），例如：
- add-xxx -->

## 依赖

<!-- kanban:field=dependencies -->

