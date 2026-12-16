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
  assert.match(prompt, /deps NNNN\.\.\./);
  assert.match(prompt, /`id`、`title`、`goal`（去除说明注释的完整 Markdown）、`chain`/);
  assert.match(prompt, /MUST NOT 逐层调用 `meta` 或 `goal` 组装依赖闭包/);
  assert.doesNotMatch(prompt, /L0 清单|按相关性渐进展开|不得为减少调用次数而读取整棵依赖闭包/);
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

test('reader creates and normalizes fixed H1 and goal section when schema omits goal or uses legacy goal label', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-thread-fixed-goal-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const { id } = await threads.create(root, 'Fixed Goal', 'fixed-goal');
  const file = path.join(root, 'kanban', 'threads', id, 'thread.md');
  await writeFile(path.join(root, 'kanban', 'current'), id);
  const plugin = path.join(root, '插件 空间');
  await cp(new URL('../scripts', import.meta.url), path.join(plugin, 'scripts'), { recursive: true });
  await cp(new URL('../server', import.meta.url), path.join(plugin, 'server'), { recursive: true });
  const script = path.join(plugin, 'scripts', 'read-context.mjs');
  const run = (mode, ...args) => spawnSync(process.execPath, [script, mode, ...args], { cwd: root, encoding: 'utf8' });

  const active = run('active');
  assert.equal(active.status, 0, active.stderr);
  assert.match(active.stdout, /# Fixed Goal/);
  assert.match(active.stdout, /## 目标\n\n<!-- kanban:field=goal -->/);

  const config = JSON.parse(await readFile(path.join(root, 'kanban', 'thread.schema.json'), 'utf8'));
  config.fields.splice(1, 0, { key: 'goal', label: '旧目标', type: 'markdown', description: '旧说明。', default: '旧默认' });
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), JSON.stringify(config));
  await writeFile(file, '\uFEFF# Fixed Goal\r\n\r\nstatus: 实现\r\n\r\n## 旧目标\r\n\r\n旧目标正文\r\n\r\n## 未映射\r\n\r\n原文保留\r\n');
  const migrated = run('active');
  assert.equal(migrated.status, 0, migrated.stderr);
  assert.match(migrated.stdout, /## 目标\r?\n\r?\n<!-- kanban:field=goal -->\r?\n<!-- 创建时填写：这条线程要达成的笼统目标/);
  assert.match(migrated.stdout, /## 未映射\r?\n\r?\n原文保留/);
  assert.doesNotMatch(migrated.stdout, /旧说明|旧默认/);
  const migratedRaw = await readFile(file, 'utf8');
  assert.ok(migratedRaw.startsWith('\uFEFF# Fixed Goal\r\n'));
  assert.match(migratedRaw, /## 目标\r\n/);

  const goal = run('goal', '0001');
  assert.equal(goal.status, 0, goal.stderr);
  assert.match(goal.stdout, /旧目标正文/);
  assert.doesNotMatch(goal.stdout, /原文保留/);
});

async function readerProject(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-reader-deps-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await threads.ensureLayout(root);
  const plugin = path.join(root, '插件 空间');
  await cp(new URL('../scripts', import.meta.url), path.join(plugin, 'scripts'), { recursive: true });
  await cp(new URL('../server', import.meta.url), path.join(plugin, 'server'), { recursive: true });
  const script = path.join(plugin, 'scripts', 'read-context.mjs');
  const run = (mode, ...args) => spawnSync(process.execPath, [script, mode, ...args], { cwd: root, encoding: 'utf8' });
  const addThread = async (title, slug, goal, deps = [], status = '立项') => {
    const { id } = await threads.create(root, title, slug, goal);
    const detail = await threads.getThread(root, id);
    if (deps.length) await threads.updateField(root, id, 'dependencies', deps, detail.fingerprint);
    if (status !== '立项') await threads.setStatus(root, id, status);
    return id;
  };
  return { root, run, addThread };
}

function dependencySections(stdout) {
  const sections = new Map();
  for (const match of stdout.matchAll(/===== dependencies (\d{4}) =====\n([\s\S]*?)(?=\n===== |$)/g)) {
    const body = match[2].trim();
    const blocks = body === '（无依赖）' ? [] : body.split(/\n(?=id: \d{4}\n|cycle: )/);
    sections.set(match[1], blocks.map((raw) => {
      const block = raw.trim();
      return {
        block,
        id: block.match(/^id: (\d{4})$/m)?.[1],
        title: block.match(/^title: (.*)$/m)?.[1] ?? '',
        goal: block.match(/^goal: ([\s\S]*?)\nchain: /m)?.[1] ?? '',
        chain: block.match(/^chain: (.+)$/m)?.[1] ?? '',
        error: block.match(/^error: (.+)$/m)?.[1],
      };
    }));
  }
  return sections;
}

test('reader flattens multi-layer and diamond dependencies in DFS order with full Markdown goal and no status', async (t) => {
  const { root, run, addThread } = await readerProject(t);
  const markdownGoal = 'B 目标\n\n<!-- 注释应剔除 -->\n- 要点一\n- 要点二\n\n```js\nconst x = 1;\n```';
  await addThread('Root', 'root', '根目标', ['0002', '0004']);
  await addThread('Branch B', 'branch-b', markdownGoal, ['0003'], '实现');
  await addThread('Leaf D', 'leaf-d', 'D 完整目标', [], '完成');
  await addThread('Branch C', 'branch-c', 'C 目标', ['0003', '0005'], '规划');
  await addThread('Leaf E', 'leaf-e', 'E 目标');
  await writeFile(path.join(root, 'kanban', 'current'), '0001');

  const active = run('active');
  assert.equal(active.status, 0, active.stderr);
  assert.ok(active.stdout.indexOf('0001-root/thread.md') < active.stdout.indexOf('===== dependencies 0001 ====='));
  const activeEntries = dependencySections(active.stdout).get('0001');
  assert.deepEqual(activeEntries.map((entry) => entry.id), ['0002', '0003', '0004', '0005']);
  assert.deepEqual(activeEntries.map((entry) => entry.chain), ['0001 -> 0002', '0001 -> 0002 -> 0003', '0001 -> 0004', '0001 -> 0004 -> 0005']);
  assert.equal(activeEntries[0].goal, 'B 目标\n\n\n- 要点一\n- 要点二\n\n```js\nconst x = 1;\n```');
  assert.doesNotMatch(activeEntries[0].goal, /注释应剔除/);
  assert.equal(activeEntries[1].goal, 'D 完整目标');
  assert.ok(activeEntries.every((entry) => !/status/i.test(entry.block)));

  const deps = run('deps', '0001-root', '0004');
  assert.equal(deps.status, 0, deps.stderr);
  const sections = dependencySections(deps.stdout);
  assert.deepEqual([...sections.keys()], ['0001', '0004']);
  assert.deepEqual(sections.get('0001').map((entry) => entry.id), ['0002', '0003', '0004', '0005']);
  assert.deepEqual(sections.get('0004').map((entry) => entry.id), ['0003', '0005']);
  assert.deepEqual(sections.get('0004').map((entry) => entry.chain), ['0004 -> 0003', '0004 -> 0005']);
});

test('reader reports cycles and dangling dependencies with exit 0 and continues other branches', async (t) => {
  const { root, run, addThread } = await readerProject(t);
  await addThread('Root', 'root', '根目标', ['0002', '9999', '0006']);
  await addThread('Self Loop', 'self-loop', 'B 目标', ['0002', '0003']);
  await addThread('Mid', 'mid', 'C 目标', ['0004', '0002']);
  await addThread('Back Root', 'back-root', 'D 目标', ['0001', '0005']);
  await addThread('After Cycle', 'after-cycle', '环后目标');
  await addThread('Tail', 'tail', '尾部分支');
  await writeFile(path.join(root, 'kanban', 'current'), '0001');

  const active = run('active');
  assert.equal(active.status, 0, active.stderr);
  const entries = dependencySections(active.stdout).get('0001');
  assert.deepEqual(entries.filter((entry) => entry.id).map((entry) => entry.id), ['0002', '0003', '0004', '0005', '9999', '0006']);
  const cycles = entries.filter((entry) => entry.block.startsWith('cycle: ')).map((entry) => entry.block);
  assert.deepEqual(cycles, [
    'cycle: 0001 -> 0002 -> 0002（依赖成环，已停止沿该分支重复展开）',
    'cycle: 0001 -> 0002 -> 0003 -> 0004 -> 0001（依赖成环，已停止沿该分支重复展开）',
    'cycle: 0001 -> 0002 -> 0003 -> 0002（依赖成环，已停止沿该分支重复展开）',
  ]);
  const dangling = entries.find((entry) => entry.id === '9999');
  assert.equal(dangling.title, '');
  assert.equal(dangling.goal, '');
  assert.equal(dangling.chain, '0001 -> 9999');
  assert.match(dangling.error, /^悬空依赖：线程 9999 不存在/);
  assert.equal(entries.find((entry) => entry.id === '0005').chain, '0001 -> 0002 -> 0003 -> 0004 -> 0005');
  assert.equal(entries.find((entry) => entry.id === '0006').goal, '尾部分支');
});

test('reader handles empty dependencies, legacy goal schema columns and non-zero exits for invalid roots', async (t) => {
  const { root, run, addThread } = await readerProject(t);
  await addThread('Solo', 'solo', '独立目标');
  await addThread('Custom Goal', 'custom-goal', '自定义目标', ['0001']);
  await writeFile(path.join(root, 'kanban', 'current'), '0001');
  await mkdir(path.join(root, 'kanban', 'threads', '0002-duplicate'));

  const solo = run('deps', '0001');
  assert.equal(solo.status, 0, solo.stderr);
  assert.match(solo.stdout, /===== dependencies 0001 =====\n（无依赖）/);

  const config = JSON.parse(await readFile(path.join(root, 'kanban', 'thread.schema.json'), 'utf8'));
  config.fields.find((field) => field.key === 'goal') ?? config.fields.splice(1, 0, { key: 'goal', label: '旧目标', type: 'markdown', description: '旧说明。' });
  await writeFile(path.join(root, 'kanban', 'thread.schema.json'), JSON.stringify(config));
  const legacy = run('deps', '0002-custom-goal');
  assert.equal(legacy.status, 0, legacy.stderr);
  const legacyEntries = dependencySections(legacy.stdout).get('0002');
  assert.deepEqual(legacyEntries.map((entry) => entry.id), ['0001']);
  assert.equal(legacyEntries[0].goal, '独立目标');
  assert.ok(!/status/i.test(legacyEntries[0].block));

  const invalid = run('deps', 'bad-id');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /KANBAN_INVALID_THREAD_ID/);
  const conflict = run('deps', '0002');
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /KANBAN_THREAD_ID_CONFLICT/);
  const missing = run('deps', '9999');
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /KANBAN_THREAD_NOT_FOUND/);
  const missingArg = run('unknown-mode');
  assert.equal(missingArg.status, 1);
  assert.match(missingArg.stderr, /支持 active、deps、meta、goal、thread、file/);
});
