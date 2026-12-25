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

export const ocrPageSchema = z.object({
  kind: z.enum(['cover', 'front', 'terms', 'body', 'attachment', 'signature', 'unknown']).optional(),
  number: z.int().positive().nullable().optional(),
  section: z.string().trim().max(40).nullable().optional(),
  continuesPrevious: z.boolean().optional(),
});
export type OcrPageMeta = z.infer<typeof ocrPageSchema>;

const maxBlocks = 60;

function normalizeBlock(value: unknown): OcrBlock | null {
  if (!value || typeof value !== 'object') return null;
  const { text, x, y, w, h } = value as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim()) return null;
  const numeric = (n: unknown) => typeof n === 'number' || (typeof n === 'string' && n.trim()) ? Number(n) : NaN;
  const coords = [numeric(x), numeric(y), numeric(w), numeric(h)] as const;
  if (!coords.every(Number.isFinite)) return null;
  const [originX, originY, width, height] = coords;
  const left = Math.max(0, Math.min(0.99, originX));
  const top = Math.max(0, Math.min(0.99, originY));
  return {
    text: text.trim(), x: left, y: top,
    w: Math.min(1 - left, Math.max(0.01, width)),
    h: Math.min(1 - top, Math.max(0.01, height)),
  };
}

export function parseOcrContent(content: string): OcrBlock[] {
  return parseOcrPage(content).blocks;
}

export function parseOcrPage(content: string): { blocks: OcrBlock[]; page?: OcrPageMeta } {
  const source = content.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    // Some vision models add prose even in JSON mode.
    const start = source.indexOf('{');
    const end = source.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('Invalid OCR response');
    value = JSON.parse(source.slice(start, end + 1));
  }
  const blocks = parseBlocks(value);
  const parsed = ocrPageSchema.safeParse((value as { page?: unknown })?.page);
  if (!parsed.success) return { blocks };
  const fields = Object.entries(parsed.data).filter(([, field]) => field != null && field !== '');
  return fields.length ? { blocks, page: Object.fromEntries(fields) } : { blocks };
}

function parseBlocks(value: unknown): OcrBlock[] {
  const result = value as { blocks?: unknown; text?: unknown } | null;
  if (Array.isArray(result?.blocks)) {
    return result.blocks.map(normalizeBlock).filter((block): block is OcrBlock => block !== null);
  }
  const text = typeof value === 'string' ? value : result?.text;
  if (typeof text === 'string') {
    return text.trim() ? [{ text: text.trim(), x: 0.05, y: 0.05, w: 0.9, h: 0.9 }] : [];
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid OCR response');
  return [];
}

export function fitOcrBlocks(blocks: OcrBlock[]): OcrBlock[] {
  const result: OcrBlock[] = [];
  const valid = blocks.map(normalizeBlock).filter((block): block is OcrBlock => block !== null);
  for (const [index, block] of valid.entries()) {
    const { x, y, w, h } = block;
    // Group adjacent blocks in reading order and retain all of their text.
    const slot = Math.floor(index * Math.min(valid.length, maxBlocks) / valid.length);
    const previous = result[slot];
    if (!previous) {
      result.push(block);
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
