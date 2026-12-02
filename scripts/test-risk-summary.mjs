import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeRisks } from '../src/lib/agent/risk-summary.ts';

function risk(id, level, start, end, issue = '条款约定的责任范围不明确。', title = '违约责任范围不明') {
  return { id, level, title, issue, quoteRange: { start, end } };
}

test('deduplicates contained quotes and overlaps strictly greater than 85 percent', () => {
  const primary = risk('primary', 'high', 0, 100);
  const contained = risk('contained', 'medium', 20, 40);
  const overlapping = risk('overlapping', 'medium', 14, 114);
  const boundary = risk('boundary', 'info', 15, 115);

  assert.deepEqual(summarizeRisks([contained, boundary, overlapping, primary]), [primary, boundary]);
});

test('keeps the more specific issue when overlapping risks have equal levels', () => {
  const vague = risk('vague', 'high', 0, 100, '该条款可能带来不确定的经济负担，并可能增加乙方的履约压力，影响其安排。');
  const specific = risk('specific', 'high', 20, 80, '第2条要求乙方在7日内支付50,000元。');

  assert.deepEqual(summarizeRisks([vague, specific]), [specific]);
});

test('keeps both effectiveness and breach-liability risks citing Article 7 verbatim', () => {
  const article = '七、本协议经甲乙双方签字（或盖章）后生效。双方应严格履行协议约定内容，若任何一方违约，均须承担违约责任。';
  const start = 120;
  const end = start + article.length;
  const effectiveness = risk('effectiveness', 'medium', start, end, '未明确学校签署是否为生效条件。', '协议生效条件未明确学校签章要求');
  const breach = risk('breach', 'medium', start, end, '任何一方违约均须承担责任，但责任范围不明确。', '第七条违约责任范围不清楚');
  const duplicate = risk('duplicate', 'info', start + 1, end, breach.issue, '违约责任范围不明');

  assert.deepEqual(summarizeRisks([effectiveness, breach, duplicate]), [breach, effectiveness]);
});

test('keeps different problems within the same topic and quote', () => {
  const excessiveAmount = risk('amount', 'high', 0, 100, '五万元违约金可能明显超过实际损失。', '违约金金额过高');
  const unclearTrigger = risk('trigger', 'medium', 0, 100, '条款没有说明哪种行为会触发罚款。', '违约金触发条件不明');

  assert.deepEqual(summarizeRisks([unclearTrigger, excessiveAmount]), [excessiveAmount, unclearTrigger]);
});

test('merges clear paraphrases of the same unilateral termination problem', () => {
  const first = risk('first', 'medium', 0, 100, '条款让一方承担解除后果。', '单方解除权仅约束乙方且甲方免责');
  const second = risk('second', 'high', 5, 105, '甲方可以提前三十日解除，乙方仍承担违约金。', '单方解约权仅约束乙方，甲方可无责解除');

  assert.deepEqual(summarizeRisks([first, second]), [second]);
});

test('sorts by level and caps the final summary at eight risks', () => {
  const info = Array.from({ length: 8 }, (_, index) => risk(`info-${index}`, 'info', index * 10, index * 10 + 9));
  const medium = risk('medium', 'medium', 100, 110);
  const high = risk('high', 'high', 110, 120);

  assert.deepEqual(summarizeRisks([...info, medium, high]), [high, medium, ...info.slice(0, 6)]);
});
