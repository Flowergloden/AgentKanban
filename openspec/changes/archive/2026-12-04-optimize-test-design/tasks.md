# Tasks

## 1. 全量审查与测试环境基线

- [x] 1.1 对 46 个测试文件、289 个基线用例建立行为依据、目标故障、测试预言、验证层级和处置理由底稿；核对每个文件和用例均有结论，并确认所有处置都不依赖新增规格或生产行为变化。
- [x] 1.2 在现有测试辅助模块实现 Node 原生符号链接能力探测，解耦 `file-paths.test.mjs`、`file-references.test.mjs`、`file-selection.test.mjs` 的链接 setup；运行这三个文件，确认环境不支持时仅跳过链接场景，原生能力正常时产品失败仍保持红色。
- [x] 1.3 审查 `fixture.mjs`、`shim.mjs`、`p4-shim.mjs` 和 `fixture.test.mjs` 的端口、环境变量、临时目录及子进程清理；运行 `cd viewer && node --test test/fixture.test.mjs`，并确认测试后没有遗留服务或工作区文件。

## 2. 线程、schema 与文档行为

- [x] 2.1 审查并优化 `field-types.test.mjs`、`schema.test.mjs`、`reference-graph.test.mjs`、`view-state.test.mjs` 的等价类、非法配置和视图状态预言，合并同故障重复样例并保留边界输入；用代表性非法 schema 负向验证目标断言，随后通过 `cd viewer && node --test test/field-types.test.mjs test/schema.test.mjs test/reference-graph.test.mjs test/view-state.test.mjs`。
- [x] 2.2 审查并优化 `bom.test.mjs`、`compress.test.mjs`、`thread-document.test.mjs`、`threads-deps.test.mjs`、`threads-regression.test.mjs`、`thread-schema-api.test.mjs`，按独立故障拆分受共享状态干扰的聚合场景，强化未映射原文、BOM/CRLF、无写盘和字段定位断言；运行这六个测试文件并确认全部通过。

## 3. 文件安全、文件控件与 Web 状态

- [x] 3.1 审查并优化 `file-paths.test.mjs`、`file-picker.test.mjs`、`file-references.test.mjs`、`file-selection.test.mjs`，确保越界时不返回正文、不写入卷宗且错误分类明确；在原生符号链接能力可用时，用临时故障副本验证越界测试能够失败，再运行这四个测试文件确认真实实现通过。
- [x] 3.2 审查并优化 `file-field-control.test.mjs`、`file-ui.test.mjs`、`web.test.mjs`，以控制器状态、可执行渲染和真实 API 替代可替代的源码字符串断言，将剩余 CSS/装配检查缩小为静态产物契约；必要时更新 `docs/manual-acceptance.md` 的视觉验收项，并运行这三个测试文件确认通过。
- [x] 3.3 复核文件领域与线程/API 领域的重复场景，仅删除行为、故障模式和失败证据等效的测试；运行 `cd viewer && node --test test/file-*.test.mjs test/thread-schema-api.test.mjs test/web.test.mjs`，确认精简后相关契约仍有验证。

## 4. Markdown、编辑器与同步状态机

- [x] 4.1 审查并优化 `map-cursor.test.mjs`、`markdown.test.mjs`、`markdown-live-editor.test.mjs`、`markdown-merge.test.mjs`，保留中文、CRLF、嵌套列表和冲突边界，减少同故障样例并强化结果内容、无冲突标记和输入不可变断言；用最小合并错误实现做负向验证后，运行这四个测试文件确认原实现通过。
- [x] 4.2 审查并优化 `document-sync.test.mjs`、`remote-sync.test.mjs`、`external-sync.test.mjs`、`conflict-resolve.test.mjs`、`visibility.test.mjs`，使用可控时钟和 Promise 验证草稿、指纹、冲突、旧响应及定时器状态，消除真实等待和重复场景；运行这五个测试文件并重复一次，确认结果稳定。

## 5. 服务生命周期、项目注册与 VCS

- [x] 5.1 审查并优化 `activity.test.mjs`、`control.test.mjs`、`coordination.test.mjs`、`lifecycle.test.mjs`、`service-controls.test.mjs`、`open.test.mjs`、`upgrade.test.mjs`，区分真实进程集成与状态单元测试，强化外部服务不被停止、失败不伪报成功和状态不被错误改写断言；运行这七个测试文件并确认进程全部回收。
- [x] 5.2 审查并优化 `gating.test.mjs`、`projects.test.mjs`、`registry.test.mjs`、`vcs.test.mjs`，按权限门控、原子持久化和 P4 三态故障整理场景，去除重复 setup 而不削弱零写盘、零 P4 调用和源码保留断言；用代表性门控故障做负向验证后，运行这四个测试文件确认通过。

## 6. 协议、发布与宿主端到端交付

- [x] 6.1 审查并优化 `metadata.test.mjs`、`protocol.test.mjs`、`server.test.mjs`、`fixture.test.mjs`、`hooks.test.mjs`，区分服务协议、测试基础设施和宿主文件契约，保留必要的静态结构检查并强化真实脚本执行结果；运行这五个测试文件确认通过。
- [x] 6.2 审查并优化 `dual-host.test.mjs`、`e2e.test.mjs`、`publish.test.mjs`、`release.test.mjs`，保留真实解包、Git 临时克隆、宿主复用和发现到删除的端到端路径，合并同故障场景并验证拒绝路径不产生提交、上传或项目残留；运行这四个测试文件确认真实交付路径通过。

## 7. 跨域验收

- [x] 7.1 对照审查底稿完成跨域终审，确认 46 个文件均有处置结论、所有高风险行为仍有对应验证、删除项具备等效证据且没有新增无价值测试；检查变更范围仅限测试、必要测试辅助代码、人工验收文档和本 change 工件。
- [x] 7.2 连续两次运行 `npm test --prefix viewer`，确认完整套件稳定通过且没有非预期跳过；若原生符号链接能力正常而产品场景仍失败，停止验收并报告生产缺陷阻塞，不修改测试预期。
- [x] 7.3 执行最终 `git status --short` 和测试进程检查，确认没有测试生成的临时文件、版本变化、后台服务或无关生产代码改动，并在完成总结中记录实际验证命令、结果、负向证据及剩余人工验收项。
