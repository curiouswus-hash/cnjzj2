import type { BaselineDiff, BaselineResult } from '@/lib/baseline/types';
import { getReviewDecision } from '@/lib/challenge';
import { formatIssuesNote, getDecisionSummary, getFixesTitle, isPartialReview, isPendingHigh, noSafetyAlerts, pendingHighLabel, type ReviewCoverage } from '@/lib/review-summary';
import type { SafetyReport } from '@/lib/safety/scam-check';
import type { AuditEntry, ContractType, ReviewMode, RiskItem, ToolTrace } from '@/lib/types';

export type ReportInput = {
  contractType?: ContractType;
  fileName: string;
  pageCount: number;
  totalPages?: number;
  coverage?: ReviewCoverage;
  mode: ReviewMode;
  generatedAt: number;
  risks: RiskItem[];
  auditLog: AuditEntry[];
  baseline?: BaselineResult | null;
  safety?: SafetyReport;
  privacy: { shieldEnabled: boolean; redactionCount: number; stats?: Record<string, number> };
};

const levels = { high: '高危', pendingHigh: pendingHighLabel, medium: '提示', info: '说明' };
const safetyLevels = { high: '高度警惕', medium: '需要核实' };
const verification = {
  supported: '逐句核验通过',
  weak: '部分超出引文（已降为提示）',
  unsupported: '待核对：引文不足以支持完整结论',
  pending: '逐句核验未完成',
};
const diffTypes = { added: '新增', modified: '改写', missing: '缺失' };
const directions = { more_burden: '对乙方更不利', less_burden: '对乙方更有利', neutral: '中性' };
const templateDirections = { more_burden: '可能更不利', less_burden: '可能更有利', neutral: '中性' };
const referenceNote = '仅参照 · 不直接适用本协议';
const notice = '本报告由 AI 辅助生成，提供风险提示，不构成法律意见。';
const disclaimer = '本工具提供风险提示，不构成法律意见。';
const legalScope = [
  '租房合同适用《民法典》租赁合同章和《住房租赁条例》，保障性住房还需核对地方专门规定。',
  '三方协议为毕业生就业协议，劳动合同法不直接适用。试用期、服务期、违约金规则仅作后续签订劳动合同的参照。',
  '职业学校学生实习协议适用《职业学校学生实习管理规定》及《民法典》，原则上不直接适用劳动合同法。',
  '计算器结果仅作参考。',
];
const noBaseline = '未生成基准比对。可在「示范文本比对」中选择对照来源后再导出。';

