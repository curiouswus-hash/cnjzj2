import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

registerSourceLoader();
const { focusQuoteRange, getPhotoLocation, riskPhotoFields, savedPhotoLocation } = await import('../src/lib/ocr/locate.ts');
const { buildPhotoReview, isDuplicateOfPrevious } = await import('../src/lib/ocr/photo.ts');
const { locateQuote } = await import('../src/lib/pdf/locate.ts');
const { reviewPageStarts } = await import('../src/lib/pdf/quote-match.ts');
const { rebuildDocIndex } = await import('../src/lib/store/review-document.ts');

function photo(text, height, y) {
  return {
    fileBuffer: new ArrayBuffer(8),
    width: 300,
    height,
    blocks: [{ text, x: 0.1, y, w: 0.5, h: 0.2 }],
  };
}

test('首张照片失败时，原图第 2 张仍在已识别第 1 页高亮', () => {
  const quote = '租赁期间产生的维修费用由承租方承担。';
  const { file, docIndex } = buildPhotoReview([{ ...photo(quote, 600, 0.6), sourcePage: 2 }], [1]);
  assert.deepEqual(file.image.sourcePages, [2]);
  const range = locateQuote(docIndex, quote, { exactOnly: true });
  assert.deepEqual(getPhotoLocation(file, docIndex.blocks, range), {
    approxPage: 1, approxSourcePage: 2, approxPercent: 0.7,
    regions: [{ approxPage: 1, approxSourcePage: 2, top: 0.6, bottom: 0.8, percent: 0.7 }],
  });
  delete file.image.sourcePages;
  assert.equal(getPhotoLocation(file, docIndex.blocks, range).approxSourcePage, 1);
});

test('renumbers photos and recomputes quote offsets after a middle page is removed', () => {
  const first = '合同有效期自签署日起一年。';
  const quote = '租赁期间产生的维修费用由承租方承担。';
  const captured = [
    photo(first, 400, 0.2),
    photo('出租人不得在租期内单方面变更合同。', 500, 0.3),
    photo(quote, 600, 0.6),
  ];

  const initial = buildPhotoReview(captured).docIndex;
  captured.splice(1, 1);
  const { file, docIndex } = buildPhotoReview(captured);
  const range = locateQuote(docIndex, quote, { exactOnly: true });

  assert.equal(docIndex.pageCount, 2);
  assert.deepEqual(docIndex.blocks.map(({ page, rect }) => [page, rect.page]), [[1, 1], [2, 2]]);
  assert.equal(docIndex.fullText, `${first}\n${quote}`);
  assert.deepEqual(range, { start: first.length + 1, end: docIndex.fullText.length });
  assert.notDeepEqual(range, locateQuote(initial, quote, { exactOnly: true }));
  assert.deepEqual(reviewPageStarts(docIndex.blocks), [range.start]);
  assert.equal(file.image.additionalPages[0].fileBuffer, captured[1].fileBuffer);

  const saved = structuredClone({ ...file, pageCount: docIndex.pageCount, textLength: docIndex.fullText.length });
  const restored = rebuildDocIndex(saved, structuredClone(docIndex.blocks));
  assert.deepEqual(restored, docIndex);
  assert.deepEqual(getPhotoLocation(saved, restored.blocks, range), {
    approxPage: 2, approxSourcePage: 2, approxPercent: 0.7,
    regions: [{ approxPage: 2, approxSourcePage: 2, top: 0.6, bottom: 0.8, percent: 0.7 }],
  });
});

test('同页备注与违约金分段高亮，不包含中间空白和下一块', () => {
  const first = photo('备注', 500, 0.1);
  first.blocks.push(...photo('违约金约定。', 500, 0.5).blocks, ...photo('其他', 500, 0.8).blocks);
  const { file, docIndex: { blocks } } = buildPhotoReview([first]);
  const location = getPhotoLocation(file, [...blocks].reverse(), { start: 1, end: blocks[2].charStart });
  assert.deepEqual(location.regions, [
    { approxPage: 1, approxSourcePage: 1, top: 0.1, bottom: 0.3, percent: 0.2 },
    { approxPage: 1, approxSourcePage: 1, top: 0.5, bottom: 0.7, percent: 0.6 },
  ]);
  assert.equal(location.approxPercent, 0.2);
  assert.equal(getPhotoLocation(file, blocks, { start: blocks[0].charEnd, end: blocks[1].charStart }), undefined);
});

