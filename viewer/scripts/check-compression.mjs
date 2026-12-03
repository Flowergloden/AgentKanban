import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema.mjs';
import { parseDocument } from '../server/thread-document.mjs';

function newlineStyle(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  if (crlf && lf) return 'mixed';
  if (crlf) return 'crlf';
  if (lf) return 'lf';
  return 'none';
}

function leadingComments(body) {
  const lines = body.split('\n');
  let end = 0;
  let inComment = false;
  while (end < lines.length) {
    const line = lines[end];
    const trimmed = line.trim();
    if (inComment) {
      end += 1;
      if (line.includes('-->')) inComment = false;
    } else if (!trimmed) end += 1;
    else if (trimmed.startsWith('<!--')) {
      end += 1;
      if (!trimmed.includes('-->')) inComment = true;
    } else break;
  }
  return lines.slice(0, end).join('\n');
}

function deduplicatedLines(body) {
  const seen = new Set();
  const result = [];
  for (const line of body.split('\n')) {
    if (!line.trim()) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    result.push(line);
  }
  return result.join('\n');
}

export function validateCompression(original, compressed, schema) {
  const before = parseDocument(original, schema);
  const after = parseDocument(compressed, schema);
  const errors = [
    ...before.errors.map((error) => `原稿：${error}`),
    ...after.errors.map((error) => `压缩稿：${error}`),
  ];
  if (before.preamble !== after.preamble) errors.push('标题、status 或前置说明发生变化');
  if (original.startsWith('\uFEFF') !== compressed.startsWith('\uFEFF')) errors.push('BOM 发生变化');
  if (newlineStyle(original) !== newlineStyle(compressed)) errors.push('换行风格发生变化');
  if (before.sections.length !== after.sections.length) {
    errors.push(`小节数量发生变化：${before.sections.length} → ${after.sections.length}`);
  }
  const count = Math.min(before.sections.length, after.sections.length);
  for (let index = 0; index < count; index += 1) {
    const previous = before.sections[index];
    const current = after.sections[index];
    const label = `第 ${index + 1} 个小节（${previous.name}）`;
    if (previous.name !== current.name || previous.assignedKey !== current.assignedKey) {
      errors.push(`${label}的标题、顺序或字段映射发生变化`);
    }
    if (previous.markers.join('\n') !== current.markers.join('\n')) errors.push(`${label}的 key 标记发生变化`);
    if (leadingComments(previous.body) !== leadingComments(current.body)) errors.push(`${label}的字段说明发生变化`);
    const key = previous.assignedKey;
    if (!key || key === 'goal') {
      if (previous.body !== current.body) errors.push(`${label}的受保护内容发生变化`);
    } else if (!['completed', 'decisions'].includes(key)
      && deduplicatedLines(previous.body) !== deduplicatedLines(current.body)) {
      errors.push(`${label}除完全重复行外的内容发生变化`);
    }
  }
  return [...new Set(errors)];
}

async function main(args) {
  if (args.length !== 3) throw new Error('usage: node check-compression.mjs <项目根> <原稿临时文件> <压缩后卷宗>');
  const [root, originalFile, compressedFile] = args;
  if (path.resolve(originalFile) === path.resolve(compressedFile)) throw new Error('原稿临时文件与压缩后卷宗必须是不同文件');
  const [schema, original, compressed] = await Promise.all([
    loadSchema(root),
    readFile(originalFile, 'utf8'),
    readFile(compressedFile, 'utf8'),
  ]);
  const errors = validateCompression(original, compressed, schema);
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(`KANBAN_COMPRESS_OK ${compressedFile}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`KANBAN_COMPRESS_ERROR: ${error.message}`);
    process.exitCode = 1;
  });
}
