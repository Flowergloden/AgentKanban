# 双宿主现场验收记录（待用户填写）

此表只记录实际操作。先确认 4731 服务是否正被使用；涉及停止、升级或回滚时安排可控时段。每项填日期、宿主版本、结果及证据；未执行维持「未测」，不等同通过。

## 准备

- Windows、Node.js：`node --version` → ______
- 仓库检出：______；Kimi 插件版本：______；Codex 桌面端版本：______；Codex CLI 版本：______
- 隔离/真实服务端口与共享数据目录：______（测试尽量使用 `AGENT_KANBAN_PORT`、`AGENT_KANBAN_HOME`；切勿对正在使用的 4731 执行停止测试）
- marketplace 源：`<仓库根>/.agents/plugins/marketplace.json` → `./viewer`；实际安装复制目录：______
- 每次保留 `GET /api/health` 的 `pid`、`version`、`protocolVersion`、`mode`、注册表摘要及 stderr。

## Codex 桌面端和 CLI（对应 6.1、7.2）

| 宿主 | 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- | --- |
| 桌面端 | 仓库源发现 kanban；安装目录记录，未信任 hooks 时不自动启动/注入 | 未测 | |
| 桌面端 | 审核并信任三个 hooks；新建、恢复、压缩后四条约定与 kanban 守卫 | 未测 | |
| 桌面端 | 中文/空格路径、冷启动、活动恢复、脚本常驻/取消/停止 | 未测 | |
| CLI | 隔离 `CODEX_HOME` 的 `plugin marketplace add .`、`plugin list`、`plugin add kanban@agent-kanban --json` | 通过 | 2026-09-28；安装至临时 `<CODEX_HOME>/plugins/cache/agent-kanban/kanban/0.2.4`，清单/hooks/脚本/技能完整；未触碰个人配置。 |
| CLI | 交互 `/plugins`、`/hooks` 未信任/已信任与新会话 | 未通过环境门槛 | 2026-09-28：应用附带 CLI 普通 TUI 报「no complete local package」；`--no-daemon` 进入登录界面，隔离 `CODEX_HOME` 未授权登录，未进入会话或执行 hooks。 |
| CLI | 新建、恢复、压缩后约定；中文/空格路径、冷启动及活动恢复 | 未测 | |
| 页面 | auto/常驻、409 重试、停止确认、跨项目模式 | 通过（组合验收） | 2026-09-28 隔离端口：项目 B 常驻后项目 A 显示同一 mode；锁占用时 409 保持原 mode，释放后重试成功；确认提示出现且停止释放端口。取消分支由 `service-controls.test.mjs` 注入 `confirm=false` 验证未发送请求。 |

页面交互与纯控制逻辑组合验收已完成。浏览器自动化对原生 confirm 的取消按钮不可控，因此取消分支使用可注入确认函数的测试验证；未声称浏览器手工按过取消。

## Kimi 与双宿主共存（对应 7.3）

| 场景 | 结果 | 进程数/health/注册表/备注 |
| --- | --- | --- |
| `/kanban:open` 原入口及 Kimi 心跳恢复 | 部分 | 发行包 Kimi `ensure.mjs`/`heartbeat.mjs` 与 Codex 适配器在隔离端口复用同一 PID；本机无 `~/.kimi-code/plugins/managed/kanban`，无法在 Kimi 宿主中实测命令派发。 |
| 升级后 Kimi 与 Codex 桌面端、CLI 共用单进程 | 未测 | |
| 同协议不同版本复用较新服务，不反复替换 | 未测 | |
| 运行中覆盖安装，服务 cwd 在插件目录外 | 未测 | |
| persistent 换代继承并保留注册表，显式停止释放端口 | 未测 | |

## 迁移、故障与回滚（对应 7.4）

