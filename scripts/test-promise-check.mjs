import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { PROMISE_FIELDS } = await import('../src/lib/promise/types.ts');
const { comparePromiseTerms, promiseStatusLabel } = await import('../src/lib/promise/compare.ts');
const { parsePromiseExtraction } = await import('../src/lib/agent/promise-check.ts');
const { LLMError } = await import('../src/lib/llm/client.ts');
const { POST } = await import('../src/app/api/promise-check/route.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { maskText, restoreText } = await import('../src/lib/privacy/redact.ts');

function terms(values) {
  return Object.fromEntries(PROMISE_FIELDS.map(({ key }) => [key, { value: values[key] ?? null }]));
}
function compare(a, b) {
  return comparePromiseTerms(terms(a), terms(b));
}
function check(result, field, status, severity) {
  const row = result.rows.find(({ key }) => key === field);
  assert.deepEqual([row.status, row.severity], [status, severity], field);
  return row.explanation;
}

test('同时存在高危与需核对时摘要分别写出两类数量，合同期限问题具体到两份约定', () => {
  const result = compare({ penalty: '5万元', servicePeriod: '5年' }, { penalty: '8万元' });
  assert.match(result.headline, /^发现 1 处高危、1 处需核对，建议入职前书面确认/);
  const term = compare({ contractTerm: '3年' }, { contractTerm: '5年' });
  assert.ok(term.questions.some(q => /三方约定合同期限为 3年，劳动合同为 5年，以哪个为准/.test(q)));
});

test('重点确认摘要和徽章区分试用期超限、延长及其他不利变化', () => {
  const before = { probation: '3个月', salary: '8000元', penalty: '5万元', servicePeriod: '2年', hukou: '协助落户' };
  const after = { probation: '6个月', salary: '6000元', penalty: '8万元', servicePeriod: '3年', hukou: '不承诺落户' };
  const result = compare(before, { ...after, contractTerm: '3年' });
  assert.match(result.headline, /^发现 \d+ 处需要重点确认/);
  const labels = Object.fromEntries(result.rows.map(row => [row.key, promiseStatusLabel(row)]));
  assert.equal(labels.probation, '试用期延长');
  assert.equal(labels.penalty, '违约金提高');
  assert.equal(labels.salary, '报酬降低');
  assert.equal(labels.servicePeriod, '服务期延长');
  assert.equal(labels.hukou, '落户承诺缩水');
  const overLimit = compare({ probation: '半年' }, { probation: '6个月', contractTerm: '2年' });
  assert.equal(promiseStatusLabel(overLimit.rows.find(row => row.key === 'probation')), '超过法定上限');
});

test('非缩水状态沿用原标签，其他不利变化使用通用标签', () => {
  for (const [status, label] of Object.entries({
    match: '一致', better: '更好', different: '不一致', missing: '劳动合同缺失',
    new_burden: '新增负担', unknown: '未明确', downgrade: '可能更不利',
  })) {
    assert.equal(promiseStatusLabel({ key: 'other', status, explanation: '' }), label);
  }
});

test('工资同口径升降、匹配和缺失', () => {
  const result = compare({ salary: '月薪 8,000 元' }, { salary: '6000元/月' });
  check(result, 'salary', 'downgrade', 'high');
  assert.match(result.questions[0], /8000.*6000/);
  check(compare({ salary: '８０００' }, { salary: '八千元' }), 'salary', 'match', 'none');
  check(compare({ salary: '8000' }, { salary: '9000' }), 'salary', 'better', 'info');
  check(compare({}, { salary: '6000' }), 'salary', 'unknown', 'info');
  check(compare({ salary: '6000' }, {}), 'salary', 'missing', 'high');
  check(compare({ salary: '年薪 8 万' }, { salary: '月薪 6000' }), 'salary', 'different', 'medium');
});

test('两年合同从三个月延长至六个月，或原本就是半年，均单独核对上限', () => {
  for (const probation of ['三个月', '半年', null]) {
    const result = compare({ probation }, { probation: '6 个月', contractTerm: '固定期限两年' });
    assert.match(check(result, 'probation', 'downgrade', 'high'), /法定试用期上限为 2 个月/);
    assert.match(result.questions[0], /24 个月.*6 个月超过法定上限 2 个月/);
    assert.equal(result.high, 1);
  }
});

test('试用期约定一致但超过上限时，解释明确区分两份约定与法定上限', () => {
  const same = compare({ probation: '6个月' }, { probation: '6个月', contractTerm: '固定期限两年' });
  const explanation = check(same, 'probation', 'downgrade', 'high');
  assert.match(explanation, /两份文件的试用期约定一致，但按劳动合同期限 24 个月/);
  assert.doesNotMatch(explanation, /约定一致。按/);
});

test('三年合同相对延长、未知期限、新增和取消试用期', () => {
  const result = compare({ probation: '3个月' }, { probation: '六个月', contractTerm: '3年' });
  assert.doesNotMatch(check(result, 'probation', 'downgrade', 'high'), /超过法定上限/);
  assert.match(result.questions[0], /3 个月.*6 个月.*以哪个为准/);
  assert.match(check(compare({}, { probation: '3个月' }), 'probation', 'new_burden', 'medium'), /无法核对法定上限/);
  check(compare({ probation: '3个月' }, {}), 'probation', 'better', 'info');
  check(compare({}, { contractTerm: '2027年7月1日至2029年6月30日', probation: '8个月' }), 'probation', 'new_burden', 'medium');
});

test('无固定期限和完成一定工作任务的合同调用相应计算规则', () => {
  for (const [contractTerm, probation, limit] of [['无固定期限', '七个月', 6], ['完成一定工作任务', '一个月', 0]]) {
    const result = compare({}, { contractTerm, probation });
    assert.ok(check(result, 'probation', 'downgrade', 'high').includes('上限为 ' + limit + ' 个月'));
  }
});

test('服务期按月，违约金兼容中文大写、千分位和万元', () => {
  for (const penalty of ['五万', '伍万元整（¥50,000.00）', '5 万', '50,000 元']) {
    const result = compare({ servicePeriod: '五年', penalty }, { servicePeriod: '60个月', penalty: '8 万元' });
    check(result, 'servicePeriod', 'match', 'none');
    check(result, 'penalty', 'downgrade', 'high');
    check(compare({ penalty }, { penalty: '50000' }), 'penalty', 'match', 'none');
  }
  check(compare({ penalty: '八万' }, { penalty: '5万元' }), 'penalty', 'better', 'info');
  check(compare({ penalty: '伍万叁仟元整' }, { penalty: '53,000 元' }), 'penalty', 'match', 'none');
  check(compare({ servicePeriod: '一年半' }, { servicePeriod: '2年' }), 'servicePeriod', 'downgrade', 'high');
});

test('服务期与违约金新增或未写', () => {
  const values = { servicePeriod: '3年', penalty: '2万' };
  for (const key of Object.keys(values)) {
    check(compare({}, values), key, 'new_burden', 'high');
    check(compare(values, {}), key, 'different', 'medium');
  }
  assert.match(compare({}, values).questions[0], /36 个月/);
});

test('落户否定与承诺分别处理', () => {
  const no = { hukou: '不承诺解决，户口迁回原籍' };
  const yes = { hukou: '负责协助解决落户' };
  check(compare(no, {}), 'hukou', 'match', 'none');
  check(compare(no, { hukou: '不予解决' }), 'hukou', 'match', 'none');
  check(compare(yes, {}), 'hukou', 'missing', 'high');
  check(compare(yes, { hukou: '不承诺解决' }), 'hukou', 'downgrade', 'high');
});

test('模型摘录“未约定”时不视为落户承诺，社保同义表述不误报', () => {
  const labor = { hukou: '本合同未约定户口迁移或落户事项', socialInsurance: '甲方依法缴纳社会保险费' };
  const result = compare({ hukou: '不承诺解决，户口迁回原籍', socialInsurance: '按国家有关规定缴纳社会保险费' }, labor);
  check(result, 'hukou', 'match', 'none');
  check(result, 'socialInsurance', 'match', 'none');
  check(compare({ hukou: '协助落户' }, labor), 'hukou', 'missing', 'high');
  check(compare({ socialInsurance: '依法缴纳社保和公积金' }, labor), 'socialInsurance', 'different', 'medium');
});

test('岗位、地点、报到时间归一化和缺漏，其他承诺变化', () => {
  const a = { position: '开发', location: '成都', reportDate: '7 月', contractTerm: '一年', socialInsurance: '五险一金', workHours: '双休' };
  const b = { position: '客服', location: '上海', reportDate: '8月', contractTerm: '两年', socialInsurance: '五险', workHours: '单休' };
  for (const key of Object.keys(a)) {
    check(compare(a, b), key, 'different', key === 'contractTerm' ? 'info' : 'medium');
    check(compare(a, {}), key, 'missing', 'medium');
    check(compare({}, b), key, 'unknown', 'info');
  }
  check(compare(a, { position: '软件 开发工程师' }), 'position', 'match', 'none');
  check(compare(a, { reportDate: '７月' }), 'reportDate', 'match', 'none');
});

test('全空、无明显缩水、问题去重且按严重度优先保留五个', () => {
  const empty = compare({}, {});
  assert.equal(empty.rows.length, 12);
  assert.ok(empty.rows.every(r => r.status === 'unknown' && r.severity === 'none'));
  assert.deepEqual([empty.high, empty.medium, empty.info, empty.none], [0, 0, 0, 12]);
  const ok = compare({ salary: '8000' }, { salary: '8000', position: '开发' });
  assert.match(ok.headline, /^未发现明显缩水/);
  assert.deepEqual(ok.questions, []);
  const result = compare({ position: '开发', location: '成都', salary: '8000', hukou: '承诺落户', reportDate: '七月' },
    { servicePeriod: '5年', penalty: '八万', salary: '6000' });
  assert.equal(result.questions.length, 5);
  assert.equal(new Set(result.questions).size, 5);
  assert.match(result.questions[0], /8000.*6000/);
  assert.equal(compare({ workHours: '双休', socialInsurance: '五险' }, { workHours: '单休', socialInsurance: '三险' }).questions.length, 1);
});

test('概览将两份均未写明的项与一致项分开，五类之和等于总项数', () => {
  const empty = compare({}, {});
  const values = {
    position: '开发', location: '成都', salary: '8000', contractTerm: '3年', probation: '2个月',
    servicePeriod: '5年', penalty: '5万元', hukou: '协助落户', reportDate: '七月',
    socialInsurance: '依法缴纳社保', workHours: '双休', other: '提供住宿',
  };
  const same = compare(values, values);
  const salaryOnly = compare({ salary: '8000' }, { salary: '8000' });
  const mixed = compare({ probation: '6个月', penalty: '5万元' }, { probation: '6个月', penalty: '8万元' });
  assert.deepEqual([empty.none, same.none, mixed.none, mixed.high], [12, 12, 11, 1]);
  assert.deepEqual([empty.unclear, same.unclear, mixed.unclear, mixed.none - mixed.unclear], [12, 0, 10, 1]);
  assert.deepEqual([salaryOnly.none, salaryOnly.unclear, salaryOnly.none - salaryOnly.unclear], [12, 11, 1]);
  for (const result of [empty, same, salaryOnly, mixed, compare({}, { salary: '8000' })]) {
    assert.equal(result.none - result.unclear, result.rows.filter(row => row.status === 'match').length);
    assert.equal(result.high + result.medium + result.info + (result.none - result.unclear) + result.unclear, result.rows.length);
  }
});

test('仅保留本侧可定位的连续引文，丢失引文不丢值，容忍缺项与冗余', () => {
  const raw = JSON.stringify({
    tripartite: { fields: {
      position: { value: '开发', quote: '岗位为开发' }, location: { value: ' 上海 ', quote: '工作地点上海' },
      other: { value: '   ', quote: 123 }, unknownKey: { value: '忽略' }, salary: 99,
    } },
    labor: { fields: { salary: { value: '6000元', quote: '元' }, penalty: { value: '八万', quote: '甲'.repeat(121) } } },
  });
  const { tripartite, labor } = parsePromiseExtraction(raw, '岗位为\n开发', '工作地点上海，6000元' + '甲'.repeat(121));
  assert.deepEqual(tripartite.position, { value: '开发', quote: '岗位为开发' });
  assert.deepEqual(tripartite.location, { value: '上海', quote: null });
  assert.deepEqual(Object.keys(tripartite), PROMISE_FIELDS.map(f => f.key));
  for (const key of ['other', 'salary', 'probation']) assert.deepEqual(tripartite[key], { value: null, quote: null });
  assert.equal(labor.salary.quote, null);
  assert.equal(labor.penalty.quote, null);
});

test('非法 JSON 或外层缺失、数组均抛 LLMError', () => {
  for (const raw of ['{', 'null', '{}', '{"tripartite":{"fields":{}},"labor":{"fields":[]}}']) {
    assert.throws(() => parsePromiseExtraction(raw, '', ''), LLMError);
  }
});

test('接口拒绝空白、缺失、过长和非 JSON 请求', async () => {
  for (const body of ['{', '{}', ...[' ', 'a'.repeat(200001)].flatMap(text => [
    JSON.stringify({ tripartiteText: 'a', laborText: text }), JSON.stringify({ tripartiteText: text, laborText: 'a' }),
  ])]) {
    const response = await POST(new Request('http://localhost/api/promise-check', { method: 'POST', body }));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { ok: false, error: '请提供两份合同的文字内容。' });
  }
});

