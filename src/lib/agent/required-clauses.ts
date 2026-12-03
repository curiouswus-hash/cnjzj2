import type { ContractType, RiskItem } from '@/lib/types';

const requiredClauses: Record<ContractType, readonly { keyword: string; dimensionName: string }[]> = {
  tripartite: [
    { keyword: '违约金', dimensionName: '违约金与服务期' },
    { keyword: '服务期', dimensionName: '违约金与服务期' },
    { keyword: '试用期', dimensionName: '违约金与服务期' },
    { keyword: '单方解除', dimensionName: '解除与争议' },
  ],
  internship: [
    { keyword: '报酬', dimensionName: '报酬与工时' },
    { keyword: '工时', dimensionName: '报酬与工时' },
    { keyword: '人身意外', dimensionName: '安全与保险' },
    { keyword: '成果归属', dimensionName: '成果归属与保密' },
  ],
  lease: [
    { keyword: '押金', dimensionName: '押金与退还' },
    { keyword: '租金调整', dimensionName: '租金与调整' },
    { keyword: '维修', dimensionName: '维修责任' },
    { keyword: '提前解约', dimensionName: '提前解约与违约' },
  ],
};

export function findRequiredClauses(fullText: string, contractType: ContractType) {
  const text = fullText.replace(/\s+/g, '');
  return requiredClauses[contractType].filter(({ keyword }) => text.includes(keyword));
}

export function resolveRequiredKeyword(
  risk: Pick<RiskItem, 'requiredKeyword' | 'quote' | 'title' | 'issue'>,
  keywords: readonly string[],
): string | undefined {
  const quote = risk.quote.replace(/\s+/g, '');
  const title = risk.title.replace(/\s+/g, '');
  const issue = risk.issue.replace(/\s+/g, '');
  const supported = keywords.filter((keyword) => quote.includes(keyword) && (title.includes(keyword) || issue.includes(keyword)));

  if (risk.requiredKeyword && supported.includes(risk.requiredKeyword)) return risk.requiredKeyword;
  return supported.length === 1 ? supported[0] : undefined;
}

export function findUnreviewedKeywords(
  keywords: readonly string[],
  risks: readonly Pick<RiskItem, 'requiredKeyword' | 'quoteRange'>[],
  checkedKeywords: ReadonlySet<string>,
): string[] {
  const covered = new Set(risks.filter(({ quoteRange }) => quoteRange !== null).map(({ requiredKeyword }) => requiredKeyword));
  return keywords.filter((keyword) => !covered.has(keyword) && !checkedKeywords.has(keyword));
}

export function findMissingKeywords(unreviewedKeywords: string[], riskCount: number, checked: boolean): string[] {
  return riskCount > 0 || checked ? [] : unreviewedKeywords;
}