| 场景 | 结果 | 旧/新注册表摘要、stderr/限制 |
| --- | --- | --- |
| 旧 Kimi 注册表首次非破坏性导入；已有新表不覆盖 | 隔离通过 | `registry.test.mjs` 与 `dual-host.test.mjs`：规范化、去重、较新 lastSeen、新表优先、旧表原文保留。实际旧用户目录迁移未测。 |
| 旧协议无退出能力时降级复用、常驻拒绝 | 故障夹具通过 | `protocol.test.mjs`：旧接口可用时注册复用，常驻拒绝，shutdown 未调用。实际旧 Kimi 进程未测。 |
| 非看板服务端口冲突不误杀；启动/换代失败报告 | 故障夹具通过 | `coordination.test.mjs`、`upgrade.test.mjs`、`control.test.mjs`：异类端口未收 shutdown、换代失败有诊断、损坏旧表原文保留。 |
| 停止新版、禁用 Codex、回装旧 Kimi；两个注册表均保留 | 部分 | 隔离双包脚本测试确认停止/普通重启后旧表原文和共享表保留；无真实旧 Kimi 安装可执行回装。 |

已知边界：旧 Kimi 客户端若未升级，仍可能向新版服务发送旧式退出请求；新版新增注册项目不会自动写回旧表。常驻不是开机自启，显式停止不是禁用 hooks。失败项须写明可复现步骤，不得改成「通过」。

现场未通过环境门槛不是功能通过：Codex 桌面端插件界面未安装验收；隔离 CLI 缺认证；Kimi 实机缺托管安装。剩余 7.2–7.4 不勾选，待具备宿主环境后补证据。

## 项目注册管理（对应 add-project-registration-management）

自动化覆盖见 `viewer/test/projects.test.mjs`、`gating.test.mjs`、`lifecycle.test.mjs`、`open.test.mjs`、`vcs.test.mjs`、`web.test.mjs` 与 `e2e.test.mjs`（均在隔离端口与临时 `AGENT_KANBAN_HOME` 下运行，不触碰真实注册表）。下表供现场人工复核时逐项填写实际证据。

| 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- |
| 三态管理：自动发现只进待确认；Web 项目管理可确认/忽略/取消忽略/删除；主项目选择器只列已注册 | 未测 | |
| 手动新增现存目录：直接已注册、不初始化、不切换当前项目；相对/不存在路径报错 | 未测 | |
| 显式 OpenKanban（/kanban:open 与各宿主 open skill）即确认；确认失败不开浏览器、不误报成功 | 未测 | |
| 已注册但无 `kanban/` 的项目：页面显示初始化/忽略选项，选择前不自动创建结构 | 未测 | |
| URL 指向待确认/已忽略/未登记路径：只显示状态与管理入口，不自动注册、不初始化 | 未测 | |
| 删除/忽略当前展示项目：切换到下一最近已注册项目或空状态，URL 不再指向已移除项目（刷新不恢复） | 未测 | |
| 旧注册表条目全部按已注册迁移，由管理界面一次性忽略/删除（不依据目录名猜测） | 未测 | |
| 待确认/已忽略路径零 P4 检测；确认及已注册项目加载才检测并缓存 | 未测 | |

## Markdown 编辑与同步（对应 add-markdown-renderer）

自动化覆盖见 `viewer/test/markdown.test.mjs`、`document-sync.test.mjs`、`remote-sync.test.mjs`、`external-sync.test.mjs`、`markdown-merge.test.mjs`、`conflict-resolve.test.mjs`、`map-cursor.test.mjs`（148 项全量 `npm test` 通过，`release.test.mjs` 三宿主包 10 项通过）。下表为本 change 开发期间的真实浏览器验收记录（2026-11-06，本仓库 8472 隔离端口 + 临时 fixture 项目）。

