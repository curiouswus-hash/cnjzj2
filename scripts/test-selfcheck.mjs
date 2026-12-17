import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST: plan } = await import('../src/app/api/plan/route.ts');
const { POST: review } = await import('../src/app/api/review/route.ts');
const { selfCheckDimension } = await import('../src/lib/agent/plan-rules.ts');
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

test('isolates invalid conflicts and locates long quotes before shortening the display', async () => {
  const firstQuote = '出租方承担设施维修责任。'.repeat(10);
  const secondQuote = '承租方承担设施维修责任。'.repeat(10);
  const long = {
    title: '  ' + '设施维修责任'.repeat(10), firstQuote, secondQuote,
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
