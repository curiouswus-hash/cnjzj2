import { isolatedAmount } from '../amount';
import type { ContractClause } from './types';

const signature = /用人单位招聘意见|毕业生应聘意见|经办人|[（(]?单位盖章|身份证号码|同意录用[。.]|已阅知并同意|^(?:甲方|乙方|丙方)\s*签字\s*[:：]|签字\s*[:：]/mu;
const boilerplate = /^(?:签字|盖章|(?:\d{0,4}年\d{0,2}月\d{0,2}日)+|第\d+页(?:共\d+页)?|四川省教育厅制|四川省普通高等学校毕业生就业协议书)[。：:]*$/u;

export function segmentContractClauses(fullText: string): ContractClause[] {
  const clauses: ContractClause[] = [];
  let current: Pick<ContractClause, 'article' | 'section'> & { start: number } | undefined;

  function finish(limit: number) {
    if (!current) return;
    const { article, section, start } = current;
    const raw = fullText.slice(start, limit);
    const stop = raw.search(signature);
    let quote = (stop < 0 ? raw : raw.slice(0, stop)).trimEnd();
    const lines = quote.split(/\r?\n/u);
    while (lines.length > 1 && boilerplate.test(lines[lines.length - 1]!.replace(/\s/gu, ''))) {
      quote = quote.slice(0, -lines.pop()!.length).trimEnd();
    }
    while (lines.length > 1) {
      const last = lines[lines.length - 1]!.replace(/\s/gu, '');
      const prev = lines[lines.length - 2]!.replace(/\s/gu, '');
      if (!isolatedAmount(last) || !/[。；！？;!?]$/u.test(prev)) break;
      quote = quote.slice(0, -lines.pop()!.length).trimEnd();
    }
    const body = quote.slice(quote.indexOf('、') + 1).replace(/\s/gu, '');
    if (quote.replace(/\s/gu, '').length < 6 || !/\p{Script=Han}/u.test(body)
      || boilerplate.test(body)) return;
    clauses.push({ article, section, quote, quoteRange: { start, end: start + quote.length } });
  }

  // Normalize the heading only. All offsets, including those after expanding NFKC
  // characters in the preamble, are measured in the original UTF-16 string.
  for (const match of fullText.matchAll(/^[^\S\r\n]*([^\s、]+)[^\S\r\n]*、/gmu)) {
    const article = match[1]!.normalize('NFKC');
    const main = /^[一二三四五六七八九十]+$/u.test(article);
    if (!main && !/^[1-9]\d*$/u.test(article)) continue;
    finish(match.index);
    current = { article, section: main ? 'main' : 'remarks', start: match.index + match[0].indexOf(match[1]!) };
  }
  finish(fullText.length);
  return clauses;
}

function trigrams(text: string) {
  const chars = Array.from(text);
  const set = new Set<string>();
  for (let i = 0; i + 2 < chars.length; i++) set.add(chars[i]! + chars[i + 1]! + chars[i + 2]!);
  return set;
}

function sameClause(a: ContractClause, b: ContractClause) {
  if (a.section !== b.section || a.article !== b.article) return false;
  const x = a.quote.normalize('NFKC').replace(/\s+/gu, '');
  const y = b.quote.normalize('NFKC').replace(/\s+/gu, '');
  if (x === y) return true;
  const [shorter, longer] = x.length <= y.length ? [x, y] : [y, x];
  if (shorter.length >= 10 && longer.includes(shorter)) return true;
  if (shorter.length < 16) return false;
  const left = trigrams(x);
  const right = trigrams(y);
  let common = 0;
  for (const gram of left) if (right.has(gram)) common++;
  return common / (left.size + right.size - common || 1) >= 0.85;
}

export function dedupeContractClauses(clauses: readonly ContractClause[]): ContractClause[] {
  const result: ContractClause[] = [];
  for (const clause of clauses) {
    const index = result.findIndex(item => sameClause(item, clause));
    if (index < 0) { result.push(clause); continue; }
    const existing = result[index]!;
    if (clause.quote.replace(/\s+/gu, '').length > existing.quote.replace(/\s+/gu, '').length) result[index] = clause;
  }
  return result;
}