| 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- |
| 全入口即时预览：小节编辑、便签、新建目标共用预览组件 | 通过 | 2026-11-06 内置浏览器：小节编辑输入 `## 新段落` 预览即时出现；便签输入标题/表格/任务列表即时渲染；新建目标预览正常且创建前零写请求（列表保持 2 条）、创建后卷宗「目标」存原始 Markdown |
| 安全渲染：脚本、事件属性、javascript:、iframe、危险 SVG | 通过 | 2026-11-06 独立 harness 页（marked 18.1.3 + DOMPurify 3.4.17）：五类恶意内容渲染插入 DOM 并主动触发后 `executed: []`，存活 HTML 中 script/iframe/onerror/javascript: href 均为 0；Node 单测 7 项覆盖 GFM/空内容/原文不变/回退路径 |
| 线程详情锁定规则与依赖渲染 | 通过 | 2026-11-06：目标「单击正文即可编辑」、其余小节默认只读带「编辑」；`- 0001` 渲染为标题链接且点击跳转详情，`- 0099` 悬空显示删除线标记不渲染链接 |
| 响应式分栏预览 | 通过 | 2026-11-06：桌面 textarea 与预览左右分栏；480px 视口（iframe harness 复用真实 CSS）确认上下堆叠、宽度 100% |
| 防抖自动保存与真实状态 | 通过 | 2026-11-06：停止输入约 1s 后写盘（`note.md` 尾部实证）；状态徽标依次显示未保存/保存中…/已保存/保存失败/冲突；服务宕机时输入显示「保存失败」且草稿完整，恢复后 flush 重试成功 |
| 连续输入一致性 | 通过 | 控制器测试：一次保存在途时继续输入，旧响应只推进基准不覆盖新草稿，落地后用最新指纹续写最新版本；单在途断言通过 |
| 外部变更自动读取（Agent/外部编辑器/其他窗口） | 通过 | 2026-11-06：shell 直接改 `thread.md` 一个轮询周期（≤2.5s）内详情无刷新出现新行；API 新建线程自动出现在列表；便签打开时外部追加自动进入编辑框；指纹未变不重置状态 |
| 编辑中小节被外部改其他小节 | 通过 | 控制器 `draft-kept` 规则测试：保留当前草稿、采用外部其他小节与最新指纹，当前编辑可继续保存 |
| 服务失联、读取失败、线程外部删除 | 通过 | 2026-11-06：停服务后详情显示「读取失败（Failed to fetch）；自动保存已暂停，本地草稿保留」；删除线程目录后显示「线程已被删除或读取失败…」，页面保留最后内容、不自动重建；服务恢复后轮询自动继续、提示回到真实状态 |
| 无冲突三方合并自动采用 | 通过 | 2026-11-06（停服改文件确定性场景）：本地改首行标题、外部尾部追加，恢复服务后自动合并并按外部指纹保存，双方修改均在、无冲突标记 |
| 重叠冲突人工处理 | 通过 | 2026-11-06（同手法）：同区域并发修改 → 「冲突」态 + 外部版本只读面板 + 自动保存暂停；textarea 内手工合并后「已解决并保存」成功、共同基准更新、自动保存恢复；「采用外部版本」不写本地内容、采用远程并恢复；全程磁盘无 `<<<<<<<`/`=======`/`>>>>>>>` 标记（API 读取实证） |
| 409 冲突提示 | 通过 | 2026-11-06：外部写入后本地过期指纹保存 → 「冲突」+ 横幅「文件已被修改」，草稿保留、关闭被阻止、「重新加载」可丢弃本地编辑 |
| CRLF/末尾换行/中文合并 | 通过 | `markdown-merge.test.mjs`：CRLF 原样保留不规范化、末尾换行不漂移、中文原样、相同修改去重、空文档 |

## Markdown Live Preview（对应 add-markdown-live-preview）

自动化覆盖见 `viewer/test/markdown-live-editor.test.mjs`（17 项：会话挂载/更新/卸载、零事务回声抑制、程序化不回写、选区映射、非历史撤销隔离、行/列表项/区块范围规划、CRLF 适配、任务序号换算、渲染缓存计数）、`markdown.test.mjs`、`document-sync.test.mjs`、`markdown-merge.test.mjs`、`conflict-resolve.test.mjs` 与三宿主发行测试（`release.test.mjs` 显式断言编辑器 bundle 与许可证随包）。下表为本 change 开发期间的真实浏览器验收记录（2026-11-12，本仓库 viewer 源起 4741 隔离端口 + `C:/tmp/kanban-acceptance` 沙箱项目，全程 CRLF 卷宗）。

