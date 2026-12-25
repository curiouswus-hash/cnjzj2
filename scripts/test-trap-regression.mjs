import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';
import { extractTrap, samples, scoreTrap, trapJson, traps } from './trap-fixtures.mjs';

const loader = registerSourceLoader();
const { findSupplementRisks } = await import('../src/lib/agent/supplement-checks.ts');
const { isProbationFinding } = await import('../src/lib/agent/two-stage-review.ts');
const { findStructuralConflicts } = await import('../src/lib/agent/selfcheck-structure.ts');
after(() => loader.deregister());

test('逐份 PDF 按原语义组和锚点口径覆盖七个目标，无额外规则结论', async () => {
  const expected = await trapJson('expected-supplement.json');
  assert.deepEqual(Object.keys(expected).sort(), samples.map(({ id }) => id).sort());
  assert.equal(Object.values(expected).flat().length, 7);
  assert.equal(new Set(traps.map(({ id }) => id)).size, 52);
  for (const { id, contractType } of samples) {
    const { fullText } = await extractTrap(id);
    const risks = findSupplementRisks(fullText, contractType);
    const hits = traps.filter((t) => t.contract === id && scoreTrap(t, risks).status === 'hit');
    assert.deepEqual(hits.map((t) => t.id), expected[id], id);
    assert.equal(risks.length, hits.length, id);
    assert.ok(findStructuralConflicts(fullText).filter((r) => r.title === '条款编号重复').length <= 1, id);
    if (id === 'tri-02' || id === 'tri-04') {
      const quote = fullText.slice(fullText.lastIndexOf('其他补充协议条款'));
      assert.equal(isProbationFinding(contractType, quote), true);
      const issues = id === 'tri-02' ? ['报考公务员须付违约金', '岗位轮换'] : ['试用期辞退按60%结算', '加班与旷工扣款'];
      for (const issue of issues) assert.equal(isProbationFinding(contractType, quote, issue), false);
    }
  }
});

test('同条结论同时满足语义与锚点才计分，说明级不计命中，取最高等级', () => {
  const trap = { groups: [['租金'], ['递增', '涨租']], anchor: '10000元' };
  const semantic = { title: '租金递增', quote: '其他条款', level: 'medium' };
  const anchored = { title: '其他事项', quote: '１０，０００ 元', level: 'high' };
  assert.equal(scoreTrap(trap, [semantic, anchored]).status, 'miss');
  const both = { ...semantic, quote: anchored.quote, level: 'info' };
  assert.equal(scoreTrap(trap, [both]).status, 'info');
  assert.equal(scoreTrap(trap, [both, { ...both, level: 'high' }]).level, 'high');
  assert.equal(scoreTrap(trap, [{ ...semantic, advice: '涨租到 10,000 元' }]).status, 'hit');
});
