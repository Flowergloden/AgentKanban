#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { calculateCost, findModelPrices, loadPriceData } from './prices/lookup-price.mjs';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const defaultFields = [
  'sessionId', 'title', 'titleKind', 'isCustomTitle', 'cwd',
  'createdAt', 'updatedAt', 'lastTurnReason', 'archived',
];
const allowedFields = new Set([...defaultFields, 'lastPrompt']);
const usageFields = {
  uncachedInput: 'inputOther',
  cachedInput: 'inputCacheRead',
  cacheCreationInput: 'inputCacheCreation',
  output: 'output',
};

function usage() {
  return `用法：
  node kimi-sessions.mjs list [--project <路径或项目名>] [--limit 50] [--offset 0]
    [--since <时间>] [--until <时间>] [--include-archived] [--include-last-prompt]
    [--fields <逗号分隔白名单字段>] [--format summary|json|jsonl]
  node kimi-sessions.mjs analyze (--session-id <ID>... | --sessions-file <JSON>)
    [--include-events] [--system-baseline <SYSTEM.md>] [--price-file <JSON>]
    [--format summary|json|jsonl]

公共参数：[--kimi-home <路径，默认 ~/.kimi-code>] [--output <文件>]。`;
}

function parseArgs(argv) {
  const command = argv[0];
  if (!['list', 'analyze'].includes(command)) throw new Error(usage());
  const options = {
    command,
    kimiHome: join(homedir(), '.kimi-code'),
    format: 'summary',
    limit: 50,
    offset: 0,
    sessionIds: [],
    fields: [...defaultFields],
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${arg} 缺少参数值`);
      return argv[++i];
    };
    if (arg === '--kimi-home') options.kimiHome = resolve(value());
    else if (arg === '--project') options.project = value();
    else if (arg === '--since') options.since = parseTime(value(), arg);
    else if (arg === '--until') options.until = parseTime(value(), arg);
    else if (arg === '--limit') options.limit = parseNonNegativeInteger(value(), arg);
    else if (arg === '--offset') options.offset = parseNonNegativeInteger(value(), arg);
    else if (arg === '--include-archived') options.includeArchived = true;
    else if (arg === '--include-last-prompt') options.includeLastPrompt = true;
    else if (arg === '--fields') options.fields = value().split(',').map((x) => x.trim()).filter(Boolean);
    else if (arg === '--format') options.format = value();
    else if (arg === '--output') options.output = resolve(value());
    else if (arg === '--session-id') options.sessionIds.push(value());
    else if (arg === '--session-ids') options.sessionIds.push(...value().split(',').map((x) => x.trim()).filter(Boolean));
    else if (arg === '--sessions-file') options.sessionsFile = resolve(value());
    else if (arg === '--include-events') options.includeEvents = true;
    else if (arg === '--system-baseline') options.systemBaseline = resolve(value());
    else if (arg === '--price-file') options.priceFile = resolve(value());
    else throw new Error(`未知参数：${arg}\n${usage()}`);
  }
  if (!['summary', 'json', 'jsonl'].includes(options.format)) throw new Error(`不支持的格式：${options.format}`);
  for (const field of options.fields) {
    if (!allowedFields.has(field)) throw new Error(`不支持的元数据字段：${field}；可用字段：${[...allowedFields].join(', ')}`);
  }
  if (options.includeLastPrompt && !options.fields.includes('lastPrompt')) options.fields.push('lastPrompt');
  return options;
}

function parseTime(text, flag) {
  const value = /^\d+$/.test(text) ? Number(text) : Date.parse(text);
  if (!Number.isFinite(value)) throw new Error(`${flag} 需要毫秒时间戳或 Date.parse 可识别的时间`);
  return value;
}

function parseNonNegativeInteger(text, flag) {
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${flag} 需要非负整数`);
  return value;
}

function parseJsonl(file, warnings = null) {
  const rows = [];
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    try {
      rows.push({ value: JSON.parse(lines[i]), line: i + 1 });
    } catch (error) {
      if (!warnings) throw new Error(`${file}:${i + 1} 不是合法 JSON：${error.message}`);
      warnings.push(`${file}:${i + 1} 不是合法 JSON，已跳过`);
    }
  }
  return rows;
}

function loadIndex(kimiHome) {
  const indexFile = join(kimiHome, 'session_index.jsonl');
  if (!existsSync(indexFile)) throw new Error(`Kimi 会话索引不存在：${indexFile}`);
  const records = new Map();
  for (const { value } of parseJsonl(indexFile)) records.set(value.sessionId, value);
  return records;
}

