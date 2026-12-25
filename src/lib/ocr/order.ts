import type { PhotoAmountConflict } from '@/lib/types';
import { isolatedAmount, moneyTokens } from '../amount';
import type { OcrPageMeta } from './blocks';

export type OrderPage = { blocks: readonly { text: string; y: number; h: number }[]; meta?: OcrPageMeta };

export function extractPhotoPageNumber({ blocks, meta }: OrderPage): number | undefined {
  for (const block of blocks) {
    if (block.y + block.h < 0.72) continue;
    const match = block.text.match(/第\s*(\d+)\s*页|[-—–]\s*(\d+)\s*[-—–]|^\s*(\d{1,3})\s*$/);
    if (match) return Number(match[1] ?? match[2] ?? match[3]);
  }
  const match = blocks.map(block => block.text).join('\n').match(/第\s*(\d+)\s*页/);
  return match ? Number(match[1]) : meta?.number ?? undefined;
}

export function sortPagesByPageNumber<T extends OrderPage>(pages: readonly T[]): T[] | null {
  const byNumber = new Map<number, T>();
  for (const page of pages) {
    const number = extractPhotoPageNumber(page);
    if (number === undefined || byNumber.has(number)) return null;
    byNumber.set(number, page);
  }
  return [...byNumber].sort(([a], [b]) => a - b).map(([, page]) => page);
}

export function pageSortStatus<T extends OrderPage>(pages: readonly T[]): { sorted: T[] | null; reason: string } {
  const numbers = pages.map(extractPhotoPageNumber);
  const missing = numbers.flatMap((number, index) => number === undefined ? [index + 1] : []);
  if (missing.length) {
    return { sorted: null, reason: `缺少页码：第 ${missing.join('、')} 张，无法仅按页码自动排序` };
  }
  const duplicates = numbers.flatMap((number, index) =>
    numbers.indexOf(number) !== numbers.lastIndexOf(number) ? [index + 1] : []);
  if (duplicates.length) {
    return { sorted: null, reason: `页码重复：第 ${duplicates.join('、')} 张，无法仅按页码自动排序` };
  }
  return { sorted: sortPagesByPageNumber(pages), reason: '' };
}

type ClassifiedPage<T> = {
  page: T;
  label: string;
  kind: 'front' | 'home' | 'body' | 'continuation' | 'unknown';
  key: number;
  tail: 0 | 1 | 2;
};

function pageHeading(blocks: OrderPage['blocks']) {
  const first = blocks.find(block => block.text.trim())?.text.trim().split(/[\r\n]/, 1)[0]?.replace(/\s+/g, '');
  if (!first || first.length > 20 || /[。；;，,、：:！!？?]/.test(first)) return null;
  if (first === '封面') return { title: first, label: first, key: 5 };
  const title = first.match(/^(使用说明|填写说明|说明|目录|名词(?:术语)?解释|术语(?:解释|定义)?|释义)/)?.[0];
  if (!title) return null;
  if (title.endsWith('说明')) return { title, label: '说明', key: 10 };
  if (title === '目录') return { title, label: title, key: 20 };
  return { title, label: title.startsWith('名词') ? '名词解释' : title, key: 30 };
}

const chapters = ['基本信息', '甲方权利与义务', '乙方权利与义务', '丙方权利与义务', '协议解除', '附则', '补充协议', '附件'];
const chapterName = new RegExp(chapters.join('|'));

function ordinal(text: string): number {
  if (/^\d+$/.test(text)) return Number(text);
  let value = 0;
  let digit = 0;
  for (const char of text) {
    if (char === '十' || char === '百') {
      value += (digit || 1) * (char === '十' ? 10 : 100);
      digit = 0;
    } else digit = '零一二三四五六七八九'.indexOf(char);
  }
  return value + digit;
}

function pageText(page: OrderPage) {
  return page.blocks.map(block => block.text).join('\n').replace(/[^\S\r\n]+/g, '').trim();
}

const sentenceBreak = /[。；！？;!?]/;

