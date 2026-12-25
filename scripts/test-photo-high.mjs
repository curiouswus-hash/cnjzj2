import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { registerSourceLoader } from './register-source-loader.mjs';

const loader = registerSourceLoader();
const { buildPhotoReview } = await import('../src/lib/ocr/photo.ts');
const { getPhotoLocation, markUnlocatablePhotoHigh, riskPhotoFields, unlocatedPhotoHighReason } = await import('../src/lib/ocr/locate.ts');
const { locateQuote } = await import('../src/lib/pdf/locate.ts');
const { getDecisionSummary, isCurrentHighRisk, isPendingHigh } = await import('../src/lib/review-summary.ts');
const { buildReportModel } = await import('../src/lib/report/export.ts');
const { sanitizeReviewFinding } = await import('../src/lib/review-output.ts');
const { normalizeRiskDraft } = await import('../src/lib/llm/schema.ts');
after(() => loader.deregister());

const repeated = '甲方可单方解除本协议，无需承担违约责任。';
const unique = '乙方提前离职须支付五万元违约金。';
const { file, docIndex } = buildPhotoReview([[unique, repeated], ['补充约定', repeated]].map(lines => ({
  fileBuffer: new ArrayBuffer(8), width: 300, height: 500,
  blocks: lines.map((text, i) => ({ text, x: 0, y: i / 2, w: 1, h: 0.2 })),
})));

function finding(id, quote) {
  const quoteRange = locateQuote(docIndex, quote, { exactOnly: true });
  return {
    id, dimensionId: 'd1', level: 'high', title: '解除协议责任', issue: '双方解除条款的责任约定不对等。',
    advice: '请双方签约前确认解除协议的条件。', quote, quoteRange, confidence: 'high', status: 'proposed',
    ...riskPhotoFields(getPhotoLocation(file, docIndex.blocks, quoteRange)),
  };
}
const ambiguous = finding('a', repeated);
const pending = markUnlocatablePhotoHigh(ambiguous, true);
const located = finding('b', unique);

test('照片重复引文不能确认为高危，不列入必须先改', () => {
  assert.equal(ambiguous.quoteRange, null);
  assert.equal(pending.verification.reason, unlocatedPhotoHighReason);
  assert.equal(pending.confidence, 'low');
  assert.ok(isPendingHigh(pending) && !isCurrentHighRisk(pending));
  const { level, high, pendingHigh, topFixes, summary } = getDecisionSummary([pending]);
  assert.equal(level, 'care');
  assert.deepEqual([high, pendingHigh, topFixes.length], [0, 1, 0]);
  assert.match(summary, /有 1 条待逐句核验/);
});

test('序列化与重新规范化后仍待核验，不覆盖已有核验理由', () => {
  const restored = sanitizeReviewFinding(normalizeRiskDraft(JSON.parse(JSON.stringify(pending))), 'tripartite');
  assert.ok(isPendingHigh(restored));
  const existing = { ...ambiguous, verification: { status: 'pending', reason: '需要补充证据' } };
  assert.equal(markUnlocatablePhotoHigh(existing, true), existing);
  const medium = { ...ambiguous, level: 'medium' };
  assert.equal(markUnlocatablePhotoHigh(medium, true), medium);
});

test('普通 PDF 和唯一定位的照片不降级', () => {
  assert.ok(located.quoteRange);
  for (const [item, photo] of [[ambiguous, false], [located, true]]) {
    const risk = markUnlocatablePhotoHigh(item, photo);
    assert.equal(risk, item);
    assert.ok(isCurrentHighRisk(risk));
    assert.deepEqual(getDecisionSummary([risk]).topFixes, [risk]);
  }
});

test('混合时只把能定位的照片高危列为必须先改', () => {
  const { high, pendingHigh, topFixes } = getDecisionSummary([pending, located]);
  assert.deepEqual([high, pendingHigh, topFixes.length], [1, 1, 1]);
  assert.deepEqual(topFixes, [located]);
});

test('照片待核验线索单独计入导出报告，不进入修改清单', () => {
  const report = buildReportModel({
    fileName: '拍照合同', pageCount: 2, generatedAt: 0, mode: 'deep', contractType: 'tripartite',
    risks: [pending], auditLog: [], privacy: { shieldEnabled: true, redactionCount: 0 },
  });
  assert.match(report.counts, /高危 0 条 \/ 高危线索待核验 1 条/);
  assert.deepEqual(report.checklist, []);
});