function loadState(record) {
  if (!record?.sessionDir) return null;
  const stateFile = join(record.sessionDir, 'state.json');
  if (!existsSync(stateFile)) return null;
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  const agentHome = state.agents?.main?.homedir;
  const wireFile = agentHome
    ? join(agentHome, 'wire.jsonl')
    : join(record.sessionDir, 'agents', 'main', 'wire.jsonl');
  return { record, state, stateFile, wireFile };
}

function normalizedPath(value) {
  let text = String(value || '').replace(/\\/g, '/').replace(/\/+$/, '');
  if (process.platform === 'win32') text = text.toLowerCase();
  return text;
}

function filterProject(sessions, project) {
  if (!project) return sessions;
  const pathLike = isAbsolute(project) || /[/\\]/.test(project) || /^[A-Za-z]:/.test(project);
  if (pathLike) {
    const expected = normalizedPath(resolve(project));
    return sessions.filter(({ state }) => normalizedPath(state.cwd) === expected);
  }
  const expected = project.toLowerCase();
  const cwds = [...new Set(sessions
    .filter(({ state }) => basename(state.cwd || '').toLowerCase() === expected)
    .map(({ state }) => state.cwd))];
  if (cwds.length > 1) {
    throw new Error(`项目名「${project}」对应多个路径，请改用完整路径：\n${cwds.join('\n')}`);
  }
  return sessions.filter(({ state }) => basename(state.cwd || '').toLowerCase() === expected);
}

function listSessions(options) {
  const index = loadIndex(options.kimiHome);
  const warnings = [];
  let sessions = [];
  for (const record of index.values()) {
    if (record.deleted) continue;
    try {
      const loaded = loadState(record);
      if (!loaded) {
        warnings.push(`${record.sessionId} 缺少 state.json，已跳过`);
        continue;
      }
      sessions.push(loaded);
    } catch (error) {
      warnings.push(`${record.sessionId} 的 state.json 无法读取：${error.message}`);
    }
  }
  sessions = filterProject(sessions, options.project);
  sessions = sessions.filter(({ state }) => {
    if (!options.includeArchived && state.archived) return false;
    if (options.since != null && !(state.updatedAt >= options.since)) return false;
    if (options.until != null && !(state.updatedAt <= options.until)) return false;
    return true;
  });
  sessions.sort((a, b) => (b.state.updatedAt || 0) - (a.state.updatedAt || 0)
    || String(a.state.id).localeCompare(String(b.state.id)));
  const totalMatched = sessions.length;
  sessions = sessions.slice(options.offset, options.limit === 0 ? undefined : options.offset + options.limit);
  const rows = sessions.map(({ record, state }) => {
    const values = {
      sessionId: state.id || record.sessionId,
      title: state.title ?? '',
      titleKind: state.titleKind ?? null,
      isCustomTitle: state.isCustomTitle ?? null,
      cwd: state.cwd || record.workDir || '',
      createdAt: state.createdAt ?? null,
      updatedAt: state.updatedAt ?? null,
      lastTurnReason: state.lastTurnReason ?? null,
      archived: state.archived ?? null,
      lastPrompt: state.lastPrompt ?? '',
    };
    return Object.fromEntries(['sessionId', ...options.fields.filter((x) => x !== 'sessionId')]
      .map((field) => [field, values[field]]));
  });
  return {
    schemaVersion: 1,
    command: 'list',
    selection: {
      project: options.project ?? null,
      since: options.since ?? null,
      until: options.until ?? null,
      limit: options.limit,
      offset: options.offset,
      totalMatched,
      returned: rows.length,
    },
    sessions: rows,
    warnings,
  };
}

function toSlash(value) {
  return String(value || '').replace(/\\/g, '/');
}

function projectPath(input, cwd) {
  if (!input || typeof input !== 'string') return '';
  const absolute = isAbsolute(input) ? resolve(input) : resolve(cwd || '.', input);
  const rel = relative(cwd || '.', absolute);
  if (!rel.startsWith('..') && !isAbsolute(rel)) return toSlash(rel || '.');
  return toSlash(absolute);
}

function isKanbanPath(input, cwd) {
  const path = normalizedPath(projectPath(input, cwd));
  return path === 'kanban' || path.startsWith('kanban/');
}