export function formatTime(ts: number) {
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function reportFileName(fileName: string, ext: 'md' | 'html' | 'json' | 'pdf') {
  const clean = fileName.replace(/\.[^.\\/]*$/, '').replace(/[\\/:*?"<>|\r\n]/g, '').trim();
  const base = Array.from(clean).slice(0, 40).join('') || '合同';
  const date = formatTime(Date.now()).slice(0, 10).replaceAll('-', '');
  return `签约前审查报告-${base}-${date}.${ext}`;
}

function describeTool({ name, summary, result }: ToolTrace) {
  const reference = result.applicable === false || result.referenceOnly === true;
  const law = typeof result.law === 'string' && result.law ? `${reference ? '参照条文' : '依据'}：${result.law}` : '';
  const notes = [reference && referenceNote, law].filter(Boolean).join('，');
  return { reference, law, description: `${name}：${summary}`, notes };
}

function describeRisk(risk: RiskItem) {
  const latest = getReviewDecision(risk);
  const statutes = [risk.statute, risk.review?.newStatute]
    .flatMap((statute) => statute ? [`${statute.code} ${statute.article}`] : []);
  const quote = Array.from(risk.quote);
  const excerpt = quote.slice(0, 60).join('') + (quote.length > 60 ? '…' : '');
  return {
    risk,
    checklist: `[${levels[risk.level]}] ${readable(risk.title)}：${readable(risk.advice)}（原文：“${excerpt}”）`,
    verification: risk.verification ? verification[risk.verification.status] : '未执行逐句核验（仅高危执行）',
    tools: risk.tools?.map(describeTool) ?? [],
    basis: statutes.join(' / ') || '未引用具体法条',
    review: `${risk.challengeCount} 次${latest ? `（最近：${latest === 'uphold' ? '维持' : '撤回'}）` : ''}`,
  };
}

function describeDiff(diff: BaselineDiff, custom: boolean) {
  const changed = diff.type === 'modified' && diff.segments.length > 0;
  return {
    title: `${diffTypes[diff.type]} · ${(custom ? templateDirections : directions)[diff.direction]} · ${diff.title}`,
    reason: readable(diff.reason),
    original: diff.baselineClause?.text ?? '无此约定',
    current: diff.userClause?.quote ?? '无此约定',
    removed: changed ? diff.segments.map(({ type, text }) =>
      type === 'removed' ? `[-${text}-]` : type === 'same' ? text : '').join('') : '',
    added: changed ? diff.segments.map(({ type, text }) =>
      type === 'added' ? `[+${text}+]` : type === 'same' ? text : '').join('') : '',
  };
}

function resolveReviewSettings({ auditLog, mode, privacy }: ReportInput) {
  const modeEntry = auditLog.findLast(({ message }) => message.startsWith('审查模式：'))?.message;
  if (modeEntry?.includes('深度')) mode = 'deep';
  else if (modeEntry?.includes('快速')) mode = 'fast';

  const shieldEntry = auditLog.findLast(({ message }) => message.startsWith('隐私护盾'))?.message;
  if (shieldEntry) {
    const shieldEnabled = !shieldEntry.startsWith('隐私护盾已关闭');
    privacy = {
      shieldEnabled,
      redactionCount: shieldEnabled ? Number(/已在本机脱敏 (\d+) 处/.exec(shieldEntry)?.[1] ?? 0) : 0,
      ...(shieldEnabled && privacy.stats && { stats: privacy.stats }),
    };
  }
  return { mode, privacy };
}

export function buildReportModel(input: ReportInput) {
  const activeRisks = input.risks.filter((risk) => getReviewDecision(risk) !== 'retract');
  const retractedCount = input.risks.length - activeRisks.length;
  const { coverage } = input;
  const decision = getDecisionSummary(input.risks, coverage, input.contractType);
  const { high, pendingHigh, medium, info } = decision;
  const groups = (['high', 'pendingHigh', 'medium', 'info'] as const).map((level) => {
    const items = activeRisks.filter((risk) => (isPendingHigh(risk) ? 'pendingHigh' : risk.level) === level)
      .sort((a, b) => (a.quoteRange?.start ?? Infinity) - (b.quoteRange?.start ?? Infinity))
      .map(describeRisk);
    return { level, heading: `${levels[level]}（${items.length} 条）`, items };
  }).filter(group => group.level !== 'pendingHigh' || group.items.length);
  const { mode, privacy } = resolveReviewSettings(input);
  const { shieldEnabled, redactionCount } = privacy;
  const summary = input.baseline?.summary;
  const custom = input.baseline?.baseline.id === 'custom-template';
  return {
    activeRisks, retractedCount, decision, high, pendingHigh, medium, info, groups, mode, privacy,
    metadata: [
      `合同文件：${input.fileName}（共 ${coverage?.totalPages ?? input.pageCount} 页）`,
      `审查模式：${mode === 'deep' ? '深度（两阶段核验）' : '快速（七维并行）'}`,
      `生成时间：${formatTime(input.generatedAt)}`,
      `隐私护盾：${shieldEnabled ? `已在本机脱敏 ${redactionCount} 处` : '未开启'}`,
      ...(coverage ? [`审查覆盖：已覆盖 ${coverage.reviewedPages} / ${coverage.totalPages} 页${coverage.missingPages
        ? `（未覆盖 ${coverage.missingPages} 页，未覆盖部分无法判断）` : ''}${coverage.issues?.length
        ? `，材料可能不完整：${formatIssuesNote(coverage.issues)}` : ''}`] : []),
    ],
    counts: `高危 ${high} 条${pendingHigh ? ` / 高危线索待核验 ${pendingHigh} 条` : ''} / 提示 ${medium} 条 / 说明 ${info} 条（另有 ${retractedCount} 条已撤回，未计入）`,
    fixesTitle: getFixesTitle(decision),
    safety: input.safety,
    noAlerts: noSafetyAlerts(coverage, '常见招聘/租房陷阱'),
    checklist: groups.filter(group => group.level !== 'pendingHigh').flatMap(({ items }) => items.map(({ checklist }) => checklist)),
    emptyChecklist: isPartialReview(coverage)
      ? `材料可能不完整${coverage?.issues?.includes('签章信息不完整') ? '（签章信息不完整）' : ''}，暂无法列出完整修改项，请补全或补拍后重新审查。`
      : pendingHigh ? '请先核对待核验线索，再确定修改项。' : '暂无需要修改的条款。',
    baselineLabel: custom ? '你的模板' : '示范文本',
    baselineSummary: summary
      ? `${summary.baselineName}（${summary.baselineVersion}） · 新增 ${summary.added} / 改写 ${summary.modified} / 缺失 ${summary.missing} · ${custom ? '可能更不利' : '更不利'} ${summary.moreBurden}`
      : noBaseline,
    diffs: input.baseline?.diffs.map(diff => describeDiff(diff, custom)) ?? [],
    privacyNote: shieldEnabled
      ? '姓名、身份证、手机号、住址等在本机替换为占位符后才发送给模型，报告在本机生成。'
      : '本次审查未开启隐私护盾，合同原文发送给了模型服务。',
  };
}

export function buildEvidenceJson(input: ReportInput): string {
  const { fileName, pageCount, totalPages = pageCount, auditLog, baseline } = input;
  // 多段坐标只用于本机原图定位，风险列表和优先项沿用 v1 的首区域摘要。
  const risks = input.risks.map(({ approxRegions, ...risk }) => risk);
  const { decision, activeRisks, retractedCount, safety, mode, privacy } = buildReportModel({ ...input, risks });
  return JSON.stringify({
    schema: 'pre-sign-review-evidence/v1',
    generatedAt: new Date(input.generatedAt).toISOString(),
    contract: { fileName, pageCount, totalPages: input.coverage?.totalPages ?? totalPages, mode },
    ...(input.coverage && { coverage: input.coverage }),
    privacy, decision, risks: activeRisks, retractedCount, baseline: baseline ?? null, safety, auditLog, disclaimer,
  }, null, 2);
}

// Mark omitted wording explicitly in readable reports. Keep the evidence bundle verbatim.
function readable(text: string) {
  return text.replace(/「[^「」]*」|违法|无效/gu, (part) => part.startsWith('「') ? part : '〔措辞略〕');
}

function markdown(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replace(/[\\`*_~]/g, '\\$&').replaceAll('![', '\\![').replaceAll('](', '\\](')
    .replace(/\r\n?/g, '\n');
}

function blockquote(quote: string, indent = '') {
  return markdown(quote).split('\n').map((line) => `${indent}> ${line}`).join('\n');
}

export function buildReportMarkdown(input: ReportInput): string {
  const model = buildReportModel(input);
  const { decision, groups, checklist } = model;
  const lines = [
    '# 签约前审查报告', '',
    ...model.metadata.map((value) => `- ${markdown(value)}`), '',
    `> ${notice}`, '',
    `## 一、签前结论：${decision.label}`, '', markdown(decision.summary), '', `- ${model.counts}`, '',
  ];
  if (decision.topFixes.length) {
    lines.push(`### ${model.fixesTitle}`, '');
    decision.topFixes.forEach((risk, i) => lines.push(
      `${i + 1}. **${markdown(readable(risk.title))}**（${levels[risk.level]}）`,
      `   - 问题：${markdown(readable(risk.issue))}`, '   - 原文：', '', blockquote(risk.quote, '     '), '',
      `   - 改法：${markdown(readable(risk.advice))}`, '',
    ));
  }
  lines.push('### 签字前问对方的 3 个问题', '',
    ...decision.questions.map((question, i) => `${i + 1}. ${question}`), '');
  if (model.safety?.alerts.length) {
    lines.push('## 安全提醒', '');
    model.safety.alerts.forEach(({ severity, title, reason, quote, suggestion }) => lines.push(
      `### ${safetyLevels[severity]} · ${markdown(readable(title))}`, '',
      `- 原因：${markdown(readable(reason))}`, '- 原文：', '', blockquote(quote, '  '), '',
      `- 建议：${markdown(readable(suggestion))}`, '',
    ));
  } else if (model.safety) {
    lines.push(markdown(model.noAlerts), '');
  }
  lines.push('## 二、修改清单（可直接发给对方）', '',
    ...checklist.map((item) => `- [ ] ${markdown(item).replaceAll('\n', '\n  ')}`));
  if (!checklist.length) lines.push(model.emptyChecklist);
  lines.push('', '## 三、风险明细', '');
  for (const { heading, items } of groups) {
    lines.push(`### ${heading}`, '');
    items.forEach(({ risk, verification, tools, basis, review }, i) => lines.push(
      `#### ${i + 1}. ${markdown(readable(risk.title))}`, '',
      '- 原文：', '', blockquote(risk.quote, '  '), '',
      `- 问题：${markdown(readable(risk.issue))}`, `- 建议改法：${markdown(readable(risk.advice))}`,
      `- 核验：${verification}`,
      ...tools.map(({ description, notes }) => `- 工具计算：${markdown(description)}${notes ? `（${markdown(notes)}）` : ''}`),
      `- 法条依据：${markdown(basis)}`, `- 复核记录：${review}`, '',
    ));
  }
  lines.push('## 四、示范文本基准比对', '', markdown(model.baselineSummary), '');
  model.diffs.forEach((diff, i) => lines.push(
    `### ${i + 1}. ${markdown(diff.title)}`, '', `- 理由：${markdown(diff.reason)}`,
    `- ${model.baselineLabel}：${markdown(diff.original)}`, `- 你的合同：${markdown(diff.current)}`,
    ...(diff.removed ? [`- 变更标记：${markdown(diff.removed)} → ${markdown(diff.added)}`] : []), '',
  ));
  lines.push('## 五、隐私与法律适用范围', '', `- 隐私护盾：${model.privacyNote}`,
    '- 法律适用范围：', ...legalScope.map((text) => `  - ${text}`), '', `> ${disclaimer}`, '');
  return lines.join('\n');
}

function escapeHtml(value: string | number) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const styles = `
@page { size: A4; margin: 14mm }
body { max-width:820px; margin:0 auto; padding:32px 20px; color:#1E2A30; background:white;
  font:15px/1.7 system-ui,"Microsoft YaHei",sans-serif; overflow-wrap:anywhere }
h1,h2,h3,h4 { line-height:1.4; color:#14424E; break-after:avoid; margin:1em 0 .45em }
h1 { font-size:1.9em; margin:0 0 .5em; padding-bottom:.4em; border-bottom:3px solid #1E5B6B }
h2 { font-size:1.35em; border-top:1px solid #D8E1E5; padding-top:.75em; margin-top:1.3em }
h3 { font-size:1.1em }
h4 { font-size:1.04em; margin-top:0 }
p,ul,ol,blockquote { margin:.35em 0 }
ul,ol { padding-left:1.5em }
li { margin:.25em 0; break-inside:avoid }
.meta { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr)); gap:2px 16px }
.meta,footer,small { color:#4C5C64; font-size:.92em }
.decision { padding:12px 16px; border-radius:8px; background:#E7F1F4; border:1px solid #C9DDE3; break-inside:avoid }
.decision h2 { border:0; padding:0; margin:0 0 .3em }
blockquote,.pre { white-space:pre-wrap }
blockquote { border-left:3px solid #B9C6CC; padding:4px 12px; color:#4C5C64; background:#f7f8fa }
.checklist { list-style:none; padding:0 }
.checklist li { padding-left:1.5em; text-indent:-1.5em; margin:.55em 0 }
.risk { break-inside:avoid; border:1px solid #e5e7eb; border-radius:8px; padding:12px 14px; margin:10px 0 }
.high { border-left:4px solid #c13939 }
.medium { border-left:4px solid #d58a13 }
.info { border-left:4px solid #64748b }
.reference { display:inline-block; max-width:100%; box-sizing:border-box; color:#914906;
  background:#fff4da; border:1px solid #e6b861; border-radius:4px; padding:1px 5px }
footer { margin-top:2em; border-top:1px solid #D8E1E5; padding-top:.8em; text-align:center }
@media print {
  body { max-width:none; font-size:11pt; padding:0; print-color-adjust:exact; -webkit-print-color-adjust:exact }
  .no-print { display:none }
}`;

function riskHtml({ risk, verification, tools, basis, review }: ReturnType<typeof describeRisk>, index: number) {
  return `<article class="risk ${isPendingHigh(risk) ? 'medium' : escapeHtml(risk.level)}">
    <h4>${index + 1}. ${escapeHtml(readable(risk.title))}</h4>
    <blockquote>原文：${escapeHtml(risk.quote)}</blockquote>
    <p>问题：${escapeHtml(readable(risk.issue))}</p>
    <p class="pre"><b>建议改法：</b>${escapeHtml(readable(risk.advice))}</p>
    <p>核验：${escapeHtml(verification)}</p>
    ${tools.map(({ reference, description, law }) => `<p>工具计算：${escapeHtml(description)}
      ${reference ? `<b class="reference">${referenceNote}</b>` : ''}
      ${law ? `<br>${escapeHtml(law)}` : ''}</p>`).join('')}
    <p>法条依据：${escapeHtml(basis)}</p>
    <p>复核记录：${escapeHtml(review)}</p>
  </article>`;
}

function safetyHtml({ safety, noAlerts }: ReturnType<typeof buildReportModel>) {
  if (!safety) return '';
  if (!safety.alerts.length) return `<p>${escapeHtml(noAlerts)}</p>`;
  return `<section><h2>安全提醒</h2>${safety.alerts.map(({ severity, title, reason, quote, suggestion }) =>
    `<article class="risk ${escapeHtml(severity)}">
      <h3>${safetyLevels[severity]} · ${escapeHtml(readable(title))}</h3>
      <p>原因：${escapeHtml(readable(reason))}</p>
      <blockquote>原文：${escapeHtml(quote)}</blockquote>
      <p>建议：${escapeHtml(readable(suggestion))}</p>
    </article>`).join('')}</section>`;
}

export function buildReportHtml(input: ReportInput): string {
  const model = buildReportModel(input);
  const { decision, groups, checklist } = model;
  const fixes = decision.topFixes.map((risk) => `<li>
    <strong>${escapeHtml(readable(risk.title))}</strong>（${escapeHtml(levels[risk.level])}）
    <p>问题：${escapeHtml(readable(risk.issue))}</p>
    <blockquote>原文：${escapeHtml(risk.quote)}</blockquote>
    <p class="pre">改法：${escapeHtml(readable(risk.advice))}</p>
  </li>`).join('');
  return `<!doctype html><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>签约前审查报告 · ${escapeHtml(input.fileName)}</title><style>${styles}</style></head>
<body>
<h1>签约前审查报告</h1>
<div class="meta">${model.metadata.map((value) => `<span>${escapeHtml(value)}</span>`).join('')}</div>
<p><small>${notice}</small></p>
<section class="decision">
  <h2>一、签前结论：${escapeHtml(decision.label)}</h2>
  <p>${escapeHtml(decision.summary)}</p><strong>${escapeHtml(model.counts)}</strong>
</section>
${fixes ? `<h3>${escapeHtml(model.fixesTitle)}</h3><ol>${fixes}</ol>` : ''}
<h3>签字前问对方的 3 个问题</h3>
<ol>${decision.questions.map((question) => `<li>${escapeHtml(question)}</li>`).join('')}</ol>${safetyHtml(model)}
<h2>二、修改清单（可直接发给对方）</h2>
${checklist.length ? `<ul class="checklist">${checklist.map((item) => `<li class="pre">☐　${escapeHtml(item)}</li>`).join('')}</ul>` : `<p>${model.emptyChecklist}</p>`}
<h2>三、风险明细</h2>
${groups.map(({ heading, items }) => `<h3>${escapeHtml(heading)}</h3>${items.map(riskHtml).join('')}`).join('')}
<h2>四、示范文本基准比对</h2>
<p>${escapeHtml(model.baselineSummary)}</p>
${model.diffs.map((diff, i) => `<article class="risk">
  <h4>${i + 1}. ${escapeHtml(diff.title)}</h4>
  <p>理由：${escapeHtml(diff.reason)}</p>
  <p class="pre">${model.baselineLabel}：${escapeHtml(diff.original)}</p>
  <p class="pre">你的合同：${escapeHtml(diff.current)}</p>
  ${diff.removed ? `<p class="pre">变更标记：${escapeHtml(diff.removed)} → ${escapeHtml(diff.added)}</p>` : ''}
</article>`).join('')}
<h2>五、隐私与法律适用范围</h2>
<p>隐私护盾：${escapeHtml(model.privacyNote)}</p>
<h3>法律适用范围</h3>
<ul>${legalScope.map((text) => `<li>${text}</li>`).join('')}</ul>
<p><strong>${disclaimer}</strong></p>
<footer>本报告由「签约前 3 分钟」生成 · 不构成法律意见</footer>
</body></html>`;
}
