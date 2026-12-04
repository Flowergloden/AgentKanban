# 测试审查底稿（optimize-test-design 任务 1.1）

审查范围：`viewer/test/` 全部 46 个测试文件与 3 个辅助模块（fixture.mjs、shim.mjs、p4-shim.mjs），基线 289 个用例（`npm test --prefix viewer`，284 通过 / 5 失败）。

每个用例记录五项：行为依据、目标故障、测试预言、验证层级、处置理由。行为依据优先级：既有 OpenSpec 规格（`openspec/specs/` 下 kanban-threads、kanban-viewer、plugin-distribution）＞ 公开 API/CLI 契约 ＞ 用户可见行为 ＞ 已确认缺陷回归；不从当前实现输出反推正确性。

验证层级缩写：单元＝纯函数/状态机直接调用；集成＝真实 HTTP 服务/文件系统/子进程；E2E＝跨进程端到端；静态＝交付产物结构检查。

处置结论汇总：保留为主；拆分 3 个聚合用例；改造 3 个文件的符号链接 setup；修复 1 处永真断言；file-ui 5 个用例明确为静态产物契约；无删除项（跨域复核见任务 3.3 记录）。

## 基线失败判定（5 个）

5 个失败全部经过文件符号链接路径。实验确认：本机 `symlink()` 可创建链接（不抛 EPERM/EACCES），但 Node 原生 `realpath`/`stat` 对任何符号链接（短名或长名目标）一律报 `UNKNOWN`。即环境具备创建能力但不具备解析能力，被测实现 `resolveExistingFile` 的 realpath 失败被归为 `read-failed` 而非 `outside-project`。

判定：**测试环境假设缺陷**，非生产缺陷。现有测试只捕获创建期的 EPERM/EACCES，未覆盖“创建成功但解析不可用”。处置：在 fixture.mjs 提供统一原生能力探测（创建+realpath+读取），仅原生能力不可用时跳过链接场景并注明原因；原生能力正常时被测失败保持红色（设计决定 4）。

## 辅助模块

### fixture.mjs
- 行为依据：测试基础设施契约（隔离端口、临时数据目录、子进程回收）。
- 目标故障：端口冲突（避开 4731）、环境污染（AGENT_KANBAN_HOME/KIMI_CODE_HOME 指向临时目录）、子进程泄漏（t.after kill+rm）、启动失败诊断（stderr 断言）。
- 预言：`healthy` 必须拿到；子进程退出后才删目录。层级：测试基础设施。
- 处置：保留；按任务 1.2 增加符号链接能力探测（原生 API，不经被测模块）；修复 `freePort` 与 `spawn` 之间的 TOCTOU 端口竞争——全套件并行时其他测试文件可抢到同一端口（7.2 第一次全量运行暴露 thread-schema-api 500  flaky），现以 health 响应 pid 核对服务身份，端口被抢（EADDRINUSE 或 pid 不符）时换端口重试（至多 5 次）。

### shim.mjs / p4-shim.mjs
- 行为依据：VCS 测试接缝契约（规格文件每次调用重读、调用日志、仿真磁盘语义）。
- 目标故障：环境变量泄漏（t.after 恢复）、规格中途变更不生效（重读文件）。
- 预言：shimLog 返回结构化调用记录。层级：测试基础设施。
- 处置：保留；补规格临时目录清理（当前 `kanban-p4spec-*` 目录用后残留）。

### fixture.test.mjs（2 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| clock injection makes idle boundary deterministic | 空闲判定依赖真实时钟导致非确定 | 注入时钟下 IDLE/CHECK 边界精确 | 单元 | 保留：生命周期时间语义的唯一确定性验证 |
| isolated child uses only test port and data dir and is reaped | 测试服务占用真实端口/数据目录/进程泄漏 | 端口≠4731、env 指向临时目录、子进程被回收 | 集成 | 保留：fixture 自身契约的直接验证 |

## 线程、schema 与文档（任务 2.1、2.2）

### field-types.test.mjs（6 用例）
行为依据：kanban-threads 规格字段类型约束与 `thread.schema.json` 注释契约。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| markdown 摘要排除注释、折叠空白并截断 | 摘要混入注释/空白、截断漂移 | 解析保留原文、摘要 120 截断、序列化不丢代码块 | 单元 | 保留：等价类+边界紧凑 |
| select 区分必填与可选并拒绝配置外值 | 必填空值放行、配置外值放行 | 空值/非法值抛错分类 | 单元 | 保留 |
| reference 去重保序、保留悬空序号并忽略注释和非法行 | 注释行被当引用、乱序、非法行报错而非忽略 | 保序去重、悬空保留、非法输入抛错 | 单元 | 保留 |
| file 解析合法旧列表、忽略非法原文并保序去重，且不修改原始内容 | 解析副作用改原文、非法行混入 | 输入不可变、仅合法路径入列 | 单元 | 保留 |
| file 显式更新统一规范化并整批拒绝非法值 | 反斜杠不规范化、部分接受非法值 | 整批拒绝、逐项错误定位字段 key | 单元 | 保留 |
| Changes 始终作为 markdown | changes 被误当引用解析 | 原样往返 | 单元 | 保留：防类型混淆回归 |

### schema.test.mjs（8 独立 + 13 + 9 表驱动 = 30 用例）
行为依据：kanban-threads 规格 schema 校验需求；视图配置需求（views 恰好一个 table、kind 不可配置）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 缺文件回退默认 schema | 缺文件报错或结构缺核心字段 | 六核心字段+status 四态+指纹格式 | 单元 | 保留 |
| 合法自定义字段按顺序保留并规范化引用默认值 | 自定义字段丢失/默认值不去重 | 顺序与默认值规范化 | 单元 | 保留 |
| file 字段规范化默认路径并支持 required | 默认路径不去重、默认 schema 偷加 file 字段 | 规范化+核心字段集不变 | 单元 | 保留 |
| file 默认值非法或必填空默认时拒绝 schema | 非法默认值放行、file 绑非表格视图放行 | 逐项抛错定位 | 单元 | 保留 |
| 默认 schema 显式包含默认三视图 | 默认视图缺失/kind 入配置 | 三视图精确相等 | 单元 | 保留 |
| 省略 views 补默认且指纹覆盖视图 | 指纹不覆盖 label/顺序/字段绑定 | 四种变更指纹均不同 | 单元 | 保留：指纹语义唯一验证 |
| 缺 views 的项目文件读取补默认值且不回写 | 读取副作用回写磁盘 | 磁盘原文不变 | 单元 | 保留 |
| 合法自定义视图按配置保留 label、顺序与字段绑定 | 自定义视图被重排/改写 | 顺序与绑定精确保留 | 单元 | 保留 |
| 表驱动 13 例：非法 views 配置 | 空/非数组/缺 table/重复 table/kind/key 重复/非 kebab/空 label/多行 label/空 fieldKey/绑定缺失/绑定 markdown/fieldKey 重复 | 每例命中各自错误模式 | 单元 | 保留：边界输入，同模式不同等价类，不合并 |
| 表驱动 9 例：非法 schema 核心配置 | JSON 非法/缺核心/核心类型/重复 key/重复 label/非法 key/无选项/重复选项/四态被改 | 每例命中各自错误模式 | 单元 | 保留 |

