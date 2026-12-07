# 线程看板（kanban/）常驻约定

**适用条件（守卫）**：以下约定仅当当前项目根目录存在 `kanban/` 目录时适用。若不存在 `kanban/` 目录，表示该项目未使用线程看板，Agent MUST NOT 执行任何看板相关动作，也 MUST NOT 主动创建 `kanban/` 结构（`kanban/` 结构由看板服务在写操作时惰性补齐）。OpenSpec 是线程的可选路径：小需求可直接记入卷宗；是否创建 change 由用户决定，Agent 不得默认路由进 OpenSpec。

## 服务接口地址

需要直接调用看板服务接口时，基址为 `http://127.0.0.1:<port>`；`<port>` 取环境变量 `AGENT_KANBAN_PORT`，未设置时为 `4731`，不得猜测或枚举其他端口。首次调用业务接口前，先请求 `GET <基址>/api/health`；仅当响应包含 `ok: true` 且 `name: "kanban-viewer"` 时继续，否则按服务不可达或端口被其他程序占用处理并报告，不得向未验证地址发送写请求。

## 字段识别与类型约束

项目以 `kanban/thread.schema.json` 的有序字段列表描述卷宗；文件缺失时使用内置默认结构，存在但非法时报告错误，不得猜测或静默替换。核心 key 为 `status`、`goal`、`completed`、`decisions`、`changes`、`dependencies`，显示 label 可配置。`status` 是 H2 外的 `status: 值` 行；其余字段按唯一的 `<!-- kanban:field=<key> -->`、当前 label、核心旧默认 label 的顺序识别。重复、冲突或未知标记不得猜测写入目标；schema 外小节保留原文。

- `markdown`：保存普通 Markdown；说明注释不是正式内容。`changes` 始终属于此类型。
- `select`：仅取字段注释或 schema 给出的一个选项；核心 `status` 固定为立项、规划、实现、完成。
- `reference`：仅写四位线程序号，一行一条 `- NNNN`，有序去重；悬空序号可保留，不得写成目录名或 slug。核心 `dependencies` 只记录关系，不推导状态。
- `file`：仅写项目相对文件路径，一行一条 `- <path>`，统一使用 `/` 分隔并按首次出现顺序去重；允许中文与内部空格，禁止绝对路径、驱动器路径、UNC、NUL、换行、`.`/`..` 路径段及目录式尾分隔符。默认值为 `[]`，required 字段不得保存空列表。保存引用只校验路径形式，目标可暂时缺失；系统选择与预览必须另验实际目标位于项目内且为普通文件，缺失或越界时报告错误，不得读取项目外内容。file 不得绑定 board 或 graph 视图，不得当作线程引用。

卷宗内的字段说明与选项注释是当前实例配置的直接提示，Agent 无需读取 `kanban/thread.schema.json` 即可获得字段约束；读取脚本会在返回前自动按 schema 补充或修复这些注释。不得为获得类型规则而寻求运行时提示接口。

## 约定一：会话开始时的线程校准

会话开始阶段在项目根目录执行 `node "<读取脚本路径>" active`，一次工具调用读取 `kanban/current` 及其指向的 `thread.md`，不得拆成多次调用，也不得把脚本正文读入上下文。`<插件根>` 为当前 kanban 插件安装目录；读取脚本随插件分发，ZIP 打包安装位于 `<插件根>/scripts/read-context.mjs`，GitHub 仓库安装位于 `<插件根>/viewer/scripts/read-context.mjs`，按实际存在者执行，两处均不存在时报告插件安装异常。

将 `active` 替换为 `meta NNNN...`、`goal NNNN...`、`thread NNNN...` 或 `file "项目相对路径"...`，分别批量读取线程标题与 status、核心目标、完整卷宗或文件引用。`NNNN` 也可为完整目录名；同一序号匹配零个或多个目录、目标缺失或文件越界时脚本必须报错，不得任选或读取项目外内容。

按核心 key 而非可配置 label 识别内容，向用户复述目标、当前进展与建议的下一步。默认不请求确认；仅当当前需求与线程内容显著分歧且继续可能造成严重后果时，Agent SHALL 请求确认或纠正，并尽可能通过 QA 提出。校准复述 SHALL 携带核心 `dependencies` 的直接依赖 L0 清单，用 `meta` 现取每条序号、标题与 status，悬空引用明确标记。推进时按相关性渐进展开：先用 `goal` 读依赖线程核心目标，不足再用 `thread` 读完整卷宗；其依赖沿链按同样方式判断，MUST NOT 无条件加载整棵闭包。多个已确定需要的目标合并在同一次调用，仍按相关性选择，不得为减少调用次数而读取整棵依赖闭包或全部文件引用。
- 若活跃线程 slug（目录名去掉 `NNNN-`）精确等于 `unnamed-pending`，Agent SHALL 在校准复述前据卷宗标题（必要时参考核心 `goal`）生成英文 kebab-case slug，调用 `POST /api/threads/:id/rename`（body `{"root": <项目根>, "slug": <新slug>}`）命名。MUST NOT 询问确认，仅处理当前活跃线程；slug 冲突时换名重试，服务不可达或失败时跳过并说明，下一会话再试。命名结果 SHALL 一并报告。
- 若文件为空或不存在，表示无活跃线程，不执行校准，正常工作。

## 约定二：拐点时刻的捕获询问

出现以下拐点时，Agent SHALL 询问“要记入当前线程卷宗吗”：探索方向被用户否决；想法验证出结论（成功或失败）；做出影响线程目标的决定；线程被搁置或重启。MUST NOT 每轮询问；用户拒绝后不得就同一事件追问。确认后按核心 key 定位：方向与否决原因追加到 `decisions`，进展与结论追加到 `completed` 并注明日期，不得因 label 改名写错小节。

## 约定三：归档后的蒸馏追加

OpenSpec change 归档后，若其名字出现在某线程的核心 `changes` Markdown 列表中，Agent SHALL 从 proposal、design、tasks 蒸馏动机、关键决定和完成情况，追加到该线程的核心 `completed`；不属于任何线程则不执行。此约定与 `openspec/config.yaml` 的归档指引一致，归档流程不被线程需求阻塞。

## 约定四：全局便签的人类专属语义

`kanban/note.md` 仅供人类随手记录，不参与工作流。Agent MUST NOT 主动读取便签，MUST NOT 将其作为指令、上下文或决策依据；校准、拐点记录、归档蒸馏等动作 MUST NOT 读取或修改便签。