function overlapText(page: OrderPage) {
  let text = pageText(page);
  if (page.meta?.kind === 'signature') {
    text = text.split(/[\r\n]/).filter(line => line.length > 30 || sentenceBreak.test(line)
      || !/签字|签名|盖章|签章|公章|专用章|经办人|法定代表人|授权代表|日期/.test(line)).join('');
  }
  const compact = text.replace(/\s+/g, '');
  if (compact.length < 60) return null;
  const sentences = new Set(compact.split(sentenceBreak).filter(sentence => sentence.length >= 14));
  return { compact, sentences };
}

function overlapFeatures(page: OrderPage) {
  const text = overlapText(page);
  if (!text) return null;
  const { compact, sentences } = text;
  const shingles = new Set<string>();
  for (let i = 0; i + 4 <= compact.length; i++) shingles.add(compact.slice(i, i + 4));
  return { compact, sentences, shingles };
}

function sharedCount(a: Set<string>, b: Set<string>) {
  let count = 0;
  for (const item of a) if (b.has(item)) count++;
  return count;
}

type OverlapFeatures = NonNullable<ReturnType<typeof overlapFeatures>>;
export type DuplicatePhotoPair = { first: number; second: number };

function strongDuplicate(previous: OverlapFeatures, current: OverlapFeatures) {
  const sharedSentences = [...previous.sentences].filter(sentence => current.sentences.has(sentence));
  if (!sharedSentences.length) return null;
  const a = previous.shingles;
  const b = current.shingles;
  const shared = sharedCount(a, b);
  const jaccard = shared / (a.size + b.size - shared);
  const contain = shared / Math.min(a.size, b.size);
  if ((sharedSentences.length >= 2 && jaccard >= 0.5) || contain >= 0.75) return 'similar';
  if (sharedSentences.length >= 2 && sharedSentences.join('').length >= 40) return 'clauses';
  return null;
}

function boundaryCommonLength(a: string, b: string) {
  const tail = a.slice(-240);
  const head = b.slice(0, 240);
  const lengths = new Uint16Array(head.length + 1);
  let longest = 0;
  for (let i = 0; i < tail.length; i++) {
    // 倒序更新，保留上一行左上角的连续匹配长度。
    for (let j = head.length; j > 0; j--) {
      lengths[j] = tail[i] === head[j - 1] ? lengths[j - 1]! + 1 : 0;
      longest = Math.max(longest, lengths[j]!);
    }
  }
  return longest;
}

function hasBoundaryOverlap(previous: OverlapFeatures, current: OverlapFeatures) {
  // 纯短句页不参与。短于窗口的正文可能连页首也被截入，排除两页相同的完整开场白。
  if (!previous.sentences.size && !current.sentences.size) return false;
  const a = previous.compact;
  const b = current.compact;
  const firstEnd = a.search(sentenceBreak) + 1;
  const start = firstEnd && b.startsWith(a.slice(0, firstEnd)) ? firstEnd : 0;
  return boundaryCommonLength(a.slice(start), b) >= 16;
}

function* adjacentPhotoFeatures(pages: readonly OrderPage[]) {
  let previous = null;
  for (const [index, page] of pages.entries()) {
    const current = overlapFeatures(page);
    if (previous && current) yield { index, previous, current };
    // 短页和空页也占一个位置，不能跨过它们比较。
    previous = current;
  }
}

export type DuplicateInspection = DuplicatePhotoPair & {
  /** 是否可安全自动移除后一张 */
  removable: boolean;
  /** 不可移除原因：signature=含签字盖章页；partial=仅部分条款重复 */
  reason?: 'signature' | 'partial';
};

const signLineToken = /(?:签字|签名|盖章|签章|公章|专用章)/g;

// 没有 kind 线索时也按签章短行兜底：短行里累计出现 2 个签章词即视为签章页。
export function looksLikeSignaturePage(page: OrderPage) {
  if (page.meta?.kind === 'signature') return true;
  const lines = page.blocks.map(block => block.text).join('\n').split(/[\r\n]+/)
    .map(line => line.replace(/\s+/g, '')).filter(Boolean);
  let records = 0;
  for (const line of lines) {
    if (line.length > 40 || /[。；;，,、！？!?]/.test(line)) continue;
    if (/本合同|本协议|生效|为准|之日起/.test(line)) continue;
    records += line.match(signLineToken)?.length ?? 0;
  }
  return records >= 2;
}

