import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  WindowsLaunchError,
  buildCmdLauncherScript,
  collectLaunchEnv,
  launchWindowsService,
  runPowerShell,
} from '../server/windows-launch.mjs';
import { freePort } from './fixture.mjs';
import { shimLog, useShim } from './shim.mjs';

const viewer = fileURLToPath(new URL('..', import.meta.url));

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.killed = false;
  child.kill = () => { child.killed = true; };
  return child;
}

function cmdFileOf(commandLine) {
  const match = commandLine.match(/^cmd\.exe \/d \/c "(.+)"$/);
  assert.ok(match, 'WMI 命令行必须通过 cmd.exe /d /c 调用临时启动脚本');
  return match[1];
}

const windowsOnly = { skip: process.platform !== 'win32' ? '仅 Windows 具备 PowerShell 与 WMI' : false };

test('环境名单仅保留 AGENT_KANBAN_*、KIMI_CODE_HOME、运行必需项与 P4 配置', () => {
  const env = {
    Path: 'C:\\Windows\\System32;C:\\Tools',
    SystemRoot: 'C:\\Windows',
    TEMP: 'C:\\Temp',
    KIMI_CODE_HOME: 'D:\\kimi 配置',
    AGENT_KANBAN_PORT: '4789',
    AGENT_KANBAN_HOME: 'D:\\看板 数据',
    AGENT_KANBAN_P4_SHIM: 'D:\\shim\\p4-shim.mjs',
    P4PORT: 'ssl:p4.example:1666',
    P4USER: 'dev',
    P4CLIENT: 'client-view',
    P4TICKETS: 'D:\\tickets',
    P4SHIM_SPEC_FILE: 'D:\\spec.json',
    P4SHIM_LOG: 'D:\\p4.log',
    OPENAI_API_KEY: 'secret-openai',
    GITHUB_TOKEN: 'secret-github',
    AWS_SECRET_ACCESS_KEY: 'secret-aws',
    UNRELATED_VAR: 'drop-me',
    KANBAN_WMI_LAUNCH_COMMAND: 'drop-internal',
  };
  const picked = collectLaunchEnv(env, 'persistent');
  assert.equal(picked.PATH, 'C:\\Windows\\System32;C:\\Tools');
  assert.equal(picked.SystemRoot, 'C:\\Windows');
  assert.equal(picked.KIMI_CODE_HOME, 'D:\\kimi 配置');
  assert.equal(picked.AGENT_KANBAN_PORT, '4789');
  assert.equal(picked.AGENT_KANBAN_HOME, 'D:\\看板 数据');
  assert.equal(picked.AGENT_KANBAN_INITIAL_MODE, 'persistent');
  assert.equal(picked.P4PORT, 'ssl:p4.example:1666');
  assert.equal(picked.P4CLIENT, 'client-view');
  assert.equal(picked.P4SHIM_SPEC_FILE, 'D:\\spec.json');
  for (const dropped of ['OPENAI_API_KEY', 'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'UNRELATED_VAR', 'KANBAN_WMI_LAUNCH_COMMAND'])
    assert.equal(dropped in picked, false, `不应传递 ${dropped}`);
});

test('cmd 启动脚本保留中文与空格路径、初始模式和环境名单并转义百分号', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-launch-mock-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const calls = [];
  const scripts = [];
  const runner = async (invocation) => {
    calls.push(invocation);
    scripts.push(await readFile(cmdFileOf(invocation.env.KANBAN_WMI_LAUNCH_COMMAND), 'utf8'));
    return { stdout: '{"returnValue":0,"processId":4321}', stderr: '' };
  };
  const logFile = path.join(dir, '数据 目录', 'service-start.log');
  const scriptPath = 'C:\\中文 插件\\viewer\\server\\server.mjs';
  const result = await launchWindowsService({
    nodePath: 'C:\\Program Files\\nodejs\\node.exe',
    scriptPath,
    cwd: 'C:\\工作 目录',
    logFile,
    mode: 'auto',
    env: { AGENT_KANBAN_PORT: '4790', KIMI_CODE_HOME: 'C:\\kimi 目录', PATH: 'C:\\a%b;C:\\Tools', SECRET: 'nope' },
  }, { runner });
  assert.equal(result.returnValue, 0);
  assert.equal(result.launcherPid, 4321);
  assert.equal(result.scriptFile, cmdFileOf(calls[0].env.KANBAN_WMI_LAUNCH_COMMAND));
  assert.equal(calls.length, 1);
  const script = scripts[0];
  assert.match(script, /chcp 65001 >nul/);
  assert.match(script, /setlocal DisableDelayedExpansion/);
  assert.ok(script.includes('set "AGENT_KANBAN_PORT=4790"'));
  assert.ok(script.includes('set "PATH=C:\\a%%b;C:\\Tools"'));
  assert.ok(script.includes('set "AGENT_KANBAN_INITIAL_MODE=auto"'));
  assert.ok(script.includes('"C:\\Program Files\\nodejs\\node.exe"'));
  assert.ok(script.includes(`"${scriptPath}"`));
  assert.ok(script.includes(`2>>"${logFile}"`));
  assert.ok(script.includes('del "%~f0"'));
  assert.ok(!script.includes('nope'));

  const direct = buildCmdLauncherScript({ nodePath: 'C:\\n.exe', scriptPath: 'C:\\s.mjs', cwd: 'C:\\', logFile: 'C:\\l.log', mode: 'persistent', env: {} });
  assert.match(direct, /set "AGENT_KANBAN_INITIAL_MODE=persistent"/);
});

test('非法路径或初始模式抛出结构化 invalid-config 错误', async () => {
  await assert.rejects(launchWindowsService({ scriptPath: 'relative/server.mjs', logFile: 'C:\\a.log' }), (error) => {
    assert.ok(error instanceof WindowsLaunchError);
    assert.equal(error.code, 'invalid-config');
    return true;
  });
  assert.throws(() => collectLaunchEnv({}, 'invalid'), (error) => error.code === 'invalid-config');
});

test('WMI 非零返回映射为 wmi-return 结构化错误并清理临时脚本，不伪报成功', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-launch-wmi-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const runner = async () => ({ stdout: '{"returnValue":2,"processId":0}', stderr: '' });
  await assert.rejects(launchWindowsService({
    scriptPath: 'C:\\a\\server.mjs',
    logFile: path.join(dir, 'service.log'),
  }, { runner }), (error) => {
    assert.ok(error instanceof WindowsLaunchError);
    assert.equal(error.code, 'wmi-return');
    assert.equal(error.details.returnValue, 2);
    assert.match(error.message, /ReturnValue=2/);
    assert.match(error.message, /拒绝访问/);
    return true;
  });
  assert.deepEqual(await readdir(dir), [], 'WMI 返回非零时清理临时 cmd 脚本');
});

