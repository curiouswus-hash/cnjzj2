import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { z } from 'zod';
import type { ReviewPlan } from '../src/lib/types';
import { hasReviewMarks, renderReviewSection, reviewSection, scoreReview, type RiskText } from './eval-review.ts';
import { registerSourceLoader } from './register-source-loader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtureDirectory = join(root, 'fixtures', 'eval');
const reportPath = join(root, 'docs', 'eval-report.md');
const readmePath = join(root, 'README.md');
const sampleOrder = ['tripartite', 'lease', 'internship'] as const;
const runsPerSample = 3;
const summaryStart = '<!-- eval-summary:start -->';
const summaryEnd = '<!-- eval-summary:end -->';
const acceptanceBlock = /<!-- two-stage-acceptance:start -->[\s\S]*?<!-- two-stage-acceptance:end -->/u;
const historicalReviewNote = '**五维版历史人工评阅** 以下保留旧版的逐条结论及人工评分。';

const fixtureSchema = z.object({
  file: z.string().regex(/^[^\\/]+\.pdf$/iu),
  contractType: z.enum(sampleOrder),
  groundTruth: z.array(z.object({
    point: z.string().trim().min(1),
    keywords: z.array(z.string().trim().min(1)).min(1),
    level: z.enum(['high', 'medium', 'info']),
  })),
  source: z.object({ title: z.string(), url: z.url() }).optional(),
});

type Fixture = z.infer<typeof fixtureSchema>;
type Run = {
  number: number;
  pages: number;
  hitCount: number;
  findingCount: number;
  locatedCount: number;
  recall: number | null;
  elapsedMs: number;
  missed: string[];
  conclusions: RiskText[];
};
type SampleResult = { fixture: Fixture; runs: Run[] };

async function loadPipeline() {
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const { locateQuote } = await import('../src/lib/pdf/locate.ts');
  const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
  const { otherReviewDimension, selfCheckDimension } = await import('../src/lib/agent/plan-rules.ts');
  const { POST: plan } = await import('../src/app/api/plan/route.ts');
  const { POST: review } = await import('../src/app/api/review/route.ts');
  const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
  const { RiskDraftSchema, RiskItemSchema } = await import('../src/lib/llm/schema.ts');
  const riskSchema = RiskDraftSchema.extend({ quoteRange: RiskItemSchema.shape.quoteRange.optional() });
  return {
    extractDocIndex, locateQuote, reviewPageStarts, plan, review, parseNdjsonStream, riskSchema,
    additionalDimensionIds: [otherReviewDimension.id, selfCheckDimension.id],
  };
}

type Pipeline = Awaited<ReturnType<typeof loadPipeline>>;

