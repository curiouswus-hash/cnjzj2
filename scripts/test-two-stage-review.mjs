import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, beforeEach, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST: plan } = await import('../src/app/api/plan/route.ts');
const { POST: review } = await import('../src/app/api/review/route.ts');
const { splitReviewBatches } = await import('../src/lib/agent/review-batches.ts');
const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
const { RiskDraftSchema } = await import('../src/lib/llm/schema.ts');
const { checkReviewIssue, issueSentences } = await import('../src/lib/agent/two-stage-verification.ts');
const { titleMatchesIssue } = await import('../src/lib/agent/two-stage-review.ts');
const { buildDiscoveryQuoteSource, groundDiscoveryQuote } = await import('../src/lib/agent/two-stage-quote.ts');

const previousReviewMode = process.env.CONTRACT_REVIEW_MODE;
process.env.CONTRACT_REVIEW_MODE = 'two-stage';
process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
let calls = [];
let discoveryPrompt;
let expansionPrompt;
let discovery;
let expansion;
let reviewDimension;
let verification;
let repair;

function verdict({ id, quote, issueSentences: sentences }, missing = []) {
  return { id, checks: sentences.map((_, index) => ({ index, evidence: [quote], missing: index === 0 ? missing : [] })), editProblems: [] };
}

function negotiation(anchor) {
  return { operation: 'negotiate', anchor, replacement: '', negotiationItems: ['适用的通知期限'] };
}

function phaseCalls(phase) {
  return calls.filter((call) => call.phase === phase);
}

beforeEach(() => {
  verification = ({ findings }) => findings.map((finding) => verdict(finding));
  repair = () => [];
});

mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const { messages, tools } = JSON.parse(body);
  const input = JSON.parse(messages[1].content);
  calls.push(input);
  if (input.dimension) {
    const risks = reviewDimension(input.dimension.name);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ risks, checkedKeywords: [] }) } }] });
  }
  assert.equal(tools, undefined);
  if (Object.hasOwn(input, 'knownConflicts')) {
    return Response.json({ choices: [{ message: { content: JSON.stringify({ conflicts: [] }) } }] });
  }
  let findings;
  if (Object.hasOwn(input, 'contractText')) {
    discoveryPrompt = messages[0].content;
    findings = discovery(input.contractText);
  } else if (input.phase === 'expand') {
    expansionPrompt = messages[0].content;
    findings = expansion(input).map((row) => ({ edit: negotiation(input.findings.find(({ id }) => id === row.id)?.quote ?? '无此条款'), ...row }));
  } else if (input.phase === 'repair') findings = repair(input);
  else if (input.phase === 'verifyEdit' || input.phase === 'recheckEdit') {
    findings = input.findings.map(({ id }) => ({ id, status: 'accept', problems: [] }));
  }
  else findings = verification(input);
  return Response.json({ choices: [{ message: { content: JSON.stringify({ findings }) } }] });
});
after(() => {
  if (previousReviewMode === undefined) delete process.env.CONTRACT_REVIEW_MODE;
  else process.env.CONTRACT_REVIEW_MODE = previousReviewMode;
  mock.restoreAll();
  loader.deregister();
});