负向验证（任务 2.1）：临时副本移除 views 非空校验，确认非法输入被接受（目标断言会失败）；原实现通过。

### reference-graph.test.mjs（3 用例）
行为依据：kanban-viewer 规格引用图需求（只消费所选字段、悬空节点、自引用、成环标记、位置键隔离）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 引用图只消费所选字段并保留悬空节点、忽略自引用 | 跨字段串边、悬空节点丢失、自引用成边 | 边集精确、ghost 节点存在、无自环 | 单元 | 保留 |
| 引用成环时标记环节点和回边 | 成环导致崩溃或漏标 | 环节点集合+回边非空 | 单元 | 保留 |
| 图节点位置键按项目根、字段 key 和线程隔离 | 位置键串项目/字段 | 键格式与区分性 | 单元 | 保留 |

### view-state.test.mjs（7 用例）
行为依据：kanban-viewer 规格视图状态需求（配置驱动入口、失效回退表格、指纹投影）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 默认 schema 提供配置的表格、status 看板、dependencies 引用图 | 默认入口缺失/残留未完成筛选 | 键与 label 精确、无 unfinished | 单元 | 保留 |
| 自定义 select/reference 字段不自动派生视图入口 | 自动派生多余入口 | 入口集不变 | 单元 | 保留 |
| 入口 label 与顺序由配置决定，kind 由目标字段类型推导 | kind 可独立配置/顺序被改写 | 键序 label kind 精确 | 单元 | 保留 |
| 当前视图被移除、改绑或绑定字段类型变化时判定失效 | 失效视图继续使用 | 四种失效均 false、类型变化后 graph 合法 | 单元 | 保留 |
| 当前视图失效时按页面规则回退到配置的表格视图 | 失效后无回退 | 回退 TABLE_VIEW | 单元 | 保留 |
| 旧服务 schema 缺少 views 时兜底默认三视图 | 旧 schema 崩溃 | 兜底三视图、null 安全 | 单元 | 保留 |
| 列表投影无变化保持稳定，字段或 schema 指纹变化可被检测 | 投影不稳定致轮询抖动/漏检 | 等值稳定、变化可判别 | 单元 | 保留 |

### bom.test.mjs（1 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| BOM/CRLF 卷宗在字段编辑后保留编码与换行 | 字段编辑丢 BOM/混换行/标题解析失败 | 字节级 BOM、无裸 LF、解析零错误、列表与详情一致 | 集成 | 保留：编码回归的端到端验证，聚合但单一故障模式 |

### compress.test.mjs（4 用例）
行为依据：kanban-compress 压缩契约（仅允许合并重复行，其余逐字保留）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 压缩允许合并工作记录与去除完全重复项 | 合法压缩被误判 | 校验零错误 | 单元 | 保留 |
| 结构校验拒绝受保护内容与格式变化 | 标题/status/目标/说明/未映射/引用/BOM/换行被改而放行 | 8 例各命中错误模式 | 单元 | 保留：表驱动边界 |
| 结构校验拒绝字段映射错误和小节顺序变化 | 未知 key/顺序变/小节丢失放行 | 3 例各命中错误模式 | 单元 | 保留 |
| 命令行脚本检查真实文件并以非零状态报告错误 | CLI 假成功/改写输入/同文件放行 | stdout 标记、stderr 非零、原文不变 | 集成 | 保留：真实脚本执行 |

### thread-document.test.mjs（8 用例）
行为依据：kanban-threads 规格卷宗文档需求（schema 生成、三级匹配、未映射保留、补建、409）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 初始化与新线程由 schema 生成，不创建或读取旧模板 | 读取旧模板/字段顺序错/说明注释缺失 | 字段顺序、注释、默认值、不读模板 | 集成 | 保留 |
| key、当前 label、核心旧默认 label 三级匹配及未映射投影 | 改名后字段丢失/未映射小节丢失 | 三级命中、content 保留、missing 标记 | 单元 | 保留 |
| 重复或未知 key 标记只读呈现，目标字段写入被拒绝且磁盘不变 | 歧义映射被写入 | 错误呈现+写入拒绝+磁盘不变 | 集成 | 保留 |
| 字段更新仅替换目标并保留未映射原文，缺失字段在末尾补建 | 更新波及未映射原文/补建位置错/409 写盘 | 原文逐字、补建格式、409 不写盘 | 集成 | 保留 |
| file 字段按默认数组创建，旧卷宗空值投影不改写，首次保存补建并保留 409 | 默认数组重复/空投影回写/补建缺注释/非法值与 409 写盘 | 创建去重、投影不改盘、补建格式、双重拒绝不写盘 | 集成 | 保留：单一文档生命周期流程，故障点定位清晰 |
| init 刷新字段说明、补建缺失段落并保留正文与未映射小节 | init 丢正文/旧说明残留/不幂等 | 说明刷新、原文保留、幂等、解析一致 | 单元 | 保留 |
| init 保留 BOM 与 CRLF，遇到映射歧义时原样返回 | init 改编码/歧义被改写 | BOM/CRLF 保留、歧义原样 | 单元 | 保留 |
| 非法 schema 阻止创建与字段写入，不静默回退 | 非法 schema 静默回退默认 | 创建/写入均拒绝、磁盘不变 | 集成 | 保留 |

### threads-deps.test.mjs（6 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| parseList 投影携带 deps：正常解析、去重保序、悬空序号原样保留 | 投影丢 deps/去重错误 | 保序含悬空 | 集成 | 保留 |
| parseList 投影 deps：无小节或空小节时为空列表 | 注释被当条目/无小节报错 | 两种空态均 [] | 集成 | 保留 |
| parseList 投影 deps：非法条目静默忽略 | 非法条目混入或报错 | 仅合法序号入列 | 集成 | 保留 |
| updateSection 补建缺失的依赖小节：成功且其余内容一字不改 | 补建改写其余内容 | 前缀逐字、格式精确、指纹一致 | 集成 | 保留 |
| updateSection：非依赖小节缺失仍报错且不写盘 | 缺失小节被静默补建 | section-missing+磁盘不变 | 集成 | 保留 |
| 被依赖的待命名线程重命名后，序号引用自动解析到新 id | 重命名后引用悬空/误改引用方文件 | 引用方磁盘不变、序号解析到新 id | 集成 | 保留 |

