import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { freePort } from './fixture.mjs';
import { runPowerShell } from '../server/windows-launch.mjs';

const JOB_NATIVE_TYPE = `
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct KanbanJobBasicLimits {
  public long PerProcessUserTimeLimit;
  public long PerJobUserTimeLimit;
  public uint LimitFlags;
  public UIntPtr MinimumWorkingSetSize;
  public UIntPtr MaximumWorkingSetSize;
  public uint ActiveProcessLimit;
  public UIntPtr Affinity;
  public uint PriorityClass;
  public uint SchedulingClass;
}

[StructLayout(LayoutKind.Sequential)]
public struct KanbanJobIoCounters {
  public ulong ReadOperationCount;
  public ulong WriteOperationCount;
  public ulong OtherOperationCount;
  public ulong ReadTransferCount;
  public ulong WriteTransferCount;
  public ulong OtherTransferCount;
}

[StructLayout(LayoutKind.Sequential)]
public struct KanbanJobExtendedLimits {
  public KanbanJobBasicLimits BasicLimitInformation;
  public KanbanJobIoCounters IoInfo;
  public UIntPtr ProcessMemoryLimit;
  public UIntPtr JobMemoryLimit;
  public UIntPtr PeakProcessMemoryUsed;
  public UIntPtr PeakJobMemoryUsed;
}

public static class KanbanJobNative {
  public const uint KillOnJobClose = 0x2000;
  public const int ExtendedLimitInformation = 9;

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool SetInformationJobObject(IntPtr hJob, int infoType, ref KanbanJobExtendedLimits info, uint length);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool QueryInformationJobObject(IntPtr hJob, int infoType, ref KanbanJobExtendedLimits info, uint length, IntPtr returnLength);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool TerminateJobObject(IntPtr hJob, uint exitCode);

  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool CloseHandle(IntPtr hObject);
}
`;

const CREATE_VERIFIED_JOB = `
$basicLimits = New-Object KanbanJobBasicLimits
$basicLimits.LimitFlags = [KanbanJobNative]::KillOnJobClose
$limits = New-Object KanbanJobExtendedLimits
$limits.BasicLimitInformation = $basicLimits
$size = [uint32][Runtime.InteropServices.Marshal]::SizeOf([type][KanbanJobExtendedLimits])
$job = [KanbanJobNative]::CreateJobObject([IntPtr]::Zero, $null)
if ($job -eq [IntPtr]::Zero) { throw "CreateJobObject 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）" }
if (-not [KanbanJobNative]::SetInformationJobObject($job, [KanbanJobNative]::ExtendedLimitInformation, [ref]$limits, $size)) {
  $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error()
  [KanbanJobNative]::CloseHandle($job) | Out-Null
  throw "SetInformationJobObject 失败（Win32 $err）"
}
$readBack = New-Object KanbanJobExtendedLimits
if (-not [KanbanJobNative]::QueryInformationJobObject($job, [KanbanJobNative]::ExtendedLimitInformation, [ref]$readBack, $size, [IntPtr]::Zero) -or
    (($readBack.BasicLimitInformation.LimitFlags -band [KanbanJobNative]::KillOnJobClose) -eq 0)) {
  [KanbanJobNative]::CloseHandle($job) | Out-Null
  throw "Job 未启用 KILL_ON_JOB_CLOSE"
}
`;