test('PowerShell 异常退出、非法 JSON 与 spawn 失败均返回结构化错误', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-launch-err-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const base = { scriptPath: 'C:\\a\\server.mjs', logFile: path.join(dir, 'service.log') };
  await assert.rejects(launchWindowsService(base, {
    runner: () => runPowerShell({ script: 'x', spawnImpl: () => { const c = fakeChild(); queueMicrotask(() => { c.stderr.emit('data', Buffer.from('WMI 服务已禁用')); c.emit('close', 1); }); return c; } }),
  }), (error) => error.code === 'wmi-exit' && /WMI 服务已禁用/.test(error.message));

  await assert.rejects(launchWindowsService(base, {
    runner: () => runPowerShell({ script: 'x', spawnImpl: () => { const c = fakeChild(); queueMicrotask(() => { c.emit('error', new Error('spawn powershell.exe ENOENT')); }); return c; } }),
  }), (error) => error.code === 'wmi-spawn' && /ENOENT/.test(error.message));

  await assert.rejects(launchWindowsService(base, {
    runner: async () => ({ stdout: 'not-json', stderr: '' }),
  }), (error) => error.code === 'wmi-output');
});

test('PowerShell 超时终止子进程并抛出 wmi-timeout', async () => {
  const child = fakeChild();
  await assert.rejects(runPowerShell({
    script: 'Start-Sleep -Seconds 30',
    timeoutMs: 40,
    spawnImpl: () => child,
  }), (error) => error.code === 'wmi-timeout' && error.details.timeoutMs === 40);
  assert.equal(child.killed, true);
});

