# Spec Delta

## MODIFIED Requirements

### Requirement: 线程卷宗包含必备小节

每份 `thread.md` SHALL 具有程序内置的固定标题与目标：标题使用卷宗首个 H1，目标使用默认 `## 目标` 小节并携带稳定 `goal` 标记；新建卷宗 MUST 生成这两处结构，不依赖 schema 是否配置对应字段。项目 schema SHALL 描述 `status`、`completed`、`decisions`、`changes`、`dependencies` 五个可配置核心字段，默认 label 依次为 `status`、`已完成的工作`、`决策`、`Changes`、`依赖`。决策字段的说明 SHALL 要求每条决策同时包含决定内容与原因。项目 SHALL 以 `kanban/thread.schema.json` 和程序生成器提供其余新建卷宗结构，不再以 `kanban/templates/thread.md` 作为创建依据。

#### Scenario: 从模板创建线程

- **WHEN** 用户通过项目默认 schema 创建新线程
- **THEN** 所得卷宗包含固定标题、固定目标和全部可配置核心字段，用户只需填写目标即可投入使用

#### Scenario: schema 未配置目标

- **WHEN** 项目 schema 的 fields 中没有 `goal` 条目
- **THEN** 新卷宗仍包含固定 `## 目标` 小节和稳定标记，schema 校验不因此失败

#### Scenario: 固定结构不表示目标正文必填

- **WHEN** 创建线程时未提供目标描述
- **THEN** 固定目标小节仍被创建，其正文可以为空

#### Scenario: 决策记录包含原因

- **WHEN** 一条决策被记入卷宗
- **THEN** 该条目同时包含"决定了什么"与"为什么"，使后续会话不会重提已被否决的方案

### Requirement: Agent 会话启动时读取当前线程

当 `kanban/current` 指向线程时，Agent SHALL 在会话开始用一次 `active` 调用读取指针、当前卷宗及完整依赖闭包，并复述目标、进展与下一步。脚本 SHALL 独立分发，支持 `deps` 及批量读取其他线程和文件；`SYSTEM.md` MUST 仅保留 Node 调用方式。默认不请求确认，仅高风险显著分歧时 SHALL 请求确认并尽可能使用 QA。待命名活跃线程 SHALL 自动命名，非活跃线程不处理。Agent SHALL 按核心 key 识别字段，校准携带平铺依赖清单，元数据现取且不回写依赖方，MUST NOT 逐层调用 `meta` 或 `goal` 组装闭包。批量读取 MUST 限于已确定需要的目标。

脚本 SHALL 以稳定状态码或错误码区分无活跃线程、非法标识、线程或卷宗缺失、序号冲突及文件引用非法、缺失、越界、非普通文件；未预期异常使用通用错误码。无活跃线程退出 0，其余可预期失败 SHALL 非零并说明原因。

#### Scenario: 存在活跃线程

- **WHEN** 用户开启新会话且 `kanban/current` 指向线程 T
- **THEN** Agent 通过一次 `active` 调用获得 T 的卷宗与完整依赖闭包，在正式工作前复述目标、当前进展与下一步，不例行请求确认或等待用户回复

#### Scenario: 高风险分歧时请求确认

- **WHEN** 用户当前需求与线程内容存在显著分歧，且按当前需求继续可能造成严重后果
- **THEN** Agent 在继续工作前请求用户确认或纠正，并尽可能通过 QA（结构化提问工具）提出

#### Scenario: 一般分歧不请求确认

- **WHEN** 用户当前需求与线程内容的分歧不显著，或继续工作不可能造成严重后果
- **THEN** Agent 不请求校准确认，按用户当前需求继续工作

#### Scenario: 活跃线程处于待命名状态

- **WHEN** 会话开始，且活跃线程的 slug 精确等于 `unnamed-pending`
- **THEN** Agent 先自动据卷宗标题生成英文 kebab-case slug 并调用重命名接口完成命名，随后在校准复述中报告命名结果，全程不询问用户

#### Scenario: 非活跃的待命名线程不处理

- **WHEN** 存在 slug 为 `unnamed-pending` 的线程，但它不是当前活跃线程
- **THEN** Agent 不对其执行命名，留待其被激活后的会话校准处理

#### Scenario: 无活跃线程

- **WHEN** `kanban/current` 为空或不存在
- **THEN** Agent 不执行线程校准，正常工作

#### Scenario: 校准时携带依赖清单

- **WHEN** 活跃线程具有直接或间接核心依赖
- **THEN** 同一次 `active` 输出包含完整平铺清单，校准可直接使用各依赖的 ID、标题、目标与依赖链，无需补充 status 查询

#### Scenario: 核心字段修改显示名

- **WHEN** schema 修改可配置核心字段的 label，卷宗仍可通过稳定 key 或旧默认 label 映射
- **THEN** Agent 校准仍使用对应核心字段，固定标题与目标不受 schema label 影响

#### Scenario: 推进期间渐进式展开

- **WHEN** 推进活跃线程时 Agent 需要依赖上下文
- **THEN** Agent 直接使用本次脚本返回的完整平铺清单；仅在目标仍不足时按需读取特定依赖的完整卷宗，不逐层组装依赖闭包

#### Scenario: 沿依赖链递归展开

- **WHEN** 被展开的依赖线程自身的核心依赖字段又指向其他线程
- **THEN** 读取脚本递归解析并在同一次结果中平铺返回，依赖链标明各间接依赖的来源

### Requirement: 项目级线程 Schema

