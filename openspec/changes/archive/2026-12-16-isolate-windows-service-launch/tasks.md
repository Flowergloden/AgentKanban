# Tasks

## 1. Windows 独立启动实现

- [x] 1.1 新增 `viewer/server/windows-launch.mjs`，实现编码启动配置、WMI `Win32_Process.Create`、隐藏窗口、必要环境传递及结构化错误；新增单元测试覆盖中文和空格路径、环境名单、WMI 非零返回、PowerShell 错误与超时，运行对应测试通过。
- [x] 1.2 在 `viewer/server/manager.mjs` 接入 Windows 分支，保留启动日志、健康检查、启动锁和版本协调，独立启动失败时不回退到直接 `spawn`；运行 `node --test viewer/test/hooks.test.mjs viewer/test/activity.test.mjs viewer/test/open.test.mjs viewer/test/upgrade.test.mjs`，验证冷启动、活动恢复、自定义配置及 persistent 升级通过。

## 2. Job 回归与发布配套

- [x] 2.1 新增 Windows Job Object 回归测试，在受管子进程分配进 Job 后启动服务，终止 Job 并断言健康检查仍可达且 PID 不变；在原生 Job 能力可用时测试通过，不可用时仅对能力缺失明确跳过。
- [x] 2.2 将 `server/windows-launch.mjs` 加入 `scripts/release.mjs` 共享白名单，运行 `node --test viewer/test/release.test.mjs` 及三宿主 stage/verify，确认文件清单和运行时 import 完整。
- [x] 2.3 在 `docs/manual-acceptance.md` 增加真实 T3 Code Settle 验收项，明确隔离端口、启动前 PID、Settle 后健康检查及跨项目复用证据，核对文档步骤可执行。

## 3. 集成验证

- [x] 3.1 运行 `npm test --prefix viewer` 与 `openspec validate isolate-windows-service-launch --strict`，确认全部通过、`protocolVersion` 保持 1，并检查测试产生文件，清理非交付物。
- [x] 3.2 使用隔离端口在真实 T3 Code 会话启动看板，将会话标记为已完成后验证健康检查可达、PID 不变且另一项目仍可复用，将实际结果与证据记录到 `docs/manual-acceptance.md`。
