import { buildCompactMap } from '@/lib/pdf/quote-match';
import type { RiskItem } from '@/lib/types';

type QuoteRange = NonNullable<RiskItem['quoteRange']>;
type Marker = { start: number; end: number; item: boolean };

const maxQuoteLength = 300;
const whitespace = /[\s\p{White_Space}]/u;
const chineseNumber = '[零〇一二三四五六七八九十百千万0-9]+';
const itemLabel = String.raw`[（(]${chineseNumber}[）)]|\d+[.．、)）](?!\d)|[一二三四五六七八九十]+、|[①②③④⑤⑥⑦⑧⑨⑩]|[□☑]`;
const clauseLabel = String.raw`第${chineseNumber}[条款项]|\d+(?:[.．]\d+)+|附件[一二三四五六七八九十0-9]+`;
const sourceMarker = new RegExp(String.raw`(?:^|(?<=[\r\n：:；;。！？!?]))[^\S\r\n]*(?:(${clauseLabel})|(${itemLabel}))`, 'gu');
const paragraphBreak = /\r?\n[^\S\r\n]*\r?\n/gu;
const heading = /^[^\S\r\n]*(?:说明|承诺书|签字页|[\p{Script=Han}]{0,26}(?:合同|协议|划分表|责任书)|甲方|乙方|第[零〇一二三四五六七八九十百千万0-9]+条[\p{Script=Han}]{1,16}|附件[一二三四五六七八九十0-9]+)[^\S\r\n]*(?=\r?$)/gmu;
const nearbyListIntro = /(?:[：:]|(?:下列|以下|如下)(?:行为|情形|事项|条件|措施)[。．.]?)[^\S\r\n]*(?:\r?\n[^\S\r\n]*\d+[^\S\r\n]*)?[\s\p{White_Space}]*$/u;
const trailingNote = /^[\s\p{White_Space}]*[（(](?:如有|均|仅|不含|包括|以下简称|以[^）)]{1,25}为准)[^（）()]{0,80}[）)]/u;
const firstListLabel = /^(?:[（(][1一][）)]|1[.．、)）]|一、|①)$/u;
const closingBracket = new Map(Object.entries({ '（': '）', '(': ')', '【': '】', '[': ']', '《': '》', '「': '」', '『': '』', '“': '”', '‘': '’' }));

export function buildDiscoveryQuoteSource(text: string) {
  const markers: Marker[] = [...text.matchAll(sourceMarker)].map(({ 0: source, 2: item, index }) => ({
    start: index + source.length - source.trimStart().length,
    end: index + source.length,
    item: Boolean(item),
  }));
  const boundaries = new Set([0, text.length, ...markers.map(({ start }) => start)]);
  for (const { 0: match, index } of text.matchAll(paragraphBreak)) boundaries.add(index + match.length);
  for (const { 0: match, index } of text.matchAll(heading)) {
    boundaries.add(index);
    boundaries.add(index + match.length);
  }

  const brackets: string[] = [];
  let markerIndex = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (markers[markerIndex]?.start === index) {
      brackets.length = 0;
      index = markers[markerIndex]!.end - 1;
      markerIndex++;
      continue;
    }
    const closing = closingBracket.get(character);
    if (closing) brackets.push(closing);
    else if (character === brackets.at(-1)) brackets.pop();
    else if (!brackets.length && (/[。！？!?]/u.test(character)
      || (character === '.' && !/\d/u.test(text[index + 1] ?? '')))) boundaries.add(index + 1);
  }
  return { text, ...buildCompactMap(text), markers, boundaries: [...boundaries].sort((a, b) => a - b) };
}

function lowerBound(offsets: readonly number[], offset: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (offsets[middle]! < offset) low = middle + 1;
    else high = middle;
  }
  return low;
}

function trimRange(text: string, { start, end }: QuoteRange): QuoteRange {
  while (start < end && whitespace.test(text[start]!)) start++;
  while (end > start && whitespace.test(text[end - 1]!)) end--;
  return { start, end };
}

type QuoteSource = ReturnType<typeof buildDiscoveryQuoteSource>;

function listContext(source: QuoteSource, start: number): { itemStart?: number; introStart?: number } {
  const { text, markers, boundaries } = source;
  const markerIndex = markers.findLastIndex((marker) => marker.start <= start);
  const target = markers[markerIndex];
  if (!target?.item) return {};
  for (let i = markerIndex; i >= 0 && markers[i]!.item; i--) {
    const item = markers[i]!;
    const beforeItem = text.slice(Math.max(0, item.start - maxQuoteLength), item.start);
    const intro = nearbyListIntro.exec(beforeItem);
    if (!intro) {
      if (firstListLabel.test(text.slice(item.start, item.end))) break;
      continue;
    }
    const colon = item.start - beforeItem.length + intro.index;
    return { itemStart: target.start, introStart: boundaries[lowerBound(boundaries, colon + 1) - 1] };
  }
  return {};
}

