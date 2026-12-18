import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { buildEvidenceJson, buildReportHtml, buildReportMarkdown, buildReportModel, formatTime, reportFileName }
  = await import('../src/lib/report/export.ts');
const { getDecisionSummary } = await import('../src/lib/review-summary.ts');

const high = {
  id: '1', dimensionId: 'd2', level: 'high', confidence: 'high', status: 'proposed',
  title: '服务期违约金未写明计算依据', quote: '提前解除本协议的，\n应支付违约金伍万元整。',
  quoteRange: { start: 50, end: 71 }, issue: '未列明费用和计算方式。', advice: '请列明费用。\n请写明计算方式。',
  verification: { status: 'supported' },
  tools: [{ name: 'calcServicePeriodPenalty', input: { serviceMonths: 60 },
    result: { referenceOnly: true, law: '《中华人民共和国劳动合同法》第二十二条' }, summary: '需核对培训费用' }],
  statute: { code: '《中华人民共和国民法典》', article: '第五百八十五条', text: '', scope: ['tripartite'] },
  challengeCount: 0, challengeHistory: [],
};
const medium = {
  ...high, id: '2', level: 'medium', title: '试用期条件待确认', quote: '试用期为六个月。',
  quoteRange: { start: 0, end: 8 }, tools: [], verification: { status: 'weak' }, statute: null,
};
const info = { ...medium, id: '3', level: 'info', title: '报到时间另行通知', verification: undefined, quoteRange: null };
const retracted = {
  ...high, id: '4', title: '应排除的结论', challengeCount: 1,
  challengeHistory: [{ order: 1, decision: 'retract', reason: '已有补充协议', reply: '撤回' }],
};
const baseline = {
  baseline: { id: 'sc', name: '四川版', version: 'v1', source: '示范文本', contractType: 'tripartite' },
  summary: { baselineName: '四川版', baselineVersion: 'v1', baselineSource: '示范文本',
    added: 0, modified: 1, missing: 0, moreBurden: 1, lessBurden: 0, neutral: 0 },
  diffs: [{
    id: 'm1', type: 'modified', direction: 'more_burden', confidence: 'high', title: '到岗时间', reason: '期限缩短',
    baselineClause: { id: '1', article: '一', text: '期限十天' },
    userClause: { article: '一', quote: '期限七天', quoteRange: { start: 0, end: 4 } },
    segments: [{ type: 'same', text: '期限' }, { type: 'removed', text: '十' }, { type: 'added', text: '七' }, { type: 'same', text: '天' }],
  }],
};
const input = {
  fileName: '三方协议.pdf', pageCount: 4, totalPages: 4, mode: 'deep',
  generatedAt: new Date(2026, 0, 3, 9, 7).getTime(), risks: [info, medium, high, retracted], baseline,
  auditLog: [{ id: '1', at: 1, type: 'system', message: '开始' }, { id: '2', at: 2, type: 'tool', message: '已计算' }],
  privacy: { shieldEnabled: true, redactionCount: 2, stats: { name: 2 } },
};

test('Markdown and HTML use the decision card, active findings, tool scope and baseline', () => {
  const md = buildReportMarkdown(input);
  for (const report of [md, buildReportHtml(input)]) {
    for (const text of ['签约前审查报告', '签前结论：改完再签', '高危 1 条 / 提示 1 条 / 说明 1 条（另有 1 条已撤回，未计入）',
      '签字前问对方的 3 个问题', '修改清单（可直接发给对方）', '仅参照 · 不直接适用本协议', '参照条文：《中华人民共和国劳动合同法》第二十二条',
      '《中华人民共和国民法典》 第五百八十五条', '法律适用范围', '不构成法律意见', '逐句核验通过', '部分超出引文（已降为提示）',
      '未执行逐句核验（仅高危执行）', '四川版（v1）', '改写 1', '期限[-十-]天', '期限[+七+]天', '已在本机脱敏 2 处']) {
      assert.ok(report.includes(text), text);
    }
    assert.doesNotMatch(report, /应排除的结论|undefined|null|违法|无效/);
  }
  assert.match(md, /> 提前解除本协议的，\n +> 应支付违约金伍万元整。/);
  assert.deepEqual([...md.matchAll(/^- \[ \] \[(.*?)\]/gm)].map((m) => m[1]), ['高危', '提示', '说明']);
  assert.equal(formatTime(input.generatedAt), '2026-01-03 09:07');
});