function request(endpoint: string, data: object): Request {
  return new Request(`http://localhost/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

async function* readResponse(response: Response) {
  yield await response.text();
}

function normalize(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, '');
}

async function runSample(fixture: Fixture, number: number, pipeline: Pipeline): Promise<Run> {
  const started = performance.now();
  const bytes = Uint8Array.from(await readFile(join(fixtureDirectory, fixture.file)));
  const doc = await pipeline.extractDocIndex(bytes.buffer, {
    scale: 1,
    fileName: fixture.file,
    maxPages: Infinity,
  });
  const { fullText, pageCount, blocks } = doc;

  const planResponse = await pipeline.plan(request('plan', { fullText }));
  const plan = await planResponse.json() as { ok: true; data: ReviewPlan } | { ok: false; error: string };
  if (!plan.ok) throw new Error(plan.error);
  const { contractType, dimensions } = plan.data;
  if (contractType !== fixture.contractType) {
    throw new Error(`合同分类识别为 ${contractType}，标注为 ${fixture.contractType}。`);
  }

  const response = await pipeline.review(request('review', {
    fullText, contractType, dimensions, pageStarts: pipeline.reviewPageStarts(blocks),
  }));
  const risks: z.infer<Pipeline['riskSchema']>[] = [];
  const errors: string[] = [];
  const reviewed = new Set<string>();
  let complete = false;
  for await (const event of pipeline.parseNdjsonStream(readResponse(response))) {
    if (event.type === 'risk') risks.push(pipeline.riskSchema.parse(event.data));
    if (event.type === 'error') errors.push(event.message);
    if (event.type === 'review-audit' && event.warning) errors.push(event.message);
    if (event.type === 'reviewed' && event.dimensionId) {
      reviewed.add(event.dimensionId);
      if (event.error) errors.push(event.error);
    }
    if (event.type === 'done') complete = true;
  }
  if (errors.length > 0) throw new Error(errors.join(' / '));
  const expectedDimensions = [...dimensions.map(({ id }) => id), ...pipeline.additionalDimensionIds];
  if (!response.ok || !complete || expectedDimensions.some((id) => !reviewed.has(id))) {
    throw new Error(`七维审查未完成，状态码 ${response.status}。`);
  }

  const elapsedMs = performance.now() - started;
  const findings = risks.map(({ title, quote, issue, advice }) => normalize([title, quote, issue, advice].join('|')));
  const missed = fixture.groundTruth.filter(({ keywords }) => {
    const normalized = keywords.map(normalize);
    return !findings.some((finding) => normalized.every((keyword) => finding.includes(keyword)));
  }).map(({ point }) => point);
  const hitCount = fixture.groundTruth.length - missed.length;
  const findingCount = findings.length;
  const locatedCount = risks.filter(({ quote, quoteRange }) => (
    (quoteRange && quoteRange.end <= fullText.length && fullText.slice(quoteRange.start, quoteRange.end) === quote)
    || pipeline.locateQuote(doc, quote, { exactOnly: true }) !== null
  )).length;
  return {
    number, pages: pageCount, hitCount, findingCount, locatedCount, elapsedMs, missed, conclusions: risks,
    recall: fixture.groundTruth.length ? hitCount / fixture.groundTruth.length : null,
  };
}

async function evaluateFixture(fixture: Fixture, pipeline: Pipeline, rounds: number): Promise<SampleResult> {
  const runs: Run[] = [];
  for (let number = 1; number <= rounds; number += 1) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const run = await runSample(fixture, number, pipeline);
        runs.push(run);
        const hits = fixture.groundTruth.length ? `${run.hitCount}/${fixture.groundTruth.length}` : '—';
        console.log(`${fixture.file} 第 ${number}/${rounds} 轮 · 命中 ${hits} · 结论 ${run.findingCount} · 定位 ${run.locatedCount}/${run.findingCount} · ${seconds(run.elapsedMs)}`);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${fixture.file} 第 ${number} 轮第 ${attempt} 次尝试失败。${message}`);
      }
    }
  }
  return { fixture, runs };
}

function percent(value: number | null) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function seconds(milliseconds: number) {
  return `${(milliseconds / 1000).toFixed(2)} 秒`;
}

function summarize({ fixture, runs }: SampleResult) {
  const middle = (select: (run: Run) => number) => runs.map(select).sort((a, b) => a - b)[1]!;
  const hitCount = middle((run) => run.hitCount);
  return {
    hitCount,
    findingCount: middle((run) => run.findingCount),
    recall: fixture.groundTruth.length ? hitCount / fixture.groundTruth.length : null,
    elapsedMs: middle((run) => run.elapsedMs),
  };
}

function fixtureLink(fixture: Fixture) {
  return `[${fixture.file}](../fixtures/eval/${encodeURIComponent(fixture.file)})`;
}

function totalRuns(runs: Run[]) {
  return {
    findingCount: runs.reduce((sum, run) => sum + run.findingCount, 0),
    locatedCount: runs.reduce((sum, run) => sum + run.locatedCount, 0),
    elapsedMs: runs.reduce((sum, run) => sum + run.elapsedMs, 0),
  };
}

function countRatio(count: number, total: number) {
  return total ? `${count} / ${total}` : '—';
}

function renderSummary(results: SampleResult[]) {
  const runs = results.flatMap(({ runs }) => runs);
  const { findingCount, locatedCount, elapsedMs } = totalRuns(runs);
  const expectedRuns = results.length * runsPerSample;
  const totalHits = results.reduce((sum, result) => sum + summarize(result).hitCount, 0);
  const totalPoints = results.reduce((sum, { fixture }) => sum + fixture.groundTruth.length, 0);
  return [
    summaryStart,
    '| 指标 | 结果 | 比率 |',
    '| --- | ---: | ---: |',
    `| 完整审查轮次 | ${runs.length} / ${expectedRuns} | ${percent(runs.length / expectedRuns)} |`,
    `| 结论总数 | ${findingCount} 条 | — |`,
    `| 必报点召回（各样本三轮中位） | ${countRatio(totalHits, totalPoints)} | ${percent(totalPoints ? totalHits / totalPoints : null)} |`,
    `| 原文引文定位 | ${countRatio(locatedCount, findingCount)} | ${percent(findingCount ? locatedCount / findingCount : null)} |`,
    `| 平均单份耗时 | ${seconds(elapsedMs / runs.length)} | — |`,
    summaryEnd,
  ].join('\n');
}

