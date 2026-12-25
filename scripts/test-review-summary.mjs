import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { formatIssuesNote, getDecisionSummary, isCurrentHighRisk, isPartialReview, isPendingHigh, noSafetyAlerts } = await import('../src/lib/review-summary.ts');
const { normalizeRiskDraft, RiskItemSchema } = await import('../src/lib/llm/schema.ts');

function risk(level, start = 0, extra = {}) {
  return {
    level, id: String(start), dimensionId: 'd1', status: 'proposed', title: '条款需要确认',
    confidence: 'medium', quoteRange: { start, end: start + 10 }, quote: '双方书面协商确认。',
    issue: '原文未明确双方确认的时间。', advice: '请在签署前书面明确确认的时间。', statute: null,
    ...extra,
  };
}

test('待核高危单列，既不算说明也不进入已确认高危或必须先改清单', () => {
  const pending = risk('high', 1, { verification: { status: 'pending' } });
  const confirmed = risk('high', 2, { verification: { status: 'supported' } });
  const withdrawn = { ...pending, status: 'retracted' };
  assert.equal(isPendingHigh(pending), true);
  assert.deepEqual([pending, confirmed, withdrawn].filter(isCurrentHighRisk), [confirmed]);
  for (const n of [0, 1, 2, 3]) {
    const reminders = Array.from({ length: n }, (_, i) => risk('medium', 10 + i));
    const summary = getDecisionSummary([pending, withdrawn, ...reminders]);
    assert.deepEqual([summary.high, summary.pendingHigh, summary.medium, summary.info], [0, 1, n, 0]);
    assert.equal(summary.level, n >= 3 ? 'revise' : 'care');
    assert.match(summary.summary, /有 1 条待逐句核验，先核对原文/);
    assert.doesNotMatch(summary.label + summary.summary, /可以签|无高危|没有必须先改|暂无明显风险/);
    assert.deepEqual(summary.topFixes, reminders);
  }
  const mixed = getDecisionSummary([pending, confirmed, risk('info')]);
  assert.deepEqual([mixed.high, mixed.pendingHigh, mixed.info], [1, 1, 1]);
  assert.deepEqual(mixed.topFixes, [confirmed]);
});

test('结构自检不触发业务问题，普通文字中的使用也不代表转租', () => {
  const general = getDecisionSummary([]).questions;
  for (const title of ['条款编号重复', '条款编号跳号', '金额大小写不一致', '签约时点矛盾']) {
    const issue = title === '签约时点矛盾' ? '合同约定报到后签约。' : '同一组条款使用了相同编号。';
    const item = risk('info', 1, { title, issue, quote: '报酬、押金、转租及解除。' });
    assert.deepEqual(getDecisionSummary([item]).questions, general);
  }
  assert.deepEqual(getDecisionSummary([risk('info', 1, { issue: '使用了相同编号。' })]).questions, general);
});

test('长引文覆盖多个条款时，问题按风险标题匹配而不是按引文里的第一个关键词', () => {
  const long = '服务期：五年。违约金：伍万元。试用期：六个月。协议解除：甲方可提前三十日通知解除。';
  const list = [
    risk('high', 1, { title: '违反服务期或提前解除须付违约金五万元', quote: long }),
    risk('high', 2, { title: '甲方因经营需要可提前三十日通知解除且无需担责', quote: long }),
    risk('medium', 3, { title: '试用期约定存在条款错位', quote: long }),
    risk('medium', 4, { title: '签约时点矛盾', quote: '报到时间：报到后七日内签订劳动合同。' }),
  ];
  const questions = getDecisionSummary(list, undefined, 'tripartite').questions;
  assert.equal(questions.length, 3);
  assert.match(questions[0], /^关于「违反服务期或提前解除须付违约金五万元」，违约金按什么基数/);
  assert.match(questions[1], /^关于「甲方因经营需要可提前三十日通知解除且无需担责」，提前结束要提前几天说/);
  assert.match(questions[2], /^关于「试用期约定存在条款错位」，劳动合同期限多久/);
});