let jobProbe;
function probeWindowsJob() {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, reason: '非 Windows 平台' });
  jobProbe ??= (async () => {
    const script = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
${JOB_NATIVE_TYPE}
"@
try {
  ${CREATE_VERIFIED_JOB}
  $sentinel = Start-Process -FilePath $env:KANBAN_PROBE_NODE -ArgumentList '-e','setInterval(()=>{},10000)' -PassThru -WindowStyle Hidden
  try {
    if (-not [KanbanJobNative]::AssignProcessToJobObject($job, $sentinel.Handle)) {
      throw "AssignProcessToJobObject 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）"
    }
    if (-not [KanbanJobNative]::TerminateJobObject($job, 1)) {
      throw "TerminateJobObject 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）"
    }
    $sentinel.WaitForExit(5000) | Out-Null
  } finally {
    if (-not $sentinel.HasExited) { try { $sentinel.Kill() } catch { } }
    [KanbanJobNative]::CloseHandle($job) | Out-Null
  }
  [Console]::Out.Write('{"ok":true}')
} catch {
  [Console]::Out.Write((@{ ok = $false; reason = $_.Exception.Message } | ConvertTo-Json -Compress))
}
`;
    try {
      const result = await runPowerShell({
        script,
        env: { ...process.env, KANBAN_PROBE_NODE: process.execPath },
        timeoutMs: 15_000,
      });
      return JSON.parse(result.stdout);
    } catch (error) {
      return { ok: false, reason: error.message };
    }
  })();
  return jobProbe;
}

async function skipUnlessWindowsJob(t) {
  const probe = await probeWindowsJob();
  if (!probe.ok) t.skip(`当前环境不支持 Windows Job Object 分配/终止：${probe.reason}`);
  return probe.ok;
}

async function waitProcessGone(pid, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return true; }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

test('宿主终止带 KILL_ON_JOB_CLOSE 的会话 Job 后，WMI 启动的看板服务存活且 PID 不变', async (t) => {
  if (!(await skipUnlessWindowsJob(t))) return;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kanban-job-test-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, AGENT_KANBAN_PORT: String(port), AGENT_KANBAN_HOME: path.join(dir, 'data'), KIMI_CODE_HOME: path.join(dir, 'kimi') };
  const managedScript = path.join(dir, 'managed-child.mjs');
  const signalFile = path.join(dir, 'go.signal');
  const resultFile = path.join(dir, 'result.json');
  let launchedPid;
  let sentinelPid;
  t.after(async () => {
    for (const pid of [launchedPid, sentinelPid]) {
      if (pid) { try { process.kill(pid); } catch { /* 已退出 */ } }
    }
    try { await fetch(base + '/api/shutdown', { method: 'POST', signal: AbortSignal.timeout(1000) }); } catch { /* absent */ }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  await writeFile(managedScript, [
    'import { existsSync, readFileSync, writeFileSync } from "node:fs";',
    'const [signalFile, resultFile, managerUrl] = process.argv.slice(2);',
    'try {',
    '  const deadline = Date.now() + 10000;',
    '  while (!existsSync(signalFile)) {',
    '    if (Date.now() > deadline) throw new Error("等待入 Job 信号超时");',
    '    await new Promise((resolve) => setTimeout(resolve, 25));',
    '  }',
    '  const { ensure } = await import(managerUrl);',
    '  const service = await ensure({});',
    '  writeFileSync(resultFile, JSON.stringify({ pid: service.pid, mode: service.mode }));',
    '} catch (error) {',
    '  writeFileSync(resultFile, JSON.stringify({ error: error.stack || String(error) }));',
    '  process.exitCode = 1;',
    '}',
  ].join('\n'));

  const managerUrl = new URL('../server/manager.mjs', import.meta.url).href;
  const hostScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
${JOB_NATIVE_TYPE}
"@
${CREATE_VERIFIED_JOB}
$managed = $null
$sentinel = $null
try {
  $managed = Start-Process -FilePath $env:KANBAN_NODE -ArgumentList @(
    '"${managedScript}"',
    '"${signalFile}"',
    '"${resultFile}"',
    '"${managerUrl}"'
  ) -PassThru -WindowStyle Hidden
  if (-not [KanbanJobNative]::AssignProcessToJobObject($job, $managed.Handle)) {
    throw "受管子进程入 Job 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）"
  }
  $sentinel = Start-Process -FilePath $env:KANBAN_NODE -ArgumentList '-e','setInterval(()=>{},30000)' -PassThru -WindowStyle Hidden
  if (-not [KanbanJobNative]::AssignProcessToJobObject($job, $sentinel.Handle)) {
    throw "哨兵进程入 Job 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）"
  }
  Set-Content -LiteralPath $env:KANBAN_SIGNAL -Value 'go' -NoNewline
  if (-not $managed.WaitForExit(20000)) {
    throw "受管子进程启动服务超时"
  }
  if ($managed.ExitCode -ne 0) {
    $detail = if (Test-Path -LiteralPath $env:KANBAN_RESULT) { Get-Content -LiteralPath $env:KANBAN_RESULT -Raw } else { '无结果文件' }
    throw "受管子进程异常退出（$($managed.ExitCode)）：$detail"
  }
  $result = Get-Content -LiteralPath $env:KANBAN_RESULT -Raw | ConvertFrom-Json
  if (-not [KanbanJobNative]::TerminateJobObject($job, 1)) {
    throw "TerminateJobObject 失败（Win32 $([Runtime.InteropServices.Marshal]::GetLastWin32Error())）"
  }
  $sentinel.WaitForExit(5000) | Out-Null
  [Console]::Out.Write((@{
    servicePid = [int]$result.pid
    managedPid = [int]$managed.Id
    sentinelPid = [int]$sentinel.Id
    sentinelExited = [bool]$sentinel.HasExited
  } | ConvertTo-Json -Compress))
} finally {
  if ($managed -and -not $managed.HasExited) { try { $managed.Kill() } catch { } }
  if ($sentinel -and -not $sentinel.HasExited) { try { $sentinel.Kill() } catch { } }
  [KanbanJobNative]::CloseHandle($job) | Out-Null
}
`;
  const hostResult = await runPowerShell({
    script: hostScript,
    env: {
      ...env,
      KANBAN_NODE: process.execPath,
      KANBAN_SIGNAL: signalFile,
      KANBAN_RESULT: resultFile,
    },
    timeoutMs: 30_000,
  });
  const outcome = JSON.parse(hostResult.stdout);
  launchedPid = outcome.servicePid;
  sentinelPid = outcome.sentinelPid;
  assert.ok(outcome.servicePid > 0);
  assert.equal(outcome.sentinelExited, true, '哨兵进程应随 Job 终止而退出');

  const health = await (await fetch(base + '/api/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.name, 'kanban-viewer');
  assert.equal(health.pid, outcome.servicePid);
  assert.equal(health.mode, 'auto');
  assert.equal(await waitProcessGone(outcome.sentinelPid), true, '哨兵进程 PID 不应残留');

  const secondRoot = path.join(dir, '第二个 项目');
  const registered = await fetch(base + '/api/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ root: secondRoot }),
  });
  assert.equal(registered.status, 200);
  const after = await (await fetch(base + '/api/health')).json();
  assert.equal(after.pid, outcome.servicePid);
});
