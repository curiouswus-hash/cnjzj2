import records from '@/data/statutes.json';
import type { ContractType, Statute } from '@/lib/types';

const laborStatute = /劳动合同法|劳动法|劳动争议|调解仲裁|社会保险法|工伤保险/;
const citation = ({ code, article }: Pick<Statute, 'code' | 'article'>) => `${code} ${article}`;
// Search results and cached citations omit tags. Keep them out of model payloads.
const tagsByCitation = new Map(records.map(row => [citation(row), row.tags]));

export function isLaborStatute(statute: Pick<Statute, 'code'>): boolean {
  return laborStatute.test(statute.code);
}

export function isStatuteAllowed(statute: Statute, contractType: ContractType): boolean {
  // The review UI currently accepts only non-labor contracts.
  const type: string = contractType;
  return statute.scope.includes(contractType) && (type === 'labor' || !isLaborStatute(statute));
}

export function statuteRelevance(statute: Statute, text: string): { matched: string[]; score: number } {
  const compact = text.normalize('NFKC').replace(/\s/gu, '');
  const tags = statute.tags ?? tagsByCitation.get(citation(statute)) ?? [];
  const matched = tags.filter(tag => tag.length >= 2 && compact.includes(tag));
  return { matched, score: matched.length };
}

export function fitStatute<T extends Statute>(statute: T | null | undefined, riskText: string, contractType: ContractType): T | null {
  if (!statute || !isStatuteAllowed(statute, contractType)) return null;
  return statuteRelevance(statute, riskText).score > 0 ? statute : null;
}
