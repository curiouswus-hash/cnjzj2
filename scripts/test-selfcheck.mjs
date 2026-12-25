import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST: plan } = await import('../src/app/api/plan/route.ts');
const { POST: review } = await import('../src/app/api/review/route.ts');
const { selfCheckDimension } = await import('../src/lib/agent/plan-rules.ts');
const { isSupplementalDurationConflict, reviewLocalConsistency } = await import('../src/lib/agent/selfcheck.ts');
const { findStructuralConflicts } = await import('../src/lib/agent/selfcheck-structure.ts');
const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
const { RiskDraftSchema } = await import('../src/lib/llm/schema.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');

const fileName = '三方协议_四川版_已填.pdf';
const bytes = Uint8Array.from(await readFile(new URL(`../samples/${fileName}`, import.meta.url)));
const sample = await extractDocIndex(bytes.buffer, { scale: 1, fileName });
const sampleBody = { fullText: sample.fullText, contractType: 'tripartite' };
const landlordClause = '第三条 房屋的日常维修由甲方负责。';
const tenantClause = '第三条 房屋的日常维修由乙方负责。';
const semanticConflict = {
  title: '维修义务主体矛盾', firstQuote: landlordClause, secondQuote: tenantClause,
  sharedSubject: '日常维修',
  conflict: '同一项日常维修分别约定由甲方和乙方负责。',
  advice: '统一两条关于日常维修的责任人，并写明维修的适用范围。',
};

process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
let failSemanticReview = false;
let rawConflicts;
mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const { messages, tools } = JSON.parse(body);
  const input = JSON.parse(messages.at(-1).content);
  let output;
  if (input.knownConflicts) {
    assert.equal(tools, undefined);
    assert.equal(Object.hasOwn(input, 'statuteCandidates'), false);
    if (failSemanticReview) return Response.json({}, { status: 401 });
    if (rawConflicts) return Response.json({ choices: [{ message: { content: rawConflicts } }] });
    const conflicts = [];
    if (input.contractText.includes(landlordClause)) {
      conflicts.push(semanticConflict, { ...semanticConflict, title: '虚构源文问题', secondQuote: '原文中没有这条约定。' });
    }
    output = { conflicts };
  } else if (input.dimension) {
    output = { risks: [], checkedKeywords: input.requiredKeywords ?? [] };
  } else {
    output = { findings: [] };
  }
  return Response.json({ choices: [{ message: { content: JSON.stringify(output) } }] });
});
after(() => {
  mock.restoreAll();
  loader.deregister();
});

