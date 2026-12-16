import fs from 'node:fs';
import path from 'node:path';
import { loadSchema } from '../server/schema.mjs';
import { initThreadDocument, parseDocument } from '../server/thread-document.mjs';

const [mode, ...args] = process.argv.slice(2);
const out = (label, text) => process.stdout.write(`\n===== ${label.replaceAll(path.sep, '/')} =====\n${text.trimEnd()}\n`);
const readError = (code, message) => Object.assign(new Error(message), { kanbanCode: code });

function locate(id) {
  if (!/^\d{4}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id)) throw readError('KANBAN_INVALID_THREAD_ID', `非法线程标识：${id}；应为四位序号或完整线程目录名`);
  const dir = path.join('kanban', 'threads');
  let ids;
  if (/^\d{4}$/.test(id)) {
    try {
      ids = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(`${id}-`)).map((e) => e.name);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'ENOTDIR') throw readError('KANBAN_THREAD_NOT_FOUND', `线程 ${id} 不存在：找不到线程目录 kanban/threads`);
      throw readError('KANBAN_THREADS_READ_ERROR', `无法读取线程目录 kanban/threads：${err.message}`);
    }
  } else ids = [id];
  if (ids.length === 0) throw readError('KANBAN_THREAD_NOT_FOUND', `线程 ${id} 不存在：没有匹配的线程目录`);
  if (ids.length > 1) throw readError('KANBAN_THREAD_ID_CONFLICT', `线程 ID ${id} 不唯一，匹配 ${ids.length} 个目录：${ids.join('、')}`);
  return path.join(dir, ids[0], 'thread.md');
}

function createReader() {
  let schemaPromise;
  const located = new Map();
  const loaded = new Map();
  const getSchema = () => schemaPromise ??= loadSchema('.');

  function readThread(id) {
    let file;
    if (located.has(id)) file = located.get(id);
    else {
      file = locate(id);
      located.set(id, file);
    }
    if (loaded.has(file)) return loaded.get(file);
    const pending = (async () => {
      let original;
      try { original = fs.readFileSync(file, 'utf8'); }
      catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') throw readError('KANBAN_THREAD_NOT_FOUND', `线程 ${id} 的卷宗不存在：${file.replaceAll(path.sep, '/')}`);
        throw readError('KANBAN_THREAD_READ_ERROR', `无法读取线程 ${id} 的卷宗 ${file.replaceAll(path.sep, '/')}：${err.message}`);
      }
      const schema = await getSchema();
      const initialized = initThreadDocument(original, schema);
      if (initialized !== original) {
        try { fs.writeFileSync(file, initialized, 'utf8'); }
        catch (err) { process.stderr.write(`KANBAN_INIT_WARNING: ${file} 自动 init 写回失败：${err.message}\n`); }
      }
      const text = initialized.replace(/^\uFEFF/, '');
      const parsed = parseDocument(text, schema);
      return {
        id: path.basename(path.dirname(file)).slice(0, 4),
        file,
        text,
        title: parsed.title,
        status: parsed.status,
        hasStatus: Boolean(parsed.status),
        goal: parsed.fields.goal?.value ?? '',
        dependencies: parsed.fields.dependencies?.value ?? [],
      };
    })();
    loaded.set(file, pending);
    return pending;
  }

  return { readThread };
}

function formatDependency({ id, title, goal, chain, error }) {
  const lines = [`id: ${id}`, `title: ${title}`, `goal: ${goal}`, `chain: ${chain.join(' -> ')}`];
  if (error) lines.push(`error: ${error}`);
  return lines.join('\n');
}

