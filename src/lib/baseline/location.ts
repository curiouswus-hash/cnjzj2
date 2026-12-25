import { articleLabel, pageLabel } from '@/lib/pdf/source-location';
import type { TextBlock } from '@/lib/types';
import type { BaselineClause, BaselineDiff } from './types';

type LocationOptions = {
  contractBlocks?: readonly TextBlock[];
  templateBlocks?: readonly TextBlock[];
  custom: boolean;
};

function clauseLocation(blocks: readonly TextBlock[], clause: Pick<BaselineClause, 'article' | 'quoteRange'>) {
  return [pageLabel(blocks, clause.quoteRange), articleLabel(clause.article)].filter(Boolean).join(' · ') || '未定位到原文';
}

export function describeBaselineDiffLocations(
  diff: BaselineDiff, { contractBlocks = [], templateBlocks = [] }: LocationOptions,
) {
  return {
    contract: diff.userClause ? clauseLocation(contractBlocks, diff.userClause) : '无此约定',
    baseline: diff.baselineClause ? clauseLocation(templateBlocks, diff.baselineClause) : '',
  };
}
