import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const script = fileURLToPath(new URL('../kimi-sessions.mjs', import.meta.url));

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'kimi-sessions-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const home = path.join(root, '.kimi-code');
  await mkdir(path.join(home, 'sessions'), { recursive: true });
  await writeFile(path.join(home, 'session_index.jsonl'), '');
  const baseline = path.join(root, 'SYSTEM.md');
  await writeFile(baseline, '\uFEFF# 线程看板\r\n\r\n保持校准。\r\n');
  const priceFile = path.join(root, 'prices.json');
  await writeFile(priceFile, JSON.stringify({
    fetched_at: '2026-01-02',
    source: 'models.dev',
    unit: 'USD/1M tokens',
    providers: {
      test: {
        name: 'Test',
        models: {
          model: {
            name: 'Synthetic Model',
            cost: { input: 1, cache_read: 0.5, cache_write: 2, output: 2 },
          },
        },
      },
    },
  }));
  return { root, home, baseline, priceFile };
}

function wireRows({ baseline = '# 线程看板\n\n保持校准。', skillName = null } = {}) {
  const origin = skillName
    ? { kind: 'skill_activation', skillName, clientMetadata: { display_text: `${skillName} 合成任务` } }
    : { kind: 'user', clientMetadata: { display_text: '合成实现任务' } };
  return [
    {
      type: 'turn.prompt', time: 100, turnId: 0, origin,
      input: [{ type: 'text', text: '合成实现任务' }],
    },
    {
      type: 'profile.bind', time: 101,
      systemPrompt: `前缀\n<!-- From: plugin kanban -->\n${baseline}\n<!-- From: plugin other -->\n其他`,
    },
    { type: 'llm.request', time: 102, model: 'model', modelAlias: 'test/model' },
    { type: 'context.append_loop_event', time: 110, event: { type: 'step.begin', turnId: 0, step: 1 } },
    {
      type: 'context.append_loop_event', time: 120,
      event: {
        type: 'tool.call', turnId: 0, toolCallId: 'read-1', name: 'Read',
        args: { path: '/work/ProjectA/kanban/threads/0001-synthetic/thread.md' },
      },
    },
    {
      type: 'context.append_loop_event', time: 130,
      event: {
        type: 'tool.result', toolCallId: 'read-1',
        result: { output: '合成线程正文', durationMs: 25 },
      },
    },
    {
      type: 'context.append_loop_event', time: 140,
      event: {
        type: 'tool.call', turnId: 0, toolCallId: 'bash-1', name: 'Bash',
        args: { command: 'node synthetic.mjs' },
      },
    },
    {
      type: 'context.append_loop_event', time: 150,
      event: {
        type: 'tool.result', toolCallId: 'bash-1',
        result: { output: '合成失败', durationMs: 5, isError: true },
      },
    },
    {
      type: 'context.append_loop_event', time: 710,
      event: { type: 'step.end', turnId: 0, step: 1 },
    },
    {
      type: 'usage.record', time: 711, model: 'test/model', usageScope: 'turn',
      usage: { inputOther: 100, inputCacheRead: 300, inputCacheCreation: 50, output: 20 },
    },
    { type: 'prompt.completed', time: 800, turnId: 0, durationMs: 700 },
  ];
}

