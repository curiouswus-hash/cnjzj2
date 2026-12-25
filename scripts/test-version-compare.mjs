import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { buildVersionBaseline, compareWithTemplate, compareVersions, segmentVersionClauses } = await import('../src/lib/version/compare.ts');
const { diffContract } = await import('../src/lib/baseline/engine.ts');
const { getBaseline } = await import('../src/lib/baseline/registry.ts');

async function extract(path) {
  const bytes = Uint8Array.from(await readFile(new URL('../' + path, import.meta.url)));
  return extractDocIndex(bytes.buffer, { scale: 1, fileName: path, maxPages: Infinity });
}

const { fullText: lease } = await extract('fixtures/eval/深圳保障性租赁住房合同.pdf');
const { fullText: internship } = await extract('fixtures/eval/岗位实习协议_评测版.pdf');
const { fullText: trip } = await extract('fixtures/eval/三方协议_四川版_已填.pdf');
const compare = (a, b) => compareVersions(a, b, '旧版.pdf', '新版.pdf');

function segment(text) {
  const clauses = segmentVersionClauses(text);
  for (const { quote, quoteRange: { start, end } } of clauses) assert.equal(text.slice(start, end), quote);
  return clauses;
}

test('lease headings retain exact offsets even without spaces', () => {
  const clauses = segment(lease);
  assert.ok(clauses.length >= 15);
  assert.deepEqual(clauses.slice(0, 3).map(c => c.article), ['第一条', '第二条', '第三条']);
  assert.doesNotMatch(clauses.at(-1).quote, /甲方（盖章）/);
});

test('internship skips section labels and signatures', () => {
  const clauses = segment(internship);
  assert.deepEqual(clauses.map(c => c.article), Array.from({ length: 8 }, (_, i) => `第${i + 1}条`));
  for (const c of clauses) assert.doesNotMatch(c.quote, /[一二三四五]、|甲方盖章/);
});

test('tripartite fallback preserves ten clauses and six remarks, including baseline directions', () => {
  const clauses = segment(trip);
  assert.equal(clauses.filter(c => c.section === 'main').length, 10);
  assert.equal(clauses.filter(c => c.section === 'remarks').length, 6);
  assert.equal(diffContract(trip, getBaseline('tripartite')).summary.moreBurden, 6);
  const baseline = buildVersionBaseline('旧版.pdf', clauses);
  assert.equal(baseline.clauses.at(-1).id, 'prev-16');
  assert.equal(baseline.source, '旧版.pdf');
});

test('unchanged text and whitespace-only edits are ignored', () => {
  for (const text of [lease, internship, trip]) assert.equal(compare(text, text).diffs.length, 0);
  assert.equal(compare(internship, internship.replace('3000', '3 000')).diffs.length, 0);
});

test('a single uppercase digit changes the penalty, in either direction', () => {
  const changed = trip.replace('违约金伍万元整', '违约金捌万元整');
  const { diffs } = compare(trip, changed);
  assert.equal(diffs.length, 1);
  assert.equal(diffs[0].type, 'modified');
  assert.equal(diffs[0].direction, 'more_burden');
  assert.match(diffs[0].reason, /^相对上一版，违约金提高/);
  assert.ok(diffs[0].segments.some(s => s.type === 'removed' && s.text.includes('伍')));
  assert.ok(diffs[0].segments.some(s => s.type === 'added' && s.text.includes('捌')));
  assert.equal(compare(changed, trip).summary.lessBurden, 1);
});

test('removing and reinstating an article yields a missing and an added clause', () => {
  const shorter = internship.replace(segment(internship)[5].quote, '');
  const { diffs } = compare(internship, shorter);
  assert.deepEqual(diffs.map(d => d.type), ['missing']);
  assert.match(diffs[0].reason, /^上一版有该约定，新版未体现/);
  assert.deepEqual(compare(shorter, internship).diffs.map(d => d.type), ['added']);
});

test('a daily rate edit survives high similarity and is directional', () => {
  const higher = lease.replace('每日万分之三', '每日万分之五');
  const baseline = buildVersionBaseline('租房.pdf', segment(lease));
  assert.deepEqual(diffContract(higher, baseline, { clauses: segment(higher) }).diffs, []);
  const { diffs } = compare(lease, higher);
  assert.deepEqual(diffs.map(d => [d.type, d.direction]), [['modified', 'more_burden']]);
  assert.equal(compare(higher, lease).summary.lessBurden, 1);
});

test('missing structure identifies the affected version', () => {
  assert.throws(() => compare('合同', lease), /上一版合同未识别到条款结构/);
  assert.throws(() => compare(trip, ''), /新版合同未识别到条款结构/);
});

test('CRLF, indentation, trailing section titles and signatures preserve exact ranges', () => {
  const clauses = segment('  第1条：本协议约定实习期限。\r\n 三、安全与保险\r\n 第2条 乙方负责指导学生。\r\n第3条 甲方负责组织培训。甲方（盖章）');
  assert.equal(clauses.length, 3);
  assert.equal(clauses[0].quote, '第1条：本协议约定实习期限。');
  assert.equal(clauses[2].quote, '第3条 甲方负责组织培训。');
});

