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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export function loadPriceData(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

export function findModelPrices(data, keywords) {
  const normalized = (Array.isArray(keywords) ? keywords : [keywords])
    .map((keyword) => String(keyword).toLowerCase());
  const matches = [];
  for (const [pid, p] of Object.entries(data.providers)) {
    for (const [mid, m] of Object.entries(p.models)) {
      const haystack = `${pid} ${mid} ${m.name ?? ''}`.toLowerCase();
      if (normalized.every((keyword) => haystack.includes(keyword))) matches.push({ pid, mid, ...m });
    }
  }
  return matches;
}

export function calculateCost(model, tokens) {
  const cost = model.cost;
  return (
    tokens.uncached * (cost.input ?? 0) +
    tokens.cached * (cost.cache_read ?? 0) +
    tokens.output * (cost.output ?? 0)
  ) / 1e6;
}

export function main(argv = process.argv.slice(2)) {
  const data = loadPriceData(join(dirname(fileURLToPath(import.meta.url)), 'model-prices.json'));
  const calcIndex = argv.indexOf('--calc');
  const calcTokens = calcIndex !== -1 ? argv[calcIndex + 1] : null;
  const keywords = argv
    .filter((a, i) => a !== '--calc' && (calcIndex === -1 || i !== calcIndex + 1) && !a.startsWith('--'))
    .map((a) => a.toLowerCase());

  if (argv.includes('--list')) {
    for (const [pid, p] of Object.entries(data.providers)) {
      console.log(`${pid} (${p.name}): ${Object.keys(p.models).length} 个模型`);
    }
    console.log(`\n数据抓取日期：${data.fetched_at}，来源：${data.source}`);
    return;
  }

  if (keywords.length === 0) throw new Error('用法：node lookup-price.mjs <关键词> [--calc 未缓存输入,缓存输入,输出] | --list');
  const matches = findModelPrices(data, keywords);
  if (matches.length === 0) {
    throw new Error(`未找到匹配「${keywords.join(' ')}」的模型。可换关键词，或运行 update-prices.mjs 刷新清单，或查 ${data.source}。`);
  }

  let calc = null;
  if (calcTokens != null) {
    const parts = calcTokens.split(',').map((s) => Number(s.trim()));
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
      throw new Error('--calc 需要 3 个非负数字（未缓存输入,缓存输入,输出，单位：token 个）');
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
      `  input $${c.input ?? '-'} | output $${c.output ?? '-'} | cache_read $${c.cache_read ?? '-'} | cache_write $${c.cache_write ?? '-'} / 1M tokens`,
    );
    if (calc) {
      console.log(
        `  估算费用：$${calculateCost(m, calc).toFixed(6)}` +
        `（未缓存输入 ${calc.uncached}，缓存输入 ${calc.cached}，输出 ${calc.output}）`,
      );
    }
  }
  if (matches.length > 1 && calc) {
    console.log('\n注意：匹配到多个模型，以上分别为各模型的估算；请确认目标模型后重新查询。');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