async function addSession(home, {
  id, title, project = '/work/ProjectA', updatedAt, createdAt = 100,
  lastPrompt = '合成最后输入', skillName = null, injectedBaseline, additionalRows = [],
}) {
  const sessionDir = path.join(home, 'sessions', 'workspace', id);
  const agentHome = path.join(sessionDir, 'agents', 'main');
  await mkdir(agentHome, { recursive: true });
  const state = {
    id,
    version: 2,
    cwd: project,
    archived: false,
    agents: { main: { homedir: agentHome, type: 'main' } },
    title,
    titleKind: 'generated',
    lastPrompt,
    createdAt,
    updatedAt,
    lastTurnReason: 'completed',
    isCustomTitle: false,
  };
  await writeFile(path.join(sessionDir, 'state.json'), JSON.stringify(state));
  const rows = [...wireRows({ skillName, baseline: injectedBaseline }), ...additionalRows];
  await writeFile(path.join(agentHome, 'wire.jsonl'), `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);
  await appendFile(path.join(home, 'session_index.jsonl'), `${JSON.stringify({ sessionId: id, sessionDir, workDir: project })}\n`);
}

async function runJson(args) {
  const { stdout } = await exec(process.execPath, [script, ...args, '--format', 'json']);
  return JSON.parse(stdout);
}

test('list 按项目和更新时间返回元数据，不按具体技能过滤', async (t) => {
  const h = await fixture(t);
  await addSession(h.home, { id: 'session_a', title: '实现任务', updatedAt: 1000 });
  await addSession(h.home, {
    id: 'session_b', title: '探索任务', updatedAt: 2000, skillName: 'openspec-explore',
  });
  await addSession(h.home, {
    id: 'session_c', title: '其他项目', project: '/work/ProjectB', updatedAt: 3000,
  });

  const listed = await runJson(['list', '--kimi-home', h.home, '--project', 'ProjectA', '--include-last-prompt']);
  assert.deepEqual(listed.sessions.map((session) => session.sessionId), ['session_b', 'session_a']);
  assert.equal(listed.selection.totalMatched, 2);
  assert.equal(listed.sessions[0].title, '探索任务');
  assert.equal(listed.sessions[0].lastPrompt, '合成最后输入');

  const paged = await runJson([
    'list', '--kimi-home', h.home, '--project', 'ProjectA', '--limit', '1', '--offset', '1',
  ]);
  assert.deepEqual(paged.sessions.map((session) => session.sessionId), ['session_a']);
  assert.equal('lastPrompt' in paged.sessions[0], false);
});

test('analyze 从指定 ID 单遍派生指标、事件和费用', async (t) => {
  const h = await fixture(t);
  await addSession(h.home, { id: 'session_a', title: '实现任务', updatedAt: 1100 });

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--session-id', 'session_a',
    '--system-baseline', h.baseline, '--price-file', h.priceFile, '--include-events',
  ]);
  const run = result.runs[0];
  assert.equal(result.selection.analyzed, 1);
  assert.equal(run.pluginVersion, '');
  assert.deepEqual(run.models, ['test/model']);
  assert.equal(run.turnCount, 1);
  assert.equal(run.turns[0].prompt, '合成实现任务');
  assert.equal(run.tools.count, 2);
  assert.equal(run.tools.errors, 1);
  assert.equal(run.tools.kanbanConfirmedCount, 1);
  assert.equal(run.tools.kanbanConfirmedErrors, 0);
  assert.equal(run.tools.kanbanUnresolvedCount, 1);
  assert.equal(run.tools.durationMs, 30);
  assert.equal(run.tools.kanbanConfirmedDurationMs, 25);
  assert.deepEqual(run.threadDocuments, {
    confirmed: { 'kanban/threads/0001-synthetic/thread.md': 1 },
    unresolvedReadCandidateCount: 0,
  });
  assert.equal(run.reviewCandidateCount, 1);
  assert.equal(run.reviewCandidates[0].functionSummary, undefined);
  assert.equal(run.toolEvents[1].functionSummary, null);
  assert.equal(run.timing.sessionSpanMs, 1000);
  assert.equal(run.timing.activeTurnMs, 700);
  assert.equal(run.timing.modelMs, 600);
  assert.deepEqual(run.timing.modelCoverage, { timed: 1, total: 1 });
  assert.equal(run.tokens.uncachedInput, 100);
  assert.equal(run.tokens.cachedInput, 300);
  assert.equal(run.tokens.cacheCreationInput, 50);
  assert.equal(run.tokens.output, 20);
  assert.equal(run.tokens.cacheHitRate.value, 0.75);
  assert.equal(run.tokens.cacheHitRate.denominator, 400);
  assert.equal(run.costs[0].status, 'estimated');
  assert.ok(Math.abs(run.costs[0].usd - 0.00029) < 1e-12);
  assert.equal(run.toolEvents.length, 2);
  assert.equal(run.toolEvents[0].functionSummary, '读取 /work/ProjectA/kanban/threads/0001-synthetic/thread.md');
  assert.equal(run.toolEvents[1].isError, true);
  assert.match(run.toolEvents[0].sourceRef, /^session_a:wire\.jsonl:\d+$/);
  assert.equal(result.summary.cacheHitRate.value, 0.75);
  assert.equal(result.summary.estimatedCostUsd, 0.00029);
});

test('analyze 保留显式选择的混合技能会话并标识不同插件正文', async (t) => {
  const h = await fixture(t);
  await addSession(h.home, {
    id: 'session_b', title: '混合会话', updatedAt: 2000,
    skillName: 'openspec-explore', injectedBaseline: '# 不同的旧正文',
  });

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--session-id', 'session_b',
    '--system-baseline', h.baseline, '--price-file', h.priceFile,
  ]);
  assert.equal(result.selection.analyzed, 1);
  assert.equal(result.runs[0].pluginVersion, '旧版');
  assert.equal(result.runs[0].turns[0].skillName, 'openspec-explore');
});

test('sessions-file 保留选择顺序并显式报告无效 ID', async (t) => {
  const h = await fixture(t);
  await addSession(h.home, { id: 'session_a', title: '实现任务', updatedAt: 1000 });
  const idsFile = path.join(h.root, 'ids.json');
  await writeFile(idsFile, JSON.stringify({ sessionIds: ['session_a', 'session_missing'] }));

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--sessions-file', idsFile,
    '--system-baseline', h.baseline, '--price-file', h.priceFile,
  ]);
  assert.deepEqual(result.selection.sessionIds, ['session_a', 'session_missing']);
  assert.equal(result.selection.analyzed, 1);
  assert.equal(result.selection.failed, 1);
  assert.equal(result.runs[1].sessionId, 'session_missing');
  assert.match(result.runs[1].error, /不在索引中/);
});

test('价格 helper 保持原 CLI 计算口径', async () => {
  const { calculateCost, findModelPrices } = await import('../prices/lookup-price.mjs');
  const data = JSON.parse(await readFile(new URL('../prices/model-prices.json', import.meta.url), 'utf8'));
  const matches = findModelPrices(data, ['deepseek']);
  assert.ok(matches.length > 0);
  const model = { cost: { input: 1, cache_read: 0.5, output: 2 } };
  assert.equal(calculateCost(model, { uncached: 100, cached: 300, output: 20 }), 0.00029);
});


function toolPair(toolCallId, name, args, output, time) {
  return [
    {
      type: 'context.append_loop_event', time,
      event: { type: 'tool.call', turnId: 0, toolCallId, name, args },
    },
    {
      type: 'context.append_loop_event', time: time + 1,
      event: { type: 'tool.result', toolCallId, result: { output, durationMs: 5 } },
    },
  ];
}

test('仅确定性 shell 与线程 API 进入静态计数，其余进入复核队列', async (t) => {
  const h = await fixture(t);
  const additionalRows = [
    ...toolPair('sed-read', 'Bash', {
      command: 'sed -n \'1,15p\' "kanban/threads/0001-synthetic/thread.md"',
    }, '# 合成正文', 900),
    ...toolPair('cat-current', 'Bash', { command: 'cat kanban/current' }, '0001-synthetic', 910),
    ...toolPair('thread-api', 'Bash', {
      command: 'curl -s "http://localhost:8472/api/threads?root=synthetic"',
    }, '{"threads":[]}', 920),
    ...toolPair('compound-read', 'Bash', {
      command: 'cat kanban/threads/0001-synthetic/thread.md && head -2 kanban/current',
    }, '合成正文', 930),
    ...toolPair('runtime-read', 'Bash', {
      command: 'node -e "fs.readFileSync(\'kanban/threads/0001-synthetic/thread.md\')"',
    }, '断言完成', 940),
  ];
  await addSession(h.home, { id: 'session_a', title: 'shell 边界', updatedAt: 1100, additionalRows });

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--session-id', 'session_a',
    '--system-baseline', h.baseline, '--price-file', h.priceFile, '--include-events',
  ]);
  const run = result.runs[0];
  assert.equal(run.tools.kanbanConfirmedCount, 4);
  assert.equal(run.tools.kanbanUnresolvedCount, 3);
  assert.deepEqual(run.threadDocuments, {
    confirmed: { 'kanban/threads/0001-synthetic/thread.md': 2 },
    unresolvedReadCandidateCount: 2,
  });
  assert.equal(run.reviewCandidateCount, 3);
  assert.equal(run.toolEvents.find((event) => event.toolCallId === 'sed-read').functionSummary,
    '读取 kanban/threads/0001-synthetic/thread.md');
  assert.equal(run.toolEvents.find((event) => event.toolCallId === 'compound-read').functionSummary, null);
  assert.ok(run.reviewCandidates.every((candidate) => candidate.sourceRef && candidate.result != null));
});

test('精确 Grep 正文可确认，目录与 glob 正文读取交给 Agent', async (t) => {
  const h = await fixture(t);
  const additionalRows = [
    ...toolPair('grep-file', 'Grep', {
      path: 'kanban/threads/0001-synthetic/thread.md', pattern: '目标', output_mode: 'content',
    }, '12:合成目标', 900),
    ...toolPair('grep-dir', 'Grep', {
      path: 'kanban/threads', glob: 'thread.md', pattern: '目标', output_mode: 'content',
    }, '0001-synthetic/thread.md:12:合成目标', 910),
  ];
  await addSession(h.home, { id: 'session_a', title: 'Grep 边界', updatedAt: 1100, additionalRows });

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--session-id', 'session_a',
    '--system-baseline', h.baseline, '--price-file', h.priceFile,
  ]);
  const run = result.runs[0];
  assert.deepEqual(run.threadDocuments, {
    confirmed: { 'kanban/threads/0001-synthetic/thread.md': 2 },
    unresolvedReadCandidateCount: 1,
  });
  assert.equal(run.reviewCandidateCount, 2);
  assert.ok(run.reviewCandidates.some((candidate) => candidate.toolCallId === 'grep-dir'));
});

test('重复模型尝试分别计时，task 通知与 token 缺失单独呈现', async (t) => {
  const h = await fixture(t);
  const additionalRows = [
    { type: 'context.append_loop_event', time: 900, event: { type: 'step.begin', turnId: 0, step: 2 } },
    { type: 'context.append_loop_event', time: 1000, event: { type: 'step.end', turnId: 0, step: 2, finishReason: 'error' } },
    { type: 'context.append_loop_event', time: 1100, event: { type: 'step.begin', turnId: 0, step: 2 } },
    { type: 'context.append_loop_event', time: 1200, event: { type: 'step.end', turnId: 0, step: 2, finishReason: 'tool_use' } },
    {
      type: 'turn.prompt', time: 1250, turnId: 9,
      origin: { kind: 'task', taskId: 'bash-synthetic', status: 'failed' },
      input: [{ type: 'text', text: '后台任务失败通知' }],
    },
    { type: 'prompt.completed', time: 1300, turnId: 9, durationMs: 50 },
    {
      type: 'usage.record', time: 1301, model: 'test/model', usageScope: 'turn',
      usage: { inputOther: 10, inputCacheCreation: 0, output: 1 },
    },
  ];
  await addSession(h.home, { id: 'session_a', title: '重复与缺失', updatedAt: 1400, additionalRows });

  const result = await runJson([
    'analyze', '--kimi-home', h.home, '--session-id', 'session_a',
    '--system-baseline', h.baseline, '--price-file', h.priceFile,
  ]);
  const run = result.runs[0];
  assert.equal(run.timing.modelMs, 800);
  assert.deepEqual(run.timing.modelCoverage, { timed: 3, total: 3 });
  assert.equal(run.timing.repeatedStepAttemptCount, 1);
  assert.equal(run.repeatedSteps[0].attemptCount, 2);
  assert.equal(run.repeatedSteps[0].attempts[0].finishReason, 'error');
  assert.deepEqual(run.turnCounts, { total: 2, user: 1, skillActivation: 0, task: 1, other: 0 });
  assert.equal(run.interactiveTurnCount, 1);
  assert.equal(run.timing.activeTurnMs, 700);
  assert.deepEqual(run.timing.activeTurnCoverage, { timed: 1, total: 1, unattributedCompletedTurns: 0 });
  assert.equal(run.tokens.uncachedInput, 110);
  assert.equal(run.tokens.cachedInput, null);
  assert.equal(run.tokens.cacheHitRate, null);
  assert.equal(run.tokens.output, 21);
  assert.deepEqual(run.tokens.fieldCoverage.inputCacheRead, { complete: 1, total: 2 });
  assert.equal(run.costs[0].status, 'incomplete_tokens');
});
