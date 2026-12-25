import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { diffContract } = await import('../src/lib/baseline/engine.ts');
const { dedupeContractClauses, segmentContractClauses } = await import('../src/lib/baseline/segment.ts');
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
const sichuan = (await extract('public/samples/tripartite-sichuan.pdf')).fullText;
const dup36 = sichuan.slice(0, 1774) + '\n' + sichuan.slice(1600, 1774) + sichuan.slice(1774);
const dupMain = dup36.slice(0, 1266) + '\n' + sichuan.slice(1213, 1266) + dup36.slice(1266);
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

test('四川版重拍备注 3–6 仍只有六项新增不利', () => {
  const { summary } = diffContract(dup36, baseline);
  assert.deepEqual([summary.added, summary.modified, summary.missing, summary.moreBurden], [6, 0, 0, 6]);
});

test('正文第六条和备注同时重拍，传入预分段也去重', () => {
  for (const options of [{}, { clauses: segmentContractClauses(dupMain) }]) {
    const { summary } = diffContract(dupMain, baseline, options);
    assert.deepEqual([summary.added, summary.modified, summary.missing], [6, 0, 0]);
  }
});

test('签章页孤立金额不并入户口项，违约金续行与连续原文区间保留', () => {
  const text = dupMain.replace('原籍。', '原籍。\n（450,000.00）。');
  const { diffs, summary } = diffContract(text, baseline);
  assert.equal(summary.added, 6);
  assert.equal(diffs.length, 6);
  assert.ok(diffs[5].userClause.quote.endsWith('原籍。'));
  assert.equal(diffs[5].userClause.quoteRange.end, text.indexOf('原籍。') + 3);
  for (const { userClause: { quote, quoteRange } } of diffs) {
    assert.equal(text.slice(quoteRange.start, quoteRange.end), quote);
  }
  const continued = '2、违约金伍万元整\n（¥50,000.00）。';
  assert.equal(segmentContractClauses(continued)[0].quote, continued);
});

test('同节同号的相同、近似条款合并，保留完整原文，区分期限和编号', () => {
  const item = '1、双方同意按照学校要求及时提交毕业证明材料并在规定期限内完成全部报到手续及相关材料核对工作。';
  const duration = '1、协议期限为三个月，双方均应按期履行各项约定。';
  const merge = (...items) => dedupeContractClauses(segmentContractClauses(items.join('\n')));
  assert.equal(merge(item, item).length, 1);
  assert.equal(merge(item, item.replace('提交', '递交')).length, 1);
  assert.equal(merge(item.slice(0, 15), item)[0].quote, item);
  assert.equal(merge(duration, duration.replace('三个月', '六个月')).length, 2);
  const [first] = segmentContractClauses(item);
  assert.equal(dedupeContractClauses([first, { ...first, article: '2' }]).length, 2);
});

test('重拍页独立签字行不留下甲方前缀，户口项保留首次定位', () => {
  const first = '6、户口：乙方户口迁回原籍。';
  const text = [first, '（450,000.00）。', first, '甲方签字：____', '乙方盖章：____'].join('\n');
  const [item] = dedupeContractClauses(segmentContractClauses(text));
  assert.equal(item.quote, first);
  assert.deepEqual(item.quoteRange, { start: 0, end: first.length });
});
