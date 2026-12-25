import type { ContractType } from '@/lib/types';

export type BaselineClause = {
  id: string;
  order: number;
  article: string;
  title: string;
  text: string;
  quoteRange?: ContractClause['quoteRange'];
};

export type Baseline = {
  id: string;
  name: string;
  version: string;
  source: string;
  contractType: ContractType;
  clauses: BaselineClause[];
};

export type ContractClause = {
  article: string;
  section: 'main' | 'remarks';
  quote: string;
  quoteRange: { start: number; end: number };
};

export type DiffSegment = { type: 'same' | 'added' | 'removed'; text: string };

export type BaselineDiff = {
  id: string;
  type: 'added' | 'modified' | 'missing';
  direction: 'more_burden' | 'less_burden' | 'neutral';
  confidence: 'high' | 'medium';
  title: string;
  reason: string;
  baselineClause?: Pick<BaselineClause, 'id' | 'article' | 'text' | 'quoteRange'>;
  userClause?: Omit<ContractClause, 'section'>;
  segments: DiffSegment[];
};

export type BaselineSummary = {
  baselineName: string;
  baselineVersion: string;
  baselineSource: string;
  added: number;
  modified: number;
  missing: number;
  moreBurden: number;
  lessBurden: number;
  neutral: number;
};

export type BaselineResult = {
  baseline: Omit<Baseline, 'clauses'>;
  summary: BaselineSummary;
  diffs: BaselineDiff[];
};
