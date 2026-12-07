import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import * as threads from '../server/threads.mjs';
import { defaultSchema } from '../server/schema.mjs';

test('new thread document keeps schema shape and never injects the human note', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-threads-regression-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const layout = await threads.ensureLayout(root);
  assert.ok(layout.created.includes('kanban/current'));
  const note = path.join(root, 'kanban', 'note.md');
  await writeFile(note, '人类私有内容：不可注入');
  const created = await threads.create(root, '测试线程', undefined, '检查格式');
  assert.match(created.id, /^0001-unnamed-pending$/);
  const file = path.join(root, 'kanban', 'threads', created.id, 'thread.md');
  const before = await readFile(file, 'utf8');
  for (const heading of ['# 测试线程', 'status: 立项', '## 目标', '## 已完成的工作', '## 决策', '## Changes'])
    assert.ok(before.includes(heading), `missing ${heading}`);
  assert.ok(!before.includes('人类私有内容'));
  assert.equal(await readFile(note, 'utf8'), '人类私有内容：不可注入');
  assert.deepEqual((await threads.parseList(root)).threads.map((entry) => entry.id), [created.id]);
});

test('unnamed-pending rename syncs active pointer and keeps document parseable', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-threads-rename-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const created = await threads.create(root, '测试线程', undefined, '检查格式');
  await threads.setActive(root, created.id);
  const renamed = await threads.rename(root, created.id, 'test-thread');
  const id = typeof renamed === 'string' ? renamed : renamed.id;
  assert.equal(id, '0001-test-thread');
  assert.equal((await readFile(path.join(root, 'kanban', 'current'), 'utf8')).trim(), id);
  const detail = await threads.getThread(root, id);
  await threads.updateSection(root, id, '已完成的工作', '- 2026-09-28 验证格式', detail.fingerprint);
  const updated = await readFile(path.join(root, 'kanban', 'threads', id, 'thread.md'), 'utf8');
  assert.equal(threads.parseThread(updated).errors.length, 0);
  assert.deepEqual((await threads.parseList(root)).threads.map((entry) => entry.id), [id]);
});

test('rename updates file references to the moved directory in every thread', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-threads-rename-files-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const schema = defaultSchema();
  schema.fields.push({ key: 'artifacts', label: '项目文件', type: 'file', description: '文件。' });
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), JSON.stringify(schema));
  const target = await threads.create(root, '待命名线程', undefined);
  const referencing = await threads.create(root, '引用方', 'referencing');
  const oldPrefix = `kanban/threads/${target.id}/`;
  await writeFile(path.join(root, 'kanban', 'threads', target.id, '附件.txt'), '附件正文');

  const targetDetail = await threads.getThread(root, target.id);
  await threads.updateField(root, target.id, 'artifacts', [oldPrefix + '附件.txt', 'docs/unchanged.txt'], targetDetail.fingerprint);
  const referencingDetail = await threads.getThread(root, referencing.id);
  await threads.updateField(root, referencing.id, 'artifacts', [oldPrefix + '附件.txt', `kanban/threads/${target.id}-archive/附件.txt`], referencingDetail.fingerprint);
  const targetFile = path.join(root, 'kanban', 'threads', target.id, 'thread.md');
  const referencingFile = path.join(root, 'kanban', 'threads', referencing.id, 'thread.md');
  const targetText = await readFile(targetFile, 'utf8');
  await writeFile(targetFile, targetText.replace('<!-- kanban:field=artifacts -->', '<!-- kanban:field=artifacts -->\n<!-- 保留字段说明 -->').replaceAll('\n', '\r\n'));
  const targetBefore = await readFile(targetFile, 'utf8');
  const referencingBefore = await readFile(referencingFile, 'utf8');

  const renamed = await threads.rename(root, target.id, 'named-thread');
  const newPrefix = `kanban/threads/${renamed.id}/`;
  assert.equal(await readFile(path.join(root, 'kanban', 'threads', renamed.id, 'thread.md'), 'utf8'), targetBefore.replaceAll(oldPrefix, newPrefix));
  assert.equal(await readFile(referencingFile, 'utf8'), referencingBefore.replaceAll(oldPrefix, newPrefix));
  assert.equal(await readFile(path.join(root, 'kanban', 'threads', renamed.id, '附件.txt'), 'utf8'), '附件正文');
});