async function expandDependencies(reader, root) {
  if (root.dependencies.length === 0) return '（无依赖）';
  const blocks = [];
  const visiting = new Set([root.id]);
  const visited = new Set([root.id]);
  const stack = root.dependencies.map((id) => ({ id, chain: [root.id, id], exit: false })).reverse();

  while (stack.length) {
    const frame = stack.pop();
    if (frame.exit) {
      visiting.delete(frame.id);
      continue;
    }
    if (visiting.has(frame.id)) {
      blocks.push(`cycle: ${frame.chain.join(' -> ')}（依赖成环，已停止沿该分支重复展开）`);
      continue;
    }
    if (visited.has(frame.id)) continue;
    visited.add(frame.id);
    visiting.add(frame.id);
    stack.push({ id: frame.id, exit: true });

    let node;
    try {
      node = await reader.readThread(frame.id);
    } catch (err) {
      if (err.kanbanCode === 'KANBAN_THREAD_NOT_FOUND') {
        blocks.push(formatDependency({ id: frame.id, title: '', goal: '', chain: frame.chain, error: `悬空依赖：${err.message}` }));
        continue;
      }
      throw err;
    }
    blocks.push(formatDependency({ id: node.id, title: node.title, goal: node.goal, chain: frame.chain }));
    for (let index = node.dependencies.length - 1; index >= 0; index -= 1) {
      const next = node.dependencies[index];
      stack.push({ id: next, chain: [...frame.chain, next], exit: false });
    }
  }
  return blocks.join('\n\n');
}

try {
  const reader = createReader();
  if (mode === 'active') {
    let pointer = '';
    try { pointer = fs.readFileSync(path.join('kanban', 'current'), 'utf8').trim(); }
    catch (err) {
      if (err.code !== 'ENOENT') throw readError('KANBAN_CURRENT_READ_ERROR', `无法读取活跃线程指针 kanban/current：${err.message}`);
    }
    if (!pointer) console.log('KANBAN_NO_ACTIVE_THREAD: 无活跃线程（kanban/current 为空或不存在）');
    else {
      const root = await reader.readThread(pointer);
      out(root.file, root.text);
      out(`dependencies ${root.id}`, await expandDependencies(reader, root));
    }
  } else if (mode === 'deps') {
    for (const id of args) {
      const root = await reader.readThread(id);
      out(`dependencies ${root.id}`, await expandDependencies(reader, root));
    }
  } else if (['meta', 'goal', 'thread'].includes(mode)) {
    for (const id of args) {
      const node = await reader.readThread(id);
      if (mode === 'thread') out(node.file, node.text);
      else if (mode === 'goal') out(node.file, node.goal);
      else out(node.file, `${node.title || id}\n${node.hasStatus ? `status: ${node.status}` : 'status:'}`);
    }
  } else if (mode === 'file') {
    let root;
    try { root = fs.realpathSync('.'); }
    catch (err) { throw readError('KANBAN_PROJECT_ROOT_ERROR', `无法确定项目根目录：${err.message}`); }
    for (const item of args) {
      if (path.isAbsolute(item) || /^[A-Za-z]:[\\/]/.test(item) || item.split(/[\\/]/).some((part) => part === '.' || part === '..')) throw readError('KANBAN_INVALID_FILE_REFERENCE', `非法文件引用：${item}；仅支持不含 . 或 .. 路径段的项目相对路径`);
      let real;
      try { real = fs.realpathSync(path.resolve(root, item)); }
      catch (err) {
        if (err.code === 'ENOENT' || err.code === 'ENOTDIR') throw readError('KANBAN_FILE_NOT_FOUND', `文件不存在：${item}`);
        throw readError('KANBAN_FILE_READ_ERROR', `无法解析文件 ${item}：${err.message}`);
      }
      if (!real.startsWith(root + path.sep)) throw readError('KANBAN_FILE_OUTSIDE_PROJECT', `文件不在项目内：${item}`);
      if (!fs.statSync(real).isFile()) throw readError('KANBAN_FILE_NOT_REGULAR', `不是普通文件：${item}`);
      try { out(item, fs.readFileSync(real, 'utf8')); }
      catch (err) { throw readError('KANBAN_FILE_READ_ERROR', `无法读取文件 ${item}：${err.message}`); }
    }
  } else throw readError('KANBAN_UNKNOWN_MODE', `未知读取模式：${mode ?? '(未提供)'}；支持 active、deps、meta、goal、thread、file`);
} catch (err) {
  console.error(`${err.kanbanCode ?? 'KANBAN_READ_ERROR'}: ${err.message}`);
  process.exitCode = 1;
}