function request(endpoint, body) {
  return new Request(`http://localhost/api/${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function run(body) {
  const response = await review(request('review', body));
  assert.equal(response.status, 200);
  const events = [];
  for await (const event of parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream()))) events.push(event);
  assert.ok(events.every(({ type }) => type !== 'error'));
  assert.equal(events.at(-1).type, 'done');
  return events;
}

function risks(events) {
  return events.filter(({ type }) => type === 'risk').map(({ data }) => {
    assert.ok(RiskDraftSchema.safeParse(data).success);
    return data;
  });
}

function assertSigningConflict(events) {
  const findings = risks(events).filter(({ title }) => title === '签约时点矛盾');
  assert.equal(findings.length, 1);
  const [{ dimensionId, issue, quote, quoteRange, statuteId }] = findings;
  assert.equal(dimensionId, selfCheckDimension.id);
  assert.equal(statuteId, null);
  assert.equal(sample.fullText.slice(quoteRange.start, quoteRange.end), quote);
  const excerpts = [...issue.matchAll(/「([^」]+)」/gu)].map(([, text]) => text);
  assert.equal(excerpts.length, 2);
  assert.ok(excerpts.every((text) => sample.fullText.includes(text)));
  assert.match(excerpts[0], /^二、.*报到后/u);
  assert.match(excerpts[1], /^三、.*试用期满后/su);
  assert.match(issue, /正文第二条.*正文第三条/u);
}

test('reports the filled PDF signing contradiction through both review entry points', async () => {
  const single = await run({ ...sampleBody, dimension: selfCheckDimension });
  assertSigningConflict(single);
  assert.ok(single.some(({ type }) => type === 'reviewed'));
  const planResponse = await plan(request('plan', { fullText: sample.fullText }));
  const { data } = await planResponse.json();
  assert.equal(data.contractType, 'tripartite');
  assertSigningConflict(await run({ ...sampleBody, dimensions: data.dimensions }));
});

test('keeps the PDF finding when semantic comparison is unavailable', async () => {
  failSemanticReview = true;
  try {
    const events = await run({ ...sampleBody, dimension: selfCheckDimension });
    assertSigningConflict(events);
    assert.ok(events.some(({ type, warning }) => type === 'review-audit' && warning));
    assert.ok(events.every(({ type }) => type !== 'reviewed'));
  } finally {
    failSemanticReview = false;
  }
});

test('reports structural conflicts and requires both exact quotes for clause conflicts', async () => {
  const fullText = [
    '第一条 租金每月三千元。',
    landlordClause,
    tenantClause,
    '第四条 押金为人民币壹仟元整（￥1,200.00）。',
  ].join('\n');
  const findings = risks(await run({ fullText, contractType: 'lease', dimension: selfCheckDimension }));
  assert.deepEqual(new Set(findings.map(({ title }) => title)), new Set([
    '条款编号跳号', '条款编号重复', '金额大小写不一致', '维修义务主体矛盾',
  ]));
  for (const { issue, statuteId } of findings) {
    const excerpts = [...issue.matchAll(/「([^」]+)」/gu)].map(([, text]) => text);
    assert.equal(excerpts.length, 2);
    assert.ok(excerpts.every((text) => fullText.includes(text)));
    assert.equal(statuteId, null);
  }
});

const probation = {
  title: '试用期期限冲突', sharedSubject: '试用期',
  firstQuote: '乙方试用期满后，如无被证明不符合聘（录）用条件',
  secondQuote: '试用期：乙方试用期为六个月，试用期满经甲方考核合格后转为正式员工',
  conflict: '两处写明的试用期期限不一致。', advice: '请统一正文与备注里的试用期约定。',
};

test('四川三方样本正文只写试用期满后，备注补充六个月，不误报且保留签约时点冲突', async () => {
  const compact = sample.fullText.replace(/\s+/gu, '');
  assert.ok(compact.includes(probation.firstQuote) && compact.includes(probation.secondQuote));
  rawConflicts = JSON.stringify({ conflicts: [probation] });
  try {
    const events = await run({ ...sampleBody, dimension: selfCheckDimension });
    assert.ok(events.some(event => event.type === 'reviewed'));
    assertSigningConflict(events);
    assert.ok(!risks(events).some(risk => risk.title === probation.title));
  } finally {
    rawConflicts = undefined;
  }
});

test('同一试用期写明三个月与六个月时仍报告冲突，保留两处原文', async () => {
  const item = { ...probation, firstQuote: '乙方试用期为三个月', secondQuote: '乙方试用期为六个月' };
  rawConflicts = JSON.stringify({ conflicts: [item] });
  try {
    const fullText = item.firstQuote + '。备注：' + item.secondQuote + '。';
    const findings = risks(await run({ fullText, contractType: 'tripartite', dimension: selfCheckDimension }));
    assert.deepEqual(findings.map(r => r.title), [item.title]);
    assert.equal(findings[0].quote, item.firstQuote);
    assert.ok(findings[0].issue.includes(item.secondQuote));
  } finally {
    rawConflicts = undefined;
  }
});

test('期限补充过滤与引文顺序无关，保留限制条件、无数字及非期限事项', () => {
  const { firstQuote, secondQuote, sharedSubject, conflict } = probation;
  assert.equal(isSupplementalDurationConflict(firstQuote, secondQuote, sharedSubject, conflict), true);
  assert.equal(isSupplementalDurationConflict(secondQuote, firstQuote, sharedSubject, conflict), true);
  assert.equal(isSupplementalDurationConflict('租赁安排待定', '租赁安排为12个月', '租赁安排', '租期约定不同'), true);
  assert.equal(isSupplementalDurationConflict(firstQuote, '试用期满后办理', sharedSubject, conflict), false);
  for (const term of ['不得', '不超过', '至少', '最长', '最短', '以内', '超过', '无需', '无须', '不承担', '不支付']) {
    assert.equal(isSupplementalDurationConflict(firstQuote, term + secondQuote, sharedSubject, conflict), false, term);
    assert.equal(isSupplementalDurationConflict(term + firstQuote, secondQuote, sharedSubject, conflict), false, term);
  }
  assert.equal(isSupplementalDurationConflict('按日万分之五承担违约责任', '每逾期一日按应付租金的10%支付违约金',
    '租金', '逾期付租费率冲突'), false);
});

test('lease-04-1 违约责任与违约金用词不同，仍保留租金费率冲突及两段原文', async () => {
  const firstQuote = '乙方未按约定时间支付租金、押金或者费用，应当按照日万分之五的标准承担违约责任';
  const secondQuote = '乙方逾期支付租金的，每逾期一日按应付租金的10%支付违约金';
  const item = {
    title: '逾期付租违约金标准冲突', firstQuote, secondQuote, sharedSubject: '违约金',
    conflict: '逾期支付租金分别按日万分之五和每日10%计收违约金。',
    advice: '请统一两处逾期支付租金的违约金标准。',
  };
  try {
    for (const pair of [item, { ...item, firstQuote: secondQuote, secondQuote: firstQuote }]) {
      rawConflicts = JSON.stringify({ conflicts: [pair] });
      const events = await run({ fullText: firstQuote + '。' + secondQuote, contractType: 'lease', dimension: selfCheckDimension });
      const findings = risks(events);
      assert.deepEqual(findings.map(r => r.title), [item.title]);
      assert.equal(findings[0].quote, firstQuote);
      assert.ok(findings[0].issue.includes(secondQuote));
    }
  } finally {
    rawConflicts = undefined;
  }
});

test('自检丢弃不同时间、不同义务和正文授权另约的补充金额', async () => {
  try {
    for (const [firstQuote, secondQuote, sharedSubject] of [
      ['试用期\n为12个月，试用起薪为4,800元/月', '报到期限为2027年6月20日至2027年7月5日', '试用期'],
      ['工作\n满1年且无违纪的予以退还', '试用期内乙方辞职或被辞退的，工资按60%结算', '工资'],
      ['违约金另行约定', '应承担相应的违约责任并向对方支付违约金3,000元', '违约金'],
      ['乙方应当按照合同约定在30日内支付押金', '乙方应当按照合同约定在30日内支付工资', '押金'],
      ['甲方应当承担维修责任', '甲方应当承担保密责任', '维修'],
      ['甲方承担维修义务', '维修费用由乙方承担', '设施维护'],
    ]) {
      const item = { ...semanticConflict, firstQuote, secondQuote, sharedSubject };
      rawConflicts = JSON.stringify({ conflicts: [item, { ...item, firstQuote: secondQuote, secondQuote: firstQuote }] });
      const events = await run({ fullText: firstQuote + '。' + secondQuote + '。', contractType: 'tripartite', dimension: selfCheckDimension });
      assert.deepEqual(risks(events), []);
      assert.ok(events.some(event => event.type === 'reviewed'));
    }
  } finally {
    rawConflicts = undefined;
  }
});

test('自检共同对象忽略排版空白，拒绝缺失、单字或未同时出现的词', async () => {
  const firstQuote = '日常维修由甲方负责';
  const secondQuote = '日常维\n修由乙方负责';
  rawConflicts = JSON.stringify({ conflicts: [undefined, '维', '甲方', '日常 维修'].map((sharedSubject, i) =>
    ({ ...semanticConflict, title: '日常维修冲突' + i, firstQuote, secondQuote, sharedSubject })) });
  try {
    const events = await run({ fullText: firstQuote + '。' + secondQuote + '。', contractType: 'lease', dimension: selfCheckDimension });
    assert.deepEqual(risks(events).map(r => r.title), ['日常维修冲突3']);
  } finally {
    rawConflicts = undefined;
  }
});

test('accepts equal amounts and numbering restarts in a separate attachment', async () => {
  const fullText = [
    '第一条 租金为人民币壹仟伍佰元整（￥1,500.00）。',
    '第二条 退租时办理交接。',
    '附件一：交接清单。',
    '第一条 门钥匙两把。',
    '第二条 门禁卡一张。',
  ].join('\n');
  assert.deepEqual(risks(await run({ fullText, contractType: 'lease', dimension: selfCheckDimension })), []);
});

const gapText = '第一条 甲方应付款。\n第二条 乙方应交货。\n第五条 双方应签字。';
const hasGap = findings => findings.some(finding => finding.title === '条款编号跳号');

test('结构自检默认报告跳号，可单独关闭', () => {
  assert.ok(hasGap(findStructuralConflicts(gapText)));
  assert.ok(!hasGap(findStructuralConflicts(gapText, { numberingGap: false })));
});

test('关闭跳号后仍检测同章重复编号和金额矛盾', () => {
  const text = '1.甲方应付款。\n2.乙方应交货。\n1.甲方应验收。';
  const options = { numberingGap: false };
  assert.deepEqual(findStructuralConflicts(text, options).map(f => f.title), ['条款编号重复']);
  const withAmount = gapText + '\n押金为人民币壹仟元整（￥1,200.00）。';
  assert.deepEqual(findStructuralConflicts(withAmount, options).map(f => f.title), ['金额大小写不一致']);
});

test('小写中文数字金额与阿拉伯数字一致时不误报，真不一致仍报', () => {
  const noFinding = ['违约金五万元整（¥50,000.00）。', '十万元整（¥100,000.00）', '十五万元整（¥150,000.00）',
    '一万元整（¥10,000.00）', '五十万元整（¥500,000.00）', '壹十万元整（¥100,000.00）', '伍万元整（¥50,000.00）',
    '伍万元整（¥50,000.00元）', '五千元整（¥5,000.00）', '两万元整（¥20,000.00）', '伍万零伍佰元伍角伍分（¥50,500.55）'];
  for (const text of noFinding) {
    assert.deepEqual(findStructuralConflicts(text).filter(f => f.title === '金额大小写不一致'), [], text);
  }
  const mismatched = ['伍万元整（¥60,000.00）', '五万元整（¥60,000.00）', '壹仟元整（¥10,000.00）', '五千元整（¥6,000.00）',
    '伍佰元整（¥50.00）', '伍万零伍佰元伍角伍分（¥50,500.50）'];
  for (const text of mismatched) {
    assert.equal(findStructuralConflicts(text).filter(f => f.title === '金额大小写不一致').length, 1, text);
  }
});

test('照片与扫描件跳过跳号，文字版 PDF 和未传来源时保留', () => {
  assert.ok(!hasGap(reviewLocalConsistency(gapText, undefined, 'image')));
  assert.ok(hasGap(reviewLocalConsistency(gapText, undefined, 'pdf')));
  assert.ok(hasGap(reviewLocalConsistency(gapText)));
});

test('审查请求在单维、快速和深度入口均按来源控制跳号', async () => {
  const contractType = 'tripartite';
  const planResponse = await plan(request('plan', { fullText: gapText, contractType }));
  const { data: { dimensions } } = await planResponse.json();
  for (const input of [{ dimension: selfCheckDimension }, { mode: 'fast', dimensions }, { mode: 'deep', dimensions }]) {
    for (const source of ['pdf', 'image']) {
      const events = await run({ fullText: gapText, contractType, source, ...input });
      assert.equal(hasGap(risks(events)), source === 'pdf', `${input.mode ?? 'single'} / ${source}`);
    }
  }
});

test('说明、术语、目录和短章节标题不产生重复或跳号', () => {
  const text = [
    '使用说明', '1.签字前请逐条阅读协议。', '4.填完后请认真检查。', '名词术语解释', '1.实习单位指接收方。',
    '目录', '一、基本信息', '二、甲方权利与义务', '五、协议解除',
    '一、基本信息', '1.甲方应先支付报酬。', '2.食宿条件', '3.甲方承担食宿费。', '二、甲方权利与义务',
  ].join('\n');
  assert.deepEqual(findStructuralConflicts(text), []);
  assert.deepEqual(findStructuralConflicts('说明\n1.请自行填写。\n1.请自行核对。\n第一条 甲方应付款。'), []);
});

for (const fileName of ['intern-01.pdf', 'tri-01.pdf']) {
  test(fileName + ' 跨章节从一重新编号不报告重复', async () => {
    const bytes = Uint8Array.from(await readFile(new URL('../fixtures/traps/' + fileName, import.meta.url)));
    const { fullText } = await extractDocIndex(bytes.buffer, { scale: 1, fileName, maxPages: Infinity });
    assert.ok(fullText.trim());
    assert.equal(findStructuralConflicts(fullText).filter(f => f.title === '条款编号重复').length, 0);
  });
}

test('正文第六项与名词术语解释第一、六项不构成重复', () => {
  const text = '6.乙方应遵守甲方规章制度。\n名词术语解释\n1.职业学校学生：指示范班学生。\n6.职业学校学生：指参加实习的学生。';
  assert.ok(!findStructuralConflicts(text).some(f => f.title === '条款编号重复'));
});

test('独立章节标题允许列表、小项和中文编号从非一的序号重新开始', () => {
  for (const marker of ['6.', '（六）', '六、']) {
    const text = marker + '甲方应付款。\n名词\n— 3 —\n术语解释\n' + marker + '乙方应验收。';
    assert.deepEqual(findStructuralConflicts(text), []);
  }
});

test('同章从一或从六重复，含标题词的正文不能重置序号', () => {
  for (const text of [
    '1.甲方应付款。\n2.乙方应交货。\n1.甲方应验收。',
    '1.甲方应付款。\n2.乙方应交货。\n3.甲方签收。\n4.乙方确认。\n5.甲方登记。\n6.乙方说明原因。\n6.双方验收。',
    '6.甲方交货。\n甲方说明，货物已交付。\n6.乙方验收。',
  ]) assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号重复']);
});

test('独立标题不重置条文和多级小数编号', () => {
  for (const marker of ['第六条 ', '2.6']) {
    const text = marker + '甲方应付款。\n其他事项\n' + marker + '乙方应验收。';
    assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号重复']);
  }
});

test('基本信息与名词术语解释的列表分别编号', () => {
  const text = '一、基本信息\n1.实习项目（甲方填写）\n2.实习单位\n名词术语解释\n1.职业学校学生：指实施全日制学历教育的学生。\n2.实习单位：指接收实习的单位。';
  assert.ok(!findStructuralConflicts(text).some(f => f.title === '条款编号重复'));
});

test('竖排补充协议标题允许章节重新从一开始', () => {
  const text = '一、甲方应付款。\n二、乙方应交货。\n十、未尽事宜，由三方另行约定。\n补\n充\n协\n议\n内\n容\n一、甲方拟录（聘）用乙方。\n二、乙方应如实介绍。';
  assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号跳号']);
});

test('小项跨竖排标题时跳过页码与装饰线', () => {
  const text = '（一）甲方提供材料。\n（二）乙方签收。\n补\n充\n— 2 —\n◆\n协\n议\n（一）甲方负责保管。';
  assert.deepEqual(findStructuralConflicts(text), []);
});

test('同一章节的中文编号真实重复仍须报告', () => {
  const text = '一、甲方应付款。\n二、乙方应交货。\n一、甲方应验收。';
  assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号重复']);
});

test('短章节内再次从一起号，不能重复使用同一个标题来消除重复', () => {
  const text = '基本信息\n1.甲方应付款。\n2.乙方应交货。\n1.甲方应验收。';
  assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号重复']);
});

test('附件冒号与首个编号同一行时从新列表开始，仍检查附件内部跳号', () => {
  const text = '1.甲方应付款。\n2.乙方应交货。\n附件：1.交接记录应由双方核对。\n2.双方分别保管一份。\n4.签收后登记。';
  assert.deepEqual(findStructuralConflicts(text).map(f => f.title), ['条款编号跳号']);
});

test('正文多组真实重复只保留第一组引文，仍报告其他跳号', () => {
  const text = '1.甲方应付款。\n2.乙方应交货。\n1.甲方应验收。\n2.乙方应开票。\n4.双方应签字。';
  const findings = findStructuralConflicts(text);
  assert.deepEqual(findings.map(({ title }) => title), ['条款编号重复', '条款编号跳号']);
  const { first, second } = findings[0];
  assert.equal(text.slice(first.start, first.end), '1.甲方应付款');
  assert.equal(text.slice(second.start, second.end), '1.甲方应验收');
});

test('isolates invalid conflicts and locates long quotes before shortening the display', async () => {
  const firstQuote = '出租方承担设施维修责任。'.repeat(10);
  const secondQuote = '承租方承担设施维修责任。'.repeat(10);
  const long = {
    title: '  ' + '设施维修责任'.repeat(10), firstQuote, secondQuote,
    sharedSubject: '设施维修责任',
    conflict: '设施维修责任不一致。'.repeat(10), advice: '请双方明确设施维修责任。'.repeat(20),
  };
  const valid = { ...semanticConflict, firstQuote: landlordClause.slice(4), secondQuote: tenantClause.slice(4) };
  const fullText = [valid.firstQuote, valid.secondQuote, firstQuote, secondQuote].join('\n');
  rawConflicts = JSON.stringify({ conflicts: [
    valid, long, { ...valid, title: '缺少建议字段', advice: undefined },
    null, { ...long, title: '没有原文支持', firstQuote: firstQuote.slice(0, 80) + '不存在' },
  ] });
  try {
    const events = await run({ fullText, contractType: 'lease', dimension: selfCheckDimension });
    assert.ok(events.some(({ type }) => type === 'reviewed'));
    assert.ok(!events.some((event) => event.warning));
    const findings = risks(events);
    assert.deepEqual(findings.map(({ title }) => title), [semanticConflict.title, long.title.trim().slice(0, 40)]);
    assert.equal(findings[1].quote, firstQuote);
    assert.equal(findings[1].advice.length, 200);
    assert.ok(findings[1].issue.endsWith(long.conflict.slice(0, 60)));
  } finally {
    rawConflicts = undefined;
  }
});

test('invalid JSON and invalid envelopes still fail the semantic check and surface an audit warning', async () => {
  try {
    for (const raw of ['{', '{"conflicts":null}']) {
      rawConflicts = raw;
      const events = await run({ ...sampleBody, dimension: selfCheckDimension });
      assert.ok(events.some((event) => event.warning && /JSON|条款对照格式不正确/u.test(event.message)));
      assert.ok(!events.some(({ type }) => type === 'reviewed'));
    }
  } finally {
    rawConflicts = undefined;
  }
});

for (const [expected, amounts] of [
  [0, ['5万元整（¥50,000.00）', '５万元整（¥50,000.00）', '人民币5万元（50000元）', '5.5万元（¥55,000.00）',
    '50,000.00元整（¥50,000.00）', '伍万元整（¥50,000.00）', '五万元整（¥50,000.00）', '5万元（5万元）',
    '2万元（20000）', '50000元（50000元）', '5萬元（50000元）']],
  [1, ['5万元整（¥60,000.00）', '人民币5万元（60000元）', '５．５万元（¥60,000.00）', '伍万元整（¥60,000.00）',
    '伍佰元整（¥50.00）', '五千元整（¥6,000.00）', '伍万零伍佰元伍角伍分（¥50,500.50）']],
]) {
  for (const text of amounts) {
    test(`金额配对${expected ? '只报一次冲突' : '不误报'}：${text}`, () => {
      const findings = reviewLocalConsistency(text).filter(item => item.title === '金额大小写不一致');
      assert.equal(findings.length, expected);
    });
  }
}
