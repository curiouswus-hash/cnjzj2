import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import type { DocIndex, PhotoLocation, PhotoRegion, PhotoReviewFile, RiskItem, TextBlock } from '@/lib/types';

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

export function getPhotoLocation(
  file: PhotoReviewFile,
  blocks: TextBlock[],
  range: RiskItem['quoteRange'],
): PhotoLocation | undefined {
  if (!range) return;
  const matches = blocks.filter(({ charStart, charEnd }) => charStart < range.end && charEnd > range.start)
    .sort((a, b) => a.page - b.page || a.rect.y - b.rect.y);
  const regions: PhotoRegion[] = [];
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  for (const { page, rect } of matches) {
    const image = page === 1 ? file.image : file.image.additionalPages?.[page - 2];
    if (!image || image.height <= 0) continue;
    const top = clamp(rect.y / image.height);
    const bottom = clamp((rect.y + rect.h) / image.height);
    const last = regions.at(-1);
    // 归一化坐标相减时允许浮点误差，恰好相隔 3% 页高也合并。
    if (last?.approxPage === page && top - last.bottom <= 0.03 + Number.EPSILON) {
      last.bottom = Math.max(last.bottom, bottom);
      last.percent = (last.top + last.bottom) / 2;
    } else {
      regions.push({
        approxPage: page, approxSourcePage: file.image.sourcePages?.[page - 1] ?? page,
        top, bottom, percent: (top + bottom) / 2,
      });
    }
  }
  return locationFromRegions(regions);
}

function locationFromRegions(regions: PhotoRegion[]): PhotoLocation | undefined {
  const first = regions[0];
  if (!first) return;
  return {
    approxPage: first.approxPage, approxSourcePage: first.approxSourcePage,
    approxPercent: first.percent, regions,
  };
}

export function riskPhotoFields(location?: PhotoLocation) {
  if (!location) return;
  const { regions, ...summary } = location;
  return { ...summary, approxRegions: regions };
}

export function photoRegions(location?: PhotoLocation): PhotoRegion[] {
  if (!location) return [];
  if (location.regions?.length) return location.regions;
  const { approxPage, approxSourcePage, approxPercent: percent } = location;
  const top = Math.max(0, percent - 0.02);
  return [{ approxPage, approxSourcePage, top, bottom: Math.min(1, top + 0.04), percent }];
}

export function savedPhotoLocation({ approxRegions, approxPage, approxSourcePage, approxPercent }: RiskItem) {
  if (approxRegions?.length) return locationFromRegions(approxRegions);
  if (approxPage === undefined || approxPercent === undefined) return;
  return locationFromRegions(photoRegions({ approxPage, approxSourcePage, approxPercent }));
}

export const unlocatedPhotoHighReason = '引文在照片文字中出现多次或无法唯一定位，请对照原图核对。';

export function markUnlocatablePhotoHigh<T extends RiskItem>(risk: T, isPhoto: boolean): T {
  if (!isPhoto || risk.level !== 'high' || savedPhotoLocation(risk)) return risk;
  if (risk.verification?.status === 'pending') return risk;
  return { ...risk, verification: { ...(risk.verification ?? {}), status: 'pending', reason: unlocatedPhotoHighReason }, confidence: 'low' };
}

const closingBracket = new Map(Object.entries({
  '（': '）', '(': ')', '【': '】', '[': ']', '《': '》', '「': '」', '『': '』', '“': '”', '‘': '’',
}));
const itemLabel = /^(\d{1,3}[.．、)）](?!\d)|[（(][一二三四五六七八九十百\d]+[）)]|[一二三四五六七八九十]+、|[①-⑳])/u;

/** 只缩小照片定位与滚动的范围，文字高亮仍使用整段引文。 */
export function focusQuoteRange(quote: string, range: RiskItem['quoteRange']): RiskItem['quoteRange'] {
  if (!range || !Number.isSafeInteger(range.start) || range.start < 0 || range.end - range.start !== quote.length) return range;
  const text = quote.trim();
  if (text.length < 16) return range;
  const base = range.start + quote.length - quote.trimStart().length;
  const cuts = [0];
  const brackets: string[] = [];
  let canStartItem = true;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (canStartItem && !/\s/u.test(char)) {
      canStartItem = false;
      // 编号中的句点属于编号，不能把「4.」与后面的内容分开。
      const label = text.slice(i).match(itemLabel)?.[1];
      if (label) {
        if (i > cuts.at(-1)!) cuts.push(i);
        i += label.length - 1;
        continue;
      }
    }
    const closing = closingBracket.get(char);
    if (closing) brackets.push(closing);
    else if (char === brackets.at(-1)) brackets.pop();
    else if (!brackets.length) {
      const dot = char === '.' && !(/\d/u.test(text[i - 1] ?? '') && /\d/u.test(text[i + 1] ?? ''));
      if (dot || /[。！？!?；;\n]/u.test(char)) {
        if (i + 1 < text.length) cuts.push(i + 1);
        canStartItem = true;
      } else if (/[：:]/u.test(char)) canStartItem = true;
    }
  }
  if (cuts.length === 1) return range;
  let end = text.length;
  for (const start of cuts.reverse()) {
    const raw = text.slice(start, end);
    end = start;
    const segment = raw.trim();
    const body = segment.replace(itemLabel, '').trim();
    if (body.length < 4 || !/[\p{L}\p{N}]/u.test(body) || /[：:]$/u.test(body)
      || (body.length <= 12 && /^[（(][^）)]*[）)][。！？!?；;.]?$/u.test(body))) continue;
    const offset = base + start + raw.length - raw.trimStart().length;
    return { start: offset, end: offset + segment.length };
  }
  return range;
}
