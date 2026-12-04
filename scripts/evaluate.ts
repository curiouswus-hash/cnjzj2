import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire, registerHooks } from 'node:module';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import nextEnv from '@next/env';
import ts from 'typescript';
import { z } from 'zod';
import type { ReviewPlan } from '../src/lib/types';
import { hasReviewMarks, renderReviewSection, reviewSection, scoreReview, type RiskText } from './eval-review.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtureDirectory = join(root, 'fixtures', 'eval');
const reportPath = join(root, 'docs', 'eval-report.md');
const sampleOrder = ['tripartite', 'lease', 'internship'] as const;
const runsPerSample = 3;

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
  recall: number | null;
  falsePositiveCount: number;
  falsePositiveRate: number;
  elapsedMs: number;
  missed: string[];
  conclusions: RiskText[];
};
type SampleResult = { fixture: Fixture; runs: Run[]; failures: string[] };

function registerSourceLoader() {
  const sourceRoot = new URL('../src/', import.meta.url);
  const requirePackage = createRequire(import.meta.url);
  const serverOnly = pathToFileURL(requirePackage.resolve('next/dist/compiled/server-only/empty.js'));

  // The CLI calls Next route handlers in-process, without starting an HTTP server.
  return registerHooks({
    resolve(specifier, context, nextResolve) {
      if (!context.parentURL?.startsWith(sourceRoot.href)) return nextResolve(specifier, context);
      if (specifier === 'server-only') return nextResolve(serverOnly.href, context);

      let target: URL;
      if (specifier.startsWith('@/')) target = new URL(specifier.slice(2), sourceRoot);
      else if (specifier.startsWith('.')) target = new URL(specifier, context.parentURL);
      else return nextResolve(specifier, context);
      if (!extname(target.pathname)) target.pathname += '.ts';
      return nextResolve(target.href, context);
    },
    load(url, context, nextLoad) {
      if (!url.startsWith(sourceRoot.href)) return nextLoad(url, context);
      if (url.endsWith('.json')) {
        const data = JSON.parse(readFileSync(new URL(url), 'utf8'));
        return { format: 'module', source: `export default ${JSON.stringify(data)}`, shortCircuit: true };
      }
      if (!url.endsWith('.ts')) return nextLoad(url, context);

      const path = fileURLToPath(url);
      const { outputText } = ts.transpileModule(readFileSync(path, 'utf8'), {
        fileName: path,
        compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      });
      return { format: 'module', source: outputText, shortCircuit: true };
    },
  });
}

async function loadPipeline() {
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const { POST: plan } = await import('../src/app/api/plan/route.ts');
  const { POST: review } = await import('../src/app/api/review/route.ts');
  const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
  const { RiskDraftSchema } = await import('../src/lib/llm/schema.ts');
  return { extractDocIndex, plan, review, parseNdjsonStream, RiskDraftSchema };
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
  const { fullText, pageCount } = await pipeline.extractDocIndex(bytes.buffer, {
    scale: 1,
    fileName: fixture.file,
    maxPages: Infinity,
  });

  const planResponse = await pipeline.plan(request('plan', { fullText }));
  const plan = await planResponse.json() as { ok: true; data: ReviewPlan } | { ok: false; error: string };
  if (!plan.ok) throw new Error(plan.error);
  const { contractType, dimensions } = plan.data;
  if (contractType !== fixture.contractType) {
    throw new Error(`合同分类识别为 ${contractType}，标注为 ${fixture.contractType}。`);
  }

  const response = await pipeline.review(request('review', { fullText, contractType, dimensions }));
  const risks: RiskText[] = [];
  const errors: string[] = [];
  let complete = false;
  for await (const event of pipeline.parseNdjsonStream(readResponse(response))) {
    if (event.type === 'risk') risks.push(pipeline.RiskDraftSchema.parse(event.data));
    if (event.type === 'error') errors.push(event.message);
    if (event.type === 'done') complete = true;
  }
  if (errors.length > 0) throw new Error(errors.join(' / '));
  if (!response.ok || !complete) throw new Error(`五维审查未完成，状态码 ${response.status}。`);

  const elapsedMs = performance.now() - started;
  const findings = risks.map(({ title, quote, issue, advice }) => normalize([title, quote, issue, advice].join('|')));
  const missed = fixture.groundTruth.filter(({ keywords }) => {
    const normalized = keywords.map(normalize);
    return !findings.some((finding) => normalized.every((keyword) => finding.includes(keyword)));
  }).map(({ point }) => point);
  const hitCount = fixture.groundTruth.length - missed.length;
  const findingCount = findings.length;
  const falsePositiveCount = findingCount - hitCount;
  return {
    number, pages: pageCount, hitCount, findingCount, falsePositiveCount, elapsedMs, missed, conclusions: risks,
    recall: fixture.groundTruth.length ? hitCount / fixture.groundTruth.length : null,
    falsePositiveRate: findingCount ? falsePositiveCount / findingCount : 0,
  };
}

