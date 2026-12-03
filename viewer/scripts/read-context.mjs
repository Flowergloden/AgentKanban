import fs from 'node:fs';
import path from 'node:path';
import { loadSchema } from '../server/schema.mjs';
import { initThreadDocument } from '../server/thread-document.mjs';

const [mode, ...args] = process.argv.slice(2);
const out = (label, text) => process.stdout.write(`\n===== ${label.replaceAll(path.sep, '/')} =====\n${text.trimEnd()}\n`);
function locate(id) {
  if (!/^\d{4}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id)) throw new Error(`非法线程标识：${id}`);
  const dir = path.join('kanban', 'threads');
  const ids = /^\d{4}$/.test(id)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(`${id}-`)).map((e) => e.name)
    : [id];
  if (ids.length !== 1) throw new Error(`线程 ${id} 匹配 ${ids.length} 个目录${ids.length ? `：${ids.join('、')}` : ''}`);
  return path.join(dir, ids[0], 'thread.md');
}
async function thread(id) {
  const file = locate(id);
  const original = fs.readFileSync(file, 'utf8');
  const schema = await loadSchema('.');
  const initialized = initThreadDocument(original, schema);
  if (initialized !== original) {
    try { fs.writeFileSync(file, initialized, 'utf8'); }
    catch (err) { process.stderr.write(`KANBAN_INIT_WARNING: ${file} 自动 init 写回失败：${err.message}\n`); }
  }
  return { file, text: initialized.replace(/^\uFEFF/, '') };
}
function goal(text) {
  const marker = '<!-- kanban:field=goal -->';
  let start = text.indexOf(marker);
  if (start >= 0) {
    start = text.indexOf('\n', start) + 1;
    const end = text.indexOf('\n## ', start);
    return text.slice(start, end < 0 ? text.length : end);
  }
  return text.match(/(?:^|\n)## (?:目标|Goal)\s*\n([\s\S]*?)(?=\n## |$)/i)?.[1] ?? '';
}
try {
  if (mode === 'active') {
    let pointer = '';
    try { pointer = fs.readFileSync(path.join('kanban', 'current'), 'utf8').trim(); }
    catch (err) { if (err.code !== 'ENOENT') throw err; }
    if (!pointer) console.log('NO_ACTIVE_THREAD');
    else { const { file, text } = await thread(pointer); out(file, text); }
  } else if (['meta', 'goal', 'thread'].includes(mode)) {
    for (const id of args) {
      const { file, text } = await thread(id);
      if (mode === 'thread') out(file, text);
      else if (mode === 'goal') out(file, goal(text).replace(/<!--[\s\S]*?-->/g, '').trim());
      else out(file, `${text.match(/^# (.+)$/m)?.[1] ?? id}\n${text.match(/^status:\s*.+$/m)?.[0] ?? 'status:'}`);
    }
  } else if (mode === 'file') {
    const root = fs.realpathSync('.');
    for (const item of args) {
      if (path.isAbsolute(item) || /^[A-Za-z]:[\\/]/.test(item) || item.split(/[\\/]/).some((part) => part === '.' || part === '..')) throw new Error(`非法文件引用：${item}`);
      const real = fs.realpathSync(path.resolve(root, item));
      if (!real.startsWith(root + path.sep) || !fs.statSync(real).isFile()) throw new Error(`文件不在项目内或不是普通文件：${item}`);
      out(item, fs.readFileSync(real, 'utf8'));
    }
  } else throw new Error(`未知模式：${mode}`);
} catch (err) {
  console.error(`KANBAN_READ_ERROR: ${err.message}`);
  process.exitCode = 1;
}