test('three reminders populate the priority list in source order without a high finding', () => {
  const risks = [30, 10, 20].map((start) => ({
    ...medium, id: String(start), title: `条款${start}`, quoteRange: { start, end: start + 8 },
  }));
  const data = { ...input, risks };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    const priority = report.split('签字前问对方')[0];
    assert.match(priority, /建议先改的 3 条/);
    assert.doesNotMatch(priority, /必须先改/);
    assert.deepEqual(priority.match(/条款\d+/g), ['条款10', '条款20', '条款30']);
  }
  assert.deepEqual(JSON.parse(buildEvidenceJson(data)).decision.topFixes, [risks[1], risks[2], risks[0]]);
});

test('safety alerts use both warning levels, escape report text and preserve raw JSON', () => {
  const alert = {
    id: 'fee', category: 'fee', severity: 'high', title: '收费<风险>', reason: '先付费 & 后入职',
    quote: '先交<script>培训费</script>', quoteRange: null, suggestion: '核对<img>凭证',
  };
  const safety = {
    alerts: [alert, { ...alert, id: 'loan', category: 'loan', severity: 'medium', title: '分期付款' }],
    high: 1, medium: 1, checked: ['收费', '分期'],
  };
  const data = { ...input, safety };
  const md = buildReportMarkdown(data);
  const html = buildReportHtml(data);
  assert.match(md, /^## 安全提醒$/m);
  assert.ok(html.includes('<section><h2>安全提醒</h2>'));
  for (const report of [md, html]) {
    for (const text of ['高度警惕 · 收费&lt;风险&gt;', '需要核实 · 分期付款', '原因：先付费 &amp; 后入职',
      '先交&lt;script&gt;培训费&lt;/script&gt;', '建议：核对&lt;img&gt;凭证']) {
      assert.ok(report.includes(text), text);
    }
    assert.doesNotMatch(report, /<script|<img|未发现常见/);
  }
  const evidence = JSON.parse(buildEvidenceJson(data));
  assert.deepEqual(evidence.safety, safety);
  assert.deepEqual(evidence.decision, getDecisionSummary(input.risks));
});

test('a completed safety check with no alerts includes its outcome and checked categories', () => {
  const safety = { alerts: [], high: 0, medium: 0, checked: ['入职收费与押金'] };
  const data = { ...input, safety };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.ok(report.includes('安全体检：未发现常见招聘/租房陷阱'));
    assert.doesNotMatch(report, /安全提醒/);
  }
  assert.deepEqual(JSON.parse(buildEvidenceJson(data)).safety, safety);
});

test('legacy inputs omit safety entirely', () => {
  for (const report of [buildReportMarkdown(input), buildReportHtml(input)]) {
    assert.doesNotMatch(report, /安全提醒|安全体检/);
  }
  assert.ok(!Object.hasOwn(JSON.parse(buildEvidenceJson(input)), 'safety'));
});

test('groups sort by source position, retaining ties and the input order for JSON', () => {
  const risks = [info, high, { ...high, id: 'tie' }, { ...high, id: 'early', quoteRange: medium.quoteRange },
    { ...high, id: 'last', quoteRange: null }, medium];
  const model = buildReportModel({ ...input, risks });
  assert.deepEqual(model.groups.flatMap((group) => group.items.map(({ risk }) => risk.id)), ['early', '1', 'tie', 'last', '2', '3']);
  assert.deepEqual(risks.map(({ id }) => id), ['3', '1', 'tie', 'early', 'last', '2']);
  assert.deepEqual(model.activeRisks, risks);
});

