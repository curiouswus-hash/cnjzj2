import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { getContractFeatures } from '../src/lib/features.ts';
import { registerSourceLoader } from './register-source-loader.mjs';
import { detectContractType, detectContractTypeDetailed, orderReviewDimensions, reviewDimensionNames } from '../src/lib/agent/plan-rules.ts';

test('each contract type orders its seven dimensions and rejects incomplete or mismatched plans', () => {
  for (const [contractType, names] of Object.entries(reviewDimensionNames)) {
    const dimensions = names.map((name, index) => ({ name, reason: `审查依据 ${index + 1}` }));
    const duplicate = [...dimensions.slice(0, -1), dimensions[0]];
    const unrelated = [...dimensions.slice(0, -1), { name: '其他条款', reason: '审查其他问题' }];

    assert.equal(new Set(names).size, 7);
    assert.deepEqual(orderReviewDimensions(dimensions.toReversed(), contractType), dimensions);
    assert.equal(orderReviewDimensions(dimensions.slice(0, 5), contractType), null);
    assert.equal(orderReviewDimensions(duplicate, contractType), null);
    assert.equal(orderReviewDimensions(unrelated, contractType), null);
  }
});

test('uses the internship plan for an internship agreement signed by three parties', () => {
  assert.equal(detectContractType('岗位实习\n三方协议'), 'internship');
  assert.equal(detectContractType('岗位实习三方协议\n实习学生需按月缴纳宿舍租金。'), 'internship');
  assert.equal(detectContractType('毕业生就业三方协议'), 'tripartite');
  assert.equal(detectContractType('房屋租赁合同'), 'lease');
});

test('无标题 OCR 正文提及实习协议时只按正文关键词计分', () => {
  const result = detectContractTypeDetailed('甲方（学校）乙方（用人单位）丙方（学生）报到证档案户口。本协议不同于实习协议，实习单位另行约定。');
  assert.equal(result.type, 'tripartite');
  assert.deepEqual(result.scores, { lease: 0, internship: 2, tripartite: 5 });
});

test('标题只取前六个非空行中的短行，保留跨行标题并限制拼接长度', () => {
  const title = '岗位实习\n三方协议';
  assert.equal(detectContractType(' \r\n页眉\r\n\n' + title), 'internship');
  for (const text of [
    '页眉\n'.repeat(6) + '三方协议',
    '甲'.repeat(57) + '实习协议',
    '甲'.repeat(60).concat('\n').repeat(4) + '租房合同',
    '实习协议；另行约定\n三方协议！\n租房合同？',
  ]) {
    assert.ok(!detectContractTypeDetailed(text).reasons.some(reason => reason.includes('标题')));
  }
});

test('四川三方全文末尾引用实习协议不增加实习标题分', async t => {
  const loader = registerSourceLoader();
  t.after(() => loader.deregister());
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const bytes = await readFile(new URL('../public/samples/tripartite-sichuan.pdf', import.meta.url));
  const { fullText } = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1 });
  const result = detectContractTypeDetailed(fullText + '\n本协议不替代实习协议。');
  assert.equal(result.type, 'tripartite');
  assert.ok(!result.reasons.includes('internship 标题 +6'));
});

test('untitled OCR text uses distinct body keywords with a six-point cap', () => {
  for (const [text, type, score, confidence] of [
    ['出租人（甲方）……承租人（乙方）……租金每月……押金……', 'lease', 4, 'medium'],
    ['实习单位……实习学生……实习报酬……', 'internship', 4, 'medium'],
    ['甲方（学校）……乙方（用人单位）……丙方（学生）……报到……', 'tripartite', 2, 'low'],
    ['租金租金押金租期出租人承租人房屋水电费', 'lease', 6, 'high'],
  ]) {
    const actual = detectContractTypeDetailed(text);
    assert.deepEqual([actual.type, actual.scores[type], actual.confidence], [type, score, confidence]);
  }
  assert.equal(detectContractType('租金租金'), null);
  assert.equal(detectContractType('招聘协议'), null);
  assert.equal(detectContractType('毕业生就业'), null);
  assert.deepEqual(detectContractTypeDetailed(''), {
    type: null, confidence: 'none', scores: { lease: 0, internship: 0, tripartite: 0 }, reasons: [],
  });
});

