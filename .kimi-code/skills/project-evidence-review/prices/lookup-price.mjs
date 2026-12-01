#!/usr/bin/env node
// 查询随技能分发的模型价格清单（model-prices.json，来源 models.dev）。
// 用法：
//   node lookup-price.mjs <关键词>                     按提供商/模型 id/名称模糊搜索
//   node lookup-price.mjs <关键词> --calc <未缓存输入>,<缓存输入>,<输出>
//                                                    按 token 数（单位：个）估算费用（USD）
//   node lookup-price.mjs --list                       列出收录的提供商及模型数
// 示例：
//   node lookup-price.mjs gpt-5
//   node lookup-price.mjs deepseek --calc 12000,0,3400

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const data = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'model-prices.json'), 'utf8'),
);

const args = process.argv.slice(2);
const calcIndex = args.indexOf('--calc');
const calcTokens = calcIndex !== -1 ? args[calcIndex + 1] : null;
const keywords = args
  .filter((a, i) => a !== '--calc' && (calcIndex === -1 || i !== calcIndex + 1) && !a.startsWith('--'))
  .map((a) => a.toLowerCase());

if (args.includes('--list')) {
  for (const [pid, p] of Object.entries(data.providers)) {
    console.log(`${pid} (${p.name}): ${Object.keys(p.models).length} 个模型`);
  }
  console.log(`\n数据抓取日期：${data.fetched_at}，来源：${data.source}`);
  process.exit(0);
}

if (keywords.length === 0) {
  console.error('用法：node lookup-price.mjs <关键词> [--calc 未缓存输入,缓存输入,输出] | --list');
  process.exit(1);
}

const matches = [];
for (const [pid, p] of Object.entries(data.providers)) {
  for (const [mid, m] of Object.entries(p.models)) {
    const haystack = `${pid} ${mid} ${m.name ?? ''}`.toLowerCase();
    if (keywords.every((k) => haystack.includes(k))) matches.push({ pid, mid, ...m });
  }
}

if (matches.length === 0) {
  console.error(`未找到匹配「${keywords.join(' ')}」的模型。可换关键词，或运行 update-prices.mjs 刷新清单，或查 ${data.source}。`);
  process.exit(1);
}

let calc = null;
if (calcTokens != null) {
  const parts = calcTokens.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    console.error('--calc 需要 3 个非负数字：未缓存输入,缓存输入,输出（单位：token 个）');
    process.exit(1);
  }
  calc = { uncached: parts[0], cached: parts[1], output: parts[2] };
}

console.log(`数据抓取日期：${data.fetched_at}（${data.unit}，刊例价，可能滞后于官方调价）\n`);
for (const m of matches) {
  const c = m.cost;
  const flags = [
    m.status ? `[${m.status}]` : '',
    c.tiers ? `[有分档价]` : '',
  ].filter(Boolean).join(' ');
  console.log(`${m.pid}/${m.mid} — ${m.name ?? ''} ${flags}`.trim());
  console.log(
    `  input $${c.input ?? '-'} | output $${c.output ?? '-'}` +
    ` | cache_read $${c.cache_read ?? '-'} | cache_write $${c.cache_write ?? '-'} / 1M tokens`,
  );
  if (calc) {
    const cost =
      (calc.uncached * (c.input ?? 0) +
        calc.cached * (c.cache_read ?? 0) +
        calc.output * (c.output ?? 0)) / 1e6;
    console.log(
      `  估算费用：$${cost.toFixed(6)}` +
      `（未缓存输入 ${calc.uncached}，缓存输入 ${calc.cached}，输出 ${calc.output}）`,
    );
  }
}
if (matches.length > 1 && calc) {
  console.log('\n注意：匹配到多个模型，以上分别为各模型的估算；请确认目标模型后重新查询。');
}
