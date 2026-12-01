#!/usr/bin/env node
// 从 models.dev 拉取常用提供商的模型价格，生成 model-prices.json。
// 用法：
//   node update-prices.mjs              联网拉取 https://models.dev/api.json
//   node update-prices.mjs --from <path>  用本地已下载的 api.json 生成（离线/代理受限时）
// 直连失败时可先自行下载 api.json，再用 --from 生成。

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_URL = 'https://models.dev/api.json';
const OUT_FILE = join(dirname(fileURLToPath(import.meta.url)), 'model-prices.json');

// 常用第一方及主流提供商白名单；需要更多提供商时在此追加后重新生成。
const ALLOWED_PROVIDERS = [
  'openai', 'anthropic', 'google', 'deepseek',
  'moonshotai', 'moonshotai-cn', 'zai', 'zhipuai',
  'alibaba', 'alibaba-cn', 'minimax', 'minimax-cn',
  'xai', 'mistral', 'stepfun', 'stepfun-ai',
  'xiaomi', 'volcengine', 'meta', 'cohere',
];

async function fetchApiJson() {
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(API_URL, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      lastError = err;
      console.error(`第 ${attempt} 次拉取失败：${err.message}`);
    }
  }
  throw new Error(`拉取 ${API_URL} 失败：${lastError?.message}。可改用 --from <本地下载的 api.json>`);
}

function buildDataset(api) {
  const providers = {};
  let modelCount = 0;
  for (const pid of ALLOWED_PROVIDERS) {
    const provider = api[pid];
    if (!provider) {
      console.error(`警告：models.dev 中未找到提供商 ${pid}，已跳过`);
      continue;
    }
    const models = {};
    for (const [mid, m] of Object.entries(provider.models ?? {})) {
      const cost = m.cost;
      if (!cost || (cost.input == null && cost.output == null)) continue;
      models[mid] = {
        name: m.name,
        ...(m.release_date ? { release_date: m.release_date } : {}),
        ...(m.status && m.status !== 'active' ? { status: m.status } : {}),
        cost,
      };
      modelCount++;
    }
    if (Object.keys(models).length > 0) {
      providers[pid] = { name: provider.name, models };
    }
  }
  return {
    source: API_URL,
    fetched_at: new Date().toISOString().slice(0, 10),
    unit: 'USD per 1M tokens',
    note: '标价为 models.dev 收录的刊例价，可能滞后于官方调价；分档价格见各模型 cost.tiers。',
    providers,
  };
}

const fromIndex = process.argv.indexOf('--from');
const api = fromIndex !== -1
  ? JSON.parse(readFileSync(process.argv[fromIndex + 1], 'utf8'))
  : await fetchApiJson();

const dataset = buildDataset(api);
writeFileSync(OUT_FILE, JSON.stringify(dataset, null, 2) + '\n');
const providerCount = Object.keys(dataset.providers).length;
console.log(`已写入 ${OUT_FILE}`);
console.log(`提供商 ${providerCount} 个，模型 ${Object.values(dataset.providers).reduce((n, p) => n + Object.keys(p.models).length, 0)} 个，抓取日期 ${dataset.fetched_at}`);
