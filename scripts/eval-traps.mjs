import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { registerSourceLoader } from './register-source-loader.mjs';
import { extractTrap, samples, scoreTrap, traps } from './trap-fixtures.mjs';

nextEnv.loadEnvConfig(fileURLToPath(new URL('../', import.meta.url)));
if (!process.env.DEEPSEEK_API_KEY?.trim()) {
  console.error('未配置 DEEPSEEK_API_KEY，无法运行真实模型陷阱召回评测。');
  process.exit(1);
}

function request(endpoint, body) {
  return new Request(`http://localhost/api/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

const loader = registerSourceLoader();
try {
  const { POST: plan } = await import('../src/app/api/plan/route.ts');
  const { POST: review } = await import('../src/app/api/review/route.ts');
  const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
  const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
  const { isProbationFinding } = await import('../src/lib/agent/two-stage-review.ts');

  const results = [];
  const scores = [];
  for (const { id, contractType } of samples) {
    const { fullText, blocks, pageCount } = await extractTrap(id);
    const response = await plan(request('plan', { fullText }));
    const planned = await response.json();
    if (!planned.ok || planned.data.contractType !== contractType) throw Error(`${id} 计划失败或类型不符`);

    // Match the original benchmark clock, excluding extraction and planning.
    const started = performance.now();
    const stream = await review(request('review', {
      fullText, contractType, dimensions: planned.data.dimensions, mode: 'deep', pageStarts: reviewPageStarts(blocks),
    }));
    if (!stream.ok) throw Error(`${id} 审查失败 HTTP ${stream.status}`);
    const risks = [], warnings = [];
    const reviewed = new Set();
    let complete = false;
    for await (const event of parseNdjsonStream(stream.body.pipeThrough(new TextDecoderStream()))) {
      if (event.type === 'risk') risks.push(event.data);
      if (event.type === 'error') throw Error(`${id} 审查失败：${event.message}`);
      if (event.type === 'review-audit' && event.warning) warnings.push(event.message);
      if (event.type === 'reviewed') {
        reviewed.add(event.dimensionId);
        if (event.error) warnings.push(event.error);
      }
      if (event.type === 'done') complete = true;
    }
    const elapsedMs = Math.round(performance.now() - started);
    if (!complete || reviewed.size !== planned.data.dimensions.length + 2) throw Error(`${id} 审查流不完整`);
    const counts = { high: 0, medium: 0, info: 0 };
    for (const risk of risks) counts[risk.level]++;
    const duplicateNumbers = risks.filter((r) => r.title === '条款编号重复').length;
    const mislabeled = risks.filter((r) => r.title === '试用期约定存在条款错位'
      && !isProbationFinding(contractType, r.quote, r.issue)).length;
    results.push({ id, contractType, pages: pageCount, chars: fullText.length, elapsedMs, complete,
      reviewed: reviewed.size, warnings, counts, duplicateNumbers, mislabeled, risks });
    console.log(`${id} ${elapsedMs}ms ${JSON.stringify(counts)} 告警 ${warnings.length} 编号重复 ${duplicateNumbers} 误标 ${mislabeled}`);
    for (const trap of traps.filter((item) => item.contract === id)) {
      const score = scoreTrap(trap, risks);
      scores.push(score);
      console.log(`${score.status.toUpperCase()} ${score.id} ${score.name} ${score.level ?? '—'}`);
    }
  }

  const summary = { hit: 0, high: 0, medium: 0, info: 0, miss: 0 };
  for (const score of scores) {
    summary[score.status]++;
    if (score.status === 'hit') summary[score.level]++;
  }
  const data = { generatedAt: new Date().toISOString(), node: process.version,
    model: process.env.DEEPSEEK_MODEL?.trim() || 'deepseek-flash', mode: 'deep', summary, results, scores };
  await writeFile(new URL('../docs/trap-recall.json', import.meta.url), JSON.stringify(data, null, 2) + '\n');
  console.log('TOTAL', scores.length, summary);
} finally {
  loader.deregister();
}