const references = [
  {
    reference: /(?:剩余|其余)(?:部分|款项|余额).*?(?:退还|返还)/u,
    antecedent: /保证金|押金|预付款|预付租金|定金|预缴款|预存款|已付(?:的)?款项/u,
  },
  {
    reference: /未(?:及时)?(?:解绑|解除绑定)/u,
    antecedent: /绑定扣费账户/u,
  },
  {
    reference: /(?:前述|上述|本条所列|该项|该笔)(?:有关)?费用/u,
    antecedent: /费用|[\p{Script=Han}]费(?=[、，,。；;（(]|$)/u,
  },
  {
    reference: /(?:乙方|承租人)不(?:予)?修复/u,
    antecedent: /(?:损坏|丢失|损毁).*?(?:修复|维修)/u,
  },
  {
    reference: /^违约金[从自].*(?:起计算|起算)/u,
    antecedent: /缴纳违约金/u,
  },
  {
    reference: /^(?:\d+(?:[.．]\d+)+)?(?:上述|前述|该|前款所列)(?:情形|事项|情况|行为)/u,
    antecedent: /\p{L}/u,
  },
];

function referenceStart(source: QuoteSource, range: QuoteRange): { start: number; missingContext: boolean } {
  const { text, boundaries, markers } = source;
  const markerIndex = markers.findLastIndex(({ start, end }) => start <= range.start && end <= range.end);
  const marker = markers[markerIndex];
  const precedingMarker = markers[markerIndex - 1];
  const numberGroup = (item: Marker) => /^(\d+(?:[.．]\d+)*)[.．]\d+$/u.exec(text.slice(item.start, item.end))?.[1];
  const group = marker && numberGroup(marker);
  const sameArticle = group && precedingMarker && numberGroup(precedingMarker) === group;
  let start = range.start;
  let missingContext = false;
  // Earlier sentences added for a reference can themselves depend on preceding text.
  for (const { reference, antecedent } of references) {
    const compact = buildCompactMap(text.slice(start, range.end)).compact;
    const match = reference.exec(compact);
    if (!match || antecedent.test(compact.slice(0, match.index))) continue;
    // A back-reference can point to the preceding numbered paragraph in the same article.
    const canCrossParagraph = sameArticle || match[0].includes('前款');
    const lowerLimit = (canCrossParagraph && precedingMarker ? precedingMarker.start : marker?.start) ?? 0;
    let index = lowerBound(boundaries, start) - 1;
    while (index >= 0 && boundaries[index]! >= lowerLimit && range.end - boundaries[index]! <= maxQuoteLength) {
      const previousStart = boundaries[index]!;
      const previous = buildCompactMap(text.slice(previousStart, start)).compact;
      if (antecedent.test(previous)) {
        start = previousStart;
        break;
      }
      index--;
    }
    if (index < 0 || boundaries[index]! < lowerLimit || range.end - boundaries[index]! > maxQuoteLength) missingContext = true;
  }
  return { start, missingContext };
}

export function groundDiscoveryQuote(source: QuoteSource, modelQuote: string, searchRange?: QuoteRange) {
  const { text, compact, map, boundaries } = source;
  const seed = buildCompactMap(modelQuote).compact;
  if (!/[\p{L}\p{N}]/u.test(seed)) return null;
  const searchStart = searchRange ? lowerBound(map, searchRange.start) : 0;
  const match = compact.indexOf(seed, searchStart);
  if (match < 0) return null;
  const seedRange = { start: map[match]!, end: map[match + seed.length - 1]! + 1 };
  if (searchRange && seedRange.end > searchRange.end) return null;

  const sentenceStart = boundaries[lowerBound(boundaries, seedRange.start + 1) - 1]!;
  const endIndex = lowerBound(boundaries, seedRange.end);
  const sentenceEnd = boundaries[endIndex]!;
  const nextEnd = boundaries[endIndex + 1] ?? sentenceEnd;
  let quoteRange = trimRange(text, { start: sentenceStart, end: sentenceEnd });
  let missingContext = false;
  if (quoteRange.end - quoteRange.start > maxQuoteLength) {
    quoteRange = seedRange;
    missingContext = true;
  }

  const next = buildCompactMap(text.slice(sentenceEnd, nextEnd)).compact;
  if (/缴纳违约金/u.test(buildCompactMap(text.slice(quoteRange.start, quoteRange.end)).compact)
    && /^违约金[从自].*(?:起计算|起算)/u.test(next)) {
    if (nextEnd - quoteRange.start <= maxQuoteLength) quoteRange.end = nextEnd;
    else missingContext = true;
  }
  const note = trailingNote.exec(text.slice(quoteRange.end, quoteRange.end + maxQuoteLength));
  if (note) {
    if (quoteRange.end + note[0].length - quoteRange.start <= maxQuoteLength) quoteRange.end += note[0].length;
    else missingContext = true;
  }
  const { itemStart, introStart } = listContext(source, quoteRange.start);
  const reference = referenceStart(source, quoteRange);
  const fullRange = trimRange(text, { start: Math.min(reference.start, introStart ?? quoteRange.start), end: quoteRange.end });
  if (fullRange.end - fullRange.start <= maxQuoteLength) quoteRange = fullRange;
  else {
    const localStart = Math.min(reference.start, itemStart ?? quoteRange.start);
    quoteRange.start = trimRange(text, {
      start: quoteRange.end - localStart <= maxQuoteLength ? localStart : reference.start,
      end: quoteRange.end,
    }).start;
    missingContext = true;
  }
  if (quoteRange.end - quoteRange.start < 6 || quoteRange.end - quoteRange.start > maxQuoteLength) return null;
  return { quote: text.slice(quoteRange.start, quoteRange.end), quoteRange, missingContext: missingContext || reference.missingContext };
}