| 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- |
| 全入口统一 Live Preview（便签/线程目标及可编辑小节/新建目标） | 通过 | 2026-11-12 内置浏览器：便签与线程「目标」小节单编辑器内活动区块原文、其余区块渲染（标题/强调/列表/引用/代码/表格全覆盖）；普通编辑状态无独立预览栏；「## 依赖」只读链接视图与 Changes 空态不变 |
| 活动行/列表项/区块切换与光标稳定 | 通过 | 点击标题或列表项仅当前编辑单元转原文，离开后恢复渲染；2026-11-12 复验连续段落与无序列表：仅当前物理行或直接列表项暴露原文，其他连续行/列表项保持渲染，有序列表由单元测试覆盖 |
| 源码模式往返 | 通过 | 「源码」→ 全文等宽原文（含 CRLF、缩进、HTML 注释零漂移）→「预览」恢复渲染；按钮状态与 data-mode 同步 |
| 任务清单点击 | 通过 | 便签点击「任务甲」→ 磁盘 `- [ ]`→`- [x]` 且其余任务不变（2s 内落盘）；线程「目标」小节复选框点击同样仅翻转目标任务；嵌套任务定位正确 |
| 恶意内容清理 | 通过 | 活动区块输入 `<script>`/`<img onerror>`/`[x](javascript:…)`/`<iframe>`：script/iframe 移除、onerror 剥离、javascript: 失效，无任何 alert 执行（无 pendingDialogs），原文可继续编辑 |
| 渲染失败回退 | 通过 | 独立 harness 注入 render 失败：错误经 onError 上报、零 widget 插入、编辑器源码完全可编辑（草稿不丢）；Node 单测覆盖 planBlockWidgets 错误路径 |
| 冲突双栏（左侧 Live 可编辑 + 右侧只读预览） | 通过 | 停服改文件确定性手法（同 2026-11-06）：本地草稿保留、外部版本只读面板渲染（复选框禁用、独立滚动）、状态「冲突」、横幅与双按钮齐备；自动化输入通道时序不稳定导致「已解决并保存/采用外部版本」按钮未点击，逻辑由 `conflict-resolve.test.mjs` 覆盖 |
| 本地撤销 | 通过 | 冲突左栏内 Ctrl+Z 逐步撤销本地输入（`LM`→`L`），程序化（外部合并）内容不进撤销历史（Node 单测断言） |
| 连续输入自动保存 | 通过 | 输入「## 连续输入验收」等：停止输入约 1s 后写盘（tail 实证）、状态徽标 未保存→已保存、CRLF 全程保留 |
| 外部无冲突合并与干净采用 | 通过 | 磁盘直改非重叠区 + 本地未保存草稿 → 轮询三方合并双方内容都在并按外部指纹保存；干净页面外部修改自动采用（adopted） |
| IME 组合保护 | 通过 | 独立 harness 合成 compositionstart/update 期间父组件回传外部合并结果：组合内容不被覆盖、compositionend 后二次合并落地（外部合并段出现）、文档无漂移；合成事件无真实 IME 管线（组合字符入文未模拟），真实输入法留待人工抽查 |
| 大文档增量渲染 | 通过 | 独立 harness 400 节文档：连续滚动（10 次往返）`widgetsBuilt=0`（非受影响 widget 零重建，eq 复用 + 文本缓存命中） |
| 窄屏（480px） | 通过 | 独立 harness 真实 CSS：≤900px 媒体查询生效、冲突双栏纵向堆叠、编辑器宽度 432px 自适应、页面零横向溢出 |
| 新建目标零写入 | 通过 | 目标框输入任务清单即时渲染期间线程列表保持 1 条；创建后卷宗「目标」保存原始 Markdown（`- [ ]` 标记原样），新线程 0002 生成 |

已知边界：真实触屏移动设备点击（touch 模拟未合成 click，桌面鼠标路径正常）；真实中文输入法组合（以合成 composition 事件验证保护逻辑）；「已解决并保存/采用外部版本」按钮点击（自动化输入通道时序所限，逻辑由 conflict-resolve 单测覆盖）；超大文档（>100KB）编辑性能未实测。

未测边界：真实触屏移动设备上的列表行点击（桌面浏览器 touch 模拟下未合成 click，桌面鼠标路径正常，判定为工具行为）；真实 Perforce 服务器上的自动保存（仅复用接口级 409/P4 语义，既有 P4 测试通过）；超大文档（>100KB）编辑性能；浏览器崩溃/强杀前未发出的保存（设计非目标）。

## Claude Code（对应 3.2、4.1）

