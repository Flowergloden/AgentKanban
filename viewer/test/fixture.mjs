import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const viewer = fileURLToPath(new URL('..', import.meta.url));

// 文件符号链接原生能力探测：只调用 Node 原生 API（不经过被测模块），
// 创建+realpath+读取全部成功才判定环境支持。结果进程内缓存，全 suite 共享一次探测。
let fileSymlinkProbe;
export function probeFileSymlink() {
  fileSymlinkProbe ??= (async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-symlink-probe-'));
    try {
      const target = path.join(dir, 'target.txt');
      await writeFile(target, 'ok');
      const link = path.join(dir, 'link.txt');
      try {
        await symlink(target, link, 'file');
      } catch (error) {
        return { ok: false, reason: `创建文件符号链接失败（${error.code ?? error.message}）` };
      }
      try {
        await realpath(link);
        if ((await readFile(link, 'utf8')) !== 'ok') return { ok: false, reason: '文件符号链接读取内容不符' };
      } catch (error) {
        return { ok: false, reason: `解析文件符号链接失败（${error.code ?? error.message}）` };
      }
      return { ok: true };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  })();
  return fileSymlinkProbe;
}

// 原生能力不可用时跳过当前用例并返回 false；可用时返回 true，被测失败必须保持红色。
export async function skipUnlessFileSymlink(t) {
  const probe = await probeFileSymlink();
  if (!probe.ok) t.skip(`当前环境不支持文件符号链接：${probe.reason}`);
  return probe.ok;
}
export async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export async function withServer(t, body, { isolatedCopy = false, env: extraEnv = {} } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-server-test-'));
  const root = isolatedCopy ? path.join(dir, 'viewer') : viewer;
  if (isolatedCopy) {
    await mkdir(path.join(root, 'server'), { recursive: true });
    await mkdir(path.join(root, 'web'));
    for (const file of ['server.mjs', 'metadata.mjs', 'registry.mjs', 'lock.mjs', 'lifecycle.mjs', 'threads.mjs', 'thread-document.mjs', 'schema.mjs', 'field-types.mjs', 'file-paths.mjs', 'file-picker.mjs', 'file-references.mjs', 'vcs.mjs'])
      await copyFile(path.join(viewer, 'server', file), path.join(root, 'server', file));
    await copyFile(path.join(viewer, 'service.json'), path.join(root, 'service.json'));
  }
  // freePort 与 spawn 之间存在 TOCTOU 竞争：全套件并行时其他测试文件可能抢到同一端口。
  // 以 health 响应的 pid 核对服务身份，端口被抢（EADDRINUSE 或响应来自其他 pid）时换端口重试。
  let child;
  let childEnv;
  let port;
  let healthy;
  let stderr = '';
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    port = await freePort();
    while (port === 4731) port = await freePort();
    childEnv = { ...process.env, AGENT_KANBAN_HOME: path.join(dir, 'data'), KIMI_CODE_HOME: path.join(dir, 'old'), AGENT_KANBAN_PORT: String(port), ...extraEnv };
    stderr = '';
    child = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
      cwd: os.tmpdir(), stdio: ['ignore', 'ignore', 'pipe'],
      env: childEnv,
    });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const url = `http://127.0.0.1:${port}`;
    healthy = undefined;
    for (let i = 0; i < 50; i++) {
      if (child.exitCode !== null) break;
      try {
        const res = await fetch(url + '/api/health');
        if (res.ok) { healthy = await res.json(); break; }
      } catch { /* not yet listening */ }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (healthy && healthy.pid === child.pid) break;
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
    const portStolen = /EADDRINUSE/.test(stderr) || (healthy && healthy.pid !== child.pid);
    if (!portStolen || attempt === maxAttempts) {
      assert.ok(healthy && healthy.pid === child.pid, `server did not start: ${stderr}`);
    }
  }
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
    }
    await rm(dir, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${port}`;
  return body({ url, dir, child, childEnv, healthy });
}
