import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { validateCompression } from '../scripts/check-compression.mjs';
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
