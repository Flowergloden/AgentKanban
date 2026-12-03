import fs from 'node:fs';
import path from 'node:path';
import { loadSchema } from '../server/schema.mjs';
import { initThreadDocument } from '../server/thread-document.mjs';

const args = process.argv.slice(2);
function locate(id) {
  if (!/^\d{4}(?:-[a-z0-9]+(?:-[a-z0-9]+)*)?$/.test(id)) throw new Error(`非法线程标识：${id}`);
  const dir = path.join('kanban', 'threads');
  const ids = /^\d{4}$/.test(id)
    ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name.startsWith(`${id}-`)).map((e) => e.name)
    : [id];
  if (ids.length !== 1) throw new Error(`线程 ${id} 匹配 ${ids.length} 个目录${ids.length ? `：${ids.join('、')}` : ''}`);
  return path.join(dir, ids[0], 'thread.md');
}
let pointer = '';
if (args.length === 0) {
  try { pointer = fs.readFileSync(path.join('kanban', 'current'), 'utf8').trim(); }
  catch (err) { if (err.code !== 'ENOENT') throw err; }
  if (!pointer) {
    console.log('NO_ACTIVE_THREAD');
    process.exit(0);
  }
}
const schema = await loadSchema('.');
let failed = false;
for (const id of args.length ? args : [pointer]) {
  try {
    const file = locate(id);
    const original = fs.readFileSync(file, 'utf8');
    const initialized = initThreadDocument(original, schema);
    if (initialized === original) console.log(`UNCHANGED ${file.replaceAll(path.sep, '/')}`);
    else {
      fs.writeFileSync(file, initialized, 'utf8');
      console.log(`INITIALIZED ${file.replaceAll(path.sep, '/')}`);
    }
  } catch (err) {
    failed = true;
    console.error(`KANBAN_INIT_ERROR: ${err.message}`);
  }
}
if (failed) process.exitCode = 1;