test('同页间距 1% 的相邻块合并，重叠块不缩小原区域', () => {
  const first = photo('备注', 500, 0.1);
  first.blocks.push({ ...first.blocks[0], text: '违约金约定。', y: 0.31, h: 0.1 },
    { ...first.blocks[0], text: '补充', y: 0.32, h: 0.03 });
  const { file, docIndex } = buildPhotoReview([first]);
  const location = getPhotoLocation(file, docIndex.blocks, { start: 0, end: docIndex.fullText.length });
  assert.deepEqual(location.regions, [
    { approxPage: 1, approxSourcePage: 1, top: 0.1, bottom: 0.41, percent: (0.1 + 0.41) / 2 },
  ]);
});

test('按图上纵坐标排序，间距恰好 3% 合并，超出即分段', () => {
  const first = photo('下方', 1000, 0.561);
  first.blocks.push(...photo('中间', 1000, 0.33).blocks, ...photo('上方', 1000, 0.1).blocks);
  const { file, docIndex } = buildPhotoReview([first]);
  const location = getPhotoLocation(file, docIndex.blocks, { start: 0, end: docIndex.fullText.length });
  assert.deepEqual(location.regions.map(({ top, bottom }) => [top, bottom]), [[0.1, 0.53], [0.561, 0.761]]);
  assert.equal(location.approxPercent, (0.1 + 0.53) / 2);
});

test('跨页按各自图高计算范围，保留漏页后的原图张号和元数据', () => {
  const { file, docIndex } = buildPhotoReview([photo('备注', 400, 0.6),
    { ...photo('违约金约定。', 800, 0.2), sourcePage: 3, pageMeta: { kind: 'signature' } }], [2]);
  assert.deepEqual(file.image.pageMetas, [null, { kind: 'signature' }]);
  const location = getPhotoLocation(file, [...docIndex.blocks].reverse(), { start: 0, end: docIndex.fullText.length });
  assert.deepEqual(location.regions, [
    { approxPage: 1, approxSourcePage: 1, top: 0.6, bottom: 0.8, percent: 0.7 },
    { approxPage: 2, approxSourcePage: 3, top: 0.2, bottom: 0.4, percent: (0.2 + 0.4) / 2 },
  ]);
  const fields = riskPhotoFields(location);
  assert.ok(!('regions' in fields));
  assert.deepEqual(savedPhotoLocation(fields), location);
});

test('单块越界时裁切，旧记录按中心比例恢复单区域', () => {
  const { file, docIndex } = buildPhotoReview([photo('签署', 500, 0.9)]);
  const { regions } = getPhotoLocation(file, docIndex.blocks, { start: 0, end: 1 });
  assert.deepEqual(regions, [{ approxPage: 1, approxSourcePage: 1, top: 0.9, bottom: 1, percent: 0.95 }]);
  assert.equal(savedPhotoLocation({ approxPage: 1, approxPercent: 0.99 }).regions[0].bottom, 1);
});

function focused(quote) {
  const { start, end } = focusQuoteRange(quote, { start: 23, end: 23 + quote.length });
  return quote.slice(start - 23, end - 23);
}

const intro = '十、其他约定内容（备注）如下：';
const release = '4.协议解除由甲方单方决定。';
const penalty = '违约金由乙方向甲方支付人民币50,000.00元。';

test('多项引文保留末项编号，首尾空白按原偏移定位', () => {
  for (const label of ['4.', '4．', '4、', '4)', '（四）', '(4)', '四、', '④']) {
    const item = release.replace('4.', label);
    assert.equal(focused('  ' + intro + '\n1.服务期为五年。\n  ' + item + ' \n'), item);
    assert.equal(focused(intro + item), item);
  }
});

test('回溯跳过引导语、短句、符号和纯括注，不在括号或小数中切分', () => {
  for (const tail of ['\n其他约定内容如下：', '同上。', '（如有）', '——！！', '4.同上。']) {
    assert.equal(focused(penalty + tail), penalty);
  }
  const item = '违约金（含费用；金额为50,000.00元）由乙方承担。';
  assert.equal(focused(intro + '\n' + item), item);
});

