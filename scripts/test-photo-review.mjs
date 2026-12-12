import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

registerSourceLoader();
const { getPhotoLocation } = await import('../src/lib/ocr/locate.ts');
const { buildPhotoReview } = await import('../src/lib/ocr/photo.ts');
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
  assert.deepEqual(getPhotoLocation(saved, restored.blocks, range), { approxPage: 2, approxPercent: 0.7 });
});