test('签前问题按合同类型隔离，未传类型仍匹配全部业务规则', () => {
  const general = getDecisionSummary([]).questions;
  for (const title of ['转租', '合租', '租金', '试用期', '违约金', '报酬', '知识产权', '竞业', '保险', '解除', '争议']) {
    const items = [risk('medium', 1, { title })];
    const expected = getDecisionSummary(items).questions;
    assert.notDeepEqual(expected, general);
    if (/转租|合租/.test(title)) assert.equal(expected[0], `关于「${title}」，能否转租/合租？需要谁书面同意？`);
    for (const type of ['internship', 'tripartite', 'lease']) {
      const allowed = /保险|解除|争议/.test(title) || (/租/.test(title) === (type === 'lease'));
      assert.deepEqual(getDecisionSummary(items, undefined, type).questions, allowed ? expected : general, title + type);
    }
  }
});

const partial = { reviewedPages: 1, totalPages: 5, missingPages: 4 };
const suspect = { reviewedPages: 2, totalPages: 2, missingPages: 0, issues: ['附则', '签字盖章页'] };

test('页数齐全但缺少章节时结论与安全体检都限定识别范围', () => {
  assert.ok(isPartialReview(suspect));
  const result = getDecisionSummary([], suspect);
  assert.equal(result.level, 'care');
  assert.equal(result.label, '已识别部分暂未发现明显风险');
  assert.equal(result.summary, '已识别 2 页，已识别部分暂未发现明显风险；但材料可能不完整：未看到附则、签字盖章页。建议补拍或补全后再进行完整审查。');
  assert.equal(noSafetyAlerts(suspect), '安全体检：已检查识别到的 2 页，未发现常见陷阱；但材料可能不完整（未看到附则、签字盖章页），未覆盖部分无法判断。');
  assert.deepEqual(getDecisionSummary([], { ...suspect, issues: [] }), getDecisionSummary([]));
});

test('缺章节时一两条提示建议核对，三条提示、高危及待核验保留原优先级', () => {
  for (const n of [1, 2]) {
    const result = getDecisionSummary(Array.from({ length: n }, (_, i) => risk('medium', i)), suspect);
    assert.equal(result.label, '材料可能不完整，请先核对');
    assert.ok(result.summary.includes(n + ' 处提示'));
    assert.match(result.summary, /未看到附则、签字盖章页/);
  }
  for (const risks of [[risk('high')], [1, 2, 3].map(i => risk('medium', i)), [risk('high', 0, { verification: { status: 'pending' } })]]) {
    const result = getDecisionSummary(risks, suspect);
    assert.equal(result.level, result.pendingHigh ? 'care' : 'revise');
    assert.equal(result.label, getDecisionSummary(risks).label);
    assert.match(result.summary, /材料可能不完整：未看到附则、签字盖章页，未覆盖部分无法判断。/);
  }
});

test('漏页和缺章节同时出现时保留两种说明', () => {
  const both = { ...partial, issues: suspect.issues };
  assert.equal(getDecisionSummary([], both).label, '材料不完整，无法判断');
  for (const text of [getDecisionSummary([], both).summary, getDecisionSummary([risk('high')], both).summary, noSafetyAlerts(both)]) {
    assert.match(text, /4 页.*未看到附则、签字盖章页/);
  }
});

for (const count of [0, 1, 2]) {
  test(`漏页且有 ${count} 条提示时，不给出可签结论`, () => {
    const risks = [risk('medium', 20), risk('medium', 5)].slice(0, count);
    const result = getDecisionSummary(risks, partial);
    assert.equal(result.level, 'care');
    assert.equal(result.label, '材料不完整，无法判断');
    assert.match(result.summary, /已识别 1 \/ 5 页.*还有 4 页未识别或未完成，无法判断整份合同风险/);
    assert.doesNotMatch(result.label + result.summary, /可以签|暂无明显风险|未发现明显不利条款/);
    assert.deepEqual(result.topFixes, risks.toReversed());
    assert.deepEqual(result.questions, getDecisionSummary(risks).questions);
    assert.deepEqual(getDecisionSummary(risks, { ...partial, totalPages: 1, missingPages: 0 }), getDecisionSummary(risks));
  });
}

test('漏页保留高危、三条提示及待核验结论的优先级，追加覆盖范围', () => {
  const pending = risk('high', 0, { verification: { status: 'pending' } });
  for (const risks of [[risk('high')], [pending, ...[1, 2, 3].map(i => risk('medium', i))], [pending]]) {
    const expected = getDecisionSummary(risks);
    const result = getDecisionSummary(risks, partial);
    assert.equal(result.level, risks[0] === pending && risks.length === 1 ? 'care' : 'revise');
    assert.equal(result.label, expected.label);
    assert.equal(result.summary, expected.summary + '已覆盖 1 / 5 页，未覆盖 4 页，未覆盖部分无法判断。');
  }
});

