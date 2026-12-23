import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSchema } from '../server/schema.mjs';
import { parseDocument } from '../server/thread-document.mjs';

const draftKeys = ['completed', 'decisions'];

function newlineStyle(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/(?<!\r)\n/g) || []).length;
  if (crlf && lf) return 'mixed';
  if (crlf) return 'crlf';
  if (lf) return 'lf';
  return 'none';
}

function cleanLines(lines) {
  const result = [...lines];
  while (result.length && !result[0].trim()) result.shift();
  while (result.length && !result.at(-1).trim()) result.pop();
  return result;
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
  return cleanLines(lines.slice(0, end)).join('\n');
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
    } else if (!draftKeys.includes(key)
      && deduplicatedLines(previous.body) !== deduplicatedLines(current.body)) {
      errors.push(`${label}除完全重复行外的内容发生变化`);
    }
  }
  return [...new Set(errors)];
}

export function parseDraft(draftText) {
  const lines = String(draftText ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const bodies = { completed: null, decisions: null };
  const errors = [];
  let active = null;
  let buffer = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (active) {
      if (trimmed === `</${active}>`) {
        if (bodies[active] !== null) errors.push(`草稿标签重复：<${active}>`);
        else bodies[active] = cleanLines(buffer).join('\n');
        active = null;
        buffer = [];
      } else if (/^<\/?(?:completed|decisions)>$/.test(trimmed)) {
        errors.push(`草稿标签嵌套或闭合错误：${trimmed}`);
      } else buffer.push(line);
      continue;
    }
    if (!trimmed) continue;
    if (trimmed === '<completed>' || trimmed === '<decisions>') {
      active = trimmed.slice(1, -1);
      buffer = [];
    } else errors.push(`草稿标签外存在多余内容：${trimmed.slice(0, 40)}`);
  }
  if (active) errors.push(`草稿缺少闭合标签：</${active}>`);
  for (const key of draftKeys) {
    if (bodies[key] === null && !errors.some((e) => e.includes(`<${key}>`) || e.includes(`</${key}>`))) {
      errors.push(`草稿缺少 <${key}> 标签块`);
    }
  }
  return { bodies, errors: [...new Set(errors)] };
}

export function buildCompressedDocument(original, draftText, schema) {
  const { bodies, errors: draftErrors } = parseDraft(draftText);
  if (draftErrors.length) return { text: original, errors: draftErrors };

  const parsed = parseDocument(original, schema);
  if (parsed.errors.length) return { text: original, errors: parsed.errors.map((e) => `原稿：${e}`) };

  const replacements = [];
  const errors = [];
  const raw = original.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const key of draftKeys) {
    const body = bodies[key];
    const index = parsed.sections.findIndex((section) => section.assignedKey === key);
    if (index < 0) {
      if (body) errors.push(`原稿没有可映射的 ${key} 小节，草稿 <${key}> 内容必须留空`);
      continue;
    }
    const section = parsed.sections[index];
    const start = section.headingLine;
    const stop = parsed.sections[index + 1]?.headingLine ?? raw.length;
    let cursor = start + 1;
    let inComment = false;
    while (cursor < stop) {
      const line = raw[cursor];
      const trimmed = line.trim();
      if (inComment) {
        cursor += 1;
        if (line.includes('-->')) inComment = false;
      } else if (!trimmed) cursor += 1;
      else if (trimmed.startsWith('<!--')) {
        cursor += 1;
        if (!trimmed.includes('-->')) inComment = true;
      } else break;
    }
    const leading = raw.slice(start + 1, cursor);
    while (leading.length && !leading.at(-1).trim()) leading.pop();
    const bodyLines = body ? body.split('\n') : [];
    replacements.push({ start, end: stop, lines: [raw[start], ...leading, '', ...bodyLines, ''] });
  }
  if (errors.length) return { text: original, errors };

  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const out = original.replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const item of replacements.sort((a, b) => b.start - a.start)) {
    out.splice(item.start, item.end - item.start, ...item.lines);
  }
  const compressed = bom + out.join(eol);
  const validationErrors = validateCompression(original, compressed, schema);
  return validationErrors.length
    ? { text: original, errors: validationErrors }
    : { text: compressed, errors: [] };
}

async function main(args) {
  if (args[0] === 'apply') {
    const rest = args.slice(1);
    if (rest.length !== 4) {
      throw new Error('usage: node check-compression.mjs apply <项目根> <原稿临时文件> <草稿文件> <目标 thread.md>');
    }
    const [root, originalFile, draftFile, compressedFile] = rest;
    if (path.resolve(originalFile) === path.resolve(compressedFile)) {
      throw new Error('原稿临时文件与目标卷宗必须是不同文件');
    }
    const [schema, original, draft, current] = await Promise.all([
      loadSchema(root),
      readFile(originalFile, 'utf8'),
      readFile(draftFile, 'utf8'),
      readFile(compressedFile, 'utf8'),
    ]);
    if (current !== original) throw new Error('目标卷宗与保存的原稿不一致（可能已被修改），未写入');
    const built = buildCompressedDocument(original, draft, schema);
    if (built.errors.length) throw new Error(built.errors.join('\n'));
    if (built.text !== original) await writeFile(compressedFile, built.text, 'utf8');
    const beforeLen = original.length;
    const afterLen = built.text.length;
    console.log(built.text === original
      ? `KANBAN_COMPRESS_UNCHANGED ${compressedFile}`
      : `KANBAN_COMPRESS_OK ${compressedFile}`);
    console.log(`字符数：${beforeLen} -> ${afterLen}`);
    return;
  }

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
