import type { TextBlock } from '@/lib/types';

export function reviewPageStarts(blocks: readonly Pick<TextBlock, 'page' | 'charStart'>[]): number[] {
  const firstOffsets = new Map<number, number>();
  for (const { page, charStart } of blocks) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(charStart) || charStart < 0) continue;
    const firstOffset = firstOffsets.get(page);
    if (firstOffset === undefined || charStart < firstOffset) firstOffsets.set(page, charStart);
  }

  const pages = [...firstOffsets.keys()].sort((first, second) => first - second);
  const offsets = pages.slice(1).map((page) => firstOffsets.get(page)!).filter((offset) => offset > 0);
  return [...new Set(offsets)].sort((first, second) => first - second);
}

export function buildCompactMap(text: string): { compact: string; map: number[] } {
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c && !/[\s\p{White_Space}]/u.test(c)) {
      compact += c;
      map.push(i);
    }
  }
  return { compact, map };
}

export function locateCompactQuote(
  { compact, map }: ReturnType<typeof buildCompactMap>,
  compactQuote: string,
): { start: number; end: number } | null {
  if (!compactQuote) return null;
  const index = compact.indexOf(compactQuote);
  if (index < 0) return null;
  return { start: map[index]!, end: map[index + compactQuote.length - 1]! + 1 };
}
