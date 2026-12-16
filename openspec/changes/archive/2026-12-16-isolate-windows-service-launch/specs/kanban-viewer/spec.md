# Spec Delta

## ADDED Requirements

### Requirement: Windows 宿主会话清理时共享服务存活

在 Windows 上，由宿主会话启动的共享看板服务 MUST 脱离宿主会话的进程 Job，宿主清理该 Job 时不得终止服务。独立启动 SHALL 保留指定运行配置；能力不可用时 SHALL 报告明确诊断，不得退化为仍受宿主 Job 管理的启动方式。

#### Scenario: Windows 宿主清理会话 Job 后服务存活
- **WHEN** 看板服务由属于 Windows Job Object 的宿主会话启动，随后宿主终止该 Job
- **THEN** 看板健康检查仍可达且服务 PID 不变，其他项目继续复用同一服务

#### Scenario: Windows 独立启动保留运行配置
- **WHEN** 在 Windows 上使用自定义端口、数据目录及 auto 或 persistent 初始模式启动服务
- **THEN** 服务在指定端口报告指定模式，并使用指定数据目录，工作目录位于插件托管目录之外且无终端窗口

#### Scenario: Windows 独立启动失败诊断
- **WHEN** Windows 无法创建独立于宿主 Job 的服务进程
- **THEN** 启动入口报告具体失败原因，不声称服务已就绪，也不改用仍受宿主 Job 管理的启动方式