test('单句、无标点、过短或偏移无效时原样返回', () => {
  for (const quote of [penalty, penalty.slice(0, -1), '第一项。第二项。', intro + '\n补充如下：']) {
    assert.equal(focused(quote), quote);
  }
  assert.equal(focusQuoteRange(penalty, null), null);
  for (const range of [{ start: 4, end: 8 }, { start: -1, end: penalty.length - 1 }]) {
    assert.equal(focusQuoteRange(penalty, range), range);
  }
});

test('原图聚焦第 4 项，识别文字区间仍覆盖整段', () => {
  const page = photo(intro, 1000, 0.42);
  page.blocks.push(...photo('1.双方约定服务期五年。', 1000, 0.66).blocks, ...photo(release, 1000, 0.8).blocks);
  const { file, docIndex: doc } = buildPhotoReview([page]);
  const range = locateQuote(doc, doc.fullText, { exactOnly: true });
  const focus = focusQuoteRange(doc.fullText, range);
  assert.equal(doc.fullText.slice(focus.start, focus.end), release);
  assert.equal(doc.fullText.slice(range.start, range.end), doc.fullText);
  assert.equal(getPhotoLocation(file, doc.blocks, range).approxPercent, 0.52);
  assert.equal(getPhotoLocation(file, doc.blocks, focus).approxPercent, 0.9);
});

test('跨页冲突随文档保存和恢复，不改变重建的文字索引', () => {
  const { file, docIndex } = buildPhotoReview([photo('违约金伍万元整（¥50,000.00）。', 500, 0.7), photo('（450,000.00）。', 500, 0.1)]);
  const stored = structuredClone({ ...file, pageCount: docIndex.pageCount, textLength: docIndex.fullText.length });
  assert.deepEqual(rebuildDocIndex(stored, structuredClone(docIndex.blocks)), docIndex);
  assert.deepEqual(stored.image.amountConflicts, [{
    first: 1, second: 2, kind: 'boundary', message: '第 1、2 张照片跨页金额识别不一致（¥50,000.00 / 450,000.00），请核对原图',
  }]);
});

test('页首孤立金额即使相似度低也跳过，保留冲突提示和下一条的原文区间', () => {
  const clear = '伍万元整（¥50,000.00）。';
  const orphan = '（999,999.00）。';
  const next = '3、试用期：乙方试用期为六个月。';
  assert.equal(isDuplicateOfPrevious(orphan, clear), false);
  const second = photo(orphan, 500, 0.05);
  second.blocks.push(...photo(next, 500, 0.3).blocks);
  const { file, docIndex } = buildPhotoReview([photo(clear, 500, 0.7), second]);
  assert.equal(docIndex.fullText, clear + '\n' + next);
  assert.deepEqual(file.image.amountConflicts, [{
    first: 1, second: 2, kind: 'boundary', message: '第 1、2 张照片跨页金额识别不一致（¥50,000.00 / 999,999.00），请核对原图',
  }]);
  const { id, charStart, charEnd } = docIndex.blocks[1];
  assert.equal(id, '2-1');
  assert.equal(docIndex.fullText.slice(charStart, charEnd), next);
});

test('上页无金额、整句条款或等值不同写法不触发孤立金额跳过', () => {
  for (const [before, after] of [
    ['本文无金额。', '（999,999.00）。'],
    ['违约金5万元。', '3、试用期：月薪6000元。'],
    ['违约金5万元。', '（¥50,000.00）。'],
  ]) {
    const { file, docIndex } = buildPhotoReview([photo(before, 500, 0.7), photo(after, 500, 0.05)]);
    assert.equal(docIndex.fullText, before + '\n' + after);
    assert.equal(file.image.amountConflicts, undefined);
  }
});

test('扫描件和页首新条款之后的孤立金额保留', () => {
  const first = photo('违约金5万元。', 500, 0.7);
  const amount = photo('（999,999.00）。', 500, 0.3);
  const second = photo('3、其他费用如下：', 500, 0.05);
  second.blocks.push(...amount.blocks);
  for (const { docIndex } of [buildPhotoReview([first, second]), buildPhotoReview([first, amount], [], { origin: 'pdf-scan' })]) {
    assert.ok(docIndex.fullText.endsWith('（999,999.00）。'));
  }
});
