import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_WMI_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_BYTES = 64 * 1024;
const EXACT_ENV_KEYS = [
  'KIMI_CODE_HOME',
  'PATH',
  'SystemRoot',
  'SystemDrive',
  'windir',
  'TEMP',
  'TMP',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'ComSpec',
  'PATHEXT',
  'OS',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'CommonProgramFiles',
  'CommonProgramFiles(x86)',
];
const WMI_RETURN_REASONS = new Map([
  [0, '成功'],
  [2, '拒绝访问'],
  [3, '权限不足'],
  [8, '未知失败'],
  [9, '路径未找到'],
  [21, '参数无效'],
]);

export class WindowsLaunchError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'WindowsLaunchError';
    this.code = code;
    this.details = details;
  }
}

export function collectLaunchEnv(env = process.env, mode = 'auto') {
  if (mode !== 'auto' && mode !== 'persistent') {
    throw new WindowsLaunchError('invalid-config', `无效的服务初始模式：${mode}`);
  }
  const byLowerName = new Map();
  for (const [key, value] of Object.entries(env || {})) {
    if (typeof value === 'string') byLowerName.set(key.toLowerCase(), [key, value]);
  }
  const picked = new Map();
  for (const [key, value] of byLowerName.values()) {
    if (/^AGENT_KANBAN_/i.test(key) || /^P4/i.test(key)) picked.set(key, value);
  }
  for (const name of EXACT_ENV_KEYS) {
    const entry = byLowerName.get(name.toLowerCase());
    if (entry) picked.set(name, entry[1]);
  }
  picked.set('AGENT_KANBAN_INITIAL_MODE', mode);
  return Object.fromEntries(picked);
}

export function buildLauncherScript(config) {
  const encoded = Buffer.from(JSON.stringify(config), 'utf8').toString('base64');
  return `$ErrorActionPreference = 'Stop'
$config = $null
try {
  $config = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${encoded}')) | ConvertFrom-Json
  foreach ($property in $config.env.PSObject.Properties) {
    [System.Environment]::SetEnvironmentVariable($property.Name, [string]$property.Value, 'Process')
  }
  $env:AGENT_KANBAN_INITIAL_MODE = [string]$config.mode
  $arguments = '"' + ([string]$config.scriptPath).Replace('"', '\\"') + '"'
  Start-Process -FilePath ([string]$config.nodePath) -ArgumentList $arguments -WorkingDirectory ([string]$config.cwd) -WindowStyle Hidden -RedirectStandardError ([string]$config.logFile) | Out-Null
} catch {
  $message = '[kanban-launcher] ' + $_.Exception.Message
  try {
    if ($config -and $config.logFile) {
      [System.IO.File]::WriteAllText([string]$config.logFile, $message + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding -ArgumentList $false))
    }
  } catch { }
  [Console]::Error.Write($message)
  exit 1
}
`;
}

// Windows PowerShell 5.1 的 Invoke-CimMethod 无法封送 -ClientOnly 的 Win32_ProcessStartup 嵌入实例，
// 使用 [wmiclass] 调用同一 Win32_Process.Create 并设置 ShowWindow = 0（SW_HIDE）。
export const WMI_CREATOR_SCRIPT = `$ErrorActionPreference = 'Stop'
try {
  $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
  $startup.ShowWindow = 0
  $result = ([wmiclass]'Win32_Process').Create($env:KANBAN_WMI_LAUNCH_COMMAND, $env:KANBAN_WMI_LAUNCH_CWD, $startup)
  [Console]::Out.Write((@{ returnValue = [int]$result.ReturnValue; processId = [int]$result.ProcessId } | ConvertTo-Json -Compress))
  exit 0
} catch {
  [Console]::Error.Write($_.Exception.Message)
  exit 1
}
`;

