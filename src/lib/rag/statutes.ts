import records from '@/data/statutes.json';
import type { ContractType, Statute } from '@/lib/types';

type StatuteRecord = Statute & { tags: string[] };

const STATUTES = records as StatuteRecord[];

function scoreStatute(statute: StatuteRecord, keywords: string[]): number {
  const fields = [statute.article, ...statute.tags];
  return keywords.reduce((score, keyword) => {
    if (fields.includes(keyword)) return score + 2;
    return score + Number(fields.some((field) => keyword.includes(field)));
  }, 0);
}

export function searchStatutes(query: string, contractType: ContractType, topK = 4): Statute[] {
  const pool = STATUTES.filter((statute) => statute.scope.includes(contractType));
  const keywords = query.match(/\S+/gu) ?? [];

  return pool
    .map((statute) => ({ statute, score: scoreStatute(statute, keywords) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, topK))
    .map(({ statute: { code, article, text, scope } }) => ({ code, article, text, scope: [...scope] }));
}