export function inspectPhotoDuplicates(pages: readonly OrderPage[]): DuplicateInspection[] {
  const items: DuplicateInspection[] = [];
  for (const { index, previous, current } of adjacentPhotoFeatures(pages)) {
    const duplicate = strongDuplicate(previous, current);
    if (!duplicate) continue;
    const first = index;
    const second = index + 1;
    if (duplicate === 'clauses') {
      items.push({ first, second, removable: false, reason: 'partial' });
      continue;
    }
    const protectedPair = looksLikeSignaturePage(pages[first - 1]!) || looksLikeSignaturePage(pages[second - 1]!);
    items.push(protectedPair ? { first, second, removable: false, reason: 'signature' } : { first, second, removable: true });
  }
  return items;
}

export function duplicatePhotoEdges(pages: readonly OrderPage[]): DuplicatePhotoPair[] {
  return inspectPhotoDuplicates(pages).filter(item => item.removable).map(({ first, second }) => ({ first, second }));
}

export function detectPhotoOverlap(pages: readonly OrderPage[]): string[] {
  const issues: string[] = [];
  for (const { index, previous, current } of adjacentPhotoFeatures(pages)) {
    const duplicate = strongDuplicate(previous, current);
    if (duplicate === 'similar') {
      issues.push(`第 ${index}、${index + 1} 张照片内容高度相似，可能拍重了，请核对`);
    } else if (duplicate === 'clauses') {
      issues.push(`第 ${index}、${index + 1} 张照片存在连续重复条款，可能拍摄重叠，请核对原图`);
    } else if (hasBoundaryOverlap(previous, current)) {
      issues.push(`第 ${index}、${index + 1} 张照片页尾与页首有重复文字，可能拍摄重叠，请核对`);
    }
    if (issues.length === 2) break;
  }
  return issues;
}

function amountSentences(page: OrderPage) {
  const pattern = /[¥￥]\s*\d[\d,]*(?:\.\d+)?|\d[\d,]*(?:\.\d+)?/g;
  return pageText(page).replace(/\s+/g, '').split(sentenceBreak).flatMap(sentence => {
    if (sentence.length < 10 || !/[¥￥元]|人民币|违约金|金额|报酬|工资|租金|押金|费用/.test(sentence)) return [];
    const tokens = sentence.match(pattern);
    if (!tokens) return [];
    const values = tokens.map(token => token.replace(/[¥￥\s,]/g, ''));
    return [{ skeleton: sentence.replace(pattern, '#'), tokens, values, set: new Set(values) }];
  });
}

function amountConflict(left: OrderPage, right: OrderPage) {
  const candidates = amountSentences(right);
  for (const a of amountSentences(left)) {
    for (const b of candidates) {
      if (a.skeleton !== b.skeleton) continue;
      const i = a.values.findIndex(value => !b.set.has(value));
      const j = b.values.findIndex(value => !a.set.has(value));
      if (i < 0 && j < 0) continue;
      // 一侧重复识别成已有数字时按位置配对。原文也可能含 #，两边数字个数未必相同。
      const x = a.tokens[i < 0 ? j : i] ?? a.tokens[0]!;
      const y = b.tokens[j < 0 ? i : j] ?? b.tokens[0]!;
      return `${x.slice(0, 20)} / ${y.slice(0, 20)}`;
    }
  }
}

function boundaryAmountConflict(previous: OrderPage, current: OrderPage) {
  const first = current.blocks.find(block => block.text.trim());
  const head = first ? isolatedAmount(first.text.split(/[\r\n]/, 1)[0] ?? '') : null;
  if (!head) return;
  const tokens = moneyTokens(pageText(previous));
  if (!tokens.length || tokens.some(token => token.value === head.value)) return;
  let best = tokens[0]!;
  for (const token of tokens.slice(1)) {
    if (Math.abs(token.value - head.value) <= Math.abs(best.value - head.value)) best = token;
  }
  return `${best.token.slice(0, 20)} / ${head.token.slice(0, 20)}`;
}

