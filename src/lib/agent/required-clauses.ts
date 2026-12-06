import type { ContractType, RiskItem } from '@/lib/types';
import type { ReviewDimensionName } from './plan-rules';

const requiredClauses = {
  tripartite: [
    { keyword: '违约金', dimensionName: '服务期与违约金' },
    { keyword: '服务期', dimensionName: '服务期与违约金' },
    { keyword: '试用期', dimensionName: '岗位薪酬与试用期' },
    { keyword: '单方解除', dimensionName: '解除权与条件' },
    { keyword: '竞业', dimensionName: '竞业限制与保密' },
    { keyword: '保密', dimensionName: '竞业限制与保密' },
  ],
  internship: [
    { keyword: '报酬', dimensionName: '报酬与工时' },
    { keyword: '工时', dimensionName: '报酬与工时' },
    { keyword: '人身意外', dimensionName: '安全与保险' },
    { keyword: '成果归属', dimensionName: '成果与知识产权归属' },
    { keyword: '保密', dimensionName: '保密与竞业' },
    { keyword: '竞业', dimensionName: '保密与竞业' },
  ],
  lease: [
    { keyword: '押金', dimensionName: '押金与退还' },
    { keyword: '租金调整', dimensionName: '租金与调整机制' },
    { keyword: '维修', dimensionName: '维修与费用分担' },
    { keyword: '提前解约', dimensionName: '提前解约与违约责任' },
  ],
} satisfies { [Type in ContractType]: readonly { keyword: string; dimensionName: ReviewDimensionName<Type> }[] };

export function findRequiredClauses(fullText: string, contractType: ContractType) {
  const text = fullText.replace(/\s+/g, '');
  return requiredClauses[contractType].filter(({ keyword }) => text.includes(keyword));
}

const unilateralTermination = /单方(?:面)?解约|单方面解除|解除权不对等|(?:甲方|乙方|单位|毕业生)(?:因[^。；，\n]{1,12})?(?:可以?|有权)[^。；，\n]{0,20}(?:解除|解约)/u;

export function resolveRequiredKeyword(
  risk: Pick<RiskItem, 'requiredKeyword' | 'quote' | 'title' | 'issue'>,
  keywords: readonly string[],
): string | undefined {
  const quote = risk.quote.replace(/\s+/g, '');
  const title = risk.title.replace(/\s+/g, '');
  const issue = risk.issue.replace(/\s+/g, '');
  const supported = keywords.filter((keyword) => quote.includes(keyword) && (
    title.includes(keyword) || issue.includes(keyword)
    || (keyword === '单方解除' && unilateralTermination.test(`${title}\n${issue}`))
  ));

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
