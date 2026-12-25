import assert from 'node:assert/strict';
import { after, mock, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => {
  mock.restoreAll();
  loader.deregister();
});
process.env.DEEPSEEK_API_KEY = 'mock-key';
process.env.DEEPSEEK_BASE_URL = 'http://127.0.0.1:9';
const { default: records } = await import('../src/data/statutes.json');
const { fitStatute, isLaborStatute, isStatuteAllowed, statuteRelevance } = await import('../src/lib/rag/statute-fit.ts');
const { findStatuteById } = await import('../src/lib/rag/statutes.ts');
const { expandReviewFindings } = await import('../src/lib/agent/two-stage-review.ts');
const { streamReviewDimension } = await import('../src/lib/agent/reviewer.ts');
const { filterFindingStatutes, sanitizeReviewFinding } = await import('../src/lib/review-output.ts');
const entry = id => records.find(row => row.id === id);

test('statute data is complete, unambiguous and labor records are isolated', () => {
  const archived = ['labor-dispute-i-36', 'labor-dispute-ii-12', 'labor-dispute-ii-13', 'labor-arbitration-5'];
  assert.deepEqual(records.filter(r => !r.scope.length).map(r => r.id).sort(), archived.sort());
  assert.equal(new Set(records.map(r => r.code + r.article)).size, records.length);
  for (const row of records) {
    for (const field of ['code', 'article', 'text']) assert.ok(row[field].trim(), row.id);
    assert.doesNotMatch(row.text, /待人工核录/);
    assert.ok(row.tags.length && row.tags.every(t => t.trim()), row.id);
    if (!row.scope.length) assert.ok(isLaborStatute(row));
    if (isLaborStatute(row)) assert.ok(row.scope.every(type => !['tripartite', 'internship', 'lease'].includes(type)));
  }
});

test('fit requires a matching scope and a relevant tag, not just a candidate id', () => {
  for (const [id, text, type] of [
    ['civil-585', '违约金过高，应调减', 'tripartite'],
    ['internship-17', '加班不另付报酬也不补休', 'internship'],
    ['civil-712', '维修责任由乙方承担', 'lease'],
  ]) {
    const row = entry(id);
    assert.equal(fitStatute(row, text, type), row);
    const candidate = findStatuteById(id, type);
    assert.equal(fitStatute(candidate, text, type), candidate);
    assert.equal(fitStatute(row, '  ', type), null);
  }
  assert.equal(fitStatute(entry('civil-470'), '试用期六个月未写劳动合同期限', 'tripartite'), null);
  assert.equal(fitStatute(entry('civil-712'), '维修责任', 'internship'), null);
  assert.equal(fitStatute(null, '违约金', 'lease'), null);
  assert.equal(fitStatute(undefined, '维修', 'lease'), null);
});

test('labor code block survives incorrect scope metadata', () => {
  const labor = entry('labor-dispute-ii-12');
  assert.equal(fitStatute(labor, '服务期', 'tripartite'), null);
  for (const code of ['劳动合同法', '劳动法', '劳动争议', '调解仲裁', '社会保险法', '工伤保险']) {
    assert.equal(isStatuteAllowed({ ...labor, code, scope: ['tripartite'] }, 'tripartite'), false);
  }
});

test('relevance normalizes width and whitespace and ignores one-character tags', () => {
  assert.deepEqual(statuteRelevance({ tags: ['A1', '款', '违约金'] }, 'Ａ１ 条款 违 约\n金违约金'),
    { matched: ['A1', '违约金'], score: 2 });
});

