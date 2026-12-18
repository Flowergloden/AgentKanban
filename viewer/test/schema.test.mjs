import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultSchema, defaultSchemaConfig, goalLabelAliases, loadSchema, schemaFingerprint, validateSchema } from '../server/schema.mjs';
import { parseDocument } from '../server/thread-document.mjs';

test('缺文件回退到包含内置 goal、五个可配置核心字段与文档字段的有效 schema', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-schema-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const schema = await loadSchema(root);
  assert.deepEqual(schema, defaultSchema());
  assert.deepEqual(schema.fields.map((field) => field.key), ['status', 'goal', 'completed', 'decisions', 'docs', 'changes', 'dependencies']);
  assert.deepEqual(defaultSchemaConfig().fields.map((field) => field.key), ['status', 'completed', 'decisions', 'docs', 'changes', 'dependencies']);
  assert.deepEqual(schema.fields[1], {
    key: 'goal',
    label: '目标',
    type: 'markdown',
    description: '创建时填写：这条线程要达成的笼统目标（如实现某模块、验证某想法）。',
    required: true,
  });
  assert.deepEqual(schema.fields.find((field) => field.key === 'docs'), {
    key: 'docs',
    label: '文档',
    type: 'file',
    description: '（可选）本线程涉及到的文档。一行一条',
    required: false,
    default: [],
  });
  assert.deepEqual(schema.fields[0].options, ['立项', '规划', '实现', '完成']);
  assert.match(schemaFingerprint(schema), /^[a-f0-9]{64}$/);
});

test('省略 goal 的配置补入内置 goal 且不回写，其他字段占用固定目标 label 时报错', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-schema-no-goal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'kanban'));
  const raw = JSON.stringify(defaultSchemaConfig());
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), raw);
  const schema = await loadSchema(root);
  assert.deepEqual(schema, defaultSchema());
  assert.equal(schema.fields[1].key, 'goal');
  assert.equal(await readFile(path.join(root, 'kanban', 'thread.schema.json'), 'utf8'), raw);

  const custom = defaultSchemaConfig();
  custom.fields.push({ key: 'notes', label: '备注', type: 'markdown', description: '备注。' });
  const reordered = validateSchema(custom);
  assert.deepEqual(reordered.fields.map((field) => field.key), ['status', 'goal', 'completed', 'decisions', 'docs', 'changes', 'dependencies', 'notes']);

  const occupied = defaultSchemaConfig();
  occupied.fields.push({ key: 'notes', label: '目标', type: 'markdown', description: '备注。' });
  assert.throws(() => validateSchema(occupied), /\$\.fields\[6\]\.label 重复：目标/);
});

test('存量 goal 自定义属性归一化为内置定义，旧 label 仅作读取别名且不改写配置', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-schema-legacy-goal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'kanban'));
  const legacy = defaultSchemaConfig();
  legacy.fields.splice(1, 0, {
    key: 'goal',
    label: '旧目标',
    type: 'markdown',
    description: '旧版自定义说明。',
    default: '不应生效的默认值',
    required: false,
  });
  const raw = JSON.stringify(legacy);
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), raw);
  const schema = await loadSchema(root);
  assert.deepEqual(schema, defaultSchema());
  assert.equal(schemaFingerprint(schema), schemaFingerprint(defaultSchema()));
  assert.deepEqual(goalLabelAliases(schema), ['旧目标']);
  assert.deepEqual(goalLabelAliases(defaultSchema()), []);
  assert.equal(JSON.stringify(schema).includes('旧目标'), false);
  assert.equal(await readFile(path.join(root, 'kanban', 'thread.schema.json'), 'utf8'), raw);

  const parsed = parseDocument('# 旧线程\n\nstatus: 规划\n\n## 旧目标\n\n保留旧目标\n', schema);
  assert.equal(parsed.fields.goal.value, '保留旧目标');
  assert.deepEqual(parsed.errors, []);
});

test('存量 goal 的自定义 type 仍拒绝，旧 label 别名与其他字段映射冲突时按歧义处理', () => {
  const badType = defaultSchemaConfig();
  badType.fields.splice(1, 0, { key: 'goal', label: '目标', type: 'select', description: '目标。', options: ['A'] });
  assert.throws(() => validateSchema(badType), /\$\.fields\[1\]\.type 核心字段 goal 必须为 markdown/);

  const legacy = defaultSchemaConfig();
  legacy.fields.splice(1, 0, { key: 'goal', label: '已完成的工作', type: 'markdown', description: '旧目标。' });
  const schema = validateSchema(legacy);
  const parsed = parseDocument('# 冲突\n\nstatus: 规划\n\n## 已完成的工作\n\n内容\n', schema);
  assert.ok(parsed.errors.some((error) => /歧义/.test(error) && error.includes('goal') && error.includes('completed')));
  assert.equal(parsed.fields.goal.missing, true);
  assert.equal(parsed.fields.completed.missing, true);
  assert.equal(parsed.unmappedSections[0].name, '已完成的工作');

  const aliasClash = defaultSchemaConfig();
  aliasClash.fields.splice(1, 0, { key: 'goal', label: '旧目标', type: 'markdown', description: '旧目标。' });
  aliasClash.fields.push({ key: 'notes', label: '旧目标', type: 'markdown', description: '备注。' });
  const clashSchema = validateSchema(aliasClash);
  const clash = parseDocument('# 冲突\n\nstatus: 规划\n\n## 旧目标\n\n内容\n', clashSchema);
  assert.ok(clash.errors.some((error) => /歧义/.test(error) && error.includes('goal') && error.includes('notes')));
});