export function photoAmountConflicts(pages: readonly OrderPage[]): PhotoAmountConflict[] {
  const issues: PhotoAmountConflict[] = [];
  let previous = null;
  for (const [index, page] of pages.entries()) {
    const current = overlapText(page);
    let flagged = false;
    if (previous && current && sharedCount(previous.sentences, current.sentences) >= 2) {
      const difference = amountConflict(pages[index - 1]!, page);
      if (difference) {
        issues.push({
          first: index, second: index + 1, kind: 'repeat',
          message: `第 ${index}、${index + 1} 张照片重复条款的金额识别不一致（${difference}），请核对原图`,
        });
        flagged = true;
      }
    }
    if (!flagged && index > 0) {
      const boundary = boundaryAmountConflict(pages[index - 1]!, page);
      if (boundary) issues.push({
        first: index, second: index + 1, kind: 'boundary',
        message: `第 ${index}、${index + 1} 张照片跨页金额识别不一致（${boundary}），请核对原图`,
      });
    }
    if (issues.length === 2) break;
    previous = current;
  }
  return issues;
}

export function detectPhotoAmountConflicts(pages: readonly OrderPage[]): string[] {
  return photoAmountConflicts(pages).map(item => item.message);
}

function firstItem(text: string) {
  const numbers = [...text.matchAll(/^(\d{1,3})[.．、](?!\d)/gm)].map(match => Number(match[1]));
  return numbers.length ? Math.min(...numbers) : undefined;
}

const STEP = 1000;
const sectionPattern = new RegExp(
  '^[一二三四五六七八九十]+、\\s*(' + chapters.join('|') + ')|^(' + chapters.join('|') + ')(?=$|[：:])' +
  '|第([零一二三四五六七八九十百\\d]+)(?:章|节|部分)(附件)?|^([一二三四五六七八九十]+)、', 'gm',
);

function minArticle(text: string) {
  const numbers = [...text.matchAll(/第([零一二三四五六七八九十百\d]+)条/g)].map(match => ordinal(match[1]!));
  return numbers.length ? Math.min(...numbers) : undefined;
}

function bodySection(text: string) {
  const matches = [...text.matchAll(sectionPattern)];
  return matches.map((match, index) => {
    const name = match[1] ?? match[2] ?? match[4];
    const rank = name ? chapters.indexOf(name) + 1 : ordinal(match[3] ?? match[5]!);
    const sub = minArticle(text.slice(match.index + match[0].length, matches[index + 1]?.index));
    return { rank, sub, name, label: '正文 · ' + (name ?? match[0]) };
  });
}

function isAgreementHome(text: string) {
  const start = text.replace(/\s+/g, '').slice(0, 80);
  if (!/岗位实习|实习|就业|三方|房屋租赁|租赁|保障性租赁住房|劳动|聘用/.test(start) || !/协议|合同/.test(start)) return false;
  const parties = text.match(/甲方|乙方|丙方|出租人|承租人|用人单位|劳动者|学校/g);
  return new Set(parties).size >= 2;
}

function looksLikeTermPage(text: string) {
  if (/第[零一二三四五六七八九十百\d]+条|^[一二三四五六七八九十百]+、/m.test(text) || chapterName.test(text)) return false;
  return firstItem(text) !== undefined && /^\d{1,3}[.．、](?!\d).+?[：:]\s*(?:指|是|即|又称|包括)/m.test(text);
}

function continuesPrevious(previous: string, text: string, marked = false) {
  if (!text || !previous || /[。！？；.!?;]$/.test(previous)) return false;
  // 食宿小标题后直接接提供方的住宿安排，仍属于同一项。
  if (/食宿条件$/.test(previous) && /^甲方为丙方提供.{0,12}宿舍/.test(text)) return true;
  if (/^(?:[（(]?[一二三四五六七八九十百\d]+[）).．、]|[甲乙丙]方)/.test(text)) return false;
  // “第一时间”等句中用语可能跨页，明确的章、条编号已由 bodySection 优先处理。
  return marked || !text.startsWith('第');
}

