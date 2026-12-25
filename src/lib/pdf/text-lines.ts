import type { TextBlock } from '@/lib/types';

export type TextLine = { page: number; blocks: TextBlock[] };

const LINE_TOLERANCE = 0.45;
const SPACE_GAP = 0.3;

function centerY(block: TextBlock) {
  return block.rect.y + block.rect.h / 2;
}

/** 同一行内两块水平间隙明显时补一个空格（中文逐字块间隙为 0，不会补）。 */
export function needsLineSpace(prev: TextBlock, next: TextBlock): boolean {
  const gap = next.rect.x - (prev.rect.x + prev.rect.w);
  return gap > Math.max(prev.rect.h, next.rect.h, 1) * SPACE_GAP;
}

function dropOverlaps(blocks: TextBlock[]) {
  const kept: TextBlock[] = [];
  for (const block of blocks) {
    const h = Math.max(block.rect.h, 1);
    const duplicate = kept.some(prev => prev.str === block.str
      && Math.abs(prev.rect.x - block.rect.x) <= 0.25 * h && Math.abs(prev.rect.y - block.rect.y) <= 0.25 * h);
    if (!duplicate) kept.push(block);
  }
  return kept;
}

const DIVIDER_GAP = 4;
export function needsLineDivider(prev: TextBlock, next: TextBlock): boolean {
  const gap = next.rect.x - (prev.rect.x + prev.rect.w);
  return gap > Math.max(prev.rect.h, next.rect.h, 1) * DIVIDER_GAP;
}

/** 按页、垂直中心与水平位置把逐字/逐词块合并为视觉行；不改动输入数组。 */
export function groupTextBlocksByLines(blocks: readonly TextBlock[]): TextLine[] {
  const sorted = blocks
    .filter(block => block.str.trim())
    .sort((a, b) => a.page - b.page || centerY(a) - centerY(b) || a.rect.x - b.rect.x);
  const lines: { page: number; cy: number; h: number; blocks: TextBlock[] }[] = [];
  for (const block of sorted) {
    const cy = centerY(block);
    const h = Math.max(block.rect.h, 1);
    const last = lines[lines.length - 1];
    if (last && last.page === block.page && Math.abs(last.cy - cy) <= LINE_TOLERANCE * Math.max(last.h, h)) {
      last.cy = (last.cy * last.blocks.length + cy) / (last.blocks.length + 1);
      last.h = Math.max(last.h, h);
      last.blocks.push(block);
    } else {
      lines.push({ page: block.page, cy, h, blocks: [block] });
    }
  }
  return lines.map(line => ({ page: line.page, blocks: dropOverlaps([...line.blocks].sort((a, b) => a.rect.x - b.rect.x)) }));
}
