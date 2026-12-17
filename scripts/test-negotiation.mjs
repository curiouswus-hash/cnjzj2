import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST } = await import('../src/app/api/negotiate/route.ts');
const { findStatuteById } = await import('../src/lib/rag/statutes.ts');
const contractType = 'tripartite';
const tone = 'soft';

const baseRisk = {
  dimensionId: 'd1', level: 'high', confidence: 'medium', status: 'proposed',
  quoteRange: null, statute: null,
};
const servicePeriod = {
  ...baseRisk,
  id: 'service-period',
  title: '服务期内提前离开须赔偿',
  quote: '第六条：乙方在服务期内提前离开的，须赔偿甲方全部招聘费用，金额由甲方确定。',
  issue: '提前离开的赔偿范围和金额由单位单方确定，签署时无法预估费用。',
  advice: '约定费用凭证、双方书面确认和赔偿责任范围。',
};
const serviceDraft = {
  request: '我理解这条是想把服务期责任写清楚，能一起确认赔偿范围吗？',
  basis: '第六条把招聘费用全算给我，金额由单位单方定，我签之前没法知道要承担多少。',
  alternative: '能否改为提前离开时仅承担双方书面确认、有凭证的招聘支出？',
};
const probation = {
  ...baseRisk,
  id: 'probation',
  title: '只写试用期六个月',
  quote: '第二条：乙方入职后的试用期为六个月，劳动合同事项另行约定。',
  issue: '没有写明劳动合同期限，签署时无法确认试用期安排。',
  advice: '在报到前书面确认劳动合同期限和试用期起止日期。',
};
const probationDraft = {
  request: '我理解单位需要时间考察，能再确认一下第二条的期限吗？',
  basis: '第二条只写试用期六个月，没有写劳动合同期限，我无法判断转正时间和待遇。',
  alternative: '建议改为在报到前书面确认劳动合同期限，并写明试用期起止日期。',
};
const fixedPenalty = {
  ...baseRisk,
  id: 'fixed-penalty',
  title: '提前解约须支付五万元违约金',
  quote: '第三条：乙方提前解除本协议的，须向甲方支付违约金五万元。',
  issue: '条款约定固定违约金五万元，没有说明金额对应的损失。',
  advice: '约定按能提供凭证的直接损失计算赔偿额。',
  statute: findStatuteById('civil-585', contractType),
};
const penaltyDraft = {
  request: '我理解单位想提前约定违约责任，能再商量一下第三条的金额吗？',
  basis: '《民法典》第五百八十五条规定违约金过分高于实际损失时可以请求调减，第三条的五万元没有说明怎么算。',
  alternative: '可以调整为按能提供凭证的直接损失计算。',
};

let pendingOutputs = [];
let modelCalls = [];
process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
mock.method(globalThis, 'fetch', async (_url, { body }) => {
  modelCalls.push(JSON.parse(body));
  const output = pendingOutputs.shift();
  const content = typeof output === 'string' ? output : JSON.stringify(output);
  return Response.json({ choices: [{ message: { role: 'assistant', content } }] });
});
after(() => {
  mock.restoreAll();
  loader.deregister();
});

function formatDraft({ request, basis, alternative }) {
  return [request, basis, alternative].join('\n\n');
}

async function negotiate(risk, outputs) {
  pendingOutputs = [...outputs];
  modelCalls = [];
  const response = await POST(new Request('http://localhost/api/negotiate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ riskId: risk.id, risk, contractType, fullText: risk.quote, tone }),
  }));
  const payload = await response.json();
  assert.equal(modelCalls.length, outputs.length, 'unexpected number of model calls');
  assert.equal(response.status, 200, JSON.stringify(payload));
  assert.equal(payload.ok, true);
  return payload.data;
}

test('accepts a service-period draft grounded in the contract and its concrete impact', async () => {
  const data = await negotiate(servicePeriod, [serviceDraft]);
  assert.deepEqual(data, { script: formatDraft(serviceDraft) });
  assert.match(data.script, /我签之前没法知道要承担多少/u);
  assert.doesNotMatch(data.script, /《|根据相关法律规定/u);
  assert.match(modelCalls[0].messages[0].content, /根据相关法律规定/u);
});

test('accepts a probation draft that proposes a concrete contractual change', async () => {
  assert.deepEqual(await negotiate(probation, [probationDraft]), { script: formatDraft(probationDraft) });
});

test('preserves a directly supported Article 585 citation in a draft about a 50,000 yuan penalty', async () => {
  assert.deepEqual(await negotiate(fixedPenalty, [penaltyDraft]), { script: formatDraft(penaltyDraft) });
  const input = JSON.parse(modelCalls[0].messages[1].content);
  assert.ok(input.statutes.some(({ citation, fromFinding }) => citation === '《民法典》第五百八十五条' && fromFinding));
});

const alternativeMarkers = {
  能否改为: serviceDraft.alternative,
  建议改为: '建议改为由双方书面确认实际支出后再确定费用。',
  可以调整为: '可以调整为仅承担双方事先确认的招聘支出。',
  宜约定为: '宜约定为仅赔偿确有票据凭证的招聘支出。',
  '按…计算': '赔偿额按双方确认且有凭证的招聘支出计算。',
  '以…为限': '赔偿金额以双方事先书面确认的金额为限。',
  删除本条: '删除本条',
};

