import type { TextBlock } from '@/lib/types';

type Range = { start: number; end: number };
type PageBlock = Pick<TextBlock, 'page' | 'charStart' | 'charEnd'>;

export function pageLabel(blocks: readonly PageBlock[], range?: Range) {
  if (!range || range.end <= range.start) return '';
  const pageAt = (offset: number) => blocks.find(b => b.charStart <= offset && offset < b.charEnd)?.page;
  const first = pageAt(range.start);
  const last = pageAt(range.end - 1);
  if (!first || !last || last < first) return '';
  return first === last ? `第 ${first} 页` : `第 ${first}–${last} 页`;
}

export function articleLabel(article: string) {
  const numbered = /^第(.+)条$/u.exec(article);
  if (!/\d/u.test(article)) return numbered ? article : `第${article}项`;
  return numbered ? `第 ${numbered[1]} 条` : `第 ${article} 项`;
}