### threads-regression.test.mjs（5 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| thread document shape, unnamed-pending rename, active pointer and human note do not regress | 文档结构/便签注入/重命名/active 指针多故障混合 | 各行为断言 | 集成 | **拆分**：结构+便签不回归 与 重命名同步 active 指针 两个独立故障拆为两例，定位更清晰 |
| blank slug uses agent naming for both English and Chinese titles | 空 slug 命名策略分叉 | unnamed-pending/显式 slug 精确 | 集成 | 保留 |
| numeric active pointer resolves uniquely and rejects duplicate directories | 数字指针解析歧义/删除后残留/重复目录不拒绝 | 唯一解析、重命名跟随、清空、冲突报错 | 集成 | 保留 |
| standalone mjs reader works from a spaced Unicode plugin path without embedding source in SYSTEM | 读取器在中文空格路径失效/SYSTEM 嵌源码 | 四种模式输出、越界拒绝、SYSTEM 静态契约 | E2E | 保留：真实脚本+真实插件路径 |
| reader and manual init refresh legacy thread comments before use | 旧卷宗注释不刷新/手动 init 不幂等 | 读取即修复、INITIALIZED/UNCHANGED 语义 | E2E | 保留 |

### thread-schema-api.test.mjs（5 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 列表与详情返回 schema 驱动投影并保留兼容字段 | 投影缺字段/兼容字段丢失/未映射丢失 | 投影值、兼容字段、未映射精确 | 集成 | 保留 |
| 通用字段接口支持 file 创建、空值投影、保存、非法值与 409 | file 字段 API 链路各故障 | 投影/保存/400/409/磁盘不变 | 集成 | 保留 |
| 通用字段接口支持三类写入、缺字段补建、409 与输入校验 | 多故障聚合：写入/补建/校验/409/守卫 | 各行为断言 | 集成 | **拆分**：三类写入+缺字段补建 与 输入校验+409+请求守卫 拆为两例 |
| 非法 schema 明确失败且服务协议保持 1 | 非法 schema 静默/协议号漂移 | 400 定位错误、协议 1、health 正常 | 集成 | 保留 |
| 列表与详情返回有效 views；非法视图配置明确定位报错并拒绝写操作 | views 不进投影/非法配置写操作放行 | 投影精确、400 定位、写拒绝、health 正常 | 集成 | 保留 |

## 文件安全、文件控件与 Web 状态（任务 3.1、3.2、3.3）

### file-paths.test.mjs（8 用例）
行为依据：kanban-viewer 规格文件路径安全需求（项目包含检查、越界拒绝、有界读取）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 相对路径统一分隔符、合并重复分隔符并保留中文与空格 | 分隔符混乱 | 规范化精确 | 单元 | 保留 |
| 相对路径拒绝绝对、驱动器、UNC、越界段、目录式与非法字符 | 各类非法路径放行 | 14 例 invalid-path | 单元 | 保留：表驱动边界 |
| 项目包含检查接受项目内普通文件并保留规范相对路径 | 项目内文件误判越界 | 路径与 realpath 精确 | 集成 | 保留 |
| 项目包含检查拒绝缺失文件、目录与项目外选择 | 缺失/目录/越界放行 | 三种错误分类 | 集成 | 保留 |
| 项目内符号链接指向外部文件时拒绝访问 | 链接逃逸放行 | outside-project | 集成 | 改造：统一能力探测，原生不可用才跳过 |
| 项目内符号链接指向项目内文件时允许访问 | 项目内链接误拒 | 解析成功且路径正确 | 集成 | 改造：同上 |
| 有界文本读取支持中文与恰好 1 MiB，拒绝超限、非法 UTF-8 和 NUL | 超限/编码/NUL 放行 | 边界通过+三种拒绝 | 集成 | 保留 |
| 文本读取拒绝缺失、目录与符号链接越界，且不返回正文 | 错误分类错/正文泄漏 | 三分类+content undefined | 集成 | 改造：链接部分接入能力探测 |

负向验证（任务 3.1）：符号链接路径因原生能力不可用无法取得有效负向证据（记录原因，不宣称已证明）；非链接越界路径用临时故障副本（移除包含检查）验证 outside-project 断言可失败。

### file-picker.test.mjs（5 用例）
行为依据：kanban-viewer 规格系统选择器需求（WinForms 参数、取消、错误分类、输出上限）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 系统选择器使用 STA WinForms、多选与项目根初始目录，并返回合法多选 | 选择器参数错/根目录未传 | 脚本关键参数+返回解析 | 单元 | 保留：注入 runner 的可执行验证 |
| 用户取消返回空列表 | 取消被当错误 | 空列表 | 单元 | 保留 |
| 中文路径与 UTF-8 BOM 输出可解析 | BOM 致解析失败 | 中文路径精确 | 单元 | 保留 |
| 非零退出与进程启动失败分类为可读错误 | 错误分类混淆 | picker-output/exit/process 三分类 | 单元 | 保留 |
| 异常 JSON、非字符串数组与输出超限均被拒绝 | 异常输出放行 | 逐例拒绝+超限分类 | 单元 | 保留 |

### file-references.test.mjs（3 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 按需预览 Markdown 与其他文本，分类正确且响应 no-store | 预览分类错/缓存头缺失 | 三类内容+no-store | 集成 | 保留 |
| 未注册项目、未登记路径、字段不匹配与实际越界均不返回正文 | 五种拒绝路径放行或泄漏正文 | 状态码+code+content undefined | 集成 | 改造：公共 fixture 不再无条件建越界链接；链接场景独立成例并接能力探测 |
| 缺失文件与目录返回结构化错误，普通列表和详情不读取超限正文 | 缺失/目录/超限分类错/列表详情偷读正文 | 三分类+列表详情不含正文+字段可写 | 集成 | 保留 |

### file-selection.test.mjs（5 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 合法多选与取消返回路径且不写卷宗 | 选择写卷宗/取消报错 | 路径精确+磁盘不变 | 集成 | 保留 |
| 混合选择、目录、缺失与越界链接整批 422 并聚合错误 | 部分接受/错误不聚合/写卷宗 | 422+聚合原因+磁盘不变 | 集成 | 拆分：链接场景独立成例并接能力探测，其余保留 |
| 未注册、跨源、未知线程与非 file 字段均不启动选择器 | 非受信请求启动选择器 | 403/404/400/415 精确 | 集成 | 保留 |
| 延迟选择期间服务保持响应，完成后正常返回并释放操作 | 选择阻塞服务 | 期间 health 200、结果正确 | 集成 | 保留 |
| 选择器进程失败返回错误且不写卷宗 | 进程失败伪报成功 | 500+真实错误+磁盘不变 | 集成 | 保留 |

