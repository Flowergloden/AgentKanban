import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { buildCompressedDocument, validateCompression } from '../scripts/check-compression.mjs';
import { defaultSchema } from '../server/schema.mjs';

const exec = promisify(execFile);
const checker = fileURLToPath(new URL('../scripts/check-compression.mjs', import.meta.url));
const original = '\uFEFF' + [
  '# 示例', '', 'status: 实现', '', '<!-- 生命周期说明 -->', '',
  '## 目标', '', '<!-- kanban:field=goal -->', '<!-- 目标说明 -->', '', '保持不变', '',
  '## 已完成的工作', '', '<!-- kanban:field=completed -->', '<!-- 进展说明 -->', '',
  '- 第一条', '- 第一条', '- 第二条', '',
  '## 决策', '', '<!-- kanban:field=decisions -->', '', '- 保留决定', '',
  '## Changes', '', '<!-- kanban:field=changes -->', '', '- change-a', '- change-a', '',
  '## 依赖', '', '<!-- kanban:field=dependencies -->', '', '- 0001', '- 0001', '',
  '## 自定义小节', '', '逐字保留', '',
].join('\r\n');
const compressed = original
  .replace('- 第一条\r\n- 第一条', '- 第一条')
  .replace('- change-a\r\n- change-a', '- change-a')
  .replace('- 0001\r\n- 0001', '- 0001');

test('压缩允许合并工作记录与去除完全重复项，同时保留结构', () => {
  assert.deepEqual(validateCompression(original, compressed, defaultSchema()), []);
});

test('结构校验拒绝受保护内容与格式变化', () => {
  const cases = [
    ['标题', compressed.replace('# 示例', '# 新标题'), /标题、status/],
    ['状态', compressed.replace('status: 实现', 'status: 完成'), /标题、status/],
    ['目标', compressed.replace('保持不变', '改写目标'), /受保护内容/],
    ['字段说明', compressed.replace('目标说明', '新说明'), /字段说明/],
    ['未映射小节', compressed.replace('逐字保留', '改写额外内容'), /受保护内容/],
    ['引用', compressed.replace('- 0001\r\n\r\n## 自定义小节', '\r\n## 自定义小节'), /除完全重复行外的内容/],
    ['BOM', compressed.replace(/^\uFEFF/, ''), /BOM/],
    ['换行', compressed.replaceAll('\r\n', '\n'), /换行风格/],
  ];
  for (const [name, changed, expected] of cases) {
    assert.ok(validateCompression(original, changed, defaultSchema()).some((error) => expected.test(error)), name);
  }
});

test('结构校验拒绝字段映射错误和小节顺序变化', () => {
  const unknown = compressed.replace('kanban:field=goal', 'kanban:field=unknown');
  assert.ok(validateCompression(original, unknown, defaultSchema()).some((error) => /压缩稿：.*未配置字段/.test(error)));
  const reordered = compressed.replace('## 已完成的工作', '## 工作记录');
  assert.ok(validateCompression(original, reordered, defaultSchema()).some((error) => /标题、顺序或字段映射/.test(error)));
  const removed = compressed.replace('## 自定义小节\r\n\r\n逐字保留\r\n', '');
  assert.ok(validateCompression(original, removed, defaultSchema()).some((error) => /小节数量/.test(error)));
});

test('命令行脚本检查真实文件并以非零状态报告错误', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-compress-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'kanban'));
  const before = path.join(root, 'before.md');
  const after = path.join(root, 'thread.md');
  await writeFile(before, original, 'utf8');
  await writeFile(after, compressed, 'utf8');
  const result = await exec(process.execPath, [checker, root, before, after]);
  assert.match(result.stdout, /KANBAN_COMPRESS_OK/);
  assert.equal(await readFile(after, 'utf8'), compressed);

  await writeFile(after, compressed.replace('保持不变', '错误改写'), 'utf8');
  await assert.rejects(exec(process.execPath, [checker, root, before, after]), (error) => {
    assert.match(error.stderr, /KANBAN_COMPRESS_ERROR:.*受保护内容/);
    return true;
  });
  await assert.rejects(exec(process.execPath, [checker, root, after, after]), /必须是不同文件/);
});

const draft = [
  '<completed>', '- 合并后的第一条（含验证 3/3）', '</completed>',
  '<decisions>', '- **决定**：改用新方案', '  **原因**：旧方案不满足约束', '</decisions>',
].join('\r\n');