function request(endpoint, body) {
  return new Request(`http://localhost/api/${endpoint}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

async function run(fullText, options = {}) {
  calls = [];
  const p = await plan(request('plan', { fullText }));
  assert.equal(p.status, 200);
  assert.equal(calls.length, 0);
  const { data } = await p.json();
  const r = await review(request('review', { ...data, fullText, ...options }));
  assert.equal(r.status, 200);
  const events = [];
  for await (const event of parseNdjsonStream(r.body.pipeThrough(new TextDecoderStream()))) events.push(event);
  assert.deepEqual(events.filter(({ type }) => type === 'error'), []);
  assert.equal(events.at(-1).type, 'done');
  const risks = events.filter(({ type }) => type === 'risk').map(({ data: risk }) => {
    assert.ok(RiskDraftSchema.safeParse(risk).success);
    assert.equal(fullText.slice(risk.quoteRange.start, risk.quoteRange.end), risk.quote);
    return risk;
  });
  return { data, events, risks };
}

test('两种模式各审计一次补充检查，已覆盖的年付风险保留模型结论', async () => {
  const quote = '乙方签约时一次性支付全年租金。';
  const issue = '乙方一次性支付全年租金。退租时可能难以收回预付款。按双方约定核对退款条件。';
  const modelRisk = {
    quote, issue, level: 'medium', title: '租金年付的退款风险',
    advice: '改为按月支付并约定退租时的退款条件。', statuteId: null,
  };
  for (const covered of [false, true]) {
    discovery = () => covered ? [{ quote, issue }] : [];
    expansion = ({ findings }) => findings.map(({ id }) => ({ id, dimension: '租金与调整机制', ...modelRisk }));
    reviewDimension = (name) => covered && name === '租金与调整机制' ? [modelRisk] : [];
    for (const mode of ['fast', 'deep']) {
      const { risks, events } = await run('房屋租赁合同\n' + quote, { mode });
      assert.equal(events.filter((e) => e.type === 'review-audit' && e.message.startsWith('补充条款检查：命中 1 项')).length, 1);
      assert.equal(risks.length, 1);
      assert.equal(risks[0].title, covered ? modelRisk.title : '一次性支付全年租金');
      if (!covered) assert.equal(risks[0].confidence, 'medium');
    }
  }
});

test('同一补充协议的不同问题按最终首句决定标题', async () => {
  const quote = '乙方试用期为6个月，须无条件服从甲方岗位轮换安排。';
  discovery = () => [{ quote, issue: '乙方试用期为6个月。' }, { quote, issue: '乙方须无条件服从甲方岗位轮换安排。' }];
  expansion = ({ findings }) => findings.map(({ id }) => ({
    id, dimension: '其他', level: 'medium', title: '岗位轮换须无条件服从',
  }));
  const { risks } = await run('普通高等学校毕业生就业三方协议\n' + quote);
  assert.deepEqual(risks.map(({ title }) => title), ['试用期约定存在条款错位', '岗位轮换须无条件服从']);
});

test('defaults to seven single-dimension reviews and retains the batch response format', async (t) => {
  delete process.env.CONTRACT_REVIEW_MODE;
  t.after(() => { process.env.CONTRACT_REVIEW_MODE = 'two-stage'; });
  const rentDimension = '租金与调整机制';
  const rent = {
    title: '租金可随时提高', quote: '甲方有权随时提高每月租金。', level: 'medium', statuteId: null,
    issue: '甲方有权随时提高租金。你的租金支出可能增加。按原文中的调价条件判断。',
    advice: '将随时调价改为双方书面协商后生效。',
  };
  reviewDimension = (name) => name === rentDimension ? [rent] : [];

  const { data, events, risks } = await run(`房屋租赁合同\n${rent.quote}`);
  assert.deepEqual(calls.map(({ dimension }) => dimension?.name).sort(), data.dimensions.map(({ name }) => name).sort());
  assert.deepEqual(events.filter(({ type }) => type === 'reviewed').map(({ dimensionId }) => dimensionId).sort(),
    [...data.dimensions.map(({ id }) => id), 'other', 'selfcheck'].sort());
  assert.deepEqual(risks.map(({ title, level, dimensionId }) => [title, level, dimensionId]), [
    [rent.title, rent.level, data.dimensions.find(({ name }) => name === rentDimension).id],
  ]);
});

test('returns other dimension findings when one dimension cannot locate its quote', async (t) => {
  delete process.env.CONTRACT_REVIEW_MODE;
  t.after(() => { process.env.CONTRACT_REVIEW_MODE = 'two-stage'; });
  const rent = {
    title: '租金可随时提高', quote: '甲方有权随时提高每月租金。', level: 'medium', statuteId: null,
    issue: '甲方有权随时提高租金。你的租金支出可能增加。按原文中的调价条件判断。',
    advice: '将随时调价改为双方书面协商后生效。',
  };
  const failedName = '租期与续租';
  reviewDimension = (name) => {
    if (name === '租金与调整机制') return [rent];
    if (name === failedName) return [{ ...rent, quote: '这段引文没有出现在合同中。' }];
    return [];
  };

  const { data, events, risks } = await run(`房屋租赁合同\n${rent.quote}`);
  const failedId = data.dimensions.find(({ name }) => name === failedName).id;
  const failed = events.filter(({ type, error }) => type === 'reviewed' && error);
  assert.deepEqual(failed.map(({ dimensionId }) => dimensionId), [failedId]);
  assert.match(failed[0].error, /无法在合同原文中定位/u);
  assert.deepEqual(risks.map(({ title }) => title), [rent.title]);
});

test('passes quote and issue to expansion before classifying title and level', async () => {
  const rent = { quote: '甲方有权随时提高每月租金。', issue: '甲方有权随时提高租金' };
  const furniture = { quote: '甲方可以随时撤走屋内的家具。', issue: '甲方可随时撤回家具' };
  const deposit = { quote: '押金在交接后择期退还。', issue: '押金在交接后择期退还。原文未提及具体退还时间。' };
  const fullText = ['房屋租赁合同', rent.quote, furniture.quote, deposit.quote].join('\n');
  discovery = () => [rent, furniture, deposit];
  expansion = ({ findings }) => [
    {
      id: findings.find(({ issue }) => issue === rent.issue).id,
      dimension: '租金与调整机制', level: 'high', title: '租金可随时提高',
      impact: '你的租金支出可能增加', basis: '按原文中的调价条件判断',
      advice: '将随时调价改为双方书面协商后生效。', statuteId: null,
    },
    { id: findings.find(({ issue }) => issue === furniture.issue).id, dimension: '无效的维度名称' },
    { id: findings.find(({ issue }) => issue === deposit.issue).id, dimension: '其他', level: 'medium', title: '押金退还期限不明' },
    { id: 'invented', dimension: '租期与续租', level: 'high', title: '虚构审查结论' },
  ];
  const { data, events, risks } = await run(fullText);
  assert.equal(phaseCalls('expand').length, 1);
  assert.equal(phaseCalls('verify').length, 1);
  assert.deepEqual(calls[0], { contractText: fullText, contractType: 'lease' });
  assert.match(discoveryPrompt, /quote[\s\S]*issue/u);
  assert.match(discoveryPrompt, /逐字/u);
  assert.match(discoveryPrompt, /完整/u);
  assert.equal(Object.hasOwn(calls[1], 'contractText'), false);
  assert.equal(calls[1].dimensions.length, 7);
  for (const finding of calls[1].findings) {
    assert.deepEqual(Object.keys(finding).sort(), ['after', 'before', 'id', 'issue', 'missingContext', 'quote', 'statuteIds']);
  }
  assert.deepEqual(calls[1].findings.map(({ quote, issue }) => ({ quote, issue })), [rent, furniture, deposit]);
  assert.deepEqual(risks.map(({ level }) => level), ['high', 'medium', 'info']);
  assert.deepEqual(risks.map(({ dimensionId }) => dimensionId), [
    data.dimensions.find(({ name }) => name === '租金与调整机制').id, 'other', 'other',
  ]);
  assert.deepEqual(risks.map(({ title }) => title), ['租金可随时提高', '押金退还期限不明', furniture.issue]);
  assert.equal(risks[0].quote, rent.quote);
  const { query, candidates, selectedId } = risks[0].retrieval;
  assert.equal(query, `${rent.issue} ${rent.quote}`);
  assert.equal(selectedId, null);
  assert.ok(candidates.length > 0);
  assert.equal(new Set(candidates.map(({ id }) => id)).size, candidates.length);
  assert.ok(candidates.every(({ code, article, selected }) => code && article && !selected));
  assert.equal(risks[0].verification.status, 'supported');
  assert.equal(risks[0].issue, `${rent.issue}。`);
  assert.equal(events.filter(({ type }) => type === 'reviewed').length, 9);
});

test('rejects unordered keys, extra keys and edited source while restoring clipped source text', async () => {
  const quote = '乙方必\n须按期交纳押金，否则承担违约责任。';
  const issue = '原文未提及押金交纳期限';
  const valid = { quote, issue };
  const termination = '经查实，乙方存在任一禁止行为的，甲方有权解除合同。';
  const refund = '剩余部分无息退还给乙方（如有租金余额一并予以退还）。';
  const clippedTermination = { quote: termination.replace(/^经查实，/u, ''), issue: '乙方存在禁止行为时，甲方有权解除合同' };
  const clippedRefund = { quote: refund.slice(0, refund.indexOf('（')), issue: '剩余部分无息退还给乙方' };
  discovery = () => [
    { issue: '应明确押金金额', quote },
    { quote, issue: '应明确押金交纳日期', reading: '乙方必须按期交纳押金' },
    { quote: quote.replace('交纳', '退还'), issue: '应明确押金退还时限' },
    { quote: quote.replace('，', '。'), issue: '应明确押金支付时限' },
    { quote: quote.replace(/。$/u, '！'), issue: '应明确押金违约责任' },
    { quote: '押金', issue: '应明确押金金额' },
    clippedTermination,
    clippedRefund,
    valid,
  ];
  expansion = ({ findings }) => findings.map(({ id }) => ({ id, dimension: '其他', title: issue, level: 'medium' }));

  const expandedRefund = [quote, termination, refund].join('\n');
  const { risks } = await run(`房屋租赁合同\n${expandedRefund}`);
  assert.deepEqual(phaseCalls('expand')[0].findings.map(({ quote, issue }) => ({ quote, issue })), [
    { ...clippedTermination, quote: termination }, { ...clippedRefund, quote: expandedRefund }, valid,
  ]);
  assert.equal(risks.find((risk) => risk.quote === termination).exaggerated, true);
  assert.ok(risks.some((risk) => risk.quote === expandedRefund));
  assert.ok(risks.some((risk) => risk.quote === valid.quote));
});

test('ignores whitespace when matching evidence while returning complete source quotes and offsets', async () => {
  const sourceQuote = '乙方拒查、拒修的，由此导致的一切损失（包括\n　第三方 损失\t）由乙方\u0085承担。';
  const liability = {
    quote: '乙方拒查、拒修的，由此导致的一切损失（包括第三方损失）由乙方承担。',
    issue: '拒查拒修造成的第三方损失由乙方承担',
  };
  const measures = {
    quote: '甲方有权视情节轻重采取以下措施：1.限期整改；2.解除合同。',
    issue: '原文未提及判断情节轻重的具体标准',
  };
  const measuresSource = '甲方有\n权视情节轻重采取以下措施：\n1.限期整改；\n2.解除合同。';
  const fullText = `房屋租赁合同\n${sourceQuote}\n${measuresSource}`;
  discovery = () => [liability, measures];
  expansion = ({ findings }) => findings.map(({ id, issue }) => ({ id, title: issue, dimension: '其他' }));

  const { risks } = await run(fullText);
  assert.deepEqual(calls[1].findings.map(({ quote, issue }) => ({ quote, issue })), [
    { ...liability, quote: sourceQuote }, { ...measures, quote: measuresSource },
  ]);
  assert.deepEqual(risks.map(({ quote, quoteRange }) => [quote, quoteRange]),
    [sourceQuote, measuresSource].map((quote) => {
      const start = fullText.indexOf(quote);
      return [quote, { start, end: start + quote.length }];
    }));
});

test('flags unmarked or mixed inferences and accepts separately marked omissions', async () => {
  const rent = {
    quote: '违约金按照每日万分之三的标准计算。',
    issue: '违约金按每日万分之三计算。原文未约定总额上限。',
  };
  const termination = {
    quote: '经查实，乙方存在本责任书中任一禁止行为的，甲方有权视情节轻重采取以下措施：1.限期整改；2.解除合同；3.造成损失的，依法追究赔偿责任。',
    issue: '经查实乙方存在本责任书中任一禁止行为时，甲方有权视情节轻重采取限期整改、解除合同、造成损失的依法追究赔偿责任。原文用「视情节轻重」作为判断标准。原文未提及具体情形。',
  };
  const combined = '违约金按每日万分之三计算，原文未提及总额上限。';
  const unmarkedCap = '违约金按日累计未设上限，长期欠租可能累积高额赔付';
  const unmarkedDiscretion = '情节轻重无标准，甲方裁量权缺乏约束';
  const flagged = [
    { ...rent, issue: unmarkedCap }, { ...termination, issue: unmarkedDiscretion }, { ...rent, issue: combined },
    { ...rent, issue: '违约金按每日万分之三计算；原文未提及计算期限。' },
    { ...rent, issue: '原文未约定总额上限，长期欠租可能累积高额赔付。' },
  ];
  discovery = () => [...flagged, rent, termination];
  expansion = ({ findings }) => findings.map(({ id }) => ({ id, dimension: '其他', title: '合同约定待确认', level: 'high' }));

  const { risks } = await run(`房屋租赁合同\n${rent.quote}\n${termination.quote}`);
  assert.deepEqual(phaseCalls('expand').flatMap((call) => call.findings.map(({ issue }) => issue)), [...flagged, rent, termination].map(({ issue }) => issue));
  assert.equal(risks.length, 7);
  for (const { issue } of [rent, termination]) {
    const risk = risks.find((item) => item.issue.startsWith(issue));
    assert.equal(risk?.level, 'high');
    assert.equal(risk.exaggerated, undefined);
  }
  for (const { issue } of flagged) {
    const risk = risks.find((item) => item.issue.startsWith(issue));
    assert.equal(risk?.level, 'medium');
    assert.equal(risk.exaggerated, true);
  }
});

test('keeps exaggerated findings and downgrades once using quote checks and the expansion verdict', async () => {
  const liability = {
    quote: '乙方未及时通知的，视情节承担相应赔偿责任。',
    issue: '乙方一律承担任何纠纷的全部赔偿责任',
  };
  const termination = {
    quote: '经查实，乙方存在任一禁止行为的，甲方有权视情节轻重解除合同；造成损失的，依法追究赔偿责任。',
    issue: '乙方存在禁止行为时，甲方有权解除合同、追究赔偿责任。',
  };
  const repair = {
    quote: '甲方承担约定的维修费用。',
    issue: '乙方可能承担任何维修费用。原文未提及约定的维修费用范围',
  };
  const deposit = {
    quote: '乙方必\n须按期交纳押金。',
    issue: '乙方必须按期交纳押金',
  };
  const renewal = {
    quote: '乙方申请续租时应提交申请材料。',
    issue: '按原文约定乙方无权申请续租',
  };
  const exemption = { quote: '出租人解除合同时无需承担违约责任。', issue: '承租人无救济' };
  const classifications = new Map([
    [liability.issue, { title: '未通知的赔偿责任', level: 'high', impact: '乙方一律承担任何纠纷的全部赔偿责任' }],
    [termination.issue, { title: '禁止行为处理措施', level: 'high', unsupportedQualification: true }],
    [repair.issue, { title: '维修费用承担争议', level: 'medium', impact: '乙方可能承担任何维修费用' }],
    [deposit.issue, { title: '交纳押金时间要求', level: 'high', unsupportedQualification: false }],
    [renewal.issue, { title: '续租申请材料要求', level: 'info', impact: '按原文约定乙方无权申请续租' }],
    [exemption.issue, { title: '解除合同时的违约责任', level: 'medium' }],
  ]);
  const findings = [liability, termination, repair, deposit, renewal, exemption];
  discovery = () => findings;
  expansion = ({ findings }) => findings.map(({ id, issue }) => ({ id, dimension: '其他', ...classifications.get(issue) }));
  verification = ({ findings }) => findings.map((finding) => verdict(finding,
    finding.quote === termination.quote ? ['未保留查实、情节轻重及造成损失的前提'] : []));

  const { risks } = await run(['房屋租赁合同', ...findings.map(({ quote }) => quote)].join('\n'));
  assert.equal(phaseCalls('expand').flatMap((call) => call.findings).length, findings.length);
  assert.match(expansionPrompt, /operation、anchor、replacement、negotiationItems/u);
  assert.deepEqual(risks.map(({ quote, level, exaggerated }) => [quote, level, exaggerated]), [
    [deposit.quote, 'high', undefined],
    [liability.quote, 'medium', true],
    [termination.quote, 'medium', true],
    [repair.quote, 'info', true],
    [renewal.quote, 'info', true],
    [exemption.quote, 'info', true],
  ]);
});

test('flags dropped loss and payer restrictions even when expansion misses them', async () => {
  const examples = [
    {
      quote: '经查实，乙方存在任一禁止行为的，甲方有权视情节轻重解除合同；造成损失的，依法追究赔偿责任。',
      grounded: '经查实乙方存在禁止行为时，甲方可视情节轻重解除合同；造成损失的，依法追究赔偿责任。',
      overstatement: '经查实乙方存在禁止行为时，甲方可视情节轻重解除合同并追究赔偿责任。',
    },
    {
      quote: '乙方办理完退房手续10个工作日内，甲方应当在扣除乙方应承担的租金、费用以及违约赔偿金后，将剩余部分无息退还给乙方。',
      grounded: '办理完退房手续10个工作日内，甲方应扣除乙方应承担的租金、费用及违约赔偿金后，无息退还乙方剩余部分。',
      overstatement: '办理完退房手续10个工作日内，甲方扣除租金、费用及违约赔偿金后，无息退还乙方剩余部分。',
    },
  ];
  discovery = () => examples.flatMap(({ quote, grounded, overstatement }) => [
    { quote, issue: grounded }, { quote, issue: overstatement },
  ]);
  expansion = ({ findings }) => findings.map(({ id }) => ({
    id, title: '合同条件待核实', dimension: '其他', level: 'high', unsupportedQualification: false,
  }));

  const { risks } = await run(['房屋租赁合同', ...examples.map(({ quote }) => quote)].join('\n'));
  assert.equal(risks.length, 4);
  for (const { grounded, overstatement } of examples) {
    const supported = risks.find(({ issue }) => issue.startsWith(grounded));
    assert.equal(supported?.level, 'high');
    assert.equal(supported.exaggerated, undefined);
    const flagged = risks.find(({ issue }) => issue.startsWith(overstatement));
    assert.equal(flagged?.level, 'medium');
    assert.equal(flagged.exaggerated, true);
  }
});

test('splits at real page starts, runs each discovery independently and deduplicates before expansion', async () => {
  const common = { quote: '甲方有权随时提高每月租金。', issue: '租金可随时被调高' };
  const last = { quote: '甲方可以单方从押金中扣款。', issue: '押金可由甲方单方扣除' };
  const pages = [
    `房屋租赁合同\n${'前'.repeat(2800)}\n${common.quote}\n`,
    `${'中'.repeat(2800)}\n${common.quote}\n`,
    `${'后'.repeat(2800)}\n${last.quote}`,
  ];
  const fullText = pages.join('');
  const pageStarts = [pages[0].length, pages[0].length + pages[1].length];
  discovery = (part) => {
    if (part.includes(last.quote)) return [last];
    return [part === pages[1] ? { ...common, quote: common.quote.replace('每月', '每 月') } : common];
  };
  expansion = ({ findings }) => findings.map(({ id, issue }) => ({ id, dimension: '其他', title: issue, level: 'high' }));
  const { risks } = await run(fullText, { pageStarts });
  assert.deepEqual(calls.slice(0, 3).map(({ contractText }) => contractText).sort(), [...pages].sort());
  assert.deepEqual(phaseCalls('expand')[0].findings.map(({ quote, issue }) => ({ quote, issue })), [common, last]);
  assert.equal(risks[0].quoteRange.start, pages[0].indexOf(common.quote));
  assert.equal(risks[1].quoteRange.start, fullText.indexOf(last.quote));
});

test('splitting observes the 3000 and 8000 boundaries and does not lose characters', () => {
  for (const [length, count] of [[2999, 1], [3000, 2], [8000, 2], [8001, 3]]) {
    const text = `\n${'合'.repeat(length)}\n`;
    const batches = splitReviewBatches(text);
    assert.equal(batches.length, count);
    assert.equal(batches.map(({ text }) => text).join(''), text);
    for (const { text: part, offset } of batches) assert.equal(text.slice(offset, offset + part.length), part);
  }
  assert.deepEqual(reviewPageStarts([
    { page: 1, charStart: 0 }, { page: 2, charStart: 40 }, { page: 2, charStart: 50 }, { page: 4, charStart: 90 },
  ]), [40, 90]);
});

test('quotes a back-reference across sibling paragraphs and never borrows the previous list introduction', () => {
  const last = '5.2剩余部分无息退还给乙方。';
  const article = `5.1乙方支付租赁保证金。\n${last}`;
  const target = '（1）乙方应当报告争议事项。';
  const fullText = `${article}\n甲方须履行下列义务：\n（1）检查设施。\n\n其他约定\n${target}`;
  const source = buildDiscoveryQuoteSource(fullText);
  assert.deepEqual(groundDiscoveryQuote(source, last), {
    quote: article, quoteRange: { start: 0, end: article.length }, missingContext: false,
  });
  assert.equal(groundDiscoveryQuote(source, target).quote, target);
});

test('keeps the first ten distinct findings per batch and sorts the classified risks by severity and document order', async () => {
  const perPage = (label, count) => Array.from({ length: count }, (_, index) => ({
    quote: `${label}方可以另行收取第${index}项费用。`,
    issue: `${label}方可以加收第${index}项费用`,
  }));
  const first = perPage('甲', 11);
  const second = [first[0], ...perPage('乙', 10)];
  const pages = [`房屋租赁合同\n${'附'.repeat(1500)}\n` + first.map(({ quote }) => quote).join('\n'),
    `\n${'录'.repeat(1500)}\n` + second.map(({ quote }) => quote).join('\n')];
  discovery = (part) => part.includes('房屋租赁合同') ? [first[0], ...first] : second;
  const highIssues = new Set([first[0].issue, first[9].issue, second[9].issue]);
  expansion = ({ findings }) => [...findings].reverse().map(({ id, issue }) => ({
    id, title: issue, dimension: '其他', level: highIssues.has(issue) ? 'high' : 'info',
  }));
  const { risks } = await run(pages.join(''), { pageStarts: [pages[0].length] });
  const expected = [first[0], first[9], second[9], ...first.slice(1, 9), ...second.slice(1, 9)].map(({ issue }) => issue);
  assert.deepEqual(phaseCalls('expand').flatMap((call) => call.findings.map(({ issue }) => issue)), [...first.slice(0, 10), ...second.slice(1, 10)].map(({ issue }) => issue));
  assert.deepEqual(risks.map(({ title }) => title), expected);
});

for (const [header, contractType] of [['普通高等学校毕业生就业三方协议', 'tripartite'], ['岗位实习协议', 'internship']]) {
  test(`${contractType} describes a misplaced probation clause without a statutory duration claim`, async () => {
    const quote = '乙方报到后参加试用，试用期为六个月。';
    discovery = () => [{
      quote, issue: '六个月试用期超出法定期限',
    }];
    expansion = ({ findings }) => [{
      id: findings[0].id, dimension: '其他', title: '试用期超过法定上限', level: 'medium', impact: '超期部分可能无法执行',
      basis: '按试用期不得超过法定上限', advice: '将超过法定上限的六个月试用期改为两个月。',
    }];
    const { risks } = await run(`${header}\n${quote}`);
    assert.equal(calls[0].contractType, contractType);
    assert.match(discoveryPrompt, /三方协议.*实习协议.*没有劳动合同期限.*超期/su);
    for (const prompt of [discoveryPrompt, expansionPrompt]) {
      assert.match(prompt, /提示级（medium）报告。issue 只写引文能直接读出的事实.*试用期为12个月.*和缺失句.*原文未约定劳动合同期限/u);
      assert.match(prompt, /不要把“三方协议”“试用期条款错位”“需在劳动合同中核对”.*写进 issue.*放在标题或建议\/改文中/u);
      assert.match(prompt, /不得把推算的工资比例.*原文未约定/u);
    }
    assert.equal(calls[1].findings[0].issue.replace(/。$/u, ''), quote.replace(/。$/u, ''));
    assert.equal(risks.length, 1);
    assert.equal(risks[0].quote, quote);
    assert.equal(risks[0].level, 'medium');
    assert.equal(risks[0].title, '试用期约定存在条款错位');
    assert.equal(risks[0].issue, quote);
    assert.doesNotMatch([risks[0].title, risks[0].issue, risks[0].advice].join(' '), /超过法定上限|超出法定期限|超期/u);
  });
}

test('omits labor-contract-law citations from every report while preserving the exact source quote', async () => {
  const quote = '用人单位要求乙方履行保密义务，并引用《劳动合同法》第二十三条。';
  const contractFact = '用人单位要求乙方履行保密义务。';
  const otherCitationTitle = '《竞业管理条例》第三条涉及保密义务';
  const title = `按《劳动合同法》核对。${otherCitationTitle}`;
  const issue = `${contractFact}按劳动合同法审查保密范围。`;
  const statuteId = 'labor-contract-23';
  discovery = () => [{ quote, issue }];
  const cases = [
    ['tripartite', '普通高等学校毕业生就业三方协议', '竞业限制与保密'],
    ['internship', '岗位实习协议', '保密与竞业'],
    ['lease', '房屋租赁合同', '其他'],
  ];
  for (const [contractType, header, dimension] of cases) {
    expansion = ({ findings: [{ id }] }) => [{
      id, title, level: 'medium', statuteId, dimension,
      edit: { ...negotiation(quote), negotiationItems: ['《劳动合同法》适用范围'] },
    }];
    const fullText = `${header}\n${quote}`;
    const { data, risks } = await run(fullText);
    assert.equal(data.contractType, contractType);
    assert.equal(risks.length, 1, contractType);
    const laborCandidates = phaseCalls('expand')[0].statuteCandidates.filter(({ id, code }) => id === statuteId || code.includes('劳动合同法'));
    assert.deepEqual(laborCandidates, [], contractType);
    const [risk] = risks;
    assert.doesNotMatch(`${risk.title}\n${risk.issue}\n${risk.advice}`, /劳动合同法|审查保密范围/u, contractType);
    if (contractType === 'tripartite') {
      assert.match(expansionPrompt, /禁止使用书名号/u);
      assert.doesNotMatch(risk.title, /竞业管理条例/u);
    } else {
      assert.equal(risk.title, otherCitationTitle);
    }
    assert.ok(risk.issue.includes(contractFact));
    assert.match(risk.advice, /请协商后写入对应条款/u);
    assert.equal(risk.statute, null);
    assert.equal(risk.statuteId, null);
    assert.equal(risk.confidence, 'medium');
    assert.equal(risk.quote, quote);
    assert.deepEqual(risk.quoteRange, { start: fullText.indexOf(quote), end: fullText.length });
  }
});

test('replays the ten former live findings against the PDF and rechecks each corrected conclusion', async () => {
  const { findings: baseline } = JSON.parse(await readFile(new URL('../fixtures/two-stage-shenzhen-baseline.json', import.meta.url), 'utf8'));
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const file = new URL('../samples/深圳保障性租赁住房合同.pdf', import.meta.url);
  const { fullText, blocks } = await extractDocIndex(Uint8Array.from(await readFile(file)).buffer, {
    fileName: '深圳保障性租赁住房合同.pdf', scale: 1, maxPages: Infinity,
  });
  const fixed = [
    baseline[0].issue,
    '租赁房屋、装修及附属设施损坏或丢失的，由乙方修复并承担相关费用；乙方不修复时由甲方组织修复，该次修复费用从乙方租赁保证金扣除，不足由乙方补足。原文未提及如何区分乙方过错与自然损耗。',
    '乙方迟延缴租应按迟延缴纳租金数额的每日万分之三向甲方支付违约金，自未按时缴租的次月首日起计算。原文未约定违约金总额上限。',
    '乙方办完退房手续后10个工作日内，甲方应当在扣除乙方应承担的租金、费用及违约赔偿金后，无息退还剩余租赁保证金；如有租金余额一并退还。原文未约定扣款明细如何核对。',
    '原文将「未履行及时通知义务或采取有效措施」与损失扩大相连，并约定该扩大部分的损失及维修费用由乙方自行承担。「未」是否也修饰「采取有效措施」存在歧义。',
    '合同期内，乙方无正当理由连续六个月以上未在租赁房屋内居住属于禁止行为。原文未约定正当理由的认定标准。',
    '合同期内，乙方无正当理由连续两个月或累计六个月以上未缴纳租金属于禁止行为。原文未约定正当理由的认定标准。',
    baseline[7].issue,
    '乙方结清相关费用时如有绑定扣费账户，应一并解除绑定。因未及时解绑导致扣费的，责任由乙方承担。原文未约定甲方协助解绑的义务。',
    '本合同履行期间，乙方应确保联系方式等信息准确，有变更时应自变更之日起十五日以内书面通知甲方，否则由乙方承担相应责任。原文未约定相应责任的具体范围。',
  ];
  assert.equal(baseline.length, 10);
  for (const { quote, issue, pdfQuote, quoteRange, judgment } of baseline) {
    assert.equal(fullText.slice(quoteRange.start, quoteRange.end), pdfQuote);
    const modelChecks = issueSentences(issue).map((_, index) => ({ index, evidence: [quote], missing: [] }));
    assert.equal(checkReviewIssue(issue, quote, modelChecks).status, judgment.relevant ? 'supported' : 'unsupported', issue);
  }

  discovery = (part) => baseline.filter(({ pdfQuote }) => part.includes(pdfQuote)).map(({ quote, issue }) => ({ quote, issue }));
  expansion = ({ findings }) => findings.map(({ id, issue }) => ({
    id, dimension: '其他', title: '原始合同审查条目', level: baseline.find((row) => row.issue === issue).level,
  }));
  const pageStarts = reviewPageStarts(blocks);
  verification = ({ phase, findings }) => findings.map((row) => {
    const original = baseline.find((item) => issueSentences(item.issue).join('。') === row.issueSentences.join('。'));
    return verdict(row, phase === 'verify' && original && !original.judgment.relevant ? ['需保留该结论对应的合同限制和原句主体'] : []);
  });
  let result = await run(fullText, { pageStarts });
  for (const old of baseline) {
    const risk = result.risks.find(({ issue }) => issue.startsWith(old.issue));
    assert.ok(risk, `第 ${old.number} 条缺失`);
    assert.equal(Boolean(risk.exaggerated), !old.judgment.relevant);
    assert.equal(risk.level, old.judgment.relevant ? old.level : old.level === 'high' ? 'medium' : 'info');
    if (!old.judgment.relevant) assert.match(risk.issue, /待核对：引文未能支持完整结论/u);
    assert.ok(risk.quote.includes(old.pdfQuote));
    if (old.number === 4) assert.match(risk.quote, /乙方支付的租赁保证金[\s\S]*剩余/u);
    if ([6, 7].includes(old.number)) assert.match(risk.quote, /合同期内，乙方不得有下列行为：[\s\S]*连续六个月/u);
    if (old.number === 9) assert.match(risk.quote, /绑定扣费账户[\s\S]*未及时解绑/u);
  }

  repair = ({ findings }) => findings.map(({ id, issue, repairIssue }) => ({
    id, issue: repairIssue ? fixed[baseline.findIndex((row) => row.issue === issue)] : null, edit: null,
  }));
  result = await run(fullText, { pageStarts });
  const rechecked = phaseCalls('recheck').flatMap(({ findings }) => findings);
  assert.equal(rechecked.length, 8);
  for (const [index, issue] of fixed.entries()) {
    const risk = result.risks.find((item) => item.issue === issue);
    assert.ok(risk, `第 ${index + 1} 条修正未通过：${issue}`);
    assert.equal(risk.exaggerated, undefined);
    assert.equal(risk.level, baseline[index].level);
  }
});

test('初次核验与修复复核都按拆分后的三句话提供证据并展示', async () => {
  const quote = '乙方提前退租的，押金不予退还，并应支付两个月租金作为违约金。';
  const issue = quote + '原文未约定押金能否抵扣，也未约定差额如何处理。';
  const expected = [quote.slice(0, -1), '原文未约定押金能否抵扣', '原文未约定差额如何处理'];
  discovery = () => [{ quote, issue }];
  expansion = ({ findings: [{ id }] }) => [{ id, title: '提前退租押金不退', level: 'high' }];
  repair = ({ findings }) => findings.map(({ id }) => ({ id, issue, edit: null }));
  for (const needsRepair of [false, true]) {
    verification = ({ phase, findings }) => findings.map((row) =>
      verdict(row, needsRepair && phase === 'verify' ? ['需要重新核对'] : []));
    const { risks } = await run('房屋租赁合同\n' + quote);
    assert.deepEqual(phaseCalls('verify')[0].findings[0].issueSentences, expected);
    assert.equal(phaseCalls('recheck').length, needsRepair ? 1 : 0);
    if (needsRepair) assert.deepEqual(phaseCalls('recheck')[0].findings[0].issueSentences, expected);
    assert.equal(risks[0].issue, expected.join('。') + '。');
    assert.equal(risks[0].verification.status, 'supported');
  }
});

test('深度审查返回的标题保留加班条款中决定扣薪的触发条件', async () => {
  const quote = '乙方须服从加班安排，连续旷工2日视为自动离职并扣当月工资。';
  discovery = () => [{ quote, issue: quote }];
  expansion = ({ findings: [{ id }] }) => [{ id, title: '旷工扣当月工资', level: 'high' }];
  const { risks } = await run('普通高等学校毕业生就业三方协议\n' + quote);
  assert.match(expansionPrompt, /标题必须保留决定后果的关键触发条件/u);
  assert.match(expansionPrompt, /8 至 24 字的完整短语.*40 字上限/u);
  assert.equal(risks[0].title, '旷工扣当月工资（连续旷工2日视为自动离职）');
});

test('标题数字只与问题首句的完整数值匹配，兼容千分位、全角和百分比', () => {
  assert.equal(titleMatchesIssue('工资按60%结算', '工资按60元结算。'), false);
  assert.equal(titleMatchesIssue('连续旷工2日', '连续旷工12日。'), false);
  assert.equal(titleMatchesIssue('工资按60%结算', '乙方须服从加班安排。另有工资按60%结算。'), false);
  assert.equal(titleMatchesIssue('押金3,000元，逾期2日', '押金3000元，逾期12日。'), false);
  assert.equal(titleMatchesIssue('押金3,000元', '乙方应支付押金3000元。'), true);
  assert.equal(titleMatchesIssue('按６０％结算', '工资按60 %结算。'), true);
});

test('tri-04-4 共用引文时丢弃工资标题，补回连续旷工条件，正常工资标题仍保留', async () => {
  const wage = '试用期内乙方辞职或被辞退的，工资按60%结算。';
  const overtime = '乙方须无条件服从甲方加班安排，不服从的按旷工处理，连续旷工2日视为自动离职并扣除当月全部工资。';
  const quote = wage + overtime;
  const wageTitle = '试用期内辞职或被辞退工资按60%结算';
  discovery = () => [{ quote, issue: overtime + '原文未约定加班时长上限及加班费计算方式。' }, { quote, issue: wage }];
  expansion = ({ findings }) => findings.map(({ id, issue }) => ({
    id, title: issue === wage ? wageTitle : '试用期辞职或被辞退工资按60%结算', level: 'medium',
  }));
  const { risks } = await run('普通高等学校毕业生就业三方协议\n' + quote);
  const risk = risks.find(r => r.issue.startsWith(overtime));
  assert.equal(risk.verification.status, 'supported');
  assert.equal(risk.level, 'medium');
  assert.doesNotMatch(risk.title, /60%/u);
  assert.match(risk.title, /加班.*连续旷工2日/u);
  assert.equal(risks.find(r => r.issue === wage).title, wageTitle);
});

test('核验通过但模型直接复制前 40 字时，同样回退到完整分句', async () => {
  const quote = '甲方不承担维修义务致乙方无法正常使用时，乙方有权自行维修，但维修费用由甲方承担以经甲方同意为前提。';
  discovery = () => [{ quote, issue: quote }];
  expansion = ({ findings: [{ id }] }) => [{ id, title: quote.slice(0, 40), level: 'medium' }];
  const { risks: [risk] } = await run('房屋租赁合同\n' + quote);
  assert.equal(risk.verification.status, 'supported');
  assert.equal(risk.title, '甲方不承担维修义务致乙方无法正常使用时，乙方有权自行维修');
});

test('keeps the entire batch pending when the verification request fails', async () => {
  const quotes = ['甲方有权随时提高每月租金。', '乙方续租时应当提交书面申请。'];
  discovery = () => quotes.map((quote) => ({ quote, issue: quote }));
  expansion = ({ findings }) => findings.map(({ id }) => ({ id, title: '租赁条件核验', level: 'high' }));
  verification = () => { throw new TypeError('模拟核验请求连接失败'); };

  const { events, risks } = await run(['房屋租赁合同', ...quotes].join('\n'), { mode: 'deep' });
  assert.equal(phaseCalls('verify').length, 1);
  assert.ok(!events.some((event) => event.warning || event.error));
  assert.deepEqual(risks.map(({ quote }) => quote), quotes);
  for (const risk of risks) {
    assert.equal(risk.title, risk.quote.slice(0, -1));
    assert.equal(risk.issue, `${risk.quote}待核对：逐句引文核验未完成。`);
    assert.equal(risk.level, 'high');
    assert.equal(risk.confidence, 'low');
  }
});

test('marks missing, duplicate and out-of-quote checks pending and requires a fresh check after rewrite', async () => {
  const findings = [
    { quote: '甲方有权随时提高每月租金。', issue: '甲方有权随时提高每月租金。' },
    { quote: '乙方在交房时应交还全部房屋钥匙。', issue: '乙方在交房时应交还全部房屋钥匙。' },
    { quote: '乙方续租时应当提交书面申请。', issue: '乙方续租时应当提交书面申请。' },
    { quote: '甲方可在合同到期时查验设施状况。', issue: '甲方应当在任何时候查验设施状况。' },
  ];
  discovery = () => findings;
  expansion = ({ findings }) => findings.map(({ id, quote }) => ({
    id, level: 'high', title: '合同约定核验', edit: id === 'f4' ? null : negotiation(quote),
  }));
  verification = ({ phase, findings: rows }) => {
    if (phase === 'recheck') return [];
    return rows.flatMap((row) => {
      if (row.id === 'f1') return [];
      if (row.id === 'f2') return [verdict(row), verdict(row)];
      if (row.id === 'f3') return [{ id: row.id, checks: [{ index: 0, evidence: [findings[0].quote], missing: [] }] }];
      return [verdict(row, ['查验属于到期时的权利'])];
    });
  };
  repair = ({ findings }) => findings.filter(({ id }) => id === 'f4').map(({ id, quote }) => ({
    id, issue: quote, edit: { operation: 'insertAfter', anchor: quote, replacement: '查验前，甲方应书面通知乙方。', negotiationItems: [] },
  }));
  const { risks } = await run(['房屋租赁合同', ...findings.map(({ quote }) => quote)].join('\n'));
  for (const risk of risks.slice(0, 3)) {
    assert.equal(risk.level, 'high');
    assert.equal(risk.confidence, 'low');
    assert.equal(risk.exaggerated, undefined);
    assert.match(risk.issue, /待核对：逐句引文核验未完成/u);
    assert.equal(risk.verification.status, 'pending');
    assert.ok(risk.verification.missing.length > 0);
  }
  assert.equal(risks[3].level, 'medium');
  assert.equal(risks[3].exaggerated, true);
  assert.equal(risks[3].title, findings[3].issue.slice(0, -1));
  assert.equal(phaseCalls('recheck').length, 1);
  assert.equal(phaseCalls('recheckEdit')[0].findings[0].problem, findings[3].issue);
  assert.match(risks[3].issue, /结论|查验设施/u);
});

test('repairs a clipped insertion with a complete replacement and verifies the trial edit', async () => {
  const quote = '租赁房屋、装饰装修及附属设施损坏或丢失的，由乙方修复并承担相关费用。';
  const issue = `${quote}原文未约定乙方有过错才承担修复费用。`;
  const replacement = '因乙方过错造成租赁房屋、装饰装修及附属设施损坏或丢失的，由乙方修复并承担相关费用。';
  discovery = () => [{ quote, issue }];
  expansion = ({ findings: [{ id }] }) => [{ id, title: '维修费用约定', level: 'medium', edit: {
    operation: 'insertAfter', anchor: quote.split('，')[0], replacement: '因乙方过错造成的。', negotiationItems: [],
  } }];
  repair = ({ findings: [{ id, editProblems }] }) => {
    assert.match(editProblems.join(''), /完整原句或条项/u);
    return [{ id, issue: null, edit: { operation: 'replace', anchor: quote, replacement, negotiationItems: [] } }];
  };
  const { risks } = await run(`房屋租赁合同\n${quote}`);
  const [{ before, after }] = phaseCalls('recheckEdit')[0].findings;
  assert.ok(before.includes(quote));
  assert.ok(after.includes(replacement));
  assert.deepEqual(risks[0].verification.edit, { status: 'ready', before, after, advice: risks[0].advice, problems: [] });
  assert.doesNotMatch(after, /损坏或丢失的因乙方过错造成的/u);
  assert.equal(risks[0].advice, `将「${quote}」替换为「${replacement}」。`);
});

test('tripartite fallback titles and public edit explanations survive pending verification and repair', async () => {
  const quote = '乙方承诺服务期为五年，提前离职应当支付违约金。';
  const issue = '原文未约定服务期起算日。';
  discovery = () => [{ quote, issue }];
  const edit = { operation: 'replace', anchor: '服务期为五年', replacement: '服务期自报到日起算。', negotiationItems: [] };
  expansion = ({ findings: [{ id }] }) => [{ id, title: '模型原始结论', dimension: '服务期与违约金',
    level: 'medium', statuteId: 'labor-dispute-ii-12', edit }];
  verification = ({ phase, findings }) => phase === 'verify' ? [] : findings.map((row) => verdict(row));
  const fullText = `普通高等学校毕业生就业三方协议\n${quote}`;
  const { risks: [risk] } = await run(fullText);
  assert.equal(risk.verification.status, 'pending');
  assert.equal(risk.title, '原文未约定服务期起算日');
  assert.match(risk.issue, /待核对：/);
  assert.equal(risk.verification.edit.status, 'invalid');
  assert.deepEqual(risk.verification.edit.problems, ['修改位置不是完整句子或条项，需要人工确认改哪里']);
  assert.equal(risk.advice, risk.verification.edit.advice);
  assert.match(risk.advice, /^该条建议未通过试改复核.*写回合同。$/);
  assert.ok(risk.advice.length <= 80);
  assert.doesNotMatch(JSON.stringify(risk), /锚点不是完整原句|待协商事项过长|劳动争议|合同约定待核对/);
  assert.ok(risk.retrieval.candidates.some(({ id }) => id === 'civil-585'));
  assert.deepEqual(phaseCalls('repair')[0].findings[0].editProblems, ['锚点不是完整原句或条项']);

  repair = ({ findings }) => findings.map(({ id }) => ({ id, issue: '乙方承诺服务期为五年。', edit: negotiation(quote) }));
  const { risks: [revised] } = await run(fullText);
  assert.equal(revised.verification.status, 'supported');
  assert.equal(revised.title, '乙方承诺服务期为五年');
  assert.equal(revised.advice, '待协商。需要双方确认：适用的通知期限。请协商后写入对应条款。');

  edit.operation = 'negotiate';
  edit.negotiationItems = Array.from('甲乙丙丁戊己', (name) => name + '待确认内容'.repeat(7));
  repair = () => [];
  const { risks: [long] } = await run(fullText);
  assert.equal(long.advice, risk.advice);
  assert.deepEqual(long.verification.edit.problems, ['需要双方确认的事项过多']);

  edit.operation = 'replace';
  edit.negotiationItems = [];
  edit.replacement = '服务期为三年。';
  const { risks: [undecided] } = await run(fullText);
  assert.deepEqual(undecided.verification.edit.problems, ['改法里还有需要双方确认的参数']);
  assert.equal(undecided.advice, '待协商。需要双方确认：适用期限。请协商后写入对应条款。');
});