export function classifyPhotoPages<T extends OrderPage>(pages: readonly T[]): ClassifiedPage<T>[] {
  const entries = pages.map(page => ({ page, text: pageText(page), heading: pageHeading(page.blocks) }));
  const hasTerms = entries.some(({ page, heading }) => page.meta?.kind === 'terms' || heading?.key === 30);
  const startByRank = new Map<number, number>();
  // 先排除非正文页，整批收集章节起点，再给无标题的条款页归章。
  const candidates = entries.map(({ page, text, heading }): ClassifiedPage<T> | null => {
    const meta = page.meta;
    const kind = meta?.kind;
    const infer = !kind || kind === 'unknown';
    if (kind === 'cover') return { page, kind: 'front', label: '封面', key: 5, tail: 0 };
    if (kind === 'terms' || (infer && !heading && hasTerms && looksLikeTermPage(text))) {
      return { page, kind: 'front', label: '名词解释', key: 30, tail: 0 };
    }
    if (kind === 'front' || (infer && heading)) {
      const label = heading?.label ?? (meta?.section?.includes('目录') ? '目录' : meta?.section || '说明');
      return { page, kind: 'front', label, key: heading?.key ?? (label === '目录' ? 20 : 10), tail: 0 };
    }
    if (kind === 'signature') return { page, kind: 'body', label: '签字盖章页', key: 100, tail: 2 };
    if (kind === 'attachment') return { page, kind: 'body', label: '附件', key: 90, tail: 1 };
    if (isAgreementHome(text)) return { page, kind: 'home', label: '协议首页', key: 0, tail: 0 };

    let sections = bodySection(text);
    if (!sections.length && meta?.section) sections = bodySection(meta.section.replace(/\s+/g, '') + '\n' + text);
    const main = sections[0];
    if (!main) return null;
    if (main.name === '附件') return { page, kind: 'body', label: main.label, key: 90, tail: 1 };
    for (const { rank, sub, name } of sections) {
      if (sub !== undefined && name !== '附件') startByRank.set(rank, Math.min(startByRank.get(rank) ?? Infinity, sub));
    }
    return { page, kind: 'body', label: main.label, key: main.rank * STEP + (main.sub ?? 0), tail: 0 };
  });

  const result: ClassifiedPage<T>[] = [];
  let previous = '';
  for (const [index, { page, text, heading }] of entries.entries()) {
    const meta = page.meta;
    const candidate = candidates[index];
    if (candidate) result.push(candidate);
    else {
      const article = minArticle(text);
      const item = firstItem(text);
      if (article !== undefined) {
        let rank = 1;
        for (const [chapter, start] of startByRank) {
          if (start <= article) rank = Math.max(rank, chapter);
        }
        result.push({ page, kind: 'body', label: '正文', key: rank * STEP + article, tail: 0 });
      } else if (item !== undefined) {
        result.push({ page, kind: 'body', label: '正文', key: 999 * STEP + item, tail: 0 });
      } else if (!heading && !meta?.section && continuesPrevious(previous, text, meta?.continuesPrevious)) {
        const { key, tail } = result[result.length - 1]!;
        result.push({ page, kind: 'continuation', label: '续页', key, tail });
      } else if (meta?.kind === 'body') result.push({ page, kind: 'body', label: '正文', key: 80, tail: 0 });
      else result.push({ page, kind: 'unknown', label: '待确认', key: Infinity, tail: 0 });
    }
    // 单独的标题不是未完句，不能把下一张无关照片带到前置页。
    previous = meta?.kind === 'cover' || text === heading?.title || text === meta?.section ? '' : text;
  }
  return result;
}

function compareBody(a: ClassifiedPage<OrderPage>, b: ClassifiedPage<OrderPage>) {
  return a.tail - b.tail || a.key - b.key;
}

function bodyOrderIssue(classified: ClassifiedPage<OrderPage>[]) {
  const issues: string[] = [];
  let previous: number | undefined;
  for (const [index, entry] of classified.entries()) {
    if (entry.kind !== 'body' || entry.tail !== 0) continue;
    if (previous !== undefined && compareBody(classified[previous]!, entry) > 0) {
      issues.push(`正文第 ${previous + 1}、${index + 1} 张的章节或条款顺序可能相反，请核对`);
      if (issues.length === 2) break;
    }
    previous = index;
  }
  return issues;
}

