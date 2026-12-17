import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST } = await import('../src/app/api/review/route.ts');
const { reviewDimensionNames } = await import('../src/lib/agent/plan-rules.ts');
const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');

const contractType = 'tripartite';
const dimensions = reviewDimensionNames[contractType].map((name, index) => ({
  id: `d${index + 1}`, name, reason: '核对相关条款。',
}));
const dimension = dimensions.find(({ name }) => name === '服务期与违约金');
const advice = '将本条修改为「双方按书面约定承担相应责任。」';
const supported = {
  title: '报到后须连续服务五年',
  quote: '第1条 乙方自报到之日起必须连续服务五年。',
  issue: '报到后必须连续服务五年。提前离开可能引发责任争议。按公平原则，服务义务应与对价相称。',
  level: 'high', advice, statuteId: null,
};
const weak = {
  title: '三年服务期和退出费用',
  quote: '第2条 乙方须履行三年服务期。',
  issue: '乙方须履行三年服务期。提前离职时可能需支付赔偿。按履约规则，提前退出可能产生争议。',
  level: 'high', requiredKeyword: '服务期', advice, statuteId: null,
};
const rejected = {
  title: '乙方提前解除要付三万元违约金',
  quote: '第3条 甲方提前解除协议的，应当向乙方支付违约金三万元。',
  issue: '解约须付违约金三万元。你提前解约会被索要三万元。按协议约定承担违约责任。',
  level: 'high', requiredKeyword: '违约金', advice, statuteId: null,
};
const rejectedRemedy = {
  title: '毕业生无救济',
  quote: '用人单位提前解除本协议的，无需承担违约责任。',
  issue: '单位提前解除协议可免责。你没有其他救济途径。按约定承担相应后果。',
  level: 'high', advice, statuteId: null,
};
const disputeResolution = '第八条 协议履行发生争议时，可向学校申请调解。';
const medium = {
  title: '乙方赔偿已支出招聘费用',
  quote: '第4条 乙方未履行已确认的入职义务时，承担甲方实际招聘费用的赔偿。',
  issue: '拒绝履行入职义务须赔偿招聘费用。你可能需要支付额外款项。按赔偿原则，承担金额须核实。',
  level: 'medium', advice, statuteId: null,
};
const fullText = ['毕业生就业三方协议', supported.quote, weak.quote, rejected.quote, medium.quote].join('\n');
const statuteName = '劳动合同法';
const rejectedWithCitation = { ...rejected, title: `《${statuteName}》规定乙方承担违约金` };
const rejection = { verdict: 'reject', reason: '引文约定甲方付款，结论却称乙方付款。' };

const responses = new Map([
  [supported.title, { verdict: 'support', reason: '引文规定了五年的连续服务义务。' }],
  [weak.title, { verdict: 'weak', reason: '条款写了服务期，未写明离职赔偿。' }],
  [rejected.title, rejection],
  [rejectedWithCitation.title, rejection],
  [rejectedRemedy.title, { verdict: 'reject', reason: '引文只约定单位免责，无法证明毕业生没有其他救济途径。' }],
]);

let calls = [];
let verificationFailure;
let useCitationInTitle = false;
const prohibitedReasons = new Map([
  ['opening book title mark', '引文只约定书面《通知。'],
  ['closing book title mark', '引文只约定书面通知》。'],
  ['single book title marks', '引文只约定〈书面通知〉。'],
  ['bare statute name', `引文还提及${statuteName}。`],
  ['statute name outside the catalog', '依据环境保护法判断。'],
  ['article number', '引文只约定第 １９ 条所述的条件。'],
  ['legal assessment', '该约定违法，应当认定无效。'],
]);
process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
mock.method(globalThis, 'fetch', async (_url, init) => {
  const { messages } = JSON.parse(init.body);
  const input = JSON.parse(messages.at(-1).content);
  let output;
  if (input.findings) {
    calls.push({ type: 'verify', input, prompt: messages[0].content });
    if (verificationFailure === 'network') return Response.json({}, { status: 502 });
    const verdicts = input.findings.toReversed().map(({ id, title }) => ({ id, ...responses.get(title) }));
    if (verificationFailure === 'duplicate') verdicts[1].id = verdicts[0].id;
    if (prohibitedReasons.has(verificationFailure)) verdicts[0].reason = prohibitedReasons.get(verificationFailure);
    output = { verdicts };
  } else {
    calls.push({ type: 'review', input });
    let risks = [];
    if (input.dimension.name === dimension.name) {
      if (input.requiredKeyword === '违约金') risks = [useCitationInTitle ? rejectedWithCitation : rejected];
      else if (input.contractText.includes(weak.quote)) risks = [supported, weak, medium];
      else if (input.contractText.includes(medium.quote)) risks = [medium];
    } else if (input.dimension.name === '违约救济与争议' && input.contractText.includes(rejectedRemedy.quote)) {
      risks = [rejectedRemedy];
    }
    output = { risks, checkedKeywords: [] };
  }
  return Response.json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] });
});
after(() => {
  mock.restoreAll();
  loader.deregister();
});

async function review(plan, text = fullText) {
  calls = [];
  const response = await POST(new Request('http://localhost/api/review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contractType, fullText: text, ...plan }),
  }));
  assert.equal(response.status, 200);

  const events = [];
  for await (const event of parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream()))) events.push(event);
  assert.deepEqual(events.filter(({ type }) => type === 'error'), []);
  assert.equal(events.at(-1).type, 'done');
  return events;
}

