# Proposal

## Why

在 Windows 上，T3 Code 将会话进程及其子孙进程纳入 Job Object，并在会话标记为已完成时终止整个 Job。看板服务当前虽以 `detached` 启动，仍属于该 Job，导致一个会话结束使多个项目共享的看板服务同时失联。

## What Changes

- 为 Windows 增加基于 WMI `Win32_Process.Create` 的独立服务启动路径，使看板服务脱离宿主会话的进程树与 Job Object。
- 保留现有健康检查、启动锁、版本升级、运行模式、日志、工作目录及项目注册语义，并显式传递必要启动配置与环境。
- 增加 Job Object 终止回归测试，以及中文和空格路径、启动失败、环境传递等覆盖。
- 同步服务自动拉起规格、三宿主发布白名单和真实 T3 Code Settle 验收项。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `kanban-viewer`: Windows 宿主会话完成并清理其进程 Job 时，共享看板服务仍须存活；Windows 独立启动失败时须提供明确诊断。

## Impact

- 代码：`viewer/server/manager.mjs`，新增 `viewer/server/windows-launch.mjs`。
- 测试：新增 Windows 启动回归测试，复用现有 hooks、activity、upgrade、release 测试。
- 规格与文档：`kanban-viewer` 规格、`docs/manual-acceptance.md`。
- 发布：`scripts/release.mjs` 的三宿主运行时文件白名单。
- 外部能力：Windows PowerShell 与 WMI；不新增第三方依赖，不改变服务 API 或 `protocolVersion`。