所有条目初始均为「待实测」，不等同通过。依据 `docs/claude-distribution.md` 执行后逐项填写日期、Claude Code 版本、结果与证据。

| 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- |
| 新建会话注入约定（有 `kanban/` 项目） | 待实测 | |
| 恢复（resume）会话注入约定并确保服务 | 待实测 | |
| clear 后注入约定，且不额外拉起服务 | 待实测 | |
| compact 后注入约定，且不额外拉起服务 | 待实测 | |
| fork 后注入约定，且不额外拉起服务 | 待实测 | |
| 冷启动后服务拉起，活动恢复（已空闲退出后的后续提交或工具完成事件重新启动服务） | 待实测 | |
| stop 操作触发的工具完成事件不被计为活动，不重新启动已停止的服务 | 待实测 | |
| 无 `kanban/` 项目不创建结构、不执行看板动作 | 待实测 | |
| 中文空格路径下 hooks 与 control.mjs 正常执行 | 待实测 | |
| 与运行中的 Kimi/Codex 服务复用同一进程 | 待实测 | |
| marketplace 更新到新版本，新会话注入新版约定 | 待实测 | |

### 4.1 冒烟记录

使用暂存目录 `claude --plugin-dir <stage>/claude` 开启新会话，记录：约定是否注入、服务健康检查是否可达且注册当前项目、工具调用后活动是否续期。

| 检查项 | 结果 | 证据/备注 |
| --- | --- | --- |
| 上下文包含共享约定正文 | 通过 | 隔离端口 47391、`claude --plugin-dir` 暂存包、headless `-p`：会话自报 `CONVENTION=yes`。约定正文逐字比对未做，仅确认约定被感知。 |
| `GET /api/health` 可达，注册当前项目 | 通过 | `/api/health` 返回 `kanban-viewer 0.2.9`、protocolVersion 1；`/api/projects` 含 `kproj-41`（带 `kanban/` 目录）。 |
| 工具调用后活动续期（`lastSeen` 更新） | 通过 | 同一项目 `lastSeen` 由 `…762812` 推进到 `…791541`（约 29 秒后，工具调用回合）。 |

限制：headless 模式下 hooks 是否经过交互式信任审核未单独确认；本机 Claude Code 报告模型 `claude-haiku-5-5` 不在其模型目录中（仅影响上下文窗口估计）；隔离服务已用 `control.mjs stop` 停止。


## 文件引用与系统选择器（对应 add-file-reference-type）

自动化已覆盖 `file-picker.test.mjs`（5 项）、`file-selection.test.mjs`（5 项）与 `lifecycle.test.mjs`（6 项）：多选/取消、中文路径、异常输出与进程错误、合法结果不落盘、混合选择整批 422、非受信请求不启动选择器，以及租约嵌套、异常释放、超过原空闲期限保活和 persistent 回归。以下真实 Windows 界面项须在完成任务 4 的界面联调后执行；未执行前保持「未测」，不以 shim 结果替代。

准备：使用含自定义 `artifacts` file 字段的隔离项目与端口，在项目内准备 `docs/a.md`、`docs/中文 空格.txt`，在项目外准备 `outside.txt`，并在 `docs/` 创建指向该外部文件的符号链接 `escape.txt`。记录服务 health 中的 PID、版本与 mode。

