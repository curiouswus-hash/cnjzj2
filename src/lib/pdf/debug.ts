import type { DocIndex } from '@/lib/types';

export function dumpBlocks(doc: DocIndex, n = 20) {
  console.table(doc.blocks.slice(0, Math.max(0, n)).map(({ str, page, rect }) => ({
    str,
    page,
    x: rect.x,
    y: rect.y,
    w: rect.w,
    h: rect.h,
    fontH: rect.h,
  })));
}
