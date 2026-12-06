import type { RiskItem, RiskLevel } from '@/lib/types';

type RiskWithLevel = Pick<RiskItem, 'level'>;
type RankedRisk = RiskWithLevel & Pick<RiskItem, 'issue'>;
type LocatedRisk = RankedRisk & Pick<RiskItem, 'title' | 'quoteRange' | 'requiredKeyword'>;

const LEVEL_PRIORITY: Record<RiskLevel, number> = { high: 3, medium: 2, info: 1 };
const QUOTE_OVERLAP_THRESHOLD = 0.85;
const CONCRETE_DETAILS = /第[一二三四五六七八九十百零\d]+[条款项]|[¥￥]\s*\d+(?:[.,]\d+)*|[零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟\d.]+\s*(?:万?元|工作日|天|日|个月|月|年|小时|[%％]|倍)/g;

function countConcreteDetails(issue: string): number {
  return new Set(issue.match(CONCRETE_DETAILS) ?? []).size;
}

export function compareRiskLevel(first: RiskWithLevel, second: RiskWithLevel): number {
  return LEVEL_PRIORITY[second.level] - LEVEL_PRIORITY[first.level];
}

export function compareRiskOrder(first: Pick<RiskItem, 'level' | 'quoteRange'>, second: Pick<RiskItem, 'level' | 'quoteRange'>): number {
  return compareRiskLevel(first, second)
    || (first.quoteRange?.start ?? Number.MAX_SAFE_INTEGER) - (second.quoteRange?.start ?? Number.MAX_SAFE_INTEGER);
}

export function compareRiskPriority(first: RankedRisk, second: RankedRisk): number {
  return compareRiskLevel(first, second)
    || countConcreteDetails(second.issue) - countConcreteDetails(first.issue)
    || second.issue.replace(/\s/g, '').length - first.issue.replace(/\s/g, '').length;
}

function hasHighQuoteOverlap(first: LocatedRisk['quoteRange'], second: LocatedRisk['quoteRange']): boolean {
  if (!first || !second) return false;
  const shared = Math.min(first.end, second.end) - Math.max(first.start, second.start);
  const shorter = Math.min(first.end - first.start, second.end - second.start);
  return shorter > 0 && shared / shorter > QUOTE_OVERLAP_THRESHOLD;
}

function normalizeIssueTitle(title: string): string {
  // Normalize presentation and common equivalents while retaining the parties, obligations and conditions.
  return title.normalize('NFKC').toLowerCase().trim()
    .replace(/^第[一二三四五六七八九十百零\d]+条/u, '')
    .replace(/[.,:](?!\d)|[\s。、;!?'"“”‘’「」《》()]/gu, '')
    .replace(/单方解约/gu, '单方解除')
    .replace(/(?:可|有权)?无责(?:解除|解约)|(?:不|无需)承担违约责任/gu, '免责')
    .replace(/(?:并且|且|而)(?=甲方|乙方|丙方|学校)/gu, '')
    .replace(/不明确|不清楚|不清晰|不清/gu, '不明');
}

export function summarizeRisks<T extends LocatedRisk>(risks: readonly T[]): T[] {
  const candidates = risks.map((risk, index) => ({ risk, index, issueTitle: normalizeIssueTitle(risk.title) }));
  type Candidate = (typeof candidates)[number];

  function compareCandidates(first: Candidate, second: Candidate): number {
    return compareRiskPriority(first.risk, second.risk) || first.index - second.index;
  }

  function isDuplicate(first: Candidate, second: Candidate): boolean {
    return first.issueTitle !== '' && first.issueTitle === second.issueTitle
      && hasHighQuoteOverlap(first.risk.quoteRange, second.risk.quoteRange);
  }

  const required = candidates.filter(({ risk }) => risk.requiredKeyword);
  const keptIndexes = new Set(required.map(({ index }) => index));
  // A required finding displaces an ordinary duplicate only if it has priority.
  let ordinary = candidates.filter((candidate) => !candidate.risk.requiredKeyword
    && !required.some((other) => isDuplicate(other, candidate) && compareCandidates(other, candidate) < 0));

  while (ordinary.length > 0) {
    const best = ordinary.reduce((first, second) => compareCandidates(first, second) < 0 ? first : second);
    keptIndexes.add(best.index);
    ordinary = ordinary.filter((candidate) => candidate !== best && !isDuplicate(best, candidate));
  }

  return risks.filter((_, index) => keptIndexes.has(index));
}