test('接口只返回标准化条款，模型结构错误返回通用 502', async t => {
  process.env.DEEPSEEK_API_KEY = 'mock-key';
  process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
  const outputs = [
    { tripartite: { fields: {} }, labor: { fields: { salary: { value: '6000元', quote: '月薪6000元' } } } },
    { internal: '不能泄露的内容' },
  ];
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    choices: [{ message: { role: 'assistant', content: JSON.stringify(outputs.shift()) } }],
  }));
  const call = () => POST(new Request('http://localhost/api/promise-check', {
    method: 'POST', body: JSON.stringify({ tripartiteText: '协议', laborText: '月薪6000元' }),
  }));
  const ok = await call();
  assert.equal(ok.status, 200);
  const { data } = await ok.json();
  assert.deepEqual(data.labor.salary, { value: '6000元', quote: '月薪6000元' });
  assert.equal(Object.keys(data.tripartite).length, 12);
  const failure = await call();
  assert.equal(failure.status, 502);
  assert.deepEqual(await failure.json(), { ok: false, error: '条款抽取失败，请稍后重试。' });
});

test('两份演示 PDF 文字层和脱敏往返', async () => {
  for (const [fileName, fragments] of [
    ['labor-contract-demo.pdf', ['示例·虚构数据', '2 年', '试用期', '6 个月', '8 万元', '服务期', '6000 元']],
    ['tripartite-sichuan.pdf', ['服务期', '违约金伍万元整', '试用期：乙方试用期为六个月']],
  ]) {
    const bytes = Uint8Array.from(await readFile(new URL('../public/samples/' + fileName, import.meta.url)));
    const doc = await extractDocIndex(bytes.buffer, { scale: 1, fileName });
    for (const fragment of fragments) assert.ok(doc.fullText.includes(fragment), fragment);
    const { masked, mapping } = maskText(doc.fullText);
    assert.ok(masked.includes('【姓名1】'));
    assert.doesNotMatch(masked, /张三|1[3-9]\d{9}|@|\d{17}[\dX]/);
    assert.equal(restoreText(masked, mapping), doc.fullText);
  }
});

test('低优先级默认折叠，保留高危、需核对、差异和缺失', async () => {
  const { splitRows } = await import('../src/lib/promise/compare.ts');
  const rows = compare({ salary: '5000', position: '开发', penalty: '50000', location: '成都', workHours: '双休' },
    { salary: '6000', position: '开发', penalty: '80000', location: '深圳', workHours: '单休' }).rows;
  const { visible, remaining } = splitRows(rows);
  assert.equal(visible.length + remaining.length, 12);
  assert.deepEqual(new Set(remaining.map(row => row.status)), new Set(['match', 'better', 'unknown']));
  assert.ok(remaining.every(row => ['none', 'info'].includes(row.severity)));
  assert.ok(visible.some(row => row.severity === 'high'));
  assert.ok(visible.some(row => row.severity === 'medium'));
  const keep = [{ severity: 'info', status: 'different' }, { severity: 'none', status: 'missing' },
    { severity: 'medium', status: 'unknown' }, { severity: 'high', status: 'match' }];
  assert.deepEqual(splitRows(keep).visible, keep);
  assert.equal(splitRows(compare({}, {}).rows).remaining.length, 12);
});