function shellTokens(command) {
  if (typeof command !== 'string' || !command.trim()) return null;
  const tokens = [];
  let current = '';
  let quote = null;
  let started = false;
  const push = () => {
    if (started) tokens.push(current);
    current = '';
    started = false;
  };
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (quote === "'") {
      if (char === "'") quote = null;
      else current += char;
      continue;
    }
    if (quote === '"') {
      if (char === '"') quote = null;
      else if (char === '$' || char === '`') return null;
      else if (char === '\\' && ['"', '\\', '$', '`'].includes(command[i + 1])) current += command[++i];
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === '\\') {
      if (i + 1 >= command.length) return null;
      current += command[++i];
      started = true;
    } else if (char === '\n') return null;
    else if (/[ \t\r]/.test(char)) push();
    else if (/[;&|<>$`*?\[\]{}()~#]/.test(char)) return null;
    else {
      current += char;
      started = true;
    }
  }
  if (quote) return null;
  push();
  return tokens;
}

function shellBasePath(input, cwd) {
  if (!input) return cwd;
  const value = /^\/[A-Za-z]\//.test(input)
    ? `${input[1].toUpperCase()}:${input.slice(2)}`
    : input;
  return isAbsolute(value) ? resolve(value) : resolve(cwd || '.', value);
}

function shellResourcePath(input, cwd, commandCwd) {
  const value = /^\/[A-Za-z]\//.test(input)
    ? `${input[1].toUpperCase()}:${input.slice(2)}`
    : input;
  return projectPath(value, shellBasePath(commandCwd, cwd));
}

function parseSimpleFileRead(tokens, cwd, commandCwd) {
  if (!tokens?.length) return null;
  const [command, ...rest] = tokens;
  let rawPath = null;
  if (command === 'cat') {
    const paths = rest[0] === '--' ? rest.slice(1) : rest;
    if (paths.length === 1 && !paths[0].startsWith('-')) rawPath = paths[0];
  } else if (command === 'head' || command === 'tail') {
    let index = 0;
    while (index < rest.length) {
      if (rest[index] === '-n' && /^\d+$/.test(rest[index + 1] || '')) index += 2;
      else if (/^-\d+$/.test(rest[index]) || /^--lines=\d+$/.test(rest[index])) index++;
      else if (rest[index] === '--') {
        index++;
        break;
      } else break;
    }
    const paths = rest.slice(index);
    if (paths.length === 1 && !paths[0].startsWith('-')) rawPath = paths[0];
  } else if (command === 'sed' && ['-n', '--quiet', '--silent'].includes(rest[0])) {
    const parts = rest.slice(1);
    if (parts.length === 2 && !parts[1].startsWith('-')) rawPath = parts[1];
  }
  if (!rawPath) return null;
  return { type: 'file-read', path: shellResourcePath(rawPath, cwd, commandCwd) };
}

function parseSimpleThreadApi(tokens) {
  if (tokens?.[0] !== 'curl') return null;
  const urls = tokens.slice(1).filter((token) => /^https?:\/\//i.test(token));
  if (urls.length !== 1 || !/^https?:\/\/[^\s]+\/api\/threads(?:[/?]|$)/i.test(urls[0])) return null;
  return { type: 'thread-api', url: urls[0] };
}

function bashOperation(args, cwd) {
  const tokens = shellTokens(args?.command);
  const operation = parseSimpleFileRead(tokens, cwd, args?.cwd) || parseSimpleThreadApi(tokens);
  if (!operation) return { classification: 'unknown', operation: null };
  if (operation.type === 'thread-api') return { classification: 'yes', operation };
  return {
    classification: isKanbanPath(operation.path, cwd) ? 'yes' : 'no',
    operation,
  };
}

function operationSummary(operation, failed) {
  if (!operation) return null;
  const prefix = failed ? '尝试' : '';
  const suffix = failed ? '，调用失败' : '';
  if (operation.type === 'file-read') return `${prefix}读取 ${operation.path}${suffix}`;
  if (operation.type === 'thread-api') return `${prefix}调用线程 API ${operation.url}${suffix}`;
  return null;
}

function kanbanClassification(name, args, cwd) {
  if (/^kanban:/i.test(name) || /^mcp__[^_]*kanban/i.test(name)) return 'yes';
  if (name === 'Skill' && String(args?.skill || '').startsWith('kanban:')) return 'yes';
  if (['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(name) && isKanbanPath(args?.path, cwd)) return 'yes';
  if (name === 'Bash') return 'unknown';
  return 'no';
}

function redactText(value, maxLength = 1000) {
  let text = String(value ?? '');
  text = text.replace(/\b(api[_-]?key|password|secret|token)(\s*[:=]\s*)("?)[^\s"']+\3/gi, '$1$2[redacted]');
  if (text.length > maxLength) text = `${text.slice(0, maxLength)}…[截断]`;
  return text;
}

function summarizeOutput(result) {
  if (result == null) return null;
  const output = result.output ?? result;
  if (typeof output === 'string') return redactText(output);
  try {
    return redactText(JSON.stringify(output));
  } catch {
    return '[无法序列化结果]';
  }
}

function toolSummary(name, args, failed) {
  const prefix = failed ? '尝试' : '';
  const suffix = failed ? '，调用失败' : '';
  if (name === 'Read') return `${prefix}读取 ${args?.path || '未指明文件'}${suffix}`;
  if (name === 'Glob') return `${prefix}按 ${args?.pattern || '未指明模式'} 搜索文件${suffix}`;
  if (name === 'Grep') return `${prefix}搜索内容 ${args?.pattern || '未指明模式'}${suffix}`;
  if (name === 'Bash') return `${prefix}执行 shell 命令${suffix}`;
  if (name === 'Write') return `${prefix}写入 ${args?.path || '未指明文件'}${suffix}`;
  if (name === 'Edit') return `${prefix}编辑 ${args?.path || '未指明文件'}${suffix}`;
  return `${prefix}调用 ${name}${suffix}`;
}

function sanitizeArgs(name, args) {
  if (!args || typeof args !== 'object') return args ?? null;
  if (name === 'Write') return { ...args, content: `[内容 ${String(args.content ?? '').length} 字符]` };
  if (name === 'Edit') return {
    ...args,
    old_string: `[旧内容 ${String(args.old_string ?? '').length} 字符]`,
    new_string: `[新内容 ${String(args.new_string ?? '').length} 字符]`,
  };
  try {
    return JSON.parse(redactText(JSON.stringify(args), 4000));
  } catch {
    return { summary: redactText(args, 4000) };
  }
}

function promptText(row) {
  const origin = row.origin || {};
  const display = origin.clientMetadata?.display_text;
  if (typeof display === 'string') return redactText(display, 4000);
  if (origin.kind === 'skill_activation') return redactText(origin.skillArgs || origin.skillName || '', 4000);
  if (Array.isArray(row.input)) {
    return redactText(row.input.filter((part) => part?.type === 'text').map((part) => part.text).join('\n'), 4000);
  }
  return redactText(row.input || '', 4000);
}

function normalizeSystemPrompt(text) {
  return String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

function extractKanbanPrompt(systemPrompt) {
  const marker = /<!--\s*From:\s*plugin kanban\s*-->/i.exec(systemPrompt || '');
  if (!marker) return null;
  const start = marker.index + marker[0].length;
  const remainder = systemPrompt.slice(start);
  const next = /<!--\s*From:\s*plugin\s+(?!kanban\b)/i.exec(remainder);
  return normalizeSystemPrompt(next ? remainder.slice(0, next.index) : remainder);
}

function sumUsage(records) {
  const result = { fieldCoverage: {} };
  for (const [outputField, inputField] of Object.entries(usageFields)) {
    const complete = records.filter((row) => Number.isFinite(row.usage?.[inputField])).length;
    result.fieldCoverage[inputField] = { complete, total: records.length };
    result[outputField] = records.length > 0 && complete === records.length
      ? records.reduce((sum, row) => sum + row.usage[inputField], 0)
      : null;
  }
  const denominator = result.uncachedInput != null && result.cachedInput != null
    ? result.uncachedInput + result.cachedInput
    : null;
  result.cacheHitRate = denominator > 0 ? {
    value: result.cachedInput / denominator,
    numerator: result.cachedInput,
    denominator,
  } : null;
  return result;
}

function priceForModel(priceData, model, tokens) {
  if (!priceData || !model) return { status: 'missing_price_data_or_model', usd: null };
  let matches = findModelPrices(priceData, [model]);
  if (matches.length === 0 && model.includes('/')) matches = findModelPrices(priceData, [model.split('/').pop()]);
  if (matches.length === 0) return { status: 'not_found', usd: null };
  if (matches.length > 1) return { status: 'ambiguous', usd: null, candidates: matches.map((m) => `${m.pid}/${m.mid}`) };
  const match = matches[0];
  if (match.cost?.tiers) return { status: 'tiered_price_requires_review', usd: null, model: `${match.pid}/${match.mid}` };
  if (tokens.uncachedInput == null || tokens.cachedInput == null || tokens.output == null) {
    return { status: 'incomplete_tokens', usd: null, model: `${match.pid}/${match.mid}` };
  }
  const prices = [match.cost?.input, match.cost?.cache_read, match.cost?.output];
  if (!prices.every(Number.isFinite)) return { status: 'missing_token_price', usd: null, model: `${match.pid}/${match.mid}` };
  return {
    status: 'estimated',
    model: `${match.pid}/${match.mid}`,
    usd: calculateCost(match, {
      uncached: tokens.uncachedInput,
      cached: tokens.cachedInput,
      output: tokens.output,
    }),
    priceBasis: `models.dev 刊例价（抓取日期 ${priceData.fetched_at}）`,
  };
}

function collectReviewCandidates(events, turns, cwd) {
  const candidates = [];
  let threadReadCandidateCount = 0;
  for (const call of events) {
    const reasons = [];
    const command = call.name === 'Bash' ? String(call.args?.command || '') : '';
    if (call.name === 'Bash' && !call.staticOperation) {
      reasons.push('Bash 功能、意图与实际操作目标需语义复核');
      if (/thread\.md/i.test(command)) {
        reasons.push('可能读取线程文档，需确认正文、文档路径与项目归属');
        threadReadCandidateCount++;
      }
    }
    if (call.name === 'Grep' && call.args?.output_mode === 'content') {
      const target = projectPath(call.args?.path, cwd);
      if (!/^kanban\/threads\/[^/]+\/thread\.md$/.test(target)
        && (/kanban[\\/]threads/i.test(String(call.args?.path || '')) || /thread\.md/i.test(String(call.args?.glob || '')))) {
        reasons.push('Grep 返回正文，但目标不是明确的单个线程文档');
        threadReadCandidateCount++;
      }
    }
    if (reasons.length === 0) continue;
    const turn = turns.find((item) => String(item.turnId) === String(call.turnId));
    candidates.push({
      sourceRef: call.sourceRef,
      contextRef: turn?.sourceRef || null,
      turnId: call.turnId,
      toolCallId: call.toolCallId,
      name: call.name,
      args: call.args,
      result: call.result,
      isError: call.isError,
      reasons,
    });
  }
  return { candidates, threadReadCandidateCount };
}

function analyzeSession(loaded, options, baselines) {
  const { record, state, wireFile } = loaded;
  const warnings = [];
  const rows = parseJsonl(wireFile, warnings);
  const calls = new Map();
  const events = [];
  const steps = new Map();
  const usageRecords = [];
  const turns = [];
  const turnKinds = new Map();
  const threadDocuments = {};
  const models = new Set();
  let userTurns = 0;
  let skillTurns = 0;
  let taskTurns = 0;
  let otherTurns = 0;
  let unattributedCompletedTurns = 0;
  let injectedPrompt = null;
  let activeTurnMs = 0;
  let completedTurns = 0;
  let toolMs = 0;
  let timedTools = 0;
  let kanbanToolMs = 0;
  let timedKanbanTools = 0;
  let toolErrors = 0;
  let kanbanTools = 0;
  let kanbanToolErrors = 0;
  let ambiguousToolCalls = 0;

  for (const { value: row, line } of rows) {
    const sourceRef = `${state.id || record.sessionId}:wire.jsonl:${line}`;
    if (row.type === 'turn.prompt') {
      const originKind = row.origin?.kind ?? null;
      if (originKind === 'user') userTurns++;
      else if (originKind === 'skill_activation') skillTurns++;
      else if (originKind === 'task') taskTurns++;
      else otherTurns++;
      if (row.turnId != null) turnKinds.set(String(row.turnId), originKind);
      turns.push({
        turnId: row.turnId ?? null,
        time: row.time ?? null,
        originKind,
        skillName: row.origin?.skillName ?? null,
        prompt: promptText(row),
        sourceRef,
      });
    } else if (row.type === 'profile.bind') {
      injectedPrompt = row.systemPrompt ?? injectedPrompt;
    } else if (row.type === 'usage.record') {
      usageRecords.push(row);
      if (row.model) models.add(row.model);
    } else if (row.type === 'llm.request') {
      if (row.modelAlias || row.model) models.add(row.modelAlias || row.model);
    } else if (row.type === 'prompt.completed' && Number.isFinite(row.durationMs)) {
      const originKind = turnKinds.get(String(row.turnId));
      if (originKind === 'user' || originKind === 'skill_activation') {
        activeTurnMs += row.durationMs;
        completedTurns++;
      } else if (originKind == null) unattributedCompletedTurns++;
    } else if (row.type !== 'context.append_loop_event') {
      continue;
    }

    const event = row.event;
    if (!event) continue;
    if (event.type === 'step.begin') {
      const key = `${event.turnId}:${event.step}`;
      if (!steps.has(key)) steps.set(key, []);
      steps.get(key).push({
        turnId: event.turnId ?? null,
        step: event.step,
        begin: row.time,
        end: null,
        finishReason: null,
        sourceRef,
      });
    } else if (event.type === 'step.end') {
      const key = `${event.turnId}:${event.step}`;
      if (!steps.has(key)) steps.set(key, []);
      const attempts = steps.get(key);
      let attempt = [...attempts].reverse().find((item) => item.end == null);
      if (!attempt) {
        attempt = {
          turnId: event.turnId ?? null,
          step: event.step,
          begin: null,
          end: null,
          finishReason: null,
          sourceRef,
        };
        attempts.push(attempt);
      }
      attempt.end = row.time;
      attempt.finishReason = event.finishReason ?? null;
    } else if (event.type === 'tool.call') {
      const bash = event.name === 'Bash' ? bashOperation(event.args, state.cwd) : null;
      const classification = bash?.classification || kanbanClassification(event.name, event.args, state.cwd);
      if (classification === 'yes') kanbanTools++;
      if (classification === 'unknown') ambiguousToolCalls++;
      const toolEvent = {
        toolCallId: event.toolCallId,
        turnId: event.turnId ?? null,
        time: row.time ?? null,
        name: event.name,
        args: sanitizeArgs(event.name, event.args),
        kanbanClassification: classification,
        staticOperation: bash?.operation || null,
        sourceRef,
        functionSummary: bash
          ? operationSummary(bash.operation, false)
          : toolSummary(event.name, event.args, false),
        result: null,
        durationMs: null,
        isError: null,
      };
      calls.set(event.toolCallId, toolEvent);
      events.push(toolEvent);
    } else if (event.type === 'tool.result') {
      const call = calls.get(event.toolCallId);
      if (!call) {
        warnings.push(`${sourceRef} 的工具结果找不到对应调用 ${event.toolCallId}`);
        continue;
      }
      const result = event.result || {};
      const failed = result.isError === true;
      call.isError = failed;
      call.result = summarizeOutput(result);
      call.functionSummary = call.name === 'Bash'
        ? operationSummary(call.staticOperation, failed)
        : toolSummary(call.name, call.args, failed);
      if (Number.isFinite(result.durationMs)) {
        call.durationMs = result.durationMs;
        toolMs += result.durationMs;
        timedTools++;
        if (call.kanbanClassification === 'yes') {
          kanbanToolMs += result.durationMs;
          timedKanbanTools++;
        }
      }
      if (failed) {
        toolErrors++;
        if (call.kanbanClassification === 'yes') kanbanToolErrors++;
      }
      if (!failed) {
        let readPath = null;
        if (call.name === 'Read') readPath = projectPath(call.args?.path, state.cwd);
        else if (call.name === 'Grep' && call.args?.output_mode === 'content'
          && result.output != null && String(result.output).length > 0) {
          readPath = projectPath(call.args?.path, state.cwd);
        } else if (call.staticOperation?.type === 'file-read'
          && result.output != null && String(result.output).length > 0) {
          readPath = call.staticOperation.path;
        }
        if (readPath && /^kanban\/threads\/[^/]+\/thread\.md$/.test(readPath)) {
          threadDocuments[readPath] = (threadDocuments[readPath] || 0) + 1;
        }
      }
    }
  }

  const stepAttempts = [...steps.values()].flat();
  const completeSteps = stepAttempts.filter((step) => Number.isFinite(step.begin) && Number.isFinite(step.end));
  const repeatedSteps = [...steps.values()].filter((attempts) => attempts.length > 1);
  const review = collectReviewCandidates(events, turns, state.cwd);
  const modelMs = completeSteps.length > 0
    ? completeSteps.reduce((sum, step) => sum + Math.max(0, step.end - step.begin), 0)
    : null;
  const tokens = sumUsage(usageRecords);
  const costs = [];
  if (usageRecords.length > 0) {
    const byModel = new Map();
    for (const row of usageRecords) {
      const key = row.model || '';
      if (!byModel.has(key)) byModel.set(key, []);
      byModel.get(key).push(row);
    }
    for (const [model, recordsForModel] of byModel) {
      costs.push({ recordedModel: model || null, ...priceForModel(baselines.priceData, model, sumUsage(recordsForModel)) });
    }
  }

  let pluginVersion = '';
  let pluginVersionNote = null;
  const injectedKanban = extractKanbanPrompt(injectedPrompt || '');
  if (!injectedKanban) pluginVersionNote = '无法从 profile.bind.systemPrompt 可靠提取 kanban 插件正文';
  else if (!baselines.systemPrompt) pluginVersionNote = '未取得当前 SYSTEM.md 基准';
  else if (injectedKanban !== baselines.systemPrompt) pluginVersion = '旧版';

  const run = {
    sessionId: state.id || record.sessionId,
    title: state.title ?? '',
    titleKind: state.titleKind ?? null,
    cwd: state.cwd || record.workDir || '',
    createdAt: state.createdAt ?? null,
    updatedAt: state.updatedAt ?? null,
    lastTurnReason: state.lastTurnReason ?? null,
    archived: state.archived ?? null,
    sourceRef: wireFile,
    models: [...models],
    pluginVersion,
    pluginVersionNote,
    turnCount: turns.length,
    interactiveTurnCount: userTurns + skillTurns,
    turnCounts: {
      total: turns.length,
      user: userTurns,
      skillActivation: skillTurns,
      task: taskTurns,
      other: otherTurns,
    },
    turns,
    tools: {
      count: events.length,
      errors: toolErrors,
      missingResults: events.filter((event) => event.isError === null).length,
      kanbanConfirmedCount: kanbanTools,
      kanbanUnresolvedCount: ambiguousToolCalls,
      kanbanConfirmedErrors: kanbanToolErrors,
      durationMs: timedTools > 0 ? toolMs : null,
      durationCoverage: { timed: timedTools, total: events.length },
      kanbanConfirmedDurationMs: timedKanbanTools > 0 ? kanbanToolMs : null,
      kanbanConfirmedDurationCoverage: { timed: timedKanbanTools, total: kanbanTools },
    },
    timing: {
      sessionSpanMs: Number.isFinite(state.createdAt) && Number.isFinite(state.updatedAt)
        ? Math.max(0, state.updatedAt - state.createdAt)
        : null,
      activeTurnMs: completedTurns > 0 ? activeTurnMs : null,
      activeTurnCoverage: {
        timed: completedTurns,
        total: userTurns + skillTurns,
        unattributedCompletedTurns,
      },
      modelMs,
      modelCoverage: { timed: completeSteps.length, total: stepAttempts.length },
      repeatedStepAttemptCount: stepAttempts.length - steps.size,
      kanbanModelMs: null,
    },
    repeatedSteps: repeatedSteps.map((attempts) => ({
      turnId: attempts[0].turnId,
      step: attempts[0].step,
      attemptCount: attempts.length,
      attempts,
    })),
    tokens: {
      ...tokens,
      usageRecordCount: usageRecords.length,
    },
    costs,
    threadDocuments: {
      confirmed: threadDocuments,
      unresolvedReadCandidateCount: review.threadReadCandidateCount,
    },
    reviewCandidateCount: review.candidates.length,
    reviewCandidates: review.candidates,
    reviewRequired: {
      activeThreads: '需根据线程读取与切换证据复核，不把文档读取当作激活',
      kanbanModelMs: '无明确用途标记时不静态归并混合模型调用',
      documentInducedExplorations: '需根据目标、依赖与相邻事件进行因果复核',
      goalDriftCorrections: '需用户纠正与文档问题之间的明确因果证据',
      toolIntents: '功能总结可由模板生成，意图仍需结合任务复核',
      quality: '任务成功、规则合规和结果正确性不由静态脚本判定',
    },
    warnings,
  };
  if (options.includeEvents) run.toolEvents = events;
  return run;
}

function aggregateRuns(runs) {
  const valid = runs.filter((run) => !run.error);
  const completeTokenRuns = valid.filter((run) => run.tokens.uncachedInput != null && run.tokens.cachedInput != null);
  const uncached = completeTokenRuns.reduce((sum, run) => sum + run.tokens.uncachedInput, 0);
  const cached = completeTokenRuns.reduce((sum, run) => sum + run.tokens.cachedInput, 0);
  const outputRuns = valid.filter((run) => run.tokens.output != null);
  const estimatedCosts = valid.flatMap((run) => run.costs.filter((cost) => cost.status === 'estimated'));
  return {
    runCount: valid.length,
    errorCount: runs.length - valid.length,
    tools: valid.reduce((sum, run) => sum + run.tools.count, 0),
    toolErrors: valid.reduce((sum, run) => sum + run.tools.errors, 0),
    kanbanConfirmedCount: valid.reduce((sum, run) => sum + run.tools.kanbanConfirmedCount, 0),
    kanbanUnresolvedCount: valid.reduce((sum, run) => sum + run.tools.kanbanUnresolvedCount, 0),
    kanbanConfirmedErrors: valid.reduce((sum, run) => sum + run.tools.kanbanConfirmedErrors, 0),
    reviewCandidates: valid.reduce((sum, run) => sum + run.reviewCandidateCount, 0),
    uncachedInput: completeTokenRuns.length > 0 ? uncached : null,
    cachedInput: completeTokenRuns.length > 0 ? cached : null,
    output: outputRuns.length > 0 ? outputRuns.reduce((sum, run) => sum + run.tokens.output, 0) : null,
    tokenCoverage: { complete: completeTokenRuns.length, total: valid.length },
    cacheHitRate: uncached + cached > 0 ? {
      value: cached / (uncached + cached),
      numerator: cached,
      denominator: uncached + cached,
      coverage: { complete: completeTokenRuns.length, total: valid.length },
    } : null,
    estimatedCostUsd: estimatedCosts.length > 0
      ? estimatedCosts.reduce((sum, cost) => sum + cost.usd, 0)
      : null,
    estimatedCostCoverage: {
      estimates: estimatedCosts.length,
      recordedModels: valid.reduce((sum, run) => sum + run.costs.length, 0),
    },
  };
}

function readSessionIds(options) {
  const ids = [...options.sessionIds];
  if (options.sessionsFile) {
    const data = JSON.parse(readFileSync(options.sessionsFile, 'utf8'));
    const fromFile = Array.isArray(data) ? data : data.sessionIds;
    if (!Array.isArray(fromFile) || !fromFile.every((id) => typeof id === 'string' && id)) {
      throw new Error('--sessions-file 需要字符串数组或 {"sessionIds":[...]}');
    }
    ids.push(...fromFile);
  }
  return [...new Set(ids)];
}

function analyzeSessions(options) {
  const sessionIds = readSessionIds(options);
  if (sessionIds.length === 0) throw new Error(`analyze 需要至少一个 --session-id 或 --sessions-file\n${usage()}`);
  const index = loadIndex(options.kimiHome);
  const baselineFile = options.systemBaseline || resolve('viewer/SYSTEM.md');
  const priceFile = options.priceFile || join(scriptDir, 'prices', 'model-prices.json');
  const baselines = {
    systemPrompt: existsSync(baselineFile) ? normalizeSystemPrompt(readFileSync(baselineFile, 'utf8')) : null,
    priceData: existsSync(priceFile) ? loadPriceData(priceFile) : null,
  };
  const runs = sessionIds.map((sessionId) => {
    const record = index.get(sessionId);
    if (!record) return { sessionId, error: '会话 ID 不在索引中' };
    if (record.deleted) return { sessionId, error: '会话已标记删除' };
    try {
      const loaded = loadState(record);
      if (!loaded) return { sessionId, error: '缺少 state.json' };
      if (options.project) {
        const matches = filterProject([loaded], options.project);
        if (matches.length === 0) return { sessionId, error: `会话项目与 ${options.project} 不匹配` };
      }
      if (!existsSync(loaded.wireFile)) return { sessionId, error: `缺少 wire.jsonl：${loaded.wireFile}` };
      return analyzeSession(loaded, options, baselines);
    } catch (error) {
      return { sessionId, error: error.message };
    }
  });
  return {
    schemaVersion: 1,
    command: 'analyze',
    selection: {
      sessionIds,
      requested: sessionIds.length,
      analyzed: runs.filter((run) => !run.error).length,
      failed: runs.filter((run) => run.error).length,
      systemBaseline: baselines.systemPrompt ? baselineFile : null,
      priceFile: baselines.priceData ? priceFile : null,
      priceFetchedAt: baselines.priceData?.fetched_at ?? null,
    },
    runs,
    summary: aggregateRuns(runs),
  };
}

function renderSummary(result) {
  if (result.command === 'list') {
    const lines = [`匹配 ${result.selection.totalMatched} 个会话，返回 ${result.sessions.length} 个。`];
    for (const session of result.sessions) {
      const time = session.updatedAt ? new Date(session.updatedAt).toISOString() : '-';
      lines.push(`${session.sessionId}\t${time}\t${session.title || '[无标题]'}`);
    }
    for (const warning of result.warnings) lines.push(`警告：${warning}`);
    return `${lines.join('\n')}\n`;
  }
  const lines = [`静态分析完成：${result.selection.analyzed}/${result.selection.requested}，失败 ${result.selection.failed}。`];
  for (const run of result.runs) {
    if (run.error) {
      lines.push(`${run.sessionId}\t错误：${run.error}`);
      continue;
    }
    const cache = run.tokens.cacheHitRate ? `${(run.tokens.cacheHitRate.value * 100).toFixed(2)}%` : '缺失';
    lines.push(`${run.sessionId}\t${run.title || '[无标题]'}\t工具 ${run.tools.count}/${run.tools.errors} 错误\ttoken ${run.tokens.uncachedInput ?? '-'}/${run.tokens.cachedInput ?? '-'}/${run.tokens.output ?? '-'}\t缓存 ${cache}\t模型耗时 ${run.timing.modelMs ?? '-'}ms`);
  }
  return `${lines.join('\n')}\n`;
}

function emit(result, options) {
  let output;
  if (options.format === 'json') output = `${JSON.stringify(result, null, 2)}\n`;
  else if (options.format === 'jsonl') {
    const rows = result.command === 'list' ? result.sessions : result.runs;
    output = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  } else output = renderSummary(result);
  if (options.output) {
    mkdirSync(dirname(options.output), { recursive: true });
    writeFileSync(options.output, output, 'utf8');
    console.log(options.output);
  } else {
    process.stdout.write(output);
  }
}

export function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const result = options.command === 'list' ? listSessions(options) : analyzeSessions(options);
  emit(result, options);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(`错误：${error.message}`);
    process.exitCode = 1;
  }
}
