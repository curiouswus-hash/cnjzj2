import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { diffContract } = await import('../src/lib/baseline/engine.ts');
const { segmentContractClauses } = await import('../src/lib/baseline/segment.ts');
const { getBaseline } = await import('../src/lib/baseline/registry.ts');
const { POST } = await import('../src/app/api/baseline/route.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { locateQuote } = await import('../src/lib/pdf/locate.ts');

async function extract(path) {
  const bytes = Uint8Array.from(await readFile(new URL('../' + path, import.meta.url)));
  return extractDocIndex(bytes.buffer, { fileName: path, scale: 1, maxPages: Infinity });
}

const baseline = getBaseline('tripartite');
const texts = baseline.clauses.map(({ text }) => text);
const original = texts.join('\n');
const doc = await extract('fixtures/eval/三方协议_四川版_已填.pdf');
const keywords = ['服务期', '违约金', '试用期', '协议解除', '报到时间', '户口'];

function checkSegments({ segments, userClause, baselineClause }) {
  const without = (type) => segments.filter((s) => s.type !== type).map((s) => s.text).join('');
  assert.equal(without('added'), baselineClause?.text ?? '');
  assert.equal(without('removed'), userClause?.quote ?? '');
}

test('the ten reviewed clauses match the blank PDF without its signature page', async () => {
  const { clauses } = baseline;
  assert.deepEqual(clauses.map((c) => c.article), [...'一二三四五六七八九十']);
  assert.deepEqual(clauses.map((c) => c.order), Array.from({ length: 10 }, (_, i) => i + 1));
  assert.equal(new Set(clauses.map((c) => c.id)).size, 10);
  assert.equal(texts[9], '十、其他约定内容（备注）如下：');
  const blank = await extract(baseline.source);
  assert.equal(blank.pageCount, 4);
  assert.deepEqual(segmentContractClauses(blank.fullText).map((c) => c.quote.replaceAll('\n', '')), texts);
  assert.deepEqual(diffContract(blank.fullText, baseline).diffs, []);
  assert.deepEqual(diffContract(original, baseline).diffs, []);
});

test('filled PDF has ten main clauses and six exactly locatable remarks', () => {
  const clauses = segmentContractClauses(doc.fullText);
  assert.equal(clauses.length, 16);
  assert.equal(clauses.filter((c) => c.section === 'main').length, 10);
  assert.equal(clauses[9].quote, texts[9]);
  assert.ok(clauses[15].quote.endsWith('乙方户口迁回原籍。'));
  const { summary, diffs } = diffContract(doc.fullText, baseline);
  assert.deepEqual([summary.added, summary.modified, summary.missing], [6, 0, 0]);
  assert.ok(summary.moreBurden >= 5);
  assert.equal(diffs.filter((d) => d.direction === 'more_burden').length, summary.moreBurden);
  diffs.forEach((diff, i) => {
    const clause = clauses[i + 10];
    const { quote, quoteRange } = diff.userClause;
    assert.equal(clause.section, 'remarks');
    assert.equal(clause.article, String(i + 1));
    assert.equal(quote, clause.quote);
    assert.ok(quote.includes(keywords[i]));
    assert.equal(doc.fullText.slice(quoteRange.start, quoteRange.end), quote);
    assert.deepEqual(locateQuote(doc, quote, { exactOnly: true }), quoteRange);
    assert.deepEqual(clause.quoteRange, quoteRange);
    checkSegments(diff);
  });
});

test('modified signature condition and missing insurance reduce protection', () => {
  const edited = original.replace('本协议经甲乙双方签字（或盖章）后生效', '本协议经甲方盖章后生效');
  const { diffs } = diffContract(edited, baseline);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].type, 'modified');
  assert.equal(diffs[0].direction, 'more_burden');
  checkSegments(diffs[0]);
  const deleted = diffContract(original.replace(texts[3], ''), baseline);
  assert.equal(deleted.diffs.length, 1);
  assert.equal(deleted.summary.missing, 1);
  assert.equal(deleted.diffs[0].baselineClause.article, '四');
  assert.equal(deleted.diffs[0].direction, 'more_burden');
  checkSegments(deleted.diffs[0]);
});

test('normalized headings preserve raw offsets, ignore noise and distinguish new benefits', () => {
  const text = '㍿\r\n' + original.replace('十、', ' ⼗、') +
    '\r\n用人单位招聘意见：\n１、甲方提供带薪培训。\n2、办公地点为成都。\n3、经办人：某某\n4、2026年12月17日\n5、---';
  const { diffs, summary } = diffContract(text, baseline);
  assert.equal(diffs.length, 2);
  assert.equal(summary.lessBurden, 1);
  assert.equal(summary.neutral, 1);
  for (const { userClause: { quoteRange, quote } } of diffs) {
    assert.equal(text.slice(quoteRange.start, quoteRange.end), quote);
  }
});

test('a new benefit within a matched clause counts only the change, preserving both texts', () => {
  const edited = original.replace('相关的福利待遇', '相关的福利待遇和每月交通补贴');
  const { diffs, summary } = diffContract(edited, baseline);
  assert.equal(summary.modified, 1);
  assert.equal(summary.lessBurden, 1);
  assert.equal(diffs[0].userClause.article, '四');
  checkSegments(diffs[0]);
});

test('baseline API validates input and only supports tripartite contracts', async () => {
  const post = (contractType, fullText = doc.fullText) => POST(new Request('http://localhost/api/baseline', {
    method: 'POST', body: JSON.stringify({ fullText, contractType }),
  }));
  for (const type of ['lease', 'internship']) {
    const response = await post(type);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { ok: false, error: '暂不支持该合同类型的基准比对' });
  }
  assert.equal((await post('tripartite', ' ')).status, 400);
  assert.equal((await post('other')).status, 400);
  const response = await post('tripartite');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.summary.added, 6);
});
