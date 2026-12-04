import { z } from 'zod';

const blockSchema = z.object({
  text: z.string().trim().min(1),
  x: z.number().min(0).lt(1),
  y: z.number().min(0).lt(1),
  w: z.number().positive().max(1),
  h: z.number().positive().max(1),
});

export const ocrResultSchema = z.object({ blocks: z.array(blockSchema) });
export type OcrBlock = z.infer<typeof blockSchema>;

const maxBlocks = 60;

export function fitOcrBlocks(blocks: OcrBlock[]): OcrBlock[] {
  const result: OcrBlock[] = [];
  for (const [index, block] of blocks.entries()) {
    const { x, y } = block;
    const w = Math.min(block.w, 1 - x);
    const h = Math.min(block.h, 1 - y);
    // Group adjacent blocks in reading order and retain all of their text.
    const slot = Math.floor(index * Math.min(blocks.length, maxBlocks) / blocks.length);
    const previous = result[slot];
    if (!previous) {
      result.push({ ...block, w, h });
      continue;
    }
    const left = Math.min(previous.x, x);
    const top = Math.min(previous.y, y);
    result[slot] = {
      text: `${previous.text}\n${block.text}`,
      x: left,
      y: top,
      w: Math.max(previous.x + previous.w, x + w) - left,
      h: Math.max(previous.y + previous.h, y + h) - top,
    };
  }
  return result;
}