### file-field-control.test.mjs（6 用例）
行为依据：kanban-viewer 规格文件字段控件行为（合并去重、取消/拒绝/失败语义、409 草稿、busy 外部值）。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 文件路径保序合并去重，合法选择经既有字段接口保存 | 合并乱序/保存参数错 | 合并结果+API 参数+状态 | 单元 | 保留：真实控制器执行 |
| 取消与选择拒绝不改草稿、不调用保存，也不伪报成功 | 取消/拒绝触发保存或清错误 | 零调用+草稿不变+错误呈现 | 单元 | 保留 |
| 选择器进程失败保留草稿并显示真实错误 | 失败伪报成功 | 草稿+真实错误 | 单元 | 保留 |
| 409 保留新增路径草稿，后续外部刷新不覆盖 dirty 状态 | 409 丢草稿/外部值覆盖 dirty | 草稿保留+错误+外部不覆盖 | 单元 | 保留 |
| busy 期间外部值不抢写，操作结束后干净控件采用最新外部值 | busy 被外部值抢写 | 时序状态精确 | 单元 | 保留 |
| 逐项移除只删除目标路径并保留其他顺序 | 移除误删/乱序 | 保存值与草稿精确 | 单元 | 保留 |

### file-ui.test.mjs（5 用例）
行为依据：kanban-viewer 规格 UI 装配需求。经核实：组件依赖 preact hooks，Node 无 DOM 且项目不引入 DOM 模拟器，组件装配只能静态验证；行为覆盖由 file-field-control（控制器）、file-references（真实 API）、markdown（disableImages 渲染）承担。
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 所有弹窗限制总高度，内容超出时在窗口内滚动 | 弹窗超高溢出视口 | max-height/overflow/box-sizing 三属性 | 静态 | 保留并明确为静态产物契约；视觉验收补入 manual-acceptance |
| 表格与详情对四种字段类型显式分派，file 使用专用控件 | 新字段类型漏分派/file 误用通用控件 | 四处分派+FileFieldControl+onPreview | 静态 | 保留并明确为静态产物契约（更名去除交互暗示） |
| 文件控件没有手输路径入口，并包含选择、移除与错误展示 | 手输路径绕过选择器/缺错误展示 | 无 input/textarea、三要素齐备 | 静态 | 保留并明确为静态产物契约 |
| file 字段不会自动派生 board 或 graph 视图 | file 字段出现在看板/图入口 | 视图 kind 集精确 | 单元 | 保留：本就可执行 |
| 文件预览按需调用 API，覆盖加载、错误、重试、Markdown 禁图和纯文本展示 | 预览装配缺失（按需/重试/禁图/纯文本） | 装配要点静态核对 | 静态 | 保留并明确为静态产物契约 |

### web.test.mjs（4 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| normalizeUrlRoot unifies separators and trailing slashes, keeps drive root | URL root 归一化错 | 各形态精确 | 单元 | 保留 |
| findProject matches canonical registry keys case-insensitively | 大小写/分隔符不匹配 | 命中/未命中精确 | 单元 | 保留 |
| registeredProjects filters the main selector list; recent pick takes first | 选择器混入非注册/落点错 | 过滤与落点精确 | 单元 | 保留 |
| nextRootAfterRemoval picks the next recent registered project or empty state | 删除后落点错 | 三种移除场景精确 | 单元 | 保留 |

### 任务 3.3 跨域重复复核记录
复核文件领域（file-*）与线程/API 领域（thread-document、thread-schema-api、threads-*）的重叠场景：
- thread-schema-api「通用字段接口支持 file…」与 thread-document「file 字段按默认数组创建…」：同一行为在 HTTP 层与模块层的两条链路，失败证据不等效（状态码 vs 异常码），均保留。
- file-selection「选择器进程失败…」与 file-field-control「选择器进程失败…」：API 层与控制器层，证据不等效，均保留。
- file-references「缺失文件与目录…」中列表/详情不读超限正文，与 thread-schema-api file 用例的保存断言：故障模式不同（读取泄漏 vs 写入校验），均保留。
- threads-regression 的 SYSTEM 静态断言与 release 的 SYSTEM 长度校验：契约不同（内容禁嵌源码 vs 长度上限），均保留。
结论：无行为、故障模式与失败证据三者等效的用例，本任务无删除。

## Markdown、编辑器与同步状态机（任务 4.1、4.2）

### map-cursor.test.mjs（5 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 无变化时原样返回 | 恒等映射漂移 | 原样返回 | 单元 | 保留 |
| 纯追加时保持原位置 | 追加后光标误移 | 两种追加精确 | 单元 | 保留 |
| 中间替换光标落在改动区内 | 替换映射出界 | 区间+公共前缀精确 | 单元 | 保留：近似断言是算法固有语义 |
| 尾部变化不影响头部光标 | 尾部改动误移头部 | 精确不动 | 单元 | 保留 |
| 合并场景光标位于头部之后 | 双向改动映射错 | 头部保持+末尾跟随 | 单元 | 保留 |

### markdown.test.mjs（13 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| GFM 常见语法 | 语法渲染缺失 | 各标签精确 | 单元 | 保留 |
| 交互任务列表带顺序标识且可点击，默认渲染保持禁用 | 交互/默认模式混淆 | data-task-index/disabled 精确 | 单元 | 保留 |
| 任务切换按渲染顺序定位嵌套和有序列表，代码块不参与序号 | 序号偏移/代码块误命中/非法序号误改 | 逐例精确+非法序号原样 | 单元 | 保留 |
| 任务切换支持列表内代码、引用和宽松列表，不误改相同文本 | 复杂结构误改 | 7 组替换精确 | 单元 | 保留 |
| 任务切换支持 Marked 允许的 0–3 个前导空格 | 前导空格漏判 | 逐项精确 | 单元 | 保留 |
| 任务切换保留 CRLF、末尾换行和其余原文 | 换行规范化漂移 | 字节级精确 | 单元 | 保留 |
| 空内容与纯空白渲染为空 | 空输入产多余标签 | 空串 | 单元 | 保留 |
| 渲染不修改传入原文 | 渲染副作用 | 入参不可变 | 单元 | 保留 |
| 文件 Markdown 禁止图片策略显示替代文本 | 禁图策略失效/误伤普通渲染 | 两策略分流+回退形状 | 单元 | 保留 |
| 清理组件不可用时回退为转义模式并保留原文 | 未清理 HTML 冒充安全 | ok=false+无 html+原文保留 | 单元 | 保留：安全关键 |
| renderMarkdown 异常时同样回退 | 异常未捕获 | 错误形状可识别 | 单元 | 保留 |
| vendored 渲染库不引用 CDN，相对导入闭包自包含 | 产物引用外部 CDN/缺许可证 | 静态契约+许可证存在 | 静态 | 保留：交付产物契约 |
| sanitizeHtml 仅在浏览器环境可用 | 不支持时返回伪安全结果 | 不支持返回 undefined | 单元 | 保留 |

