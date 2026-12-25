import { getReviewDecision } from '@/lib/challenge';
import type { RiskItem } from '@/lib/types';

export function relatedBaselineRisks(risks: readonly RiskItem[], range?: { start: number; end: number }): RiskItem[] {
  if (!range || range.end <= range.start) return [];
  const rangeLen = range.end - range.start;
  return risks.filter(risk => {
    const other = risk.quoteRange;
    if (!other || getReviewDecision(risk) === 'retract') return false;
    const otherLen = other.end - other.start;
    if (otherLen <= 0) return false;
    const overlap = Math.min(range.end, other.end) - Math.max(range.start, other.start);
    if (overlap <= 0) return false;
    const shorter = Math.min(rangeLen, otherLen);
    const longer = Math.max(rangeLen, otherLen);
    // 短引文按重叠比例；模型从章节开头引到目标项的长引文，只认引文结尾落在该差异条款内。
    return overlap >= 0.6 * shorter && (overlap >= 0.5 * longer || other.end <= range.end);
  });
}