test('demo pair shows exactly three rewrites and one addition, with three possible burdens', async () => {
  const old = await extract('public/samples/internship.pdf');
  const next = await extract('public/samples/internship-revised-demo.pdf');
  assert.equal(next.pageCount, 1);
  assert.match(next.fullText, /改版示例·虚构数据/);
  assert.deepEqual(segment(next.fullText).map(c => c.article), Array.from({ length: 9 }, (_, i) => `第${i + 1}条`));
  const { diffs, summary } = compare(old.fullText, next.fullText);
  assert.deepEqual([diffs.length, summary.added, summary.modified, summary.missing, summary.moreBurden], [4, 1, 3, 0, 3]);
  assert.deepEqual(diffs.map(d => d.userClause.article), ['第2条', '第3条', '第4条', '第9条']);
  assert.deepEqual(diffs.map(d => d.title), ['第2条 · 实习报酬', '第3条 · 加班', '第4条 · 保险', '第9条 · 违约金']);
  assert.match(diffs[0].userClause.quote, /2000/);
  assert.match(diffs[1].userClause.quote, /加班[^]*补休/);
  assert.match(diffs[2].baselineClause.text, /保险/);
  assert.doesNotMatch(diffs[2].userClause.quote, /保险/);
  assert.match(diffs[3].userClause.quote, /违约金/);
  for (const d of diffs) assert.match(d.reason, /上一版/);
});

test('local template comparison identifies all changes in the internship demo', async () => {
  const template = await extract('public/samples/internship.pdf');
  const revised = await extract('public/samples/internship-revised-demo.pdf');
  const { summary, diffs } = compareWithTemplate(revised.fullText, template.fullText, '学校.pdf');
  assert.deepEqual([summary.baselineName, summary.baselineVersion, summary.baselineSource], ['学校.pdf', '自定义模板', '学校.pdf']);
  assert.deepEqual([diffs.length, summary.added, summary.modified, summary.moreBurden], [4, 1, 3, 3]);
  for (const diff of diffs) {
    assert.match(diff.title, /^第\d条/);
    assert.match(diff.reason, /你的模板/);
    assert.doesNotMatch(diff.reason, /上一版|新版|示范文本/);
  }
});

test('template evidence keeps the reviewed type and respects manual corrections', async () => {
  const { buildEvidenceJson, buildReportMarkdown, buildReportHtml } = await import('../src/lib/report/export.ts');
  const revised = internship.replace('3000', '2000');
  for (const type of [undefined, 'lease', 'tripartite']) {
    const baseline = compareWithTemplate(revised, internship, '学校模板.pdf', type);
    const input = { fileName: '实习.pdf', pageCount: 1, mode: 'deep', generatedAt: 0,
      risks: [], auditLog: [], privacy: { shieldEnabled: true, redactionCount: 0 }, baseline };
    const metadata = JSON.parse(buildEvidenceJson(input)).baseline.baseline;
    assert.equal(metadata.contractType, type ?? 'internship');
    assert.equal(metadata.id, 'custom-template');
    for (const report of [buildReportMarkdown(input), buildReportHtml(input)]) {
      assert.match(report, /你的模板：/);
      assert.match(report, /可能更不利/);
      assert.doesNotMatch(report, /对乙方更不利/);
    }
  }
});

test('local template detects additions, rewrites and omissions and ignores identical text', () => {
  const template = '第一条 实习报酬每月为3000元。\n第二条 单位应为学生购买意外保险。\n第三条 双方协商确定工作时间。';
  const contract = '第一条 实习报酬每月为2000元。\n第三条 双方协商确定工作时间。\n第四条 迟到应支付违约金五百元。';
  const { summary, diffs } = compareWithTemplate(contract, template, '模板.pdf');
  assert.deepEqual([summary.added, summary.modified, summary.missing], [1, 1, 1]);
  assert.match(diffs.find(d => d.type === 'missing').reason, /你的模板有该约定，你的合同未体现/);
  assert.equal(compareWithTemplate(template, template, '模板.pdf').diffs.length, 0);
});

test('template comparison explains which document lacks numbered clauses', () => {
  for (const invalid of ['', '合同说明']) {
    assert.throws(() => compareWithTemplate(internship, invalid, '空白.pdf'), /模板未识别到条款结构/);
    assert.throws(() => compareWithTemplate(invalid, internship, '模板.pdf'), /合同未识别到条款结构/);
  }
});

test('the review extraction worker can read another local template after an invalid PDF', async t => {
  const { createPdfWorker } = await import('../src/lib/pdf/load.ts');
  const worker = await createPdfWorker();
  t.after(() => worker.destroy());
  const options = { scale: 1, fileName: '实习.pdf', worker, offline: true };
  await assert.rejects(extractDocIndex(new Uint8Array([1, 2, 3]).buffer, options));
  const file = await readFile(new URL('../public/samples/internship.pdf', import.meta.url));
  const first = await extractDocIndex(Uint8Array.from(file).buffer, options);
  const next = await extractDocIndex(Uint8Array.from(file).buffer, options);
  assert.ok(first.fullText.includes('实习'));
  assert.equal(first.fullText, next.fullText);
  assert.equal(worker.destroyed, false);
});
