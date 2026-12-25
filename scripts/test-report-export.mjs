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

test('实习协议导出问题排除编号自检与租房问题，未传类型仍可匹配转租', () => {
  const duplicate = { ...info, title: '条款编号重复', issue: '同一组条款使用了相同编号。', quote: '6.双方核对。' };
  const data = { ...input, risks: [duplicate, { ...info, id: '5', title: '转租安排', quote: '转租须确认。' }] };
  const internship = { ...data, contractType: 'internship' };
  assert.deepEqual(buildReportModel(internship).decision.questions, getDecisionSummary([]).questions);
  for (const build of [buildReportMarkdown, buildReportHtml]) {
    assert.doesNotMatch(build(internship), /能否转租\/合租/);
    assert.match(build(data), /能否转租\/合租/);
  }
});

function settingsLog(...messages) {
  return messages.map((message, index) => ({ id: String(index), at: index, type: 'system', message }));
}

test('导出沿用本次深度审查和脱敏数量，切换开关不改变已发生的事实', () => {
  const auditLog = settingsLog('隐私护盾：已在本机脱敏 19 处（姓名 19 处）', '审查模式：深度（两阶段核验）');
  for (const [mode, privacy] of [
    ['deep', { shieldEnabled: true, redactionCount: 19, stats: { name: 19 } }],
    ['fast', { shieldEnabled: false, redactionCount: 0 }],
  ]) {
    const data = { ...input, mode, privacy, auditLog };
    const json = buildEvidenceJson(data);
    for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
      assert.match(report, /审查模式：深度（两阶段核验）/);
      assert.match(report, /隐私护盾：已在本机脱敏 19 处/);
      assert.doesNotMatch(report, /未开启|合同原文发送给了模型服务|快速（七维并行）/);
    }
    assert.doesNotMatch(json, /未开启|合同原文发送给了模型服务/);
    const evidence = JSON.parse(json);
    assert.equal(evidence.contract.mode, 'deep');
    assert.deepEqual(evidence.privacy, { ...privacy, shieldEnabled: true, redactionCount: 19 });
  }
});

test('按日志中各自最后一条设置导出快速和关闭状态，移除当前护盾统计', () => {
  const auditLog = settingsLog('审查模式：深度（两阶段核验）', '隐私护盾：已在本机脱敏 19 处',
    '隐私护盾已关闭，合同原文将发送给模型', '审查模式：快速（七维并行）', '签前核对：隐私护盾已在本机脱敏 8 处');
  const data = { ...input, auditLog };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.match(report, /审查模式：快速（七维并行）/);
    assert.match(report, /隐私护盾：未开启/);
    assert.match(report, /合同原文发送给了模型服务/);
    assert.doesNotMatch(report, /深度|已在本机脱敏/);
  }
  const evidence = JSON.parse(buildEvidenceJson(data));
  assert.equal(evidence.contract.mode, 'fast');
  assert.deepEqual(evidence.privacy, { shieldEnabled: false, redactionCount: 0 });
});

test('仅有一类设置日志时另一类独立回退，护盾未写数量按 0 处', () => {
  const evidence = (message) => JSON.parse(buildEvidenceJson({ ...input, auditLog: settingsLog(message) }));
  assert.deepEqual(evidence('审查模式：快速').privacy, input.privacy);
  const shieldOnly = evidence('隐私护盾：已开启');
  assert.equal(shieldOnly.contract.mode, input.mode);
  assert.deepEqual(shieldOnly.privacy, { ...input.privacy, redactionCount: 0 });
});