test('blank slug uses agent naming for both English and Chinese titles', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-thread-naming-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const english = await threads.create(root, 'English title', undefined);
  const chinese = await threads.create(root, '中文标题', '   ');
  const explicit = await threads.create(root, 'Explicit slug', 'chosen-slug');

  assert.equal(english.id, '0001-unnamed-pending');
  assert.equal(chinese.id, '0002-unnamed-pending');
  assert.equal(explicit.id, '0003-chosen-slug');
});

test('numeric active pointer resolves uniquely and rejects duplicate directories', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-thread-active-number-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const { id } = await threads.create(root, 'Active', 'active');
  const current = path.join(root, 'kanban', 'current');
  await writeFile(current, '0001');

  assert.equal(await threads.resolveActiveId(root), id);
  assert.equal((await threads.parseList(root)).threads.find((thread) => thread.id === id).active, true);
  const renamed = await threads.rename(root, id, 'renamed');
  assert.equal((await readFile(current, 'utf8')).trim(), renamed.id);

  await writeFile(current, '0001');
  await threads.remove(root, renamed.id);
  assert.equal((await readFile(current, 'utf8')).trim(), '');

  const first = await threads.create(root, 'First', 'first');
  await mkdir(path.join(root, 'kanban', 'threads', '0001-duplicate'));
  await writeFile(current, '0001');
  await assert.rejects(threads.resolveActiveId(root), (err) => err.code === 'conflict' && err.message.includes(first.id));
  await assert.rejects(threads.parseList(root), (err) => err.code === 'conflict');
});

test('standalone mjs reader works from a spaced Unicode plugin path without embedding source in SYSTEM', async (t) => {
  const prompt = await readFile(new URL('../SYSTEM.md', import.meta.url), 'utf8');
  assert.match(prompt, /node "<读取脚本路径>" active/);
  assert.match(prompt, /ZIP 打包安装位于 `<插件根>\/scripts\/read-context\.mjs`/);
  assert.match(prompt, /GitHub 仓库安装位于 `<插件根>\/viewer\/scripts\/read-context\.mjs`/);
  assert.doesNotMatch(prompt, /read-context\.(?:sh|cmd|ps1)|const fs = require|function locate\(/);
  assert.match(prompt, /不得把脚本正文读入上下文/);
  assert.match(prompt, /不得为减少调用次数而读取整棵依赖闭包或全部文件引用/);
  assert.doesNotMatch(prompt, /kanban\/README\.md/);

  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-fixed-reader-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  await threads.create(root, 'Active', 'active', '目标正文');
  await writeFile(path.join(root, 'kanban', 'current'), '0001');
  await mkdir(path.join(root, 'docs'));
  await writeFile(path.join(root, 'docs', 'a 文件.txt'), '文件正文');
  const plugin = path.join(root, '插件 空间');
  await cp(new URL('../scripts', import.meta.url), path.join(plugin, 'scripts'), { recursive: true });
  await cp(new URL('../server', import.meta.url), path.join(plugin, 'server'), { recursive: true });
  const script = path.join(plugin, 'scripts', 'read-context.mjs');
  const run = (mode, ...args) => spawnSync(process.execPath, [script, mode, ...args], { cwd: root, encoding: 'utf8' });

  const active = run('active');
  assert.equal(active.status, 0, active.stderr);
  assert.match(active.stdout, /0001-active\/thread\.md/);
  assert.match(active.stdout, /目标正文/);
  const meta = run('meta', '0001');
  assert.equal(meta.status, 0, meta.stderr);
  assert.match(meta.stdout, /Active\nstatus: 立项/);
  assert.doesNotMatch(meta.stdout, /目标正文/);
  const goal = run('goal', '0001');
  assert.equal(goal.status, 0, goal.stderr);
  assert.match(goal.stdout, /目标正文/);
  assert.doesNotMatch(goal.stdout, /已完成的工作/);
  const file = run('file', 'docs/a 文件.txt');
  assert.equal(file.status, 0, file.stderr);
  assert.match(file.stdout, /文件正文/);
  const outside = run('file', '../outside.txt');
  assert.equal(outside.status, 1);
  assert.match(outside.stderr, /KANBAN_INVALID_FILE_REFERENCE: 非法文件引用/);

  const current = path.join(root, 'kanban', 'current');
  await writeFile(current, '');
  const noActive = run('active');
  assert.equal(noActive.status, 0, noActive.stderr);
  assert.match(noActive.stdout, /KANBAN_NO_ACTIVE_THREAD: 无活跃线程/);
  await rm(current);
  const noPointer = run('active');
  assert.equal(noPointer.status, 0, noPointer.stderr);
  assert.match(noPointer.stdout, /KANBAN_NO_ACTIVE_THREAD: 无活跃线程/);
  await writeFile(current, '0001');

  const missingThread = run('thread', '9999');
  assert.equal(missingThread.status, 1);
  assert.match(missingThread.stderr, /KANBAN_THREAD_NOT_FOUND: 线程 9999 不存在/);
  const invalidThread = run('thread', 'invalid');
  assert.equal(invalidThread.status, 1);
  assert.match(invalidThread.stderr, /KANBAN_INVALID_THREAD_ID: 非法线程标识/);
  const missingFile = run('file', 'docs/missing.txt');
  assert.equal(missingFile.status, 1);
  assert.match(missingFile.stderr, /KANBAN_FILE_NOT_FOUND: 文件不存在：docs\/missing.txt/);
  const directory = run('file', 'docs');
  assert.equal(directory.status, 1);
  assert.match(directory.stderr, /KANBAN_FILE_NOT_REGULAR: 不是普通文件：docs/);

  const threadFile = path.join(root, 'kanban', 'threads', '0001-active', 'thread.md');
  const threadText = await readFile(threadFile, 'utf8');
  await rm(threadFile);
  const missingDocument = run('thread', '0001-active');
  await writeFile(threadFile, threadText);
  assert.equal(missingDocument.status, 1);
  assert.match(missingDocument.stderr, /KANBAN_THREAD_NOT_FOUND: 线程 0001-active 的卷宗不存在/);

  await mkdir(path.join(root, 'kanban', 'threads', '0001-duplicate'));
  const conflict = run('active');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /KANBAN_THREAD_ID_CONFLICT: 线程 ID 0001 不唯一，匹配 2 个目录/);
});

