---
name: kanban-init
description: 手动初始化或修复线程看板卷宗 thread.md，把当前 schema 的字段说明与 select 选项写为文档注释，并补建缺失字段段落。用户明确要求“初始化线程”“修复卷宗注释”“刷新字段说明”或调用本 skill 时使用；例行读取已由 read-context.mjs 自动完成，无需重复调用。
---

# 初始化线程卷宗

按当前 `kanban/thread.schema.json` 刷新卷宗注释：保留标题、status、正文、字段顺序与未映射小节，更新字段 key 标记、说明注释和 select 选项注释，并在末尾补建缺失字段。存在缺标题/status、status 非法或字段映射重复、歧义、未知标记时不猜测修复，原样保留。

## 定位并执行

1. 以当前会话工作目录为项目根。项目没有 `kanban/` 时说明情况并停止，不要为了初始化创建目录、schema 或卷宗。
2. 用户明确指定线程序号或目录名时，把它们作为参数；否则脚本处理 `kanban/current` 指向的活跃线程，无活跃线程时会报告并退出。
3. 从本 `SKILL.md` 所在目录定位 `../../scripts/init-thread.mjs`，用 Node.js 运行。例如 PowerShell 中：

```powershell
node "<本技能目录>/../../scripts/init-thread.mjs" [NNNN 或目录名 ...]
```

4. 脚本对每个目标输出 `INITIALIZED`（已写回）、`UNCHANGED`（无需修改）或 `NO_ACTIVE_THREAD`；写盘失败、线程缺失、schema 非法等错误会输出到 stderr 并以非零退出。向用户报告每个卷宗路径与结果，不要声称失败目标已修复。

不要读取或修改 `kanban/note.md`，不要展开引用线程或关联 change 的内容，也不要在初始化之外改写卷宗正文。
