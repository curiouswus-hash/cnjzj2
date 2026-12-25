import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';
import { extractTrap, samples } from './trap-fixtures.mjs';

const loader = registerSourceLoader();
const { findSupplementRisks } = await import('../src/lib/agent/supplement-checks.ts');
const { RiskDraftSchema } = await import('../src/lib/llm/schema.ts');
after(() => loader.deregister());

const expected = {
  'tri-01': ['试用期起薪低于转正工资 80%', /62\.5%/u],
  'intern-01': ['实习报酬明显偏低', /800 元\/月/u],
  'lease-01': ['维修费用全部由乙方承担', /水电\s*17\s*管线/u],
  'lease-02': ['租金递增或甲方可单方调租', /10%递增.*调整租金/su],
  'lease-03': ['水电燃气加价计收', /水费.*不得要求查看原始账单/su],
  'lease-04': ['禁止做饭/养宠并扣押金', /做饭.*500元/su],
  'lease-05': ['一次性支付全年租金', /全年租金.*押金/su],
};

test('15 份原始 PDF 只产生预期的七条补充结论，跨页引文逐字对应', async () => {
  assert.equal(samples.length, 15);
  for (const { id, contractType } of samples) {
    const { fullText } = await extractTrap(id);
    const risks = findSupplementRisks(fullText, contractType);
    assert.equal(risks.length, expected[id] ? 1 : 0, id);
    for (const risk of risks) {
      const { quote, quoteRange, title, advice, issue } = risk;
      assert.equal(title, expected[id][0]);
      assert.match(quote + issue, expected[id][1]);
      assert.equal(risk.level, id === 'lease-01' ? 'high' : 'medium');
      assert.equal(fullText.slice(quoteRange.start, quoteRange.end), quote);
      assert.equal(risk.dimensionId, 'other');
      assert.equal(risk.confidence, 'medium');
      assert.equal(risk.statuteId, null);
      assert.equal(risk.statute, null);
      assert.ok(RiskDraftSchema.safeParse(risk).success);
      assert.ok(advice.length <= 80);
      assert.doesNotMatch(issue + advice, /违法|无效/u);
    }
  }
});

test('起薪不足八成和月报酬一千元的边界按合同类型处理', () => {
  for (const type of ['tripartite', 'internship']) {
    assert.equal(findSupplementRisks('试用起薪7,999元，转正工资10,000元', type).length, 1);
    assert.deepEqual(findSupplementRisks('试用起薪8000元，转正工资10000元', type), []);
    assert.deepEqual(findSupplementRisks('试用起薪10000元，转正工资12000元', type), []);
  }
  assert.equal(findSupplementRisks('实习报酬\n金额：1000元/月', 'internship').length, 1);
  assert.deepEqual(findSupplementRisks('实习报酬1001元/月', 'internship'), []);
  assert.deepEqual(findSupplementRisks('实习报酬800元/月', 'tripartite'), []);
  assert.deepEqual(findSupplementRisks('试用起薪500元，转正工资3000元', 'lease'), []);
});

test('正常租约、否定条款和无关的随时调整不报告', () => {
  const text = '维修由甲方承担，押金不超过两个月。甲方不得随时调租。无需一次性支付全年租金。可以随时调整座位。';
  assert.deepEqual(findSupplementRisks(text, 'lease'), []);
  assert.deepEqual(findSupplementRisks('因乙方过错造成的一切维修费用均由乙方承担。一次性支付半年租金。不得做饭，但不得扣除押金。', 'lease'), []);
  assert.deepEqual(findSupplementRisks('一切维修费用均由乙方承担。', 'internship'), []);
});

test('账单可独立命中，同类多次出现仅报告一次', () => {
  const text = '乙方不得查看原始账单。不得要求查看原始账单。一次性支付全年租金。一次性支付全年租金。';
  assert.deepEqual(findSupplementRisks(text, 'lease').map(({ title }) => title),
    ['不得查看原始账单', '一次性支付全年租金']);
});