test('页数齐全但维度未完成时，区分未完成检查与未识别页', () => {
  const coverage = { reviewedPages: 1, totalPages: 1, missingPages: 0, incomplete: true };
  assert.equal(getDecisionSummary([], coverage).label, '材料不完整，无法判断');
  assert.match(getDecisionSummary([], coverage).summary, /部分审查未完成，无法判断整份合同风险/);
  assert.match(getDecisionSummary([risk('high')], coverage).summary, /部分审查未完成，未完成部分无法判断。$/);
});

test('decision thresholds include three reminders even without a high finding', () => {
  for (const [high, medium, info, level, label] of [
    [0, 0, 0, 'low', '暂无明显风险'], [0, 0, 4, 'low', '暂无明显风险'],
    [0, 1, 0, 'care', '可以签，注意留证'], [0, 2, 1, 'care', '可以签，注意留证'],
    [0, 3, 0, 'revise', '改完再签'], [1, 0, 0, 'revise', '改完再签'], [5, 3, 4, 'revise', '改完再签'],
  ]) {
    const rows = ['high', 'medium', 'info'].flatMap((kind, i) =>
      Array.from({ length: [high, medium, info][i] }, (_, j) => risk(kind, j)));
    const result = getDecisionSummary(rows);
    assert.deepEqual([result.level, result.label, result.high, result.medium, result.info], [level, label, high, medium, info]);
    assert.equal(result.high + result.medium + result.info, rows.length);
    assert.equal(result.topFixes.length, Math.min(3, high || medium));
    if (level === 'revise') assert.ok(result.summary.includes(`有 ${high + medium} 处`));
  }
});

for (const count of [3, 4]) {
  test(`without high findings, ${count} reminders prioritize up to three by source position`, () => {
    const reminders = [30, 10, 20, 40].slice(0, count).map((start) => risk('medium', start,
      start === 10 ? { confidence: 'low' } : { confidence: 'high', requiredKeyword: '期限' }));
    const result = getDecisionSummary(Object.freeze([risk('info'), ...reminders]));
    assert.equal(result.level, 'revise');
    assert.deepEqual([result.high, result.medium, result.info], [0, count, 1]);
    assert.equal(result.summary, `有 ${count} 处建议先改再签，改完再落笔更稳妥。`);
    assert.deepEqual(result.topFixes, [reminders[1], reminders[2], reminders[0]]);
  });
}

test('excludes retractions including those in history but counts pending challenges', () => {
  const active = risk('medium', 4, { status: 'challenged' });
  const result = getDecisionSummary([
    risk('high', 0, { status: 'retracted', title: '违约金' }),
    risk('high', 1, { challengeHistory: [{ decision: 'retract' }], issue: '押金' }),
    active, risk('info'),
  ]);
  assert.deepEqual([result.high, result.medium, result.info], [0, 1, 1]);
  assert.deepEqual(result.topFixes, [active]);
  assert.deepEqual(result.questions, getDecisionSummary([active]).questions);
  assert.equal(result.questions[0], '关于「条款需要确认」，这一条能否说明依据并协商调整？');
});

test('orders by evidence, mandatory hit, then source without mutating input', () => {
  const rows = Object.freeze([
    risk('high', 1, { confidence: 'low', requiredKeyword: '金额' }),
    risk('high', 2), risk('high', 50, { requiredKeyword: '期限' }),
    risk('high', 10, { requiredKeyword: '期限' }), risk('high', 80, { confidence: 'high' }),
    risk('medium', 0, { confidence: 'high' }),
  ]);
  assert.deepEqual(getDecisionSummary(rows).topFixes.map(({ id }) => id), ['80', '10', '50']);
  const care = [risk('medium', 0, { quoteRange: null }), risk('medium', 20)];
  assert.deepEqual(getDecisionSummary(care).topFixes, [care[1], care[0]]);
});

test('matches title, issue and quote, deduplicates, caps and fills questions', () => {
  const fallback = ['空白处是否都已填写并确认？', '签字盖章后我能否拿到一份原件？', '口头承诺的内容能否写进合同或附件？'];
  assert.deepEqual(getDecisionSummary([]).questions, fallback);
  const rent = risk('high', 0, { title: '押金退租', quote: '租金' });
  const q1 = '关于「押金退租」，押金什么时候退？可以扣哪些费用？';
  assert.deepEqual(getDecisionSummary([rent, rent]).questions, [q1, ...fallback.slice(0, 2)]);
  assert.deepEqual(getDecisionSummary([rent, risk('medium', 2, { issue: '服务期', quote: '加班' }),
    risk('info', 3, { title: '争议' })]).questions,
  [q1, '关于「条款需要确认」，违约金按什么基数、什么比例算？上限是多少？', '关于「争议」，协商不成去哪里解决？']);
});