test('真实 PowerShell 错误与超时', windowsOnly, async () => {
  await assert.rejects(runPowerShell({
    script: '[Console]::Error.Write("宿主 WMI 调用失败"); exit 1',
    timeoutMs: 10_000,
  }), (error) => error.code === 'wmi-exit' && /宿主 WMI 调用失败/.test(error.message));

  const started = Date.now();
  await assert.rejects(runPowerShell({
    script: 'Start-Sleep -Seconds 30',
    timeoutMs: 300,
  }), (error) => error.code === 'wmi-timeout');
  assert.ok(Date.now() - started < 5_000);
});

test('真实 WMI 对非法命令行返回非零 ReturnValue', windowsOnly, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-launch-badwmi-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  await assert.rejects(launchWindowsService({
    nodePath: process.execPath,
    scriptPath: 'C:\\a\\server.mjs',
    cwd: '',
    logFile: path.join(dir, 'service.log'),
    env: { KANBAN_WMI_LAUNCH_COMMAND: '' },
  }, {
    runner: (invocation) => runPowerShell({
      ...invocation,
      env: { ...invocation.env, KANBAN_WMI_LAUNCH_COMMAND: '' },
    }),
  }), (error) => error instanceof WindowsLaunchError && error.code === 'wmi-return' && error.details.returnValue !== 0);
});

test('真实 WMI 在中文与空格路径下启动 Node 并传递白名单环境', windowsOnly, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-win-launch-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const pluginDir = path.join(dir, '中文 插件', 'viewer');
  const dataDir = path.join(dir, '数据 目录');
  const scriptPath = path.join(pluginDir, 'server', 'probe.mjs');
  const logFile = path.join(dataDir, 'service-start.log');
  await mkdir(path.dirname(scriptPath), { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await writeFile(scriptPath, [
    'import { appendFileSync } from "node:fs";',
    'const keys = ["AGENT_KANBAN_PORT", "AGENT_KANBAN_HOME", "AGENT_KANBAN_INITIAL_MODE", "KIMI_CODE_HOME", "P4CLIENT", "SECRET_TOKEN"];',
    'appendFileSync(process.env.AGENT_KANBAN_PROBE_OUT, JSON.stringify(Object.fromEntries(keys.map((k) => [k, process.env[k] ?? null]))));',
  ].join('\n'));
  const outFile = path.join(dataDir, 'probe 结果.json');
  const env = {
    ...process.env,
    AGENT_KANBAN_PORT: '4791',
    AGENT_KANBAN_HOME: dataDir,
    KIMI_CODE_HOME: path.join(dir, 'kimi 旧目录'),
    P4CLIENT: '中文客户端视图',
    AGENT_KANBAN_PROBE_OUT: outFile,
    SECRET_TOKEN: 'must-not-leak',
  };
  await rm(outFile, { force: true });

  const result = await launchWindowsService({
    scriptPath,
    cwd: os.tmpdir(),
    logFile,
    mode: 'persistent',
    env,
  });
  assert.equal(result.returnValue, 0);
  assert.ok(result.launcherPid > 0);
  let raw = '';
  for (let i = 0; i < 80; i++) {
    try { raw = await readFile(outFile, 'utf8'); if (raw) break; } catch { /* 等待子进程写入 */ }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const seen = JSON.parse(raw);
  assert.equal(seen.AGENT_KANBAN_PORT, '4791');
  assert.equal(seen.AGENT_KANBAN_HOME, dataDir);
  assert.equal(seen.AGENT_KANBAN_INITIAL_MODE, 'persistent');
  assert.equal(seen.KIMI_CODE_HOME, env.KIMI_CODE_HOME);
  assert.equal(seen.P4CLIENT, '中文客户端视图');
  assert.equal(seen.SECRET_TOKEN, null);
});

test('cmd 启动器启动 Node 失败时把原因写入启动日志', windowsOnly, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-win-launch-fail-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const scriptPath = path.join(dir, '中文 插件', 'server.mjs');
  const logFile = path.join(dir, '数据 目录', 'service-start.log');
  await mkdir(path.dirname(scriptPath), { recursive: true });
  await mkdir(path.dirname(logFile), { recursive: true });
  await writeFile(scriptPath, '');
  const result = await launchWindowsService({
    nodePath: path.join(dir, '不存在 目录', 'node.exe'),
    scriptPath,
    logFile,
  });
  assert.equal(result.returnValue, 0);
  let log = '';
  for (let i = 0; i < 80; i++) {
    log = await readFile(logFile, 'utf8').catch(() => '');
    if (log.includes('node.exe')) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.match(log, /cannot find/i);
});

test('Windows 独立启动失败时报告具体原因，不回退到直接 spawn', windowsOnly, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-no-fallback-'));
  const port = await freePort();
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const managerUrl = pathToFileURL(path.join(viewer, 'server', 'manager.mjs')).href;
  const childCode = `
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
const calls = [];
childProcess.spawn = (cmd, args) => {
  calls.push({ cmd, args });
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  queueMicrotask(() => { child.stderr.emit('data', Buffer.from('WMI 已被策略禁用')); child.emit('close', 1); });
  return child;
};
syncBuiltinESMExports();
const { ensure } = await import(${JSON.stringify(managerUrl)});
try {
  await ensure({});
  process.stdout.write(JSON.stringify({ launched: true, calls }));
} catch (error) {
  process.stdout.write(JSON.stringify({ launched: false, code: error.code, message: error.message, calls }));
}
`;
  const result = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', childCode], {
      env: { ...process.env, AGENT_KANBAN_PORT: String(port), AGENT_KANBAN_HOME: path.join(dir, 'data') },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('exit', (code) => code === 0 ? resolve(JSON.parse(stdout)) : reject(new Error(stderr || `exit ${code}`)));
  });
  assert.equal(result.launched, false);
  assert.equal(result.code, 'wmi-exit');
  assert.match(result.message, /WMI 已被策略禁用/);
  assert.equal(result.calls.length, 1, '失败时不得再次调用 spawn 直接启动 server.mjs');
  assert.equal(path.basename(result.calls[0].cmd), 'powershell.exe');
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(300) }));
});

