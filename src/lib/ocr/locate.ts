import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import type { DocIndex, TextBlock } from '@/lib/types';

function paragraphRange(blocks: TextBlock[]) {
  const first = blocks[0];
  const last = blocks.at(-1);
  return first && last ? { start: first.charStart, end: last.charEnd } : null;
}

export function locatePhotoQuote(doc: DocIndex, quote: string) {
  const compactQuote = quote.replace(/\s+/g, '');
  if (!compactQuote) return null;

  const compactText = buildCompactMap(doc.fullText);
  const match = locateCompactQuote(compactText, compactQuote);
  if (match) {
    const first = compactText.compact.indexOf(compactQuote);
    if (compactText.compact.includes(compactQuote, first + 1)) return null;
    return paragraphRange(doc.blocks.filter(({ charStart, charEnd }) => charStart < match.end && charEnd > match.start));
  }

  // A surviving part of the quote can identify a paragraph when OCR differs from the quote.
  const normalizedQuote = compactQuote.normalize('NFKC');
  const anchorLength = Math.max(8, Math.floor(normalizedQuote.length / 2));
  if (normalizedQuote.length <= anchorLength) return null;
  const anchors = [normalizedQuote.slice(0, anchorLength), normalizedQuote.slice(-anchorLength)];
  const candidates = doc.blocks.filter(({ str }) => {
    const text = str.normalize('NFKC').replace(/\s+/g, '');
    return anchors.some((anchor) => text.includes(anchor));
  });
  return candidates.length === 1 ? paragraphRange(candidates) : null;
}
