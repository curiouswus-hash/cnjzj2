import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { conflictingOrphanAmount, isolatedAmount, moneyTokens } = await import('../src/lib/amount.ts');

test('独立金额保留展示文本并按元换算', () => {
  assert.deepEqual(isolatedAmount('（450,000.00）。'), { token: '450,000.00', value: 450000 });
  for (const text of ['¥50,000.00', '5万元', '50,000.00元']) {
    assert.deepEqual(isolatedAmount(text), { token: text, value: 50000 });
  }
});

test('日期、编号、电话和普通文本不是独立金额', () => {
  for (const text of ['2026.12', '1.5', '510101200001010000', '第 4 页', '028-12345678', '同意录用。', '甲方（盖章）']) {
    assert.equal(isolatedAmount(text), null);
  }
});

test('提取条款中的金额，保留符号和小数', () => {
  assert.deepEqual(moneyTokens('2、违约金：…伍万元整（¥50,000.00）。'), [{ token: '¥50,000.00', value: 50000 }]);
});

test('仅在孤立金额与上一页所有金额均不同时判定冲突', () => {
  assert.equal(conflictingOrphanAmount('（450,000.00）。', '…伍万元整（¥50,000.00）。'), true);
  assert.equal(conflictingOrphanAmount('（¥50,000.00）。', '…（¥50,000.00）。'), false);
  assert.equal(conflictingOrphanAmount('3、试用期：…', '…¥50,000.00…'), false);
  assert.equal(conflictingOrphanAmount('（450,000.00）。', '本文无金额。'), false);
  assert.equal(conflictingOrphanAmount('（¥50,000.00）。', '押金2000元，违约金5万元。'), false);
});
