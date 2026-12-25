import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { prepareReviewEdit } = await import('../src/lib/agent/two-stage-edit.ts');

const repair = '租赁房屋、装饰装修及附属设施损坏\n或丢失的，由乙方修复并承担相关费用。';
const ownerRepair = '乙方不予修复的，由甲方组织修复，所产生的修复费用从乙方的租赁保证金中扣除，不足部分由乙方补足。';
const section = '8.2甲方有权通过上门巡查核查房屋使用情况。';
const fullText = `房屋租赁合同\n${section}\n第十二条合同终止\n${repair}${ownerRepair}`;
const edit = (operation, anchor, replacement, negotiationItems = []) => ({ operation, anchor, replacement, negotiationItems });

test('replaces the full repair sentence across a PDF line break', () => {
  const replacement = '因乙方过错造成租赁房屋、装饰装修及附属设施损坏或丢失的，由乙方修复并承担相关费用。';
  const checked = prepareReviewEdit(fullText, edit('replace', repair.replace('\n', ''), replacement));
  assert.equal(checked.status, 'ready');
  assert.equal(checked.before, fullText);
  assert.equal(checked.after, fullText.replace(repair, replacement));
  assert.ok(checked.advice.includes(replacement));
  assert.ok(checked.after.includes(ownerRepair));
});

test('rejects the middle-of-sentence insertion and a full replacement containing the same malformed result', () => {
  const clipped = prepareReviewEdit(fullText, edit('insertAfter', '损坏或丢失的', '因乙方过错造成的。'));
  assert.equal(clipped.status, 'invalid');
  assert.match(clipped.reason, /完整原句/u);
  const nested = prepareReviewEdit(fullText, edit('replace', repair,
    '租赁房屋、装饰装修及附属设施损坏或丢失的因乙方过错造成的，由乙方修复并承担相关费用。'));
  assert.equal(nested.status, 'invalid');
  assert.match(nested.reason, /语句衔接/u);
});

test('preserves an existing section number and supports both precise deletion and complete insertion', () => {
  const insert = '甲方巡查前应当通知乙方，并说明巡查事项。';
  const inserted = prepareReviewEdit(fullText, edit('insertAfter', section.slice(3), insert));
  assert.equal(inserted.status, 'ready');
  assert.equal(inserted.after, fullText.replace(section, section + insert));
  assert.equal(prepareReviewEdit(fullText, edit('replace', section, '8.3甲方应当提前通知乙方。')).status, 'invalid');
  const deleted = prepareReviewEdit(fullText, edit('delete', '、装饰装修', ''));
  assert.equal(deleted.status, 'ready');
  assert.equal(deleted.after, fullText.replace('、装饰装修', ''));
  assert.match(deleted.advice, /删除「、装饰装修」/u);
  const ambiguous = prepareReviewEdit(fullText + '\n' + section.replace('核查', '核\n查'),
    edit('insertAfter', section, insert));
  assert.equal(ambiguous.status, 'invalid');
  assert.match(ambiguous.reason, /唯一定位/u);
});

test('puts an undecided rate, limit, time or frequency in negotiation without reproducing guessed parameters', () => {
  const proposed = '甲方应在 X 日内修复房屋，每月巡查2次，扣款按修复费用的百分之 X 计算，最高400元。';
  const checked = prepareReviewEdit(fullText, edit('replace', ownerRepair, proposed));
  assert.equal(checked.status, 'negotiate');
  assert.match(checked.advice, /待协商.*费率.*上限.*期限.*频次/u);
  assert.doesNotMatch(checked.advice, /[Xx]|400元|2次/u);
  const named = prepareReviewEdit(fullText, edit('negotiate', ownerRepair, '', ['每月巡查频次', '修复费扣款上限']));
  assert.equal(named.status, 'negotiate');
  assert.match(named.advice, /每月巡查频次、修复费扣款上限/u);
  for (const formula of ['违约金总额以迟延缴纳租金数额为限。', '逾期付款的违约金按贷款市场报价利率计算。']) {
    const formulaEdit = prepareReviewEdit(fullText, edit('insertAfter', ownerRepair, formula));
    assert.equal(formulaEdit.status, 'negotiate');
    assert.ok(!formulaEdit.advice.includes(formula));
  }
});

test('rejects generic wording, examples and blanks without a decision item', () => {
  for (const replacement of ['建议明确责任和费用。', '例如：乙方承担费用。', '甲方承担____。']) {
    const checked = prepareReviewEdit(fullText, edit('replace', ownerRepair, replacement));
    assert.equal(checked.status, 'invalid');
    assert.match(checked.advice, /^该条建议未通过试改复核.*写回合同。$/u);
    assert.ok(!checked.advice.includes(checked.reason));
  }
});

test('restores an insertion anchor to the beginning of its sentence without changing the insertion point', () => {
  const refund = '乙方办完退房手续后，甲方应当将剩余保证金无息退还给乙方。';
  const refundText = `保证金是乙方履约的担保。\n${refund}\n甲方不得无故扣留保证金。`;
  const reimbursementDetails = '甲方应向乙方提供保证金的结算明细。';
  const checked = prepareReviewEdit(refundText, edit('insertAfter', refund.split('，')[1], reimbursementDetails));
  assert.equal(checked.status, 'ready');
  assert.equal(checked.after, refundText.replace(refund, refund + reimbursementDetails));
  assert.ok(checked.advice.includes(refund));
});

test('rejects a new item number and requires ordinary inspection or repair edits to respect the emergency exception', () => {
  assert.equal(prepareReviewEdit(fullText, edit('insertAfter', section, '甲方应提前通知乙方。8.3甲方应出具记录。')).status, 'invalid');
  const regularRepair = '甲方维修本房屋及相邻房屋时，乙方应予以积极协助。';
  const repairText = `需紧急维修且无法通知乙方时，甲方可进屋紧急维修。\n${regularRepair}`;
  const ordinaryNotice = '甲方需要进入租赁房屋维修的，应提前通知乙方拟进入时间。';
  const invalid = prepareReviewEdit(repairText, edit('insertAfter', regularRepair, ordinaryNotice));
  assert.equal(invalid.status, 'invalid');
  assert.match(invalid.reason, /紧急维修例外/u);
  const preserved = prepareReviewEdit(repairText, edit('insertAfter', regularRepair, `除前句约定的紧急维修外，${ordinaryNotice}`));
  assert.equal(preserved.status, 'ready');
});

test('classifies a blank fee or unspecified calendar-day deadline as subject to negotiation', () => {
  for (const replacement of ['甲方应当提前 X 个日历日通知。', '甲方应提前若干日书面通知。', '乙方应缴纳修复费用，具体费用待填。']) {
    const checked = prepareReviewEdit(fullText, edit('insertAfter', ownerRepair, replacement));
    assert.equal(checked.status, 'negotiate');
    assert.doesNotMatch(checked.advice, /X|若干|待填/u);
  }
});
