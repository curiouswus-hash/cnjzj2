import type { RiskItem, RiskLevel } from '@/lib/types';

type RankedRisk = Pick<RiskItem, 'level' | 'issue'>;
type LocatedRisk = RankedRisk & Pick<RiskItem, 'title' | 'quoteRange'>;

const LEVEL_PRIORITY: Record<RiskLevel, number> = { high: 3, medium: 2, info: 1 };
const QUOTE_OVERLAP_THRESHOLD = 0.85;
const CONCRETE_DETAILS = /第[一二三四五六七八九十百零\d]+[条款项]|[¥￥]\s*\d+(?:[.,]\d+)*|[零一二三四五六七八九十百千万两壹贰叁肆伍陆柒捌玖拾佰仟\d.]+\s*(?:万?元|工作日|天|日|个月|月|年|小时|[%％]|倍)/g;

function countConcreteDetails(issue: string): number {
  return new Set(issue.match(CONCRETE_DETAILS) ?? []).size;
}

export function compareRiskPriority(first: RankedRisk, second: RankedRisk): number {
  return LEVEL_PRIORITY[second.level] - LEVEL_PRIORITY[first.level]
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
  const kept: T[] = [];
  for (const candidate of [...risks].sort(compareRiskPriority)) {
    const issueTitle = normalizeIssueTitle(candidate.title);
    if (issueTitle && kept.some(({ title, quoteRange }) => (
      hasHighQuoteOverlap(quoteRange, candidate.quoteRange) && normalizeIssueTitle(title) === issueTitle
    ))) continue;
    kept.push(candidate);
    if (kept.length === 8) break;
  }
  return kept;
}
