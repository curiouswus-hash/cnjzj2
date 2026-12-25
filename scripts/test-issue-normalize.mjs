import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { checkReviewIssue, issueSentences, normalizeIssueOmissionSentences } =
  await import('../src/lib/agent/two-stage-verification.ts');
after(() => loader.deregister());

const quote = '3.乙\n方提前退租的，押金不予退还，并应支付两个月租金作为违约金。';
const issue = '乙方提前退租时押金不予退还，并应支付两个月租金作为违约金。原文未约定押金是否可抵扣违约金，也未约定甲方因乙方提前退租实际损失少于两个月租金时的处理。';

function checksFor(text) {
  return issueSentences(text).map((_, index) => ({ index, evidence: [quote], missing: [] }));
}

test('lease-02-3 的并列缺失判断分别核验，旧的两句证据不能充当三句证据', () => {
  const original = checkReviewIssue(issue, quote, checksFor(issue));
  assert.equal(original.status, 'unsupported');
  assert.match(original.missing.join(''), /事实与缺失判断须分句/u);
  const clean = normalizeIssueOmissionSentences(issue);
  assert.match(clean, /押金是否可抵扣违约金。原文未约定甲方因/u);
  assert.doesNotMatch(clean, /，也未约定/u);
  assert.equal(checkReviewIssue(clean, quote, checksFor(issue)).status, 'pending');
  assert.deepEqual(checkReviewIssue(clean, quote, checksFor(clean)), { status: 'supported', missing: [] });
});

test('lease-02-3 缺失与乙方负担推断分句后仍须三句证据', () => {
  const text = '乙方提前退租时押金不予退还，并另付两个月租金违约金。原文未约定押金是否可抵扣违约金，乙方可能同时承担押金不退与两个月租金两项负担。';
  assert.match(checkReviewIssue(text, quote, checksFor(text)).missing.join(''), /事实与缺失判断须分句/u);
  const clean = normalizeIssueOmissionSentences(text);
  assert.equal(clean, text.replace('抵扣违约金，乙方', '抵扣违约金。乙方'));
  assert.equal(checkReviewIssue(clean, quote, checksFor(text)).status, 'pending');
  assert.deepEqual(checkReviewIssue(clean, quote, checksFor(clean)), { status: 'supported', missing: [] });
  assert.equal(normalizeIssueOmissionSentences('原文未提及退款期限，则乙方可能延迟收款。'), '原文未提及退款期限。乙方可能延迟收款。');
  const unchanged = '原文未约定退款期限，无法核对是否逾期。';
  assert.equal(normalizeIssueOmissionSentences(unchanged), unchanged);
});

test('原文未提及和未约定可混合连续拆分，重复规范化结果不变', () => {
  const clean = normalizeIssueOmissionSentences('原文未提及期限，未约定金额， 也 未提及通知方式。。');
  assert.equal(clean, '原文未提及期限。原文未约定金额。原文未提及通知方式。');
  assert.equal(normalizeIssueOmissionSentences(clean), clean);
  assert.equal(normalizeIssueOmissionSentences('约定押金，也未约定退款。'), '约定押金，也未约定退款。');
});

test('保留缺失句中的补充说明、推断和条件，原有逗号核验仍生效', () => {
  for (const text of [
    '原文未约定违约金的数额或计算方式，与补充协议约定的8,000元并存',
    '原文未约定月租金金额，无法核对押金是否超过两个月租金',
    '原文未约定未投保或保险范围不足时，丙方人身伤害损失如何分担',
    '原文未约定日均报酬标准如何确定，丙方难以核对报酬是否足额',
  ]) {
    assert.equal(normalizeIssueOmissionSentences(text), text);
    assert.match(checkReviewIssue(text, quote, checksFor(text)).missing.join(''), /事实与缺失判断须分句/u);
  }
});