async function evaluateFixture(fixture: Fixture, pipeline: Pipeline, rounds: number): Promise<SampleResult> {
  const runs: Run[] = [];
  const failures: string[] = [];
  for (let number = 1; number <= rounds; number += 1) {
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      try {
        const run = await runSample(fixture, number, pipeline);
        runs.push(run);
        console.log(`${fixture.file} 第 ${number}/${rounds} 轮 · 命中 ${run.hitCount}/${fixture.groundTruth.length} · 结论 ${run.findingCount} · ${seconds(run.elapsedMs)}`);
        break;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`${fixture.file} 第 ${number} 轮第 ${attempt} 次尝试失败。${message}`);
        if (attempt === 2) failures.push(`第 ${number} 轮未完成。${message}`);
      }
    }
  }
  return { fixture, runs, failures };
}

function percent(value: number | null) {
  return value === null ? '—' : `${(value * 100).toFixed(1)}%`;
}

function seconds(milliseconds: number) {
  return `${(milliseconds / 1000).toFixed(2)} 秒`;
}

function summarize({ fixture, runs }: SampleResult) {
  if (runs.length !== runsPerSample) return null;
  const middle = (select: (run: Run) => number) => runs.map(select).sort((a, b) => a - b)[1]!;
  const hitCount = middle((run) => run.hitCount);
  return {
    hitCount,
    findingCount: middle((run) => run.findingCount),
    recall: fixture.groundTruth.length ? hitCount / fixture.groundTruth.length : null,
    falsePositiveCount: middle((run) => run.falsePositiveCount),
    falsePositiveRate: middle((run) => run.falsePositiveRate),
    elapsedMs: middle((run) => run.elapsedMs),
  };
}

function fixtureLink(fixture: Fixture) {
  return `[${fixture.file}](../fixtures/eval/${encodeURIComponent(fixture.file)})`;
}