### markdown-live-editor.test.mjs（18 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| minimalChanges 只保留公共前后缀之外的最小变更 | 变更区间计算错 | 6 例精确 | 单元 | 保留 |
| 会话挂载保持初始原文，卸载后状态清空 | 挂载改原文/卸载残留 | 精确往返 | 单元 | 保留 |
| 本地输入经统一 onChange 回写，程序化更新不回写 | 程序化回声 | 回写次数精确 | 单元 | 保留 |
| 回传相同值时不产生事务（零事务） | 相同值触发事务 | null+不触发 onChange | 单元 | 保留 |
| 程序化更新映射选区且标记为非历史事务 | 选区不映射/入撤销历史 | 选区右移+双注解 | 单元 | 保留 |
| 程序化更新不进入本地撤销历史 | 撤销吞掉外部合并 | 撤销只回退用户输入 | 单元 | 保留 |
| valueTransaction 返回 null 时不应被调用方 dispatch | 空事务被 dispatch | null/非 null 精确 | 单元 | 保留 |
| planBlockWidgets：光标所在区块保持原文，其余区块规划渲染 widget | 活动区块误渲染 | 三光标位置范围精确 | 单元 | 保留 |
| planBlockWidgets：列表项独立渲染，仅当前列表项保持原文 | 列表整体渲染 | 无序/有序范围精确 | 单元 | 保留 |
| planBlockWidgets：连续段落仅当前物理行保持原文 | 段落整体暴露原文 | 行范围精确 | 单元 | 保留 |
| planBlockWidgets 覆盖标题、强调、列表、引用、代码与表格区块 | 区块类型漏判 | 六类范围精确 | 单元 | 保留 |
| EOL 适配：CRLF 原文进编辑器归一、回传恢复，提交仅含实际变更 | CRLF 被规范化 | 字节级往返 | 单元 | 保留 |
| 源码模式往返：Compartment 启停装饰层不改变原文与选区 | 模式切换漂移 | 原文+选区不变 | 单元 | 保留 |
| 渲染不可用或失败时 planBlockWidgets 返回错误，不产出 widget | 渲染失败插入坏 widget | 错误形状精确 | 单元 | 保留 |
| toggleTaskInDoc 与全文档 toggleMarkdownTask 一致 | 区块内切换与全文档不一致 | 7 例单字符翻转一致 | 单元 | 保留 |
| toggleTaskInDoc 拒绝代码块伪任务、跨区块任务与越界序号 | 伪任务/越界误命中 | 三种拒绝 null | 单元 | 保留 |
| toggleTaskInDoc 在嵌套列表项边界内按渲染序号逐项切换 | 嵌套边界偏移 | 逐项行内容精确+越界 null | 单元 | 保留 |
| 渲染缓存命中时不重复计数（增量装饰基础） | 缓存失效重复渲染 | 计数精确 | 单元 | 保留 |

### markdown-merge.test.mjs（10 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 非重叠修改自动合并：双方修改均保留 | 合并丢一方修改 | 合并结果精确 | 单元 | 保留 |
| 重叠修改返回 conflict，不产出任何冲突标记文本 | 重叠静默覆盖/产标记 | conflict 形状+无 content 键 | 单元 | 保留 |
| 相同修改按非冲突处理且只保留一份 | 相同修改误判冲突 | 单份结果 | 单元 | 保留 |
| 空文档：本地新增、外部未动，采用本地版本 | 空文档误判 | 三种空态精确 | 单元 | 保留 |
| 中文与多字节字符原样保留 | 多字节损坏 | 结果精确 | 单元 | 保留 |
| CRLF 行尾原样保留，不被规范化为 LF | 换行规范化 | 结果精确+无裸 LF | 单元 | 保留 |
| 末尾换行不漂移 | 尾换行漂移 | 三例精确 | 单元 | 保留 |
| splitLines/joinLines 往返一致 | 拆分合并不往返 | 6 例往返相等 | 单元 | 保留 |
| 合并结果绝不包含冲突标记 | 冲突标记泄漏 | 无 <<<<<<< / >>>>>>> | 单元 | **强化**：删除永真断言 `... \|\| true`，补 ======= 行真实检查 |
| 文档同步控制器接入 mergeDocuments：非重叠自动合并并按外部指纹保存 | 合并结果未按外部指纹保存 | 写盘内容+基准推进 | 单元 | 保留：真实 merge 接入，与 remote-sync 桩 merge 证据不等效 |
| 文档同步控制器接入 mergeDocuments：合并后继续输入不被旧结果覆盖 | 旧合并结果覆盖新输入 | 最新输入在保存内容中 | 单元 | 保留 |

负向验证（任务 4.1）：临时副本将 mergeDocuments 改为丢弃外部修改，确认非重叠合并用例失败；原实现通过。

### document-sync.test.mjs（8 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 停止输入约 800ms 后触发保存，此前不产生写请求 | 防抖失效/提前写盘 | 假时钟边界精确 | 单元 | 保留 |
| 内容相对共同基准未变化时不产生写请求（含改回原文） | 无变化写盘 | 零写请求 | 单元 | 保留 |
| 连续输入：旧响应不覆盖新草稿，完成后续写最新版本 | 旧响应覆盖/指纹停滞 | 续写内容+新指纹 | 单元 | 保留 |
| 保存失败保留草稿与基准，flush 可重试 | 失败丢草稿/推进基准 | 状态+重试成功 | 单元 | 保留 |
| 保存遇 409 进入 conflict 状态 | 409 误判普通错误 | conflict 态+草稿保留 | 单元 | 保留 |
| flush 取消防抖等待并立即保存 | flush 不取消计时器 | 立即写+零挂起 | 单元 | 保留 |
| flush 等待在途保存落地后续写最新草稿 | flush 与在途竞争 | 两写顺序精确 | 单元 | 保留 |
| 状态变化通过 onChange 上报，单在途不并行写 | 并行写/状态序列错 | 单在途+状态序列精确 | 单元 | 保留 |