function renderReport(results: SampleResult[], summary: string, acceptance: string) {
  const completeRuns = results.reduce((count, result) => count + result.runs.length, 0);
  const lines = [
    '# T5.1 两阶段合同审查评测报告',
    '',
    ...(acceptance ? [acceptance, ''] : []),
    '## 样本批量评测记录',
    '',
    `模型为 \`${process.env.DEEPSEEK_MODEL ?? 'deepseek-flash'}\`。计划 ${results.length * runsPerSample} 轮，完成 ${completeRuns} 轮。`,
    '',
    summary,
    '',
    '按样本汇总时，命中数、结论数和耗时取三轮中位数，定位采用三轮结论合计。',
    '',
    '| 样本 | 类型 | 轮次 | 命中 / 必报 | 结论数 | 召回率 | 定位成功 / 结论合计 | 耗时 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const result of results) {
    const { fixture, runs } = result;
    const median = summarize(result);
    const { locatedCount, findingCount } = totalRuns(runs);
    lines.push(`| ${fixtureLink(fixture)} | ${fixture.contractType} | ${runs.length} / ${runsPerSample} | ${countRatio(median.hitCount, fixture.groundTruth.length)} | ${median.findingCount} | ${percent(median.recall)} | ${countRatio(locatedCount, findingCount)} | ${seconds(median.elapsedMs)} |`);
  }

  lines.push('', '## 逐轮记录', '',
    '| 样本 | 轮次 | 页数 | 命中 / 必报 | 结论数 | 召回率 | 定位成功 / 结论数 | 耗时 | 未命中点 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const { fixture, runs } of results) {
    for (const run of runs) {
      lines.push(`| ${fixture.file} | ${run.number} | ${run.pages} | ${countRatio(run.hitCount, fixture.groundTruth.length)} | ${run.findingCount} | ${percent(run.recall)} | ${countRatio(run.locatedCount, run.findingCount)} | ${seconds(run.elapsedMs)} | ${run.missed.join('、') || '—'} |`);
    }
  }
  lines.push('', '## 评测方法与局限', '',
    '- 从仓库根目录用 Node.js 24 运行 `node scripts/evaluate.ts`。每轮提取 PDF 全部页面的文字，通过应用的计划和批量审查入口执行全文自由发现、归类展开及本地自检。失败轮次最多重试一次，全部样本完成三轮后更新文档。',
    '- 耗时从读取 PDF 到完整审查结果返回。平均单份耗时使用各轮未舍入的毫秒数求平均。逐轮表的秒数保留两位小数。',
    '- 匹配时统一字符形式并忽略空白。同一条结论的标题、原文引用、问题和建议须同时包含该标注点的全部关键词。标注等级用于记录，匹配只看关键词。',
    '- 召回率为命中数除以必报点数。汇总召回率用各有标注样本的中位命中数之和除以必报点总数。未设置必报点的样本召回率记为「—」。',
    '- 引文定位与前端使用相同规则。优先采用与原文完全一致的服务端字符区间，否则在全页索引中用 `locateQuote(doc, quote, { exactOnly: true })` 查找。成功率为定位到字符区间的结论数除以结论总数。',
    '- 标注由非法律专业人士完成，只覆盖预设必报点。关键词可能漏掉同义表达，命中也可能来自引文或建议。未标注的结论需要人工核对，评测仅反映当前样本的覆盖和定位情况。',
  );
  for (const { fixture } of results) {
    if (fixture.source) lines.push(`- ${fixture.file} 的文本来源或编写参考见 [${fixture.source.title}](${fixture.source.url})。`);
  }
  return `${lines.join('\n')}\n`;
}

function renderReviewExport(results: SampleResult[]) {
  const samples = results.flatMap(({ fixture, runs }) => runs.map((run) => ({ fixture, run })));
  const allConclusions = samples.flatMap(({ fixture, run }) => run.conclusions.map((risk) => ({ ...risk, file: fixture.file })));
  const table = [
    '| 文件 | 结论数 | 召回率 | 定位成功 / 结论数 | 耗时 |',
    '| --- | ---: | ---: | ---: | ---: |',
  ];
  let points = 0;
  let hits = 0;
  for (const { fixture, run } of samples) {
    table.push(`| ${fixtureLink(fixture)} | ${run.findingCount} | ${percent(run.recall)} | ${countRatio(run.locatedCount, run.findingCount)} | ${seconds(run.elapsedMs)} |`);
    points += fixture.groundTruth.length;
    hits += run.hitCount;
  }
  const { findingCount, locatedCount, elapsedMs } = totalRuns(samples.map(({ run }) => run));
  table.push(`| 合计 | ${findingCount} | ${percent(points ? hits / points : null)} | ${countRatio(locatedCount, findingCount)} | ${seconds(elapsedMs)} |`);
  return renderReviewSection(allConclusions, table);
}

