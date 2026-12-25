import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
after(() => loader.deregister());
const { buildScannedPdfReview, maxScannedPdfPages, recognizeScannedPdf, scanFileName, ScannedPdfError }
  = await import('../src/lib/ocr/scanned-pdf.ts');
const { buildPhotoReview, maxPhotoPages } = await import('../src/lib/ocr/photo.ts');
const { getPhotoLocation } = await import('../src/lib/ocr/locate.ts');
const { rebuildDocIndex } = await import('../src/lib/store/review-document.ts');

const pages = [
  { width: 1200, height: 1800, fileBuffer: new ArrayBuffer(8),
    blocks: [{ text: '第一页合同标题', x: 0.1, y: 0.2, w: 0.5, h: 0.05 },
      { text: '协议自签字之日起生效。', x: 0.12, y: 0.35, w: 0.7, h: 0.1 }] },
  { width: 1000, height: 1500, fileBuffer: new ArrayBuffer(12),
    blocks: [{ text: '第二页的实习报酬条款。', x: 0.25, y: 0.6, w: 0.65, h: 0.2 }] },
];

test('scans have an independent eighty-page limit and use a safe, bounded name', () => {
  assert.equal(maxScannedPdfPages, 80);
  assert.equal(maxPhotoPages, 10);
  assert.ok(maxScannedPdfPages > maxPhotoPages);
  const name = scanFileName('../../某某 合同.pdf');
  assert.match(name, /^扫描件-.*某某 合同$/);
  assert.doesNotMatch(name, /[\\/]/);
  assert.equal(scanFileName('  合同:测*试?"<>|\r\n.PDF  '), '扫描件-合同测试');
  assert.equal(scanFileName(' .pdf'), '扫描件-合同');
  assert.equal(scanFileName('文'.repeat(50) + '.pdf'), '扫描件-' + '文'.repeat(40));
});

test('eleven pages exceed the photo limit but fit in a scan', () => {
  const eleven = Array(11).fill(pages[0]);
  assert.throws(() => buildPhotoReview(eleven), /Invalid photo page count/);
  const { docIndex } = buildScannedPdfReview(eleven, 11, '合同.pdf');
  assert.equal(docIndex.pageCount, 11);
  assert.equal(docIndex.truncated, false);
});

test('the scan cap counts both recognized and skipped pages', () => {
  const eighty = Array(80).fill(pages[0]);
  const { docIndex } = buildScannedPdfReview(eighty, 100, '合同.pdf');
  assert.equal(docIndex.pageCount, 80);
  assert.equal(docIndex.truncated, true);
  assert.throws(() => buildScannedPdfReview(eighty, 100, '合同.pdf', [81]), ScannedPdfError);
});

test('skipped pages are recorded separately from truncation, including after restoration', () => {
  const { file, docIndex } = buildScannedPdfReview(pages, 3, '测试合同.pdf', [3]);
  assert.deepEqual(file.image.failedPages, [3]);
  assert.equal(docIndex.pageCount, 2);
  assert.equal(docIndex.truncated, false);
  const stored = { ...file, pageCount: 2, totalPages: 3, textLength: docIndex.fullText.length };
  assert.deepEqual(rebuildDocIndex(stored, docIndex.blocks), docIndex);
});

test('scanned pages retain their JPEGs, pixel coordinates, exact text offsets and source name', () => {
  const { file, docIndex } = buildScannedPdfReview(pages, 19, '测试合同.pdf');
  assert.equal(file.fileName, '扫描件-测试合同');
  assert.equal(file.image.origin, 'pdf-scan');
  assert.equal(file.image.sourceFileName, '测试合同.pdf');
  assert.equal(file.fileBuffer, pages[0].fileBuffer);
  assert.equal(file.image.additionalPages.length, 1);
  assert.equal(file.image.additionalPages[0].fileBuffer, pages[1].fileBuffer);
  assert.equal(docIndex.fileName, file.fileName);
  assert.equal(docIndex.source, 'image');
  assert.equal(docIndex.pageCount, 2);
  assert.equal(docIndex.totalPages, 19);
  assert.equal(docIndex.truncated, true);
  assert.equal(docIndex.fullText, '第一页合同标题\n协议自签字之日起生效。\n第二页的实习报酬条款。');
  assert.equal(docIndex.blocks.length, 3);
  let offset = 0;
  let index = 0;
  for (const [i, { blocks, width, height }] of pages.entries()) {
    for (const { text, x, y, w, h } of blocks) {
      const block = docIndex.blocks[index++];
      assert.deepEqual(block.rect, { page: i + 1, x: x * width, y: y * height, w: w * width, h: h * height });
      assert.equal(block.page, i + 1);
      assert.equal(block.charStart, offset);
      assert.equal(block.charEnd, offset + text.length);
      assert.equal(docIndex.fullText.slice(block.charStart, block.charEnd), text);
      offset += text.length + 1;
    }
  }
  const { charStart: start, charEnd: end } = docIndex.blocks[2];
  assert.deepEqual(getPhotoLocation(file, docIndex.blocks, { start, end }), {
    approxPage: 2, approxSourcePage: 2, approxPercent: 0.7,
    regions: [{ approxPage: 2, approxSourcePage: 2, top: 0.6, bottom: 0.8, percent: 0.7 }],
  });
});

