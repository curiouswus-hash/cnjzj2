import records from '@/data/statutes.json';
import type { ContractType, Statute } from '@/lib/types';

type StatuteMatch = Statute & { id: string };
type StatuteRecord = StatuteMatch & { tags: string[] };

const STATUTES = records as StatuteRecord[];
const statutesById = new Map(STATUTES.map((statute) => [statute.id, statute]));

export function getStatuteId({ code, article }: Pick<Statute, 'code' | 'article'>): string {
  return `${code} ${article}`;
}

function toStatuteMatch({ id, code, article, text, scope }: StatuteRecord): StatuteMatch {
  return { id, code, article, text, scope: [...scope] };
}

export function findStatuteById(id: string, contractType: ContractType): StatuteMatch | null {
  const record = statutesById.get(id) ?? STATUTES.find(
    (statute) => statute.scope.includes(contractType) && getStatuteId(statute) === id,
  );
  return record?.scope.includes(contractType) ? toStatuteMatch(record) : null;
}

function scoreStatute(statute: StatuteRecord, keywords: string[]): number {
  const fields = [statute.article, ...statute.tags];
  return keywords.reduce((score, keyword) => {
    if (fields.includes(keyword)) return score + 2;
    return score + Number(fields.some((field) => keyword.includes(field)));
  }, 0);
}

export function searchStatutes(query: string, contractType: ContractType, topK = 4): StatuteMatch[] {
  const pool = STATUTES.filter((statute) => statute.scope.includes(contractType));
  const keywords = query.match(/\S+/gu) ?? [];

  return pool
    .map((statute) => ({ statute, score: scoreStatute(statute, keywords) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, topK))
    .map(({ statute }) => toStatuteMatch(statute));
}

type IndexedStatute = {
  statute: StatuteRecord;
  phrases: string[];
  frequencies: Map<string, number>;
  length: number;
};

const segmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
const tagWeight = 3;
const k1 = 1.2;
const b = 0.75;
let presearchIndex: IndexedStatute[] | undefined;

function tokenize(text: string): string[] {
  return [...segmenter.segment(text)]
    .filter(({ segment, isWordLike }) => isWordLike && segment.length > 1)
    .map(({ segment }) => segment);
}

function indexStatute(statute: StatuteRecord): IndexedStatute {
  const phrases = [statute.article, ...statute.tags];
  const bodyTerms = tokenize(statute.text);
  const phraseTerms = phrases.flatMap((phrase) => [...new Set([phrase, ...tokenize(phrase)])]);
  const frequencies = new Map<string, number>();
  for (const term of bodyTerms) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
  for (const term of phraseTerms) frequencies.set(term, (frequencies.get(term) ?? 0) + tagWeight);
  return { statute, phrases, frequencies, length: bodyTerms.length + phraseTerms.length * tagWeight };
}

export function presearchStatutes(query: string, contractType: ContractType, topK: number): StatuteMatch[] {
  if (topK <= 0 || !query.trim()) return [];
  const pool = (presearchIndex ??= STATUTES.map(indexStatute))
    .filter(({ statute }) => statute.scope.includes(contractType));
  if (pool.length === 0) return [];

  const terms = new Set(tokenize(query));
  // Keep complete tags when word segmentation splits a legal phrase such as 违约金.
  for (const { phrases } of pool) {
    for (const phrase of phrases) {
      if (query.includes(phrase)) terms.add(phrase);
    }
  }

  const averageLength = pool.reduce((total, document) => total + document.length, 0) / pool.length;
  const termWeights = [...terms].map((term) => {
    const documentFrequency = pool.filter(({ frequencies }) => frequencies.has(term)).length;
    const idf = Math.log1p((pool.length - documentFrequency + 0.5) / (documentFrequency + 0.5));
    return { term, idf };
  });

  return pool
    .map(({ statute, frequencies, length }) => {
      const normalization = k1 * (1 - b + b * length / averageLength);
      const score = termWeights.reduce((total, { term, idf }) => {
        const frequency = frequencies.get(term) ?? 0;
        return total + idf * (frequency * (k1 + 1)) / (frequency + normalization);
      }, 0);
      return { statute, score };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map(({ statute }) => toStatuteMatch(statute));
}