for (const [marker, alternative] of Object.entries(alternativeMarkers)) {
  test(`accepts ${marker} as the only alternative marker`, async () => {
    const draft = { ...serviceDraft, alternative };
    assert.deepEqual(await negotiate(servicePeriod, [draft]), { script: formatDraft(draft) });
  });
}

for (const length of [59, 60, 200, 201, 230, 260, 261]) {
  test(`validates the inclusive length range with a ${length}-character draft`, async () => {
    const { request } = serviceDraft;
    const alternative = alternativeMarkers.删除本条;
    const remaining = length - request.length - alternative.length;
    const basis = '双方应提前明确赔偿责任和费用范围以免签署后发生金额与承担方式上的争议'.repeat(8).slice(0, remaining);
    const draft = { request, basis: `${basis.slice(0, 6)}  ${basis.slice(6)}`, alternative };
    assert.equal(Array.from(formatDraft(draft).replace(/\s/gu, '')).length, length);

    if (length === 59 || length === 261) {
      assert.deepEqual(await negotiate(servicePeriod, [draft, draft, draft]), { script: formatDraft(draft) });
      assert.match(modelCalls[1].messages.at(-1).content, /60–260 字/u);
    } else {
      assert.deepEqual(await negotiate(servicePeriod, [draft]), { script: formatDraft(draft) });
    }
  });
}

for (const prefix of ['能否改为', '建议改为 ', '可以调整为', '宜约定为']) {
  test(`normalizes ${prefix}删除 before checking the proposed change`, async () => {
    const draft = { ...penaltyDraft, alternative: `${prefix}删除第3条中固定收取五万元违约金的约定？` };
    const data = await negotiate(fixedPenalty, [draft]);
    assert.deepEqual(data, { script: formatDraft({ ...draft, alternative: '建议删除第3条中固定收取五万元违约金的约定。' }) });
  });
}

const missingAlternative = { ...serviceDraft, alternative: '我希望我们再商量一下，看看双方能怎么协调。' };

test('regenerates once after a draft fails validation and returns the passing draft', async () => {
  assert.deepEqual(await negotiate(servicePeriod, [missingAlternative, serviceDraft]), {
    script: formatDraft(serviceDraft),
  });
});

test('regenerates after a vague legal reference and accepts a contract-grounded draft', async () => {
  const vagueDraft = {
    ...serviceDraft,
    basis: '根据相关法律规定，这个赔偿约定会影响我签约后承担的费用。',
  };
  assert.deepEqual(await negotiate(servicePeriod, [vagueDraft, serviceDraft]), {
    script: formatDraft(serviceDraft),
  });
});

test('keeps a complete short message when three attempts miss the style requirements', async () => {
  const shortDraft = { request: '我有个疑问。', basis: '金额不明确。', alternative: '删除本条。' };
  assert.deepEqual(await negotiate(servicePeriod, [missingAlternative, shortDraft, shortDraft]), {
    script: formatDraft(shortDraft),
  });
});

test('accepts a third draft that supplies the missing alternative', async () => {
  assert.deepEqual(await negotiate(servicePeriod, [missingAlternative, missingAlternative, serviceDraft]), {
    script: formatDraft(serviceDraft),
  });
});

test('keeps a complete message if later rewrites omit the proposal', async () => {
  const draft = { ...serviceDraft, request: '我想确认第六条的赔偿范围。' };
  assert.deepEqual(await negotiate(servicePeriod, [draft, missingAlternative, { request: draft.request }]), {
    script: formatDraft(draft),
  });
});

test('flags a missing first person even when all three paragraphs are present', async () => {
  const draft = { ...serviceDraft, request: '想和您确认第六条涉及的费用范围。', basis: '赔偿的金额由单位单方确定，签约时无法预估具体数额。' };
  assert.deepEqual(await negotiate(servicePeriod, [draft, draft, draft]), { script: formatDraft(draft), incomplete: true });
});

test('returns usable paragraphs from an incomplete final JSON response', async () => {
  const { basis, alternative } = serviceDraft;
  assert.deepEqual(await negotiate(servicePeriod, [missingAlternative, { basis, alternative }, { basis, alternative }]), {
    script: `${basis}\n\n${alternative}`, incomplete: true,
  });
});

test('returns a malformed final response with an incomplete flag', async () => {
  const raw = '这条的招聘费用由单位单方确定，我签字前想先确认金额和上限。';
  assert.deepEqual(await negotiate(servicePeriod, ['无法解析的第一版。', raw, raw]), { script: raw, incomplete: true });
});

test('preserves the first draft when the retry provides no text', async () => {
  assert.deepEqual(await negotiate(servicePeriod, [missingAlternative, '', '']), {
    script: formatDraft(missingAlternative), incomplete: true,
  });
});

test('returns usable text through five consecutive manual regenerations', async () => {
  let previousScript = formatDraft(serviceDraft);
  for (const alternative of Object.values(alternativeMarkers).slice(1, 6)) {
    const draft = { ...serviceDraft, alternative };
    const risk = { ...servicePeriod, negotiation: { script: previousScript, tone } };
    const data = await negotiate(risk, [draft]);
    assert.equal(JSON.parse(modelCalls[0].messages[1].content).previousScript, previousScript);
    assert.deepEqual(data, { script: formatDraft(draft) });
    previousScript = data.script;
  }
});