test('漏页报告标明合同总页数、审查范围和未检查的页数，不给出低风险结论', () => {
  const coverage = { reviewedPages: 1, totalPages: 5, missingPages: 4 };
  const data = { ...input, pageCount: 1, totalPages: 1, risks: [], safety: { alerts: [], checked: [] }, coverage };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.match(report, /合同文件：三方协议.pdf（共 5 页）/);
    assert.match(report, /审查覆盖：已覆盖 1 \/ 5 页（未覆盖 4 页，未覆盖部分无法判断）/);
    assert.match(report, /签前结论：材料不完整，无法判断/);
    assert.match(report, /安全体检：仅检查了已覆盖的 1 \/ 5 页，未发现常见招聘\/租房陷阱；未覆盖的 4 页未检查/);
    assert.match(report, /材料可能不完整，暂无法列出完整修改项，请补全或补拍后重新审查。/);
    assert.doesNotMatch(report, /暂无明显风险|可以签|安全体检：未发现常见|暂无需要修改/);
  }
  const evidence = JSON.parse(buildEvidenceJson(data));
  assert.deepEqual(evidence.coverage, coverage);
  assert.equal(evidence.contract.totalPages, 5);
  assert.equal(evidence.decision.label, '材料不完整，无法判断');
  assert.match(evidence.decision.summary, /还有 4 页/);
  assert.ok(!('coverage' in JSON.parse(buildEvidenceJson(input))));
});

test('照片疑缺章节时报告覆盖行、体检、清单和证据包同步披露', () => {
  const coverage = { reviewedPages: 2, totalPages: 2, missingPages: 0, issues: ['附则', '签字盖章页'] };
  const data = { ...input, pageCount: 2, risks: [], safety: { alerts: [], checked: [] }, coverage };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.match(report, /审查覆盖：已覆盖 2 \/ 2 页，材料可能不完整：未看到附则、签字盖章页/);
    assert.match(report, /签前结论：已识别部分暂未发现明显风险/);
    assert.match(report, /安全体检：已检查识别到的 2 页，未发现常见招聘\/租房陷阱；但材料可能不完整（未看到附则、签字盖章页）/);
    assert.match(report, /材料可能不完整，暂无法列出完整修改项，请补全或补拍后重新审查。/);
    assert.doesNotMatch(report, /暂无明显风险|暂无需要修改/);
  }
  const evidence = JSON.parse(buildEvidenceJson(data));
  assert.deepEqual(evidence.coverage, coverage);
  assert.equal(evidence.decision.label, '已识别部分暂未发现明显风险');
  assert.match(evidence.decision.summary, /附则、签字盖章页。建议补拍/);
});

test('维度未完成时两种可读报告均限定体检范围，完整覆盖时保留原文案', () => {
  for (const build of [buildReportMarkdown, buildReportHtml]) {
    const coverage = { reviewedPages: 4, totalPages: 4, missingPages: 0 };
    const data = { ...input, risks: [], safety: { alerts: [], checked: [] }, coverage };
    assert.match(build(data), /安全体检：未发现常见招聘\/租房陷阱/);
    assert.match(build(data), /暂无需要修改的条款/);
    const report = build({ ...data, coverage: { ...coverage, incomplete: true } });
    assert.match(report, /仅检查了已覆盖的 4 \/ 4 页.*部分检查未完成，不能据此判断整份合同安全/);
    assert.doesNotMatch(report, /未覆盖的 0 页|暂无明显风险/);
  }
});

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

