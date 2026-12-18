import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { getDecisionSummary } = await import('../src/lib/review-summary.ts');
const { normalizeRiskDraft, RiskItemSchema } = await import('../src/lib/llm/schema.ts');

function risk(level, start = 0, extra = {}) {
  return {
    level, id: String(start), dimensionId: 'd1', status: 'proposed', title: '条款需要确认',
    confidence: 'medium', quoteRange: { start, end: start + 10 }, quote: '双方书面协商确认。',
    issue: '原文未明确双方确认的时间。', advice: '请在签署前书面明确确认的时间。', statute: null,
    ...extra,
  };
}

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
  assert.deepEqual(result.questions, getDecisionSummary([]).questions);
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
  const fallback = ['空白处是否都已填写并确认？', '签字盖章后我能否拿到一份原件？', '金额大小写是否一致？'];
  assert.deepEqual(getDecisionSummary([]).questions, fallback);
  const rent = risk('high', 0, { title: '押金退租', quote: '租金' });
  const question = '押金什么时候退？可以扣哪些费用？';
  assert.deepEqual(getDecisionSummary([rent, rent]).questions, [question, ...fallback.slice(0, 2)]);
  assert.deepEqual(getDecisionSummary([rent, risk('medium', 2, { issue: '服务期', quote: '加班' }),
    risk('info', 3, { title: '争议' })]).questions,
  [question, '违约金按什么基数、什么比例算？上限是多少？', '加班是补休还是付报酬？按什么标准算？']);
});

test('risk schema accepts legacy data and retains optional evidence through JSON', () => {
  const old = risk('high');
  assert.equal(RiskItemSchema.parse(old).verification, undefined);
  const verification = { status: 'supported', missing: [], edit: { status: 'ready', before: '前', after: '后', problems: [] } };
  const retrieval = { query: '期限', selectedId: 'x', candidates: [{ id: 'x', code: '示例', article: '第一条', selected: true }] };
  const parsed = RiskItemSchema.parse(JSON.parse(JSON.stringify({ ...old, verification, retrieval })));
  assert.deepEqual(parsed.verification, verification);
  assert.deepEqual(parsed.retrieval, retrieval);
  for (const status of ['pending', 'unsupported']) {
    const restored = normalizeRiskDraft({ ...parsed, verification: { ...verification, status } });
    assert.equal(restored.confidence, 'low');
    assert.equal(restored.level, 'high');
  }
  assert.equal(normalizeRiskDraft({ ...parsed, verification: { status: 'pending' } }).confidence, 'medium');
});
