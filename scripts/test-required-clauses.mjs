import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findMissingKeywords, findRequiredClauses, findUnreviewedKeywords, resolveRequiredKeyword } from '../src/lib/agent/required-clauses.ts';
import { summarizeRisks } from '../src/lib/agent/risk-summary.ts';

test('matches required clauses for the contract type across PDF line breaks and the entire text', () => {
  const text = `${'合同正文。'.repeat(2000)}违约金、服务期、试\n用期、单方解除、报酬、工时、人身意外、成果归属、保密、竞\n业限制、押金、租金调整、维修、提前解约。`;
  assert.deepEqual(findRequiredClauses(text, 'tripartite'), [
    { keyword: '违约金', dimensionName: '服务期与违约金' },
    { keyword: '服务期', dimensionName: '服务期与违约金' },
    { keyword: '试用期', dimensionName: '岗位薪酬与试用期' },
    { keyword: '单方解除', dimensionName: '解除权与条件' },
    { keyword: '竞业', dimensionName: '竞业限制与保密' },
    { keyword: '保密', dimensionName: '竞业限制与保密' },
  ]);
  assert.deepEqual(findRequiredClauses(text, 'internship'), [
    { keyword: '报酬', dimensionName: '报酬与工时' },
    { keyword: '工时', dimensionName: '报酬与工时' },
    { keyword: '人身意外', dimensionName: '安全与保险' },
    { keyword: '成果归属', dimensionName: '成果与知识产权归属' },
    { keyword: '保密', dimensionName: '保密与竞业' },
    { keyword: '竞业', dimensionName: '保密与竞业' },
  ]);
  assert.deepEqual(findRequiredClauses(text, 'lease'), [
    { keyword: '押金', dimensionName: '押金与退还' },
    { keyword: '租金调整', dimensionName: '租金与调整机制' },
    { keyword: '维修', dimensionName: '维修与费用分担' },
    { keyword: '提前解约', dimensionName: '提前解约与违约责任' },
  ]);
});

test('requires both quoted and discussed evidence and credits one keyword per finding', () => {
  const risk = { title: '服务期绑定违约金', quote: '合同约定服务期，提前结束须支付违约金。', issue: '服务期内解除协议会触发违约金。' };
  const keywords = ['服务期', '违约金', '试用期'];
  assert.equal(resolveRequiredKeyword(risk, keywords), undefined);
  assert.equal(resolveRequiredKeyword({ ...risk, requiredKeyword: '违约金' }, keywords), '违约金');
  assert.equal(resolveRequiredKeyword({ ...risk, requiredKeyword: '试用期' }, keywords), undefined);
  assert.equal(resolveRequiredKeyword({ ...risk, issue: '解除协议会触发费用。', title: '违约金触发条件' }, keywords), '违约金');
});

test('supplemental review excludes checked keywords and keywords supported by a located finding', () => {
  const risks = [
    { requiredKeyword: '服务期', quoteRange: { start: 4, end: 25 } },
    { requiredKeyword: '违约金', quoteRange: null },
  ];
  assert.deepEqual(findUnreviewedKeywords(['服务期', '违约金', '试用期'], risks, new Set(['试用期'])), ['违约金']);
});

test('recognizes a unilateral termination finding without starting a duplicate supplemental review', () => {
  const risk = {
    title: '单位可提前三十日通知解除且免责',
    issue: '甲方因经营需要可提前通知解除。录用安排可能落空。按解除条件评估。',
    quote: '单方解除约定仅约束乙方。甲方因经营需要，可提前三十日书面通知乙方解除。',
  };
  assert.equal(resolveRequiredKeyword(risk, ['单方解除']), '单方解除');
  assert.equal(resolveRequiredKeyword({ ...risk, quote: '双方约定争议处理途径。' }, ['单方解除']), undefined);
});

test('a required hit is flagged only when the dimension has no card or check marker', () => {
  assert.deepEqual(findMissingKeywords(['押金'], 0, false), ['押金']);
  assert.deepEqual(findMissingKeywords(['押金'], 0, true), []);
  assert.deepEqual(findMissingKeywords(['押金'], 1, false), []);
  assert.deepEqual(findMissingKeywords([], 0, false), []);
});

test('summary keeps required findings despite overlap in other dimensions', () => {
  const shared = { title: '违约金触发条件', issue: '提前解约会承担约定金额。', quoteRange: { start: 1, end: 30 } };
  const ordinary = Array.from({ length: 9 }, (_, index) => ({ ...shared, title: `${shared.title}${index}`, level: 'high' }));
  const required = ['d1', 'd2'].map((dimensionId) => ({ ...ordinary[0], dimensionId, level: 'info', requiredKeyword: '违约金' }));
  assert.deepEqual(summarizeRisks([...ordinary, ...required]), [...ordinary, ...required]);
});
