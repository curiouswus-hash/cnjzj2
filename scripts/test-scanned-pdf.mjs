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

test('scans share the ten-page photo limit and use a safe, bounded name', () => {
  assert.equal(maxScannedPdfPages, 10);
  assert.equal(maxScannedPdfPages, maxPhotoPages);
  const name = scanFileName('../../某某 合同.pdf');
  assert.match(name, /^扫描件-.*某某 合同$/);
  assert.doesNotMatch(name, /[\\/]/);
  assert.equal(scanFileName('  合同:测*试?"<>|\r\n.PDF  '), '扫描件-合同测试');
  assert.equal(scanFileName(' .pdf'), '扫描件-合同');
  assert.equal(scanFileName('文'.repeat(50) + '.pdf'), '扫描件-' + '文'.repeat(40));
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
  assert.deepEqual(getPhotoLocation(file, docIndex.blocks, { start, end }), { approxPage: 2, approxPercent: 0.7 });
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