test('合法自定义字段按顺序保留并规范化引用默认值', async () => {
  const input = defaultSchema();
  input.fields.push(
    { key: 'priority', label: '优先级', type: 'select', description: '优先级。', options: ['高', '低'], default: '低' },
    { key: 'related', label: '相关线程', type: 'reference', description: '相关线程。', default: ['0002', '0002'] },
  );
  const schema = validateSchema(input);
  assert.equal(schema.fields.at(-2).default, '低');
  assert.deepEqual(schema.fields.at(-1).default, ['0002']);
});

test('file 字段规范化默认路径并支持 required，默认 schema 仅包含非核心文档字段', () => {
  const input = defaultSchema();
  input.fields.push(
    { key: 'artifacts', label: '项目文件', type: 'file', description: '交付文件。', default: ['docs\\指南//a.md', 'docs/指南/a.md', '缺失也可.txt'] },
    { key: 'optional-files', label: '可选文件', type: 'file', description: '可选文件。' },
  );
  const schema = validateSchema(input);
  assert.deepEqual(schema.fields.at(-2).default, ['docs/指南/a.md', '缺失也可.txt']);
  assert.deepEqual(schema.fields.at(-1).default, []);
  assert.deepEqual(defaultSchema().fields.filter((field) => field.type === 'file').map((field) => field.key), ['docs']);

  const required = defaultSchema();
  required.fields.push({ key: 'required-files', label: '必填文件', type: 'file', description: '必填。', required: true, default: ['docs/a.md'] });
  assert.deepEqual(validateSchema(required).fields.at(-1).default, ['docs/a.md']);
});

test('file 默认值非法或必填空默认时拒绝 schema，且不能绑定非表格视图', () => {
  for (const field of [
    { key: 'artifacts', label: '项目文件', type: 'file', description: '文件。', default: '../outside.txt' },
    { key: 'artifacts', label: '项目文件', type: 'file', description: '文件。', default: ['../outside.txt'] },
    { key: 'artifacts', label: '项目文件', type: 'file', description: '文件。', required: true },
  ]) {
    const schema = defaultSchema();
    schema.fields.push(field);
    assert.throws(() => validateSchema(schema), /\$\.fields\[\d+\]\.default/);
  }

  const schema = defaultSchema();
  schema.fields.push({ key: 'artifacts', label: '项目文件', type: 'file', description: '文件。' });
  schema.views[1].fieldKey = 'artifacts';
  assert.throws(() => validateSchema(schema), /必须绑定 select 或 reference 字段：artifacts（当前 file）/);
});

test('默认 schema 显式包含默认三视图，kind 不进入配置', () => {
  const schema = defaultSchema();
  assert.deepEqual(schema.views, [
    { key: 'all', label: '全部字段' },
    { key: 'status-board', label: '状态看板', fieldKey: 'status' },
    { key: 'dependency-graph', label: '依赖关系', fieldKey: 'dependencies' },
  ]);
});

test('既有 schema 省略 views 时补默认三视图，有效配置与显式默认一致且指纹覆盖视图', () => {
  const withoutViews = defaultSchema();
  delete withoutViews.views;
  const effective = validateSchema(withoutViews);
  assert.deepEqual(effective, defaultSchema());
  assert.equal(schemaFingerprint(effective), schemaFingerprint(defaultSchema()));

  const renamed = defaultSchema();
  renamed.views[1].label = '生命周期看板';
  assert.notEqual(schemaFingerprint(validateSchema(renamed)), schemaFingerprint(effective));
  const reordered = defaultSchema();
  reordered.views.push(reordered.views.shift());
  assert.notEqual(schemaFingerprint(validateSchema(reordered)), schemaFingerprint(effective));
  const custom = defaultSchema();
  custom.fields.push({ key: 'owner', label: '负责人', type: 'select', description: '负责人。', options: ['甲', '乙'], default: '甲' });
  custom.views.push({ key: 'owner-board', label: '负责看板', fieldKey: 'owner' });
  assert.notEqual(schemaFingerprint(validateSchema(custom)), schemaFingerprint(effective));
});

