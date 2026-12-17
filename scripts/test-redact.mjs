import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { maskText, restoreText, applyMapping, maskDeep, restoreDeep, totalRedactions, followUpMapping } =
  await import('../src/lib/privacy/redact.ts');
const { setShieldEnabled, isShieldEnabled, getRedaction, peekRedaction, clearRedaction } =
  await import('../src/lib/privacy/session.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { locateQuote } = await import('../src/lib/pdf/locate.ts');

const id = '11010519491231002X';
const phone = '13912345678';
const card = '4111111111111111';
const email = 'example+tag@example.invalid';
const student = 'AB20260019';
const text = [
  '学生姓名：张三，联系人 李四，签名：张三',
  [id, phone, card, email].join('，'),
  '学号：' + student,
  '通讯地址：广东省深圳市南山区科技路1号，四川省成都市武侯区望江小区3栋101室。',
  '本人张三同意。',
].join('\n');

test('recognizes seven categories, reuses placeholders in order and counts occurrences', () => {
  const { masked, mapping, stats } = maskText(text);
  assert.equal(masked, [
    '学生姓名：【姓名1】，联系人 【姓名2】，签名：【姓名1】',
    '【身份证1】，【手机1】，【银行卡1】，【邮箱1】',
    '学号：【学号1】',
    '通讯地址：广东省深圳市南山区【住址1】，四川省成都市武侯区【住址2】。',
    '本人【姓名1】同意。',
  ].join('\n'));
  assert.deepEqual(stats, { name: 4, phone: 1, idcard: 1, bankcard: 1, email: 1, studentid: 1, address: 2 });
  assert.equal(mapping.length, 9);
  assert.equal(restoreText(masked, mapping), text);
  assert.equal(applyMapping(text, mapping), masked);
});

test('accepts contextual identification and bank numbers but rejects invalid standalone checksums', () => {
  const badId = id.slice(0, -1) + '1';
  const badCard = card.slice(0, -1) + '2';
  assert.equal(maskText(badId + '，' + badCard).mapping.length, 0);
  const input = '身份证号：' + badId + '，银行卡号 ' + badCard + '，110105491231002';
  assert.equal(maskText(input).masked, '身份证号：【身份证1】，银行卡号 【银行卡1】，【身份证2】');
});

test('preserves organizations, administrative regions, money, dates and clause references', () => {
  const input = [
    '姓名：四川某某科技有限公司', '姓名：某某职业技术学院', '法定代表人：王氏公司', '签名：甲方',
    '姓名：乙方', '签字：同意', '住址：眉山市东坡区', '送达地址：深圳市南山区',
    '第十二条 甲方于2026年12月2日向乙方支付50000元。', '合同编号：202612021234567',
    '《中华人民共和国民法典》第五百条', '学校名称：张江大学', '考生号：2026年12月2日',
  ].join('\n');
  assert.equal(maskText(input).masked, input);
});

test('address priority, embedded numbers, and collisions with literal placeholder text', () => {
  const input = '【姓名1】姓名：赵敏\n住址：深圳市南山区科技路' + phone + '号\n联系地址：幸福小区2栋3室';
  const result = maskText(input);
  assert.equal(result.masked, '【姓名1】姓名：【姓名2】\n住址：深圳市南山区【住址1】\n联系地址：【住址2】');
  assert.equal(result.stats.phone, 0);
  assert.equal(restoreText(result.masked, result.mapping), input);
});

test('adjacent form labels and repeated identifiers do not hide prices, dates or organization names', () => {
  const input = '姓名：王明身份证号：' + id + '\n单位：王明科技有限公司\n学号：2026，考生号：50000\n2026年12月2日支付50000元\n住址：幸福小区A座1202';
  const { masked, mapping } = maskText(input);
  assert.equal(masked, '姓名：【姓名1】身份证号：【身份证1】\n单位：王明科技有限公司\n学号：【学号1】，考生号：【学号2】\n2026年12月2日支付50000元\n住址：【住址1】');
  assert.equal(applyMapping(input, mapping), masked);
  assert.equal(restoreText(masked, mapping), input);
});

test('masked quote restores to original character offsets and nested results round-trip without mutating IDs or statutes', () => {
  const { masked, mapping } = maskText(text);
  const quote = restoreText(masked.split('\n')[2], mapping);
  const start = text.indexOf('学号：');
  assert.deepEqual(locateQuote({ fullText: text }, quote, { exactOnly: true }), { start, end: start + quote.length });
  const risk = {
    id: student, dimensionId: phone, statuteId: id, statute: { text }, quote,
    verification: { edit: { before: text } }, retrieval: { query: email },
    challengeHistory: [{ reason: '张三', reply: '李四' }], negotiation: { script: text },
  };
  const safe = maskDeep(risk, mapping);
  assert.equal(safe.statute.text, text);
  assert.equal(safe.dimensionId, phone);
  assert.equal(safe.id, student);
  assert.equal(safe.statuteId, id);
  assert.equal(safe.verification.edit.before, masked);
  assert.equal(safe.retrieval.query, '【邮箱1】');
  assert.equal(safe.challengeHistory[0].reason, '【姓名1】');
  assert.deepEqual(restoreDeep(safe, mapping), risk);
  const reason = '张三，另一个手机号为18812345678';
  const extended = followUpMapping(mapping, [reason]);
  assert.equal(applyMapping(reason, extended), '【姓名1】，另一个手机号为【手机2】');
  assert.equal(restoreText(applyMapping(reason, extended), extended), reason);
  assert.equal(extended.length, mapping.length + 1);
});

test('session defaults on, isolates reviews and keeps the in-flight mapping across toggles', () => {
  assert.ok(isShieldEnabled('one'));
  const first = getRedaction('one', text);
  assert.equal(getRedaction('one', text), first);
  setShieldEnabled('one', false);
  assert.equal(getRedaction('one', text), null);
  assert.equal(peekRedaction('one'), first);
  assert.ok(isShieldEnabled('two'));
  setShieldEnabled('one', true);
  assert.equal(getRedaction('one', text), first);
  assert.notEqual(getRedaction('one', text + '\n'), first);
  clearRedaction('one');
  assert.equal(peekRedaction('one'), null);
});

async function sample(path) {
  const bytes = Uint8Array.from(await readFile(new URL('../' + path, import.meta.url)));
  return extractDocIndex(bytes.buffer, { fileName: path, scale: 1, maxPages: Infinity });
}

test('filled Sichuan PDF masks detached fields, adjacent cells and signatures while retaining company and school', async () => {
  const doc = await sample('fixtures/eval/三方协议_四川版_已填.pdf');
  const result = maskText(doc.fullText);
  assert.match(result.masked, /【姓名1】\n【学号1】/u);
  assert.match(result.masked, /【姓名2】【姓名1】\n【身份证1】/u);
  assert.match(result.masked, /【姓名2】【手机1】【邮箱1】/u);
  assert.match(result.masked, /四川某某科技有限公司/u);
  assert.match(result.masked, /某某职业技术学院/u);
  assert.doesNotMatch(result.masked, /张三|李四|510101|000001|13800138000|028-00000000|某某路|@example/u);
  assert.equal(totalRedactions(result), 19);
  assert.equal(restoreText(result.masked, result.mapping), doc.fullText);
  assert.equal(applyMapping(doc.fullText, result.mapping), result.masked);
  const quote = restoreText('【姓名1】\n【学号1】', result.mapping);
  const range = locateQuote(doc, quote, { exactOnly: true });
  assert.equal(doc.fullText.slice(range.start, range.end), quote);
});

test('internship PDF masks the student but keeps both organizations', async () => {
  const doc = await sample('public/samples/internship.pdf');
  const { masked, mapping } = maskText(doc.fullText);
  assert.match(masked, /丙方（实习学生）【姓名1】/u);
  assert.doesNotMatch(masked, /林晨/u);
  assert.match(masked, /容溪职业学院/u);
  assert.match(masked, /澄舟信息技术有限公司/u);
  assert.equal(restoreText(masked, mapping), doc.fullText);
});

test('negotiation masks prior drafts and history on the wire, then caches original text', async (t) => {
  const { useReviewStore } = await import('../src/lib/store/review.ts');
  const { requestNegotiation, readNegotiation } = await import('../src/lib/store/negotiation.ts');
  const reviewId = 'negotiation-shield';
  const risk = {
    id: 'd1-1', title: '张三的联系方式', quote: text, issue: email,
    challengeHistory: [{ reason: '张三提供的' + phone, reply: student }],
  };
  const initial = useReviewStore.getState();
  t.after(() => {
    useReviewStore.setState(initial, true);
    clearRedaction(reviewId);
  });
  useReviewStore.setState({ reviewId, risks: [risk], plan: { contractType: 'tripartite' }, docIndex: { fullText: text } });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, '/api/negotiate');
    requests.push(JSON.parse(body));
    return Response.json({ ok: true, data: { script: '请联系【姓名1】', incomplete: true } });
  });
  await requestNegotiation(risk, 'soft', false);
  assert.deepEqual(readNegotiation(useReviewStore.getState().negotiationCache, risk, 'soft'),
    { script: '请联系张三', incomplete: true });
  await requestNegotiation(risk, 'soft', true);
  assert.equal(requests[1].risk.negotiation.script, '请联系【姓名1】');
  for (const request of requests) {
    assert.equal(request.fullText, maskText(text).masked);
    assert.equal(request.risk.challengeHistory[0].reply, '【学号1】');
    for (const { original } of maskText(text).mapping) assert.ok(!JSON.stringify(request).includes(original));
  }
  setShieldEnabled(reviewId, false);
  await requestNegotiation(risk, 'soft', true);
  assert.equal(requests[2].fullText, text);
  assert.equal(requests[2].risk.negotiation.script, '请联系张三');
});