const probation = { quote: '乙方试用期为六个月。', issue: '乙方试用期为六个月', title: '试用期约定存在条款错位', dimension: '岗位薪酬与试用期' };
const penalty = { quote: '乙方应支付违约金五万元。', issue: '乙方应支付违约金五万元', title: '违约金为五万元', dimension: '服务期与违约金' };
let selected;
mock.method(globalThis, 'fetch', async (_url, { body }) => {
  const input = JSON.parse(JSON.parse(body).messages[1].content);
  const { quote, issue, dimension, title, statuteId } = selected;
  let output;
  if (input.dimension) {
    output = { risks: [{ title, level: 'medium', quote, issue: issue + '。可能增加你的负担。按双方约定判断。', statuteId,
      advice: '请双方书面确认该项约定的具体条件。' }], checkedKeywords: [] };
  } else if (input.phase === 'expand') {
    output = { findings: [{ id: 'f1', dimension, title, level: 'medium', statuteId,
      edit: { operation: 'negotiate', anchor: quote, replacement: '', negotiationItems: ['具体条件'] } }] };
  } else if (input.phase === 'verify') {
    output = { findings: input.findings.map(f => ({ id: f.id, checks: f.issueSentences.map((_, index) =>
      ({ index, evidence: [quote], missing: [] })) })) };
  } else output = { findings: [] };
  return Response.json({ choices: [{ message: { role: 'assistant', content: JSON.stringify(output) } }] });
});

for (const [row, statuteId, expected] of [
  [probation, 'civil-470', null], [penalty, 'civil-585', 'civil-585'], [penalty, 'labor-dispute-ii-12', null],
]) {
  test('deep final mapping checks ' + statuteId + ' against the finding', async () => {
    selected = { ...row, statuteId };
    const { issue, quote, dimension } = row;
    const [risk] = await expandReviewFindings({
      fullText: quote, contractType: 'tripartite', dimensions: [{ id: 'd1', name: dimension, reason: '核对具体约定' }],
      findings: [{ id: 'f1', quote, issue, quoteRange: { start: 0, end: quote.length }, missingContext: false }],
    });
    assert.equal(risk.verification.status, 'supported');
    assert.equal(risk.level, 'medium');
    assert.equal(risk.statuteId, expected);
    assert.equal(risk.statute?.id ?? null, expected);
    assert.equal(risk.retrieval.selectedId, expected);
    assert.deepEqual(risk.retrieval.candidates.filter(c => c.selected).map(c => c.id), expected ? [expected] : []);
    assert.equal(risk.retrieval.candidates.some(c => c.id === statuteId), statuteId.startsWith('civil-'));
  });
}

test('fast review preserves candidates while rejecting an unrelated civil article', async () => {
  selected = { ...probation, statuteId: 'civil-470' };
  const risks = [];
  for await (const event of streamReviewDimension({ fullText: probation.quote, contractType: 'tripartite',
    dimension: { id: 'd3', name: probation.dimension, reason: '核对试用期' } })) {
    if (event.type === 'risk') risks.push(event.data);
  }
  assert.equal(risks.length, 1);
  const [risk] = risks;
  assert.equal(risk.statute, null);
  assert.equal(risk.statuteId, null);
  assert.equal(risk.retrieval.selectedId, null);
  assert.ok(risk.retrieval.candidates.some(c => c.id === 'civil-470' && !c.selected));
  assert.equal(risk.confidence, 'medium');
});

test('self-check and stale incoming results cannot keep selected statute ids', () => {
  const statute = findStatuteById('civil-585', 'tripartite');
  const result = { ...penalty, advice: '核对金额', statuteId: statute.id, statute,
    retrieval: { selectedId: statute.id, candidates: [{ id: statute.id, selected: true }] } };
  for (const data of [{ ...result, dimensionId: 'selfcheck' }, { ...result, statute: null }]) {
    const checked = filterFindingStatutes(data, 'tripartite');
    assert.equal(checked.statute, null);
    assert.equal(checked.statuteId, null);
    assert.equal(checked.retrieval.selectedId, null);
    assert.equal(checked.retrieval.candidates[0].selected, false);
  }
  assert.equal(result.retrieval.candidates[0].selected, true);
});

test('cached findings and challenge citations cannot keep a rejected selection', () => {
  const statute = findStatuteById('civil-470', 'internship');
  const risk = sanitizeReviewFinding({ ...probation, advice: '核对约定', statute, statuteId: statute.id,
    review: { reason: '根据原文核对', newStatute: statute },
    retrieval: { selectedId: statute.id, candidates: [{ ...statute, selected: true }] } }, 'internship');
  assert.equal(risk.statute, null);
  assert.equal(risk.statuteId, null);
  assert.equal(risk.review.newStatute, null);
  assert.equal(risk.retrieval.selectedId, null);
  assert.equal(risk.retrieval.candidates[0].selected, false);
});