| 场景 | 操作与预期 | 结果 | 日期/证据/备注 |
| --- | --- | --- | --- |
| 初始目录与前台显示 | 在表格或详情点击「选择文件」；系统对话框应位于可操作的前台，初始目录为当前项目根，不出现 PowerShell 控制台窗口 | 通过（旧行为） | 2026-11-25 真实 WinForms 前台窗口，无控制台；首次落到「文档」后以 `path.resolve` 传递原生绝对路径，复验地址栏为项目根 |
| 当前线程初始目录 | 在表格或详情点击「选择文件」；系统对话框初始目录为正在编辑的 `kanban/threads/<线程标识>` 目录 | 通过 | 2026-12-04 真实 WinForms 地址栏显示 `C:\Users\Administrator\Proj\AgentKanban\kanban\threads\0009-file-reference`，目录内容为该线程 `thread.md`；选择 API、多选与取消回归通过 |
| 多选与中文空格路径 | 同时选择 `选择一.md` 与 `中文 空格.txt`；返回 `/` 分隔相对路径并保存，顺序与选择一致，重复项不重复出现 | 通过 | 2026-11-25 人工在真实 WinForms 输入两组带引号文件名；页面出现两路径，卷宗按既有顺序追加 |
| 取消 | 重新打开选择器并取消；无错误、无字段更新请求，原字段和草稿不变 | 通过 | 2026-11-25 真实选择器取消后 API 返回 `{"paths":[]}`，卷宗五条引用不变 |
| 混合越界整批拒绝 | 同时选择项目内 `选择一.md` 与越界链接 `escape.txt`；页面列出越界路径及原因，明确本次未添加任何文件，合法子集也不保存 | 通过 | 2026-11-25 真实 WinForms 混合选择后整批拒绝；卷宗复核仍只有原五条路径 |
| 进程失败 | 以 `AGENT_KANBAN_FILE_PICKER_FIXTURE` 注入 `picker-exit`/异常 JSON；页面显示真实错误且不伪报成功，草稿不变 | 自动化通过，界面未测 | 服务/API 故障路径已验证；真实界面错误分区待联调 |
| 长开对话框保活 | auto 模式打开选择器后隐藏页面并停止其他活动，超过 180 秒仅用 health 检查，服务仍存活；关闭对话框后重新计时，无其他活动时按既有清理周期退出 | 通过（真实保活；重计时自动化） | 2026-11-25 对话框打开 190 秒后 health 200、PID 5448、auto；取消返回空列表。释放后重新计时及空闲退出边界由可控时钟测试覆盖 |

任务 2 自动化执行结果：2026-11-25，上述 16 项测试通过。真实 Windows 对话框的初始目录、前台、多选与混合越界已于同日验收；取消及长开保活见对应行记录。


### 文件引用浏览器联调记录（任务 4）

2026-11-25 使用隔离端口与临时项目完成真实内置浏览器联调。系统选择器结果由 shim 提供，因此「选择到保存」验证的是页面、选择 API 与既有字段保存链路，不等同真实 WinForms 验收。

| 场景 | 结果 | 证据 |
| --- | --- | --- |
| 表格到详情、选择到保存 | 通过（选择 shim） | 表格进入详情后编辑 file 字段，选择返回 `docs/新增 文件.md`；页面出现新路径，卷宗实际追加该路径且既有顺序不变 |
| Markdown 安全预览 | 通过 | 点击 `docs/a.md` 后显示标题与加粗正文；Markdown 图片和原始 HTML 图片仅显示替代文本，元素树无图片角色，脚本/onerror/危险链接无对话框 |
| 纯文本与缺失文件预览 | 通过 | `note.txt` 的 HTML 仅按原文显示；`missing.md` 显示「预览失败：文件不存在」与重试，字段路径和移除控件仍可用 |
| 预览打开与关闭、按需读取 | 通过 | 未点击路径时只显示列表；点击才出现对应预览，关闭后可打开另一文件；服务端测试另证列表/详情不读取超限正文 |
| 选择后的 409 冲突 | 通过 | 同源验收页在真实应用点击选择后立即外部写入；页面显示「文件已被修改」，保留 `docs/conflict6.md` 草稿，磁盘仅有外部版本而无该冲突选择 |
| 逐项移除 | 通过 | 2026-11-25 真实页面点击 `docs/选择一.md` 的移除按钮；卷宗仅删除该项，其他四条引用保持原顺序 |
| 弹窗总高度约束 | 未测 | 打开内容超长的文件预览弹窗（及其他弹窗）：弹窗整体不超过视口高度（max-height 90vh），超出内容在弹窗内部滚动而非撑出页面；该约束适用于所有 `.modal`，静态结构由 `file-ui.test.mjs` 核对 |

## Windows 独立启动与 T3 Code Settle（对应 isolate-windows-service-launch）

