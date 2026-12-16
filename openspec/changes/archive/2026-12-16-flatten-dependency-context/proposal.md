# Proposal

## Why

当前会话校准需要 Agent 在 `meta`、`goal`、`thread` 之间逐层组织调用，递归、去重和环路控制都依赖提示词执行，增加操作与上下文成本。标题本已是固定文档元数据，目标却仍暴露在 schema 配置中，导致固定工作流字段与项目自定义字段的职责混杂。

## What Changes

- `read-context.mjs` 递归解析核心 `dependencies`，以确定顺序平铺完整依赖闭包，统一处理共享节点去重、悬空引用和环路。
- `active` 在当前卷宗后附完整依赖上下文；新增 `deps NNNN...` 模式展开指定线程的依赖。
- 每条依赖固定输出 ID、标题、完整目标和首次发现依赖链，不输出 status，也不提供输出字段的 schema 配置。
- 标题继续使用卷宗首个 H1，目标继续使用固定 `## 目标` 小节；两者由程序内置生成，不要求在项目 schema 中配置。
- **BREAKING**：`goal` 的自定义 label、default、required 等配置不再决定新卷宗结构；存量配置与卷宗按兼容规则读取，不因读取而自动改写。
- 更新常驻约定、主规格、人工文档和回归测试，移除 Agent 逐层递归展开依赖的旧约定。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `kanban-threads`：调整固定卷宗结构、项目 schema 核心字段范围，以及会话校准时的递归依赖展开行为。
- `kanban-viewer`：调整固定标题与目标在列表/详情投影、线程生成和 schema 驱动页面中的处理边界。

## Impact

影响 `viewer/scripts/read-context.mjs`、卷宗解析与生成、schema 校验、线程列表/详情接口、看板新建与详情页面、`viewer/SYSTEM.md`、`kanban/README.md` 及相关测试。既有线程文件保持可读；不引入第三方依赖。
