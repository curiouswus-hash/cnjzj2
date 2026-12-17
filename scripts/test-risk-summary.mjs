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

  assert.deepEqual(summarizeRisks([contained, boundary, overlapping, primary]), [boundary, primary]);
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

  assert.deepEqual(summarizeRisks([effectiveness, breach, duplicate]), [effectiveness, breach]);
});

test('keeps different problems within the same topic and quote', () => {
  const excessiveAmount = risk('amount', 'high', 0, 100, '五万元违约金可能明显超过实际损失。', '违约金金额过高');
  const unclearTrigger = risk('trigger', 'medium', 0, 100, '条款没有说明哪种行为会触发罚款。', '违约金触发条件不明');

  assert.deepEqual(summarizeRisks([unclearTrigger, excessiveAmount]), [unclearTrigger, excessiveAmount]);
});

test('merges clear paraphrases of the same unilateral termination problem', () => {
  const first = risk('first', 'medium', 0, 100, '条款让一方承担解除后果。', '单方解除权仅约束乙方且甲方免责');
  const second = risk('second', 'high', 5, 105, '甲方可以提前三十日解除，乙方仍承担违约金。', '单方解约权仅约束乙方，甲方可无责解除');

  assert.deepEqual(summarizeRisks([first, second]), [second]);
});

test('keeps every unique risk in input order', () => {
  const info = Array.from({ length: 8 }, (_, index) => risk(`info-${index}`, 'info', index * 10, index * 10 + 9));
  const medium = risk('medium', 'medium', 100, 110);
  const high = risk('high', 'high', 110, 120);

  assert.deepEqual(summarizeRisks([...info, medium, high]), [...info, medium, high]);
});

test('merges similar overtime findings and keeps the high risk regardless of input order', () => {
  const high = risk('high', 'high', 0, 100, '实习期间加班不另付报酬，也不安排补休。', '加班不另付报酬也不安排补休');
  const medium = risk('medium', 'medium', 0, 100, '实习期间加班不另付报酬，也不补休。', '加班不另付报酬也不补休');
  assert.deepEqual(summarizeRisks([medium, high]), [high]);
  assert.deepEqual(summarizeRisks([high, medium]), [high]);
  assert.deepEqual(summarizeRisks([{ ...medium, requiredKeyword: '报酬' }, { ...high, requiredKeyword: '报酬' }]),
    [{ ...high, requiredKeyword: '报酬' }]);
});

test('requires over 60 percent quote overlap and at least 60 percent bigram similarity for different titles', () => {
  const high = risk('high', 'high', 0, 100, '甲乙丙丁戊', '第一处问题');
  const similar = risk('similar', 'medium', 39, 139, '甲 乙，丙丁己', '相近的问题');
  const boundary = { ...similar, quoteRange: { start: 40, end: 140 } };
  const different = { ...similar, issue: '甲乙丙丁己庚' };
  assert.deepEqual(summarizeRisks([high, similar]), [high]);
  assert.deepEqual(summarizeRisks([high, boundary]), [high, boundary]);
  assert.deepEqual(summarizeRisks([high, different]), [high, different]);
});

test('keeps distinct issues and conflicting mandatory keywords even on the same quote', () => {
  const term = risk('term', 'high', 0, 100, '约定的服务期过长，限制离职选择。', '服务期过长');
  const penalty = risk('penalty', 'medium', 0, 100, '提前离职须支付五万元违约金。', '违约金五万');
  assert.deepEqual(summarizeRisks([term, penalty]), [term, penalty]);
  const issue = '服务期内提前离职须支付五万元违约金。';
  const mandatory = [{ ...term, issue, requiredKeyword: '服务期' }, { ...penalty, issue, requiredKeyword: '违约金' }];
  assert.deepEqual(summarizeRisks(mandatory), mandatory);
});

test('an ordinary high risk cannot displace a near-duplicate mandatory penalty finding', () => {
  const high = risk('high', 'high', 0, 100, '提前解约须支付五万元违约金，金额与实际损失可能不符。', '违约金过高');
  const required = {
    ...risk('required', 'medium', 0, 100, '提前解约须支付五万元违约金，金额与实际损失不符。', '违约金五万元'),
    requiredKeyword: '违约金',
  };
  assert.deepEqual(summarizeRisks([high, required]), [high, required]);
  assert.deepEqual(summarizeRisks([required, high]), [required, high]);
});

test('keeps similar findings with conflicting deadlines or substituted pending titles', () => {
  const first = risk('first', 'high', 0, 100, '乙方在收到通知后三日内应书面提出异议。', '首次异议期限');
  const second = risk('second', 'medium', 0, 100, '乙方在收到通知后五日内应书面提出异议。', '再次异议期限');
  assert.deepEqual(summarizeRisks([first, second]), [first, second]);

  const pending = ['甲方应退还押金', '甲方应退还租金'].map((issue) =>
    risk(issue, 'medium', 0, 100, `${issue}。待核对：逐句引文核验未完成。`, '合同约定待核对'));
  assert.deepEqual(summarizeRisks(pending, (item) => item.issue), pending);
});