自动化覆盖见 `viewer/test/windows-launch.test.mjs`（编码配置、环境白名单、中文与空格路径、WMI 非零返回、PowerShell 错误与超时、失败不回退直接 `spawn`）、`viewer/test/windows-job.test.mjs`（真实 `KILL_ON_JOB_CLOSE` Job 终止后服务存活）与 `viewer/test/release.test.mjs`（三宿主包包含 `server/windows-launch.mjs`）。下表记录真实 T3 Code 会话 Settle 验收；全程使用隔离端口与临时 `AGENT_KANBAN_HOME`，不触碰 4731 及真实注册表。

准备与步骤：

1. 选取空闲隔离端口 `<port>`（避开 4731）与临时目录 `<sandbox>`，在项目 A（含中文或空格路径、含 `kanban/` 目录）所在工作区通过 T3 Code `t3_thread_launch` 新建真实会话。
2. 在会话 A 的终端执行（PowerShell）：
   ```powershell
   $env:AGENT_KANBAN_PORT='<port>'
   $env:AGENT_KANBAN_HOME='<sandbox>\data'
   node "<仓库根>\viewer\server\control.mjs" start --persistent --root "<项目A绝对路径>"
   ```
3. 请求 `GET http://127.0.0.1:<port>/api/health`，记录启动前 `pid`（`PID_before`）、`mode`、`version`、`cwd`，确认 `cwd` 为系统临时目录且不在插件托管目录内；检查 `<sandbox>\data\service-start.log` 无异常。
4. 待会话 A 回合结束后，调用 `t3_thread_organize`（`action: "settle"`）将会话 A 标记为已完成。
5. 在父会话或外部终端再次请求 `GET /api/health`，核对返回 200 且 `pid == PID_before`。
6. 保持相同 `AGENT_KANBAN_PORT` 与 `AGENT_KANBAN_HOME`，执行 `node "<仓库根>\viewer\server\open.mjs" "<项目B绝对路径>"`（可设 `AGENT_KANBAN_OPEN_DRY_RUN=1`），确认项目 B 已注册且 `GET /api/health` 的 `pid` 仍为 `PID_before`。
7. 验收结束后执行 `node "<仓库根>\viewer\server\control.mjs" stop` 释放隔离端口，并清理 `<sandbox>`。

注意：Kimi Code 的 Bash 工具底层是 Git Bash，直接执行 `powershell.exe -Command "$env:..."` 会被 bash 吞掉 `$env:`；可改用 `-EncodedCommand` 或带 BOM 的 `.ps1` 执行上述 PowerShell 步骤，中文路径注册也可在父会话用 `curl.exe -X POST -H "content-type: application/json" -d '{"root":"<项目A绝对路径>"}' http://127.0.0.1:<port>/api/register` 复核。

| 场景 | 结果 | 日期/证据/备注 |
| --- | --- | --- |
| 真实 T3 Code 会话内以隔离端口与自定义数据目录启动（persistent） | 通过 | 2026-12-16；Kimi Code 会话 `mcp:7aa63bf4-bde2-495d-947d-2f0cb44f7025`，端口 `65287`，独立 `AGENT_KANBAN_HOME`；`PID_before=29900`，health 返回 `version 0.3.11`、`protocolVersion 1`、`mode "persistent"`、`cwd C:\Users\ADMINI~1\AppData\Local\Temp`（插件目录外）；`service-start.log` 为 0 字节 |
| Settle 会话后健康检查仍可达且 PID 不变 | 通过 | 2026-12-16；`t3_thread_organize(action:"settle")` 后 `settled=true`（`2026-12-16T10:12:30.006Z`）；同会话用 `Start-Process` 启动的普通哨兵进程 `19360` 已被终止（`ESRCH`），而看板服务 `29900` 存活，`GET /api/health` 返回 200 且 `pid=29900`、`mode "persistent"` |
| Settle 后另一项目复用同一服务 | 通过 | 2026-12-16；Settle 后以相同端口与数据目录执行 `open.mjs`（dry-run）登记 `project-b`，`GET /api/projects` 同时包含 `项目 a` 与 `project-b`（`registered`），`GET /api/health` 仍为 `pid=29900` |
| 显式停止释放隔离端口 | 通过 | 2026-12-16；`control.mjs stop` 返回 `{"running":false}`，随后请求 65287 连接拒绝，端口已释放；临时沙箱与验收脚本已清理，验收会话已结算归档 |
