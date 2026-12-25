import { fitStatute } from '@/lib/rag/statute-fit';
import { normalizeRiskDraft } from '@/lib/llm/schema';
import type { ContractType, RiskItem, Statute } from '@/lib/types';

const legalCitation = /《[^《》]{0,20}(?:法|条例|规定)》\s*(?:第\s*)?[一二两三四五六七八九十百千万零〇\d０-９]*\s*条?/u;
const laborContractLaw = /劳\s*动\s*合\s*同\s*法/u;
// Keep quoted edits together, and leave decimal numbers inside their sentences.
const sentences = /(?:「[^」]*」|『[^』]*』|“[^”]*”|\d+(?:\.\d+)+|\d+|[^。！？!?；;.\d])+(?:[。！？!?；;.]+)?|[。！？!?；;.]+/gu;
const generalBasis = '请按合同公平性原则核对本项合同约定。';

export function hasLaborContractLawReference(text: string): boolean {
  return laborContractLaw.test(text);
}

function hasBlockedCitation(text: string, contractType: ContractType): boolean {
  return hasLaborContractLawReference(text) || (contractType === 'tripartite' && legalCitation.test(text));
}

export function allowsReportStatute(statute: Statute, contractType: ContractType): boolean {
  return !hasBlockedCitation(`${statute.code}${statute.article}。${statute.text}`, contractType);
}

export function sanitizeReportText(
  text: string, contractType: ContractType, minimumLength = 1, fallback = generalBasis,
): string {
  if (!hasBlockedCitation(text, contractType)) return text;

  const cleaned = (text.match(sentences) ?? []).filter((part) => !hasBlockedCitation(part, contractType)).join('').trim();
  const length = cleaned.replace(/[\s\p{P}\p{S}]/gu, '').length;
  if (!length || hasBlockedCitation(cleaned, contractType)) return fallback;
  if (length >= minimumLength) return cleaned;
  return `${cleaned}${/[。！？!?；;.]$/u.test(cleaned) ? '' : '。'}${fallback}`;
}

type ReportFinding = Pick<RiskItem, 'title' | 'issue' | 'advice'> & Partial<Pick<RiskItem,
  'quote' | 'retrieval' | 'statute' | 'review' | 'challengeHistory' | 'negotiation' | 'confidence' | 'dimensionId' | 'quoteRange'
>> & { statuteId?: string | null };

export function sanitizeReviewFinding<T extends ReportFinding>(finding: T, contractType: ContractType): T {
  const { review, challengeHistory, negotiation } = finding;
  const cleaned = {
    ...finding,
    title: sanitizeReportText(finding.title, contractType, 4, '按合同公平性原则'),
    issue: sanitizeReportText(finding.issue, contractType, 10),
    advice: sanitizeReportText(finding.advice, contractType, 10),
  };
  if (review) cleaned.review = { ...review, reason: sanitizeReportText(review.reason, contractType, 16) };
  if (challengeHistory?.length) cleaned.challengeHistory = challengeHistory.map((entry) => ({
    ...entry, reply: sanitizeReportText(entry.reply, contractType, 16),
  }));
  if (negotiation) cleaned.negotiation = { ...negotiation, script: sanitizeReportText(negotiation.script, contractType) };
  return filterFindingStatutes(cleaned, contractType);
}

// Check both cached and incoming citations without rewriting restored contract text.
export function filterFindingStatutes<T extends ReportFinding>(finding: T, contractType: ContractType): T {
  const { statute, review } = finding;
  const cleaned = { ...finding };
  const riskText = `${cleaned.title} ${cleaned.issue} ${finding.quote ?? ''}`;
  const blocked = (entry: Statute | null | undefined) => entry
    && (finding.dimensionId === 'selfcheck' || !allowsReportStatute(entry, contractType) || !fitStatute(entry, riskText, contractType));
  const blockedStatute = blocked(statute);
  const blockedReviewStatute = blocked(review?.newStatute);
  if (blockedStatute) cleaned.statute = null;
  if (!cleaned.statute && 'statuteId' in cleaned) cleaned.statuteId = null;
  if (!cleaned.statute && cleaned.retrieval) {
    cleaned.retrieval = {
      ...cleaned.retrieval, selectedId: null,
      candidates: cleaned.retrieval.candidates?.map(candidate => ({ ...candidate, selected: false })),
    };
  }
  if (review && blockedReviewStatute) cleaned.review = { ...review, newStatute: null };
  if ((blockedStatute || blockedReviewStatute) && cleaned.confidence && cleaned.confidence !== 'low') {
    cleaned.confidence = normalizeRiskDraft({ ...cleaned, quoteRange: cleaned.quoteRange ?? null }).confidence;
  }
  return cleaned;
}
