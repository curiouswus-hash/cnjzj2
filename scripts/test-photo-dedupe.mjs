import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { buildPhotoReview, isDuplicateOfPrevious } = await import('../src/lib/ocr/photo.ts');
const { extractDocIndex } = await import('../src/lib/pdf/extract.ts');
const { diffContract } = await import('../src/lib/baseline/engine.ts');
const { getBaseline } = await import('../src/lib/baseline/registry.ts');
const { reviewLocalConsistency } = await import('../src/lib/agent/selfcheck.ts');
after(() => loader.deregister());

function photo(...lines) {
  return {
    fileBuffer: new ArrayBuffer(8), width: 500, height: 800,
    blocks: lines.map((text, i) => ({ text, x: 0, y: i / lines.length, w: 1, h: 1 / lines.length })),
  };
}

const a = '甲方应如实介绍招聘岗位。';
const b = '提供的书面自荐材料，均自动作为本协议的附件。';
const c = '七、本协议经甲乙双方签字后生效。';

test('上一页包含残句或只有少量 OCR 差异时识别重复', () => {
  const tail = '商后，乙方直接回原籍或自愿选择的地方落户，档案随转。';
  const previous = a + tail + b.slice(0, -1);
  assert.ok(isDuplicateOfPrevious(tail.replace('商', '同'), previous));
  assert.ok(isDuplicateOfPrevious(b, previous));
  assert.ok(!isDuplicateOfPrevious(c, previous));
  assert.ok(!isDuplicateOfPrevious(b, ''));
});

test('按去空白后的字符计数，保留短签章行', () => {
  for (const text of ['甲方（盖章）', '甲 方（签字盖章', '甲乙丙丁戊己𠮷']) {
    assert.ok(!isDuplicateOfPrevious(text, text.replace(/\s/g, '')));
  }
  assert.ok(isDuplicateOfPrevious('甲乙 丙丁戊己庚辛', '文甲乙丙丁戊己庚辛。'));
});

test('只跳连续重复页首，保留块编号和准确的文字偏移', () => {
  for (const second of [[b, c], [b, c, a]]) {
    const { docIndex } = buildPhotoReview([photo(a, b), photo(...second)]);
    assert.equal(docIndex.fullText, [a, b, ...second.slice(1)].join('\n'));
    const block = docIndex.blocks[2];
    assert.equal(block.id, '2-1');
    assert.equal(docIndex.fullText.slice(block.charStart, block.charEnd), c);
  }
});

test('整页重拍保留原图页数和来源，扫描件不去重', () => {
  const pages = [photo(a, b), photo(a, b)];
  const { file, docIndex } = buildPhotoReview(pages);
  assert.deepEqual(docIndex.blocks.map(block => block.page), [1, 1]);
  assert.equal(docIndex.pageCount, 2);
  assert.deepEqual(file.image.sourcePages, [1, 2]);
  assert.equal(file.image.additionalPages.length, 1);
  assert.equal(buildPhotoReview(pages, [], { origin: 'pdf-scan' }).docIndex.blocks.length, 4);
});

test('单页和首张失败后的第一张识别页不去重', () => {
  for (const failed of [[], [1]]) {
    const { docIndex } = buildPhotoReview([{ ...photo(a, a), sourcePage: failed.length + 1 }], failed);
    assert.equal(docIndex.fullText, a + '\n' + a);
  }
});

test('四川版五页重叠照片仅新增六条备注，无重复编号，签章和引文偏移保留', async () => {
  const bytes = await readFile(new URL('../fixtures/eval/三方协议_四川版_已填.pdf', import.meta.url));
  const pdf = await extractDocIndex(Uint8Array.from(bytes).buffer, { scale: 1 });
  const lines = pdf.fullText.trimEnd().split('\n');
  const { docIndex: { fullText, blocks }, file } = buildPhotoReview([
    photo(...lines.slice(0, 14)), photo(...lines.slice(14, 80)),
    photo(...lines.slice(80, 95), lines[95].slice(0, -1)),
    photo(lines[93].replace('商', '同'), ...lines.slice(94, 104), ...lines.slice(108, 116)),
    photo(...lines.slice(110, 116), ...lines.slice(104, 108), ...lines.slice(116)),
  ]);
  assert.equal(file.image.amountConflicts, undefined);
  assert.ok(fullText.includes('经办人：签字：'));
  assert.equal(fullText.split('六、甲方').length, 2);
  const { summary, diffs } = diffContract(fullText, getBaseline('tripartite'));
  assert.deepEqual([summary.added, summary.modified, summary.missing], [6, 0, 0]);
  const checks = reviewLocalConsistency(fullText, undefined, 'image');
  assert.deepEqual(checks.map(r => r.title), ['签约时点矛盾']);
  for (const { quote, quoteRange } of [...checks, ...diffs.map(diff => diff.userClause)]) {
    assert.equal(fullText.slice(quoteRange.start, quoteRange.end), quote);
  }
  for (const block of blocks) assert.equal(fullText.slice(block.charStart, block.charEnd), block.str);
});
