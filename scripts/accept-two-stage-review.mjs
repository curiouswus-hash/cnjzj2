import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { registerSourceLoader } from './register-source-loader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const file = 'samples/深圳保障性租赁住房合同.pdf';
const expectedCount = 10;

function request(route, body) {
  return new Request(`http://localhost/api/${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

function compact(text) {
  return text.replace(/[\s\p{White_Space}]+/gu, '');
}

function originalFinding(quote, issue, range, calls, batches) {
  if (!range) return null;
  const source = compact(quote);
  const matches = calls.flatMap(({ batch, result }) => {
    const sourceBatch = batch === undefined ? undefined : batches[batch - 1];
    if (!sourceBatch || range.end <= sourceBatch.offset || range.start >= sourceBatch.offset + sourceBatch.text.length
      || !Array.isArray(result?.findings)) return [];
    const batchText = compact(sourceBatch.text);
    return result.findings.flatMap((row) => {
      if (typeof row?.quote !== 'string' || typeof row?.issue !== 'string') return [];
      const modelQuote = compact(row.quote);
      return modelQuote && source.includes(modelQuote) && batchText.includes(modelQuote) ? [{ batch, quote: row.quote, issue: row.issue }] : [];
    });
  });
  if (matches.length === 1) return matches[0];
  const sameIssue = matches.filter((match) => compact(issue).startsWith(compact(match.issue)));
  if (sameIssue.length === 1) return sameIssue[0];
  const exactQuote = matches.filter((match) => source === compact(match.quote));
  return exactQuote.length === 1 ? exactQuote[0] : null;
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function main(outputPath) {
  nextEnv.loadEnvConfig(root);
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw new Error('未配置 DEEPSEEK_API_KEY。');
  process.env.CONTRACT_REVIEW_MODE = 'two-stage';

  const calls = [];
  let discoveryCalls = 0;
  const endpoint = new URL(process.env.DEEPSEEK_BASE_URL ?? 'https://api.deepseek.com');
  const fetch = globalThis.fetch;
  // Observe copies of completion responses without changing the route or model request.
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== endpoint.origin || !url.pathname.endsWith('/chat/completions') || typeof init?.body !== 'string') {
      return fetch(input, init);
    }
    const requestBody = parseJson(init.body);
    const payload = parseJson(requestBody?.messages?.at(-1)?.content);
    const discovery = typeof payload?.contractText === 'string' && !payload.findings;
    const call = discovery ? { phase: 'discover', batch: ++discoveryCalls } : { phase: payload?.phase };
    calls.push(call);
    const response = await fetch(input, init);
    const completion = await response.clone().json().catch(() => null);
    const content = completion?.choices?.[0]?.message?.content;
    Object.assign(call, { model: completion?.model ?? requestBody?.model, status: response.status, result: parseJson(content) });
    return response;
  };

  const loader = registerSourceLoader();
  try {
    const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
    const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
    const { POST: planReview } = await import('../src/app/api/plan/route.ts');
    const { POST: review } = await import('../src/app/api/review/route.ts');
    const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
    const { splitReviewBatches } = await import('../src/lib/agent/review-batches.ts');
    const { otherReviewDimension, selfCheckDimension } = await import('../src/lib/agent/plan-rules.ts');

    const startedAt = performance.now();
    const bytes = Uint8Array.from(await readFile(resolve(root, file)));
    const { fullText, pageCount, blocks } = await extractDocIndex(bytes.buffer, {
      fileName: file.split('/').at(-1), scale: 1, maxPages: Infinity,
    });
    const planResponse = await planReview(request('plan', { fullText }));
    const { data: plan, error: planError } = await planResponse.json();
    if (!planResponse.ok || plan?.contractType !== 'lease') throw new Error(planError ?? '未识别为房屋租赁合同。');

    const pageStarts = reviewPageStarts(blocks);
    const batches = splitReviewBatches(fullText, pageStarts);
    const response = await review(request('review', { ...plan, fullText, pageStarts }));
    const risks = [];
    const audit = [];
    const reviewed = [];
    const errors = [];
    let done = false;
    for await (const event of parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream()))) {
      if (event.type === 'risk') risks.push(event.data);
      if (event.type === 'review-audit') audit.push(event);
      if (event.type === 'reviewed') reviewed.push(event);
      if (event.type === 'done') done = true;
      if (event.type === 'error') errors.push(event.message);
    }
    errors.push(...reviewed.filter(({ error }) => error).map(({ error }) => error));
    const dimensionIds = [...plan.dimensions, otherReviewDimension, selfCheckDimension].map(({ id }) => id);
    const completed = response.ok && done && errors.length === 0
      && dimensionIds.every((id) => reviewed.some(({ dimensionId }) => dimensionId === id))
      && !audit.some(({ warning }) => warning);
    const output = {
      file, model: process.env.DEEPSEEK_MODEL ?? 'deepseek-flash', pages: pageCount, completed,
      totalReturned: risks.length, denominator: expectedCount, sampled: Math.min(expectedCount, risks.length),
      batchCount: batches.length, rawDiscoveries: calls.reduce((count, { batch, result }) => (
        batch !== undefined && Array.isArray(result?.findings) ? count + result.findings.length : count
      ), 0),
      finishedAt: new Date().toISOString(), elapsedMs: Math.round(performance.now() - startedAt), errors, reviewed, audit,
      findings: risks.slice(0, expectedCount).map((risk, index) => {
        const range = risk.quoteRange;
        return {
          number: index + 1,
          ...risk,
          discovery: risk.dimensionId === selfCheckDimension.id ? null : originalFinding(risk.quote, risk.issue, range, calls, batches),
          pdfPage: range ? blocks.find(({ charEnd }) => charEnd > range.start)?.page ?? null : null,
          pdfQuoteMatches: Boolean(range && fullText.slice(range.start, range.end) === risk.quote),
        };
      }),
      completions: calls,
    };
    await writeFile(outputPath, `${JSON.stringify(output, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    console.log(JSON.stringify({ outputPath, completed, totalReturned: risks.length, errors, warnings: audit.filter(({ warning }) => warning) }));
    if (!completed) process.exitCode = 1;
  } finally {
    loader.deregister();
    globalThis.fetch = fetch;
  }
}

if (!process.argv[2]) {
  console.error('用法 node scripts/accept-two-stage-review.mjs <结果 JSON 文件>');
  process.exitCode = 1;
} else {
  await main(resolve(process.argv[2])).catch((error) => {
    console.error(error instanceof Error ? error.message : '真实模型验收失败。');
    process.exitCode = 1;
  });
}
