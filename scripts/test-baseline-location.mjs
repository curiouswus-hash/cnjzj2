import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { describeBaselineDiffLocations } = await import('../src/lib/baseline/location.ts');
const { relatedBaselineRisks } = await import('../src/lib/baseline/related.ts');

function block(page, charStart) {
  const str = '一二三四五六七八九十';
  return {
    id: String(page), str, page, charStart, charEnd: charStart + str.length,
    rect: { page, x: 0, y: 0, w: 100, h: 16 },
  };
}

const options = {
  contractBlocks: [block(2, 0), block(3, 10)],
  templateBlocks: [block(5, 0), block(6, 10)],
  custom: true,
};
const modified = {
  id: 'diff', type: 'modified', title: '修改', reason: '', segments: [], direction: 'neutral', confidence: 'high',
  userClause: { article: '第2条', quote: '九十', quoteRange: { start: 8, end: 10 } },
  baselineClause: { id: 'original', article: '第三条', text: '一二', quoteRange: { start: 10, end: 12 } },
};

test('改写分别用合同和模板的文本块定位，结束位置不含下一页', () => {
  assert.deepEqual(describeBaselineDiffLocations(modified, options), {
    contract: '第 2 页 · 第 2 条', baseline: '第 6 页 · 第三条',
  });
});

test('缺失条款没有合同页码', () => {
  const diff = { ...modified, type: 'missing', userClause: undefined };
  assert.deepEqual(describeBaselineDiffLocations(diff, options), {
    contract: '无此约定', baseline: '第 6 页 · 第三条',
  });
});

test('新增条款没有模板位置', () => {
  const diff = { ...modified, type: 'added', baselineClause: undefined };
  assert.deepEqual(describeBaselineDiffLocations(diff, options), {
    contract: '第 2 页 · 第 2 条', baseline: '',
  });
});

test('内置示范文本无引文范围，即使缓存了模板也只显示条或项', () => {
  for (const [article, label] of [['第三条', '第三条'], ['2', '第 2 项']]) {
    const diff = { ...modified, baselineClause: { id: 'builtin', article, text: '一二' } };
    assert.equal(describeBaselineDiffLocations(diff, { ...options, custom: false }).baseline, label);
  }
});

test('引文跨页时显示首尾页码，来源不参与定位', () => {
  const userClause = { ...modified.userClause, quote: '十一', quoteRange: { start: 9, end: 11 } };
  const diff = { ...modified, userClause };
  const locations = describeBaselineDiffLocations(diff, options);
  assert.equal(locations.contract, '第 2–3 页 · 第 2 条');
  assert.deepEqual(describeBaselineDiffLocations(diff, { ...options, custom: false }), locations);
});

const range = (start, end) => ({ start, end });
const risk = quoteRange => ({ quoteRange, status: 'proposed', challengeHistory: [] });
const first = range(1519, 1546);
const trial = range(1600, 1635);
const remarks = range(1519, 1774);

test('引文区间一致时关联，整段备注不关联其中的 27 字条款', () => {
  const match = risk(first);
  assert.deepEqual(relatedBaselineRisks([risk(remarks), match], first), [match]);
});

test('备注中 61 字条款仍不足整段的四分之一', () => {
  assert.deepEqual(relatedBaselineRisks([risk(remarks)], range(1636, 1697)), []);
});

test('试用期仅关联覆盖该项的相近区间，排除整段和其他项', () => {
  const match = risk(range(1590, 1640));
  assert.deepEqual(relatedBaselineRisks([risk(remarks), match, risk(first)], trial), [match]);
});

test('重叠达短段六成，且达长段一半或引文结尾落在区间内，含临界值', () => {
  const card = range(0, 10);
  const same = risk(range(4, 14));   // 重叠 6 = 短段 60%
  const short = risk(range(5, 15));  // 重叠 5 < 6
  const twice = risk(range(0, 20));  // 重叠 10 = 长段 50%
  const over = risk(range(0, 21));   // 10 < 10.5 且越界
  assert.deepEqual(relatedBaselineRisks([same, short, twice, over], card), [same, twice]);
  const card2 = range(10, 20);
  const ends = risk(range(0, 16));   // 非 tight，引文结尾 16 ≤ 20
  const early = risk(range(0, 15));  // 重叠 5 < 6
  const endAt = risk(range(0, 19));  // 非 tight，引文结尾 19 ≤ 20
  const beyond = risk(range(0, 21)); // 结尾越界且 10 < 10.5
  assert.deepEqual(relatedBaselineRisks([ends, early, endAt, beyond], card2), [ends, endAt]);
});

test('从章节开头引到后续项的长引文不关联前面的小项', () => {
  const fee = range(1547, 1599);   // 2、违约金
  const trial = range(1600, 1635); // 3、试用期
  const feeRisk = risk(range(1457, 1599));
  const trialRisk = risk(range(1519, 1635));
  const endRisk = risk(range(1519, 1697));
  const whole = risk(range(1457, 1774));
  assert.deepEqual(relatedBaselineRisks([feeRisk, trialRisk, endRisk, whole], fee), [feeRisk]);
  assert.deepEqual(relatedBaselineRisks([feeRisk, trialRisk, endRisk, whole], trial), [trialRisk]);
});

test('撤回、无定位和无效引文区间均不关联', () => {
  const retracted = { ...risk(trial), status: 'retracted' };
  const history = { ...risk(trial), challengeHistory: [{ decision: 'retract' }] };
  assert.deepEqual(relatedBaselineRisks([retracted, history, risk(null), risk(range(1610, 1610)), risk(range(1620, 1610))], trial), []);
});

test('缺失、空或反向的差异区间不关联风险', () => {
  for (const item of [undefined, range(1600, 1600), range(1635, 1600)]) {
    assert.deepEqual(relatedBaselineRisks([risk(trial)], item), []);
  }
});