test('局部拼接只改 completed 与 decisions 正文并保留注释、标记和换行', () => {
  const built = buildCompressedDocument(original, draft, defaultSchema());
  assert.deepEqual(built.errors, []);
  assert.ok(built.text.includes('<!-- 进展说明 -->\r\n\r\n- 合并后的第一条（含验证 3/3）'));
  assert.ok(built.text.includes('<!-- kanban:field=decisions -->\r\n\r\n- **决定**：改用新方案'));
  assert.ok(built.text.includes('## 自定义小节\r\n\r\n逐字保留\r\n'));
  assert.deepEqual(validateCompression(original, built.text, defaultSchema()), []);
});

test('decisions 压空时字段说明不变，自定义 label 按核心 key 定位', () => {
  const emptyDecisions = draft.replace(/<decisions>[\s\S]*?<\/decisions>/, '<decisions>\n</decisions>');
  const built = buildCompressedDocument(original, emptyDecisions, defaultSchema());
  assert.deepEqual(built.errors, []);
  assert.deepEqual(validateCompression(original, built.text, defaultSchema()), []);

  const custom = original
    .replace('## 已完成的工作', '## 进展记录')
    .replace('<!-- kanban:field=completed -->', '<!-- kanban:field=completed -->\r\n<!-- 自定义说明 -->');
  const customBuilt = buildCompressedDocument(custom, draft.replace(/<decisions>[\s\S]*?<\/decisions>/, '<decisions>\n</decisions>'), defaultSchema());
  assert.deepEqual(customBuilt.errors, []);
  assert.ok(customBuilt.text.includes('## 进展记录'));
  assert.ok(customBuilt.text.includes('<!-- 自定义说明 -->'));
});

test('非法草稿被拒绝且不改动原文', () => {
  const cases = [
    draft.replace(/<decisions>[\s\S]*<\/decisions>/, ''),
    draft.replace('</completed>', '</decisions>'),
    draft.replace('</decisions>', '</decisions>\n补充说明'),
    `<completed>\n${draft}\n</completed>`,
    draft.replace('- 合并后的第一条（含验证 3/3）', '- 新条目\n\n## 额外小节\n内容'),
    draft.replace('- **决定**：改用新方案', '<!-- kanban:field=goal -->\n- **决定**：改用新方案'),
  ];
  for (const bad of cases) {
    const built = buildCompressedDocument(original, bad, defaultSchema());
    assert.ok(built.errors.length > 0, bad.slice(0, 60));
    assert.equal(built.text, original);
  }

  const noDecisions = original.replace(/## 决策[\s\S]*?(?=## Changes)/, '');
  const missingBuilt = buildCompressedDocument(noDecisions, draft, defaultSchema());
  assert.ok(missingBuilt.errors.some((e) => /decisions/.test(e)));
  assert.equal(missingBuilt.text, noDecisions);

  const missingAllowed = buildCompressedDocument(noDecisions, draft.replace(/<decisions>[\s\S]*?<\/decisions>/, '<decisions>\n</decisions>'), defaultSchema());
  assert.deepEqual(missingAllowed.errors, []);
});

test('命令行 apply 仅在校验通过且目标未变时写回', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kanban-compress-apply-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'kanban'));
  const before = path.join(root, 'before.md');
  const draftFile = path.join(root, 'draft.md');
  const target = path.join(root, 'thread.md');
  await writeFile(before, original, 'utf8');
  await writeFile(draftFile, draft, 'utf8');
  await writeFile(target, original, 'utf8');

  const ok = await exec(process.execPath, [checker, 'apply', root, before, draftFile, target]);
  assert.match(ok.stdout, /KANBAN_COMPRESS_OK/);
  assert.match(ok.stdout, /字符数：\d+ -> \d+/);
  assert.equal(await readFile(target, 'utf8'), buildCompressedDocument(original, draft, defaultSchema()).text);

  await writeFile(target, original.replace('第二条', '被并发改动'), 'utf8');
  await assert.rejects(exec(process.execPath, [checker, 'apply', root, before, draftFile, target]), /目标卷宗与保存的原稿不一致/);
  assert.equal(await readFile(target, 'utf8'), original.replace('第二条', '被并发改动'));

  await writeFile(target, original, 'utf8');
  await writeFile(draftFile, draft.replace('</completed>', '</decisions>'), 'utf8');
  await assert.rejects(exec(process.execPath, [checker, 'apply', root, before, draftFile, target]), /KANBAN_COMPRESS_ERROR/);
  assert.equal(await readFile(target, 'utf8'), original);
});
