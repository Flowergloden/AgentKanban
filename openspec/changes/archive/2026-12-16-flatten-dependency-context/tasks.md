# Tasks

## 1. 固定标题与目标结构

- [x] 1.1 在 `viewer/server/schema.mjs` 分离五个可配置核心字段与内置 goal，支持省略 goal 的新配置和携带旧 goal 定义的兼容归一化，并在 `viewer/test/schema.test.mjs` 验证有效字段、旧自定义属性失效、解析别名冲突和 schema 文件不回写。
- [x] 1.2 在 `viewer/server/thread-document.mjs` 统一固定 H1 标题与 `## 目标` 的生成、初始化、解析和更新路径，在 `viewer/test/thread-document.test.mjs`、`viewer/test/threads-regression.test.mjs` 验证省略 goal 仍创建两节、空目标结构、旧 label 卷宗、BOM/CRLF、未映射内容和目标冲突处理。
- [x] 1.3 更新默认配置生成与当前项目 `kanban/thread.schema.json`，同步 `kanban/README.md` 的固定结构、五个可配置核心字段和存量 goal 兼容说明；运行 `node --test viewer/test/schema.test.mjs viewer/test/thread-document.test.mjs viewer/test/threads-regression.test.mjs` 验证。
- [x] 1.4 核对 `viewer/server/threads.mjs` 与页面消费的有效 `fields.goal`、goalExcerpt 和 sections 兼容投影，在 `viewer/test/thread-schema-api.test.mjs` 验证省略/携带旧 goal 配置时的列表、详情、创建和编辑；运行 `node --test viewer/test/thread-schema-api.test.mjs viewer/test/field-types.test.mjs`。

## 2. 递归依赖展开

- [x] 2.1 在 `viewer/scripts/read-context.mjs` 建立单次调用的共享 schema、定位与解析缓存，复用 `parseDocument` 提取固定目标和核心 dependencies；用 `node --test viewer/test/threads-regression.test.mjs` 确认 active、meta、goal、thread、file 的既有行为与错误码不回归。
- [x] 2.2 实现按直接依赖顺序的迭代深度优先遍历、首次发现链和固定 `id`/`title`/`goal`/`chain` 格式化，在读取脚本回归测试中覆盖多层、多根、完整 Markdown 目标、无 status、无依赖、菱形去重、自环、跨层环、回到根及悬空后继续。
- [x] 2.3 将 `active` 接入同一展开器并新增 `deps NNNN...`，复用已读取根节点且保持非法标识、序号冲突和读取失败的非零退出；通过真实临时项目分别执行 active 与 deps，核对输出顺序、每节点仅一次、悬空固定空列、环路诊断及退出码。

## 3. 常驻约定与分发校验

- [x] 3.1 更新 `viewer/SYSTEM.md` 的一次 active 校准、deps 用法和固定输出说明，移除逐层 meta/goal 递归流程；同步 `viewer/test/threads-regression.test.mjs` 与 `viewer/test/release.test.mjs` 的提示词及三宿主分发断言，并运行这两个测试文件。

## 4. 集成验证

- [x] 4.1 运行 `npm test --prefix viewer` 全量回归；若仅出现既有 Windows 符号链接环境失败，记录具体用例并单独重跑其余相关测试确认通过。
- [x] 4.2 运行 `openspec validate flatten-dependency-context --strict`，核对 proposal、两份 delta specs、design 与 tasks 的能力路径和场景一致，并检查最终变更仅包含本需求文件。
