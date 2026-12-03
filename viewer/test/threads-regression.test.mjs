import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import * as threads from '../server/threads.mjs';

test('thread document shape, unnamed-pending rename, active pointer and human note do not regress', async (t) => {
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
  await threads.setActive(root, created.id);
  const renamed = await threads.rename(root, created.id, 'test-thread');
  const id = typeof renamed === 'string' ? renamed : renamed.id;
  assert.equal(id, '0001-test-thread');
  assert.equal((await readFile(path.join(root, 'kanban', 'current'), 'utf8')).trim(), id);
  const detail = await threads.getThread(root, id);
  await threads.updateSection(root, id, '已完成的工作', '- 2026-09-28 验证格式', detail.fingerprint);
  const updated = await readFile(path.join(root, 'kanban', 'threads', id, 'thread.md'), 'utf8');
  assert.equal(threads.parseThread(updated).errors.length, 0);
  assert.equal(await readFile(note, 'utf8'), '人类私有内容：不可注入');
  assert.deepEqual((await threads.parseList(root)).threads.map((entry) => entry.id), [id]);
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
  assert.match(prompt, /node "<插件根>\/scripts\/read-context\.mjs" active/);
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
  const scripts = path.join(root, '插件 空间');
  await cp(new URL('../scripts', import.meta.url), scripts, { recursive: true });
  const script = path.join(scripts, 'read-context.mjs');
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
  assert.equal(run('file', '../outside.txt').status, 1);

  await mkdir(path.join(root, 'kanban', 'threads', '0001-duplicate'));
  const conflict = run('active');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /匹配 2 个目录/);
});