test('中文空格插件路径下自定义端口、数据目录、运行模式与 P4 shim 经 WMI 启动生效', windowsOnly, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-wmi-config-'));
  const plugin = path.join(dir, '中文 插件', 'viewer');
  const dataDir = path.join(dir, '隔离 数据');
  const logFile = path.join(dir, 'p4 调用.log');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    try { await fetch(base + '/api/shutdown', { method: 'POST', signal: AbortSignal.timeout(1000) }); } catch { /* absent */ }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });
  await mkdir(path.dirname(plugin), { recursive: true });
  await cp(viewer, plugin, { recursive: true, filter: (file) => !file.includes(`${path.sep}test`) });
  useShim(t, { mapped: true }, logFile);
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const exec = promisify(execFile);
  const control = path.join(plugin, 'server', 'control.mjs');
  const env = { ...process.env, AGENT_KANBAN_PORT: String(port), AGENT_KANBAN_HOME: dataDir, KIMI_CODE_HOME: path.join(dir, 'kimi 旧目录') };
  const root = path.join(dir, '业务 项目');
  await mkdir(root, { recursive: true });
  const service = JSON.parse((await exec(process.execPath, [control, 'start', '--persistent'], { env })).stdout);
  assert.equal(service.mode, 'persistent');
  await exec(process.execPath, [path.join(plugin, 'server', 'open.mjs'), root], { env: { ...env, AGENT_KANBAN_OPEN_DRY_RUN: '1' } });
  const health = await (await fetch(base + '/api/health')).json();
  assert.equal(health.pid, service.pid);
  assert.equal(health.mode, 'persistent');
  assert.equal(path.resolve(health.cwd), path.resolve(os.tmpdir()));
  assert.ok((await shimLog(logFile)).map((call) => call[0]).includes('where'));
  const registry = JSON.parse(await readFile(path.join(dataDir, 'registry.json'), 'utf8'));
  assert.equal(registry.projects[root.replace(/\\/g, '/').toLowerCase()].vcs.type, 'p4');
  assert.deepEqual((await readdir(dataDir)).filter((name) => name.startsWith('kanban-launch-')), [], '启动成功后临时 cmd 脚本已被清理');
  await exec(process.execPath, [control, 'stop'], { env });
});