系统 SHALL 以项目 `kanban/thread.schema.json` 的有序 fields 和 views 配置可变字段与页面入口，固定标题和目标 MUST NOT 要求配置。fields 每项 SHALL 具有稳定 key、label、类型和说明；`status`、`completed`、`decisions`、`changes`、`dependencies` MUST 各出现一次且类型固定，自定义字段 SHALL 使用受支持类型和不重复的 key。存量 `goal` 条目 SHALL 兼容归一化为内置目标，其自定义属性不得改变新卷宗结构，读取不得回写删除。views SHALL 配置 key、label 和必要字段绑定，MUST NOT 配置 kind；唯一无 fieldKey 的入口为 table，其余按字段类型呈现看板或引用图。schema 缺失时 SHALL 使用内置默认值，省略 views 时仅在有效配置补齐；其他非法配置 MUST 明确报错，不得静默回退。

#### Scenario: 使用默认 schema

- **WHEN** 项目尚无自定义 `thread.schema.json`
- **THEN** 有效结构包含固定标题与目标、五个可配置核心字段、status 四态及默认说明，并显式包含全部字段表格、核心 status 看板和核心 dependencies 引用图三个视图

#### Scenario: 增加自定义字段

- **WHEN** 项目在可配置核心字段之外增加一个 key 唯一的受支持类型字段
- **THEN** 新线程包含固定标题、目标和该自定义字段，既有线程可将自定义字段读取为空值，核心字段的工作流语义不变，且不会仅因字段类型自动增加视图入口

#### Scenario: 存量 schema 携带 goal 配置

- **WHEN** 既有 schema 包含带自定义 label、default、required 或 description 的 `goal` 条目
- **THEN** 系统继续读取项目与卷宗，以固定目标语义生成和投影内容，不回写 schema，也不让自定义属性改变新卷宗的固定目标结构

#### Scenario: 配置有序视图清单

- **WHEN** 项目在 `views` 中配置表格、看板和引用图的 key、label、顺序及字段绑定
- **THEN** 有效 schema 按配置保留这些入口且不包含独立 kind，视图 key 不重复，table 不包含 fieldKey，非 table 的运行时类型由绑定字段类型推导

#### Scenario: 既有 schema 省略视图清单

- **WHEN** 本变更前生成的合法 schema 只有 `version` 和 `fields`
- **THEN** 读取结果补入默认三视图供页面使用，项目文件不被读取操作改写

#### Scenario: 核心字段被移除或类型不兼容

- **WHEN** schema 缺少 `status`、`completed`、`decisions`、`changes`、`dependencies` 中任一字段，或为其配置规定之外的类型
- **THEN** 系统报告 schema 错误并拒绝依赖该 schema 的写操作，不把配置替换为默认 schema

#### Scenario: 字段 key 或 label 冲突

- **WHEN** 两个字段具有相同 key，或其 label 无法唯一映射到文档小节
- **THEN** 系统报告明确配置错误，不猜测字段对应关系

#### Scenario: 视图配置非法

- **WHEN** `views` 为空、缺少或重复 table、视图 key 重复、配置了独立 kind、非 table 的 `fieldKey` 重复，或视图绑定了缺失字段或不支持的 markdown 字段
- **THEN** 系统报告带视图位置的 schema 错误并拒绝相关写操作，不以默认视图替代非法配置

## ADDED Requirements

### Requirement: 依赖闭包平铺输出

读取脚本 SHALL 从每个指定根线程的核心 `dependencies` 递归解析完整闭包，按直接依赖书写顺序以深度优先先序平铺输出，根线程自身不重复出现在依赖清单中。每个有效依赖条目 MUST 固定包含四位 ID、标题、完整目标正文和从根线程到该节点的首次发现依赖链，MUST NOT 输出 status；这些输出列 SHALL 由脚本固定提供，不读取 schema 决定是否包含。目标 SHALL 去除字段说明注释并保留其余 Markdown 内容。`active` SHALL 对活跃线程执行同一展开，`deps NNNN...` SHALL 按参数顺序分别展开各根线程。

#### Scenario: 递归展开多层依赖

- **WHEN** 根线程 A 依赖 B，B 依赖 C，且 A 的 `active` 或 `deps` 被读取
- **THEN** 输出依次包含 B 与 C 的固定字段，C 的依赖链为 A 到 B 到 C，不输出任何依赖的 status

#### Scenario: 共享依赖去重

- **WHEN** A 同时依赖 B 和 C，且 B 与 C 都依赖 D
- **THEN** D 仅输出一次，并保留首次发现它的依赖链，遍历能够正常结束

#### Scenario: 环路终止并标记

- **WHEN** 核心依赖关系形成有向环路
- **THEN** 已输出节点不重复生成条目，脚本报告构成环路的引用并继续处理其他分支，不无限递归

#### Scenario: 悬空依赖保留固定列

- **WHEN** 依赖闭包包含不存在的四位序号
- **THEN** 该条目保留 ID、空标题、空目标和依赖链，附加明确悬空错误，其他有效分支继续输出

#### Scenario: 无依赖

- **WHEN** 根线程没有任何核心依赖
- **THEN** 脚本返回明确的无依赖结果，不读取其他线程卷宗

#### Scenario: 自定义 schema 不改变输出列

- **WHEN** 项目省略 `goal` 配置或携带存量自定义 `goal` 配置
- **THEN** 每条有效依赖仍固定输出 ID、标题、完整目标和依赖链，且不增加 status 或其他可配置输出列