async function readExistingReport() {
  try {
    return await readFile(reportPath, 'utf8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return '';
    throw error;
  }
}

function checkReviewReplacement(report: string) {
  const section = reviewSection(report);
  if (section && hasReviewMarks(section)) throw new Error('现有报告已有人工评分，导出新批次会覆盖这批结论和勾选。');
  return section;
}

function replaceSummary(markdown: string, summary: string) {
  const start = markdown.indexOf(summaryStart);
  const end = markdown.indexOf(summaryEnd);
  if (start < 0 || end < start) throw new Error('README.md 中找不到完整的评测摘要区。');
  return markdown.slice(0, start) + summary + markdown.slice(end + summaryEnd.length);
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--score-review') {
    const report = await readExistingReport();
    await writeFile(reportPath, scoreReview(report), 'utf8');
    console.log(`已更新人工评分 ${reportPath}`);
    return;
  }
  if (mode !== undefined && mode !== '--export-review') {
    throw new Error('可用参数为 --export-review 或 --score-review。');
  }
  const exportReview = mode === '--export-review';
  if (exportReview) checkReviewReplacement(await readExistingReport());
  else replaceSummary(await readFile(readmePath, 'utf8'), '');

  nextEnv.loadEnvConfig(root);
  if (!process.env.DEEPSEEK_API_KEY?.trim()) throw new Error('未配置 DEEPSEEK_API_KEY。');

  const names = (await readdir(fixtureDirectory)).filter((name) => name.endsWith('.json')).sort();
  if (names.length === 0) throw new Error('fixtures/eval 中没有评测标注文件。');
  const fixtures = await Promise.all(names.map(async (name) => {
    const raw = await readFile(join(fixtureDirectory, name), 'utf8');
    return fixtureSchema.parse(JSON.parse(raw));
  }));
  fixtures.sort((a, b) => sampleOrder.indexOf(a.contractType) - sampleOrder.indexOf(b.contractType));

  const loader = registerSourceLoader();
  try {
    const pipeline = await loadPipeline();
    const results: SampleResult[] = [];
    const rounds = exportReview ? 1 : runsPerSample;
    for (const fixture of fixtures) results.push(await evaluateFixture(fixture, pipeline, rounds));
    const completeRuns = results.reduce((count, { runs }) => count + runs.length, 0);
    const expectedRuns = fixtures.length * rounds;
    if (completeRuns !== expectedRuns) {
      throw new Error(`完成 ${completeRuns}/${expectedRuns} 轮，现有评测文档未更新。`);
    }

    const existing = await readExistingReport();
    let report: string;
    let updatedReadme: string | undefined;
    if (exportReview) {
      const previous = checkReviewReplacement(existing);
      const base = (previous ? existing.replace(previous, '').replace(historicalReviewNote, '') : existing)
        .trimEnd() || '# T5.1 合同审查评测报告';
      report = `${base}\n\n${renderReviewExport(results)}\n`;
    } else {
      const summary = renderSummary(results);
      const previous = reviewSection(existing);
      const readme = await readFile(readmePath, 'utf8');
      const latest = readme.match(acceptanceBlock)?.[0];
      const previousAcceptance = existing.split(/(?=^## )/mu).find((section) => section.startsWith('## 最新真实模型验收'))?.trimEnd();
      const acceptance = latest ? previousAcceptance?.replace(acceptanceBlock, () => latest) ?? `## 最新真实模型验收\n\n${latest}` : '';
      report = renderReport(results, summary, acceptance);
      if (previous) {
        const historical = existing.includes(historicalReviewNote) || !existing.includes(summaryStart);
        report += historical ? `\n${historicalReviewNote}\n\n${previous}\n` : `\n${previous}\n`;
      }
      updatedReadme = replaceSummary(readme, summary);
    }

    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, report, 'utf8');
    console.log(`已生成 ${reportPath}`);
    if (updatedReadme !== undefined) {
      await writeFile(readmePath, updatedReadme, 'utf8');
      console.log(`已同步 ${readmePath}`);
    }
  } finally {
    loader.deregister();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