test('劳动合同和聘用合同标题优先于户口、用人单位，正文提及劳动合同不拦截', () => {
  for (const title of ['劳动合同', '劳 动 合 同 书', '聘用合同', '事业单位聘用合同', '固定期限劳动合同（示范文本）']) {
    const text = title + '\n甲方（用人单位）乙方（劳动者）户口所在地、工资和社会保险。';
    const result = detectContractTypeDetailed(text, '三方协议.pdf');
    assert.deepEqual([result.type, result.confidence, result.outOfScope], [null, 'none', 'labor']);
    assert.match(result.reasons.join(''), /标题.*合同.*劳动者.*用人单位/u);
    assert.equal(detectContractType(text), null);
  }
  for (const text of ['三方协议\n毕业生报到后与用人单位签订劳动合同，约定工资和社保。',
    '毕业生就业协议书\n劳动合同\n工资及社保另议。', '劳动合同期限和工资待定。毕业生就业三方协议']) {
    assert.equal(detectContractTypeDetailed(text, '劳动合同.pdf').type, 'tripartite');
  }
});

test('filename hints work without body text and exclude the extension', () => {
  for (const [name, type] of [
    ['张三-三方协议.pdf', 'tripartite'], ['租房合同.pdf', 'lease'],
    ['实习协议.pdf', 'internship'], ['扫描件-公 寓.pdf', 'lease'],
  ]) {
    const result = detectContractTypeDetailed('签字', name);
    assert.deepEqual([result.type, result.scores[type], result.confidence], [type, 4, 'medium']);
  }
  assert.equal(detectContractType('签字', '附件.实习'), null);
});

test('titles, conflicting evidence and tied scores respect priority and margins', () => {
  for (const [title, type] of [
    ['实习三方协议', 'internship'], ['岗位实习\n三方协议', 'internship'],
    ['毕业生就业三方协议', 'tripartite'], ['公租房租赁合同', 'lease'], ['租 住协议', 'lease'],
  ]) {
    const result = detectContractTypeDetailed(title);
    assert.equal(result.type, type);
    assert.equal(result.confidence, 'high');
  }
  assert.deepEqual(detectContractTypeDetailed('实习三方协议', '实习三方.pdf').scores, { internship: 11, tripartite: 5, lease: 0 });
  assert.equal(detectContractTypeDetailed('租房合同', '实习.pdf').confidence, 'medium');
  assert.equal(detectContractType('实习单位租金押金'), 'internship');
  assert.equal(detectContractType('报到证档案租金押金'), 'lease');
  assert.equal(detectContractTypeDetailed('租金押金房屋', '实习租房.pdf').confidence, 'high');
});

test('plan route accepts a filename, prioritizes a correction and enforces the length limit', async t => {
  const loader = registerSourceLoader();
  t.after(() => loader.deregister());
  const { POST } = await import('../src/app/api/plan/route.ts');
  const plan = body => POST(new Request('http://localhost/api/plan', {
    method: 'POST', body: JSON.stringify({ fullText: '签字', ...body }),
  }));
  const fileName = '扫描件-租房.pdf';
  assert.equal((await (await plan({ fileName })).json()).data.contractType, 'lease');
  const result = await (await plan({ fileName, contractType: 'internship' })).json();
  assert.equal(result.data.contractType, 'internship');
  assert.deepEqual(result.data.dimensions.map(d => d.name), reviewDimensionNames.internship);
  assert.equal((await plan({ fileName: '租'.repeat(201) })).status, 400);
});

