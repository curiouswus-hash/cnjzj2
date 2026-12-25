import assert from 'node:assert/strict';
import { after, beforeEach, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { POST, maxDuration } = await import('../src/app/api/review/route.ts');
const { generatePlan } = await import('../src/lib/agent/planner.ts');
const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
const { mapLimit } = await import('../src/lib/async.ts');
const plan = generatePlan('房屋租赁合同');
const quote = '甲方有权随时提高每月租金。';
const finding = { quote, issue: '甲方有权随时提高租金' };
const text = '房屋租赁合同\n' + quote;
const calls = [];
let discover, expand, conflicts;

process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
beforeEach(() => {
  delete process.env.CONTRACT_REVIEW_MODE;
  calls.length = 0;
  discover = () => [finding];
  expand = (rows) => rows.map(({ id, issue }) => ({ id, title: issue, level: 'high', dimension: '其他' }));
  conflicts = [];
});

mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  calls.push(input);
  const reply = (data) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
  if (input.dimension) return reply({ risks: [], checkedKeywords: [] });
  if ('knownConflicts' in input) return reply({ conflicts });
  if ('contractText' in input) return reply({ findings: discover(input.contractText) });
  if (input.phase === 'expand') {
    const rows = expand(input.findings);
    return reply({ findings: rows?.map((row) => ({ ...row, edit: null })) });
  }
  if (input.phase === 'verify') return reply({ findings: input.findings.map(({ id, quote, issueSentences }) => ({
    id, checks: issueSentences.map((_, index) => ({ index, evidence: [quote], missing: [] })),
  })) });
  return reply({ findings: [] });
});
after(() => {
  mock.restoreAll();
  loader.deregister();
});

async function run(options, status = 200) {
  const response = await POST(new Request('http://localhost/api/review', {
    method: 'POST', body: JSON.stringify({ ...plan, fullText: text, ...options }),
  }));
  assert.equal(response.status, status);
  const events = await Array.fromAsync(parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream())));
  assert.equal(events.at(-1).type, 'done');
  return events;
}

function assertReviewed(events, incomplete = false) {
  assert.deepEqual(events.filter((e) => e.type === 'error'), []);
  const reviewed = events.filter((e) => e.type === 'reviewed');
  assert.deepEqual(reviewed.map((e) => e.dimensionId), [...plan.dimensions.map((d) => d.id), 'other', 'selfcheck']);
  assert.deepEqual(reviewed.filter((e) => e.error), incomplete ? [{
    type: 'reviewed', dimensionId: 'other', checkedKeywords: [], error: '部分批次未完成，结论可能不完整。',
  }] : []);
}

test('deep 启用发现、预检索和跨条款自检，保留 9 个完成事件', async () => {
  assert.equal(maxDuration, 60);
  const secondQuote = '合同期内租金保持不变。';
  conflicts = [{ title: '租金约定冲突', firstQuote: quote, secondQuote, sharedSubject: '租金',
    conflict: '两处调价约定不一致', advice: '请双方明确租金能否在租期内调整。' }];
  const events = await run({ mode: 'deep', fullText: text + '\n' + secondQuote });
  assertReviewed(events);
  assert.equal(calls[0].contractType, 'lease');
  assert.equal(calls[0].contractText, text + '\n' + secondQuote);
  assert.deepEqual(calls.at(-1).knownConflicts, []);
  const search = events.find((e) => e.type === 'statute-search');
  assert.equal(search.presearch, true);
  assert.equal(search.count, search.retrievalCount);
  assert.equal(search.query, finding.issue + ' ' + quote);
  assert.deepEqual(events.filter((e) => e.type === 'risk').map((e) => e.data.dimensionId), ['other', 'selfcheck']);
  const audit = events.filter((e) => e.type === 'review-audit');
  assert.equal(audit.at(-3).message, '归类与试改完成，开始条款自检');
  assert.equal(audit.at(-2).message, '补充条款检查：命中 0 项（无）');
  assert.equal(audit.at(-1).message, '审查完成，共 2 条结论（已合并重复）');
});

for (const [name, mode] of [['fast 覆盖 two-stage 环境变量', 'fast'], ['未指定模式和环境变量时沿用快速审查', undefined]]) {
  test(name, async () => {
    if (mode) process.env.CONTRACT_REVIEW_MODE = 'two-stage';
    assertReviewed(await run({ mode }));
    assert.deepEqual(calls.map((c) => c.dimension.name).sort(), plan.dimensions.map((d) => d.name).sort());
  });
}

test('环境变量兜底深度模式，同引文的同义标题合并并保留高危结论', async () => {
  process.env.CONTRACT_REVIEW_MODE = 'two-stage';
  discover = () => [finding, { quote, issue: '每月租金可由甲方随时提高' }];
  expand = ([a, b]) => [
    { id: a.id, title: '调价幅度不明确', level: 'medium' },
    { id: b.id, title: '调价幅度不明', level: 'high' },
  ];
  const events = await run({});
  assertReviewed(events);
  assert.equal(calls.find((c) => c.phase === 'expand').findings.length, 2);
  assert.deepEqual(events.filter((e) => e.type === 'risk').map((e) => e.data.level), ['high']);
});

test('非法模式返回 400，模型未被调用', async () => {
  const events = await run({ mode: 'x' }, 400);
  assert.equal(events[0].type, 'error');
  assert.equal(calls.length, 0);
});

test('发现部分失败时保留成功批次，全部失败时返回错误', async () => {
  const first = text + '\n' + '甲'.repeat(1600);
  const options = { mode: 'deep', fullText: first + '乙'.repeat(1600), pageStarts: [first.length] };
  discover = (part) => part === first ? [finding] : null;
  const events = await run(options);
  assertReviewed(events, true);
  assert.equal(events.find((e) => e.warning).message, '第 2 批自由发现未完成，已跳过；结论可能不完整。');
  assert.equal(events.find((e) => e.type === 'risk').data.quote, quote);
  discover = () => null;
  const failed = await run(options);
  assert.equal(failed.filter((e) => e.type === 'error').length, 1);
  assert.ok(!failed.some((e) => e.type === 'reviewed'));
});

test('归类部分或全部失败均标记未覆盖', async () => {
  const rows = Array.from({ length: 5 }, (_, i) => ({ quote: `甲方另行收取第${i}项费用。`, issue: `甲方收取第${i}项费用` }));
  const options = { mode: 'deep', fullText: rows.map((r) => r.quote).join('\n') };
  discover = () => rows;
  const success = expand;
  expand = (batch) => batch[0].id === 'f1' ? null : success(batch);
  const events = await run(options);
  assertReviewed(events, true);
  assert.equal(events.find((e) => e.warning).message, '第 1 批归类/试改未完成，已跳过；结论可能不完整。');
  assert.deepEqual(events.filter((e) => e.type === 'risk').map((e) => e.data.quote), [rows[4].quote]);
  expand = () => null;
  assertReviewed(await run(options), true);
});

test('mapLimit 最多并发三批，按输入顺序返回，取消后停止调度', async () => {
  const jobs = Array.from({ length: 5 }, () => Promise.withResolvers());
  const started = [];
  const result = mapLimit(jobs, 3, async (job, i) => { started.push(i); return job.promise; });
  assert.deepEqual(started, [0, 1, 2]);
  jobs.forEach((_, i) => jobs[4 - i].resolve(i));
  assert.deepEqual(await result, [4, 3, 2, 1, 0]);
  const controller = new AbortController();
  await assert.rejects(mapLimit([1, 2], 1, async (n) => {
    assert.equal(n, 1);
    controller.abort();
  }, controller.signal), { name: 'AbortError' });
});