test('standalone HTML escapes dynamic text and has no external resources', () => {
  const title = '<script>alert(1)</script>';
  const html = buildReportHtml({ ...input, fileName: title, risks: [{ ...high, title, quote: title, advice: `&"'` }],
    baseline: { ...baseline, diffs: [{ ...baseline.diffs[0], title, reason: '<img src=x>' }] } });
  assert.ok(html.startsWith('<!doctype html><html lang="zh-CN">'));
  assert.ok(html.includes('@media print') && html.includes('size: A4') && html.includes('break-inside:avoid'));
  assert.ok(!html.includes(title) && html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&amp;&quot;&#39;'));
  assert.doesNotMatch(html, /<link|<script|<img|https?:\/\//i);
});

test('evidence v1 preserves traces, privacy, audit entries and the original comparison', () => {
  const data = JSON.parse(buildEvidenceJson(input));
  assert.equal(data.schema, 'pre-sign-review-evidence/v1');
  assert.equal(data.generatedAt, new Date(input.generatedAt).toISOString());
  assert.deepEqual(data.contract, { fileName: input.fileName, pageCount: 4, totalPages: 4, mode: 'deep' });
  assert.deepEqual(data.privacy, input.privacy);
  assert.deepEqual(data.risks, JSON.parse(JSON.stringify([info, medium, high])));
  assert.equal(data.retractedCount, 1);
  assert.deepEqual(data.baseline, baseline);
  assert.deepEqual(data.auditLog, input.auditLog);
  assert.deepEqual(data.decision, getDecisionSummary(input.risks));
  assert.equal(data.disclaimer, '本工具提供风险提示，不构成法律意见。');
});

test('empty and fully retracted results work without baseline or privacy stats', () => {
  for (const risks of [[], [retracted]]) {
    const empty = { ...input, risks, baseline: undefined, mode: 'fast', privacy: { shieldEnabled: false, redactionCount: 0 } };
    for (const report of [buildReportMarkdown(empty), buildReportHtml(empty)]) {
      assert.match(report, /暂无明显风险/);
      assert.match(report, /未生成基准比对/);
      assert.match(report, /本次审查未开启隐私护盾，合同原文发送给了模型服务/);
      assert.match(report, /快速（七维并行）/);
      assert.doesNotMatch(report, /undefined|null|应排除的结论/);
    }
    assert.equal(JSON.parse(buildEvidenceJson(empty)).baseline, null);
  }
});

test('verification, review history, both applicability flags and cautious wording', () => {
  const tools = [false, true].map((applicable) => ({ ...high.tools[0], result: { applicable, law: '示例条文' } }));
  const risks = [{ ...medium, title: '违法或无效', verification: { status: 'unsupported' }, tools, status: 'upheld', challengeCount: 1 },
    { ...info, verification: { status: 'pending' } }];
  for (const report of [buildReportMarkdown({ ...input, risks }), buildReportHtml({ ...input, risks })]) {
    assert.match(report, /待核对：引文不足以支持完整结论/);
    assert.match(report, /逐句核验未完成/);
    assert.match(report, /建议先确认/);
    assert.match(report, /1 次（最近：维持）/);
    assert.match(report, /参照条文：示例条文/);
    assert.match(report, /依据：示例条文/);
    assert.doesNotMatch(report, /违法|无效/);
  }
});

test('download names discard path separators, reserved characters and long suffixes', () => {
  const name = reportFileName('../../etc/passwd?.pdf', 'md');
  assert.doesNotMatch(name, /[\\/?]/);
  assert.match(name, /^签约前审查报告-.*-\d{8}\.md$/);
  assert.match(reportFileName('', 'json'), /^签约前审查报告-合同-\d{8}\.json$/);
  assert.match(reportFileName('文'.repeat(45) + '.pdf', 'html'), /^签约前审查报告-文{40}-\d{8}\.html$/);
});
