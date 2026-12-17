import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { runToolTriggers } = await import('../src/lib/tools/triggers.ts');
const { tools, runTool } = await import('../src/lib/agent/tools.ts');
const { ToolTraceSchema } = await import('../src/lib/llm/schema.ts');
const { POST } = await import('../src/app/api/review/route.ts');
const { generatePlan } = await import('../src/lib/agent/planner.ts');

function one(text, type, name) {
  const traces = runToolTriggers(text + '\n' + text, type);
  assert.equal(traces.length, 1);
  const trace = ToolTraceSchema.parse(traces[0]);
  assert.equal(trace.name, name);
  assert.equal(trace.input.contractType, type);
  assert.equal(trace.result.referenceOnly, !trace.result.applicable);
  assert.doesNotMatch(trace.summary, /违法|无效/u);
  return trace;
}

test('probation never infers a contract duration from the trial period', () => {
  const trace = one('试用期六个月', 'tripartite', 'calcProbationLimit');
  assert.equal(trace.result.maxMonths, null);
  assert.match(trace.summary, /条款错位.*不直接适用.*6 个月.*无法确定/u);
  assert.equal(one('劳动合同期限为三年，试用期六个月', 'tripartite', trace.name).result.maxMonths, 6);
  assert.equal(one('无固定期限，试用期两个月', 'internship', trace.name).result.maxMonths, 6);
  assert.equal(one('劳动合同期限自2026年8月1日开始，试用期三个月', 'tripartite', trace.name).result.maxMonths, null);
});

test('training expense is distinct from the contractual penalty', () => {
  const trace = one('服务期五年，提前解约支付违约金伍万元整。', 'tripartite', 'calcServicePeriodPenalty');
  assert.equal(trace.result.maxPenalty, 0);
  assert.equal(trace.result.referenceOnly, true);
  assert.match(trace.summary, /【仅参照】.*0 元/u);
  assert.match(trace.result.notes.join(''), /不得约定服务期违约金/u);
  const other = one('培训费用为30,000元，服务期三年，已服务12个月，违约金另计。', 'tripartite', trace.name);
  assert.equal(other.result.maxPenalty, 20000);
  const dated = one('培训费30000元，服务期自2026年9月起，提前离开支付违约金。', 'tripartite', trace.name);
  assert.equal(dated.result.maxPenalty, null);
  assert.equal(one('服务期约定须连续服务满五年，违约金另议。', 'tripartite', trace.name).input.serviceMonths, 60);
});

test('rent daily rate, overtime, unrelated text and invalid rate isolation', () => {
  const rent = one('租金为1000元，逾期30天，每日万分之三。', 'lease', 'calcLateRentPenalty');
  assert.equal(rent.result.penalty, 9);
  assert.equal(rent.result.annualizedRatePercent, 10.95);
  assert.equal(rent.result.applicable, true);
  assert.doesNotMatch(rent.summary, /仅参照/u);
  assert.match(rent.summary, /年化 10.95%/u);
  assert.match(one('租金每日万分之三', 'internship', rent.name).summary, /仅参照/u);
  const ot = one('休息日加班不另付报酬，也不安排补休。', 'internship', 'calcOvertimeReference');
  assert.equal(ot.result.applicable, false);
  assert.equal(ot.input.hours, 1);
  assert.equal(ot.input.dayType, 'restday');
  assert.match(ot.summary, /不直接适用/u);
  assert.match(ot.summary, /1 小时举例/u);
  assert.match(ot.result.notes[0], /实习管理规定/u);
  assert.deepEqual(runToolTriggers('双方应妥善保管协议。', 'lease'), []);
  assert.equal(runToolTriggers('租金每日万分之101，试用期三个月。', 'lease').length, 1);
});

test('Function Calling schemas are strict and model arguments cannot override the review scope', async () => {
  assert.equal(tools.length, 5);
  for (const { function: tool } of tools.slice(1)) {
    assert.equal(tool.parameters.additionalProperties, false);
    assert.ok(tool.parameters.properties.contractType.enum.includes('labor'));
    assert.match(tool.description, /不构成法律意见/u);
    const args = tool.name === 'calcLateRentPenalty' ? { dailyRatePerTenThousand: 3 }
      : tool.name === 'calcOvertimeReference' ? { dayType: 'workday', hours: 1 } : {};
    for (const input of [args, { ...args, contractType: 'labor' }]) {
      const result = JSON.parse(await runTool(tool.name, input, 'tripartite'));
      assert.equal(result.applicable, false);
      assert.equal(result.referenceOnly, true);
    }
  }
  await assert.rejects(runTool('constructor', {}, 'lease'), /未知工具/u);
  await assert.rejects(runTool('calcLateRentPenalty', { dailyRatePerTenThousand: 0 }, 'lease'));
  assert.ok(Array.isArray(JSON.parse(await runTool('searchStatutes', { query: '租金' }, 'lease')).statutes));
});

