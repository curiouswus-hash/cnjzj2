import { buildCompactMap, locateCompactQuote } from '@/lib/pdf/quote-match';
import { articleLabel, pageLabel } from '@/lib/pdf/source-location';
import type { DocIndex } from '@/lib/types';

const heading = /^[^\S\r\n]*(?:第\s*([一二三四五六七八九十百零两\d]+)\s*条|([一二三四五六七八九十百零两\d]+)\s*、|(\d{2})(?=[^\S\r\n]*(?![年月日元])[\p{Script=Han}]))/gmu;
const stop = /^(?:甲方|乙方|丙方)?[（(]?(?:签字|签章|盖章)|^附件|^本页仅供/mu;

export function createEvidenceLocator(doc?: Pick<DocIndex, 'fullText' | 'blocks'>) {
  const text = doc?.fullText ?? '';
  const source = buildCompactMap(text);
  const headings = Array.from(text.matchAll(heading));
  // 示例采用 01、02…无分隔符的标题。孤立的两位数字不能用作条款号。
  const clauses = headings.filter((match, index) => !match[3]
    || Number(headings[index - 1]?.[3]) === Number(match[3]) - 1
    || Number(headings[index + 1]?.[3]) === Number(match[3]) + 1);

  return (quote?: string | null) => {
    const needle = quote?.replace(/\s/gu, '');
    if (!needle || !doc || source.compact.indexOf(needle) !== source.compact.lastIndexOf(needle)) return '';
    const range = locateCompactQuote(source, needle);
    if (!range) return '';
    const page = pageLabel(doc.blocks, range);
    if (!page) return '';
    const clause = clauses.find((item, index) =>
      item.index <= range.start && range.end <= (clauses[index + 1]?.index ?? text.length));
    if (!clause || stop.test(text.slice(clause.index, range.end))) return page;
    const article = clause[2] ?? `第${clause[1] ?? clause[3]}条`;
    return `${page} · ${articleLabel(article)}`;
  };
}
