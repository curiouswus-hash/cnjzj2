import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import nextEnv from '@next/env';
import { registerSourceLoader } from './register-source-loader.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const fixtureDirectory = join(root, 'fixtures', 'eval');
const outputPath = join(root, 'docs', 'ablation-data.json');

nextEnv.loadEnvConfig(root);
if (!process.env.DEEPSEEK_API_KEY?.trim()) {
  console.error('未配置 DEEPSEEK_API_KEY，无法运行真实模型消融评测。');
  process.exit(1);
}

const samples = [
  { file: '三方协议_四川版_已填.pdf', groundTruth: '三方协议_四川版_已填.json', contractType: 'tripartite' },
  { file: '岗位实习协议_评测版.pdf', groundTruth: '岗位实习协议_评测版.json', contractType: 'internship' },
  { file: '深圳保障性租赁住房合同.pdf', groundTruth: '深圳保障性租赁住房合同.json', contractType: 'lease' },
];

function request(endpoint, data) {
  return new Request(`http://localhost/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

async function* readResponse(response) {
  yield await response.text();
}

function normalize(text) {
  return text.normalize('NFKC').replace(/\s+/gu, '');
}

function round(value, digits = 3) {
  return Math.round(value * 10 ** digits) / 10 ** digits;
}

const loader = registerSourceLoader();
try {
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const { locateQuote } = await import('../src/lib/pdf/locate.ts');
  const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
  const { POST: planPost } = await import('../src/app/api/plan/route.ts');
  const { POST: reviewPost } = await import('../src/app/api/review/route.ts');
  const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
  const { diffContract } = await import('../src/lib/baseline/engine.ts');
  const { getBaseline } = await import('../src/lib/baseline/registry.ts');
  const { extractLeaseLedger, buildLeasePlan } = await import('../src/lib/ledger/lease-ledger.ts');
  const { checkContractSafety } = await import('../src/lib/safety/scam-check.ts');
  const { maskText, totalRedactions, redactionCounts } = await import('../src/lib/privacy/redact.ts');
  const { calcServicePeriodPenalty, calcLateRentPenalty } = await import('../src/lib/tools/calculators.ts');

  async function extract(fileName, path = join(fixtureDirectory, fileName)) {
    const bytes = Uint8Array.from(await readFile(path));
    return extractDocIndex(bytes.buffer, { scale: 1, fileName, maxPages: Infinity });
  }

  const groundTruthBySample = new Map();
  for (const sample of samples) {
    const raw = JSON.parse(await readFile(join(fixtureDirectory, sample.groundTruth), 'utf8'));
    groundTruthBySample.set(sample.file, raw.groundTruth ?? []);
  }

  async function runSample(sample, mode) {
    const started = performance.now();
    const doc = await extract(sample.file);
    const { fullText, blocks, pageCount } = doc;

    const planResponse = await planPost(request('plan', { fullText }));
    const plan = await planResponse.json();
    if (!plan.ok) throw new Error(plan.error ?? '生成审查计划失败');
    const { contractType, dimensions } = plan.data;
    if (contractType !== sample.contractType) {
      throw new Error(`合同分类识别为 ${contractType}，标注为 ${sample.contractType}。`);
    }

    const response = await reviewPost(request('review', {
      fullText, contractType, dimensions, mode, pageStarts: reviewPageStarts(blocks),
    }));
    const risks = [];
    const warnings = [];
    const parseIssues = [];
    const reviewed = new Set();
    let complete = false;

    for await (const event of parseNdjsonStream(readResponse(response))) {
      if (event.type === 'risk') {
        // Route events are RiskDraft-shaped (id/status are added by the browser store).
        if (event.data && typeof event.data === 'object' && typeof event.data.quote === 'string'
          && typeof event.data.title === 'string' && typeof event.data.issue === 'string'
          && typeof event.data.advice === 'string' && ['high', 'medium', 'info'].includes(event.data.level)) {
          risks.push(event.data);
        } else {
          parseIssues.push('invalid risk event');
        }
      } else if (event.type === 'error') {
        warnings.push(event.message);
      } else if (event.type === 'review-audit' && event.warning) {
        warnings.push(event.message);
      } else if (event.type === 'reviewed' && event.dimensionId) {
        reviewed.add(event.dimensionId);
        if (event.error) warnings.push(event.error);
      } else if (event.type === 'done') {
        complete = true;
      }
    }

    const elapsedMs = Math.round(performance.now() - started);
    if (!response.ok || !complete) {
      throw new Error(`审查未完成（HTTP ${response.status}，warnings=${warnings.join(' / ') || '无'}）`);
    }

    const groundTruth = groundTruthBySample.get(sample.file) ?? [];
    const findings = risks.map((risk) => normalize([risk.title, risk.quote, risk.issue, risk.advice].join('|')));
    const missed = groundTruth.filter(({ keywords }) => {
      const normalized = keywords.map(normalize);
      return !findings.some((finding) => normalized.every((keyword) => finding.includes(keyword)));
    }).map(({ point }) => point);
    const hitCount = groundTruth.length - missed.length;

    const located = risks.filter(({ quote, quoteRange }) => (
      (quoteRange && quoteRange.end <= fullText.length && fullText.slice(quoteRange.start, quoteRange.end) === quote)
      || locateQuote(doc, quote, { exactOnly: true }) !== null
    )).length;
    const verified = risks.filter((risk) => risk.verification).length;
    const verifiedHigh = risks.filter((risk) => risk.level === 'high' && risk.verification).length;
    const withTools = risks.filter((risk) => risk.tools?.length).length;
    const quoteGroups = new Map();
    for (const risk of risks) {
      const key = normalize(risk.quote ?? '');
      if (!key) continue;
      quoteGroups.set(key, (quoteGroups.get(key) ?? 0) + 1);
    }
    const sameQuoteGroups = [...quoteGroups.values()].filter((count) => count > 1).length;

    return {
      sample: sample.file,
      contractType,
      mode,
      pages: pageCount,
      total: risks.length,
      high: risks.filter((risk) => risk.level === 'high').length,
      medium: risks.filter((risk) => risk.level === 'medium').length,
      info: risks.filter((risk) => risk.level === 'info').length,
      recall: groundTruth.length ? { hit: hitCount, total: groundTruth.length, rate: round(hitCount / groundTruth.length) } : null,
      missed,
      located,
      locatedRate: risks.length ? round(located / risks.length) : null,
      verified,
      verifiedHigh,
      withTools,
      sameQuoteGroups,
      warnings: warnings.length,
      warningMessages: warnings,
      parseIssues: parseIssues.length,
      elapsedMs,
    };
  }

  const runs = [];
  for (const sample of samples) {
    for (const mode of ['fast', 'deep']) {
      let done;
      let lastError;
      let attempts = 0;
      for (attempts = 1; attempts <= 2; attempts += 1) {
        try {
          done = await runSample(sample, mode);
          break;
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
          console.error(`${sample.file} [${mode}] 第 ${attempts} 次尝试失败：${lastError}`);
        }
      }
      if (done) {
        runs.push({ ...done, attempts });
        const recall = done.recall ? `${done.recall.hit}/${done.recall.total}` : '—';
        console.log(`${sample.file} [${mode}] 召回 ${recall} · 结论 ${done.total}（高 ${done.high}/中 ${done.medium}/低 ${done.info}） · 定位 ${done.located}/${done.total} · 核验 ${done.verified}（高危 ${done.verifiedHigh}） · 工具 ${done.withTools} · 同引文组 ${done.sameQuoteGroups} · 告警 ${done.warnings} · ${(done.elapsedMs / 1000).toFixed(2)}s${done.attempts > 1 ? ` · 重试 ${done.attempts - 1} 次` : ''}`);
      } else {
        runs.push({ sample: sample.file, contractType: sample.contractType, mode, error: lastError, attempts });
        console.log(`${sample.file} [${mode}] 失败：${lastError}`);
      }
    }
  }

  // Deterministic capability checks (no model calls).
  const tripartiteDoc = await extract('三方协议_四川版_已填.pdf');
  const internshipDoc = await extract('岗位实习协议_评测版.pdf');
  const leaseDoc = await extract('深圳保障性租赁住房合同.pdf');
  const baseline = getBaseline('tripartite');
  const baselineResult = diffContract(tripartiteDoc.fullText, baseline);
  const baselineDiffs = baselineResult.diffs.map(({ type, direction, title }) => ({ type, direction, title }));

  const leaseLedger = extractLeaseLedger(leaseDoc.fullText);
  const leasePlan = buildLeasePlan(leaseLedger, { monthlyRent: 3000, deposit: 6000, startDate: '2027-01-01', termMonths: 12 });

  const safety = {
    tripartite: checkContractSafety(tripartiteDoc.fullText, 'tripartite').alerts.length,
    internship: checkContractSafety(internshipDoc.fullText, 'internship').alerts.length,
    lease: checkContractSafety(leaseDoc.fullText, 'lease').alerts.length,
    trapDemo: 0,
    trapDemoAlerts: [],
  };

  // The trap demo needs the real PDF text; extract it through the same pipeline.
  try {
    const trapDoc = await extract('recruitment-trap-demo.pdf', join(root, 'public', 'samples', 'recruitment-trap-demo.pdf'));
    safety.trapDemoAlerts = checkContractSafety(trapDoc.fullText, 'internship').alerts.map(({ category, severity, title }) => ({ category, severity, title }));
    safety.trapDemo = safety.trapDemoAlerts.length;
  } catch (error) {
    console.error('读取 recruitment-trap-demo.pdf 失败：', error instanceof Error ? error.message : error);
  }

  const tripartiteMask = maskText(tripartiteDoc.fullText);
  const internshipMask = maskText(internshipDoc.fullText);
  const privacy = {
    tripartite: { total: totalRedactions(tripartiteMask), counts: redactionCounts(tripartiteMask) },
    internship: { total: totalRedactions(internshipMask), counts: redactionCounts(internshipMask) },
  };

  const serviceTripartite = calcServicePeriodPenalty({ contractType: 'tripartite', trainingCost: 30000, serviceMonths: 36, servedMonths: 12 });
  const serviceLabor = calcServicePeriodPenalty({ contractType: 'labor', trainingCost: 30000, serviceMonths: 36, servedMonths: 12 });
  const lateRent = calcLateRentPenalty({ dailyRatePerTenThousand: 3, contractType: 'lease' });
  const calculators = {
    serviceTripartite: {
      applicable: serviceTripartite.applicable,
      referenceOnly: serviceTripartite.referenceOnly,
      maxPenalty: serviceTripartite.maxPenalty,
    },
    serviceLabor: {
      applicable: serviceLabor.applicable,
      referenceOnly: serviceLabor.referenceOnly,
      maxPenalty: serviceLabor.maxPenalty,
    },
    lateRent: {
      applicable: lateRent.applicable,
      referenceOnly: lateRent.referenceOnly,
      annualizedRatePercent: lateRent.annualizedRatePercent,
    },
  };

  const deterministic = {
    baseline: {
      summary: baselineResult.summary,
      moreBurden: baselineResult.diffs.filter(({ direction }) => direction === 'more_burden').length,
      diffs: baselineDiffs,
    },
    ledger: {
      extracted: {
        paymentCycle: leaseLedger.paymentCycle.value,
        firstPayment: leaseLedger.firstPayment.value,
        lateRatePerTenThousand: leaseLedger.lateRatePerTenThousand.value,
        depositMonthsCap: leaseLedger.depositMonthsCap.value,
        depositReturnWorkdays: leaseLedger.depositReturnWorkdays.value,
        checkoutDays: leaseLedger.checkoutDays.value,
        monthlyRent: leaseLedger.monthlyRent.value,
        termMonths: leaseLedger.termMonths.value,
      },
      plan: {
        upfront: leasePlan.upfront,
        totalRent: leasePlan.totalRent,
        lateFee30: leasePlan.lateFee30,
        annualizedRatePercent: leasePlan.annualizedRatePercent,
        endDate: leasePlan.endDate,
        nodes: leasePlan.nodes.map(({ kind, label }) => ({ kind, label })),
      },
    },
    safety,
    privacy,
    calculators,
  };

  const data = {
    generatedAt: new Date().toISOString(),
    model: process.env.DEEPSEEK_MODEL ?? 'deepseek-flash',
    node: process.version,
    runs,
    deterministic,
  };
  await mkdir(join(root, 'docs'), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');

  console.log('\n确定性能力验证：');
  console.log(`- 示范文本基准：新增 ${baselineResult.summary.added} / 改写 ${baselineResult.summary.modified} / 缺失 ${baselineResult.summary.missing}，更不利 ${deterministic.baseline.moreBurden}`);
  console.log(`- 时间轴试算：首月 ${leasePlan.upfront} 元，总租金 ${leasePlan.totalRent} 元，逾期 30 天 ${leasePlan.lateFee30} 元，年化 ${leasePlan.annualizedRatePercent}%，到期 ${leasePlan.endDate}`);
  console.log(`- 安全体检：正常样本 ${safety.tripartite}/${safety.internship}/${safety.lease} 条，陷阱示例 ${safety.trapDemo} 条`);
  console.log(`- 隐私护盾：三方 ${privacy.tripartite.total} 处，实习 ${privacy.internship.total} 处`);
  console.log(`- 计算器：三方服务期仅参照 ${serviceTripartite.referenceOnly}（${serviceTripartite.maxPenalty} 元），劳动合同适用 ${serviceLabor.applicable}（${serviceLabor.maxPenalty} 元）；日万分之三年化 ${lateRent.annualizedRatePercent}%`);
  console.log(`\n已写入 ${outputPath}`);
} finally {
  loader.deregister();
}