test('待核高危保留原文、定位和核验状态，独立分组且不进入对外修改清单', () => {
  const pending = { ...high, verification: { status: 'pending' } };
  const data = { ...input, risks: [pending] };
  const model = buildReportModel(data);
  assert.deepEqual([model.high, model.pendingHigh, model.info], [0, 1, 0]);
  assert.deepEqual(model.checklist, []);
  assert.equal(model.groups.find(g => g.level === 'high').items.length, 0);
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.match(report, /高危线索 · 待核验（1 条）/);
    assert.match(report, /有 1 条待逐句核验，先核对原文/);
    assert.ok(report.replace(/\n\s*> /gu, '\n').includes(pending.quote));
    assert.doesNotMatch(report, /必须先改|可以签|暂无明显风险|暂无需要修改/);
  }
  const evidence = JSON.parse(buildEvidenceJson(data));
  assert.deepEqual(evidence.risks, [pending]);
  assert.equal(evidence.decision.pendingHigh, 1);
  assert.deepEqual(evidence.decision.topFixes, []);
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

test('verbatim contract evidence is escaped independently of generated assessments', () => {
  const quote = '复印无效。因违法被追究刑事责任。';
  const risks = [{ ...high, quote, issue: `请核对「${quote}」的范围。`, advice: '违法或无效，请重新协商。' }];
  const safety = { alerts: [{ severity: 'medium', title: '违法', reason: '无效', suggestion: '违法',
    quote: '安全引文无效<&>' }] };
  const diffs = [{ ...baseline.diffs[0], reason: '违法', baselineClause: { text: '示范文本无效<&>' },
    userClause: { quote: '合同原文违法<&>' } }];
  const data = { ...input, risks, safety, baseline: { ...baseline, diffs } };
  for (const report of [buildReportMarkdown(data), buildReportHtml(data)]) {
    assert.ok(report.includes(`原文：“${quote}”`));
    assert.equal(report.split(quote).length - 1, 5);
    for (const raw of ['安全引文无效', '示范文本无效', '合同原文违法']) assert.ok(report.includes(raw + '&lt;&amp;&gt;'));
    assert.doesNotMatch(report, /复印〔措辞略〕|因〔措辞略〕|违法或无效|<&>/);
    assert.equal(report.split('〔措辞略〕或〔措辞略〕').length - 1, 3);
    assert.match(report, /理由：〔措辞略〕/);
    assert.match(report, /需要核实 · 〔措辞略〕/);
    assert.match(report, /原因：〔措辞略〕/);
    assert.match(report, /建议：〔措辞略〕/);
  }
  const json = JSON.parse(buildEvidenceJson(data));
  assert.equal(json.risks[0].quote, quote);
  assert.equal(json.risks[0].advice, risks[0].advice);
  assert.deepEqual(json.safety, safety);
  assert.deepEqual(json.baseline.diffs, diffs);
});

test('Markdown keeps formatting characters and links in a quote literal', () => {
  const quote = '复印无效。**原文** [附件](file) 甲方____';
  const data = { ...input, risks: [{ ...high, quote }] };
  assert.ok(buildReportMarkdown(data).includes(String.raw`复印无效。\*\*原文\*\* [附件\](file) 甲方\_\_\_\_`));
  assert.ok(buildReportHtml(data).includes(quote));
  assert.equal(JSON.parse(buildEvidenceJson(data)).risks[0].quote, quote);
});

test('签章信息不完整在覆盖、体检和空清单中直接表述', () => {
  const coverage = { reviewedPages: 1, totalPages: 1, missingPages: 0, issues: ['附则', '签章信息不完整'] };
  const data = { ...input, risks: [], safety: { alerts: [], checked: [] }, coverage };
  const model = buildReportModel(data);
  for (const note of [model.metadata.at(-1), model.noAlerts, model.decision.summary]) {
    assert.match(note, /未看到附则；签章信息不完整/);
  }
  assert.match(model.emptyChecklist, /签章信息不完整/);
  coverage.issues = ['签章信息不完整'];
  for (const build of [buildReportMarkdown, buildReportHtml, buildEvidenceJson]) {
    assert.match(build(data), /签章信息不完整/);
    assert.doesNotMatch(build(data), /未看到签章信息不完整/);
  }
});

test('多段高亮只保留在本机，证据包风险和优先项仍使用原定位摘要', () => {
  const legacy = { ...high, approxPage: 1, approxSourcePage: 2, approxPercent: 0.5 };
  const photo = { ...legacy, approxRegions: [{ approxPage: 1, approxSourcePage: 2, top: 0.4, bottom: 0.6, percent: 0.5 }] };
  assert.equal(buildEvidenceJson({ ...input, risks: [photo] }), buildEvidenceJson({ ...input, risks: [legacy] }));
  assert.equal(photo.approxRegions.length, 1);
});
