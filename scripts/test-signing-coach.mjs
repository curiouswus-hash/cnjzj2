import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { buildRebuttals, buildSigningChecklist, formatCountdown } = await import('../src/lib/coach/rebuttals.ts');

const risk = { title: '请确认条件', issue: '条件不清楚。请核实。', advice: '请补充条件。', statute: null };

function replies(extra) {
  const input = Object.freeze({ ...risk, ...extra });
  const rows = buildRebuttals(input);
  assert.deepEqual(rows, buildRebuttals(input));
  assert.ok(rows.length >= 2 && rows.length <= 3);
  assert.equal(new Set(rows.map((row) => row.objection)).size, rows.length);
  assert.ok(rows.some(({ objection }) => objection.includes('统一模板')));
  assert.ok(rows.some(({ objection }) => objection.includes('别人都这么签')));
  return rows;
}

for (const [keywords, expected] of [
  ['试用期', '建立劳动关系后依法约定'],
  ['服务期|违约金', '按未履行期限分摊'],
  ['加班|工时|补休|报酬', '加班是补休还是支付报酬'],
  ['押金|退租|租金|保证金', '可扣项目和凭据'],
  ['成果|知识产权|作品', '明确授权范围'],
  ['解除|终止', '提前通知期限和交接安排'],
  ['保险|安全', '人身意外保险和费用承担'],
  ['户口|落户|报到', '落户安排和报到时间'],
]) {
  test(`signing coach matches ${keywords} in title, issue or advice`, () => {
    for (const word of keywords.split('|')) {
      for (const field of ['title', 'issue', 'advice']) {
        assert.ok(replies({ [field]: word })[1].response.includes(expected));
      }
    }
  });
}

test('fallback uses only the first sentence and ignores keywords in the quote', () => {
  const rows = replies({ quote: '试用期' });
  assert.equal(rows[2].response, '我只希望把触发条件和后果写清楚：条件不清楚。');
  assert.ok(rows.every((row) => !('basis' in row)));
});

test('template keeps 60 characters intact and adds ellipsis only for longer advice', () => {
  const advice = '字'.repeat(59) + '𠮷';
  assert.ok(replies({ advice })[0].response.endsWith(advice));
  assert.ok(replies({ advice: advice + '多' })[0].response.endsWith(advice + '…'));
});

test('specific calculator wins over first tool, then statute, and flags only reference results', () => {
  const statute = { code: '劳动合同法', article: '第十九条' };
  assert.equal(replies({ statute })[0].basis, '劳动合同法 第十九条');
  for (const [title, name] of [['试用期与服务期', 'calcProbationLimit'], ['违约金', 'calcServicePeriodPenalty']]) {
    const tools = [
      { name: 'other', result: {}, summary: '已有依据' },
      { name, result: { referenceOnly: true }, summary: '计算结果' },
    ];
    const rows = replies({ title, statute, tools });
    assert.equal(rows[0].basis, '已有依据');
    assert.equal(rows[1].basis, '仅参照：计算结果');
    assert.equal(replies({ tools: tools.slice(1) })[0].basis, '仅参照：计算结果');
  }
});

test('checklists share seven stable rows and include only the relevant contract extras', () => {
  const common = buildSigningChecklist(undefined);
  assert.deepEqual(common.map(({ id }) => id), Array.from({ length: 7 }, (_, i) => `common-${i + 1}`));
  for (const [type, terms] of [
    ['tripartite', ['报到时间', '公章', '备案']],
    ['internship', ['支付日', '保险', '补休', '交接']],
    ['lease', ['押金', '租金', '物业', '维修', '退租', '钥匙']],
  ]) {
    const items = buildSigningChecklist(type);
    assert.deepEqual(items.slice(0, 7), common);
    assert.equal(items.length, 7 + terms.length);
    assert.equal(new Set(items.map(({ id }) => id)).size, items.length);
    assert.ok(items.every(({ text }) => text.length > 0 && text.length <= 30));
    terms.forEach((term, i) => {
      assert.equal(items[i + 7].id, `${type}-${i + 1}`);
      assert.ok(items[i + 7].text.includes(term));
    });
  }
});

test('countdown pads minutes and seconds and stops at zero', () => {
  assert.deepEqual([180, 65, 0, -1].map(formatCountdown), ['03:00', '01:05', '00:00', '00:00']);
});