### remote-sync.test.mjs（9 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| applyRemote：本地无未保存修改时采用外部内容与指纹 | 干净状态不采用外部 | adopted+状态精确 | 单元 | 保留 |
| 指纹与内容未变时不重置状态（返回 unchanged） | 未变快照重置草稿 | unchanged+草稿保留 | 单元 | 保留 |
| 外部等于本地草稿视为收敛 | 收敛误判冲突 | converged+指纹推进 | 单元 | 保留 |
| 外部该投影仍是基准（仅其他区域变化）时保留草稿并更新指纹 | 其他区域变化丢草稿 | draft-kept+指纹推进 | 单元 | 保留 |
| 保存中收到的外部快照先暂存，落地后按最新共同基准重新判断 | 在途快照立即覆盖 | deferred+落地后采用 | 单元 | 保留 |
| 双方都变且未注入 merge 时安全进入冲突，不覆盖任何一方 | 无 merge 时静默覆盖 | conflict+草稿不覆盖 | 单元 | 保留 |
| 注入 merge 且无冲突时采用合并草稿并按外部指纹自动续写 | 合并结果不按外部指纹保存 | merged+写盘精确 | 单元 | 保留（桩 merge，与 markdown-merge 真实接入互补） |
| merge 报告冲突时进入冲突态且不落盘 | 冲突仍自动写盘 | 零写盘+conflict 态 | 单元 | 保留 |
| pause 暂停自动保存但保留草稿，resume 后可继续 | 暂停期写盘/草稿丢失 | 暂停零写+恢复续写 | 单元 | 保留 |

### external-sync.test.mjs（6 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 可见页面按 2500ms 间隔检查，且单在途不并发 | 并发轮询 | 单在途+落地后再查 | 单元 | 保留 |
| 隐藏页面暂停检查 | 隐藏仍轮询 | 零调用 | 单元 | 保留 |
| 恢复可见与获得焦点时立即检查 | 恢复不触发 | 两事件各触发一次 | 单元 | 保留 |
| 切换 root/线程后 invalidate 递增代次，旧响应可被判别忽略 | 代次不递增致旧响应生效 | 代次序列精确 | 单元 | 保留 |
| 隐藏时 visibilitychange 不触发读取；destroy 后事件与计时器全部停用 | destroy 泄漏监听 | 零调用+监听移除 | 单元 | 保留 |
| check 抛错不中断轮询 | 单次失败中断轮询 | 失败后继续 | 单元 | 保留 |

### conflict-resolve.test.mjs（4 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| 冲突后继续输入只作为合并素材，不恢复自动保存 | 冲突中自动写盘 | 零写+状态+素材保留 | 单元 | 保留 |
| resolveConflict 按外部最新指纹保存确认内容，成功后恢复自动保存 | 解决后不恢复/指纹错 | 写盘精确+恢复自动保存 | 单元 | 保留 |
| resolveConflict 遇 409 返回 false 且保持冲突 | 409 伪报解决 | false+保持冲突 | 单元 | 保留 |
| adoptRemote 不执行写请求，以远程为准恢复自动保存 | 采用外部误写盘 | 零写+状态+恢复 | 单元 | 保留 |

### visibility.test.mjs（2 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| only visible page renews approximately every 60 seconds and on visibility return | 隐藏续约/恢复不续约/清理泄漏 | 计数+周期+清理精确 | 单元 | 保留 |
| offline warning is shown once and clears only on confirmed HTTP recovery | 重复告警/未恢复即清除 | 告警一次+恢复清除一次 | 单元 | 保留 |

## 服务生命周期、项目注册与 VCS（任务 5.1、5.2）

### activity.test.mjs（2 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| diagnostic/control tool completion is not an activity event | 控制命令被计为活动 | 三命令识别+普通命令不误判 | 单元 | 保留 |
| prompt and Kimi heartbeat recover after stop; stop completion does not undo it | 停止后误恢复/节流失效/误创建项目目录 | 全链路状态+节流文件不变+零目录 | E2E | 保留：真实进程集成 |

### control.test.mjs（4 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| status/auto/stop without service do not launch or create project files | 无服务时伪报运行/创建文件 | 四操作精确+目录为空 | 集成 | 保留 |
| control switches mode in place, is idempotent, and stop retains registry | 模式切换重启服务/不幂等/停止丢注册表 | 同 PID 切模式+注册表保留 | 集成 | 保留 |
| cold persistent start has no browser/project side effect; ordinary restart is auto | 冷启动副作用/重启模式错 | 零项目目录+模式精确 | 集成 | 保留 |
| failed legacy migration surfaces startup diagnostic without damaging source | 迁移失败毁旧表/无诊断 | 报错+旧表原文 | 集成 | 保留 |

### coordination.test.mjs（2 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| concurrent launches and stale owner leave exactly one listening service | 并发启动多实例/ stale 锁不误清 | 单 PID+锁回收 | 集成 | 保留 |
| occupied port is not treated as Kanban and foreign server is never stopped | 异类服务被误杀 | 拒绝+shutdown 零调用+外部仍监听 | 集成 | 保留：外部服务不被停止的关键断言 |

### lifecycle.test.mjs（6 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| activity resets idle timer; persistent ignores idle; cancel resets timer | 空闲判定错 | 注入时钟边界精确 | 单元 | 保留 |
| 活动租约嵌套保活，异常路径释放后重新计时，persistent 不受影响 | 租约泄漏/异常不释放 | 嵌套/异常/模式边界精确 | 单元 | 保留 |
| registration, activity, heartbeat and business requests work; invalid requests do not record project | 非法请求写入注册表 | 400+注册表精确 | 集成 | 保留 |
| auto-discovery never escalates; confirm/ignore transitions persist across restart | 自动发现越权升级/状态不回退 lastSeen | 三态流转+落盘精确 | 集成 | 保留 |
| injected registry write failure leaves disk and memory untouched | 写失败留部分状态 | 500+内存磁盘双不变 | 集成 | 保留：故障接缝负向路径 |
| health/status are read-only; mode validation and origin guard preserve state | 非法 mode/跨源改写状态 | 400/403/415+状态不被错误改写 | 集成 | 保留 |

### service-controls.test.mjs（2 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| mode success uses acknowledged state, while errors retain previous state and 409 is retryable | 失败伪报成功/状态被错误改写 | 成功用确认值+失败保留原态+409 可重试 | 单元 | 保留 |
| cancelled global stop sends no request; confirmed stop updates only on success | 取消发请求/失败更新状态 | 零请求+失败原态+成功才更新 | 单元 | 保留 |