test('三个问题按风险等级覆盖高危，不再被返回顺序挤掉', () => {
  const high = (id, title) => risk('high', id, { title });
  const list = [
    risk('medium', 1, { title: '违约金偏高' }),
    risk('medium', 2, { title: '试用期过长' }),
    high(3, '知识产权归单位'),
    high(4, '争议管辖'),
    high(5, '户口不承诺'),
    risk('medium', 6, { title: '单方解除' }),
  ];
  const questions = getDecisionSummary(list, undefined, 'tripartite').questions;
  assert.equal(questions.length, 3);
  assert.match(questions[0], /^关于「知识产权归单位」，哪些成果归单位/);
  assert.match(questions[1], /^关于「争议管辖」，协商不成去哪里解决/);
  assert.match(questions[2], /^关于「户口不承诺」，户口和档案怎么安排/);
  const single = getDecisionSummary([high(1, '单位不承诺解决户口')], undefined, 'tripartite').questions;
  assert.match(single[0], /^关于「单位不承诺解决户口」，户口和档案怎么安排/);
  assert.deepEqual(single.slice(1), ['空白处是否都已填写并确认？', '签字盖章后我能否拿到一份原件？']);
});

test('问题标题不把断言式措辞带入引号，保留风险原始标题', () => {
  const item = risk('high', 1, { title: '违法或无效' });
  assert.match(getDecisionSummary([item]).questions[0], /^关于「〔措辞略〕或〔措辞略〕」/);
  assert.equal(item.title, '违法或无效');
});

test('risk schema accepts legacy data and retains optional evidence through JSON', () => {
  const old = risk('high');
  assert.equal(RiskItemSchema.parse(old).verification, undefined);
  const verification = { status: 'supported', missing: [], edit: { status: 'ready', before: '前', after: '后', problems: [] } };
  const retrieval = { query: '期限', selectedId: 'x', candidates: [{ id: 'x', code: '示例', article: '第一条', selected: true }] };
  const parsed = RiskItemSchema.parse(JSON.parse(JSON.stringify({ ...old, verification, retrieval, approxSourcePage: 4 })));
  assert.equal(parsed.approxSourcePage, 4);
  assert.deepEqual(parsed.verification, verification);
  assert.deepEqual(parsed.retrieval, retrieval);
  for (const status of ['pending', 'unsupported']) {
    const restored = normalizeRiskDraft({ ...parsed, verification: { ...verification, status } });
    assert.equal(restored.confidence, 'low');
    assert.equal(restored.level, 'high');
  }
  assert.equal(normalizeRiskDraft({ ...parsed, verification: { status: 'pending' } }).confidence, 'medium');
});

test('签章信息不完整独立表述，结论和体检保持一致', () => {
  for (const missing of [[], ['附则', '基本信息']]) {
    const issues = [...missing, '签章信息不完整'];
    const expected = missing.length ? '未看到附则、基本信息；签章信息不完整' : '签章信息不完整';
    assert.equal(formatIssuesNote(issues), expected);
    const coverage = { ...suspect, issues };
    for (const note of [getDecisionSummary([], coverage).summary, noSafetyAlerts(coverage)]) {
      assert.ok(note.includes(expected));
      assert.doesNotMatch(note, /未看到签章信息不完整/);
    }
  }
});

test('照片多页区域经风险 schema 和 JSON 往返保留并校验范围', () => {
  const approxRegions = [
    { approxPage: 1, approxSourcePage: 2, top: 0.6, bottom: 1, percent: 0.8 },
    { approxPage: 2, top: 0, bottom: 0.2, percent: 0.1 },
  ];
  const item = { ...risk('medium'), approxRegions };
  assert.deepEqual(RiskItemSchema.parse(JSON.parse(JSON.stringify(item))).approxRegions, approxRegions);
  for (const invalid of [{ approxPage: 0 }, { approxSourcePage: 1.1 }, { top: -1 }, { bottom: 2 }, { percent: 3 }]) {
    assert.equal(RiskItemSchema.safeParse({ ...item, approxRegions: [{ ...approxRegions[0], ...invalid }] }).success, false);
  }
});
