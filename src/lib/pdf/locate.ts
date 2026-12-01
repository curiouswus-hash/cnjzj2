import type { DocIndex } from '@/lib/types';
import { fixRadicals } from './extract';

type Range = { start: number; end: number };

function buildCompactMap(text: string): { compact: string; map: number[] } {
  let compact = '';
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c && !/\s/.test(c)) {
      compact += c;
      map.push(i);
    }
  }
  return { compact, map };
}

/**
 * 把 LLM 返回的原文引用定位回 doc.fullText 的字符区间。
 * 四级降级，全部失败返回 null —— 绝不返回近似位置。
 */
export function locateQuote(doc: DocIndex, quote: string): Range | null {
  if (!quote) return null;

  const T = doc.fullText;
  // doc.fullText 在 extract 阶段已修过部首，这里对 quote 做同样处理，
  // 不要用 normalize('NFKC')，否则标点会被改成半角导致匹配不上
  const q = fixRadicals(quote);
  if (!q) return null;

  // 1. 精确匹配
  const exact = T.indexOf(q);
  if (exact >= 0) return { start: exact, end: exact + q.length };

  const { compact, map } = buildCompactMap(T);
  const qc = q.replace(/\s+/g, '');
  if (!qc) return null;

  // 2. 忽略空白后匹配
  const p2 = compact.indexOf(qc);
  if (p2 >= 0) {
    const last = Math.min(p2 + qc.length - 1, map.length - 1);
    return { start: map[p2]!, end: map[last]! + 1 };
  }

  // 3. 前缀 70%
  if (qc.length > 10) {
    const head = qc.slice(0, Math.floor(qc.length * 0.7));
    const p3 = compact.indexOf(head);
    if (p3 >= 0) {
      const last = Math.min(p3 + qc.length - 1, map.length - 1);
      return { start: map[p3]!, end: map[last]! + 1 };
    }
  }

  // 4. 中间 20 字锚点，向两侧扩展
  if (qc.length > 24) {
    const center = Math.floor(qc.length / 2);
    const anchor = qc.slice(center - 10, center + 10);
    const p4 = compact.indexOf(anchor);
    if (p4 >= 0) {
      const startC = Math.max(0, p4 - 10);
      const endC = Math.min(compact.length - 1, startC + qc.length - 1);
      return { start: map[startC]!, end: map[endC]! + 1 };
    }
  }

  return null;
}