test('扫描件第 3 页失败后，已识别第 3 页指向原图第 4 页', () => {
  const { file, docIndex } = buildScannedPdfReview([...pages, { ...pages[1], sourcePage: 4 }], 4, '测试.pdf', [3]);
  assert.deepEqual(file.image.sourcePages, [1, 2, 4]);
  const { page, charStart: start, charEnd: end } = docIndex.blocks.at(-1);
  assert.equal(page, 3);
  assert.deepEqual(getPhotoLocation(file, docIndex.blocks, { start, end }), {
    approxPage: 3, approxSourcePage: 4, approxPercent: 0.7,
    regions: [{ approxPage: 3, approxSourcePage: 4, top: 0.6, bottom: 0.8, percent: 0.7 }],
  });
});

test('普通 PDF 写入本机后刷新恢复，保留总页数和截断状态', async (t) => {
  const { storeReviewDocument, readReviewDocument } = await import('../src/lib/store/review-document.ts');
  const documents = new Map();
  const store = {
    put(value, key) { documents.set(key, structuredClone(value)); return { result: key }; },
    get(key) { return { result: documents.get(key) }; },
  };
  const db = {
    close() {},
    transaction() {
      const tx = { objectStore: () => store };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  globalThis.window = { indexedDB: { open() {
    const request = { result: db };
    queueMicrotask(() => request.onsuccess());
    return request;
  } } };
  t.after(() => { delete globalThis.window; });
  const file = { fileName: '普通.pdf', fileBuffer: new ArrayBuffer(8) };
  for (const totalPages of [80, 85]) {
    await storeReviewDocument('1-0001', file, { pageCount: 80, totalPages, fullText: '' });
    const restored = rebuildDocIndex(await readReviewDocument('1-0001'), []);
    assert.equal(restored.totalPages, totalPages);
    assert.equal(restored.truncated, totalPages > 80);
  }
});

test('draft restoration preserves scan coverage, including complete and truncated documents', () => {
  for (const totalPages of [2, 19]) {
    const { file, docIndex } = buildScannedPdfReview(pages, totalPages, '测试合同.pdf');
    assert.equal(docIndex.truncated, totalPages > pages.length);
    const stored = structuredClone({ ...file, pageCount: pages.length, totalPages, textLength: docIndex.fullText.length });
    assert.deepEqual(rebuildDocIndex(stored, docIndex.blocks), docIndex);
  }
});

test('photo defaults remain unchanged and scan metadata is opt-in', () => {
  const { file } = buildPhotoReview(pages);
  assert.match(file.fileName, /^拍照合同-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}$/);
  assert.ok(!('origin' in file.image) && !('sourceFileName' in file.image));
  const named = buildPhotoReview(pages, [], { origin: 'photo', fileName: '自选名称' });
  assert.equal(named.file.image.origin, 'photo');
  assert.equal(named.docIndex.fileName, '自选名称');
});

test('empty scans fail explicitly and cancellation before loading requires no browser or network', async () => {
  assert.throws(() => buildScannedPdfReview([], 2, '空白.pdf'), ScannedPdfError);
  assert.throws(() => buildScannedPdfReview(pages, 0, '空白.pdf'), /没有可识别的页面/);
  await assert.rejects(recognizeScannedPdf(new ArrayBuffer(0), '测试.pdf', { signal: AbortSignal.abort() }),
    { name: 'AbortError' });
});

test('扫描件只在有页面结构时按识别顺序保留签章元数据', () => {
  const { file } = buildScannedPdfReview([pages[0], { ...pages[1], pageMeta: { kind: 'signature' } }], 2, '示例.pdf');
  assert.deepEqual(file.image.pageMetas, [null, { kind: 'signature' }]);
  assert.ok(!('pageMetas' in buildScannedPdfReview(pages, 2, '示例.pdf').file.image));
});