export function runPowerShell({ script, env, timeoutMs = DEFAULT_WMI_TIMEOUT_MS, spawnImpl = spawn }) {
  return new Promise((resolve, reject) => {
    const utf8Script = '[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding -ArgumentList $false\n' + script;
    const encoded = Buffer.from(utf8Script, 'utf16le').toString('base64');
    let child;
    try {
      child = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
      });
    } catch (error) {
      reject(new WindowsLaunchError('wmi-spawn', `无法启动本地 PowerShell：${error.message}`, { cause: error.message }));
      return;
    }
    const stdout = [];
    let stderr = '';
    let outputBytes = 0;
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill(); } catch { /* 已退出的进程无需再终止 */ }
      finish(new WindowsLaunchError('wmi-timeout', `WMI 独立启动调用超时（${timeoutMs}ms）`, { timeoutMs }));
    }, timeoutMs);
    child.on('error', (error) => {
      finish(new WindowsLaunchError('wmi-spawn', `无法启动本地 PowerShell：${error.message}`, { cause: error.message }));
    });
    child.stdout.on('data', (chunk) => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) {
        try { child.kill(); } catch { /* ignore */ }
        finish(new WindowsLaunchError('wmi-output', '本地 PowerShell 输出超过大小限制'));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-MAX_OUTPUT_BYTES);
    });
    child.on('close', (code) => {
      const out = Buffer.concat(stdout).toString('utf8').replace(/^\uFEFF/, '').trim();
      if (code !== 0) {
        finish(new WindowsLaunchError('wmi-exit', `本地 PowerShell 异常退出（${code}）：${stderr.trim() || out || '无错误输出'}`, { exitCode: code, stderr: stderr.trim() }));
        return;
      }
      finish(null, { stdout: out, stderr });
    });
  });
}

export async function launchWindowsService({
  nodePath = process.execPath,
  scriptPath,
  cwd = os.tmpdir(),
  logFile,
  mode = 'auto',
  env = process.env,
  timeoutMs = DEFAULT_WMI_TIMEOUT_MS,
} = {}, { runner = runPowerShell } = {}) {
  if (typeof scriptPath !== 'string' || !path.win32.isAbsolute(scriptPath) ||
      typeof logFile !== 'string' || !path.win32.isAbsolute(logFile) ||
      typeof nodePath !== 'string' || !path.win32.isAbsolute(nodePath)) {
    throw new WindowsLaunchError('invalid-config', 'Windows 独立启动需要绝对路径的 nodePath、scriptPath 与 logFile');
  }
  const serviceEnv = collectLaunchEnv(env, mode);
  const launcherScript = buildLauncherScript({ nodePath, scriptPath, cwd, logFile, mode, env: serviceEnv });
  const launcherCommand = 'powershell.exe -NoProfile -NonInteractive -EncodedCommand ' +
    Buffer.from(launcherScript, 'utf16le').toString('base64');
  const result = await runner({
    script: WMI_CREATOR_SCRIPT,
    env: { ...env, KANBAN_WMI_LAUNCH_COMMAND: launcherCommand, KANBAN_WMI_LAUNCH_CWD: cwd },
    timeoutMs,
  });
  let parsed;
  try {
    parsed = JSON.parse(String(result?.stdout ?? '').replace(/^\uFEFF/, '').trim());
  } catch (error) {
    throw new WindowsLaunchError('wmi-output', `本地 PowerShell 返回异常结果：${error.message}`, { stdout: result?.stdout });
  }
  const returnValue = Number(parsed?.returnValue);
  const launcherPid = Number(parsed?.processId) || 0;
  if (!Number.isInteger(returnValue) || returnValue !== 0) {
    const reason = WMI_RETURN_REASONS.get(returnValue) || 'WMI 创建进程失败';
    throw new WindowsLaunchError('wmi-return', `WMI Win32_Process.Create 失败（ReturnValue=${parsed?.returnValue}：${reason}）`, { returnValue: parsed?.returnValue, launcherPid });
  }
  return { returnValue, launcherPid };
}