process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
const model = mock.method(globalThis, 'fetch', modelResponse);
after(() => mock.restoreAll());

test('fast path dispatches a single calculator and attaches deterministic results before streaming', async () => {
  const quote = '乙方试用期为六个月。';
  const dimension = generatePlan('毕业生就业三方协议').dimensions.find((d) => d.name === '岗位薪酬与试用期');
  const calls = [];
  model.mock.mockImplementation(async (_, { body }) => {
    const request = JSON.parse(body);
    calls.push(request);
    const message = request.tools ? { content: null, tool_calls: [{ type: 'function', id: 'test-call',
      function: { name: 'calcProbationLimit', arguments: JSON.stringify({ contractType: 'labor', contractTermMonths: 36 }) } }] }
      : { content: JSON.stringify({ risks: [{ title: '试用期约定需核对', quote, level: 'medium', statuteId: null,
        requiredKeyword: '试用期', issue: '试用期为六个月。转正条件待核对。按双方约定确认。', advice: '请双方在签署前核实具体转正条件。' }] }) };
    return Response.json({ choices: [{ message }] });
  });
  const response = await POST(new Request('http://localhost/api/review', { method: 'POST',
    body: JSON.stringify({ dimension, fullText: quote, contractType: 'tripartite' }) }));
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  assert.equal(calls.length, 2);
  const toolMessage = calls[1].messages.at(-1);
  assert.equal(toolMessage.role, 'tool');
  assert.equal(JSON.parse(toolMessage.content).referenceOnly, true);
  assert.ok(events.some((e) => e.type === 'review-audit' && e.message.includes('调用工具 calcProbationLimit：【仅参照】')));
  assert.equal(events.find((e) => e.type === 'risk').data.tools[0].result.maxMonths, null);
});

async function modelResponse(_url, { body }) {
  const input = JSON.parse(JSON.parse(body).messages.at(-1).content);
  const reply = (value) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
  if (input.knownConflicts) return reply({ conflicts: [] });
  if (input.contractText) {
    const patterns = [
      /2、违约金：[^。]+。/u, /3、试用期：[^。]+。/u,
      /4\.3乙方未按合同约定按时缴纳租金[^。]+。/u,
      /第3条 乙方可安排丙方在晚间[^。]+。\s*加班不另付报酬[^。]+。/u,
    ];
    const findings = patterns.flatMap((pattern) => {
      const quote = input.contractText.match(pattern)?.[0];
      return quote ? [{ quote, issue: quote.replace(/\s/gu, '') }] : [];
    });
    return reply({ findings });
  }
  if (input.phase === 'expand') return reply({ findings: input.findings.map(({ id, quote }) => ({
    id, level: 'medium', dimension: '其他', statuteId: null,
    title: quote.includes('租金') ? '逾期租金的计费标准' : quote.includes('加班') ? '加班报酬与补休' :
      quote.includes('试用期') ? '试用期约定' : '服务期与违约金约定',
    edit: { operation: 'negotiate', anchor: quote, replacement: '', negotiationItems: ['双方确认履行条件'] },
  })) });
  if (input.phase === 'verify') return reply({ findings: input.findings.map(({ id, quote, issueSentences }) => ({
    id, checks: issueSentences.map((_, index) => ({ index, evidence: [quote], missing: [] })),
  })) });
  return reply({ findings: [] });
}

test('deep review keeps reference flags and audit summaries through PDF masking, risk merging and API serialization', async () => {
  model.mock.mockImplementation(modelResponse);
  const { readFile } = await import('node:fs/promises');
  const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
  const { maskText } = await import('../src/lib/privacy/redact.ts');
  for (const [sample, expected] of [
    ['tripartite-sichuan', ['calcProbationLimit', 'calcServicePeriodPenalty']],
    ['internship', ['calcOvertimeReference']],
    ['lease-shenzhen', ['calcLateRentPenalty']],
  ]) {
    const fileName = sample + '.pdf';
    const bytes = await readFile(new URL('../public/samples/' + fileName, import.meta.url));
    const doc = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1, maxPages: Infinity, fileName });
    const fullText = maskText(doc.fullText).masked;
    const plan = generatePlan(fullText);
    const response = await POST(new Request('http://localhost/api/review', { method: 'POST',
      body: JSON.stringify({ ...plan, fullText, mode: 'deep' }) }));
    const events = (await response.text()).trim().split('\n').map(JSON.parse);
    const traces = events.filter((event) => event.type === 'risk').flatMap((event) => event.data.tools ?? []);
    assert.deepEqual(traces.map(({ name }) => name).sort(), expected);
    for (const trace of traces) {
      assert.equal(trace.input.contractType, plan.contractType);
      assert.equal(trace.result.referenceOnly, plan.contractType !== 'lease');
      assert.ok(events.some((event) => event.type === 'review-audit' && event.message === '调用工具 ' + trace.name + '：' + trace.summary));
    }
  }
});
