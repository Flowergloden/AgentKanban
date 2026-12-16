# Design

## Context

`viewer/server/manager.mjs` 当前直接以 `detached: true` 启动 `server.mjs`，随后通过健康检查确认就绪。Windows 的 `detached` 只建立新的进程组，进程仍继承宿主的 Job Object。T3 Code Settle 时终止该 Job，因此看板服务被一并结束。

启动逻辑由 Kimi、Codex、Claude 三宿主共享，现有测试已覆盖中文和空格插件路径、自定义端口与数据目录、活动恢复、常驻启动和协调升级。本机具备 Windows PowerShell 5.1 与 WMI `Win32_Process.Create`，项目也已使用 PowerShell 完成浏览器打开和系统文件选择。

## Goals / Non-Goals

**Goals:**

- Windows 服务进程不属于启动它的宿主会话 Job。
- 保持启动锁、健康检查、版本换代、模式继承、日志和工作目录语义。
- 启动过程有界、无终端窗口，失败诊断可定位到宿主启动器或 WMI。
- 用自动化测试证明终止原宿主 Job 后服务仍存活。

**Non-Goals:**

- 不修改 T3 Code 的会话清理机制。
- 不改变 auto 空闲退出、persistent、显式停止或服务 API。
- 不引入原生 Node 扩展、第三方包、系统服务或计划任务。
- 不改变非 Windows 平台的启动路径。

## Decisions

### 1. 通过 WMI 建立独立进程树

新增 `viewer/server/windows-launch.mjs`，由 `manager.mjs` 在 `win32` 分支调用：

```text
宿主进程
  -> 本地 PowerShell（仍属宿主 Job）
       -> Invoke-CimMethod Win32_Process.Create
            -> 独立 PowerShell 启动器（由 WMI 创建）
                 -> node server.mjs
```

本地 PowerShell 只负责调用 WMI 并返回结构化结果。Windows PowerShell 5.1 的 `Invoke-CimMethod` 无法封送 `-ClientOnly` 的 `Win32_ProcessStartup` 嵌入实例，因此通过 `[wmiclass]'Win32_Process'` 调用同一 `Win32_Process.Create`，并以 `Win32_ProcessStartup.ShowWindow = 0` 隐藏独立启动器窗口；独立启动器再以隐藏窗口方式启动 Node。最终服务由 WMI 进程树创建，宿主 TerminateJobObject 不会触及它。

备选方案中，普通中间进程仍继承原 Job；`CREATE_BREAKAWAY_FROM_JOB` 依赖宿主 Job 显式允许 breakaway，且需要原生进程创建能力；计划任务会引入额外系统状态。因此采用 WMI。

### 2. 使用编码启动配置，显式恢复必要环境

Node 将可执行文件、脚本、工作目录、日志、初始模式和必要环境组成 JSON 配置，再编码进独立 PowerShell 的 `-EncodedCommand`。独立启动器解码后设置环境并启动 Node，避免中文、空格和特殊字符经过多层命令行时发生引号漂移。

WMI 创建进程不会完整继承调用方环境，因此启动配置显式包含：

- 所有 `AGENT_KANBAN_*` 配置与 `KIMI_CODE_HOME`；
- 当前 `PATH` 与 Node 运行所需配置；
- P4 客户端视图和连接所需的环境配置。

环境按明确名单传递，不序列化整个 `process.env`。测试通过自定义端口、隔离数据目录、中文和空格路径及 P4 shim 验证传递结果。

### 3. 保留 manager 的协调与就绪确认

`launch` 仍负责创建数据目录、截断 `service-start.log`、调用启动器和等待健康检查。启动锁、重复复用、版本比较、旧服务协调退出及模式继承均留在现有 `ensure` 流程中。

本地 WMI 调用设置有界超时并检查 `ReturnValue`。独立启动器捕获自身异常并写入启动日志；即使 WMI 已成功创建启动器，最终仍以健康检查确认服务身份与就绪状态。Windows 独立启动失败时直接报错，不回退到继承宿主 Job 的直接 `spawn`。

### 4. 用真实 Job 终止语义做回归测试

新增 Windows 专用测试：创建带 `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` 的 Job，启动一个等待信号的受管子进程，将其分配进 Job 后再允许它执行服务启动。子进程返回后终止 Job，随后断言健康检查仍成功且 PID 与启动前一致。

测试在 Windows 原生 Job 能力不可用时明确跳过；其他失败保持失败。现有 hooks、activity、open 和 upgrade 集成测试继续覆盖真实 WMI 冷启动及配置继承，发布后另以真实 T3 Code Settle 做人工验收。

### 5. 新模块纳入三宿主发布白名单

`manager.mjs` 静态导入 `windows-launch.mjs`，并将其加入 `scripts/release.mjs` 的共享 server 文件列表。既有 release 测试会验证三宿主包的文件清单与运行时 import 完整性。

## Risks / Trade-offs

- [目标机器禁用 WMI 或 PowerShell] → 启动入口返回明确错误；既有 hook 仍按规格注入约定，不伪报服务可用。
- [WMI 环境与原会话环境不同] → 使用显式环境名单，并以端口、数据目录、路径和 P4 集成测试覆盖。
- [双层 PowerShell 增加冷启动耗时] → 仅在冷启动和协调换代时执行，运行中服务复用路径不变；WMI 调用与健康检查均有超时。
- [独立启动器已创建但 Node 启动失败] → 启动器异常写入现有日志，manager 将日志摘要纳入就绪超时诊断。
- [测试宿主本身已处于其他 Job] → 测试使用独立子 Job 和受控子进程；系统不允许嵌套分配时按原生能力缺失跳过，不终止当前 Agent 的 Job。

## Migration Plan

1. 按正常三宿主插件发布流程分发新启动模块，无需迁移注册表或项目文件。
2. 已运行服务在协调升级时先正常退出，再由 WMI 路径启动新版并继承模式与注册表。
3. 已被 Settle 终止的旧服务在下一次有效活动或显式打开时通过新路径恢复。
4. 回滚仅恢复旧插件文件；服务 API、数据格式和 `protocolVersion` 均无变化。