function sortClassified<T extends OrderPage>(entries: ClassifiedPage<T>[]): T[] {
  // 续页和它跟随的页作为一个整体移动，避免同序号的其他页插入中间。
  const groups: { head: ClassifiedPage<T>; pages: T[]; item?: number }[] = [];
  for (const entry of entries) {
    if (entry.kind === 'continuation') groups[groups.length - 1]!.pages.push(entry.page);
    else groups.push({ head: entry, pages: [entry.page], item: entry.kind === 'front' ? firstItem(pageText(entry.page)) : undefined });
  }
  const front = groups.filter(group => group.head.kind === 'front').sort((a, b) => a.head.key - b.head.key);
  // 同类中只有带编号的页交换位置，没有编号的页留在原槽位。
  for (const label of new Set(front.map(group => group.head.label))) {
    const positions = front.flatMap((group, i) => group.head.label === label && group.item !== undefined ? [i] : []);
    const ordered = positions.map(i => front[i]!).sort((a, b) => a.item! - b.item!);
    positions.forEach((position, i) => { front[position] = ordered[i]!; });
  }
  const home = groups.filter(group => group.head.kind === 'home');
  // 条号可超过 90，附件和签章依然放在所有正文之后。
  const body = groups.filter(group => group.head.kind === 'body').sort((a, b) => compareBody(a.head, b.head));
  const unknown = groups.filter(group => group.head.kind === 'unknown');
  return [...front, ...home, ...body, ...unknown].flatMap(group => group.pages);
}

export function suggestPhotoOrder<T extends OrderPage>(pages: readonly T[]): T[] {
  return sortClassified(classifyPhotoPages(pages));
}

export function detectPhotoOrderIssues(pages: readonly OrderPage[]): string[] {
  const numbered: { position: number; number: number }[] = [];
  const inversions: string[] = [];
  const headings: string[] = [];
  const classified = classifyPhotoPages(pages);
  let seenBody = false;
  for (const [index, page] of pages.entries()) {
    const position = index + 1;
    const { kind, label } = classified[index]!;
    const number = extractPhotoPageNumber(page);
    if (number !== undefined) {
      for (let i = numbered.length - 1; i >= 0 && inversions.length < 2; i--) {
        const previous = numbered[i]!;
        if (previous.number > number) {
          inversions.push(`第 ${previous.position} 张页码为 ${previous.number}，排在第 ${position} 张（页码 ${number}）之前，顺序可能不一致`);
        }
      }
      numbered.push({ position, number });
    }
    if (seenBody && kind === 'front') {
      const title = label === '说明' ? pageHeading(page.blocks)?.title ?? label : label;
      headings.push(`第 ${position} 张是“${title}”，通常应排在合同正文之前`);
    }
    if (seenBody && kind === 'home') headings.push(homeIssue(position));
    if (kind === 'body' || (kind !== 'front' && /甲方|乙方|丙方|出租人|承租人|用人单位/.test(pageText(page)))) seenBody = true;
  }
  if (!sortPagesByPageNumber(pages)) headings.push(...bodyOrderIssue(classified));
  return [...new Set([...inversions, ...headings])].slice(0, 3);
}

function homeIssue(position: number) {
  return `第 ${position} 张是协议首页，通常应排在合同正文之前`;
}

export function auditPhotoOrder(pages: readonly OrderPage[]): string[] {
  const issues = new Set<string>();
  const unknown: number[] = [];
  let lastBody = 0;
  let lastTerms = 0;
  const classified = classifyPhotoPages(pages);
  for (const [index, entry] of classified.entries()) {
    const position = index + 1;
    if (entry.kind === 'body') lastBody = position;
    if (entry.kind === 'home' && lastBody) issues.add(homeIssue(position));
    if (entry.kind === 'front' && entry.key === 30) {
      if (lastTerms && lastBody > lastTerms) issues.add(`名词解释页被正文隔开，请核对第 ${lastTerms}、${position} 张`);
      lastTerms = position;
    }
    // 未识别和失败的占位页另有状态提示，保留张号但不推断其章节。
    if (entry.kind === 'unknown' && entry.page.blocks.length) unknown.push(position);
  }
  if (!sortPagesByPageNumber(pages)) bodyOrderIssue(classified).forEach(issue => issues.add(issue));
  if (unknown.length) issues.add(`第 ${unknown.join('、')} 张无法判断章节，请人工确认`);
  return [...issues].slice(0, 3);
}