test('缺 views 的项目文件读取补默认值且不回写', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-schema-legacy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'kanban'));
  const legacy = defaultSchema();
  delete legacy.views;
  const raw = JSON.stringify(legacy);
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), raw);
  const schema = await loadSchema(root);
  assert.deepEqual(schema.views, defaultSchema().views);
  assert.equal(await readFile(path.join(root, 'kanban', 'thread.schema.json'), 'utf8'), raw);
});

test('合法自定义视图按配置保留 label、顺序与字段绑定', () => {
  const schema = defaultSchema();
  schema.fields.push(
    { key: 'priority', label: '优先级', type: 'select', description: '优先级。', options: ['高', '低'], default: '低' },
    { key: 'related', label: '相关线程', type: 'reference', description: '相关线程。' },
  );
  schema.views = [
    { key: 'main', label: '总览' },
    { key: 'priority-board', label: '优先级看板', fieldKey: 'priority' },
    { key: 'status-board', label: '状态看板', fieldKey: 'status' },
    { key: 'related-graph', label: '相关关系', fieldKey: 'related' },
    { key: 'dependency-graph', label: '依赖关系', fieldKey: 'dependencies' },
  ];
  const validated = validateSchema(schema);
  assert.deepEqual(validated.views.map((view) => view.key), ['main', 'priority-board', 'status-board', 'related-graph', 'dependency-graph']);
  assert.deepEqual(validated.views[1], { key: 'priority-board', label: '优先级看板', fieldKey: 'priority' });
});

for (const [name, mutate, pattern] of [
  ['views 为空', (schema) => { schema.views = []; }, /\$\.views 必须是非空数组/],
  ['views 非数组', (schema) => { schema.views = {}; }, /\$\.views 必须是非空数组/],
  ['缺少 table', (schema) => { schema.views = schema.views.filter((view) => view.fieldKey !== undefined); }, /恰好包含一个.*table/],
  ['重复 table', (schema) => { schema.views.push({ key: 'extra', label: '额外' }); }, /恰好包含一个.*table/],
  ['视图配置 kind', (schema) => { schema.views[1].kind = 'board'; }, /kind 不可独立配置/],
  ['视图 key 重复', (schema) => { schema.views[2].key = 'all'; }, /重复：all/],
  ['视图 key 非 kebab-case', (schema) => { schema.views[1].key = 'StatusBoard'; }, /kebab-case/],
  ['视图 label 为空', (schema) => { schema.views[1].label = '  '; }, /非空单行字符串/],
  ['视图 label 多行', (schema) => { schema.views[1].label = 'a\nb'; }, /非空单行字符串/],
  ['视图 fieldKey 为空', (schema) => { schema.views[1].fieldKey = ''; }, /必须是非空字符串/],
  ['视图绑定缺失字段', (schema) => { schema.views[1].fieldKey = 'missing'; }, /绑定的字段不存在：missing/],
  ['视图绑定 markdown 字段', (schema) => { schema.views[1].fieldKey = 'goal'; }, /必须绑定 select 或 reference 字段：goal（当前 markdown）/],
  ['非 table fieldKey 重复', (schema) => { schema.views.push({ key: 'again', label: '再看板', fieldKey: 'status' }); }, /fieldKey 重复：status/],
]) {
  test(`非法 schema：${name}`, () => {
    const schema = defaultSchema();
    mutate(schema);
    assert.throws(() => validateSchema(schema), pattern);
  });
}

for (const [name, mutate, pattern] of [
  ['JSON 非法', null, /JSON 解析失败/],
  ['缺核心字段', (schema) => { schema.fields = schema.fields.filter((field) => field.key !== 'completed'); }, /缺少核心字段 completed/],
  ['核心类型非法', (schema) => { schema.fields.find((field) => field.key === 'changes').type = 'reference'; }, /核心字段 changes/],
  ['重复 key', (schema) => { schema.fields[1].key = 'status'; }, /重复：status/],
  ['重复 label', (schema) => { schema.fields[2].label = 'status'; }, /重复：status/],
  ['非法 key', (schema) => { schema.fields[1].key = 'Goal'; }, /kebab-case/],
  ['select 无选项', (schema) => { schema.fields[0].options = []; }, /非空字符串数组/],
  ['select 重复选项', (schema) => { schema.fields[0].options = ['立项', '立项', '规划', '实现', '完成']; }, /选项不得重复|固定为/],
  ['status 四态被修改', (schema) => { schema.fields[0].options = ['立项', '完成']; }, /固定为/],
]) {
  test(`非法 schema：${name}`, async (t) => {
    if (mutate) {
      const schema = defaultSchema();
      mutate(schema);
      assert.throws(() => validateSchema(schema), pattern);
      return;
    }
    const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-schema-invalid-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'kanban'));
    await writeFile(path.join(root, 'kanban', 'thread.schema.json'), '{');
    await assert.rejects(loadSchema(root), pattern);
  });
}
