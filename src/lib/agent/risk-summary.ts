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

function quoteOverlap(first: LocatedRisk['quoteRange'], second: LocatedRisk['quoteRange']): number {
  if (!first || !second) return 0;
  const shared = Math.min(first.end, second.end) - Math.max(first.start, second.start);
  const shorter = Math.min(first.end - first.start, second.end - second.start);
  return shorter > 0 ? Math.max(0, shared) / shorter : 0;
}

function issueBigrams(issue: string): Set<string> {
  const text = issue.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
  const pairs = new Set<string>();
  let previous = '';
  for (const char of text) {
    if (previous) pairs.add(previous + char);
    previous = char;
  }
  return pairs;
}

function similarIssues(first: Set<string>, second: Set<string>): boolean {
  if (!first.size || !second.size) return false;
  let shared = 0;
  for (const pair of first) if (second.has(pair)) shared++;
  return shared / (first.size + second.size - shared) >= 0.6;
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

export function summarizeRisks<T extends LocatedRisk>(
  risks: readonly T[], titleForComparison: (risk: T) => string = (risk) => risk.title,
): T[] {
  const candidates = risks.map((risk, index) => {
    const title = titleForComparison(risk);
    const issueTitle = normalizeIssueTitle(title);
    const titleNumbers = issueTitle.match(/\d+/gu)?.join('|');
    const issueDetails = risk.issue.normalize('NFKC').replace(/\s/gu, '').match(CONCRETE_DETAILS)?.sort().join('|');
    // Pending findings use the issue as their title. Their shared verification note can inflate similarity.
    const pairs = title !== risk.title && title === risk.issue ? null : issueBigrams(risk.issue);
    return { risk, index, issueTitle, titleNumbers, issueDetails, pairs };
  });
  type Candidate = (typeof candidates)[number];

  function compareCandidates(first: Candidate, second: Candidate): number {
    return compareRiskPriority(first.risk, second.risk) || first.index - second.index;
  }

  function isDuplicate(best: Candidate, candidate: Candidate): boolean {
    const overlap = quoteOverlap(best.risk.quoteRange, candidate.risk.quoteRange);
    if (best.issueTitle === candidate.issueTitle) {
      // Keep mandatory hits and the original strict overlap threshold for matching titles.
      return !candidate.risk.requiredKeyword && best.issueTitle !== '' && overlap > QUOTE_OVERLAP_THRESHOLD;
    }
    if (overlap <= 0.6 || !best.pairs || !candidate.pairs) return false;
    // Only a finding covering the same mandatory keyword can replace a mandatory hit.
    if (candidate.risk.requiredKeyword && best.risk.requiredKeyword !== candidate.risk.requiredKeyword) return false;
    // Different numbered terms may share the same generic issue description.
    if (best.titleNumbers && candidate.titleNumbers && best.titleNumbers !== candidate.titleNumbers) return false;
    if (best.issueDetails && candidate.issueDetails && best.issueDetails !== candidate.issueDetails) return false;
    return similarIssues(best.pairs, candidate.pairs);
  }

  const kept: Candidate[] = [];
  for (const candidate of candidates.sort(compareCandidates)) {
    if (!kept.some((best) => isDuplicate(best, candidate))) kept.push(candidate);
  }
  return kept.sort((a, b) => a.index - b.index).map(({ risk }) => risk);
}