test('劳动合同示例走 400 并提供识别依据，仍支持手动纠正，招聘陷阱示例保持三方 high', async t => {
  const loader = registerSourceLoader();
  t.after(() => loader.deregister());
  const { POST } = await import('../src/app/api/plan/route.ts');
  const { generatePlan } = await import('../src/lib/agent/planner.ts');
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  async function sample(fileName) {
    const bytes = await readFile(new URL('../public/samples/' + fileName, import.meta.url));
    return (await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1, fileName })).fullText;
  }
  const fullText = await sample('labor-contract-demo.pdf');
  const detection = detectContractTypeDetailed(fullText);
  assert.deepEqual([detection.type, detection.confidence, detection.outOfScope], [null, 'none', 'labor']);
  assert.equal(generatePlan(fullText), null);
  const request = contractType => POST(new Request('http://localhost/api/plan', {
    method: 'POST', body: JSON.stringify({ fullText, contractType }),
  }));
  const response = await request();
  assert.equal(response.status, 400);
  const body = await response.json();
  assert.deepEqual([body.ok, body.confidence, body.outOfScope, body.reasons], [false, 'none', 'labor', detection.reasons]);
  assert.match(body.error, /当前仅支持三方协议、实习协议和租房合同.*入职前核对.*手动选择类型/u);
  const manual = await (await request('tripartite')).json();
  assert.deepEqual([manual.ok, manual.data.contractType, manual.data.dimensions.length], [true, 'tripartite', 7]);
  const recruitment = detectContractTypeDetailed(await sample('recruitment-trap-demo.pdf'));
  assert.deepEqual([recruitment.type, recruitment.confidence], ['tripartite', 'high']);
});

test('contract tools have type-specific actions, unique labels and readable hints', () => {
  for (const [type, ids] of Object.entries({
    tripartite: ['baseline', 'promise', 'compare'], internship: ['baseline', 'compare'], lease: ['ledger', 'compare'],
  })) {
    const tools = getContractFeatures(type);
    assert.deepEqual(tools.map(t => t.id), ids);
    assert.equal(new Set(tools.map(t => t.label)).size, tools.length);
    assert.ok(tools.every(t => t.hint.trim()));
  }
});

test('the three homepage PDFs select the intended plan with high confidence', async t => {
  const loader = registerSourceLoader();
  t.after(() => loader.deregister());
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  for (const [file, fileName, type] of [
    ['tripartite-sichuan', '三方协议（四川版）.pdf', 'tripartite'],
    ['internship', '岗位实习协议.pdf', 'internship'],
    ['lease-shenzhen', '深圳保障性租赁住房合同.pdf', 'lease'],
  ]) {
    const bytes = await readFile(new URL(`../public/samples/${file}.pdf`, import.meta.url));
    const doc = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1, fileName });
    const result = detectContractTypeDetailed(doc.fullText, fileName);
    assert.deepEqual([result.type, result.confidence, result.scores[type]], [type, 'high', 16]);
  }
});

test('restored reviews distinguish a manual correction from automatic and older plans', async t => {
  const loader = registerSourceLoader();
  t.after(() => loader.deregister());
  const { readReviewSnapshot } = await import('../src/lib/store/review-cache.ts');
  const plan = { contractType: 'lease', dimensions: [] };
  const snapshot = { version: 2, fileName: '三方.pdf', fileSize: 123, pdfScale: 1, plan,
    risks: [], auditLog: [], blocks: [], savedAt: 1 };
  globalThis.window = { localStorage: { length: 0, getItem: () => JSON.stringify(snapshot) } };
  t.after(() => { delete globalThis.window; });
  for (const manualType of [true, false, undefined]) {
    plan.manualType = manualType;
    const restored = readReviewSnapshot('123-4567');
    assert.equal(restored.plan.contractType, 'lease');
    assert.equal(restored.plan.manualType, manualType);
  }
});