test('reader and manual init refresh legacy thread comments before use', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-thread-init-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const { id } = await threads.create(root, 'Legacy', 'legacy', '旧目标');
  const file = path.join(root, 'kanban', 'threads', id, 'thread.md');
  const legacy = '# Legacy\n\nstatus: 规划\n\n## 目标\n\n旧目标\n';
  await writeFile(file, legacy);
  await writeFile(path.join(root, 'kanban', 'current'), id);
  const plugin = path.join(root, '插件 空间');
  await cp(new URL('../scripts', import.meta.url), path.join(plugin, 'scripts'), { recursive: true });
  await cp(new URL('../server', import.meta.url), path.join(plugin, 'server'), { recursive: true });
  const run = (script, ...args) => spawnSync(process.execPath, [path.join(plugin, 'scripts', script), ...args], { cwd: root, encoding: 'utf8' });

  const active = run('read-context.mjs', 'active');
  assert.equal(active.status, 0, active.stderr);
  assert.match(active.stdout, /<!-- kanban:field=goal -->/);
  assert.match(active.stdout, /创建时填写：这条线程要达成的笼统目标/);
  assert.match(active.stdout, /旧目标/);
  const initialized = await readFile(file, 'utf8');
  assert.match(initialized, /<!-- 线程生命周期。 可选值：立项、规划、实现、完成。 -->/);
  assert.match(initialized, /## 已完成的工作/);

  await writeFile(file, legacy);
  const manual = run('init-thread.mjs');
  assert.equal(manual.status, 0, manual.stderr);
  assert.match(manual.stdout, /INITIALIZED .*0001-legacy\/thread\.md/);
  const unchanged = run('init-thread.mjs', '0001');
  assert.equal(unchanged.status, 0, unchanged.stderr);
  assert.match(unchanged.stdout, /UNCHANGED .*0001-legacy\/thread\.md/);
});