test('verifies primary and supplemental high risks in one legacy dimension call', async () => {
  const events = await review({ dimension });
  assert.deepEqual(calls.map(({ type }) => type), ['review', 'review', 'verify']);
  assert.equal(calls[1].input.requiredKeyword, '违约金');
  const submitted = calls[2].input.findings;
  assert.deepEqual(new Set(submitted.map(({ title }) => title)), new Set([supported.title, weak.title, rejected.title]));
  for (const { before, quote, after } of submitted) assert.ok(fullText.includes(before + quote + after));

  const findings = events.filter(({ type }) => type === 'risk').map(({ data }) => data);
  for (const risk of findings) {
    assert.ok(risk.retrieval.query.length <= 80);
    assert.ok(risk.retrieval.candidates.length <= 8);
    assert.equal(risk.retrieval.selectedId, risk.statuteId);
    if (risk.title === medium.title) assert.equal(risk.verification, undefined);
    else assert.deepEqual(risk.verification, {
      status: risk.title === weak.title ? 'weak' : 'supported', reason: responses.get(risk.title).reason,
    });
  }
  const emitted = events.filter(({ type }) => type === 'risk').map(({ data }) => [data.title, data.level]);
  assert.deepEqual(new Map(emitted), new Map([
    [supported.title, 'high'], [weak.title, 'medium'], [medium.title, 'medium'],
  ]));
  const rejectedAudit = events.find(({ type, message }) => type === 'review-audit' && message.startsWith('复核未通过：引文不足以支撑'));
  assert.equal(rejectedAudit?.dimensionId, dimension.id);
  assert.ok(rejectedAudit.message.includes(rejected.title));
  assert.ok(rejectedAudit.message.includes(responses.get(rejected.title).reason));
  assert.ok(events.some(({ type, message }) => type === 'review-audit' && message.includes('复核后降为提示')));
  assert.ok(events.findIndex(({ type, data }) => type === 'risk' && data.title === supported.title)
    > events.findIndex(({ type, message }) => type === 'review-audit' && message.startsWith('开始核验')));
  assert.deepEqual(events.find(({ type }) => type === 'reviewed').checkedKeywords, ['违约金']);
});

test('skips evidence verification for a dimension with only medium risks', async () => {
  const events = await review({ dimension }, medium.quote);
  assert.deepEqual(calls.map(({ type }) => type), ['review']);
  assert.deepEqual(events.filter(({ type }) => type === 'risk').map(({ data }) => data.title), [medium.title]);
});

test('marks a rejected required clause as checked and completes without a risk card', async () => {
  const events = await review({ dimension }, rejected.quote);
  assert.deepEqual(calls.map(({ type }) => type), ['review', 'review', 'verify']);
  assert.ok(events.every(({ type }) => type !== 'risk'));
  assert.deepEqual(events.find(({ type }) => type === 'reviewed').checkedKeywords, ['违约金']);
});

test('withdraws a no-remedy inference from an exemption with or without the dispute clause in view', async () => {
  const remedyDimension = dimensions.find(({ name }) => name === '违约救济与争议');
  for (const visibleContext of ['', `\n${disputeResolution}`]) {
    const events = await review({ dimension: remedyDimension }, rejectedRemedy.quote + visibleContext);
    const verification = calls.find(({ type }) => type === 'verify');
    assert.match(verification.prompt, /不懂法的人.*只凭这段引文.*相同的事实结论/u);
    assert.match(verification.prompt, /毕业生没有其他救济途径.*应判 reject/u);
    assert.equal(verification.input.findings[0].after, visibleContext);
    assert.ok(events.every(({ type }) => type !== 'risk'));
    const audit = events.find(({ type, message }) => type === 'review-audit' && message.startsWith('复核未通过'));
    assert.ok(audit?.message.includes(responses.get(rejectedRemedy.title).reason));
  }
});

test('omits book title marks and legal references from the rejection audit label', async () => {
  useCitationInTitle = true;
  try {
    const events = await review({ dimension }, rejected.quote);
    const audit = events.find(({ type, message }) => type === 'review-audit' && message.startsWith('复核未通过'));
    assert.match(audit.message, /结论 1/u);
    assert.ok(audit.message.includes(rejection.reason));
    assert.doesNotMatch(audit.message, /[《》〈〉]/u);
    assert.ok(!audit.message.includes(statuteName));
  } finally {
    useCitationInTitle = false;
  }
});

for (const failure of ['duplicate', 'network', ...prohibitedReasons.keys()]) {
  test(`preserves candidate risks and reports a warning on verification ${failure}`, async () => {
    verificationFailure = failure;
    try {
      const events = await review({ dimension });
      assert.equal(calls.filter(({ type }) => type === 'verify').length, 1);
      assert.equal(events.filter(({ type, warning }) => type === 'review-audit' && warning).length, 1);
      assert.equal(events.filter(({ type, data }) => type === 'risk' && data.level === 'high').length, 3);
      for (const { type, data } of events) {
        if (type === 'risk' && data.level === 'high') {
          assert.deepEqual(data.verification, { status: 'pending', reason: '核验未完成' });
        }
      }
      assert.ok(!events.some(({ type, message }) => type === 'review-audit' && message.startsWith('复核未通过')));
      if (prohibitedReasons.has(failure)) {
        assert.ok(events.every(({ type, message }) => type !== 'review-audit' || !message.includes(prohibitedReasons.get(failure))));
      }
    } finally {
      verificationFailure = undefined;
    }
  });
}
