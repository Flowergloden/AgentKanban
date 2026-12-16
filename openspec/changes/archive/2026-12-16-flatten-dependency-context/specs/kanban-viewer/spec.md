# Spec Delta

## MODIFIED Requirements

### Requirement: 线程列表与详情查询接口

服务 SHALL 独立解析卷宗的固定标题与目标，并按项目当前 schema 解析可配置字段。列表接口 SHALL 返回有效 schema、每条线程的标识、标题、最近更新时间、文件指纹、是否活跃，以及按字段 key 组织的类型化值；有效 schema SHALL 向既有接口与页面提供内置 `goal` 字段，即使项目文件未配置该字段。固定 goal 摘要、status 和 dependencies 投影 SHALL 从对应文档结构派生。详情接口 SHALL 返回固定目标及各配置字段的类型化值与用于编辑的原始净内容，并返回 schema 外小节的未映射标记及原文。旧 `status`、`goalExcerpt`、`deps` 和按 label 组织的 `sections` 响应字段 SHALL 在兼容适配期内继续提供。卷宗或 schema 异常 SHALL 返回明确状态，不影响无关项目。

#### Scenario: 查询线程列表

- **WHEN** 项目存在若干符合当前 schema 的线程卷宗
- **THEN** 接口返回每条线程的系统元数据、固定目标、全部配置字段值和文件指纹，并正确标记活跃线程

#### Scenario: 项目文件省略 goal 配置

- **WHEN** 项目 schema 的 fields 仅配置五个可配置核心字段及自定义字段
- **THEN** 有效 schema 仍包含内置 goal，列表和详情仍返回固定目标值，页面仍可查看与编辑目标

#### Scenario: 存量 goal 配置不改变固定投影

- **WHEN** 存量 schema 包含自定义 label、default、required 或 description 的 goal 条目
- **THEN** 服务按内置固定目标归一化有效字段并投影实际卷宗内容，旧响应字段继续可用

#### Scenario: 列表投影携带依赖

- **WHEN** 线程 A 的核心 dependencies 字段包含 `- 0002` 与 `- 0004`
- **THEN** 列表字段投影中 A 的 dependencies 为 `["0002", "0004"]`，兼容字段 deps 保持相同值

#### Scenario: 无依赖时投影为空列表

- **WHEN** 某线程没有依赖小节，或核心 dependencies 字段内容为空
- **THEN** 该线程的 dependencies 与兼容 deps 投影均为空列表

#### Scenario: 自定义字段进入列表投影

- **WHEN** schema 包含自定义 select 或 reference 字段
- **THEN** 每条线程的字段投影按稳定 key 返回对应标量或线程序号列表，前端无需按显示 label 猜测类型

#### Scenario: 兼容旧列表消费方

- **WHEN** 旧消费方读取默认 schema 项目的列表响应
- **THEN** 仍可读取 status、goalExcerpt 与 deps，其值分别来自核心 status、固定 goal 和 dependencies 字段

#### Scenario: 查询线程详情

- **WHEN** 查询某条存在线程的详情
- **THEN** 接口返回其标题、固定目标与全部配置字段的原始净内容和类型化值、未映射小节和文件指纹

#### Scenario: 小节内容为净内容

- **WHEN** 某线程详情字段内容前后带有排版空行
- **THEN** 接口返回的字段原始内容首尾不含这些结构性空行

#### Scenario: 旧模板注释不作为字段值展示

- **WHEN** 既有卷宗字段仅含旧模板说明注释，或注释与正式内容并存
- **THEN** 类型化投影和表格展示忽略这些说明注释，原始文件不被读取操作修改

#### Scenario: 未映射小节随详情返回

- **WHEN** 某线程包含当前 schema 外的小节
- **THEN** 详情响应携带其原始标题与内容并标记未映射，不把内容并入其他字段

#### Scenario: 线程目录缺少卷宗

- **WHEN** 某线程目录下不存在 `thread.md`
- **THEN** 该线程在列表中以“卷宗缺失”状态呈现，不影响其他线程的返回