### open.test.mjs（6 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| both skill-relative script paths exist and ordinary opening preserves persistent mode | skill 脚本路径漂移/open 改模式/创建项目文件 | 路径存在+模式不变+零文件 | 集成 | 保留 |
| failed service readiness does not report an opened URL | 未就绪伪报 URL | 空 stdout+占用诊断 | 集成 | 保留 |
| PowerShell environment transport preserves percent-encoded Windows URL | URL 经 PowerShell 损坏 | 原样往返 | 集成 | 保留 |
| explicit open confirms project as registered; ordinary control start only discovers | open 不确认/普通启动误确认 | 两入口状态精确 | 集成 | 保留 |
| new open entry degrades against legacy service: reuses it and registers instead of confirming | 对旧服务误确认/误替换 | 复用+register+零 confirm/shutdown | 集成 | 保留 |
| confirm failure does not open browser or claim success | 确认失败伪报成功 | 空 stdout+诊断 | 集成 | 保留 |

### upgrade.test.mjs（4 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| coordinated upgrade preserves persistent mode and registry | 换代丢模式/注册表/旧进程残留 | 版本+模式+注册表+新 PID | E2E | 保留 |
| legacy service without protocolVersion is upgraded instead of reused | 无协议号旧服务被复用 | 升级+legacy=false | 集成 | 保留 |
| mode change during coordination returns retryable 409, leaves confirmed state alone | 协调期模式被改写 | 409+模式不变+事后可改 | 集成 | 保留 |
| upgrade failure reports diagnostic rather than fake success | 换代失败伪报成功 | 诊断+shutdown 仅一次+外部仍监听 | 集成 | 保留 |

### gating.test.mjs（3 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| pending/ignored/unregistered roots are rejected from kanban writes with fs untouched | 非注册项目写盘/创建结构 | 八类写操作 403+零写盘+注册表不变 | 集成 | 保留 |
| registered root keeps idempotent init and write ops auto-ensure missing layout | init 不幂等/覆盖 current/写操作不补结构 | 幂等+current 保留+自动补齐 | 集成 | 保留 |
| p4 detect is gated: pending/ignored zero calls; confirm detects and caches; registered load refreshes; write path edit | 门控失效产生 P4 调用/缓存不刷新 | 各阶段调用序列精确 | 集成 | 保留 |

负向验证（任务 5.2）：临时副本移除写操作门控，确认 pending 根写操作返回非 403（目标断言失败）；原实现通过。

### projects.test.mjs（3 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| confirm, manual add, ignore and delete cover all state transitions with atomic persistence | 状态机流转错/落盘不原子 | 全流转+磁盘一致+无效输入 400 不变 | 集成 | 保留 |
| project write endpoints enforce same-origin and JSON content type | 跨源/非 JSON 写注册表 | 403/415+注册表不变 | 集成 | 保留 |
| GET /api/projects carries state for all three states and keeps lastSeen ordering data | 投影缺状态/排序数据缺失 | 三态+lastSeen 降序+重启保留 | 集成 | 保留 |

### registry.test.mjs（7 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| canonicalRoot 统一分隔符、尾斜杠、. 片段、大小写与中文空格路径，并拒绝相对路径 | 归一化分叉/相对路径放行 | 等价类相等+拒绝 null | 单元 | 保留 |
| legacy numeric import upgrades to registered with canonical keys; source untouched | 旧表导入丢条目/改源文件 | 合并规则+源不变+幂等 | 单元 | 保留 |
| stateless objects, numeric entries and invalid states upgrade to registered on load | 非法状态/坏 vcs 缓存污染 | 六例升级精确+原子落盘 | 单元 | 保留 |
| tri-state round-trip: pending/registered/ignored survive save/load like a service restart | 三态往返丢失/重复写回 | 往返相等+不再写回 | 单元 | 保留 |
| alias duplicates merge to one canonical entry and write back without duplicates | 别名重复/lastSeen 取旧 | 合并取新+落盘无重复 | 单元 | 保留 |
| legacy relative paths are compat-read without absolutization | 相对路径被绝对化 | 原样读取 | 单元 | 保留 |
| corrupt legacy data is reported and retained / atomic write failure retains existing valid registry and source | 损坏数据被覆盖/写失败毁旧表 | 报错+原文保留+注入 rename 失败旧表不变 | 单元 | 保留（两例均保留，故障模式不同） |

### vcs.test.mjs（14 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| classifyP4Output 三态分类 | 输出分类错 | 三态精确 | 单元 | 保留 |
| parseFstat 三态解析 | fstat 解析错 | depot/open/add/unmanaged 精确 | 单元 | 保留 |
| PATH 无 p4 时 detect 判不可用（非 P4）且不报错 | 无 p4 报错 | null+unmanaged 落回 | 单元 | 保留 |
| detect：映射 / 未映射 / 服务器不可达 unknown 三分支 | 检测分支错 | 三分支+调用序列 | 单元 | 保留 |
| 动词包装：edit/add/del/move/revert/fstat 的成功、unmanaged 与 hard-fail 路径 | 动词错误分类 | 各动词状态精确 | 单元 | 保留 |
| P4 项目写盘前 checkout：ok / unmanaged 落回 / hard-fail 不写盘 | 未 checkout 写盘/hard-fail 写盘 | edit 序列+失败不写盘 | 集成 | 保留 |
| EPERM 兜底：缓存非 P4 + 只读文件 → 重检翻转 P4 → checkout 后重试成功 | 只读 EPERM 无兜底 | 重检+edit 序列+缓存翻转 | 集成 | 保留 |
| EPERM 兜底：重检仍非 P4 则返回明确错误；非 P4 正常写盘零 p4 调用 | 兜底误调用/普通写盘调 p4 | 明确错误+零多余调用 | 集成 | 保留 |
| create 返回 created 列表（含 ensureLayout 与卷宗，排除临时文件） | created 缺项/含临时文件 | 列表精确 | 集成 | 保留 |
| remove 三态门控：depot / open-for-edit / open-for-add / unmanaged | 删除不走 p4 语义 | 四态调用序列精确 | 集成 | 保留 |
| rename 三态门控：depot p4 move / open-for-add FS+revert+add / unmanaged 纯 FS | 改名不走 p4 语义 | 三态序列+路径精确 | 集成 | 保留 |
| 活跃线程重命名时 kanban/current 同步写走 checkout 包装 | current 更新未 checkout | 调用序列+指针内容 | 集成 | 保留 |
| 自动发现不检测；确认与已注册加载刷新缓存；/api/projects 携带 vcs；写接口门控与越界拒绝 | 检测时机错/越界执行 p4 | 各阶段序列+越界零调用 | 集成 | 保留 |
| 非 P4 项目写接口零 p4 调用（服务端全链路） | 非 P4 项目写路径调 p4 | 全链路零多余调用 | 集成 | 保留 |

## 协议、发布与宿主端到端交付（任务 6.1、6.2）

