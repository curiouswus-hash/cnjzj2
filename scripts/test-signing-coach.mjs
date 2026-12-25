import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { buildRebuttals, buildSigningChecklist, formatCoachFinishMessage, formatCountdown } = await import('../src/lib/coach/rebuttals.ts');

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

test('template keeps 60 characters intact and omits any remaining text', () => {
  const advice = '字'.repeat(59) + '𠮷';
  assert.ok(replies({ advice })[0].response.endsWith(advice + '。其他条款不变。'));
  assert.ok(replies({ advice: advice + '多' })[0].response.endsWith(advice + '。其他条款不变。'));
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

test('陪签完成记录区分全勾、部分核对和不同清单长度', () => {
  assert.equal(formatCoachFinishMessage(10, 10), '已完成签前 3 分钟核对（已核对 10 / 10 项）');
  assert.equal(formatCoachFinishMessage(1, 10), '已完成签前 3 分钟核对（已核对 1 / 10 项，未核对 9 项）');
  assert.equal(formatCoachFinishMessage(0, 13), '已完成签前 3 分钟核对（已核对 0 / 13 项，未核对 13 项）');
});

test('progress 保存后可恢复陪签日志，保留原审查时间且不会重建已删除条目', async (t) => {
  const { writeReviewSnapshot, readReviewSnapshot, listReviewHistory } = await import('../src/lib/store/review-cache.ts');
  const id = '123-4567';
  const file = { fileName: '测试.pdf', fileBuffer: new ArrayBuffer(8) };
  const doc = { pageCount: 1, fullText: '', blocks: [] };
  const entry = { id, fileName: file.fileName, savedAt: 100, highCount: 0, midCount: 0, pageCount: 1, sourceMode: 'pdf' };
  const storage = new Map([['review:index', JSON.stringify([entry])], ['review:' + id, '{}']]);
  globalThis.window = { navigator: {}, localStorage: {
    get length() { return storage.size; },
    key: i => [...storage.keys()][i],
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } };
  t.after(() => { delete globalThis.window; });
  const auditLog = [
    { id: '1', type: 'system', at: 100, message: '审查模式：深度（两阶段核验）' },
    { id: '2', type: 'system', at: 200, message: formatCoachFinishMessage(1, 10) },
  ];
  const data = { plan: { contractType: 'tripartite', dimensions: [] }, risks: [], auditLog };
  await writeReviewSnapshot(id, file, doc, 1, data, 'progress');
  const restored = readReviewSnapshot(id);
  assert.deepEqual(restored.auditLog, auditLog);
  assert.equal(restored.savedAt, entry.savedAt);
  assert.deepEqual(listReviewHistory(), [entry]);
  storage.clear();
  await assert.rejects(writeReviewSnapshot(id, file, doc, 1, data, 'progress'), /记录不存在/);
  assert.equal(storage.size, 0);
});

test('countdown pads minutes and seconds and stops at zero', () => {
  assert.deepEqual([180, 65, 0, -1].map(formatCountdown), ['03:00', '01:05', '00:00', '00:00']);
});

test('模板回应只包含可直接说出口的短句', () => {
  for (const [advice, ask] of [
    ['待协商。「4、协议解除…」涉及的待决定事项包括…', '请把这条改成双方对等的写法'],
    ['需要双方确认：通知期限。', '请把这条改成双方对等的写法'],
    ['修改建议待核对。锚点不是完整原句或条项。', '请把这条的触发条件和后果写清楚'],
    ['该条建议未通过试改复核，请核对。', '请把这条的触发条件和后果写清楚'],
    ['', '请把这条的触发条件和后果写清楚'],
    ['请补充条件。。下一句。', '请补充条件'],
  ]) {
    const { response } = replies({ advice })[0];
    assert.equal(response, `模板不是不能协商。我只改这一条：${ask}。其他条款不变。`);
    assert.doesNotMatch(response, /待协商。|。。|修改建议待核对|锚点/);
  }
});