function renderReport(results: SampleResult[]) {
  const completeRuns = results.reduce((count, result) => count + result.runs.length, 0);
  const summaries = results.map((result) => ({ ...result, median: summarize(result) }));
  const labeled = summaries.filter(({ fixture, median }) => fixture.groundTruth.length > 0 && median !== null);
  const totalHits = labeled.reduce((sum, { median }) => sum + (median?.hitCount ?? 0), 0);
  const totalPoints = labeled.reduce((sum, { fixture }) => sum + fixture.groundTruth.length, 0);
  const lines = [
    '# T5.1 合同审查评测报告',
    '',
    `模型为 \`${process.env.DEEPSEEK_MODEL ?? 'deepseek-flash'}\`。计划 ${results.length * runsPerSample} 轮，完成 ${completeRuns} 轮。`,
    '',
    '## 评测结果',
    '',
    '各列取同一份合同三轮结果的中位数。',
    '',
    '| 样本 | 类型 | 轮次 | 命中 / 必报 | 结论数 | 召回率 | 误报数 | 误报率 | 耗时 |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  ];
  for (const { fixture, runs, median } of summaries) {
    const metrics = median
      ? [median.hitCount, median.findingCount, percent(median.recall), median.falsePositiveCount, percent(median.falsePositiveRate), seconds(median.elapsedMs)]
      : ['—', '—', '—', '—', '—', '—'];
    lines.push(`| ${fixtureLink(fixture)} | ${fixture.contractType} | ${runs.length}/${runsPerSample} | ${metrics[0]} / ${fixture.groundTruth.length} | ${metrics.slice(1).join(' | ')} |`);
  }

  lines.push('', '## 干净合同的误报率', '');
  for (const { fixture, median } of summaries.filter(({ fixture }) => fixture.groundTruth.length === 0)) {
    lines.push(median
      ? `**${fixture.file}** 的误报率中位数为 **${percent(median.falsePositiveRate)}**。结论数和误报数中位数均为 ${median.findingCount} 条。`
      : `**${fixture.file}** 的有效轮次不足三轮，误报率中位数待测。`);
  }

  lines.push('', '## 汇总', '',
    `- ${summaries.filter(({ median }) => median !== null).length}/${results.length} 份样本完成三轮，合计 ${completeRuns} 次完整审查。`,
    `- 已完成三轮的有标注样本按中位命中数合计为 ${totalHits}/${totalPoints}，汇总召回率为 ${percent(totalPoints ? totalHits / totalPoints : null)}。`,
    '', '## 逐轮记录', '',
    '| 样本 | 轮次 | 页数 | 命中 / 必报 | 结论数 | 召回率 | 误报数 | 误报率 | 耗时 | 未命中点 |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const { fixture, runs } of results) {
    for (const run of runs) {
      lines.push(`| ${fixture.file} | ${run.number} | ${run.pages} | ${run.hitCount} / ${fixture.groundTruth.length} | ${run.findingCount} | ${percent(run.recall)} | ${run.falsePositiveCount} | ${percent(run.falsePositiveRate)} | ${seconds(run.elapsedMs)} | ${run.missed.join('、') || '—'} |`);
    }
  }
  if (results.some(({ failures }) => failures.length > 0)) {
    lines.push('', '## 未完成轮次', '');
    for (const { fixture, failures } of results) {
      for (const failure of failures) lines.push(`- ${fixture.file} ${failure.replace(/\s+/gu, ' ')}`);
    }
  }

  lines.push('', '## 评测方法与局限', '',
    '- 从仓库根目录用 Node.js 24 运行 `node scripts/evaluate.ts`。每轮提取 PDF 全部页面的文字，调用应用的合同分类、五维计划和批量审查入口，包含维度自检、必查词补审和结论去重。计时从读取 PDF 到完整审查结果返回。失败轮次最多重试一次，只有完整结果纳入统计。',
    '- 匹配时统一字符形式并忽略空白。同一条结论的标题、原文引用、问题和建议须同时包含该标注点的全部关键词。标注等级用于记录，匹配只看关键词。',
    '- 召回率为命中数除以必报点数。误报数为结论数减命中数，误报率为误报数除以结论数。深圳样本没有必报点，召回率记为「—」。若某轮输出零条结论，该轮误报率记为 0%。',
    '- 样本量为三份，标注由非法律专业人士完成，只覆盖预设必报点。未标注的合理结论也可能计入误报。关键词可能漏掉同义表达，命中也可能来自引文或建议，结果只反映当前样本上的趋势，不构成法律准确性证明。',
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
    '| 文件 | 结论数 | 召回率 | 误报数 | 误报率 | 耗时 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  ];
  let points = 0;
  let hits = 0;
  let falsePositives = 0;
  let elapsedMs = 0;
  for (const { fixture, run } of samples) {
    table.push(`| ${fixtureLink(fixture)} | ${run.findingCount} | ${percent(run.recall)} | ${run.falsePositiveCount} | ${percent(run.falsePositiveRate)} | ${seconds(run.elapsedMs)} |`);
    points += fixture.groundTruth.length;
    hits += run.hitCount;
    falsePositives += run.falsePositiveCount;
    elapsedMs += run.elapsedMs;
  }
  const count = allConclusions.length;
  table.push(`| 合计 | ${count} | ${percent(points ? hits / points : null)} | ${falsePositives} | ${percent(count ? falsePositives / count : 0)} | ${seconds(elapsedMs)} |`);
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
    const incomplete = results.some(({ failures }) => failures.length > 0);
    if (exportReview && incomplete) throw new Error('存在未完成的样本，未写入不完整的逐条结论。');

    const existing = await readExistingReport();
    let report: string;
    if (exportReview) {
      const previous = checkReviewReplacement(existing);
      const base = (previous ? existing.replace(previous, '') : existing).trimEnd() || '# T5.1 合同审查评测报告';
      report = `${base}\n\n${renderReviewExport(results)}\n`;
    } else {
      const previous = reviewSection(existing);
      report = renderReport(results);
      if (previous) report += `\n${previous}\n`;
    }

    await mkdir(dirname(reportPath), { recursive: true });
    await writeFile(reportPath, report, 'utf8');
    console.log(`已生成 ${reportPath}`);
    if (incomplete) process.exitCode = 1;
  } finally {
    loader.deregister();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