### metadata.test.mjs（1 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| service metadata is independent of host manifest and protocol release version | 协议号随版本漂移/非法协议号放行 | 独立读取+非法拒绝 | 单元 | 保留 |

### protocol.test.mjs（6 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| numeric version comparison never mistakes older client for upgrade | 版本比较字符串化 | 数值比较+非法拒绝 | 单元 | 保留 |
| 表驱动 5 例：protocol negotiation same/newer/incompatible/legacy not older/legacy older | 协商策略错（误替换/误复用/误升级） | 各例 reuse/reject/upgrade+shutdown 次数 | 集成 | 保留：表驱动故障夹具 |

### server.test.mjs（1 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| health reports service metadata with no Kimi manifest present | 无宿主清单时 health 缺元数据 | 隔离副本四字段精确 | 集成 | 保留 |

### hooks.test.mjs（10 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| Codex manifest resources resolve and Windows command works under spaced Chinese path | 清单资源缺失/中文空格路径失效 | 资源存在+真实执行+零项目副作用 | E2E | 保留 |
| 表驱动 3 例：SessionStart startup/resume/compact emits exact shared convention and does not touch note | 注入内容漂移/读取便签 | 逐字等于 SYSTEM.md+便签不变 | E2E | 保留 |
| port conflict still emits convention and diagnoses only on stderr | 端口冲突阻断注入/污染 stdout | 注入正常+stderr 诊断+零副作用 | E2E | 保留 |
| Claude hooks config declares three events with plugin-root script references | Claude 配置结构漂移/引用缺失 | 三事件+引用存在+async 标记 | 静态 | 保留：宿主文件契约 |
| 表驱动 3 例：Claude SessionStart clear/compact/fork emits convention without ensuring the service | 非启动源误拉服务 | 注入正常+服务未启动+零副作用 | E2E | 保留 |
| Claude PostToolUse running control status is skipped as control activity | 控制命令计为活动 | 服务未启动+判定函数一致 | E2E | 保留 |

### dual-host.test.mjs（1 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| packaged Kimi and Codex adapters reuse one process and preserve registry on stop/restart | 双宿主多进程/注册表丢失/旧表被改 | 单 PID+三项目状态+旧表原文+换代 | E2E | 保留：真实解包双宿主闭环 |

### e2e.test.mjs（1 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| end-to-end: discover -> confirm/ignore -> explicit OpenKanban -> init -> delete/re-discover | 全链路状态机/副作用越界 | 六阶段状态+注册表落盘+零真实注册表触碰 | E2E | 保留 |

### publish.test.mjs（15 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| parseVersion 接受 X.Y.Z 与 vX.Y.Z，拒绝其他格式 | 版本解析放行非法 | 接受/拒绝精确 | 单元 | 保留 |
| nextPatch 递增小版本号 | 递增错 | 两例精确 | 单元 | 保留 |
| parseArgs 识别 --local 与可选版本号并拒绝无效参数 | 参数解析歧义 | 合法/非法精确 | 单元 | 保留 |
| rewriteVersion 更新五份清单与测试样例，保留其他版本字面量 | 漏改/误改固定样例 | 变更集精确+字面量保留 | 单元 | 保留 |
| rewriteVersion 跳过 publish.test.mjs 自身的版本字面量 | 自改写 | 跳过 | 单元 | 保留 |
| currentVersion 在仓库根清单版本不一致时报错 | 不一致静默 | 报错 | 单元 | 保留 |
| 干净工作区: 留空版本号自动小版本号+1，提交、注解 tag 并推送 | 自动递增/提交/tag/推送错 | 全链路 git 状态精确 | 集成 | 保留：真实临时克隆 |
| --local 只在本地提交并打 tag，不推送分支或 tag | --local 误推送 | 远端零痕迹 | 集成 | 保留 |
| --local 后再次普通发版复用本地 tag 并推送，不改版本或提交 | 复用误判/重复提交 | 复用+推送 | 集成 | 保留 |
| 最新提交已更新版本号时复用当前版本与提交，不再自动递增 | 复用场景误递增 | 复用+不新提交 | 集成 | 保留 |
| 最新提交已更新版本号时，显式版本参数仍按指定版本递增 | 显式参数被复用压制 | 按指定递增 | 集成 | 保留 |
| tag 已存在时中止 | 覆盖既有 tag | 中止+版本不变 | 集成 | 强化：补 HEAD 不变断言（拒绝路径零提交） |
| 同名 tag 指向其他提交时仍中止 | 误复用他人 tag | 中止+HEAD 不变 | 集成 | 保留 |
| 有未提交更改且拒绝确认时中止，不留发版痕迹 | 拒绝后留痕迹 | 未询问确认/零 tag/版本不变 | 集成 | 保留 |
| 有未提交更改且确认时只提交版本文件，其余更改保持未提交 | 无关更改被提交 | 提交集仅版本文件 | 集成 | 保留 |

### release.test.mjs（11 用例）
| 用例 | 目标故障 | 测试预言 | 层级 | 处置 |
| --- | --- | --- | --- | --- |
| all three release archives unpack with exact runtime resources and no development data | 包内容缺/多/混入开发数据 | 白名单精确+禁带目录+关键资源 | E2E | 保留：真实 zip 解包 |
| 表驱动 4 例：release fails before stage when manifest version differs from tag | 版本不一致仍暂存 | 拒绝+零产物 | 集成 | 保留：表驱动同故障 |
| missing hooks, entry resources or hidden Codex manifest fail upload verification | 缺资源仍过验 | 逐项拒绝 | 集成 | 保留 |
| packaged plugin reference mismatch and extra development file are rejected | 引用缺失/多文件过验 | 逐项拒绝 | 集成 | 保留 |
| Claude missing manifest, missing hook script or mixed Codex hooks fail verification | Claude 包混 Codex 产物 | 逐项拒绝 | 集成 | 保留 |
| convention longer than the Claude injection limit fails release staging | 超长约定过验 | 拒绝 | 集成 | 保留 |
| root marketplace points archive source at the pipeline Claude artifact over https | marketplace 指向错 | 静态契约+workflow 引用一致 | 静态 | 保留 |
| root Kimi manifest mirrors packaged metadata and resolves viewer resources | 根清单与包内漂移/引用失效 | 镜像精确+引用存在 | 静态 | 保留 |

## 遗留与边界

- 符号链接场景的负向证据受环境限制无法取得（原生 realpath 不可用），按设计记录原因，不宣称已证明检错能力；在原生能力正常的机器上，1.2 的探测会让这些场景恢复执行并保持红色判别力。
- 视觉验收补充：弹窗总高度约束（max-height 90vh + 窗口内滚动）加入 `docs/manual-acceptance.md` 文件引用联调表，任务 3.2 执行。
