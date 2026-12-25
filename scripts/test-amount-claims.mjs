import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { reviewLocalConsistency } = await import('../src/lib/agent/selfcheck.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { POST } = await import('../src/app/api/review/route.ts');
const { generatePlan } = await import('../src/lib/agent/planner.ts');
const { parseNdjsonStream } = await import('../src/lib/llm/ndjson.ts');
after(() => {
  mock.restoreAll();
  loader.deregister();
});

const title = '金额大小写不一致';
const pair = '违约金伍万元整（¥50,000.00）。';
const mixed = pair + '\n押金大写壹仟元，小写2000元。';

test('四川版全文与单独的伍万元整配对均不触发本地金额提示', async () => {
  const bytes = await readFile(new URL('../fixtures/eval/三方协议_四川版_已填.pdf', import.meta.url));
  const doc = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1 });
  for (const text of [doc.fullText, pair]) {
    assert.ok(!reviewLocalConsistency(text).some(item => item.title === title));
  }
});

process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
const plan = generatePlan('毕业生就业协议书', 'tripartite');
mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const reply = (data) => Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
  if ('knownConflicts' in input) return reply({ conflicts: [] });
  if (input.phase === 'expand') {
    return reply({ findings: input.findings.map(({ id }) => ({ id, title, dimension: '其他', level: 'high', edit: null })) });
  }
  if (input.phase === 'verify') {
    return reply({ findings: input.findings.map(({ id, quote, issueSentences }) => ({
      id, checks: issueSentences.map((_, index) => ({ index, evidence: [quote], missing: [] })),
    })) });
  }
  if (!input.contractText) return reply({ findings: [] });
  const quote = input.contractText;
  const subject = quote.includes('押金') ? '押金' : '违约金';
  const issue = subject + '大小写金额不一致。付款时容易产生争议。按双方约定核对。';
  if (input.dimension) return reply({ risks: [{
    title, quote, issue, level: 'medium', advice: '请双方核实金额后统一书面约定。', statuteId: null,
  }], checkedKeywords: input.requiredKeywords });
  return reply({ findings: [{ quote, issue }] });
});

for (const single of [false, true]) {
  const options = single ? { contractType: plan.contractType, dimension: plan.dimensions.find(d => d.name === '服务期与违约金') } : { ...plan, mode: 'deep' };
  for (const [label, fullText] of [['金额一致', pair], ['金额不一致', pair.replace('50,000', '60,000')], ['混合押金冲突', mixed]]) {
    test((single ? '单维度' : '整份深度') + '保留模型金额结论和完成事件：' + label, async () => {
      const response = await POST(new Request('http://localhost/api/review', {
        method: 'POST', body: JSON.stringify({ ...options, fullText }),
      }));
      assert.equal(response.status, 200);
      const events = await Array.fromAsync(parseNdjsonStream(response.body.pipeThrough(new TextDecoderStream())));
      assert.equal(events.at(-1).type, 'done');
      assert.ok(!events.some(e => e.type === 'error' || e.error || e.warning));
      assert.equal(events.filter(e => e.type === 'reviewed').length, single ? 1 : 9);
      const risks = events.filter(e => e.type === 'risk').map(e => e.data);
      assert.equal(risks.length, 1);
      assert.equal(risks[0].title, title);
      assert.equal(risks[0].quote, fullText);
      assert.ok(risks[0].issue.includes(fullText === mixed ? '押金' : '违约金'));
      if (!single) assert.ok(events.some(e => e.message === '审查完成，共 1 条结论（已合并重复）'));
    });
  }
}
